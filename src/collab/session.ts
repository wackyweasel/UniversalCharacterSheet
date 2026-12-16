import type { Character, Sheet, Widget } from '../types';
import {
  MAX_GUESTS,
  PARTICIPANT_COLORS,
  PROTOCOL_VERSION,
  SessionError,
  cleanName,
  parseGuestMessage,
  parseHostMessage,
  type Connection,
  type CursorUpdate,
  type HostEndpoint,
  type HostMessage,
  type Participant,
  type ParticipantRole,
  type SessionMode,
  type SharedCharacterInfo,
  type SharedTimelineEntry,
  type SharedTimelineVisibility,
  type TimelineEntry,
  type Transport,
} from './protocol';
import type { PartyMemberSnapshot, PartyStatSlot } from './partyStats';
import { CharacterSync, type CharacterPort } from './sync';
import { applyCharacterPatch, diffCharacters, type Patch } from './patch';
import {
  DEFAULT_VISION_RADIUS,
  computeTokenVisibleCells,
  getTokenVisionOwnerKey,
  mergePlayerExploredCells,
} from '../utils/gridMapTactics';

export type SessionStatus = 'connecting' | 'active' | 'ended' | 'lost' | 'error';

export const GM_HIDDEN_PLACEHOLDER_SHEET_ID = '__gm_hidden__';

export interface SessionCallbacks {
  onParticipants(participants: Participant[]): void;
  onStatus(status: SessionStatus, detail?: string): void;
  /** Another participant's pointer moved; the host's own id is `host`. */
  onCursor?(id: string, at: CursorUpdate): void;
  /** Someone else logged a timeline entry, on this shared character when the id is given. */
  onTimeline?(entry: SharedTimelineEntry, characterId?: string): void;
  /** Host callback: who can open which shared character, or where guests are, changed. */
  onAccess?(state: AccessState): void;
  /** Guest callback: the shared characters this guest can open (all of them are listed, loaded or not). */
  onCharacters?(characters: SharedCharacterInfo[]): void;
  /** Guest callback: show this shared character's local copy, or nothing when `null`. */
  onNavigate?(characterId: string | null): void;
  /** Guest callback: the local copy of a shared character is no longer kept in sync and can be discarded. */
  onCharacterClosed?(characterId: string): void;
  /** Tells this side which participant id is its own. */
  onIdentity?(id: string): void;
  /** Tells a guest the session mode and their current role. */
  onSessionConfig?(config: { mode: SessionMode; role: ParticipantRole; statSlots: PartyStatSlot[]; boardId?: string }): void;
  /** Tells a guest their role was changed live by the host. */
  onRoleChanged?(role: ParticipantRole): void;
  /** Updated party roster snapshots in Table mode. */
  onParty?(members: PartyMemberSnapshot[]): void;
  /** Updated GM stat slots in Table mode. */
  onStatSlots?(slots: PartyStatSlot[]): void;
  /** Host callback: a guest sent a read-only snapshot of their character for GM inspection. */
  onGuestSheetSnapshot?(participantId: string, character: Character): void;
  /** Guest callback: host started or stopped inspecting this guest's character sheet. */
  onSheetInspectRequested?(active: boolean): void;
}

export interface HostSessionOptions {
  mode?: SessionMode;
  statSlots?: PartyStatSlot[];
  /** Session id to reuse so the invite link stays the same between sessions. */
  sessionId?: string;
}

export interface GuestSessionOptions {
  requestedRole?: ParticipantRole;
  /** Persistent browser/player identifier so tokens & explored fog memory auto-relink across sessions. */
  clientId?: string;
}

const JOIN_TIMEOUT_MS = 20_000;
const END_GRACE_MS = 150;

function filterVisibleWidget(widget: Widget): Widget {
  if (widget.type !== 'GRID_MAP' || !widget.data.gridMapTokens) {
    return widget;
  }
  let changed = false;
  const visibleTokens = [];
  for (const token of widget.data.gridMapTokens) {
    if (token.hidden) {
      changed = true;
      continue;
    }
    if (token.attributes?.some((attr) => attr.visibleToPlayers === false)) {
      changed = true;
      visibleTokens.push({
        ...token,
        attributes: token.attributes.filter((attr) => attr.visibleToPlayers !== false),
      });
    } else {
      visibleTokens.push(token);
    }
  }
  if (!changed) return widget;
  return {
    ...widget,
    data: {
      ...widget.data,
      gridMapTokens: visibleTokens,
    },
  };
}

/**
 * Strips GM-only sheets and hidden Grid Map tokens before sending host state to guests,
 * so secret GM content is never transmitted over the wire.
 */
export function filterVisibleCharacter(character: Character): Character {
  const visibleSheets: Sheet[] = character.sheets
    .filter((sheet) => !sheet.gmOnly)
    .map((sheet) => {
      const widgets = sheet.widgets.map(filterVisibleWidget);
      const changed = widgets.some((widget, index) => widget !== sheet.widgets[index]);
      return changed ? { ...sheet, widgets } : sheet;
    });

  if (visibleSheets.length === 0) {
    return {
      ...character,
      sheets: [{ id: GM_HIDDEN_PLACEHOLDER_SHEET_ID, name: 'Table', widgets: [] }],
      activeSheetId: GM_HIDDEN_PLACEHOLDER_SHEET_ID,
    };
  }

  const activeSheetId = visibleSheets.some((sheet) => sheet.id === character.activeSheetId)
    ? character.activeSheetId
    : visibleSheets[0].id;

  return {
    ...character,
    sheets: visibleSheets,
    activeSheetId,
  };
}

