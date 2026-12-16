import type { Character } from '../types';
import { isPatch, type Patch } from './patch';
import type { PartyCondition, PartyMemberSnapshot, PartyStatSlot, PartyStatValue } from './partyStats';

export const PROTOCOL_VERSION = 4;
export const MAX_GUESTS = 8;
export const MAX_NAME_LENGTH = 32;

export type SessionMode = 'coedit' | 'table';
export type ParticipantRole = 'editor' | 'spectator';
export type SharedTimelineVisibility = 'public' | 'whisper';

export type SessionErrorKind =
  | 'host_not_found'
  | 'unsupported_browser'
  | 'connection_blocked'
  | 'service_unreachable'
  | 'host_timeout'
  | 'rejected'
  | 'closed'
  | 'unknown';

/** An error with a message for the user and a kind that is safe to report in telemetry. */
export class SessionError extends Error {
  /** `code` is the underlying PeerJS error type, kept for diagnostics. */
  constructor(message: string, readonly kind: SessionErrorKind, readonly code?: string) {
    super(message);
  }
}

export interface Participant {
  id: string;
  name: string;
  isHost: boolean;
  /** Hex colour that identifies this person's cursor and list entry. */
  color: string;
  role: ParticipantRole;
}

/** A pointer position in sheet coordinates, so it lands on the same spot whatever each person's pan and zoom. */
export interface CursorPosition {
  sheetId: string;
  x: number;
  y: number;
}

/** `null` means the pointer left the sheet. */
export type CursorUpdate = CursorPosition | null;

/** A timeline entry as a guest sends it; the host adds the author. */
export interface TimelineEntry {
  widgetLabel: string;
  widgetType: string;
  description: string;
  icon: string;
}

export interface SharedTimelineEntry extends TimelineEntry {
  author: string;
  authorColor: string;
  visibility?: SharedTimelineVisibility;
}

/** A character the host shares in a session. */
export interface SharedCharacterInfo {
  id: string;
  name: string;
}

export type GuestMessage =
  | { t: 'hello'; proto: number; name: string; role?: ParticipantRole; clientId?: string }
  | { t: 'patch'; n: number; c: string; patch: Patch }
  | { t: 'open'; c: string }
  | { t: 'viewing'; c: string | null }
  | { t: 'cursor'; at: CursorUpdate }
  | { t: 'timeline'; entry: TimelineEntry; visibility?: SharedTimelineVisibility; c?: string }
  | { t: 'partyState'; snapshot: PartyMemberSnapshot | null }
  | { t: 'sheetSnapshot'; character: Character };

export type HostMessage =
  | {
    t: 'welcome';
    you: string;
    mode: SessionMode;
    role: ParticipantRole;
    /** The character the guest starts on; absent when they have access to none. */
    characterId?: string;
    character?: Character;
    /** In Table mode, the shared board; guests can always open it. */
    boardId?: string;
    /** Every character this guest can open. */
    characters: SharedCharacterInfo[];
    peers: Participant[];
    statSlots: PartyStatSlot[];
    party: PartyMemberSnapshot[];
  }
  | { t: 'reject'; reason: string }
  | { t: 'patch'; c: string; patch: Patch }
  | { t: 'character'; c: string; character: Character }
  /** The guest's access changed. `redirect` is where to go if they were on a character they lost (`null` for none). */
  | { t: 'access'; characters: SharedCharacterInfo[]; redirect?: string | null }
  | { t: 'ack'; n: number }
  | { t: 'peers'; peers: Participant[] }
  | { t: 'role'; role: ParticipantRole }
  | { t: 'cursor'; id: string; at: CursorUpdate }
  | { t: 'timeline'; entry: SharedTimelineEntry; c?: string }
  | { t: 'party'; members: PartyMemberSnapshot[] }
  | { t: 'statSlots'; slots: PartyStatSlot[] }
  | { t: 'sheetRequest'; active: boolean }
  | { t: 'end'; reason?: string };

