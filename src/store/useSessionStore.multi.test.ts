import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character } from '../types';
import type { Connection, HostEndpoint, Transport } from '../collab/protocol';

vi.hoisted(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  });
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    location: { origin: 'http://localhost', pathname: '/', hash: '', search: '' },
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({}));
});

// One in-memory network shared by the host app and the guest app, which each get their own copy of the stores.
const network = vi.hoisted(() => ({
  accept: null as ((connection: unknown) => void) | null,
  disconnect: () => {},
}));

vi.mock('../collab/peerTransport', () => {
  const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
  const transport: Transport = {
    async host(preferredId?: string): Promise<HostEndpoint> {
      return {
        id: preferredId ?? 'ucs-aaaaaaaaaaaaaaaaaaaa',
        onConnection: (listener) => { network.accept = listener as (connection: unknown) => void; },
        onLost: () => {},
        close: () => { network.accept = null; },
      };
    },
    async join(): Promise<Connection> {
      if (!network.accept) throw new Error('No session was found for this link.');
      const sides = [
        { message: null as ((m: unknown) => void) | null, close: null as (() => void) | null },
        { message: null as ((m: unknown) => void) | null, close: null as (() => void) | null },
      ];
      const make = (self: number): Connection => ({
        id: `conn-${self}`,
        send: (message) => {
          const copy = clone(message);
          queueMicrotask(() => sides[1 - self].message?.(copy));
        },
        onMessage: (listener) => { sides[self].message = listener; },
        onClose: (listener) => { sides[self].close = listener; },
        close: () => queueMicrotask(() => { sides[0].close?.(); sides[1].close?.(); }),
      });
      (network.accept as (connection: Connection) => void)(make(0));
      const guest = make(1);
      network.disconnect = guest.close;
      return guest;
    },
  };
  return {
    peerTransport: transport,
    isSessionId: (value: string) => /^ucs-[a-z0-9]{20}$/.test(value),
    generateSessionId: () => 'ucs-aaaaaaaaaaaaaaaaaaaa',
  };
});

const character = (id: string, name: string): Character => ({
  id,
  name,
  activeSheetId: `${id}-sheet`,
  sheets: [{ id: `${id}-sheet`, name: 'Main', widgets: [{ id: `${id}-hp`, type: 'NUMBER', x: 0, y: 0, data: { value: 1 } }] }],
});

async function loadApp() {
  vi.resetModules();
  const { useStore } = await import('./useStore');
  const { useSessionStore } = await import('./useSessionStore');
  return { useStore, useSessionStore };
}

const settle = () => vi.advanceTimersByTimeAsync(300);