function mergeVisibleWidgetIntoHost(hostWidget: Widget | undefined, updatedWidget: Widget): Widget {
  if (!hostWidget || hostWidget.type !== 'GRID_MAP' || updatedWidget.type !== 'GRID_MAP') {
    return updatedWidget;
  }
  const hiddenTokens = (hostWidget.data.gridMapTokens ?? []).filter((token) => token.hidden);
  const hostTokensById = new Map((hostWidget.data.gridMapTokens ?? []).map((token) => [token.id, token]));
  // Preserve GM-only token attributes (`visibleToPlayers === false`) that were stripped from the guest view.
  const updatedTokens = (updatedWidget.data.gridMapTokens ?? [])
    .filter((token) => !token.hidden)
    .map((token) => {
      const hostToken = hostTokensById.get(token.id);
      const gmOnlyAttrs = hostToken?.attributes?.filter((attr) => attr.visibleToPlayers === false) ?? [];
      if (gmOnlyAttrs.length === 0) return token;
      const guestAttrs = (token.attributes ?? []).filter((attr) => attr.visibleToPlayers !== false);
      const guestIds = new Set(guestAttrs.map((attr) => attr.id));
      return {
        ...token,
        attributes: [...guestAttrs, ...gmOnlyAttrs.filter((attr) => !guestIds.has(attr.id))],
      };
    });
  const locked = hostWidget.data.gridMapLockedForPlayers !== false;
  // Even on a GM-locked map, players are allowed to toggle `isOpen` on existing doors (but cannot add/remove/move walls or doors).
  let doorToggled = false;
  const mergedWalls = locked
    ? (() => {
      const hostWalls = hostWidget.data.gridMapWalls;
      if (!hostWalls) return hostWalls;
      const guestById = new Map((updatedWidget.data.gridMapWalls ?? []).map((w) => [w.id, w]));
      let changed = false;
      const next = hostWalls.map((wall) => {
        if (wall.kind !== 'door') return wall;
        const guestWall = guestById.get(wall.id);
        if (!guestWall || Boolean(guestWall.isOpen) === Boolean(wall.isOpen)) return wall;
        changed = true;
        doorToggled = true;
        return { ...wall, isOpen: Boolean(guestWall.isOpen) };
      });
      return changed ? next : hostWalls;
    })()
    : updatedWidget.data.gridMapWalls;

  const baseData = locked
    ? {
      ...updatedWidget.data,
      gridMapWalls: mergedWalls,
      gridMapFogEnabled: hostWidget.data.gridMapFogEnabled,
      gridMapFogDefaultHidden: hostWidget.data.gridMapFogDefaultHidden,
      gridMapFogCells: hostWidget.data.gridMapFogCells,
      gridMapDynamicVision: hostWidget.data.gridMapDynamicVision,
      gridMapFogExploration: hostWidget.data.gridMapFogExploration,
      gridMapDefaultVisionRadius: hostWidget.data.gridMapDefaultVisionRadius,
      gridMapPlayerExplored: hostWidget.data.gridMapPlayerExplored,
      gridMapTemplates: hostWidget.data.gridMapTemplates,
      gridMapLockedForPlayers: hostWidget.data.gridMapLockedForPlayers,
      gridMapBackgroundImage: hostWidget.data.gridMapBackgroundImage,
      gridMapBackgroundWidthCells: hostWidget.data.gridMapBackgroundWidthCells,
      gridMapBackgroundOffsetX: hostWidget.data.gridMapBackgroundOffsetX,
      gridMapBackgroundOffsetY: hostWidget.data.gridMapBackgroundOffsetY,
    }
    : updatedWidget.data;

  // Authoritatively record per-player explored cells whenever a linked token moves or a door opens under Dynamic Fog of War.
  let nextExplored = baseData.gridMapPlayerExplored;
  if (baseData.gridMapFogEnabled && baseData.gridMapDynamicVision !== false && baseData.gridMapFogExploration !== false) {
    const walls = baseData.gridMapWalls ?? [];
    const gridType = baseData.gridMapGridType ?? 'square';
    const defaultRadius = baseData.gridMapDefaultVisionRadius ?? DEFAULT_VISION_RADIUS;
    const prevById = new Map((hostWidget.data.gridMapTokens ?? []).map((t) => [t.id, t]));
    for (const token of updatedTokens) {
      if (!token.linkedParticipantId) continue;
      const prev = prevById.get(token.id);
      if (doorToggled || !prev || prev.column !== token.column || prev.row !== token.row || prev.visionRadius !== token.visionRadius) {
        const visible = computeTokenVisibleCells(token, walls, gridType, defaultRadius);
        nextExplored = mergePlayerExploredCells(nextExplored, getTokenVisionOwnerKey(token), visible);
      }
    }
  }

  return {
    ...updatedWidget,
    data: {
      ...baseData,
      ...(nextExplored !== undefined ? { gridMapPlayerExplored: nextExplored } : {}),
      gridMapTokens: hiddenTokens.length > 0 ? [...updatedTokens, ...hiddenTokens] : updatedTokens,
    },
  };
}