/** One ordered, reliable message channel between the host and a guest. */
export interface Connection {
  id: string;
  send(message: unknown): void;
  onMessage(listener: (message: unknown) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

export interface HostEndpoint {
  id: string;
  onConnection(listener: (connection: Connection) => void): void;
  /** Called when the host can no longer be reached by new guests and could not recover. */
  onLost(listener: (reason: string) => void): void;
  close(): void;
}

export interface Transport {
  /** `preferredId` is reused when free; otherwise a fresh id is used, so check `HostEndpoint.id`. */
  host(preferredId?: string): Promise<HostEndpoint>;
  join(hostId: string): Promise<Connection>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function cleanName(name: unknown, fallback: string): string {
  const cleaned = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH) : '';
  return cleaned || fallback;
}

const MAX_COORDINATE = 1_000_000;
const MAX_ID_LENGTH = 100;
const MAX_SHARED_CHARACTERS = 50;
const MAX_STAT_SLOTS = 12;
const MAX_CONDITIONS = 16;
const MAX_PORTRAIT_LENGTH = 100_000;
const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

/** Colours handed out in join order; the host gets the first. */
export const PARTICIPANT_COLORS = [
  '#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#e03131',
  '#0c8599', '#f08c00', '#5c7cfa', '#d6336c',
] as const;

function parseRole(value: unknown): ParticipantRole | undefined {
  return value === 'editor' || value === 'spectator' ? value : undefined;
}

function parseMode(value: unknown): SessionMode | undefined {
  return value === 'coedit' || value === 'table' ? value : undefined;
}

function parseVisibility(value: unknown): SharedTimelineVisibility | undefined {
  return value === 'public' || value === 'whisper' ? value : undefined;
}

function parseCursor(value: unknown): CursorUpdate | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const { sheetId, x, y } = value;
  if (typeof sheetId !== 'string' || sheetId.length === 0 || sheetId.length > MAX_ID_LENGTH) return undefined;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  if (Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE) return undefined;
  return { sheetId, x, y };
}

const MAX_ENTRY_TEXT = 1000;

function parseTimelineEntry(value: unknown): TimelineEntry | undefined {
  if (!isRecord(value)) return undefined;
  const { widgetLabel, widgetType, description, icon } = value;
  if (typeof widgetLabel !== 'string' || typeof widgetType !== 'string' || typeof description !== 'string' || typeof icon !== 'string') return undefined;
  if (description.length > MAX_ENTRY_TEXT || widgetLabel.length > MAX_ENTRY_TEXT || widgetType.length > MAX_ID_LENGTH || icon.length > 16) return undefined;
  return { widgetLabel, widgetType, description, icon };
}

function parseStatSlots(value: unknown): PartyStatSlot[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: PartyStatSlot[] = [];
  for (const item of value.slice(0, MAX_STAT_SLOTS)) {
    if (!isRecord(item)) return undefined;
    if (typeof item.id !== 'string' || !item.id || item.id.length > 48) return undefined;
    if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 32) return undefined;
    if (item.kind !== 'bar' && item.kind !== 'value') return undefined;
    result.push({
      id: item.id,
      name: item.name.trim(),
      kind: item.kind,
      ...(typeof item.hint === 'string' && item.hint.trim() ? { hint: item.hint.trim().slice(0, 32) } : {}),
      ...(typeof item.color === 'string' && COLOR_PATTERN.test(item.color) ? { color: item.color } : {}),
    });
  }
  return result;
}

function parsePartySnapshot(value: unknown): PartyMemberSnapshot | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.participantId !== 'string' || value.participantId.length > MAX_ID_LENGTH) return undefined;
  if (typeof value.characterName !== 'string') return undefined;
  if (!Array.isArray(value.stats) || !Array.isArray(value.conditions)) return undefined;

  const stats: PartyStatValue[] = [];
  for (const stat of value.stats.slice(0, MAX_STAT_SLOTS)) {
    if (!isRecord(stat) || typeof stat.slotId !== 'string' || typeof stat.name !== 'string') continue;
    if (stat.kind !== 'bar' && stat.kind !== 'value') continue;
    stats.push({
      slotId: stat.slotId.slice(0, 48),
      name: stat.name.slice(0, 32),
      kind: stat.kind,
      ...(typeof stat.color === 'string' && COLOR_PATTERN.test(stat.color) ? { color: stat.color } : {}),
      ...(typeof stat.value === 'number' && Number.isFinite(stat.value) ? { value: stat.value } : {}),
      ...(typeof stat.max === 'number' && Number.isFinite(stat.max) ? { max: stat.max } : {}),
      ...(typeof stat.temp === 'number' && Number.isFinite(stat.temp) ? { temp: stat.temp } : {}),
      ...(typeof stat.text === 'string' ? { text: stat.text.slice(0, 48) } : {}),
    });
  }

  const conditions: PartyCondition[] = [];
  for (const cond of value.conditions.slice(0, MAX_CONDITIONS)) {
    if (!isRecord(cond) || typeof cond.name !== 'string' || !cond.name.trim()) continue;
    conditions.push({
      name: cond.name.trim().slice(0, 32),
      ...(typeof cond.color === 'string' && COLOR_PATTERN.test(cond.color) ? { color: cond.color } : {}),
    });
  }

  const portrait = typeof value.portrait === 'string'
    && value.portrait.startsWith('data:image/')
    && value.portrait.length <= MAX_PORTRAIT_LENGTH
    ? value.portrait
    : undefined;

  const initiativeBonus = typeof value.initiativeBonus === 'number' && Number.isFinite(value.initiativeBonus)
    ? Math.max(-999, Math.min(999, Math.round(value.initiativeBonus)))
    : undefined;

  return {
    participantId: value.participantId,
    characterName: cleanName(value.characterName, 'Character'),
    ...(portrait ? { portrait } : {}),
    stats,
    conditions,
    ...(initiativeBonus !== undefined ? { initiativeBonus } : {}),
    shareSheetWithGm: Boolean(value.shareSheetWithGm),
    updatedAt: typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt) ? value.updatedAt : Date.now(),
  };
}

