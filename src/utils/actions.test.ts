import { describe, expect, it } from 'vitest';
import type { Character, Widget } from '../types';
import { collectLabels, resolveCharacterFormulas } from './formulaEngine';
import { writeLabelValue } from '../events/labelWriter';
import { ACTION_ICON_MIN_SIZE, autoRefillActions, createDefaultActionTypes, getActionsLayout, getActionsLeft, getActionsListLayout, restoreAllActions, shouldAutoRefill } from './actions';

describe('getActionsLeft', () => {
  it('clamps to the range and falls back to full', () => {
    expect(getActionsLeft({ max: 3, current: 7 })).toBe(3);
    expect(getActionsLeft({ max: 3, current: -2 })).toBe(0);
    expect(getActionsLeft({ max: 3, current: NaN })).toBe(3);
  });
});

describe('restoreAllActions', () => {
  it('refills every type', () => {
    const spent = createDefaultActionTypes().map((action) => ({ ...action, current: 0 }));
    expect(restoreAllActions(spent).every((action) => action.current === action.max)).toBe(true);
  });
});

describe('getActionsLayout', () => {
  it('stacks types in a tall widget and keeps every icon inside the box', () => {
    const layout = getActionsLayout([1, 1, 1], 120, 220, { showLabels: true });
    expect(layout.columns).toBe(1);
    expect(layout.overflow).toBe(false);
  });

  it('uses larger icons when the widget grows', () => {
    const small = getActionsLayout([3, 1], 160, 80, { showLabels: true });
    const large = getActionsLayout([3, 1], 360, 200, { showLabels: true });
    expect(large.iconSize).toBeGreaterThan(small.iconSize);
  });

  it('puts types side by side when the widget is short and wide', () => {
    const layout = getActionsLayout([1, 1, 1], 420, 70, { showLabels: false });
    expect(layout.columns).toBeGreaterThan(1);
    expect(layout.overflow).toBe(false);
  });

  it('scrolls at the minimum size when nothing fits', () => {
    const layout = getActionsLayout(Array(20).fill(8), 60, 40, { showLabels: true });
    expect(layout.overflow).toBe(true);
    expect(layout.iconSize).toBe(ACTION_ICON_MIN_SIZE);
  });
});

describe('getActionsListLayout', () => {
  it('puts several types on one row when there is room', () => {
    expect(getActionsListLayout([1, 1, 1], 320, { showLabels: true }).columns).toBe(3);
    expect(getActionsListLayout([1, 1, 1], 320, { showLabels: false }).columns).toBe(3);
  });

  it('stacks the types when they do not fit side by side', () => {
    expect(getActionsListLayout([1, 1, 1], 150, { showLabels: true }).columns).toBe(1);
    expect(getActionsListLayout([6, 1], 320, { showLabels: true }).columns).toBe(1);
  });
});

describe('Initiative auto refill', () => {
  const types = [
    { id: 'a', name: 'Action', max: 1, current: 0 },
    { id: 'b', name: 'Reaction', max: 1, current: 0, autoRefill: false },
    { id: 'c', name: 'Bonus', max: 2, current: 0, currentFormula: '1' },
    { id: 'd', name: 'Move', max: 2, current: 2 },
  ];

  it('refills only opted-in, non-formula types and reports no change when nothing to do', () => {
    const next = autoRefillActions(types)!;
    expect(next.map((t) => t.current)).toEqual([1, 0, 0, 2]);
    expect(autoRefillActions(next)).toBeNull();
  });

  it('refills every new round by default', () => {
    expect(shouldAutoRefill({}, { kind: 'round', trackerId: 't' })).toBe(true);
    expect(shouldAutoRefill({}, { kind: 'turn', name: 'Bob', trackerId: 't' })).toBe(false);
    expect(shouldAutoRefill({ actionsAutoRefill: false }, { kind: 'round', trackerId: 't' })).toBe(false);
  });

  it('can follow one character\'s turn and one tracker', () => {
    const data = { actionsRefillOn: 'turn' as const, actionsRefillTurnName: ' bob ', actionsRefillTrackerId: 't1' };
    expect(shouldAutoRefill(data, { kind: 'turn', name: 'Bob', trackerId: 't1' })).toBe(true);
    expect(shouldAutoRefill(data, { kind: 'turn', name: 'Alice', trackerId: 't1' })).toBe(false);
    expect(shouldAutoRefill(data, { kind: 'turn', name: 'Bob', trackerId: 't2' })).toBe(false);
    expect(shouldAutoRefill(data, { kind: 'round', trackerId: 't1' })).toBe(false);
    expect(shouldAutoRefill({ actionsRefillOn: 'turn' }, { kind: 'turn', name: 'Anyone', trackerId: 't1' })).toBe(true);
  });
});

describe('Actions formulas and labels', () => {
  const widget: Widget = {
    id: 'w-actions',
    type: 'ACTIONS',
    x: 0,
    y: 0,
    data: {
      actionTypes: [
        { id: 'a', name: 'Action', max: 1, current: 1, maxLabel: 'actions' },
        { id: 'b', name: 'Bonus', max: 1, current: 0, maxFormula: '@actions + 1', currentLabel: 'bonus_left' },
      ],
    },
  };
  const hero: Character = { id: 'c', name: 'Hero', activeSheetId: 's', sheets: [{ id: 's', name: 'Main', widgets: [widget] }] };

  it('exposes labels and resolves max formulas', () => {
    const resolved = resolveCharacterFormulas(hero)!;
    expect(resolved).not.toBeNull();
    expect(collectLabels(resolved).bonus_left).toBe(0);
    expect(resolved.sheets[0].widgets[0].data.actionTypes?.[1].max).toBe(2);
  });

  it('writes a label back into the widget', () => {
    const written = writeLabelValue(hero, 'bonus_left', 1)!;
    expect(written.sheets[0].widgets[0].data.actionTypes?.[1].current).toBe(1);
  });
});
