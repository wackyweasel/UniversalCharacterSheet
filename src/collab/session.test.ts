import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character } from '../types';
import { GuestSession, HostSession, filterVisibleCharacter, type SessionStatus } from './session';
import type { Connection, CursorUpdate, HostEndpoint, Participant, ParticipantRole, SessionMode, SharedTimelineEntry, Transport } from './protocol';
import type { PartyMemberSnapshot, PartyStatSlot } from './partyStats';
import type { CharacterPort } from './sync';

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

function makeConnection(id: string) {
  const side = () => ({ message: null as ((m: unknown) => void) | null, close: null as (() => void) | null });
  const a = side();
  const b = side();
  const state = { closed: false };
  const deliver = (target: ReturnType<typeof side>, message: unknown) => {
    if (state.closed) return;
    const copy = clone(message);
    queueMicrotask(() => target.message?.(copy));
  };
  const shutdown = () => {
    if (state.closed) return;
    state.closed = true;
    queueMicrotask(() => { a.close?.(); b.close?.(); });
  };
  const connection = (self: ReturnType<typeof side>, other: ReturnType<typeof side>): Connection => ({
    id,
    send: (message) => deliver(other, message),
    onMessage: (listener) => { self.message = listener; },
    onClose: (listener) => { self.close = listener; },
    close: shutdown,
  });
  return { host: connection(a, b), guest: connection(b, a) };
}

function memoryNetwork() {
  let counter = 0;
  let accept: ((connection: Connection) => void) | null = null;
  const transport: Transport = {
    async host(): Promise<HostEndpoint> {
      return {
        id: 'ucs-test',
        onConnection: (listener) => { accept = listener; },
        onLost: () => {},
        close: () => { accept = null; },
      };
    },
    async join(hostId) {
      if (hostId !== 'ucs-test' || !accept) throw new Error('No session was found for this link.');
      const pair = makeConnection(`guest-${++counter}`);
      accept(pair.host);
      return pair.guest;
    },
  };
  return transport;
}

class MemoryPort implements CharacterPort {
  character: Character | undefined;
  private readonly listeners = new Set<() => void>();
  constructor(character?: Character, private readonly id = 'local') {
    this.character = character;
  }
  get = () => this.character;
  replace = (character: Character) => { this.character = character; this.notify(); };
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  open = (character: Character) => { this.character = { ...character, id: this.id }; this.notify(); };
  edit(update: (character: Character) => Character) { this.character = update(this.character!); this.notify(); }
  remove() { this.character = undefined; this.notify(); }
  private notify() { for (const listener of [...this.listeners]) listener(); }
}

function sheetCharacter(): Character {
  const widget = (id: string) => ({ id, type: 'NUMBER', x: 0, y: 0, data: { value: 0 } });
  return {
    id: 'host-char',
    name: 'Hero',
    sheets: [
      { id: 'sheet-1', name: 'Main', widgets: [widget('hp'), widget('mana')] },
      { id: 'sheet-2', name: 'Notes', widgets: [] },
    ],
    activeSheetId: 'sheet-1',
  } as unknown as Character;
}

const setValue = (id: string, value: number) => (character: Character): Character => ({
  ...character,
  sheets: character.sheets.map((sheet) => ({
    ...sheet,
    widgets: sheet.widgets.map((widget) => widget.id === id ? { ...widget, data: { ...widget.data, value } } : widget),
  })),
});

const valueOf = (port: MemoryPort, id: string) => (
  port.character!.sheets.flatMap((sheet) => sheet.widgets).find((widget) => widget.id === id)!.data as unknown as { value: number }
).value;

async function settle() {
  await vi.advanceTimersByTimeAsync(200);
}

function callbacks() {
  const log = {
    statuses: [] as SessionStatus[],
    participants: [] as Participant[],
    cursors: [] as Array<[string, CursorUpdate]>,
    timeline: [] as SharedTimelineEntry[],
    selfId: null as string | null,
  };
  return {
    log,
    handlers: {
      onStatus: (status: SessionStatus) => { log.statuses.push(status); },
      onParticipants: (participants: Participant[]) => { log.participants = participants; },
      onCursor: (id: string, at: CursorUpdate) => { log.cursors.push([id, at]); },
      onTimeline: (entry: SharedTimelineEntry) => { log.timeline.push(entry); },
      onIdentity: (id: string) => { log.selfId = id; },
    },
  };
}

async function startSession(guestCount = 1) {
  const transport = memoryNetwork();
  const hostPort = new MemoryPort(sheetCharacter(), 'host-char');
  const hostCallbacks = callbacks();
  const host = new HostSession(transport, hostPort, 'Host', hostCallbacks.handlers);
  const hostId = await host.start();

  const guests = [];
  for (let index = 0; index < guestCount; index += 1) {
    const port = new MemoryPort(undefined, `guest-copy-${index}`);
    const guestCallbacks = callbacks();
    const session = new GuestSession(transport, port, `Guest ${index + 1}`, guestCallbacks.handlers);
    const joined = session.join(hostId);
    await vi.advanceTimersByTimeAsync(10);
    await joined;
    guests.push({ port, session, callbacks: guestCallbacks });
  }
  return { host, hostPort, hostCallbacks, guests };
}