function parsePartyList(value: unknown): PartyMemberSnapshot[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const members: PartyMemberSnapshot[] = [];
  for (const item of value) {
    const parsed = parsePartySnapshot(item);
    if (!parsed) return undefined;
    members.push(parsed);
  }
  return members;
}

function parseCharacterId(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH ? value : undefined;
}

function parseSharedCharacters(value: unknown): SharedCharacterInfo[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_SHARED_CHARACTERS) return undefined;
  const characters: SharedCharacterInfo[] = [];
  for (const item of value) {
    if (!isRecord(item)) return undefined;
    const id = parseCharacterId(item.id);
    if (!id || typeof item.name !== 'string') return undefined;
    characters.push({ id, name: cleanName(item.name, 'Character') });
  }
  return characters;
}

const CLIENT_ID_PATTERN = /^[a-zA-Z0-9_-]{4,64}$/;

export function parseGuestMessage(value: unknown): GuestMessage | null {
  if (!isRecord(value)) return null;
  if (value.t === 'hello' && typeof value.proto === 'number') {
    const role = parseRole(value.role);
    const clientId = typeof value.clientId === 'string' && CLIENT_ID_PATTERN.test(value.clientId) && value.clientId !== 'host'
      ? value.clientId
      : undefined;
    return {
      t: 'hello',
      proto: value.proto,
      name: cleanName(value.name, 'Guest'),
      ...(role ? { role } : {}),
      ...(clientId ? { clientId } : {}),
    };
  }
  if (value.t === 'patch' && typeof value.n === 'number' && isPatch(value.patch)) {
    const c = parseCharacterId(value.c);
    return c ? { t: 'patch', n: value.n, c, patch: value.patch } : null;
  }
  if (value.t === 'open') {
    const c = parseCharacterId(value.c);
    return c ? { t: 'open', c } : null;
  }
  if (value.t === 'viewing') {
    if (value.c === null) return { t: 'viewing', c: null };
    const c = parseCharacterId(value.c);
    return c ? { t: 'viewing', c } : null;
  }
  if (value.t === 'cursor') {
    const at = parseCursor(value.at);
    return at === undefined ? null : { t: 'cursor', at };
  }
  if (value.t === 'timeline') {
    const entry = parseTimelineEntry(value.entry);
    if (!entry) return null;
    const visibility = parseVisibility(value.visibility);
    const c = parseCharacterId(value.c);
    return { t: 'timeline', entry, ...(visibility ? { visibility } : {}), ...(c ? { c } : {}) };
  }
  if (value.t === 'partyState') {
    if (value.snapshot === null) return { t: 'partyState', snapshot: null };
    const snapshot = parsePartySnapshot(value.snapshot);
    return snapshot ? { t: 'partyState', snapshot } : null;
  }
  if (value.t === 'sheetSnapshot' && isRecord(value.character) && Array.isArray(value.character.sheets)) {
    return { t: 'sheetSnapshot', character: value.character as unknown as Character };
  }
  return null;
}