describe('live sessions with several characters', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('lets a player move between the characters they were given and loses the ones taken away', async () => {
    const host = await loadApp();
    host.useStore.setState({ characters: [character('alice', 'Alice'), character('bob', 'Bob')], activeCharacterId: 'alice' });
    await host.useSessionStore.getState().startHosting('alice', { mode: 'coedit', characterIds: ['bob'] });
    const hostId = host.useSessionStore.getState().hostId!;
    expect(host.useSessionStore.getState().sharedCharacterIds).toEqual(['alice', 'bob']);

    const guest = await loadApp();
    guest.useStore.setState({ characters: [], activeCharacterId: null });
    const joined = guest.useSessionStore.getState().joinSession(hostId, { playerCharacterId: null });
    await vi.advanceTimersByTimeAsync(10);
    await joined;
    await settle();

    const guestState = () => guest.useSessionStore.getState();
    const nameOfActive = () => guest.useStore.getState().characters.find((entry) => entry.id === guest.useStore.getState().activeCharacterId)?.name;
    expect(nameOfActive()).toBe('Alice');
    expect(guestState().guestCharacters.map((entry) => entry.id)).toEqual(['alice']);

    const guestId = Object.keys(host.useSessionStore.getState().access!.guests)[0];
    host.useSessionStore.getState().setCharacterAccess(guestId, 'bob', true);
    await settle();
    expect(guestState().guestCharacters.map((entry) => entry.id)).toEqual(['alice', 'bob']);

    guestState().openSharedCharacter('bob');
    await settle();
    expect(nameOfActive()).toBe('Bob');
    expect(guest.useStore.getState().transientCharacterIds).toHaveLength(2);
    expect(guestState().sharedCharacterIds).toHaveLength(2);

    host.useSessionStore.getState().setCharacterAccess(guestId, 'bob', false, 'alice');
    await settle();
    expect(nameOfActive()).toBe('Alice');
    expect(guest.useStore.getState().characters.map((entry) => entry.name)).toEqual(['Alice']);
    expect(guestState().noCharacter).toBe(false);

    host.useSessionStore.getState().setCharacterAccess(guestId, 'alice', false);
    await settle();
    expect(guestState().noCharacter).toBe(true);
    expect(guest.useStore.getState().activeCharacterId).toBeNull();
    expect(guest.useStore.getState().characters).toEqual([]);

    host.useSessionStore.getState().setCharacterAccess(guestId, 'bob', true);
    await settle();
    expect(guestState().noCharacter).toBe(false);
    expect(nameOfActive()).toBe('Bob');
  });

  it('in Table mode keeps the board always open and lets players hold other shared sheets next to their own', async () => {
    const host = await loadApp();
    host.useStore.setState({ characters: [character('board', 'Board'), character('bob', 'Bob')], activeCharacterId: 'board' });
    await host.useSessionStore.getState().startHosting('board', { mode: 'table', characterIds: ['bob'] });
    const hostId = host.useSessionStore.getState().hostId!;
    expect(host.useSessionStore.getState().boardCharacterId).toBe('board');

    const guest = await loadApp();
    guest.useStore.setState({ characters: [character('mine', 'Mine')], activeCharacterId: 'mine' });
    const joined = guest.useSessionStore.getState().joinSession(hostId, { playerCharacterId: 'mine' });
    await vi.advanceTimersByTimeAsync(10);
    await joined;
    await settle();

    const guestState = () => guest.useSessionStore.getState();
    const nameOfActive = () => guest.useStore.getState().characters.find((entry) => entry.id === guest.useStore.getState().activeCharacterId)?.name;
    expect(nameOfActive()).toBe('Board');
    expect(guestState().boardCharacterId).toBe(guestState().characterId);

    const guestId = Object.keys(host.useSessionStore.getState().access!.guests)[0];
    host.useSessionStore.getState().setCharacterAccess(guestId, 'bob', true);
    await settle();
    guestState().openSharedCharacter('bob');
    await settle();
    expect(nameOfActive()).toBe('Bob');
    // Bob is not the board, so the player is not locked out of editing it.
    expect(guestState().boardCharacterId).not.toBe(guestState().characterId);

    guestState().switchTableView('table');
    expect(nameOfActive()).toBe('Board');
    guestState().switchTableView('character');
    expect(nameOfActive()).toBe('Mine');
    expect(guest.useStore.getState().characters.map((entry) => entry.name).sort()).toEqual(['Board', 'Bob', 'Mine']);

    // The player is on their own sheet, so taking Bob away or granting him again must not move them.
    await settle();
    host.useSessionStore.getState().setCharacterAccess(guestId, 'bob', false);
    await settle();
    expect(nameOfActive()).toBe('Mine');
    host.useSessionStore.getState().setCharacterAccess(guestId, 'bob', true);
    await settle();
    expect(nameOfActive()).toBe('Mine');

    host.useSessionStore.getState().setCharacterAccess(guestId, 'board', false);
    host.useSessionStore.getState().removeSharedCharacter('board');
    await settle();
    expect(host.useSessionStore.getState().access!.guests[guestId].access).toContain('board');
    expect(host.useSessionStore.getState().sharedCharacterIds).toContain('board');
  });

  it.each(['table', 'character'] as const)('saves the board after leaving a shared character for the %s view', async (view) => {
    const { guest } = await joinTableOnBob();
    guest.useSessionStore.getState().switchTableView(view);
    guest.useSessionStore.getState().saveGuestCopy();
    const { characters, transientCharacterIds } = guest.useStore.getState();
    expect(characters.filter((c) => !transientCharacterIds.includes(c.id)).map((c) => c.name).sort()).toEqual(['Board', 'Mine']);
  });

  it('refreshes the board and keeps it live after reconnecting on another character', async () => {
    const { host, guest, hostId } = await joinTableOnBob();
    network.disconnect();
    await settle();
    expect(guest.useSessionStore.getState().phase).toBe('lost');
    host.useStore.getState().updateCharacterName('board', 'New board');
    await guest.useSessionStore.getState().joinSession(hostId);
    await settle();
    const activeName = () => guest.useStore.getState().characters.find((c) => c.id === guest.useStore.getState().activeCharacterId)?.name;
    expect(activeName()).toBe('Bob');
    guest.useSessionStore.getState().switchTableView('table');
    await settle();
    expect(activeName()).toBe('New board');
    host.useStore.getState().updateCharacterName('board', 'Live board');
    await settle();
    expect(activeName()).toBe('Live board');
  });
});

async function joinTableOnBob() {
  const host = await loadApp();
  host.useStore.setState({ characters: [character('board', 'Board'), character('bob', 'Bob')], activeCharacterId: 'board' });
  await host.useSessionStore.getState().startHosting('board', { mode: 'table', characterIds: ['bob'] });
  const hostId = host.useSessionStore.getState().hostId!;
  host.useSessionStore.getState().setCharacterAccess('all', 'bob', true);
  const guest = await loadApp();
  guest.useStore.setState({ characters: [character('mine', 'Mine')], activeCharacterId: 'mine' });
  await guest.useSessionStore.getState().joinSession(hostId, { playerCharacterId: 'mine' });
  await settle();
  guest.useSessionStore.getState().openSharedCharacter('bob');
  await settle();
  return { host, guest, hostId };
}
