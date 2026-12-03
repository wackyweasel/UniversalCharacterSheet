import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store/useStore';
import type { Widget } from '../types';
import { refillActionsForInitiative } from './actionRefill';

vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
  vi.stubGlobal('window', { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({}));
});

const empty = (id: string, data: Widget['data']): Widget => ({ id, type: 'ACTIONS', x: 0, y: 0, data });
const spent = [{ id: 'a', name: 'Action', max: 1, current: 0 }];

function leftOf(id: string) {
  const character = useStore.getState().characters[0];
  return character.sheets[0].widgets.find((widget) => widget.id === id)?.data.actionTypes?.[0].current;
}

describe('refillActionsForInitiative', () => {
  beforeEach(() => {
    useStore.setState({
      activeCharacterId: 'c',
      characters: [{
        id: 'c',
        name: 'Hero',
        activeSheetId: 's',
        sheets: [{
          id: 's',
          name: 'Main',
          widgets: [
            empty('round', { actionTypes: spent }),
            empty('bobTurn', { actionTypes: spent, actionsRefillOn: 'turn', actionsRefillTurnName: 'Bob' }),
            empty('off', { actionTypes: spent, actionsAutoRefill: false }),
          ],
        }],
      }],
    });
  });

  it('refills widgets that follow new rounds', () => {
    refillActionsForInitiative({ kind: 'round', trackerId: 't' });
    expect([leftOf('round'), leftOf('bobTurn'), leftOf('off')]).toEqual([1, 0, 0]);
  });

  it('refills widgets that follow a given character\'s turn', () => {
    refillActionsForInitiative({ kind: 'turn', name: 'Alice', trackerId: 't' });
    expect(leftOf('bobTurn')).toBe(0);
    refillActionsForInitiative({ kind: 'turn', name: 'Bob', trackerId: 't' });
    expect([leftOf('round'), leftOf('bobTurn'), leftOf('off')]).toEqual([0, 1, 0]);
  });
});