function isParticipantList(value: unknown): value is Participant[] {
  return Array.isArray(value) && value.every((entry) => (
    isRecord(entry)
    && typeof entry.id === 'string'
    && typeof entry.name === 'string'
    && typeof entry.isHost === 'boolean'
    && typeof entry.color === 'string'
    && COLOR_PATTERN.test(entry.color)
    && parseRole(entry.role) !== undefined
  ));
}

export function parseHostMessage(value: unknown): HostMessage | null {
  if (!isRecord(value)) return null;
  switch (value.t) {
    case 'welcome': {
      const mode = parseMode(value.mode);
      const role = parseRole(value.role);
      const statSlots = parseStatSlots(value.statSlots);
      const party = parsePartyList(value.party);
      const characters = parseSharedCharacters(value.characters);
      const characterId = value.characterId === undefined ? undefined : parseCharacterId(value.characterId);
      const boardId = value.boardId === undefined ? undefined : parseCharacterId(value.boardId);
      const hasCharacter = isRecord(value.character);
      // A character and the id it belongs to come together, and the id must be one the guest can open.
      const consistent = hasCharacter === (characterId !== undefined)
        && (characterId === undefined || (characters?.some((entry) => entry.id === characterId) ?? false));
      return typeof value.you === 'string'
        && mode !== undefined
        && role !== undefined
        && isParticipantList(value.peers)
        && statSlots !== undefined
        && party !== undefined
        && characters !== undefined
        && consistent
        ? {
          t: 'welcome',
          you: value.you,
          mode,
          role,
          ...(characterId !== undefined ? { characterId, character: value.character as unknown as Character } : {}),
          ...(boardId ? { boardId } : {}),
          characters,
          peers: value.peers,
          statSlots,
          party,
        }
        : null;
    }
    case 'reject':
      return { t: 'reject', reason: typeof value.reason === 'string' ? value.reason : 'The host refused the connection.' };
    case 'patch': {
      const c = parseCharacterId(value.c);
      return c && isPatch(value.patch) ? { t: 'patch', c, patch: value.patch } : null;
    }
    case 'character': {
      const c = parseCharacterId(value.c);
      return c && isRecord(value.character) && Array.isArray(value.character.sheets)
        ? { t: 'character', c, character: value.character as unknown as Character }
        : null;
    }
    case 'access': {
      const characters = parseSharedCharacters(value.characters);
      if (!characters) return null;
      if (value.redirect === undefined) return { t: 'access', characters };
      if (value.redirect === null) return { t: 'access', characters, redirect: null };
      const redirect = parseCharacterId(value.redirect);
      return redirect ? { t: 'access', characters, redirect } : null;
    }
    case 'ack':
      return typeof value.n === 'number' ? { t: 'ack', n: value.n } : null;
    case 'peers':
      return isParticipantList(value.peers) ? { t: 'peers', peers: value.peers } : null;
    case 'role': {
      const role = parseRole(value.role);
      return role ? { t: 'role', role } : null;
    }
    case 'cursor': {
      const at = parseCursor(value.at);
      return typeof value.id === 'string' && at !== undefined ? { t: 'cursor', id: value.id, at } : null;
    }
    case 'timeline': {
      const entry = parseTimelineEntry(isRecord(value.entry) ? value.entry : null);
      const { author, authorColor, visibility } = isRecord(value.entry) ? value.entry : {};
      const parsedVis = parseVisibility(visibility);
      const timelineCharacter = parseCharacterId(value.c);
      return entry && typeof author === 'string' && typeof authorColor === 'string' && COLOR_PATTERN.test(authorColor)
        ? {
          t: 'timeline',
          entry: {
            ...entry,
            author: cleanName(author, 'Guest'),
            authorColor,
            ...(parsedVis ? { visibility: parsedVis } : {}),
          },
          ...(timelineCharacter ? { c: timelineCharacter } : {}),
        }
        : null;
    }
    case 'party': {
      const members = parsePartyList(value.members);
      return members ? { t: 'party', members } : null;
    }
    case 'statSlots': {
      const slots = parseStatSlots(value.slots);
      return slots ? { t: 'statSlots', slots } : null;
    }
    case 'sheetRequest':
      return typeof value.active === 'boolean' ? { t: 'sheetRequest', active: value.active } : null;
    case 'end':
      return { t: 'end', ...(typeof value.reason === 'string' ? { reason: value.reason } : {}) };
    default:
      return null;
  }
}