/**
 * Merges a guest-patched public view back into the full host character,
 * keeping all `gmOnly` sheets and hidden GM Grid Map tokens untouched.
 */
export function mergeVisibleIntoHost(hostCharacter: Character, updatedVisible: Character): Character {
  const realUpdatedSheets = updatedVisible.sheets.filter((sheet) => sheet.id !== GM_HIDDEN_PLACEHOLDER_SHEET_ID);
  const updatedById = new Map(realUpdatedSheets.map((sheet) => [sheet.id, sheet]));
  const hostById = new Map(hostCharacter.sheets.map((sheet) => [sheet.id, sheet]));

  const mergedSheets: Sheet[] = [];
  const placed = new Set<string>();

  for (const hostSheet of hostCharacter.sheets) {
    if (hostSheet.gmOnly) {
      mergedSheets.push(hostSheet);
      placed.add(hostSheet.id);
      continue;
    }
    const updated = updatedById.get(hostSheet.id);
    if (!updated) continue;
    const hostWidgetsById = new Map(hostSheet.widgets.map((widget) => [widget.id, widget]));
    mergedSheets.push({
      ...updated,
      gmOnly: false,
      widgets: updated.widgets.map((widget) => mergeVisibleWidgetIntoHost(hostWidgetsById.get(widget.id), widget)),
    });
    placed.add(hostSheet.id);
  }

  // Append any brand-new sheets added by an editor guest.
  for (const updated of realUpdatedSheets) {
    if (placed.has(updated.id) || hostById.get(updated.id)?.gmOnly) continue;
    mergedSheets.push({ ...updated, gmOnly: false });
  }

  const finalSheets = mergedSheets.length > 0 ? mergedSheets : hostCharacter.sheets;
  const activeSheetId = finalSheets.some((sheet) => sheet.id === hostCharacter.activeSheetId)
    ? hostCharacter.activeSheetId
    : finalSheets[0].id;

  return {
    ...updatedVisible,
    id: hostCharacter.id,
    sheets: finalSheets,
    activeSheetId,
  };
}

function createVisiblePort(hostPort: CharacterPort): CharacterPort {
  return {
    get: () => {
      const current = hostPort.get();
      return current ? filterVisibleCharacter(current) : undefined;
    },
    replace: (updatedVisible) => {
      const current = hostPort.get();
      if (!current) return;
      hostPort.replace(mergeVisibleIntoHost(current, updatedVisible));
    },
    subscribe: (listener) => hostPort.subscribe(listener),
  };
}

interface Guest {
  id: string;
  name: string;
  color: string;
  role: ParticipantRole;
  connection: Connection;
  /** Ids of the shared characters this guest may open and edit. */
  access: Set<string>;
  /** The shared character the guest is looking at, or null when they are on another sheet (such as their own) or on none. */
  viewing: string | null;
  /** The guest has no shared character to show and sees a blank screen. */
  blank: boolean;
}

interface SharedEntry {
  id: string;
  port: CharacterPort;
  visiblePort: CharacterPort;
  sync: CharacterSync;
}

/** What each guest can open, for the host's access controls. */
export interface AccessState {
  characters: SharedCharacterInfo[];
  /** The character new guests start on. */
  startId: string;
  /** In Table mode, the shared board, which every player can always open. */
  boardId?: string;
  /** Characters every guest (including later joiners) can open. */
  everyone: string[];
  guests: Record<string, { access: string[]; viewing: string | null }>;
}

/** Owns the shared characters: every change from a guest goes through them, and it tells everyone else. */
export class HostSession {
  private readonly guests = new Map<string, Guest>();
  private readonly party = new Map<string, PartyMemberSnapshot>();
  private readonly entries = new Map<string, SharedEntry>();
  private readonly everyone = new Set<string>();
  /** What a guest could open when they left, so a reconnecting guest gets the same access back. */
  private readonly accessMemory = new Map<string, { access: Set<string>; viewing: string | null }>();
  private readonly mode: SessionMode;
  private readonly sessionId: string | undefined;
  private statSlots: PartyStatSlot[];
  private locked = false;
  private inspectingGuestId: string | null = null;
  private endpoint: HostEndpoint | null = null;
  private startId = '';
  /** In Table mode, the shared board: every player can always open it and it cannot be removed. */
  private readonly boardId: string | null;
  private started = false;
  private stopped = false;

  constructor(
    private readonly transport: Transport,
    port: CharacterPort,
    private readonly hostName: string,
    private readonly callbacks: SessionCallbacks,
    options: HostSessionOptions = {},
  ) {
    this.mode = options.mode ?? 'coedit';
    this.sessionId = options.sessionId;
    this.statSlots = options.statSlots ?? [];
    this.startId = this.addEntry(port) ?? '';
    this.boardId = this.mode === 'table' && this.startId ? this.startId : null;
    if (this.boardId) this.everyone.add(this.boardId);
  }

  /** Starts accepting guests and returns the id they join with. */
  async start(): Promise<string> {
    const endpoint = await this.transport.host(this.sessionId);
    this.endpoint = endpoint;
    this.started = true;
    for (const entry of this.entries.values()) entry.sync.start();
    endpoint.onConnection((connection) => this.accept(connection));
    endpoint.onLost((reason) => this.callbacks.onStatus('error', reason));
    this.callbacks.onStatus('active');
    this.callbacks.onParticipants(this.participants());
    this.callbacks.onParty?.([]);
    this.announceAccess();
    return endpoint.id;
  }

