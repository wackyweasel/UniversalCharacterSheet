import { create } from 'zustand';
import type { Character } from '../types';
import { GuestSession, HostSession, type AccessState, type GuestPort, type SessionStatus } from '../collab/session';
import { generateSessionId, isSessionId, peerTransport } from '../collab/peerTransport';
import {
  cleanName,
  SessionError,
  type CursorPosition,
  type CursorUpdate,
  type Participant,
  type ParticipantRole,
  type SessionMode,
  type SharedCharacterInfo,
  type SharedTimelineEntry,
} from '../collab/protocol';
import {
  DEFAULT_PARTY_STAT_SLOTS,
  autoMapPartyStats,
  compressPortraitDataUrl,
  extractPartyMemberSnapshot,
  extractRawCharacterPortrait,
  type PartyAutoFieldOverrides,
  type PartyMemberSnapshot,
  type PartyStatMapping,
  type PartyStatSlot,
} from '../collab/partyStats';
import type { CharacterPort } from '../collab/sync';
import { useStore } from './useStore';
import { setLiveTimelineBridge, useTimelineStore, type TimelineVisibility } from './useTimelineStore';
import { useTelemetryStore } from './useTelemetryStore';

const NAME_STORAGE_KEY = 'ucs:sessionName';
const HOST_SESSION_ID_STORAGE_KEY = 'ucs:hostSessionId';
const CLIENT_ID_STORAGE_KEY = 'ucs:sessionClientId';
const PLAYER_PREFS_STORAGE_KEY = 'ucs:playerTablePrefs:v1';
const LAST_PLAYER_CHAR_STORAGE_KEY = 'ucs:lastPlayerCharacterId';
const JOIN_HASH_PREFIX = '#join=';

export interface SavedPlayerTablePrefs {
  mapping?: PartyStatMapping;
  overrides?: PartyAutoFieldOverrides;
  shareSheetWithGm?: boolean;
}

