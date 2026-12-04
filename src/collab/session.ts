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
  /** Someone else logged a timeline entry. */
  onTimeline?(entry: SharedTimelineEntry): void;
  /** Tells this side which participant id is its own. */
  onIdentity?(id: string): void;
  /** Tells a guest the session mode and their current role. */
  onSessionConfig?(config: { mode: SessionMode; role: ParticipantRole; statSlots: PartyStatSlot[] }): void;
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
}

/** Owns the character: every change from a guest goes through it, and it tells everyone else. */
export class HostSession {
  private readonly guests = new Map<string, Guest>();
  private readonly party = new Map<string, PartyMemberSnapshot>();
  private readonly mode: SessionMode;
  private statSlots: PartyStatSlot[];
  private locked = false;
  private inspectingGuestId: string | null = null;
  private endpoint: HostEndpoint | null = null;
  private sync: CharacterSync | null = null;
  private visiblePort: CharacterPort;
  private stopped = false;

  constructor(
    private readonly transport: Transport,
    private readonly port: CharacterPort,
    private readonly hostName: string,
    private readonly callbacks: SessionCallbacks,
    options: HostSessionOptions = {},
  ) {
    this.mode = options.mode ?? 'coedit';
    this.statSlots = options.statSlots ?? [];
    this.visiblePort = createVisiblePort(port);
  }

  /** Starts accepting guests and returns the id they join with. */
  async start(): Promise<string> {
    const endpoint = await this.transport.host();
    this.endpoint = endpoint;
    this.sync = new CharacterSync(
      this.visiblePort,
      (patch) => this.broadcast({ t: 'patch', patch }),
      () => this.stop('ended', 'The shared character was removed.'),
    );
    this.sync.start();
    endpoint.onConnection((connection) => this.accept(connection));
    endpoint.onLost((reason) => this.callbacks.onStatus('error', reason));
    this.callbacks.onStatus('active');
    this.callbacks.onParticipants(this.participants());
    this.callbacks.onParty?.([]);
    return endpoint.id;
  }

  stop(status: SessionStatus = 'ended', detail?: string): void {
    if (this.stopped) return;
    this.stopped = true;
    this.sync?.flush();
    this.sync?.stop();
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
    const removedParty = this.party.delete(guestId);
    if (this.inspectingGuestId === guestId) this.inspectingGuestId = null;
    guest.connection.send({ t: 'end', reason });
    setTimeout(() => guest.connection.close(), END_GRACE_MS);
    this.announcePeers();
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
  sendTimeline(entry: TimelineEntry, visibility: 'public' | 'whisper' | 'secret' = 'public'): void {
    if (this.stopped || visibility === 'secret') return;
    this.broadcast({ t: 'timeline', entry: { ...entry, author: this.hostName, authorColor: PARTICIPANT_COLORS[0] } });
  }

  /** Shares where the host's own pointer is. */
  sendCursor(at: CursorUpdate): void {
    if (this.stopped) return;
    if (at && this.port.get()?.sheets.find((sheet) => sheet.id === at.sheetId)?.gmOnly) {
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
      if (!message || this.stopped || !this.sync) return;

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
        // Everything the host did so far is part of the snapshot; later changes reach the guest as patches.
        this.sync.flush();
        const character = this.visiblePort.get();
        if (!character) return;
        const assignedRole: ParticipantRole = message.role === 'spectator' ? 'spectator' : 'editor';
        // Reuse the guest's persistent clientId when available and not already occupied, so tokens & explored fog carry over across sessions.
        const preferredId = message.clientId && !this.guests.has(message.clientId)
          ? message.clientId
          : connection.id;
        guest = { id: preferredId, name: message.name, color: this.freeColor(), role: assignedRole, connection };
        this.guests.set(guest.id, guest);
        connection.send({
          t: 'welcome',
          you: guest.id,
          mode: this.mode,
          role: guest.role,
          character,
          peers: this.participants(),
          statSlots: this.statSlots,
          party: [...this.party.values()],
        });
        this.announcePeers();
        return;
      }

      if (message.t === 'patch') {
        // Authoritatively block edits from spectators.
        if (guest.role === 'spectator') {
          connection.send({ t: 'ack', n: message.n });
          return;
        }
        const beforeVisible = this.visiblePort.get();
        this.sync.applyRemote(message.patch);
        const afterVisible = this.visiblePort.get();
        connection.send({ t: 'ack', n: message.n });
        const rawApplied = beforeVisible ? applyCharacterPatch(beforeVisible, message.patch) : undefined;
        const authoritativeDiff = rawApplied && afterVisible ? diffCharacters(rawApplied, afterVisible) : null;
        if (authoritativeDiff && beforeVisible && afterVisible) {
          const fullDiff = diffCharacters(beforeVisible, afterVisible);
          if (fullDiff) this.broadcast({ t: 'patch', patch: fullDiff }, guest.id);
          connection.send({ t: 'patch', patch: authoritativeDiff });
        } else {
          this.broadcast({ t: 'patch', patch: message.patch }, guest.id);
        }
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
        // Whispers go only to the host (GM), never broadcast to other guests.
        if (!isWhisper) {
          this.broadcast({ t: 'timeline', entry }, guest.id);
        }
        this.callbacks.onTimeline?.(entry);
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
      const removedParty = this.party.delete(guest.id);
      if (this.inspectingGuestId === guest.id) this.inspectingGuestId = null;
      this.announcePeers();
      if (removedParty) this.announceParty();
    });
  }
}