  stop(status: SessionStatus = 'ended', detail?: string): void {
    if (this.stopped) return;
    this.stopped = true;
    for (const entry of this.entries.values()) {
      entry.sync.flush();
      entry.sync.stop();
    }
    this.broadcast({ t: 'end', reason: detail });
    const guests = [...this.guests.values()];
    const endpoint = this.endpoint;
    this.guests.clear();
    this.party.clear();
    this.inspectingGuestId = null;
    // Closing right away can drop the message that tells guests the session is over.
    setTimeout(() => {
      for (const guest of guests) guest.connection.close();
      endpoint?.close();
    }, END_GRACE_MS);
    this.callbacks.onStatus(status, detail);
    this.callbacks.onParticipants([]);
    this.callbacks.onParty?.([]);
  }

  /** Shares another character. Guests can only open it once given access. */
  addCharacter(port: CharacterPort): boolean {
    if (this.stopped) return false;
    const id = this.addEntry(port);
    if (!id) return false;
    if (this.started) this.entries.get(id)?.sync.start();
    this.announceAccess();
    return true;
  }

  /**
   * Stops sharing a character. Guests on it are sent to `redirectTo` when they can open it, otherwise to
   * another character they can open, otherwise to nothing. The last shared character cannot be removed.
   */
  removeCharacter(characterId: string, redirectTo?: string | null): boolean {
    const entry = this.entries.get(characterId);
    if (!entry || this.entries.size <= 1 || this.stopped || characterId === this.boardId) return false;
    entry.sync.flush();
    entry.sync.stop();
    this.entries.delete(characterId);
    this.everyone.delete(characterId);
    if (this.startId === characterId) this.startId = this.entries.keys().next().value as string;
    for (const guest of this.guests.values()) {
      if (guest.access.delete(characterId)) this.sendAccess(guest, characterId, redirectTo);
    }
    for (const memory of this.accessMemory.values()) memory.access.delete(characterId);
    this.announceAccess();
    return true;
  }

  /** The character guests start on when they join. */
  setStartCharacter(characterId: string): void {
    if (this.boardId === null && this.entries.has(characterId)) {
      this.startId = characterId;
      this.announceAccess();
    }
  }

  /**
   * Gives a guest (or `'all'` guests, including later joiners) access to a character, or takes it away.
   * A guest who was on a character they lose is sent to `redirectTo` when they can open it.
   */
  setAccess(target: string | 'all', characterId: string, allowed: boolean, redirectTo?: string | null): void {
    if (this.stopped || !this.entries.has(characterId) || (!allowed && characterId === this.boardId)) return;
    const guests = target === 'all' ? [...this.guests.values()] : [this.guests.get(target)].filter((guest): guest is Guest => Boolean(guest));
    if (target === 'all') {
      if (allowed) this.everyone.add(characterId);
      else this.everyone.delete(characterId);
    }
    for (const guest of guests) {
      if (guest.access.has(characterId) === allowed) continue;
      if (allowed) guest.access.add(characterId);
      else guest.access.delete(characterId);
      this.sendAccess(guest, allowed ? undefined : characterId, redirectTo, allowed ? characterId : undefined);
    }
    if (target === 'all') {
      for (const memory of this.accessMemory.values()) {
        if (allowed) memory.access.add(characterId);
        else memory.access.delete(characterId);
      }
    }
    this.announceAccess();
  }

  getAccess(): AccessState {
    return {
      characters: this.sharedCharacters(),
      startId: this.startId,
      boardId: this.boardId ?? undefined,
      everyone: [...this.everyone],
      guests: Object.fromEntries([...this.guests.values()].map((guest) => [guest.id, { access: [...guest.access], viewing: guest.viewing }])),
    };
  }

  setLocked(locked: boolean): void {
    this.locked = locked;
  }

  isLocked(): boolean {
    return this.locked;
  }

  setGuestRole(guestId: string, role: ParticipantRole): void {
    const guest = this.guests.get(guestId);
    if (!guest || guest.role === role || this.stopped) return;
    guest.role = role;
    guest.connection.send({ t: 'role', role });
    this.announcePeers();
  }

  kickGuest(guestId: string, reason = 'You were removed from the session by the host.'): void {
    const guest = this.guests.get(guestId);
    if (!guest || this.stopped) return;
    this.guests.delete(guestId);
    this.accessMemory.delete(guestId);
    const removedParty = this.party.delete(guestId);
    if (this.inspectingGuestId === guestId) this.inspectingGuestId = null;
    guest.connection.send({ t: 'end', reason });
    setTimeout(() => guest.connection.close(), END_GRACE_MS);
    this.announcePeers();
    this.announceAccess();
    if (removedParty) this.announceParty();
  }

  setStatSlots(slots: PartyStatSlot[]): void {
    if (this.stopped) return;
    this.statSlots = slots;
    this.broadcast({ t: 'statSlots', slots });
  }

  inspectGuest(guestId: string | null): void {
    if (this.stopped || this.inspectingGuestId === guestId) return;
    if (this.inspectingGuestId) {
      this.guests.get(this.inspectingGuestId)?.connection.send({ t: 'sheetRequest', active: false });
    }
    this.inspectingGuestId = guestId;
    if (guestId) {
      this.guests.get(guestId)?.connection.send({ t: 'sheetRequest', active: true });
    }
  }