describe('live sessions', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('asks the transport to reuse the given session id', async () => {
    const hosted: Array<string | undefined> = [];
    const transport: Transport = {
      async host(preferredId) {
        hosted.push(preferredId);
        return { id: preferredId ?? 'ucs-new', onConnection: () => {}, onLost: () => {}, close: () => {} };
      },
      join: async () => { throw new Error('unused'); },
    };
    const options = { sessionId: 'ucs-stable' };
    const host = new HostSession(transport, new MemoryPort(sheetCharacter(), 'host-char'), 'Host', callbacks().handlers, options);

    expect(await host.start()).toBe('ucs-stable');
    expect(hosted).toEqual(['ucs-stable']);
    host.stop();
  });

  it('gives a joining guest the host character and lists who is present', async () => {
    const { hostPort, hostCallbacks, guests } = await startSession(2);

    expect(guests[0].port.character).toMatchObject({ id: 'guest-copy-0', name: 'Hero' });
    expect(guests[0].port.character!.sheets).toEqual(hostPort.character!.sheets);
    expect(hostCallbacks.log.participants.map((entry) => entry.name)).toEqual(['Host', 'Guest 1', 'Guest 2']);
    expect(guests[1].callbacks.log.participants).toHaveLength(3);
  });

  it('carries a guest edit to the host and to the other guests', async () => {
    const { hostPort, guests } = await startSession(2);

    guests[0].port.edit(setValue('hp', 12));
    await settle();

    expect(valueOf(hostPort, 'hp')).toBe(12);
    expect(valueOf(guests[1].port, 'hp')).toBe(12);
  });

  it('carries a host edit to every guest', async () => {
    const { hostPort, guests } = await startSession(2);

    hostPort.edit(setValue('mana', 5));
    await settle();

    expect(valueOf(guests[0].port, 'mana')).toBe(5);
    expect(valueOf(guests[1].port, 'mana')).toBe(5);
  });

  it('keeps edits to different widgets made at the same moment', async () => {
    const { hostPort, guests } = await startSession(1);

    hostPort.edit(setValue('hp', 3));
    guests[0].port.edit(setValue('mana', 8));
    await settle();

    for (const port of [hostPort, guests[0].port]) {
      expect(valueOf(port, 'hp')).toBe(3);
      expect(valueOf(port, 'mana')).toBe(8);
    }
  });

  it('ends with everyone agreeing when two people change the same value at once', async () => {
    const { hostPort, guests } = await startSession(2);

    hostPort.edit(setValue('hp', 1));
    guests[0].port.edit(setValue('hp', 2));
    guests[1].port.edit(setValue('hp', 3));
    await settle();

    const final = valueOf(hostPort, 'hp');
    expect([1, 2, 3]).toContain(final);
    expect(valueOf(guests[0].port, 'hp')).toBe(final);
    expect(valueOf(guests[1].port, 'hp')).toBe(final);
  });

  it('keeps a guest edit that is still waiting for the host over an older host change', async () => {
    const { hostPort, guests } = await startSession(1);

    // The host's value reaches the guest while the guest's own edit is still on its way to the host.
    guests[0].port.edit(setValue('hp', 20));
    await vi.advanceTimersByTimeAsync(61);
    hostPort.edit(setValue('hp', 10));
    await settle();

    expect(valueOf(hostPort, 'hp')).toBe(valueOf(guests[0].port, 'hp'));
  });

  it('does not share which sheet each person is looking at', async () => {
    const { hostPort, guests } = await startSession(1);

    guests[0].port.edit((character) => ({ ...character, activeSheetId: 'sheet-2' }));
    await settle();

    expect(hostPort.character!.activeSheetId).toBe('sheet-1');
    expect(guests[0].port.character!.activeSheetId).toBe('sheet-2');
  });

  it('lets guests keep their copy when the host ends the session', async () => {
    const { host, hostCallbacks, guests } = await startSession(1);

    host.stop();
    await settle();

    expect(hostCallbacks.log.statuses).toContain('ended');
    expect(guests[0].callbacks.log.statuses).toContain('ended');
    expect(guests[0].port.character).toBeDefined();

    guests[0].port.edit(setValue('hp', 99));
    await settle();
    expect(valueOf(guests[0].port, 'hp')).toBe(99);
  });

  it('stops hosting when the shared character is removed', async () => {
    const { hostPort, hostCallbacks, guests } = await startSession(1);

    hostPort.remove();
    await settle();

    expect(hostCallbacks.log.statuses).toContain('ended');
    expect(guests[0].callbacks.log.statuses).toContain('ended');
  });

  it('gives every participant their own colour and tells guests who they are', async () => {
    const { hostCallbacks, guests } = await startSession(2);

    const colors = hostCallbacks.log.participants.map((entry) => entry.color);
    expect(new Set(colors).size).toBe(3);
    expect(guests[0].callbacks.log.selfId).toBe(hostCallbacks.log.participants[1].id);
  });

  it('shows a guest pointer to the host and the other guests but not back to the sender', async () => {
    const { hostCallbacks, guests } = await startSession(2);
    const senderId = guests[0].callbacks.log.selfId;
    const at = { sheetId: 'sheet-1', x: 120, y: 40 };

    guests[0].session.sendCursor(at);
    await settle();

    expect(hostCallbacks.log.cursors).toEqual([[senderId, at]]);
    expect(guests[1].callbacks.log.cursors).toEqual([[senderId, at]]);
    expect(guests[0].callbacks.log.cursors).toEqual([]);
  });

  it('shows the host pointer to every guest and clears it when it leaves the sheet', async () => {
    const { host, guests } = await startSession(2);

    host.sendCursor({ sheetId: 'sheet-1', x: 5, y: 6 });
    host.sendCursor(null);
    await settle();

    for (const guest of guests) {
      expect(guest.callbacks.log.cursors).toEqual([['host', { sheetId: 'sheet-1', x: 5, y: 6 }], ['host', null]]);
    }
  });

  it('ignores a pointer position that is not a finite number', async () => {
    const { hostCallbacks, guests } = await startSession(1);

    guests[0].session.sendCursor({ sheetId: 'sheet-1', x: Number.NaN, y: 1 });
    guests[0].session.sendCursor({ sheetId: 'sheet-1', x: 1e12, y: 1 });
    await settle();

    expect(hostCallbacks.log.cursors).toEqual([]);
  });

  it('credits a timeline entry to its author for the host and the other guests only', async () => {
    const { host, hostCallbacks, guests } = await startSession(2);
    const entry = { widgetLabel: 'HP', widgetType: 'NUMBER', description: 'HP: 10 → 8', icon: '🔢' };
    const guestColor = hostCallbacks.log.participants[1].color;

    guests[0].session.sendTimeline(entry);
    host.sendTimeline(entry);
    await settle();

    expect(hostCallbacks.log.timeline).toEqual([{ ...entry, author: 'Guest 1', authorColor: guestColor }]);
    expect(guests[1].callbacks.log.timeline).toHaveLength(2);
    expect(guests[1].callbacks.log.timeline).toEqual(expect.arrayContaining([
      { ...entry, author: 'Guest 1', authorColor: guestColor },
      { ...entry, author: 'Host', authorColor: hostCallbacks.log.participants[0].color },
    ]));
    expect(guests[0].callbacks.log.timeline.map((shared) => shared.author)).toEqual(['Host']);
  });

  it('removes a guest from the list when they leave', async () => {
    const { hostCallbacks, guests } = await startSession(2);

    guests[0].session.leave();
    await settle();

    expect(hostCallbacks.log.participants.map((entry) => entry.name)).toEqual(['Host', 'Guest 2']);
  });

  it('rejects a link with no session behind it', async () => {
    const transport = memoryNetwork();
    const session = new GuestSession(transport, new MemoryPort(), 'Guest', callbacks().handlers);

    await expect(session.join('ucs-missing')).rejects.toThrow('No session');
  });

  it('prevents spectator guests from modifying the host character and supports live role changes', async () => {
    const transport = memoryNetwork();
    const hostPort = new MemoryPort(sheetCharacter(), 'host-char');
    const hostCallbacks = callbacks();
    const host = new HostSession(transport, hostPort, 'GM', hostCallbacks.handlers);
    const hostId = await host.start();

    const guestPort = new MemoryPort(undefined, 'spectator-copy');
    const roles: ParticipantRole[] = [];
    const guest = new GuestSession(transport, guestPort, 'Viewer', {
      ...callbacks().handlers,
      onRoleChanged: (role) => roles.push(role),
    }, { requestedRole: 'spectator' });
    const joined = guest.join(hostId);
    await vi.advanceTimersByTimeAsync(10);
    await joined;

    guestPort.edit(setValue('hp', 99));
    await settle();
    expect(valueOf(hostPort, 'hp')).toBe(0);

    // Promote spectator to editor live.
    const guestId = hostCallbacks.log.participants[1].id;
    host.setGuestRole(guestId, 'editor');
    await settle();
    expect(roles).toEqual(['editor']);

    guestPort.edit(setValue('hp', 42));
    await settle();
    expect(valueOf(hostPort, 'hp')).toBe(42);
  });

  it('supports locking the session and kicking connected guests', async () => {
    const transport = memoryNetwork();
    const hostPort = new MemoryPort(sheetCharacter(), 'host-char');
    const hostCallbacks = callbacks();
    const host = new HostSession(transport, hostPort, 'GM', hostCallbacks.handlers);
    const hostId = await host.start();

    const guest1Port = new MemoryPort(undefined, 'g1');
    const guest1Cb = callbacks();
    const guest1 = new GuestSession(transport, guest1Port, 'Player 1', guest1Cb.handlers);
    const joined1 = guest1.join(hostId);
    await vi.advanceTimersByTimeAsync(10);
    await joined1;

    host.setLocked(true);
    const guest2 = new GuestSession(transport, new MemoryPort(), 'Intruder', callbacks().handlers);
    const join2Promise = guest2.join(hostId);
    const rejection = expect(join2Promise).rejects.toThrow('locked');
    await vi.advanceTimersByTimeAsync(10);
    await rejection;

    const guest1Id = hostCallbacks.log.participants[1].id;
    host.kickGuest(guest1Id);
    await settle();
    expect(hostCallbacks.log.participants.map((p) => p.name)).toEqual(['GM']);
    expect(guest1Cb.log.statuses).toContain('ended');
  });

  it('hides gmOnly sheets and hidden Grid Map tokens from guests and preserves them on guest edits', async () => {
    const transport = memoryNetwork();
    const hostChar: Character = {
      id: 'host-table',
      name: 'Campaign Table',
      activeSheetId: 'public-sheet',
      sheets: [
        {
          id: 'public-sheet',
          name: 'Battle Map',
          widgets: [
            { id: 'hp', type: 'NUMBER', x: 0, y: 0, data: { value: 10 } },
            {
              id: 'map-1',
              type: 'GRID_MAP',
              x: 0,
              y: 0,
              data: {
                gridMapTokens: [
                  { id: 'tok-hero', name: 'Hero', color: '#2563eb', column: 1, row: 1 },
                  { id: 'tok-ambush', name: 'Assassin', color: '#dc2626', column: 5, row: 5, hidden: true },
                ],
              },
            },
          ],
        },
        {
          id: 'secret-sheet',
          name: 'GM Notes',
          gmOnly: true,
          widgets: [{ id: 'secret-note', type: 'TEXT', x: 0, y: 0, data: { text: 'The butler did it' } }],
        },
      ],
    };

    expect(filterVisibleCharacter(hostChar).sheets.map((s) => s.id)).toEqual(['public-sheet']);

    const hostPort = new MemoryPort(hostChar, 'host-table');
    const host = new HostSession(transport, hostPort, 'GM', callbacks().handlers);
    const hostId = await host.start();

    const guestPort = new MemoryPort(undefined, 'guest-table');
    const guest = new GuestSession(transport, guestPort, 'Player', callbacks().handlers);
    const joined = guest.join(hostId);
    await vi.advanceTimersByTimeAsync(10);
    await joined;

    // Guest never receives the GM-only sheet or the hidden ambush token.
    expect(guestPort.character!.sheets.map((s) => s.id)).toEqual(['public-sheet']);
    const guestMapTokens = guestPort.character!.sheets[0].widgets[1].data.gridMapTokens!;
    expect(guestMapTokens.map((t) => t.id)).toEqual(['tok-hero']);

    // Guest edits public sheet; GM-only sheet and hidden token stay intact on host.
    guestPort.edit(setValue('hp', 25));
    await settle();
    expect(valueOf(hostPort, 'hp')).toBe(25);
    expect(hostPort.character!.sheets.map((s) => s.id)).toEqual(['public-sheet', 'secret-sheet']);
    expect(hostPort.character!.sheets[0].widgets[1].data.gridMapTokens!.map((t) => t.id)).toEqual(['tok-hero', 'tok-ambush']);

    // Host reveals the GM-only sheet mid-session; guest immediately receives it.
    hostPort.edit((char) => ({
      ...char,
      sheets: char.sheets.map((sheet) => sheet.id === 'secret-sheet' ? { ...sheet, gmOnly: false } : sheet),
    }));
    await settle();
    expect(guestPort.character!.sheets.map((s) => s.id)).toEqual(['public-sheet', 'secret-sheet']);
  });

  it('routes whispered timeline entries only to the host and keeps host secret entries local', async () => {
    const { host, hostCallbacks, guests } = await startSession(2);
    const whisper = { widgetLabel: 'Stealth', widgetType: 'DICE_ROLLER', description: 'Rolled 19', icon: '🎲' };
    const secret = { widgetLabel: 'Trap', widgetType: 'DICE_ROLLER', description: 'GM rolled 14', icon: '🎲' };

    guests[0].session.sendTimeline(whisper, 'whisper');
    host.sendTimeline(secret, 'secret');
    await settle();

    expect(hostCallbacks.log.timeline).toHaveLength(1);
    expect(hostCallbacks.log.timeline[0]).toMatchObject({ description: 'Rolled 19', author: 'Guest 1', visibility: 'whisper' });
    expect(guests[1].callbacks.log.timeline).toHaveLength(0);
    expect(guests[0].callbacks.log.timeline).toHaveLength(0);
  });

  it('syncs Table Mode party snapshots, stat slots, and GM read-only sheet inspection', async () => {
    const transport = memoryNetwork();
    const hostPort = new MemoryPort(sheetCharacter(), 'gm-table');
    const slots: PartyStatSlot[] = [{ id: 'hp', name: 'HP', kind: 'bar', hint: 'hp' }];
    let hostParty: PartyMemberSnapshot[] = [];
    const inspected: Array<{ id: string; char: Character }> = [];
    const host = new HostSession(
      transport,
      hostPort,
      'GM',
      {
        ...callbacks().handlers,
        onParty: (members) => { hostParty = members; },
        onGuestSheetSnapshot: (id, char) => { inspected.push({ id, char }); },
      },
      { mode: 'table', statSlots: slots },
    );
    const hostId = await host.start();

    let guestMode: SessionMode | null = null;
    let guestSlots: PartyStatSlot[] = [];
    let inspectRequested = false;
    let guestParty: PartyMemberSnapshot[] = [];
    const guest = new GuestSession(transport, new MemoryPort(undefined, 'table-view'), 'Alice', {
      ...callbacks().handlers,
      onSessionConfig: (config) => {
        guestMode = config.mode;
        guestSlots = config.statSlots;
      },
      onParty: (members) => { guestParty = members; },
      onSheetInspectRequested: (active) => { inspectRequested = active; },
    });
    const joined = guest.join(hostId);
    await vi.advanceTimersByTimeAsync(10);
    await joined;

    expect(guestMode).toBe('table');
    expect(guestSlots).toEqual(slots);

    guest.sendPartyState({
      participantId: 'self',
      characterName: 'Aria',
      stats: [{ slotId: 'hp', name: 'HP', kind: 'bar', value: 18, max: 24 }],
      conditions: [{ name: 'Blessed', color: '#0ea5e9' }],
      shareSheetWithGm: true,
      updatedAt: 1000,
    });
    await settle();

    expect(hostParty).toHaveLength(1);
    expect(hostParty[0].characterName).toBe('Aria');
    expect(guestParty).toHaveLength(1);

    const guestId = hostParty[0].participantId;
    host.inspectGuest(guestId);
    await settle();
    expect(inspectRequested).toBe(true);

    const playerSheet = sheetCharacter();
    guest.sendSheetSnapshot({ ...playerSheet, name: 'Aria Full Sheet' });
    await settle();
    expect(inspected[0]?.id).toBe(guestId);
    expect(inspected[0]?.char.name).toBe('Aria Full Sheet');
  });

  it('authoritatively updates per-player explored fog cells on the host when a guest moves their linked token', async () => {
    const transport = memoryNetwork();
    const hostChar: Character = {
      id: 'host-fog',
      name: 'Dungeon',
      activeSheetId: 's1',
      sheets: [{
        id: 's1',
        name: 'Map',
        widgets: [{
          id: 'map-1',
          type: 'GRID_MAP',
          x: 0,
          y: 0,
          data: {
            gridMapFogEnabled: true,
            gridMapFogDefaultHidden: true,
            gridMapDynamicVision: true,
            gridMapFogExploration: true,
            gridMapDefaultVisionRadius: 4,
            gridMapLockedForPlayers: true,
            gridMapWalls: [{ id: 'w1', start: { column: 4, row: 0 }, end: { column: 4, row: 8 } }],
            gridMapTokens: [],
          },
        }],
      }],
    };
    const hostPort = new MemoryPort(hostChar, 'host-fog');
    const hostCb = callbacks();
    const host = new HostSession(transport, hostPort, 'GM', hostCb.handlers, { mode: 'table' });
    const hostId = await host.start();

    const guestPort = new MemoryPort(undefined, 'guest-fog');
    const guestCb = callbacks();
    const guest = new GuestSession(transport, guestPort, 'Alice', guestCb.handlers);
    const joined = guest.join(hostId);
    await vi.advanceTimersByTimeAsync(10);
    await joined;

    const guestId = guestCb.log.selfId!;
    // Host places Alice's linked token at (1, 1).
    hostPort.edit((char) => ({
      ...char,
      sheets: char.sheets.map((sheet) => ({
        ...sheet,
        widgets: sheet.widgets.map((w) => ({
          ...w,
          data: {
            ...w.data,
            gridMapTokens: [{ id: 't-alice', name: 'Aria', color: '#1c7ed6', column: 1, row: 1, linkedParticipantId: guestId }],
          },
        })),
      })),
    }));
    await settle();

    // Alice moves her token to (2, 2); host computes her wall-blocked explored cells and syncs them back.
    guestPort.edit((char) => ({
      ...char,
      sheets: char.sheets.map((sheet) => ({
        ...sheet,
        widgets: sheet.widgets.map((w) => ({
          ...w,
          data: {
            ...w.data,
            gridMapTokens: (w.data.gridMapTokens ?? []).map((t) => t.id === 't-alice' ? { ...t, column: 2, row: 2 } : t),
          },
        })),
      })),
    }));
    await settle();

    const hostExplored = hostPort.character!.sheets[0].widgets[0].data.gridMapPlayerExplored?.[guestId] ?? [];
    const guestExplored = guestPort.character!.sheets[0].widgets[0].data.gridMapPlayerExplored?.[guestId] ?? [];
    expect(hostExplored).toContain('2,2');
    expect(hostExplored).not.toContain('5,2'); // Blocked by wall at column 4!
    expect(guestExplored).toContain('2,2');
    expect(guestExplored).not.toContain('5,2');
  });

  it('strips GM-only token attributes from guests and preserves them when guests edit the map', async () => {
    const transport = memoryNetwork();
    const hostChar: Character = {
      id: 'host-attrs',
      name: 'Table',
      activeSheetId: 's1',
      sheets: [{
        id: 's1',
        name: 'Map',
        widgets: [{
          id: 'map-1',
          type: 'GRID_MAP',
          x: 0,
          y: 0,
          data: {
            gridMapTokens: [{
              id: 'tok-goblin',
              name: 'Goblin',
              color: '#dc2626',
              column: 2,
              row: 2,
              attributes: [
                { id: 'a-hp', kind: 'bar', name: 'HP', value: 7, max: 7, color: '#ef4444', showOnToken: true, visibleToPlayers: false },
                { id: 'a-cond', kind: 'condition', name: 'Poisoned', color: '#16a34a', showOnToken: true, visibleToPlayers: true },
              ],
            }],
          },
        }],
      }],
    };
    const hostPort = new MemoryPort(hostChar, 'host-attrs');
    const host = new HostSession(transport, hostPort, 'GM', callbacks().handlers, { mode: 'table' });
    const hostId = await host.start();

    const guestPort = new MemoryPort(undefined, 'guest-attrs');
    const guest = new GuestSession(transport, guestPort, 'Alice', callbacks().handlers);
    const joined = guest.join(hostId);
    await vi.advanceTimersByTimeAsync(10);
    await joined;

    // Guest only receives the player-visible condition, never the GM-only HP bar.
    const guestGoblin = guestPort.character!.sheets[0].widgets[0].data.gridMapTokens![0];
    expect(guestGoblin.attributes!.map((a) => a.id)).toEqual(['a-cond']);

    // Guest moves the Goblin token; host preserves the GM-only HP bar intact!
    guestPort.edit((char) => ({
      ...char,
      sheets: char.sheets.map((sheet) => ({
        ...sheet,
        widgets: sheet.widgets.map((w) => ({
          ...w,
          data: {
            ...w.data,
            gridMapTokens: w.data.gridMapTokens!.map((t) => t.id === 'tok-goblin' ? { ...t, column: 3, row: 3 } : t),
          },
        })),
      })),
    }));
    await settle();

    const hostGoblin = hostPort.character!.sheets[0].widgets[0].data.gridMapTokens![0];
    expect(hostGoblin.column).toBe(3);
    expect(hostGoblin.attributes!.map((a) => a.id).sort()).toEqual(['a-cond', 'a-hp']);
  });

  it('lets guests open and close doors on a GM-locked Grid Map without allowing them to erase walls', async () => {
    const transport = memoryNetwork();
    const hostChar: Character = {
      id: 'host-door',
      name: 'Dungeon',
      activeSheetId: 's1',
      sheets: [{
        id: 's1',
        name: 'Map',
        widgets: [{
          id: 'map-1',
          type: 'GRID_MAP',
          x: 0,
          y: 0,
          data: {
            gridMapLockedForPlayers: true,
            gridMapFogEnabled: true,
            gridMapDynamicVision: true,
            gridMapFogExploration: true,
            gridMapWalls: [
              { id: 'w1', start: { column: 3, row: 0 }, end: { column: 3, row: 2 }, kind: 'wall' },
              { id: 'd1', start: { column: 3, row: 2 }, end: { column: 3, row: 3 }, kind: 'door', isOpen: false },
              { id: 'w2', start: { column: 3, row: 3 }, end: { column: 3, row: 6 }, kind: 'wall' },
            ],
            gridMapTokens: [],
          },
        }],
      }],
    };
    const hostPort = new MemoryPort(hostChar, 'host-door');
    const host = new HostSession(transport, hostPort, 'GM', callbacks().handlers, { mode: 'table' });
    const hostId = await host.start();

    const guestPort = new MemoryPort(undefined, 'guest-door');
    const guest = new GuestSession(transport, guestPort, 'Alice', callbacks().handlers);
    const joined = guest.join(hostId);
    await vi.advanceTimersByTimeAsync(10);
    await joined;

    // Guest opens the door AND tries to delete wall w1: door opens, wall w1 stays protected!
    guestPort.edit((char) => ({
      ...char,
      sheets: char.sheets.map((sheet) => ({
        ...sheet,
        widgets: sheet.widgets.map((w) => ({
          ...w,
          data: {
            ...w.data,
            gridMapWalls: w.data.gridMapWalls!
              .filter((wall) => wall.id !== 'w1')
              .map((wall) => wall.id === 'd1' ? { ...wall, isOpen: true } : wall),
          },
        })),
      })),
    }));
    await settle();

    const hostWalls = hostPort.character!.sheets[0].widgets[0].data.gridMapWalls!;
    expect(hostWalls.map((w) => w.id)).toEqual(['w1', 'd1', 'w2']);
    expect(hostWalls.find((w) => w.id === 'd1')?.isOpen).toBe(true);
  });

  it('preserves a guest persistent clientId across sessions so linked tokens and explored fog auto-resume', async () => {
    const transport1 = memoryNetwork();
    const hostPort = new MemoryPort({
      id: 'campaign-table',
      name: 'Campaign',
      activeSheetId: 's1',
      sheets: [{
        id: 's1',
        name: 'Dungeon',
        widgets: [{
          id: 'map-1',
          type: 'GRID_MAP',
          x: 0,
          y: 0,
          data: {
            gridMapFogEnabled: true,
            gridMapFogDefaultHidden: true,
            gridMapDynamicVision: true,
            gridMapFogExploration: true,
            gridMapWalls: [],
            gridMapTokens: [],
          },
        }],
      }],
    }, 'campaign-table');

    // Session 1: Alice joins with persistent clientId "p-alice1234", GM places her token, she explores (2,2).
    const host1 = new HostSession(transport1, hostPort, 'GM', callbacks().handlers, { mode: 'table' });
    const hostId1 = await host1.start();
    const alicePort1 = new MemoryPort(undefined, 'alice-table-1');
    const aliceCb1 = callbacks();
    const alice1 = new GuestSession(transport1, alicePort1, 'Alice', aliceCb1.handlers, { clientId: 'p-alice1234' });
    const j1 = alice1.join(hostId1);
    await vi.advanceTimersByTimeAsync(10);
    await j1;
    expect(aliceCb1.log.selfId).toBe('p-alice1234');

    hostPort.edit((char) => ({
      ...char,
      sheets: char.sheets.map((sheet) => ({
        ...sheet,
        widgets: sheet.widgets.map((w) => ({
          ...w,
          data: {
            ...w.data,
            gridMapTokens: [{ id: 'tok-aria', name: 'Aria', color: '#1c7ed6', column: 2, row: 2, linkedParticipantId: 'p-alice1234' }],
            gridMapPlayerExplored: { 'p-alice1234': ['2,2', '2,3'] },
          },
        })),
      })),
    }));
    await settle();
    host1.stop();
    await settle();

    // Session 2: New host session on the same saved campaign board; Alice rejoins with the same clientId.
    const transport2 = memoryNetwork();
    const host2 = new HostSession(transport2, hostPort, 'GM', callbacks().handlers, { mode: 'table' });
    const hostId2 = await host2.start();
    const alicePort2 = new MemoryPort(undefined, 'alice-table-2');
    const aliceCb2 = callbacks();
    const alice2 = new GuestSession(transport2, alicePort2, 'Alice', aliceCb2.handlers, { clientId: 'p-alice1234' });
    const j2 = alice2.join(hostId2);
    await vi.advanceTimersByTimeAsync(10);
    await j2;

    expect(aliceCb2.log.selfId).toBe('p-alice1234');
    const resumedMap = alicePort2.character!.sheets[0].widgets[0].data;
    expect(resumedMap.gridMapTokens![0].linkedParticipantId).toBe('p-alice1234');
    expect(resumedMap.gridMapPlayerExplored?.['p-alice1234']).toEqual(['2,2', '2,3']);
  });

  describe('several shared characters', () => {
    const named = (id: string, name: string): Character => ({ ...sheetCharacter(), id, name });
    const last = <T,>(items: T[]): T | undefined => items[items.length - 1];

    async function startParty(options: { clientId?: string } = {}) {
      const transport = memoryNetwork();
      const ports = { a: new MemoryPort(named('char-a', 'Alice'), 'char-a'), b: new MemoryPort(named('char-b', 'Bob'), 'char-b') };
      const hostCallbacks = callbacks();
      const host = new HostSession(transport, ports.a, 'GM', hostCallbacks.handlers, { mode: 'coedit' });
      host.addCharacter(ports.b);
      const hostId = await host.start();

      const copies = { a: new MemoryPort(undefined, 'copy-a'), b: new MemoryPort(undefined, 'copy-b') };
      const log = { characters: [] as string[][], navigations: [] as Array<string | null>, closed: [] as string[] };
      const guestCallbacks = callbacks();
      const guest = new GuestSession(
        transport,
        (id) => (id === 'char-a' ? copies.a : copies.b),
        'Pat',
        {
          ...guestCallbacks.handlers,
          onCharacters: (characters) => log.characters.push(characters.map((entry) => entry.id)),
          onNavigate: (id) => log.navigations.push(id),
          onCharacterClosed: (id) => log.closed.push(id),
        },
        options,
      );
      const joined = guest.join(hostId);
      await vi.advanceTimersByTimeAsync(10);
      await joined;
      return { host, guest, ports, copies, log, transport, hostId };
    }

    it('starts a guest on the first character and keeps the others closed until access is granted', async () => {
      const { host, guest, copies, log } = await startParty();

      expect(copies.a.character).toMatchObject({ name: 'Alice' });
      expect(copies.b.character).toBeUndefined();
      expect(last(log.characters)).toEqual(['char-a']);

      guest.openCharacter('char-b');
      await settle();
      expect(copies.b.character).toBeUndefined();

      host.setAccess([...Object.keys(host.getAccess().guests)][0], 'char-b', true);
      await settle();
      expect(last(log.characters)).toEqual(['char-a', 'char-b']);
      guest.openCharacter('char-b');
      await settle();
      expect(copies.b.character).toMatchObject({ name: 'Bob' });
      expect(last(log.navigations)).toBe('char-b');
    });

    it('keeps each character in sync both ways without mixing them up', async () => {
      const { host, guest, ports, copies } = await startParty();
      host.setAccess('all', 'char-b', true);
      await settle();
      guest.openCharacter('char-b');
      await settle();

      ports.b.edit(setValue('hp', 7));
      copies.a.edit(setValue('hp', 3));
      await settle();
      expect(valueOf(copies.b, 'hp')).toBe(7);
      expect(valueOf(ports.a, 'hp')).toBe(3);
      expect(valueOf(ports.b, 'hp')).toBe(7);
      expect(valueOf(copies.a, 'hp')).toBe(3);

      copies.b.edit(setValue('mana', 9));
      await settle();
      expect(valueOf(ports.b, 'mana')).toBe(9);
      expect(valueOf(ports.a, 'mana')).toBe(0);
    });

    it('sends a guest elsewhere, and drops the copy, when they lose the character they are on', async () => {
      const { host, guest, ports, copies, log } = await startParty();
      const guestId = Object.keys(host.getAccess().guests)[0];
      host.setAccess(guestId, 'char-b', true);
      await settle();
      guest.openCharacter('char-b');
      await settle();

      host.setAccess(guestId, 'char-b', false, 'char-a');
      await settle();

      expect(last(log.navigations)).toBe('char-a');
      expect(log.closed).toEqual(['char-b']);
      ports.b.edit(setValue('hp', 99));
      await settle();
      expect(valueOf(copies.b, 'hp')).not.toBe(99);
    });

    it('shows nothing when the last character is taken away, and shows the next one granted', async () => {
      const { host, copies, log } = await startParty();
      const guestId = Object.keys(host.getAccess().guests)[0];

      host.setAccess(guestId, 'char-a', false);
      await settle();
      expect(last(log.navigations)).toBeNull();

      host.setAccess(guestId, 'char-b', true);
      await settle();
      expect(last(log.navigations)).toBe('char-b');
      expect(copies.b.character).toMatchObject({ name: 'Bob' });
    });

    it('ignores edits to a character the guest cannot open', async () => {
      const { ports, copies, guest } = await startParty();
      copies.b.character = named('char-b', 'Bob');
      copies.b.edit(setValue('hp', 5));
      await settle();

      expect(valueOf(ports.b, 'hp')).toBe(0);
      guest.leave();
    });

    it('gives everyone access, including players who join later', async () => {
      const { host, transport, hostId } = await startParty();
      host.setAccess('all', 'char-b', true);

      const lateCopy = new MemoryPort(undefined, 'late');
      const late = new GuestSession(transport, () => lateCopy, 'Late', callbacks().handlers);
      const joined = late.join(hostId);
      await vi.advanceTimersByTimeAsync(10);
      await joined;
      late.openCharacter('char-b');
      await settle();

      expect(lateCopy.character).toMatchObject({ name: 'Bob' });
    });

    it.each([true, false])('restores individual access (%s) over the everyone default on reconnect', async (allowed) => {
      const { host, guest, transport, hostId } = await startParty({ clientId: 'p-pat12345' });
      host.setAccess('all', 'char-b', !allowed);
      host.setAccess('p-pat12345', 'char-b', allowed);
      await settle();
      guest.leave();
      await settle();

      const copy = new MemoryPort(undefined, 'again');
      const again = new GuestSession(transport, () => copy, 'Pat', callbacks().handlers, { clientId: 'p-pat12345' });
      const joined = again.join(hostId);
      await vi.advanceTimersByTimeAsync(10);
      await joined;

      expect(host.getAccess().guests['p-pat12345'].access.sort()).toEqual(allowed ? ['char-a', 'char-b'] : ['char-a']);
    });
  });
});