export interface GuestPort extends CharacterPort {
  /** Shows the snapshot as a local, unsaved copy of the shared character (reusing it after a reconnect). */
  open(character: Character, options?: { activate?: boolean }): void;
}

/** A temporary copy of the host's character that sends its edits to the host. */
export class GuestSession {
  private connection: Connection | null = null;
  private sync: CharacterSync | null = null;
  private pending: { n: number; patch: Patch }[] = [];
  private counter = 0;
  private finished = false;
  private role: ParticipantRole = 'editor';
  private readonly requestedRole: ParticipantRole;
  private readonly clientId?: string;

  constructor(
    private readonly transport: Transport,
    private readonly port: GuestPort,
    private readonly guestName: string,
    private readonly callbacks: SessionCallbacks,
    options: GuestSessionOptions = {},
  ) {
    this.requestedRole = options.requestedRole ?? 'editor';
    this.clientId = options.clientId;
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
              this.welcome(message.character, message.peers, message.you, message.mode, message.role, message.statSlots, message.party);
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
            this.sync?.applyRemote(message.patch, this.pending.map((entry) => entry.patch));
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
              this.sync?.resetBaseline();
            }
            this.callbacks.onRoleChanged?.(message.role);
            break;
          case 'cursor':
            this.callbacks.onCursor?.(message.id, message.at);
            break;
          case 'timeline':
            this.callbacks.onTimeline?.(message.entry);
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

  /** Leaves the session; the local copy stays until the caller removes it. */
  leave(): void {
    this.finished = true;
    this.sync?.stop();
    this.connection?.close();
    this.connection = null;
  }

  /** Shares a timeline entry this guest logged (public or whisper to GM). */
  sendTimeline(entry: TimelineEntry, visibility: SharedTimelineVisibility = 'public'): void {
    if (!this.finished && this.sync) this.connection?.send({ t: 'timeline', entry, visibility });
  }

  /** Shares where this guest's pointer is. */
  sendCursor(at: CursorUpdate): void {
    if (!this.finished && this.sync) this.connection?.send({ t: 'cursor', at });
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
    character: Character,
    peers: Participant[],
    you: string,
    mode: SessionMode,
    role: ParticipantRole,
    statSlots: PartyStatSlot[],
    party: PartyMemberSnapshot[],
  ): void {
    this.sync?.stop();
    this.pending = [];
    this.role = role;
    this.port.open(character, { activate: true });
    this.sync = new CharacterSync(
      this.port,
      (patch) => {
        if (this.role === 'spectator') return;
        const n = ++this.counter;
        this.pending.push({ n, patch });
        this.connection?.send({ t: 'patch', n, patch });
      },
      () => this.leaveAndReport('ended', 'You left the shared character.'),
    );
    this.sync.start();
    this.callbacks.onIdentity?.(you);
    this.callbacks.onSessionConfig?.({ mode, role, statSlots });
    this.callbacks.onParticipants(peers);
    this.callbacks.onParty?.(party);
    this.callbacks.onStatus('active');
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
    this.sync?.stop();
    this.connection?.close();
    this.connection = null;
    this.callbacks.onStatus(status, detail);
    this.callbacks.onParticipants([]);
    this.callbacks.onParty?.([]);
  }

  private fail(connection: Connection): void {
    this.finished = true;
    this.sync?.stop();
    connection.close();
    this.connection = null;
  }
}