  private addEntry(port: CharacterPort): string | null {
    const id = port.get()?.id;
    if (!id || this.entries.has(id)) return null;
    const visiblePort = createVisiblePort(port);
    this.entries.set(id, {
      id,
      port,
      visiblePort,
      sync: new CharacterSync(
        visiblePort,
        (patch) => this.sendToAccess(id, { t: 'patch', c: id, patch }),
        () => this.onCharacterGone(id),
      ),
    });
    return id;
  }

  private onCharacterGone(id: string): void {
    // Removing the only shared character (or the Table board) ends the session; otherwise the others carry on without it.
    if (this.entries.size <= 1 || id === this.boardId) {
      this.stop('ended', 'The shared character was removed.');
      return;
    }
    this.removeCharacter(id);
  }

  private sharedCharacters(ids?: Iterable<string>): SharedCharacterInfo[] {
    const wanted = ids ? new Set(ids) : null;
    return [...this.entries.values()]
      .filter((entry) => !wanted || wanted.has(entry.id))
      .map((entry) => ({ id: entry.id, name: entry.port.get()?.name || 'Character' }));
  }

  private startFor(access: ReadonlySet<string>, preferred: string | null): string | null {
    if (preferred && access.has(preferred) && this.entries.has(preferred)) return preferred;
    if (access.has(this.startId)) return this.startId;
    return [...this.entries.keys()].find((id) => access.has(id)) ?? null;
  }

  /** Tells a guest what they can open now, and where to go if they lost the character they were on or had nothing open. */
  private sendAccess(guest: Guest, lost?: string, redirectTo?: string | null, gained?: string): void {
    let redirect: string | null | undefined;
    if (lost && guest.viewing === lost) {
      redirect = redirectTo && guest.access.has(redirectTo) ? redirectTo : this.startFor(guest.access, null);
    } else if (gained && guest.blank) {
      redirect = gained;
    }
    if (redirect !== undefined) {
      guest.viewing = redirect;
      guest.blank = redirect === null;
    }
    guest.connection.send({
      t: 'access',
      characters: this.sharedCharacters(guest.access),
      ...(redirect !== undefined ? { redirect } : {}),
    });
  }

  private announceAccess(): void {
    this.callbacks.onAccess?.(this.getAccess());
  }

  private sendToAccess(characterId: string, message: HostMessage, exceptId?: string): void {
    for (const guest of this.guests.values()) {
      if (guest.id !== exceptId && guest.access.has(characterId)) guest.connection.send(message);
    }
  }

  private participants(): Participant[] {
    return [
      { id: 'host', name: this.hostName, isHost: true, color: PARTICIPANT_COLORS[0], role: 'editor' },
      ...[...this.guests.values()].map((guest) => ({
        id: guest.id,
        name: guest.name,
        isHost: false,
        color: guest.color,
        role: guest.role,
      })),
    ];
  }

  /** Shares a timeline entry the host logged. Secret host entries never leave the host. */
  sendTimeline(entry: TimelineEntry, visibility: 'public' | 'whisper' | 'secret' = 'public', characterId?: string): void {
    if (this.stopped || visibility === 'secret') return;
    const message: HostMessage = {
      t: 'timeline',
      entry: { ...entry, author: this.hostName, authorColor: PARTICIPANT_COLORS[0] },
      ...(characterId ? { c: characterId } : {}),
    };
    if (characterId && this.entries.has(characterId)) this.sendToAccess(characterId, message);
    else this.broadcast(message);
  }

  /** Shares where the host's own pointer is. */
  sendCursor(at: CursorUpdate): void {
    if (this.stopped) return;
    if (at && [...this.entries.values()].some((entry) => entry.port.get()?.sheets.find((sheet) => sheet.id === at.sheetId)?.gmOnly)) {
      this.broadcast({ t: 'cursor', id: 'host', at: null });
      return;
    }
    this.broadcast({ t: 'cursor', id: 'host', at });
  }

  private freeColor(): string {
    const used = new Set([...this.guests.values()].map((guest) => guest.color));
    return PARTICIPANT_COLORS.find((color, index) => index > 0 && !used.has(color)) ?? PARTICIPANT_COLORS[1];
  }

  private broadcast(message: HostMessage, exceptId?: string): void {
    for (const guest of this.guests.values()) {
      if (guest.id !== exceptId) guest.connection.send(message);
    }
  }

  private announcePeers(): void {
    const peers = this.participants();
    this.broadcast({ t: 'peers', peers });
    this.callbacks.onParticipants(peers);
  }

  private announceParty(): void {
    const members = [...this.party.values()];
    this.broadcast({ t: 'party', members });
    this.callbacks.onParty?.(members);
  }