function getOrCreateClientId(): string {
  try {
    const existing = localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{4,64}$/.test(existing) && existing !== 'host') return existing;
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const created = `p-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    localStorage.setItem(CLIENT_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `p-${Math.random().toString(36).slice(2, 14)}`;
  }
}

function readAllPlayerPrefs(): Record<string, SavedPlayerTablePrefs> {
  try {
    const raw = localStorage.getItem(PLAYER_PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function readPlayerTablePrefs(characterId: string | null): SavedPlayerTablePrefs {
  if (!characterId) return {};
  return readAllPlayerPrefs()[characterId] ?? {};
}

function writePlayerTablePrefs(characterId: string | null, prefs: SavedPlayerTablePrefs): void {
  if (!characterId) return;
  try {
    const all = readAllPlayerPrefs();
    all[characterId] = { ...(all[characterId] ?? {}), ...prefs };
    localStorage.setItem(PLAYER_PREFS_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Best-effort local persistence.
  }
}

export function readLastPlayerCharacterId(): string | null {
  try {
    return localStorage.getItem(LAST_PLAYER_CHAR_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function writeLastPlayerCharacterId(characterId: string | null): void {
  try {
    if (characterId) localStorage.setItem(LAST_PLAYER_CHAR_STORAGE_KEY, characterId);
    else localStorage.removeItem(LAST_PLAYER_CHAR_STORAGE_KEY);
  } catch {
    // Best-effort local persistence.
  }
}

/** Only counts and reasons are reported; never names, links, session ids or character content. */
function track(eventName: string, metadata?: Record<string, string | number | boolean>): void {
  useTelemetryStore.getState().recordEvent({ eventName, category: 'app', source: 'live_session', metadata });
}

function errorKind(error: unknown): string {
  return error instanceof SessionError ? error.kind : 'unknown';
}

/** What went wrong, for the telemetry sheet. Session ids are the secret of a join link, so they are redacted. */
function failureMetadata(stage: string, error: unknown): Record<string, string> {
  const rawCode = error instanceof SessionError ? error.code : (error as { type?: unknown } | null)?.type;
  const message = error instanceof Error ? error.message : String(error);
  return {
    stage,
    kind: errorKind(error),
    code: typeof rawCode === 'string' ? rawCode : (error instanceof Error ? error.name : typeof error),
    message: message.replace(/ucs-[a-z0-9]+/gi, '[id]').slice(0, 200),
  };
}

function secondsSince(start: number): number {
  return Math.round((Date.now() - start) / 1000);
}

function endGuestTracking(reason: 'host_ended' | 'connection_lost' | 'left'): void {
  if (guestActiveAt === null) return;
  track('live_session_ended', { role: 'guest', reason, duration_s: secondsSince(guestActiveAt) });
  guestActiveAt = null;
}

export type SessionRole = 'none' | 'host' | 'guest';
type SessionPhase = 'idle' | 'starting' | 'connecting' | SessionStatus;
type Cursors = Record<string, CursorPosition>;

export interface LiveFeedEntry extends SharedTimelineEntry {
  id: string;
  timestamp: number;
}

function withCursor(cursors: Cursors, id: string, at: CursorUpdate): Cursors {
  if (at === null) {
    if (!(id in cursors)) return cursors;
    const next = { ...cursors };
    delete next[id];
    return next;
  }
  return { ...cursors, [id]: at };
}

function addRemoteTimelineEntry(characterId: string, entry: SharedTimelineEntry): void {
  useTimelineStore.getState().addEvent(characterId, entry, { remote: true });
}

function onlyParticipants(cursors: Cursors, participants: Participant[]): Cursors {
  const ids = new Set(participants.map((participant) => participant.id));
  const kept = Object.entries(cursors).filter(([id]) => ids.has(id));
  return kept.length === Object.keys(cursors).length ? cursors : Object.fromEntries(kept);
}

export interface PendingTokenPlacement {
  /** 'player' for a live session participant (default), 'compendium' for a Compendium entry/enemy. */
  kind?: 'player' | 'compendium';
  participantId?: string;
  compendiumItem?: import('../types').InventoryItem;
  compendiumSectionToken?: import('../types').CompendiumTokenConfig;
  /** Keep placement armed after clicking so the GM can drop multiple copies quickly. */
  keepPlacing?: boolean;
  name: string;
  color: string;
  size?: import('../types').GridMapTokenSize;
  portrait?: string;
}

interface SessionState {
  role: SessionRole;
  sessionMode: SessionMode;
  selfRole: ParticipantRole;
  locked: boolean;
  phase: SessionPhase;
  hostId: string | null;
  link: string | null;
  spectatorLink: string | null;
  /** Whether the current invite link is this browser's reusable one (false if another tab held it). */
  linkReusable: boolean;
  participants: Participant[];
  /** This tab's own participant id. */
  selfId: string | null;
  /** Where the other participants' pointers are, by participant id. */
  cursors: Cursors;
  /** The shared Table / Co-Edit character id in `useStore`: the one new guests start on (host) or the one open (guest). */
  characterId: string | null;
  /** In Table mode, the local id of the shared board (the host's own character, or the guest's copy of it). */
  boardCharacterId: string | null;
  /** Every shared character's id in `useStore` (the host's own, or this guest's local copies). */
  sharedCharacterIds: string[];
  /** Host: who can open which shared character, and where each guest is. */
  access: AccessState | null;
  /** Guest: the shared characters the host lets this player open. */
  guestCharacters: SharedCharacterInfo[];
  /** Guest: no shared character is open (none is accessible, or the next one is still loading). */
  noCharacter: boolean;
  /** In Table Mode, the guest's own local character id that publishes live stats and rolls. */
  playerCharacterId: string | null;
  statSlots: PartyStatSlot[];
  playerStatMapping: PartyStatMapping;
  playerAutoFieldOverrides: PartyAutoFieldOverrides;
  shareSheetWithGm: boolean;
  partyMembers: PartyMemberSnapshot[];
  /** When enabled: host logs GM Secret entries (local only); guests Whisper entries to GM only. */
  whisperMode: boolean;
  /** Host-side read-only peek of a connected player's character sheet. */
  inspectedMember: { participantId: string; character: Character | null } | null;
  /** GM click-to-place mode: click any cell on a Grid Map to place this player's token. */
  pendingTokenPlacement: PendingTokenPlacement | null;
  /** Recent incoming live feed entries (for cross-view roll toasts in Table Mode). */
  liveFeed: LiveFeedEntry[];
  /** Latest problem or ending reason to show the user. */
  detail: string | null;
  displayName: string;
  dialogOpen: boolean;
  /** A join link opened in this tab, waiting for the user to confirm. */
  pendingJoinId: string | null;
  pendingJoinRole: ParticipantRole;

  setDisplayName: (name: string) => void;
  openDialog: () => void;
  closeDialog: () => void;
  setPendingJoinId: (hostId: string | null, requestedRole?: ParticipantRole) => void;
  startHosting: (characterId: string, options?: { mode?: SessionMode; statSlots?: PartyStatSlot[]; characterIds?: string[] }) => Promise<void>;
  /** Host: shares another character (guests need access to open it). */
  addSharedCharacter: (characterId: string) => void;
  /** Host: stops sharing a character; guests on it go to `redirectTo` when they can open it. */
  removeSharedCharacter: (characterId: string, redirectTo?: string | null) => void;
  setStartCharacter: (characterId: string) => void;
  /** Host: gives one guest (or everyone, including later joiners) access to a character, or takes it away. */
  setCharacterAccess: (target: string | 'all', characterId: string, allowed: boolean, redirectTo?: string | null) => void;
  /** Guest: shows a shared character the host gave access to. */
  openSharedCharacter: (hostCharacterId: string) => void;
  joinSession: (
    hostId: string,
    options?: {
      requestedRole?: ParticipantRole;
      playerCharacterId?: string | null;
      statMapping?: PartyStatMapping;
      shareSheetWithGm?: boolean;
    },
  ) => Promise<void>;
  leaveSession: () => void;
  /** Ends the session and restarts it with a brand-new invite link; guests of the old link are disconnected. */
  renewInviteLink: () => Promise<void>;
  saveGuestCopy: () => boolean;
  /** Shares this tab's pointer position with the other participants. */
  sendCursor: (at: CursorUpdate) => void;
  setLocked: (locked: boolean) => void;
  setGuestRole: (guestId: string, role: ParticipantRole) => void;
  kickGuest: (guestId: string) => void;
  setStatSlots: (slots: PartyStatSlot[]) => void;
  setPlayerCharacter: (characterId: string | null, mapping?: PartyStatMapping) => void;
  setPlayerStatMapping: (mapping: PartyStatMapping) => void;
  setPlayerAutoFieldOverrides: (overrides: PartyAutoFieldOverrides) => void;
  setShareSheetWithGm: (share: boolean) => void;
  setWhisperMode: (enabled: boolean) => void;
  inspectPartyMember: (participantId: string | null) => void;
  setPendingTokenPlacement: (pending: PendingTokenPlacement | null) => void;
  switchTableView: (view: 'table' | 'character') => void;
}

let hostSession: HostSession | null = null;
let guestSession: GuestSession | null = null;
let guestCharacterId: string | null = null;
let guestHostId: string | null = null;
/** The host's id of the Table board, which this guest always has a copy of in Table mode. */
let guestBoardHostId: string | null = null;
/** This guest's local copy of each shared character, by the host's character id. */
const guestLocalIds = new Map<string, string>();

/** What the guest's local copies mean for the session state. */
function guestSharedState(): { sharedCharacterIds: string[]; boardCharacterId: string | null } {
  return {
    sharedCharacterIds: [...guestLocalIds.values()],
    boardCharacterId: guestBoardHostId ? guestLocalIds.get(guestBoardHostId) ?? null : null,
  };
}

/** The host's id for a shared character this guest has a local copy of. */
export function hostCharacterIdOf(localId: string | null): string | undefined {
  if (!localId) return undefined;
  for (const [hostCharacterId, id] of guestLocalIds) {
    if (id === localId) return hostCharacterId;
  }
  return undefined;
}

/** Save the visible shared character, or the table board when viewing a personal sheet. */
export function guestCopyId(state: SessionState, activeId: string | null): string | null {
  return activeId && state.sharedCharacterIds.includes(activeId) ? activeId : state.boardCharacterId;
}

/** Drops a guest's local copy of a shared character. */
function discardLocalCopy(localId: string): void {
  useTimelineStore.getState().clearEvents(localId);
  useStore.setState((state) => ({
    characters: state.characters.filter((character) => character.id !== localId),
    transientCharacterIds: state.transientCharacterIds.filter((id) => id !== localId),
    activeCharacterId: state.activeCharacterId === localId ? null : state.activeCharacterId,
  }));
}
let hostStartedAt = 0;
let hostPeakGuests = 0;
let guestActiveAt: number | null = null;
let pageHideInstalled = false;
let playerSyncUnsubscribe: (() => void) | null = null;
let playerSyncTimer: ReturnType<typeof setTimeout> | null = null;
let lastPublishedPartyJson = '';
let gmInspectStreaming = false;
let feedCounter = 0;
const portraitThumbCache = new Map<string, string | null>();
const portraitThumbPending = new Set<string>();

/** The id this browser hosts with, so the invite link is the same every time until it is regenerated. */
function readStableHostId(renew = false): string {
  try {
    const existing = localStorage.getItem(HOST_SESSION_ID_STORAGE_KEY);
    if (!renew && existing && isSessionId(existing)) return existing;
    const created = generateSessionId();
    localStorage.setItem(HOST_SESSION_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return generateSessionId();
  }
}

function readStoredName(): string {
  try {
    return localStorage.getItem(NAME_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function buildJoinLink(hostId: string, role: ParticipantRole = 'editor'): string {
  const suffix = role === 'spectator' ? '&role=spectator' : '';
  return `${window.location.origin}${window.location.pathname}${JOIN_HASH_PREFIX}${encodeURIComponent(hostId)}${suffix}`;
}

export function readJoinLinkFromLocation(): { hostId: string; role: ParticipantRole } | null {
  if (!window.location.hash.startsWith(JOIN_HASH_PREFIX)) return null;
  const raw = window.location.hash.slice(JOIN_HASH_PREFIX.length);
  const [encodedId, ...rest] = raw.split('&');
  const hostId = decodeURIComponent(encodedId);
  if (!isSessionId(hostId)) return null;
  const roleParam = rest.find((part) => part.startsWith('role='))?.slice(5);
  return { hostId, role: roleParam === 'spectator' ? 'spectator' : 'editor' };
}

/** The session id in a `#join=` link, if the current URL has one. */
export function readJoinIdFromLocation(): string | null {
  return readJoinLinkFromLocation()?.hostId ?? null;
}

export function clearJoinHash(): void {
  if (!window.location.hash.startsWith(JOIN_HASH_PREFIX)) return;
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
}

function findCharacter(id: string | null): Character | undefined {
  return id ? useStore.getState().characters.find((character) => character.id === id) : undefined;
}

function subscribeToCharacter(getId: () => string | null, listener: () => void): () => void {
  let last = findCharacter(getId());
  return useStore.subscribe(() => {
    const current = findCharacter(getId());
    if (current === last) return;
    last = current;
    listener();
  });
}

function createStorePort(getId: () => string | null): CharacterPort {
  return {
    get: () => findCharacter(getId()),
    replace: (character) => {
      const id = getId();
      if (id) useStore.getState()._applyRemoteCharacter(id, character);
    },
    subscribe: (listener) => subscribeToCharacter(getId, listener),
  };
}

let viewingUnsubscribe: (() => void) | null = null;

/** Keeps the host told which shared character this guest is on, wherever they navigate from. */
function startViewingReports(): void {
  viewingUnsubscribe?.();
  viewingUnsubscribe = useStore.subscribe((state, previous) => {
    if (state.activeCharacterId === previous.activeCharacterId) return;
    const { role, phase, noCharacter } = useSessionStore.getState();
    // A blank screen is the host's doing; reporting it as "on my own sheet" would hide it from them.
    if (role !== 'guest' || phase !== 'active' || noCharacter) return;
    guestSession?.reportViewing(hostCharacterIdOf(state.activeCharacterId) ?? null);
  });
}

function stopViewingReports(): void {
  viewingUnsubscribe?.();
  viewingUnsubscribe = null;
}

function stopPlayerPublisher(): void {
  playerSyncUnsubscribe?.();
  playerSyncUnsubscribe = null;
  if (playerSyncTimer !== null) clearTimeout(playerSyncTimer);
  playerSyncTimer = null;
  lastPublishedPartyJson = '';
  gmInspectStreaming = false;
}

function publishPlayerPartyState(force = false): void {
  const state = useSessionStore.getState();
  if (state.role !== 'guest' || state.phase !== 'active' || state.sessionMode !== 'table' || !guestSession) return;
  const character = findCharacter(state.playerCharacterId);
  if (!character) {
    if (lastPublishedPartyJson !== 'null' || force) {
      lastPublishedPartyJson = 'null';
      guestSession.sendPartyState(null);
    }
    return;
  }
  const rawPortrait = extractRawCharacterPortrait(character, state.playerAutoFieldOverrides.portrait);
  let resolvedPortrait: string | undefined;
  if (rawPortrait) {
    if (portraitThumbCache.has(rawPortrait)) {
      resolvedPortrait = portraitThumbCache.get(rawPortrait) ?? undefined;
    } else if (rawPortrait.length <= 90_000) {
      portraitThumbCache.set(rawPortrait, rawPortrait);
      resolvedPortrait = rawPortrait;
    } else if (!portraitThumbPending.has(rawPortrait)) {
      portraitThumbPending.add(rawPortrait);
      void compressPortraitDataUrl(rawPortrait).then((thumb) => {
        portraitThumbPending.delete(rawPortrait);
        portraitThumbCache.set(rawPortrait, thumb ?? null);
        if (thumb) publishPlayerPartyState(true);
      });
    }
  }
  const snapshot = extractPartyMemberSnapshot(
    state.selfId ?? 'self',
    character,
    state.statSlots,
    state.playerStatMapping,
    state.shareSheetWithGm,
    state.playerAutoFieldOverrides,
    resolvedPortrait,
  );
  const comparable = JSON.stringify({ ...snapshot, updatedAt: 0 });
  if (force || comparable !== lastPublishedPartyJson) {
    lastPublishedPartyJson = comparable;
    guestSession.sendPartyState(snapshot);
  }
  if (gmInspectStreaming && state.shareSheetWithGm) {
    guestSession.sendSheetSnapshot(character);
  }
}

function startPlayerPublisher(): void {
  stopPlayerPublisher();
  const state = useSessionStore.getState();
  if (state.role !== 'guest' || state.phase !== 'active' || state.sessionMode !== 'table') return;
  publishPlayerPartyState(true);
  playerSyncUnsubscribe = subscribeToCharacter(
    () => useSessionStore.getState().playerCharacterId,
    () => {
      if (playerSyncTimer !== null) clearTimeout(playerSyncTimer);
      playerSyncTimer = setTimeout(() => {
        playerSyncTimer = null;
        publishPlayerPartyState(false);
      }, 150);
    },
  );
}

function pushFeedEntry(entry: SharedTimelineEntry): void {
  useSessionStore.setState((state) => ({
    liveFeed: [
      ...state.liveFeed,
      { ...entry, id: `feed-${++feedCounter}`, timestamp: Date.now() },
    ].slice(-25),
  }));
}

function installPageHide(): void {
  if (pageHideInstalled) return;
  pageHideInstalled = true;
  // Lets guests know right away instead of waiting for their connection to time out.
  window.addEventListener('pagehide', () => hostSession?.stop());
}

export const useSessionStore = create<SessionState>((set, get) => ({
  role: 'none',
  sessionMode: 'table',
  selfRole: 'editor',
  locked: false,
  phase: 'idle',
  hostId: null,
  link: null,
  spectatorLink: null,
  linkReusable: true,
  participants: [],
  selfId: null,
  cursors: {},
  characterId: null,
  boardCharacterId: null,
  sharedCharacterIds: [],
  access: null,
  guestCharacters: [],
  noCharacter: false,
  playerCharacterId: null,
  statSlots: DEFAULT_PARTY_STAT_SLOTS,
  playerStatMapping: {},
  playerAutoFieldOverrides: {},
  shareSheetWithGm: true,
  partyMembers: [],
  whisperMode: false,
  inspectedMember: null,
  pendingTokenPlacement: null,
  liveFeed: [],
  detail: null,
  displayName: readStoredName(),
  dialogOpen: false,
  pendingJoinId: null,
  pendingJoinRole: 'editor',

  setDisplayName: (name) => {
    set({ displayName: name });
    try {
      localStorage.setItem(NAME_STORAGE_KEY, name);
    } catch {
      // The name is only a convenience; a blocked storage just means it is not remembered.
    }
  },
  openDialog: () => set({ dialogOpen: true }),
  closeDialog: () => set({ dialogOpen: false, pendingJoinId: null, pendingJoinRole: 'editor' }),
  setPendingJoinId: (hostId, requestedRole = 'editor') => set({
    pendingJoinId: hostId,
    pendingJoinRole: requestedRole,
    dialogOpen: hostId !== null ? true : get().dialogOpen,
  }),

  startHosting: async (characterId, options) => {
    const state = get();
    const character = findCharacter(characterId);
    if (state.role !== 'none' || !character || useStore.getState().transientCharacterIds.includes(characterId)) return;

    const mode: SessionMode = options?.mode ?? 'table';
    const statSlots = mode === 'table'
      ? (options?.statSlots ?? character.tableStatSlots ?? DEFAULT_PARTY_STAT_SLOTS)
      : [];
    if (mode === 'table') {
      useStore.getState().setCharacterTableStatSlots(characterId, statSlots);
    }

    installPageHide();
    const stableId = readStableHostId();
    const extraIds = [...new Set(options?.characterIds ?? [])]
      .filter((id) => id !== characterId && findCharacter(id) && !useStore.getState().transientCharacterIds.includes(id));
    set({
      role: 'host',
      sessionMode: mode,
      selfRole: 'editor',
      locked: false,
      phase: 'starting',
      characterId,
      boardCharacterId: mode === 'table' ? characterId : null,
      sharedCharacterIds: [characterId, ...extraIds],
      access: null,
      guestCharacters: [],
      noCharacter: false,
      playerCharacterId: null,
      statSlots,
      partyMembers: [],
      inspectedMember: null,
      liveFeed: [],
      detail: null,
      participants: [],
      selfId: 'host',
      cursors: {},
      hostId: null,
      link: null,
      spectatorLink: null,
    });
    const session = new HostSession(
      peerTransport,
      createStorePort(() => characterId),
      cleanName(state.displayName, 'GM'),
      {
        onParticipants: (participants) => {
          if (hostSession !== session) return;
          hostPeakGuests = Math.max(hostPeakGuests, participants.length - 1);
          const inspected = get().inspectedMember;
          const keepInspected = inspected && participants.some((p) => p.id === inspected.participantId) ? inspected : null;
          set({
            participants,
            cursors: onlyParticipants(get().cursors, participants),
            inspectedMember: keepInspected,
          });
        },
        onAccess: (access) => {
          if (hostSession !== session) return;
          set({
            access,
            characterId: access.startId || get().characterId,
            boardCharacterId: access.boardId ?? null,
            sharedCharacterIds: access.characters.map((entry) => entry.id),
          });
        },
        onCursor: (id, at) => {
          if (hostSession === session) set({ cursors: withCursor(get().cursors, id, at) });
        },
        onTimeline: (entry, entryCharacterId) => {
          if (hostSession !== session) return;
          const target = entryCharacterId ?? get().characterId ?? characterId;
          addRemoteTimelineEntry(target, entry);
          pushFeedEntry(entry);
        },
        onParty: (partyMembers) => {
          if (hostSession === session) set({ partyMembers });
        },
        onGuestSheetSnapshot: (participantId, snapshot) => {
          if (hostSession !== session) return;
          const current = get().inspectedMember;
          if (current && current.participantId === participantId) {
            set({ inspectedMember: { participantId, character: snapshot } });
          }
        },
        onStatus: (status, detail) => {
          if (hostSession !== session) return;
          if (status === 'ended') {
            hostSession = null;
            track('live_session_ended', {
              role: 'host',
              reason: detail ? 'character_removed' : 'ended_by_host',
              duration_s: secondsSince(hostStartedAt),
              peak_guests: hostPeakGuests,
            });
            set({
              role: 'none',
              phase: 'idle',
              locked: false,
              hostId: null,
              link: null,
              spectatorLink: null,
              characterId: null,
              boardCharacterId: null,
              sharedCharacterIds: [],
              access: null,
              participants: [],
              partyMembers: [],
              inspectedMember: null,
              cursors: {},
              selfId: null,
              detail: detail ?? null,
            });
          } else if (status === 'error') {
            track('live_session_failed', { stage: 'host_lost', kind: 'service_unreachable', code: 'broker_lost', message: (detail ?? '').slice(0, 200) });
            set({ detail: detail ?? null });
          }
        },
      },
      { mode, statSlots, sessionId: stableId },
    );
    for (const id of extraIds) session.addCharacter(createStorePort(() => id));
    hostSession = session;
    try {
      const hostId = await session.start();
      if (hostSession !== session) return;
      hostStartedAt = Date.now();
      hostPeakGuests = 0;
      track('live_session_started', { mode });
      set({
        phase: 'active',
        hostId,
        link: buildJoinLink(hostId, 'editor'),
        spectatorLink: buildJoinLink(hostId, 'spectator'),
        linkReusable: hostId === stableId,
      });
    } catch (error) {
      if (hostSession === session) hostSession = null;
      session.stop();
      track('live_session_failed', failureMetadata('start', error));
      set({
        role: 'none',
        phase: 'idle',
        characterId: null,
        selfId: null,
        detail: error instanceof Error ? error.message : 'Could not start the session.',
      });
    }
  },

  joinSession: async (hostId, options) => {
    const previous = get();
    if (previous.role === 'host') hostSession?.stop();
    stopPlayerPublisher();
    guestSession?.leave();
    endGuestTracking('left');

    const requestedRole: ParticipantRole = options?.requestedRole ?? previous.pendingJoinRole ?? 'editor';
    const initialPlayerCharId = options?.playerCharacterId !== undefined
      ? options.playerCharacterId
      : (() => {
        const lastSaved = readLastPlayerCharacterId();
        if (lastSaved && findCharacter(lastSaved) && !useStore.getState().transientCharacterIds.includes(lastSaved)) {
          return lastSaved;
        }
        const activeId = useStore.getState().activeCharacterId;
        return activeId && !useStore.getState().transientCharacterIds.includes(activeId) ? activeId : null;
      })();
    const savedPrefs = readPlayerTablePrefs(initialPlayerCharId);
    const shareSheetWithGm = options?.shareSheetWithGm ?? savedPrefs.shareSheetWithGm ?? previous.shareSheetWithGm;
    const initialMapping = options?.statMapping ?? savedPrefs.mapping ?? {};
    const initialOverrides = savedPrefs.overrides ?? {};
    if (initialPlayerCharId) {
      writeLastPlayerCharacterId(initialPlayerCharId);
      writePlayerTablePrefs(initialPlayerCharId, { shareSheetWithGm });
    }

    // Reconnecting to the same host keeps the local copies instead of opening new ones.
    const reuseId = guestHostId === hostId ? guestCharacterId : null;
    if (guestHostId !== hostId) {
      guestLocalIds.clear();
      guestBoardHostId = null;
      useStore.getState().cleanupTransientCharacters();
    }
    guestHostId = hostId;
    guestCharacterId = reuseId;
    set({
      role: 'guest',
      selfRole: requestedRole,
      phase: 'connecting',
      hostId,
      link: null,
      spectatorLink: null,
      characterId: reuseId,
      ...guestSharedState(),
      access: null,
      guestCharacters: [],
      noCharacter: false,
      playerCharacterId: initialPlayerCharId,
      playerStatMapping: initialMapping,
      playerAutoFieldOverrides: initialOverrides,
      shareSheetWithGm,
      partyMembers: [],
      inspectedMember: null,
      liveFeed: [],
      detail: null,
      participants: [],
      selfId: null,
      cursors: {},
      pendingJoinId: null,
      pendingJoinRole: 'editor',
    });

    const portFor = (hostCharacterId: string): GuestPort => ({
      ...createStorePort(() => guestLocalIds.get(hostCharacterId) ?? null),
      open: (character, openOptions) => {
        const activate = openOptions?.activate !== false;
        const local = useStore.getState()._openSharedCharacter(character, guestLocalIds.get(hostCharacterId) ?? null, {
          keepOthers: guestLocalIds.size > 0,
          activate,
        });
        guestLocalIds.set(hostCharacterId, local);
        if (activate || !guestCharacterId) guestCharacterId = local;
        set({
          ...guestSharedState(),
          ...(activate ? { characterId: local, noCharacter: false } : {}),
        });
      },
    });
    const session = new GuestSession(
      peerTransport,
      portFor,
      get().displayName,
      {
        onCharacters: (characters) => {
          if (guestSession !== session) return;
          const listed = new Set(characters.map((entry) => entry.id));
          // Copies left over from an earlier session of this host that are no longer shared with this player.
          for (const [hostCharacterId, local] of [...guestLocalIds]) {
            if (listed.has(hostCharacterId)) continue;
            guestLocalIds.delete(hostCharacterId);
            if (guestCharacterId === local) guestCharacterId = null;
            discardLocalCopy(local);
          }
          set({ guestCharacters: characters, ...guestSharedState() });
        },
        onNavigate: (hostCharacterId) => {
          if (guestSession !== session) return;
          const local = hostCharacterId ? guestLocalIds.get(hostCharacterId) : undefined;
          if (local && findCharacter(local)) {
            guestCharacterId = local;
            set({ characterId: local, noCharacter: false });
            useStore.getState().selectCharacter(local);
          } else if (hostCharacterId === null) {
            guestCharacterId = null;
            // Flag the blank screen first so the navigation is not reported back as "on my own sheet".
            set({ characterId: null, noCharacter: true });
            useStore.setState({ activeCharacterId: null });
          }
        },
        onCharacterClosed: (hostCharacterId) => {
          if (guestSession !== session) return;
          const local = guestLocalIds.get(hostCharacterId);
          guestLocalIds.delete(hostCharacterId);
          if (!local) return;
          const wasActive = useStore.getState().activeCharacterId === local;
          if (guestCharacterId === local) guestCharacterId = null;
          // The screen stays blank until the host's next character arrives.
          if (wasActive) set({ characterId: null, noCharacter: true });
          discardLocalCopy(local);
          set(guestSharedState());
        },
        onSessionConfig: ({ mode, role, statSlots, boardId }) => {
          if (guestSession !== session) return;
          guestBoardHostId = boardId ?? null;
          // Reconnect only supplies one snapshot. Refresh retained copies and the board without changing the current view.
          const restoreIds = new Set(guestLocalIds.keys());
          if (boardId) restoreIds.add(boardId);
          for (const id of restoreIds) session.openCharacter(id, { activate: false });
          const playerChar = findCharacter(get().playerCharacterId);
          const existingMapping = get().playerStatMapping;
          let mapping: PartyStatMapping = {};
          if (playerChar) {
            // Preserve saved per-slot manual overrides and auto-fill any new GM stat slots.
            const auto = autoMapPartyStats(playerChar, statSlots);
            mapping = { ...auto };
            for (const slot of statSlots) {
              if (existingMapping[slot.id]) mapping[slot.id] = existingMapping[slot.id];
            }
          }
          set({ sessionMode: mode, selfRole: role, statSlots, playerStatMapping: mapping, ...guestSharedState() });
          if (mode === 'table') {
            setTimeout(() => startPlayerPublisher(), 0);
          }
        },
        onRoleChanged: (newRole) => {
          if (guestSession === session) set({ selfRole: newRole });
        },
        onParticipants: (participants) => {
          if (guestSession === session) set({ participants, cursors: onlyParticipants(get().cursors, participants) });
        },
        onCursor: (id, at) => {
          if (guestSession === session) set({ cursors: withCursor(get().cursors, id, at) });
        },
        onTimeline: (entry, entryCharacterId) => {
          if (guestSession !== session) return;
          const local = entryCharacterId ? guestLocalIds.get(entryCharacterId) : get().boardCharacterId ?? guestCharacterId;
          if (local) addRemoteTimelineEntry(local, entry);
          pushFeedEntry(entry);
        },
        onParty: (partyMembers) => {
          if (guestSession === session) set({ partyMembers });
        },
        onStatSlots: (slots) => {
          if (guestSession !== session) return;
          const playerChar = findCharacter(get().playerCharacterId);
          const currentMapping = get().playerStatMapping;
          const nextMapping: PartyStatMapping = { ...currentMapping };
          if (playerChar) {
            const auto = autoMapPartyStats(playerChar, slots);
            for (const slot of slots) {
              if (!nextMapping[slot.id]) nextMapping[slot.id] = auto[slot.id] ?? { kind: 'none' };
            }
          }
          set({ statSlots: slots, playerStatMapping: nextMapping });
          publishPlayerPartyState(true);
        },
        onSheetInspectRequested: (active) => {
          if (guestSession !== session) return;
          gmInspectStreaming = active;
          if (active && get().shareSheetWithGm) {
            const playerChar = findCharacter(get().playerCharacterId);
            if (playerChar) guestSession?.sendSheetSnapshot(playerChar);
          }
        },
        onIdentity: (id) => {
          if (guestSession === session) set({ selfId: id });
        },
        onStatus: (status, detail) => {
          if (guestSession !== session) return;
          if (status === 'connecting') return;
          if (status === 'active' && guestActiveAt === null) {
            guestActiveAt = Date.now();
            track('live_session_joined', { participants: get().participants.length, reconnected: reuseId !== null, mode: get().sessionMode });
          } else if (status !== 'active') {
            stopPlayerPublisher();
            stopViewingReports();
            endGuestTracking(findCharacter(guestCharacterId) ? (status === 'ended' ? 'host_ended' : 'connection_lost') : 'left');
          }
          // After the host ends the session or the connection drops, the copy stays on screen.
          const gone = !findCharacter(guestCharacterId);
          if (gone && status === 'ended') {
            guestSession = null;
            guestCharacterId = null;
            guestHostId = null;
            guestBoardHostId = null;
            guestLocalIds.clear();
            set({
              role: 'none',
              phase: 'idle',
              hostId: null,
              characterId: null,
              boardCharacterId: null,
              sharedCharacterIds: [],
              guestCharacters: [],
              noCharacter: false,
              participants: [],
              partyMembers: [],
              selfId: null,
              cursors: {},
              detail: null,
            });
            return;
          }
          set({ phase: status, detail: detail ?? null, ...(status === 'active' ? {} : { cursors: {} }) });
        },
      },
      { requestedRole, clientId: getOrCreateClientId() },
    );
    guestSession = session;
    startViewingReports();
    try {
      await session.join(hostId);
    } catch (error) {
      if (guestSession !== session) return;
      guestSession = null;
      stopPlayerPublisher();
      stopViewingReports();
      session.leave();
      track('live_session_failed', failureMetadata('join', error));
      const hadCopy = findCharacter(guestCharacterId) !== undefined;
      if (!hadCopy) {
        guestCharacterId = null;
        guestHostId = null;
        guestBoardHostId = null;
        guestLocalIds.clear();
      }
      set({
        role: hadCopy ? 'guest' : 'none',
        phase: hadCopy ? 'lost' : 'idle',
        hostId: hadCopy ? hostId : null,
        pendingJoinId: hadCopy ? null : hostId,
        pendingJoinRole: hadCopy ? 'editor' : requestedRole,
        detail: error instanceof Error ? error.message : 'Could not join the session.',
      });
    }
  },

  leaveSession: () => {
    const { role, playerCharacterId } = get();
    stopPlayerPublisher();
    stopViewingReports();
    if (role === 'host') {
      hostSession?.stop();
      hostSession = null;
    } else if (role === 'guest') {
      guestSession?.leave();
      endGuestTracking('left');
      guestSession = null;
      guestCharacterId = null;
      guestHostId = null;
      guestBoardHostId = null;
      guestLocalIds.clear();
      useStore.getState().cleanupTransientCharacters();
      if (playerCharacterId && findCharacter(playerCharacterId)) {
        useStore.getState().selectCharacter(playerCharacterId);
      }
    }
    set({
      role: 'none',
      phase: 'idle',
      locked: false,
      hostId: null,
      link: null,
      spectatorLink: null,
      characterId: null,
      boardCharacterId: null,
      sharedCharacterIds: [],
      access: null,
      guestCharacters: [],
      noCharacter: false,
      playerCharacterId: null,
      participants: [],
      partyMembers: [],
      inspectedMember: null,
      pendingTokenPlacement: null,
      liveFeed: [],
      selfId: null,
      cursors: {},
      detail: null,
      dialogOpen: false,
    });
  },

  renewInviteLink: async () => {
    const { role, characterId, sessionMode, statSlots, sharedCharacterIds } = get();
    if (role !== 'host' || !characterId) return;
    hostSession?.stop();
    readStableHostId(true);
    await get().startHosting(characterId, { mode: sessionMode, statSlots, characterIds: sharedCharacterIds });
  },

  addSharedCharacter: (characterId) => {
    const { role } = get();
    if (role !== 'host' || !hostSession) return;
    if (!findCharacter(characterId) || useStore.getState().transientCharacterIds.includes(characterId)) return;
    hostSession.addCharacter(createStorePort(() => characterId));
  },

  removeSharedCharacter: (characterId, redirectTo) => {
    if (get().role !== 'host') return;
    hostSession?.removeCharacter(characterId, redirectTo);
  },

  setStartCharacter: (characterId) => {
    if (get().role !== 'host') return;
    hostSession?.setStartCharacter(characterId);
  },

  setCharacterAccess: (target, characterId, allowed, redirectTo) => {
    if (get().role !== 'host') return;
    hostSession?.setAccess(target, characterId, allowed, redirectTo);
  },

  openSharedCharacter: (hostCharacterId) => {
    if (get().role !== 'guest') return;
    guestSession?.openCharacter(hostCharacterId);
  },

  sendCursor: (at) => {
    const { phase, role, sharedCharacterIds } = get();
    if (phase !== 'active') return;
    // Only share cursors when viewing a shared Table/Co-Edit character.
    const activeId = useStore.getState().activeCharacterId;
    if (!activeId || !sharedCharacterIds.includes(activeId)) {
      if (role === 'host') hostSession?.sendCursor(null);
      else guestSession?.sendCursor(null);
      return;
    }
    if (role === 'host') hostSession?.sendCursor(at);
    else guestSession?.sendCursor(at);
  },

  saveGuestCopy: () => {
    const character = findCharacter(guestCopyId(get(), useStore.getState().activeCharacterId));
    if (!character || get().role !== 'guest') return false;
    useStore.getState().importCharacter(character, 'unknown');
    track('live_session_copy_saved');
    return true;
  },

  setLocked: (locked) => {
    if (get().role !== 'host' || !hostSession) return;
    hostSession.setLocked(locked);
    set({ locked });
  },

  setGuestRole: (guestId, role) => {
    if (get().role !== 'host' || !hostSession) return;
    hostSession.setGuestRole(guestId, role);
  },

  kickGuest: (guestId) => {
    if (get().role !== 'host' || !hostSession) return;
    hostSession.kickGuest(guestId);
  },

  setStatSlots: (slots) => {
    set({ statSlots: slots });
    const { role, characterId } = get();
    if (role === 'host' && hostSession) {
      hostSession.setStatSlots(slots);
      if (characterId) useStore.getState().setCharacterTableStatSlots(characterId, slots);
    }
  },

  setPlayerCharacter: (characterId, mapping) => {
    const character = findCharacter(characterId);
    const saved = readPlayerTablePrefs(characterId);
    let nextMapping: PartyStatMapping = {};
    if (character) {
      if (mapping) {
        nextMapping = mapping;
      } else {
        const auto = autoMapPartyStats(character, get().statSlots);
        nextMapping = { ...auto };
        for (const slot of get().statSlots) {
          if (saved.mapping?.[slot.id]) nextMapping[slot.id] = saved.mapping[slot.id];
        }
      }
    }
    const nextOverrides = saved.overrides ?? {};
    const nextShare = saved.shareSheetWithGm ?? get().shareSheetWithGm;
    writeLastPlayerCharacterId(characterId);
    set({
      playerCharacterId: characterId,
      playerStatMapping: nextMapping,
      playerAutoFieldOverrides: nextOverrides,
      shareSheetWithGm: nextShare,
    });
    if (get().role === 'guest' && get().phase === 'active' && get().sessionMode === 'table') {
      startPlayerPublisher();
    }
  },

  setPlayerStatMapping: (mapping) => {
    set({ playerStatMapping: mapping });
    writePlayerTablePrefs(get().playerCharacterId, { mapping });
    publishPlayerPartyState(true);
  },

  setPlayerAutoFieldOverrides: (overrides) => {
    set({ playerAutoFieldOverrides: overrides });
    writePlayerTablePrefs(get().playerCharacterId, { overrides });
    publishPlayerPartyState(true);
  },

  setShareSheetWithGm: (share) => {
    set({ shareSheetWithGm: share });
    writePlayerTablePrefs(get().playerCharacterId, { shareSheetWithGm: share });
    publishPlayerPartyState(true);
  },

  setWhisperMode: (enabled) => set({ whisperMode: enabled }),

  inspectPartyMember: (participantId) => {
    if (get().role !== 'host' || !hostSession) return;
    hostSession.inspectGuest(participantId);
    set({ inspectedMember: participantId ? { participantId, character: null } : null });
  },

  setPendingTokenPlacement: (pending) => set({ pendingTokenPlacement: pending }),

  switchTableView: (view) => {
    const { phase, boardCharacterId, playerCharacterId } = get();
    if (view === 'table' && phase === 'active' && guestBoardHostId) {
      get().openSharedCharacter(guestBoardHostId);
    } else {
      const target = view === 'table' ? boardCharacterId : playerCharacterId;
      if (target && findCharacter(target)) useStore.getState().selectCharacter(target);
    }
  },
}));

setLiveTimelineBridge({
  authorFor: (characterId) => {
    const { phase, role, sessionMode, sharedCharacterIds, playerCharacterId, participants, selfId, whisperMode } = useSessionStore.getState();
    if (phase !== 'active') return null;
    const isShared = sharedCharacterIds.includes(characterId);
    const isPlayerInTable = sessionMode === 'table' && role === 'guest' && characterId === playerCharacterId;
    if (!isShared && !isPlayerInTable) return null;
    const self = participants.find((participant) => participant.id === selfId);
    if (!self) return null;
    const visibility: TimelineVisibility = whisperMode
      ? (role === 'host' ? 'secret' : 'whisper')
      : 'public';
    return {
      author: self.name,
      authorColor: self.color,
      ...(visibility !== 'public' ? { visibility } : {}),
    };
  },
  publish: (characterId, entry, visibility) => {
    const { role, sessionMode, boardCharacterId: sharedId, playerCharacterId } = useSessionStore.getState();
    // In Table Mode, also mirror a guest's own-character roll/event onto their local Table copy's timeline.
    if (sessionMode === 'table' && role === 'guest' && characterId === playerCharacterId && sharedId) {
      const self = useSessionStore.getState().participants.find((p) => p.id === useSessionStore.getState().selfId);
      if (self) {
        addRemoteTimelineEntry(sharedId, {
          ...entry,
          author: self.name,
          authorColor: self.color,
          ...(visibility === 'whisper' ? { visibility: 'whisper' } : {}),
        });
      }
    }
    if (role === 'host') {
      hostSession?.sendTimeline(entry, visibility ?? 'public', characterId);
    } else {
      guestSession?.sendTimeline(entry, visibility === 'whisper' ? 'whisper' : 'public', hostCharacterIdOf(characterId));
    }
  },
});