  private accept(connection: Connection): void {
    let guest: Guest | null = null;

    connection.onMessage((raw) => {
      const message = parseGuestMessage(raw);
      if (!message || this.stopped || !this.started) return;

      if (!guest) {
        if (message.t !== 'hello') return;
        const refusal = message.proto !== PROTOCOL_VERSION
          ? 'This session runs a different version of the app. Reload the page and try again.'
          : this.locked
            ? 'This session is locked by the host.'
            : this.guests.size >= MAX_GUESTS
              ? 'This session is full.'
              : null;
        if (refusal) {
          connection.send({ t: 'reject', reason: refusal });
          connection.close();
          return;
        }
        const assignedRole: ParticipantRole = message.role === 'spectator' ? 'spectator' : 'editor';
        // Reuse the guest's persistent clientId when available and not already occupied, so tokens & explored fog carry over across sessions.
        const preferredId = message.clientId && !this.guests.has(message.clientId)
          ? message.clientId
          : connection.id;
        const remembered = this.accessMemory.get(preferredId);
        // Bulk changes also update disconnected guests' memory. Reapplying defaults would undo individual exceptions.
        const access = new Set(remembered?.access ?? [this.startId, ...this.everyone]);
        const startId = this.startFor(access, remembered?.viewing ?? null);
        // Everything the host did so far is part of the snapshot; later changes reach the guest as patches.
        const startEntry = startId ? this.entries.get(startId) : undefined;
        startEntry?.sync.flush();
        const character = startEntry?.visiblePort.get();
        if (startEntry && !character) return;
        guest = {
          id: preferredId,
          name: message.name,
          color: this.freeColor(),
          role: assignedRole,
          connection,
          access,
          viewing: startId,
          blank: startId === null,
        };
        this.guests.set(guest.id, guest);
        connection.send({
          t: 'welcome',
          you: guest.id,
          mode: this.mode,
          role: guest.role,
          ...(startId && character ? { characterId: startId, character } : {}),
          ...(this.boardId ? { boardId: this.boardId } : {}),
          characters: this.sharedCharacters(access),
          peers: this.participants(),
          statSlots: this.statSlots,
          party: [...this.party.values()],
        });
        this.announcePeers();
        this.announceAccess();
        return;
      }

      if (message.t === 'patch') {
        const entry = this.entries.get(message.c);
        if (!entry || !guest.access.has(message.c)) {
          connection.send({ t: 'ack', n: message.n });
          return;
        }
        // Authoritatively block edits from spectators.
        if (guest.role === 'spectator') {
          connection.send({ t: 'ack', n: message.n });
          return;
        }
        const beforeVisible = entry.visiblePort.get();
        entry.sync.applyRemote(message.patch);
        const afterVisible = entry.visiblePort.get();
        connection.send({ t: 'ack', n: message.n });
        const rawApplied = beforeVisible ? applyCharacterPatch(beforeVisible, message.patch) : undefined;
        const authoritativeDiff = rawApplied && afterVisible ? diffCharacters(rawApplied, afterVisible) : null;
        if (authoritativeDiff && beforeVisible && afterVisible) {
          const fullDiff = diffCharacters(beforeVisible, afterVisible);
          if (fullDiff) this.sendToAccess(message.c, { t: 'patch', c: message.c, patch: fullDiff }, guest.id);
          connection.send({ t: 'patch', c: message.c, patch: authoritativeDiff });
        } else {
          this.sendToAccess(message.c, { t: 'patch', c: message.c, patch: message.patch }, guest.id);
        }
      } else if (message.t === 'open') {
        const entry = this.entries.get(message.c);
        if (!entry || !guest.access.has(message.c)) return;
        entry.sync.flush();
        const character = entry.visiblePort.get();
        if (character) connection.send({ t: 'character', c: message.c, character });
      } else if (message.t === 'viewing') {
        const viewing = message.c !== null && guest.access.has(message.c) ? message.c : null;
        if (guest.viewing === viewing && !guest.blank) return;
        guest.viewing = viewing;
        guest.blank = false;
        this.announceAccess();
      } else if (message.t === 'cursor') {
        this.broadcast({ t: 'cursor', id: guest.id, at: message.at }, guest.id);
        this.callbacks.onCursor?.(guest.id, message.at);
      } else if (message.t === 'timeline') {
        const isWhisper = message.visibility === 'whisper';
        const entry: SharedTimelineEntry = {
          ...message.entry,
          author: guest.name,
          authorColor: guest.color,
          ...(isWhisper ? { visibility: 'whisper' } : {}),
        };
        const characterId = message.c && this.entries.has(message.c) && guest.access.has(message.c) ? message.c : undefined;
        // Whispers go only to the host (GM), never broadcast to other guests.
        if (!isWhisper) {
          const outgoing: HostMessage = { t: 'timeline', entry, ...(characterId ? { c: characterId } : {}) };
          if (characterId) this.sendToAccess(characterId, outgoing, guest.id);
          else this.broadcast(outgoing, guest.id);
        }
        this.callbacks.onTimeline?.(entry, characterId);
      } else if (message.t === 'partyState') {
        if (message.snapshot === null) {
          this.party.delete(guest.id);
        } else {
          this.party.set(guest.id, { ...message.snapshot, participantId: guest.id });
        }
        this.announceParty();
      } else if (message.t === 'sheetSnapshot') {
        this.callbacks.onGuestSheetSnapshot?.(guest.id, message.character);
      }
    });

    connection.onClose(() => {
      if (!guest || this.guests.get(guest.id) !== guest || this.stopped) return;
      this.guests.delete(guest.id);
      this.accessMemory.set(guest.id, { access: guest.access, viewing: guest.viewing });
      const removedParty = this.party.delete(guest.id);
      if (this.inspectingGuestId === guest.id) this.inspectingGuestId = null;
      this.announcePeers();
      this.announceAccess();
      if (removedParty) this.announceParty();
    });
  }
}

export interface GuestPort extends CharacterPort {
  /** Shows the snapshot as a local, unsaved copy of the shared character (reusing it after a reconnect). */
  open(character: Character, options?: { activate?: boolean }): void;
}

/** A temporary copy of each shared character the guest opens, which sends its edits to the host. */
export class GuestSession {
  private connection: Connection | null = null;
  private readonly syncs = new Map<string, CharacterSync>();
  private pending: { n: number; c: string; patch: Patch }[] = [];
  private counter = 0;
  private finished = false;
  private role: ParticipantRole = 'editor';
  private accessible: SharedCharacterInfo[] = [];
  /** The character to show once its snapshot arrives. */
  private wanted: string | null = null;
  private readonly requested = new Set<string>();
  private readonly requestedRole: ParticipantRole;
  private readonly clientId?: string;
  private readonly portFor: (characterId: string) => GuestPort;

  constructor(
    private readonly transport: Transport,
    port: GuestPort | ((characterId: string) => GuestPort),
    private readonly guestName: string,
    private readonly callbacks: SessionCallbacks,
    options: GuestSessionOptions = {},
  ) {
    this.requestedRole = options.requestedRole ?? 'editor';
    this.clientId = options.clientId;
    this.portFor = typeof port === 'function' ? port : () => port;
  }

  /** Resolves once the host has sent the character; rejects if the host cannot be reached or refuses. */
  async join(hostId: string): Promise<void> {
    this.callbacks.onStatus('connecting');
    const connection = await this.transport.join(hostId);
    this.connection = connection;

    await new Promise<void>((resolve, reject) => {
      let welcomed = false;
      const timeout = setTimeout(() => {
        if (welcomed) return;
        reject(new SessionError('The host did not answer. Check the link and try again.', 'host_timeout'));
        this.fail(connection);
      }, JOIN_TIMEOUT_MS);

      connection.onMessage((raw) => {
        const message = parseHostMessage(raw);
        if (!message || this.finished) return;
        switch (message.t) {
          case 'welcome':
            welcomed = true;
            clearTimeout(timeout);
            try {
              this.welcome(message.characterId, message.character, message.characters, message.peers, message.you, message.mode, message.role, message.statSlots, message.party, message.boardId);
            } catch (error) {
              // Without this the join would neither resolve nor reject and stay on "connecting" forever.
              reject(new SessionError(error instanceof Error ? error.message : 'Could not open the shared character.', 'unknown', 'welcome_failed'));
              this.fail(connection);
              break;
            }
            resolve();
            break;
          case 'reject':
            clearTimeout(timeout);
            reject(new SessionError(message.reason, 'rejected'));
            this.fail(connection);
            break;
          case 'patch':
            this.syncs.get(message.c)?.applyRemote(message.patch, this.pending.filter((entry) => entry.c === message.c).map((entry) => entry.patch));
            break;
          case 'character':
            this.receiveCharacter(message.c, message.character);
            break;
          case 'access':
            this.updateAccess(message.characters, message.redirect);
            break;
          case 'ack':
            this.pending = this.pending.filter((entry) => entry.n > message.n);
            break;
          case 'peers':
            this.callbacks.onParticipants(message.peers);
            break;
          case 'role':
            this.role = message.role;
            if (message.role === 'spectator') {
              this.pending = [];
              for (const sync of this.syncs.values()) sync.resetBaseline();
            }
            this.callbacks.onRoleChanged?.(message.role);
            break;
          case 'cursor':
            this.callbacks.onCursor?.(message.id, message.at);
            break;
          case 'timeline':
            this.callbacks.onTimeline?.(message.entry, message.c);
            break;
          case 'party':
            this.callbacks.onParty?.(message.members);
            break;
          case 'statSlots':
            this.callbacks.onStatSlots?.(message.slots);
            break;
          case 'sheetRequest':
            this.callbacks.onSheetInspectRequested?.(message.active);
            break;
          case 'end':
            this.finish('ended', message.reason || 'The host ended the session.');
            break;
        }
      });

      connection.onClose(() => {
        if (!welcomed) {
          clearTimeout(timeout);
          reject(new SessionError('Could not connect to the host.', 'closed'));
        }
        this.finish('lost', 'The connection to the host was lost. The host may have ended the session.');
      });

      connection.send({
        t: 'hello',
        proto: PROTOCOL_VERSION,
        name: cleanName(this.guestName, 'Guest'),
        role: this.requestedRole,
        ...(this.clientId ? { clientId: this.clientId } : {}),
      });
    });
  }

  /** Leaves the session; the local copies stay until the caller removes them. */
  leave(): void {
    this.finished = true;
    this.stopSyncs();
    this.connection?.close();
    this.connection = null;
  }

  /** Opens a shared character, optionally restoring its sync in the background. */
  openCharacter(characterId: string, { activate = true } = {}): void {
    if (this.finished || !this.accessible.some((entry) => entry.id === characterId)) return;
    if (this.syncs.has(characterId)) {
      if (!activate) return;
      this.wanted = null;
      this.callbacks.onNavigate?.(characterId);
      this.reportViewing(characterId);
      return;
    }
    if (activate) this.wanted = characterId;
    if (!this.requested.has(characterId)) {
      this.requested.add(characterId);
      this.connection?.send({ t: 'open', c: characterId });
    }
  }

  /** Tells the host which shared character this guest is looking at (`null` for none). */
  reportViewing(characterId: string | null): void {
    if (!this.finished) this.connection?.send({ t: 'viewing', c: characterId });
  }

  /** Shares a timeline entry this guest logged (public or whisper to GM). */
  sendTimeline(entry: TimelineEntry, visibility: SharedTimelineVisibility = 'public', characterId?: string): void {
    if (!this.finished && this.syncs.size > 0) {
      this.connection?.send({ t: 'timeline', entry, visibility, ...(characterId ? { c: characterId } : {}) });
    }
  }

  /** Shares where this guest's pointer is. */
  sendCursor(at: CursorUpdate): void {
    if (!this.finished && this.syncs.size > 0) this.connection?.send({ t: 'cursor', at });
  }

  /** Sends this guest's compact party snapshot in Table mode. */
  sendPartyState(snapshot: PartyMemberSnapshot | null): void {
    if (!this.finished && this.connection) this.connection.send({ t: 'partyState', snapshot });
  }

  /** Sends this guest's full character sheet to the host when GM inspection is active. */
  sendSheetSnapshot(character: Character): void {
    if (!this.finished && this.connection) this.connection.send({ t: 'sheetSnapshot', character });
  }

  private welcome(
    characterId: string | undefined,
    character: Character | undefined,
    characters: SharedCharacterInfo[],
    peers: Participant[],
    you: string,
    mode: SessionMode,
    role: ParticipantRole,
    statSlots: PartyStatSlot[],
    party: PartyMemberSnapshot[],
    boardId?: string,
  ): void {
    this.stopSyncs();
    this.pending = [];
    this.role = role;
    this.accessible = characters;
    if (characterId && character) this.loadCharacter(characterId, character, true);
    this.callbacks.onIdentity?.(you);
    this.callbacks.onSessionConfig?.({ mode, role, statSlots, ...(boardId ? { boardId } : {}) });
    this.callbacks.onCharacters?.(characters);
    if (!characterId) this.callbacks.onNavigate?.(null);
    this.callbacks.onParticipants(peers);
    this.callbacks.onParty?.(party);
    this.callbacks.onStatus('active');
  }

  private loadCharacter(characterId: string, character: Character, activate: boolean): void {
    this.syncs.get(characterId)?.stop();
    const port = this.portFor(characterId);
    port.open(character, { activate });
    const sync = new CharacterSync(
      port,
      (patch) => {
        if (this.role === 'spectator') return;
        const n = ++this.counter;
        this.pending.push({ n, c: characterId, patch });
        this.connection?.send({ t: 'patch', n, c: characterId, patch });
      },
      () => this.onCopyGone(characterId),
    );
    sync.start();
    this.syncs.set(characterId, sync);
    if (activate) this.reportViewing(characterId);
  }

  private receiveCharacter(characterId: string, character: Character): void {
    this.requested.delete(characterId);
    if (!this.accessible.some((entry) => entry.id === characterId)) return;
    const show = this.wanted === characterId;
    this.loadCharacter(characterId, character, show);
    if (show) {
      this.wanted = null;
      this.callbacks.onNavigate?.(characterId);
    }
  }

  private updateAccess(characters: SharedCharacterInfo[], redirect: string | null | undefined): void {
    this.accessible = characters;
    const ids = new Set(characters.map((entry) => entry.id));
    // Copies of characters this guest can no longer open are dropped, so the host's later edits cannot reach them.
    for (const [id, sync] of this.syncs) {
      if (ids.has(id)) continue;
      sync.stop();
      this.syncs.delete(id);
      this.pending = this.pending.filter((entry) => entry.c !== id);
      this.callbacks.onCharacterClosed?.(id);
    }
    for (const id of [...this.requested]) {
      if (!ids.has(id)) this.requested.delete(id);
    }
    if (this.wanted && !ids.has(this.wanted)) this.wanted = null;
    this.callbacks.onCharacters?.(characters);
    if (redirect === undefined) return;
    if (redirect === null) {
      this.wanted = null;
      this.callbacks.onNavigate?.(null);
    } else {
      this.openCharacter(redirect);
    }
  }

  /** A local copy vanished (for example the player left to the menu); the session ends once none are left. */
  private onCopyGone(characterId: string): void {
    this.syncs.get(characterId)?.stop();
    this.syncs.delete(characterId);
    this.pending = this.pending.filter((entry) => entry.c !== characterId);
    this.callbacks.onCharacterClosed?.(characterId);
    if (this.syncs.size === 0) this.leaveAndReport('ended', 'You left the shared character.');
  }

  private stopSyncs(): void {
    for (const sync of this.syncs.values()) sync.stop();
    this.syncs.clear();
  }

  private leaveAndReport(status: SessionStatus, detail: string): void {
    if (this.finished) return;
    this.leave();
    this.callbacks.onStatus(status, detail);
    this.callbacks.onParticipants([]);
    this.callbacks.onParty?.([]);
  }

  private finish(status: SessionStatus, detail: string): void {
    if (this.finished) return;
    this.finished = true;
    this.stopSyncs();
    this.connection?.close();
    this.connection = null;
    this.callbacks.onStatus(status, detail);
    this.callbacks.onParticipants([]);
    this.callbacks.onParty?.([]);
  }

  private fail(connection: Connection): void {
    this.finished = true;
    this.stopSyncs();
    connection.close();
    this.connection = null;
  }
}
