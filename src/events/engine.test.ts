import { describe, expect, it } from 'vitest';
import type { CardTableCard, Character, CharacterEvent as StepEvent, CharacterEventEffect, InventoryItem, Widget } from '../types';
import { MAX_CHAIN_DEPTH, MAX_JUMPS, interpolateText, runEvents } from './engine';
import { createEffect, createEventDraft, createTextButtonDraft, getEventSourceWidgets } from './drafts';
import { findInlineButtonNames, TEXT_BUTTON_KIND } from './defs/textButton';
import { patchWidgetData } from './helpers';
import { writeLabelValue } from './labelWriter';
import {
  describeEffect,
  describeTrigger,
  getAllEffectDefs,
  getAllTriggerDefs,
  getEffectDef,
  getEffectProblem,
  getEventProblems,
  getEventLabelsAt,
  getVisibleParams,
  getWidgetEventDefs,
} from './registry';
import { getEventParts, normalizeEvent, type StoredCharacterEvent } from './steps';
import { PromptNeeded, parseOptions } from './prompt';
import { reconcileItemEffects } from '../utils/itemEffects';
import { withDieRoller } from '../utils/diceExpression';

// Most fixtures use the one-step shorthand (a condition and effects), which `normalizeEvent` turns into a step.
type CharacterEvent = Omit<StoredCharacterEvent, 'steps' | 'effects'> & { effects: CharacterEventEffect[] };

const health: Widget = {
  id: 'w-hp',
  type: 'HEALTH_BAR',
  x: 0,
  y: 0,
  data: { label: 'Health', currentValue: 20, maxValue: 20 },
};

const bloodied: Widget = {
  id: 'w-bloodied',
  type: 'TOGGLE',
  x: 0,
  y: 0,
  data: { label: 'Bloodied', toggleState: false },
};

const stats: Widget = {
  id: 'w-stats',
  type: 'NUMBER_DISPLAY',
  x: 0,
  y: 0,
  data: {
    label: 'Stats',
    displayNumbers: [
      { label: 'Strength', value: 14, valueLabel: 'str' },
      { label: 'Bonus', value: 2, valueLabel: 'str_mod', valueFormula: 'floor((@str - 10) / 2)' },
    ],
  },
};

const bag: Widget = {
  id: 'w-bag',
  type: 'INVENTORY',
  x: 0,
  y: 0,
  data: { label: 'Bag', inventoryItems: [] },
};

const purse: Widget = {
  id: 'w-purse',
  type: 'WALLET',
  x: 0,
  y: 0,
  data: { label: 'Purse', walletCurrencies: [{ name: 'gp', amount: 5, rate: 1 }] },
};

const roller: Widget = {
  id: 'w-roller',
  type: 'DICE_ROLLER',
  x: 0,
  y: 0,
  data: { label: 'Attack', diceGroups: [{ count: 1, faces: 20 }] },
};

function character(widgets: Widget[], events: (CharacterEvent | StepEvent)[], variables: Character['variables'] = []): Character {
  return {
    id: 'c1',
    name: 'Hero',
    activeSheetId: 's1',
    sheets: [{ id: 's1', name: 'Main', widgets }],
    variables,
    events: events.map(normalizeEvent),
  };
}

function widgetData(hero: Character, id: string) {
  return hero.sheets.flatMap((sheet) => sheet.widgets).find((widget) => widget.id === id)!.data;
}

const bloodiedEvent: CharacterEvent = {
  id: 'e-bloodied',
  enabled: true,
  trigger: { kind: 'value.crosses', widgetId: 'w-hp', target: 'current', params: { compare: 'below', threshold: '50%' } },
  effects: [{ id: 'f1', kind: 'switch.set', widgetId: 'w-bloodied', params: { state: 'on' } }],
};

describe('event engine', () => {
  it('applies and removes state-owned bonuses when events turn a switch on and off', () => {
    const event: CharacterEvent = {
      id: 'state-event', enabled: true, trigger: { kind: 'manual' },
      effects: [{ id: 'on', kind: 'switch.set', widgetId: 'w-bloodied', params: { state: 'on' } }],
    };
    const before = character([
      { ...stats, data: { displayNumbers: [{ id: 'strength', label: 'Strength', value: 10 }] } },
      { ...bloodied, data: { ...bloodied.data, effects: [{ id: 'bonus', target: { kind: 'widget', widgetId: 'w-stats', collection: 'displayNumbers', entryId: 'strength', field: 'value' }, amount: 1 }] } },
    ], [event]);
    const activated = runEvents({ before, after: before, manualEventId: event.id }).character;
    expect(widgetData(activated, 'w-stats').displayNumbers![0].value).toBe(11);
    const off = { ...activated, events: [normalizeEvent({ ...event, effects: [{ id: 'off', kind: 'switch.set', widgetId: 'w-bloodied', params: { state: 'off' } }] })] };
    expect(widgetData(runEvents({ before: off, after: off, manualEventId: event.id }).character, 'w-stats').displayNumbers![0].value).toBe(10);
  });

  it('fires when health drops below half and turns on a switch', () => {
    const before = character([health, bloodied], [bloodiedEvent]);
    const after = patchWidgetData(before, 'w-hp', { currentValue: 8 });
    const result = runEvents({ before, after });

    expect(widgetData(result.character, 'w-bloodied').toggleState).toBe(true);
    expect(result.firings).toHaveLength(1);
    expect(result.firings[0].trigger).toContain('Current HP');
    expect(result.firings[0].effects[0].text).toBe('Bloodied turns on');
  });

  it('does not fire when the threshold was already crossed or the event is disabled', () => {
    const hurt = patchWidgetData(character([health, bloodied], [bloodiedEvent]), 'w-hp', { currentValue: 8 });
    expect(runEvents({ before: hurt, after: patchWidgetData(hurt, 'w-hp', { currentValue: 6 }) }).firings).toHaveLength(0);

    const disabled = character([health, bloodied], [{ ...bloodiedEvent, enabled: false }]);
    expect(runEvents({ before: disabled, after: patchWidgetData(disabled, 'w-hp', { currentValue: 8 }) }).firings).toHaveLength(0);
  });

  it('skips the effects when the condition is false and exposes the new value', () => {
    const event: CharacterEvent = { ...bloodiedEvent, condition: '@event_value < 5' };
    const before = character([health, bloodied], [event]);
    const result = runEvents({ before, after: patchWidgetData(before, 'w-hp', { currentValue: 8 }) });
    expect(result.firings[0].conditionFailed).toBe(true);
    expect(widgetData(result.character, 'w-bloodied').toggleState).toBe(false);

    const deeper = runEvents({ before, after: patchWidgetData(before, 'w-hp', { currentValue: 3 }) });
    expect(deeper.firings[0].conditionFailed).toBeUndefined();
    expect(widgetData(deeper.character, 'w-bloodied').toggleState).toBe(true);
  });

  it('preserves ordinary event writes when an item bonus is later removed', () => {
    const event: CharacterEvent = {
      id: 'signal-event', enabled: true,
      trigger: { kind: 'label.changed', target: 'signal' },
      effects: [{ id: 'add-strength', kind: 'label.add', target: 'str', params: { amount: '3' } }],
    };
    const before = reconcileItemEffects(undefined, character([
      { ...stats, data: { displayNumbers: [{ id: 'strength', label: 'Strength', value: 10, valueLabel: 'str' }] } },
      { ...bag, data: { inventoryItems: [{ id: 'ring', name: 'Ring', fields: [], active: true, effects: [
        { id: 'bonus', amount: 1, target: { kind: 'widget', widgetId: 'w-stats', collection: 'displayNumbers', entryId: 'strength', field: 'value' } },
      ] }] } },
    ], [event], [{ id: 'signal', label: 'signal', value: 0 }]));
    expect(widgetData(before, 'w-stats').displayNumbers![0].value).toBe(11);
    const result = runEvents({ before, after: writeLabelValue(before, 'signal', 1)! });
    expect(widgetData(result.character, 'w-stats').displayNumbers![0].value).toBe(14);
    const inactive = reconcileItemEffects(result.character, patchWidgetData(result.character, 'w-bag', { inventoryItems: [] }));
    expect(widgetData(inactive, 'w-stats').displayNumbers![0].value).toBe(13);
  });

  it('reacts to label changes, writes labels and re-resolves formulas', () => {
    const event: CharacterEvent = {
      id: 'e-str',
      enabled: true,
      trigger: { kind: 'label.changed', target: 'str', params: { direction: 'up' } },
      effects: [{ id: 'f1', kind: 'label.add', target: 'xp', params: { amount: '@event_change * 10' } }],
    };
    const before = character([stats], [event], [{ id: 'v1', label: 'xp', value: 0 }]);
    const after = writeLabelValue(before, 'str', 16)!;
    const result = runEvents({ before, after });

    expect(result.character.variables?.[0].value).toBe(20);
    expect(result.firings[0].effects[0].text).toBe('@xp 0 → 20 (+20)');
  });

  it('reads final adjusted formula values in Event amounts without allowing direct writes to them', () => {
    const event: CharacterEvent = {
      id: 'formula-effect', enabled: true, trigger: { kind: 'manual' }, effects: [
        { id: 'activate', kind: 'switch.set', widgetId: 'w-bloodied', params: { state: 'on' } },
        { id: 'read', kind: 'label.add', target: 'xp', params: { amount: '@str' } },
        { id: 'write', kind: 'label.add', target: 'str', params: { amount: '10' } },
      ],
    };
    const before = character([
      { ...stats, data: { displayNumbers: [{ id: 'strength', label: 'Strength', value: 10, valueLabel: 'str', valueFormula: '10' }] } },
      { ...bloodied, data: { ...bloodied.data, effects: [{ id: 'bonus', target: { kind: 'widget', widgetId: 'w-stats', collection: 'displayNumbers', entryId: 'strength', field: 'value' }, amount: 2 }] } },
    ], [event], [{ id: 'xp', label: 'xp', value: 0 }]);
    const result = runEvents({ before, after: before, manualEventId: event.id });
    expect(result.character.variables![0].value).toBe(12);
    expect(widgetData(result.character, 'w-stats').displayNumbers![0]).toMatchObject({ value: 12, valueFormula: '10' });
    expect(result.firings[0].effects[2].skipped).toBe(true);
  });

  it('chains events and fires each event once to stop loops', () => {
    const ping: CharacterEvent = {
      id: 'e-ping',
      enabled: true,
      trigger: { kind: 'label.changed', target: 'a', params: { direction: 'any' } },
      effects: [{ id: 'f1', kind: 'label.add', target: 'b', params: { amount: '1' } }],
    };
    const pong: CharacterEvent = {
      id: 'e-pong',
      enabled: true,
      trigger: { kind: 'label.changed', target: 'b', params: { direction: 'any' } },
      effects: [{ id: 'f1', kind: 'label.add', target: 'a', params: { amount: '1' } }],
    };
    const before = character([], [ping, pong], [{ id: 'v1', label: 'a', value: 0 }, { id: 'v2', label: 'b', value: 0 }]);
    const after = writeLabelValue(before, 'a', 1)!;
    const result = runEvents({ before, after });

    expect(result.firings.map((firing) => [firing.eventId, firing.depth])).toEqual([['e-ping', 0], ['e-pong', 1]]);
    expect(result.character.variables?.map((variable) => variable.value)).toEqual([2, 1]);
    expect(result.truncated).toBe(false);
  });

  it('cuts very long chains', () => {
    const count = MAX_CHAIN_DEPTH + 3;
    const variables = Array.from({ length: count + 1 }, (_, index) => ({ id: `v${index}`, label: `n${index}`, value: 0 }));
    const events: CharacterEvent[] = Array.from({ length: count }, (_, index) => ({
      id: `e${index}`,
      enabled: true,
      trigger: { kind: 'label.changed', target: `n${index}` },
      effects: [{ id: 'f', kind: 'label.add', target: `n${index + 1}`, params: { amount: '1' } }],
    }));
    const before = character([], events, variables);
    const result = runEvents({ before, after: writeLabelValue(before, 'n0', 1)! });
    expect(result.firings).toHaveLength(MAX_CHAIN_DEPTH);
    expect(result.truncated).toBe(true);
  });

  describe('adding Compendium items', () => {
    const entry: InventoryItem = {
      id: 'library-ring',
      name: 'Ring of Strength',
      description: '<p>A silver ring.</p>',
      fields: [
        { id: 'library-power', name: 'Power', type: 'number', value: 2 },
        { id: 'library-weight', name: 'Weight', type: 'number', value: 0.5 },
        { id: 'library-quantity', name: 'Quantity', type: 'number', value: 5 },
      ],
      effects: [{ id: 'library-bonus', amount: 2, target: { kind: 'variable', variableId: 'strength' } }],
    };
    const event: CharacterEvent = {
      id: 'e-library', enabled: true, trigger: { kind: 'manual' },
      effects: [{ id: 'add', kind: 'inventory.add', widgetId: bag.id, target: entry.id, params: { quantity: '2.9', name: 'Ignored custom name' } }],
    };
    const withLibrary = (widget: Widget): Character => ({
      ...character([widget], [event], [{ id: 'strength', label: 'strength', value: 10 }]),
      compendium: [{ id: 'gear', name: 'Gear', items: [entry] }],
    });
    const run = (hero: Character) => runEvents({ before: hero, after: hero, manualEventId: event.id });

    it.each(['INVENTORY', 'INVENTORY_SLOTS', 'COMPENDIUM'] as const)(
      'copies complete independent entries into %s and follows its activation setting',
      (type) => {
        const before = withLibrary({
          ...bag, type,
          data: {
            ...bag.data,
            inventoryEncumbrance: { enabled: true, unit: 'lb', includeInGlobalLoad: false, showGlobalCounter: false },
            inventoryDefaultFields: [{ id: 'power-template', name: 'Power', type: 'number', defaultValue: 0 }],
            inventorySlots: [{ id: 'ring-slot', name: 'Ring', x: 0, y: 0, w: 50, h: 50, maxItems: 2 }],
            inventoryItems: [{ id: 'existing', name: entry.name, fields: [{ id: 'different', name: 'Power', type: 'number', value: 99 }] }],
          },
        });
        const first = run(before).character;
        const twice = run(first).character;
        const items = widgetData(twice, bag.id).inventoryItems!;
        expect(items).toHaveLength(3);
        expect(items[0]).toEqual(before.sheets[0].widgets[0].data.inventoryItems![0]);
        expect(new Set(items.map((item) => item.id)).size).toBe(3);
        expect(items[1].id).not.toBe(entry.id);
        for (const item of items.slice(1)) {
          expect(item.name).toBe(entry.name);
          expect(item.description).toBe(entry.description);
          expect(item.fields.find((field) => field.name === 'Power')).toMatchObject({ value: 2, templateId: 'power-template' });
          expect(item.fields.every((field) => !entry.fields.some((original) => original.id === field.id))).toBe(true);
          expect(item.effects![0]).toMatchObject({ amount: 2, target: entry.effects![0].target });
          expect(item.active).toBe(type === 'INVENTORY_SLOTS');
          if (type === 'COMPENDIUM') {
            expect(item.quantity).toBeUndefined();
            expect(item.fields.find((field) => field.name === 'Quantity')?.value).toBe(2);
            expect(item.fields.find((field) => field.name === 'Weight')?.reserved).toBeUndefined();
          } else {
            expect(item.quantity).toBe(2);
            expect(item.fields.find((field) => field.name === 'Weight')).toMatchObject({ value: 0.5, reserved: 'weight' });
          }
          expect(item.slotId).toBe(type === 'INVENTORY_SLOTS' ? 'ring-slot' : undefined);
        }
        expect(items[1].effects![0].id).not.toBe(items[2].effects![0].id);
        expect(items[1].effects![0].id).not.toBe(entry.effects![0].id);
        expect(twice.variables![0].value).toBe(type === 'INVENTORY_SLOTS' ? 14 : 10);
        const inactive = reconcileItemEffects(twice, patchWidgetData(twice, bag.id, {
          inventoryItems: items.map((item) => ({ ...item, active: false })),
        }));
        expect(inactive.variables![0].value).toBe(10);
        expect(twice.compendium).toEqual(before.compendium);
      },
    );

    it('uses the current entry after a rename and preserves the reference through serialization', () => {
      const before = withLibrary({ ...bag, data: { ...bag.data, autoActivateItems: true } });
      const updated = JSON.parse(JSON.stringify({
        ...before,
        compendium: [{ id: 'new-section', name: 'Magic', items: [{ ...entry, name: 'Greater ring', description: '<p>Updated</p>' }] }],
      })) as Character;
      expect(describeEffect(updated, updated.events![0].steps[0].effects[0])).toContain('Magic · Greater ring from compendium');
      const result = run(updated).character;
      expect(widgetData(result, bag.id).inventoryItems![0]).toMatchObject({ name: 'Greater ring', description: '<p>Updated</p>', active: true });
      expect(result.variables![0].value).toBe(12);
    });

    it('reports deleted entries and does not substitute an identically named entry', () => {
      const before = withLibrary(bag);
      const missing = { ...before, compendium: [{ id: 'gear', name: 'Gear', items: [{ ...entry, id: 'replacement' }] }] };
      expect(getEffectProblem(missing, missing.events![0].steps[0].effects[0])).toBe('Item no longer exists');
      const result = run(missing);
      expect(widgetData(result.character, bag.id).inventoryItems).toEqual([]);
      expect(result.firings[0].effects[0].text).toContain('The compendium entry no longer exists');
    });

    it('does not add a copy or apply its Effects when equipment slots are full or quantity is zero', () => {
      const full = withLibrary({
        ...bag, type: 'INVENTORY_SLOTS',
        data: { inventorySlots: [{ id: 'ring-slot', name: 'Ring', x: 0, y: 0, w: 50, h: 50 }], inventoryItems: [{ id: 'occupant', name: 'Other ring', fields: [], slotId: 'ring-slot' }] },
      });
      const blocked = run(full);
      expect(widgetData(blocked.character, bag.id).inventoryItems).toHaveLength(1);
      expect(blocked.firings[0].effects[0].text).toContain('No free slot for Ring of Strength');
      expect(blocked.character.variables![0].value).toBe(10);
      const zero = withLibrary(bag);
      zero.events![0].steps[0].effects[0].params = { quantity: '0' };
      expect(widgetData(run(zero).character, bag.id).inventoryItems).toEqual([]);
    });

    it('offers section-qualified entries and hides the custom name only for a Compendium choice', () => {
      const hero = withLibrary(bag);
      const def = getEffectDef('inventory.add')!;
      expect(def.target!.options({ character: hero, widget: bag })).toContainEqual({ value: entry.id, label: 'Gear · Ring of Strength' });
      expect(getVisibleParams(def.params, {}, { character: hero, target: entry.id }).map((spec) => spec.key)).toEqual(['quantity']);
      expect(getVisibleParams(def.params, {}, { character: hero }).map((spec) => spec.key)).toEqual(['name', 'quantity', 'icon']);
      expect(getVisibleParams(def.params, {}, { character: hero, target: 'custom' }).map((spec) => spec.key)).toEqual(['name', 'quantity', 'icon']);
      expect(getVisibleParams(def.params, { icon: 'sword' }, { character: hero }).map((spec) => spec.key)).toContain('iconColor');
    });

    it('gives a custom item the chosen icon and color', () => {
      const custom = character([bag], [{
        ...event,
        effects: [{ id: 'add', kind: 'inventory.add', widgetId: bag.id, params: { name: 'Sword', icon: 'broadsword', iconColor: '#FF0000' } }],
      }]);
      expect(widgetData(run(custom).character, bag.id).inventoryItems![0]).toMatchObject({ name: 'Sword', icon: 'broadsword', iconColor: '#ff0000' });
    });

    it('ignores unused custom-name references when a Compendium entry is selected', () => {
      const hero = withLibrary(bag);
      const stored = normalizeEvent({
        ...event,
        effects: [{ ...event.effects[0], params: { quantity: '1', name: '@event_unavailable' } }],
      });
      expect(getEventProblems(hero, stored)).toEqual([]);
      stored.steps[0].effects[0].target = 'custom';
      expect(getEventProblems(hero, stored)).toContain("Uses @event_unavailable, which isn't available where it's used");
    });

    it('preserves name-based additions and stacking for legacy custom-item events', () => {
      const custom = character([bag], [{
        ...event,
        effects: [{ id: 'add', kind: 'inventory.add', widgetId: bag.id, params: { name: 'Potion', quantity: '2' } }],
      }]);
      const first = run(custom).character;
      const twice = run(first).character;
      expect(widgetData(twice, bag.id).inventoryItems).toHaveLength(1);
      expect(widgetData(twice, bag.id).inventoryItems![0]).toMatchObject({ name: 'Potion', quantity: 4 });
      expect(describeEffect(custom, custom.events![0].steps[0].effects[0])).toBe('Add 2 × Potion to Bag');
    });
  });

  describe('Effect-adjusted clocks', () => {
    it.each([2, -2])('detects formula clock threshold crossings from an unrestricted %s Effect', (amount) => {
      const base = amount > 0 ? 6 : 0;
      const clock: Widget = {
        id: 'clock-widget', type: 'PROGRESS_CLOCK', x: 0, y: 0,
        data: { clockItems: [{ id: 'clock', name: 'Progress', value: base, valueFormula: String(base), segments: 6 }] },
      };
      const source: Widget = {
        ...bloodied,
        data: {
          toggleState: false,
          effects: [{
            id: 'bonus', amount, allowExceedLimits: true,
            target: { kind: 'widget', widgetId: clock.id, collection: 'clockItems', entryId: 'clock', field: 'value' },
          }],
        },
      };
      const event: CharacterEvent = {
        id: 'crossing', enabled: true,
        trigger: { kind: 'value.crosses', widgetId: clock.id, params: { compare: amount > 0 ? 'above' : 'below', threshold: String(base) } },
        effects: [{ id: 'log', kind: 'log.message', params: { message: 'Crossed the threshold' } }],
      };
      const before = character([clock, source], [event]);
      const after = reconcileItemEffects(before, patchWidgetData(before, source.id, { toggleState: true }));
      expect(widgetData(after, clock.id).clockItems![0].value).toBe(base + amount);
      const result = runEvents({ before, after });
      expect(result.firings).toHaveLength(1);
      expect(widgetData(result.character, clock.id).clockItems![0].value).toBe(base + amount);
    });

    it.each([undefined, '*'])('decreases the final unrestricted clock value with target %s', (target) => {
      const clock: Widget = {
        id: 'clock-widget', type: 'PROGRESS_CLOCK', x: 0, y: 0,
        data: { clockItems: [
          { id: 'boosted', name: 'Boosted', value: 6, segments: 6 },
          { id: 'plain', name: 'Plain', value: 1, segments: 6 },
        ] },
      };
      const source: Widget = {
        ...bloodied,
        data: {
          toggleState: true,
          effects: [{
            id: 'bonus', amount: 2, allowExceedLimits: true,
            target: { kind: 'widget', widgetId: clock.id, collection: 'clockItems', entryId: 'boosted', field: 'value' },
          }],
        },
      };
      const event: CharacterEvent = {
        id: 'decrease', enabled: true, trigger: { kind: 'manual' },
        effects: [{ id: 'subtract', kind: 'value.subtract', widgetId: clock.id, target, params: { amount: '1', clamp: 'no' } }],
      };
      const before = reconcileItemEffects(undefined, character([clock, source], [event]));
      const result = runEvents({ before, after: before, manualEventId: event.id });
      expect(widgetData(result.character, clock.id).clockItems!.map((item) => item.value)).toEqual([7, target === '*' ? 0 : 1]);
      const inactive = reconcileItemEffects(result.character, patchWidgetData(result.character, source.id, { toggleState: false }));
      expect(widgetData(inactive, clock.id).clockItems![0].value).toBe(5);
    });
  });

  describe('all numeric targets', () => {
    const numbers: Widget = {
      ...stats,
      data: {
        label: 'Stats',
        displayNumbers: [
          { id: 'first', label: 'Repeated name', value: 1, minValue: -2, maxValue: 8 },
          { id: 'second', label: 'Repeated name', value: 4, minValue: 0, maxValue: 6 },
          { id: 'computed', label: 'Computed', value: 10, valueFormula: '10' },
        ],
      },
    };
    const eventFor = (kind: string, params: CharacterEventEffect['params'] = {}, target = '*'): CharacterEvent => ({
      id: 'all-event', enabled: true, trigger: { kind: 'manual' },
      effects: [{ id: 'all-effect', kind, widgetId: numbers.id, target, params }],
    });
    const run = (widget: Widget, event: CharacterEvent) => {
      const before = character([widget], [event]);
      return runEvents({ before, after: before, manualEventId: event.id });
    };
    const values = (hero: Character) => widgetData(hero, numbers.id).displayNumbers!.map((item) => item.value);

    it.each([
      ['value.add', [4, 6, 10]],
      ['value.subtract', [-2, 1, 10]],
      ['value.set', [3, 3, 10]],
      ['value.fill', [8, 6, 10]],
      ['value.empty', [-2, 0, 10]],
    ] as const)('applies %s to every writable value, including duplicate names, with individual limits', (kind, expected) => {
      const event = eventFor(kind, { amount: '3' });
      const result = run(numbers, event);
      expect(values(result.character)).toEqual(expected);
      expect(values(character([numbers], []))).toEqual([1, 4, 10]);
      expect(getEventProblems(result.character, normalizeEvent(event))).toEqual([]);
    });

    it('applies fractional amounts without changing computed values', () => {
      expect(values(run(numbers, eventFor('value.add', { amount: '0.5' })).character)).toEqual([1.5, 4.5, 10]);
    });

    it.each([
      ['default', [2, 2, 10], 1],
      ['once', [2, 2, 10], 1],
      ['each', [2, 5, 10], 2],
    ] as const)('uses the %s dice policy without rolling for computed values', (rollMode, expected, count) => {
      let rolls = 0;
      const widget = { ...numbers, data: { ...numbers.data, displayNumbers: numbers.data.displayNumbers!.map((item) => (
        item.valueFormula ? item : { ...item, value: 0 }
      )) } };
      const result = withDieRoller((faces) => {
        expect(faces).toBe(6);
        return [2, 5][rolls++];
      }, () => run(widget, eventFor('value.add', { amount: '1d6', ...(rollMode === 'default' ? {} : { rollMode }) })));
      expect(values(result.character)).toEqual(expected);
      expect(rolls).toBe(count);
    });

    it('keeps single-value selection and legacy unspecified targets unchanged', () => {
      const def = getEffectDef('value.add')!;
      const hero = character([numbers], []);
      expect(def.target!.options({ character: hero, widget: numbers })).toContainEqual({ value: '*', label: 'All' });
      expect(createEffect(hero, def, numbers).target).toBe('Repeated name');
      const single = eventFor('value.add', { amount: '2', rollMode: 'each' }, 'Repeated name');
      expect(values(run(numbers, single).character)).toEqual([3, 4, 10]);
      const legacy = { ...single, effects: [{ ...single.effects[0], target: undefined }] };
      expect(values(run(numbers, legacy).character)).toEqual([3, 4, 10]);
      expect(getVisibleParams(def.params, {}, { character: hero, target: '*' }).map((spec) => spec.key)).toContain('rollMode');
      expect(getVisibleParams(def.params, {}, { character: hero, target: 'Repeated name' }).map((spec) => spec.key)).not.toContain('rollMode');
    });

    it.each([
      {
        type: 'NUMBER',
        data: { numberItems: [{ name: 'One', value: 1 }, { name: 'Two', value: 2 }] },
        read: (data: Widget['data']) => data.numberItems!.map((item) => item.value), expected: [3, 4],
      },
      {
        type: 'POOL',
        data: { poolResources: [{ name: 'One', current: 1, max: 8, style: 'circle' }, { name: 'Two', current: 2, max: 8, style: 'circle' }] },
        read: (data: Widget['data']) => data.poolResources!.map((item) => item.current), expected: [3, 4],
      },
      {
        type: 'MIXED_FIELDS',
        data: { mixedFields: [{ name: 'Number', type: 'number', value: 1 }, { name: 'Progress', type: 'progress', current: 2, max: 8 }, { name: 'Resource', type: 'resource', current: 3, max: 8, style: 'circle' }] },
        read: (data: Widget['data']) => data.mixedFields!.flatMap((item) => (
          item.type === 'number' ? [Number(item.value)] : item.type === 'progress' || item.type === 'resource' ? [item.current] : []
        )), expected: [3, 4, 5],
      },
      {
        type: 'PROGRESS_CLOCK',
        data: { clockItems: [{ id: 'clock-one', name: 'One', value: 1, segments: 6 }, { id: 'clock-two', name: 'Two', value: 2, segments: 6 }] },
        read: (data: Widget['data']) => data.clockItems!.map((item) => item.value), expected: [3, 4],
      },
      {
        type: 'SPELL_SLOT',
        data: { spellLevels: [{ level: 1, max: 4, used: 3 }, { level: 2, max: 4, used: 2 }] },
        read: (data: Widget['data']) => data.spellLevels!.map((item) => item.used), expected: [1, 0],
      },
      {
        type: 'WALLET',
        data: { walletCurrencies: [{ name: 'Gold', amount: 1, rate: 1 }, { name: 'Silver', amount: 2, rate: 1 }] },
        read: (data: Widget['data']) => data.walletCurrencies!.map((item) => item.amount), expected: [3, 4],
      },
      {
        type: 'INVENTORY',
        data: { inventoryItems: [{ id: 'one', name: 'One', quantity: 1, fields: [] }, { id: 'two', name: 'Two', quantity: 2, fields: [] }] },
        read: (data: Widget['data']) => data.inventoryItems!.map((item) => item.quantity!), expected: [3, 4],
      },
    ] satisfies { type: Widget['type']; data: Widget['data']; read: (data: Widget['data']) => number[]; expected: number[] }[])('preserves every update in $type collections instead of overwriting earlier changes', ({ type, data, read, expected }) => {
      const widget: Widget = { ...numbers, type, data };
      const result = run(widget, eventFor('value.add', { amount: '2' }));
      expect(read(widgetData(result.character, numbers.id))).toEqual(expected);
    });

    it('reports invalid amounts and empty writable sets without changing data', () => {
      const invalid = run(numbers, eventFor('value.add', { amount: '@missing' }));
      expect(values(invalid.character)).toEqual([1, 4, 10]);
      expect(invalid.firings[0].effects[0]).toMatchObject({ skipped: true });
      expect(invalid.firings[0].effects[0].text).toContain("the amount isn't valid");
      const computedOnly = { ...numbers, data: { displayNumbers: [numbers.data.displayNumbers![2]] } };
      const empty = run(computedOnly, eventFor('value.add', { amount: '1d6' }));
      expect(values(empty.character)).toEqual([10]);
      expect(empty.firings[0].effects[0].text).toContain('No writable values');
    });

    it('fills bounded values while explaining values without a maximum', () => {
      const widget = { ...numbers, data: { displayNumbers: [
        { id: 'bounded', label: 'Bounded', value: 1, maxValue: 8 },
        { id: 'unbounded', label: 'Unbounded', value: 2 },
      ] } };
      const result = run(widget, eventFor('value.fill'));
      expect(values(result.character)).toEqual([8, 2]);
      expect(result.firings[0].effects[0].text).toContain('Unbounded has no maximum');
    });
  });

  it('adds money when an item is added to the inventory', () => {
    const event: CharacterEvent = {
      id: 'e-loot',
      enabled: true,
      trigger: { kind: 'inventory.added', widgetId: 'w-bag', params: { name: 'gem' } },
      effects: [{ id: 'f1', kind: 'wallet.add', widgetId: 'w-purse', target: 'gp', params: { amount: '50' } }],
    };
    const before = character([bag, purse], [event]);
    const other = patchWidgetData(before, 'w-bag', { inventoryItems: [{ id: 'i1', name: 'Rope', fields: [] }] });
    expect(runEvents({ before, after: other }).firings).toHaveLength(0);

    const gem = patchWidgetData(before, 'w-bag', { inventoryItems: [{ id: 'i2', name: 'Gem', fields: [] }] });
    const result = runEvents({ before, after: gem });
    expect(widgetData(result.character, 'w-purse').walletCurrencies?.[0].amount).toBe(55);
  });

  it('matches dice roll actions and writes interpolated messages', () => {
    const event: CharacterEvent = {
      id: 'e-crit',
      enabled: true,
      trigger: { kind: 'dice.rolled', widgetId: 'w-roller', params: { result: 'die', face: '20' } },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: 'Critical! Rolled {@event_total} with STR {@str}' } }],
    };
    const before = character([roller, stats], [event]);
    const miss = runEvents({ before, after: before, actions: [{ widgetId: 'w-roller', kind: 'roll', total: 12, dice: [12] }] });
    expect(miss.firings).toHaveLength(0);

    const hit = runEvents({ before, after: before, actions: [{ widgetId: 'w-roller', kind: 'roll', total: 20, dice: [20], text: '1d20' }] });
    expect(hit.firings).toHaveLength(1);
    expect(hit.firings[0].effects[0]).toMatchObject({ text: 'Critical! Rolled 20 with STR 14', skipped: false });
  });

  it('passes the roll total and its highest and lowest dice to the event', () => {
    const event: CharacterEvent = {
      id: 'e-roll',
      enabled: true,
      trigger: { kind: 'dice.rolled', widgetId: 'w-roller' },
      effects: [
        { id: 'f1', kind: 'label.add', target: 'xp', params: { amount: '@event_total' } },
        { id: 'f2', kind: 'log.message', params: { message: 'High {@event_highest}, low {@event_lowest}' } },
      ],
    };
    const before = character([roller], [event], [{ id: 'v1', label: 'xp', value: 0 }]);
    const result = runEvents({ before, after: before, actions: [{ widgetId: 'w-roller', kind: 'roll', total: 10, dice: [3, 5] }] });
    expect(result.character.variables?.[0].value).toBe(10);
    expect(result.firings[0].effects[1].text).toBe('High 5, low 3');
  });

  it('passes the damage taken and the health left to the condition and effects', () => {
    const event: CharacterEvent = {
      id: 'e-hit',
      enabled: true,
      trigger: { kind: 'health.damaged', widgetId: 'w-hp' },
      condition: '@event_damage >= 5',
      effects: [{ id: 'f1', kind: 'log.message', params: { message: 'Took {@event_damage}, {@event_hp}/{@event_max_hp} left' } }],
    };
    const before = character([health], [event]);
    const big = runEvents({ before, after: patchWidgetData(before, 'w-hp', { currentValue: 12 }) });
    expect(big.firings[0].effects[0].text).toBe('Took 8, 12/20 left');

    const small = runEvents({ before, after: patchWidgetData(before, 'w-hp', { currentValue: 18 }) });
    expect(small.firings[0].conditionFailed).toBe(true);
  });

  it('gives trigger data its empty value when an event is run by hand', () => {
    const event: CharacterEvent = {
      id: 'e-hit',
      enabled: true,
      trigger: { kind: 'health.damaged', widgetId: 'w-hp' },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: 'Took {@event_damage}' } }],
    };
    const before = character([health], [event]);
    const result = runEvents({ before, after: before, manualEventId: 'e-hit' });
    expect(result.firings[0].effects[0].text).toBe('Took 0');
  });

  it('passes how much time passed and how many days began when the calendar moves', () => {
    const at = (day: number, hour: number) => Date.UTC(2024, 0, day, hour) / 1000;
    const calendar: Widget = { id: 'w-cal', type: 'CALENDAR', x: 0, y: 0, data: { label: 'Calendar', calendarMode: 'gregorian', calendarTime: at(1, 8) } };
    const events: CharacterEvent[] = [
      {
        id: 'e-time',
        enabled: true,
        trigger: { kind: 'calendar.advanced', widgetId: 'w-cal' },
        effects: [{ id: 'f1', kind: 'log.message', params: { message: '{@event_hours}h {@event_minutes}m {floor(@event_days)}d' } }],
      },
      {
        id: 'e-day',
        enabled: true,
        trigger: { kind: 'calendar.newPeriod', widgetId: 'w-cal', params: { unit: 'day' } },
        effects: [{ id: 'f1', kind: 'log.message', params: { message: '{@event_count} new days' } }],
      },
    ];
    const before = character([calendar], events);
    const result = runEvents({ before, after: patchWidgetData(before, 'w-cal', { calendarTime: at(4, 9) }) });
    expect(result.firings.map((firing) => firing.effects[0].text)).toEqual(['73h 4380m 3d', '3 new days']);
  });

  it('watches the level of an experience widget and passes the levels gained', () => {
    const xp: Widget = {
      id: 'w-xp',
      type: 'XP_LEVEL',
      x: 0,
      y: 0,
      data: { label: 'Experience', currentValue: 250, xpLevels: [{ id: 'l1', xp: 0 }, { id: 'l2', xp: 300 }, { id: 'l3', xp: 900 }, { id: 'l4', xp: 2700 }] },
    };
    const event: CharacterEvent = {
      id: 'e-level',
      enabled: true,
      trigger: { kind: 'value.changed', widgetId: 'w-xp', target: 'level', params: { direction: 'up' } },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: 'Level {@event_before} → {@event_value} (+{@event_change})' } }],
    };
    const before = character([xp], [event]);
    expect(getEventProblems(before, normalizeEvent(event))).toEqual([]);

    expect(runEvents({ before, after: patchWidgetData(before, 'w-xp', { currentValue: 280 }) }).firings).toHaveLength(0);
    const result = runEvents({ before, after: patchWidgetData(before, 'w-xp', { currentValue: 1000 }) });
    expect(result.firings[0].trigger).toContain('Level 1 → 3');
    expect(result.firings[0].effects[0].text).toBe('Level 1 → 3 (+2)');

    const effectTargets = getWidgetEventDefs('XP_LEVEL').effects.flatMap((def) => def.target?.options({ character: before, widget: xp }) ?? []);
    expect(effectTargets.some((option) => option.value === 'level')).toBe(false);
  });

  it('runs the events of an event button when that button is pressed', () => {
    const button: Widget = { id: 'w-wind', type: 'EVENT_BUTTON', x: 0, y: 0, data: { label: 'Second Wind', buttonText: 'Second Wind' } };
    const other: Widget = { id: 'w-other', type: 'EVENT_BUTTON', x: 0, y: 0, data: { label: 'Rage' } };
    const event: CharacterEvent = {
      id: 'e-wind',
      enabled: true,
      trigger: { kind: 'button.pressed', widgetId: 'w-wind' },
      effects: [{ id: 'f1', kind: 'value.add', widgetId: 'w-hp', target: 'current', params: { amount: '5' } }],
    };
    const before = character([button, other, { ...health, data: { ...health.data, currentValue: 10 } }], [event]);

    expect(describeTrigger(before, event.trigger)).toBe('Second Wind is pressed');
    expect(createEventDraft(before, button).trigger).toEqual({ kind: 'button.pressed', widgetId: 'w-wind' });

    const elsewhere = runEvents({ before, after: before, actions: [{ widgetId: 'w-other', kind: 'press' }] });
    expect(elsewhere.firings).toHaveLength(0);

    const pressed = runEvents({ before, after: before, actions: [{ widgetId: 'w-wind', kind: 'press' }] });
    expect(widgetData(pressed.character, 'w-hp').currentValue).toBe(15);
    expect(pressed.firings[0]).toMatchObject({ trigger: 'Button pressed', depth: 0 });
  });

  it('runs the events of a {[Name]} button written in a widget text', () => {
    const notes: Widget = {
      id: 'w-notes',
      type: 'TEXT',
      x: 0,
      y: 0,
      data: { label: 'Notes', richText: '<p>Use {[Second Wind]} or {[Rage]} &amp; {{[Escaped]}}</p><p>{[second  wind]}</p>' },
    };
    const plain: Widget = { id: 'w-plain', type: 'TEXT', x: 0, y: 0, data: { label: 'Plain', text: 'No buttons here' } };
    const table: Widget = { id: 'w-table', type: 'TABLE', x: 0, y: 0, data: { label: 'Table', rows: [{ cells: ['{[Dodge]}'] }] } };
    const event: CharacterEvent = {
      id: 'e-wind',
      enabled: true,
      trigger: { kind: TEXT_BUTTON_KIND, widgetId: 'w-notes', target: 'Second Wind' },
      effects: [{ id: 'f1', kind: 'value.add', widgetId: 'w-hp', target: 'current', params: { amount: '5' } }],
    };
    const before = character([notes, plain, table, { ...health, data: { ...health.data, currentValue: 10 } }], [event]);

    expect(findInlineButtonNames(notes.data)).toEqual(['Second Wind', 'Rage']);
    expect(findInlineButtonNames(table.data)).toEqual(['Dodge']);
    expect(describeTrigger(before, event.trigger)).toBe('Second Wind in Notes is pressed');
    expect(createTextButtonDraft(notes, 'Rage')).toMatchObject({
      name: 'Rage',
      trigger: { kind: TEXT_BUTTON_KIND, widgetId: 'w-notes', target: 'Rage' },
    });
    expect(createEventDraft(before, plain).trigger.kind).not.toBe(TEXT_BUTTON_KIND);
    const triggerSources = getEventSourceWidgets(before, 'trigger').flatMap((group) => group.widgets.map((widget) => widget.id));
    expect(triggerSources).toEqual(expect.arrayContaining(['w-notes', 'w-table']));
    expect(triggerSources).not.toContain('w-plain');
    expect(getEventSourceWidgets(before, 'trigger', 'w-plain').flatMap((group) => group.widgets.map((widget) => widget.id))).toContain('w-plain');

    const otherButton = runEvents({ before, after: before, actions: [{ widgetId: 'w-notes', kind: 'press', target: 'Rage' }] });
    expect(otherButton.firings).toHaveLength(0);

    const pressed = runEvents({ before, after: before, actions: [{ widgetId: 'w-notes', kind: 'press', target: 'second  WIND' }] });
    expect(widgetData(pressed.character, 'w-hp').currentValue).toBe(15);
    expect(pressed.firings[0]).toMatchObject({ trigger: 'second  WIND pressed', depth: 0 });
  });

  it('runs an event by hand, ignoring its trigger and enabled switch', () => {
    const event: CharacterEvent = {
      id: 'e-manual',
      enabled: false,
      trigger: { kind: 'manual' },
      effects: [
        { id: 'f1', kind: 'value.subtract', widgetId: 'w-hp', target: 'current', params: { amount: '25' } },
        { id: 'f2', kind: 'dice.roll', params: { dice: '2d6', title: 'Fear' } },
      ],
    };
    const before = character([health], [event, bloodiedEvent]);
    const result = runEvents({ before, after: before, manualEventId: 'e-manual' });
    expect(widgetData(result.character, 'w-hp').currentValue).toBe(0);
    expect(result.firings[0]).toMatchObject({ manual: true, depth: 0 });
    expect(result.rolls).toHaveLength(1);
    expect(result.rolls[0].title).toBe('Fear');
  });

  it('runs other events right away, once each, and explains when it cannot', () => {
    const helper: CharacterEvent = {
      id: 'e-helper',
      name: 'Gain XP',
      enabled: true,
      trigger: { kind: 'manual' },
      effects: [{ id: 'f1', kind: 'label.add', target: 'xp', params: { amount: '5' } }],
    };
    const off: CharacterEvent = { ...helper, id: 'e-off', name: 'Sleeping', enabled: false };
    const main: CharacterEvent = {
      id: 'e-main',
      name: 'Level up',
      enabled: true,
      trigger: { kind: 'manual' },
      effects: [
        { id: 'f1', kind: 'event.run', target: 'e-helper' },
        { id: 'f2', kind: 'log.message', params: { message: 'XP is {@xp}' } },
        { id: 'f3', kind: 'event.run', target: 'e-helper' },
        { id: 'f4', kind: 'event.run', target: 'e-off' },
        { id: 'f5', kind: 'event.run', target: 'e-gone' },
      ],
    };
    const before = character([], [main, helper, off], [{ id: 'v1', label: 'xp', value: 0 }]);
    const result = runEvents({ before, after: before, manualEventId: 'e-main' });

    expect(result.character.variables?.[0].value).toBe(5);
    expect(result.firings.map((firing) => [firing.eventId, firing.depth, firing.trigger])).toEqual([
      ['e-main', 0, 'Run by hand'],
      ['e-helper', 1, 'Run by "Level up"'],
    ]);
    expect(result.firings[0].effects.map((effect) => [effect.text, effect.skipped])).toEqual([
      ['Run "Gain XP"', false],
      ['XP is 5', false],
      ['Can\'t run: "Gain XP" already ran', true],
      ['Can\'t run: "Sleeping" is turned off', true],
      ['Can\'t run: the event was deleted', true],
    ]);
    expect(describeEffect(before, main.effects[0])).toBe('Run "Gain XP"');
    expect(describeEffect(before, main.effects[4])).toBe('Run a deleted event');
    expect(getEventProblems(before, normalizeEvent(main))).toEqual(['Effect 5: Event no longer exists']);
  });

  it('discards cards and brings them back, with a trigger for each', () => {
    const card = (id: string, title: string): CardTableCard => ({ id, title, symbol: '', body: '', faceUp: false });
    const table: Widget = { id: 'w-cards', type: 'DECK_OF_CARDS', x: 0, y: 0, data: { label: 'Fate', cardTableCards: [card('c1', 'Tower'), card('c2', 'Sun')] } };
    const discard: CharacterEvent = {
      id: 'e-discard',
      enabled: true,
      trigger: { kind: 'manual' },
      effects: [{ id: 'f1', kind: 'cards.revealTop', widgetId: 'w-cards' }, { id: 'f2', kind: 'cards.discardTop', widgetId: 'w-cards' }],
    };
    const discarded: CharacterEvent = {
      id: 'e-discarded',
      enabled: true,
      trigger: { kind: 'cards.discarded', widgetId: 'w-cards' },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: '{@event_card}, {@event_discarded} in the pile' } }],
    };
    const before = character([table], [discard, discarded]);
    const result = runEvents({ before, after: before, manualEventId: 'e-discard' });
    const data = widgetData(result.character, 'w-cards');
    expect(data.cardTableCards?.map((item) => item.id)).toEqual(['c2']);
    expect(data.cardTableDiscardedCards?.map((item) => [item.id, item.faceUp])).toEqual([['c1', true]]);
    expect(result.firings[0].effects.map((effect) => effect.text)).toEqual(['Fate: Revealed "Tower"', 'Fate: Discarded "Tower"']);
    expect(result.firings[1].effects[0].text).toBe('Tower, 1 in the pile');

    const restore: CharacterEvent = {
      id: 'e-restore',
      enabled: true,
      trigger: { kind: 'manual' },
      effects: [{ id: 'f1', kind: 'cards.restore', widgetId: 'w-cards', params: { which: 'all', position: 'bottom' } }],
    };
    const returned: CharacterEvent = {
      id: 'e-returned',
      enabled: true,
      trigger: { kind: 'cards.returned', widgetId: 'w-cards' },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: '{@event_card} x{@event_count}' } }],
    };
    const later = { ...result.character, events: [restore, returned].map(normalizeEvent) };
    const back = runEvents({ before: later, after: later, manualEventId: 'e-restore' });
    expect(widgetData(back.character, 'w-cards').cardTableCards?.map((item) => item.id)).toEqual(['c2', 'c1']);
    expect(widgetData(back.character, 'w-cards').cardTableDiscardedCards).toEqual([]);
    expect(back.firings[0].effects[0].text).toBe('Fate: Put "Tower" back at the bottom of the deck');
    expect(back.firings[1].effects[0].text).toBe('Tower x1');
  });

  it('cycles menus, reacts to a chosen option and writes text fields', () => {
    const status: Widget = {
      id: 'w-mixed',
      type: 'MIXED_FIELDS',
      x: 0,
      y: 0,
      data: {
        label: 'Status',
        mixedFields: [
          { name: 'Stance', type: 'menu', value: 'Calm', options: ['Calm', 'Angry', 'Frenzied'] },
          { name: 'Note', type: 'text', value: '' },
          { name: 'Title', type: 'text', value: 'Hero', valueFormula: '"Hero"' },
        ],
      },
    };
    const cycle: CharacterEvent = {
      id: 'e-cycle',
      enabled: true,
      trigger: { kind: 'manual' },
      effects: [{ id: 'f1', kind: 'mixedMenu.set', widgetId: 'w-mixed', target: 'Stance', params: { option: '__next' } }],
    };
    const angry: CharacterEvent = {
      id: 'e-angry',
      enabled: true,
      trigger: { kind: 'mixedMenu.changed', widgetId: 'w-mixed', target: 'Stance', params: { to: 'angry' } },
      effects: [
        { id: 'f1', kind: 'mixedText.set', widgetId: 'w-mixed', target: 'Note', params: { text: 'Now {@event_value}, was {@event_before}' } },
        { id: 'f2', kind: 'mixedText.set', widgetId: 'w-mixed', target: 'Title', params: { text: 'Brute' } },
      ],
    };
    const before = character([status], [cycle, angry]);
    const result = runEvents({ before, after: before, manualEventId: 'e-cycle' });
    const fields = widgetData(result.character, 'w-mixed').mixedFields!;
    expect(fields.map((field) => ('value' in field ? field.value : null))).toEqual(['Angry', 'Now Angry, was Calm', 'Hero']);
    expect(result.firings[1].trigger).toBe('Stance: Calm → Angry');
    expect(result.firings[1].effects[1]).toMatchObject({ text: "Status: Title is computed by a formula and can't be changed", skipped: true });

    const again = runEvents({ before: result.character, after: result.character, manualEventId: 'e-cycle' });
    expect(again.firings).toHaveLength(1);
    const wrapped = runEvents({ before: again.character, after: again.character, manualEventId: 'e-cycle' });
    expect(wrapped.firings[0].effects[0].text).toBe('Status: Stance: Frenzied → Calm');

    const options = getWidgetEventDefs('MIXED_FIELDS').triggers.find((def) => def.kind === 'mixedMenu.changed')!.params![0].options;
    const choices = typeof options === 'function' ? options({ character: before, widget: status, target: 'Stance' }) : options;
    expect(choices?.map((option) => option.value)).toEqual(['', 'Calm', 'Angry', 'Frenzied']);
  });

  it('changes item fields, reacts to them and watches the carried weight', () => {
    const pack: Widget = {
      id: 'w-pack',
      type: 'INVENTORY',
      x: 0,
      y: 0,
      data: {
        label: 'Pack',
        inventoryEncumbrance: { enabled: true, unit: 'lb', localCapacity: 10, includeInGlobalLoad: false, showGlobalCounter: false },
        inventoryItems: [
          { id: 'i1', name: 'Torch', fields: [{ id: 'f-lit', name: 'Lit', type: 'checkbox', value: false }, { id: 'f-w', name: 'Weight', type: 'number', value: 1, reserved: 'weight' }] },
          { id: 'i2', name: 'Lantern', fields: [{ id: 'f-lit2', name: 'Lit', type: 'checkbox', value: false }, { id: 'f-w2', name: 'Weight', type: 'number', value: 2, reserved: 'weight' }] },
        ],
      },
    };
    const lightAll: CharacterEvent = {
      id: 'e-light',
      enabled: true,
      trigger: { kind: 'manual' },
      effects: [
        { id: 'f1', kind: 'inventory.setField', widgetId: 'w-pack', target: 'lit', params: { name: '', value: '1' } },
        { id: 'f2', kind: 'inventory.setField', widgetId: 'w-pack', target: 'Weight', params: { name: 'Lantern', value: '@hp * 5' } },
        { id: 'f3', kind: 'inventory.setField', widgetId: 'w-pack', target: 'Weight', params: { name: 'Torch', value: 'heavy' } },
      ],
    };
    const lit: CharacterEvent = {
      id: 'e-lit',
      enabled: true,
      trigger: { kind: 'inventory.fieldChanged', widgetId: 'w-pack', target: 'Lit', params: { name: 'Torch' } },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: '{@event_item} {@event_field}: {@event_before} → {@event_value}' } }],
    };
    const heavy: CharacterEvent = {
      id: 'e-heavy',
      enabled: true,
      trigger: { kind: 'value.crosses', widgetId: 'w-pack', target: 'load', params: { compare: 'above', threshold: '100%' } },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: 'Carrying {@event_value}' } }],
    };
    const before = character([pack], [lightAll, lit, heavy], [{ id: 'v1', label: 'hp', value: 2 }]);
    expect(getEventProblems(before, normalizeEvent(heavy))).toEqual([]);
    const result = runEvents({ before, after: before, manualEventId: 'e-light' });
    const items = widgetData(result.character, 'w-pack').inventoryItems!;

    expect(items.map((item) => item.fields.map((field) => field.value))).toEqual([[true, 1], [true, 10]]);
    expect(result.firings[0].effects.map((effect) => effect.text)).toEqual([
      'Pack: Lit changed on 2 items',
      'Pack: Lantern · Weight: 2 → 10',
      'Pack: Weight: "heavy" isn\'t a number',
    ]);
    expect(result.firings.slice(1).map((firing) => firing.effects[0].text)).toEqual(['Torch Lit: 0 → 1', 'Carrying 11']);
  });

  it('watches the global weight across inventory widgets', () => {
    const bag = (id: string, weight: number, include: boolean): Widget => ({
      id,
      type: 'INVENTORY',
      x: 0,
      y: 0,
      data: {
        label: id,
        inventoryEncumbrance: { enabled: true, unit: 'lb', globalCapacity: 10, includeInGlobalLoad: include, showGlobalCounter: false },
        inventoryItems: [{ id: `${id}-i`, name: 'Rock', fields: [{ id: `${id}-w`, name: 'Weight', type: 'number', value: weight, reserved: 'weight' }] }],
      },
    });
    const drop: CharacterEvent = {
      id: 'e-drop',
      enabled: true,
      trigger: { kind: 'manual' },
      effects: [{ id: 'f1', kind: 'inventory.setField', widgetId: 'w-a', target: 'Weight', params: { name: 'Rock',       value: '9' } }],
    };
    const over: CharacterEvent = {
      id: 'e-over',
      enabled: true,
      trigger: { kind: 'value.crosses', widgetId: 'w-b', target: 'globalLoad', params: { compare: 'above', threshold: '100%' } },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: 'Global {@event_value}' } }],
    };
    const before = character([bag('w-a', 1, true), bag('w-b', 2, true), bag('w-c', 50, false)], [drop, over]);
    const result = runEvents({ before, after: before, manualEventId: 'e-drop' });
    expect(result.firings.slice(1).map((firing) => firing.effects[0].text)).toEqual(['Global 11']);
  });

  it('enters threshold track zones in the chosen direction', () => {
    const wounds: Widget = {
      id: 'w-track',
      type: 'THRESHOLD_TRACK',
      x: 0,
      y: 0,
      data: {
        label: 'Wounds',
        currentValue: 0,
        minValue: 0,
        maxValue: 10,
        trackThresholds: [{ id: 't2', name: 'Dying', value: 8, modifier: -3 }, { id: 't1', name: 'Hurt', value: 3, modifier: -1 }],
      },
    };
    const deeper: CharacterEvent = {
      id: 'e-zone',
      enabled: true,
      trigger: { kind: 'track.zone', widgetId: 'w-track', params: { way: 'deeper' } },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: '{@event_zone} {@event_modifier} #{@event_level} at {@event_value}' } }],
    };
    const dying: CharacterEvent = { ...deeper, id: 'e-dying', trigger: { kind: 'track.zone', widgetId: 'w-track', target: 't2', params: { way: 'any' } } };
    const before = character([wounds], [deeper, dying]);
    const message = (from: Character, value: number) => runEvents({ before: from, after: patchWidgetData(from, 'w-track', { currentValue: value }) })
      .firings.map((firing) => `${firing.eventId}: ${firing.effects[0].text}`);

    expect(message(before, 2)).toEqual([]);
    expect(message(before, 4)).toEqual(['e-zone: Hurt -1 #1 at 4']);
    const hurt = patchWidgetData(before, 'w-track', { currentValue: 4 });
    expect(message(hurt, 9)).toEqual(['e-zone: Dying -3 #2 at 9', 'e-dying: Dying -3 #2 at 9']);
    const down = patchWidgetData(before, 'w-track', { currentValue: 9 });
    expect(message(down, 5)).toEqual([]);
    expect(describeTrigger(before, dying.trigger)).toBe('Wounds enters "Dying"');
  });

  it('passes the name of the new level when the level changes', () => {
    const xp: Widget = {
      id: 'w-xp',
      type: 'XP_LEVEL',
      x: 0,
      y: 0,
      data: { label: 'Experience', currentValue: 0, xpLevels: [{ id: 'l1', xp: 0, name: 'Novice' }, { id: 'l2', xp: 100, name: 'Adept' }, { id: 'l3', xp: 300 }] },
    };
    const event: CharacterEvent = {
      id: 'e-level',
      enabled: true,
      trigger: { kind: 'xp.levelChanged', widgetId: 'w-xp', params: { direction: 'up' } },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: '{@event_name} {@event_before}→{@event_level} (+{@event_change})' } }],
    };
    const before = character([xp], [event]);
    const result = runEvents({ before, after: patchWidgetData(before, 'w-xp', { currentValue: 150 }) });
    expect(result.firings[0].trigger).toBe('Level 1 → 2 (Adept)');
    expect(result.firings[0].effects[0].text).toBe('Adept 1→2 (+1)');
    expect(runEvents({ before, after: patchWidgetData(before, 'w-xp', { currentValue: 50 }) }).firings).toHaveLength(0);
  });

  it('adds bonus dice to a pool and watches the pool size', () => {
    const pool: Widget = {
      id: 'w-pool',
      type: 'DICE_POOL',
      x: 0,
      y: 0,
      data: { label: 'Pool', dicePoolComponents: [{ id: 'p1', name: 'Might', dice: 3, active: true }] },
    };
    const boost: CharacterEvent = {
      id: 'e-boost',
      enabled: true,
      trigger: { kind: 'manual' },
      effects: [{ id: 'f1', kind: 'value.subtract', widgetId: 'w-pool', target: 'bonus', params: { amount: '30' } }],
    };
    const size: CharacterEvent = {
      id: 'e-size',
      enabled: true,
      trigger: { kind: 'value.changed', widgetId: 'w-pool', target: 'size' },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: '{@event_value} dice' } }],
    };
    const before = character([pool], [boost, size]);
    const result = runEvents({ before, after: before, manualEventId: 'e-boost' });
    expect(widgetData(result.character, 'w-pool').dicePoolBonus).toBe(-20);
    expect(result.firings[1].effects[0].text).toBe('0 dice');
  });

  it('rolls dice in a dice tray, which counts as the tray rolling', () => {
    const tray: Widget = { id: 'w-tray', type: 'DICE_TRAY', x: 0, y: 0, data: { label: 'Tray', modifier: 100 } };
    const roll: CharacterEvent = {
      id: 'e-roll',
      enabled: true,
      trigger: { kind: 'manual' },
      effects: [{ id: 'f1', kind: 'tray.roll', widgetId: 'w-tray', params: { dice: '2d6' } }],
    };
    const rolled: CharacterEvent = {
      id: 'e-rolled',
      enabled: true,
      trigger: { kind: 'dice.rolled', widgetId: 'w-tray' },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: '{@event_total}' } }],
    };
    const before = character([tray], [roll, rolled]);
    const result = runEvents({ before, after: before, manualEventId: 'e-roll' });
    expect(result.rolls).toHaveLength(1);
    expect(result.firings).toHaveLength(2);
    const total = Number(result.firings[1].effects[0].text);
    expect(total).toBeGreaterThanOrEqual(102);
    expect(total).toBeLessThanOrEqual(112);

    const plain = { ...before, events: [{ ...roll, effects: [{ ...roll.effects[0], params: { dice: '1d4', modifier: 'no' } }] }].map(normalizeEvent) };
    const plainTotal = runEvents({ before: plain, after: plain, manualEventId: 'e-roll' }).rolls[0].result?.total ?? 0;
    expect(plainTotal).toBeLessThanOrEqual(4);
  });

  it('notices when every switch, condition or skill is on', () => {
    const labels = getAllTriggerDefs().filter((def) => def.kind.endsWith('.all')).map((def) => def.label);
    expect(labels).toEqual(expect.arrayContaining(['Every condition is active', 'Every item is checked', 'Every switch is on', 'Every trait is in the pool', 'Every skill is unlocked']));

    const lights: Widget = {
      id: 'w-lights',
      type: 'MIXED_FIELDS',
      x: 0,
      y: 0,
      data: { label: 'Lights', mixedFields: [{ name: 'A', type: 'switch', value: true }, { name: 'B', type: 'switch', value: false }] },
    };
    const event: CharacterEvent = {
      id: 'e-all',
      enabled: true,
      trigger: { kind: 'mixedSwitch.all', widgetId: 'w-lights' },
      effects: [{ id: 'f1', kind: 'log.message', params: { message: '{@event_count} lit' } }],
    };
    const before = character([lights], [event]);
    const after = patchWidgetData(before, 'w-lights', { mixedFields: [{ name: 'A', type: 'switch', value: true }, { name: 'B', type: 'switch', value: true }] });
    const result = runEvents({ before, after });
    expect(result.firings[0].trigger).toBe('All 2 switches are on');
    expect(result.firings[0].effects[0].text).toBe('2 lit');
    expect(describeTrigger(before, event.trigger)).toBe('Every switch in Lights is on');
  });

  it('reports effects whose widget was deleted', () => {
    const before = character([health], [bloodiedEvent]);
    const result = runEvents({ before, after: patchWidgetData(before, 'w-hp', { currentValue: 2 }) });
    expect(result.firings[0].effects[0]).toMatchObject({ skipped: true });
    expect(getEventProblems(before, normalizeEvent(bloodiedEvent))).toEqual(['Effect 1: Its widget was deleted']);
  });

  it('reports trigger data the trigger does not provide', () => {
    const event: CharacterEvent = {
      id: 'e-bad',
      enabled: true,
      trigger: { kind: 'health.damaged', widgetId: 'w-hp' },
      condition: '@event_damage > @event_bonus',
      effects: [{ id: 'f1', kind: 'label.add', target: 'xp', params: { amount: '@event_total' } }],
    };
    const hero = character([health], [event], [{ id: 'v1', label: 'xp', value: 0 }]);
    expect(getEventProblems(hero, normalizeEvent(event))).toEqual(["Uses @event_bonus, @event_total, which isn't available where it's used"]);

    const withLabel = character([health], [event], [{ id: 'v1', label: 'xp', value: 0 }, { id: 'v2', label: 'event_bonus', value: 1 }]);
    expect(getEventProblems(withLabel, normalizeEvent(event))).toEqual(["Uses @event_total, which isn't available where it's used"]);

    const inTrigger: CharacterEvent = { ...bloodiedEvent, trigger: { ...bloodiedEvent.trigger, params: { compare: 'below', threshold: '@event_value' } } };
    expect(getEventProblems(character([health, bloodied], [inTrigger]), normalizeEvent(inTrigger))).toEqual(["Uses @event_value, which isn't available where it's used"]);
  });
});

describe('multi-step events', () => {
  // `1d1 + n` always totals n + 1, so the roll is predictable.
  const attackChain = (bonus: number): StepEvent => ({
    id: 'e-chain',
    enabled: true,
    trigger: { kind: 'manual' },
    steps: [
      { id: 's1', effects: [{ id: 'f1', kind: 'dice.roll', resultName: 'attack', params: { dice: `1d1 + ${bonus - 1}`, title: 'Attack' } }] },
      {
        id: 's2',
        condition: '@event_attack_total >= 12',
        effects: [{ id: 'f2', kind: 'log.message', params: { message: 'Hit with {@event_attack_total}' } }],
        otherwise: [{ id: 'f3', kind: 'log.message', params: { message: 'Miss with {@event_attack_total}' } }],
      },
    ],
  });
  const hero = (event: StepEvent) => character([health], [event], [{ id: 'v1', label: 'xp', value: 0 }]);

  it('checks a roll made earlier in the same event and runs the matching effects', () => {
    const before = hero(attackChain(15));
    const result = runEvents({ before, after: before, manualEventId: 'e-chain' });
    const [firing] = result.firings;
    expect(result.rolls).toHaveLength(1);
    expect(firing.conditionFailed).toBeUndefined();
    expect(firing.effects.map((effect) => [effect.step, effect.otherwise])).toEqual([[0, undefined], [1, undefined]]);
    expect(firing.effects[1].text).toBe('Hit with 15');
  });

  it('runs the otherwise effects when a condition is false and carries on with the next step', () => {
    const event = attackChain(5);
    event.steps.push({ id: 's3', effects: [{ id: 'f4', kind: 'log.message', params: { message: 'Done' } }] });
    const before = hero(event);
    const [firing] = runEvents({ before, after: before, manualEventId: 'e-chain' }).firings;
    expect(firing.conditionFailed).toBe(true);
    expect(firing.failedSteps).toEqual([1]);
    expect(firing.effects.map((effect) => effect.text)).toEqual([expect.stringContaining('Attack'), 'Miss with 5', 'Done']);
    expect(firing.effects[1]).toMatchObject({ step: 1, otherwise: true });
    expect(firing.effects[2]).toMatchObject({ step: 2 });
  });

  it('still checks the conditions of later steps after a false one', () => {
    const event = attackChain(5);
    event.steps.push({ id: 's3', condition: '@event_attack_total < 10', effects: [{ id: 'f4', kind: 'log.message', params: { message: 'Low roll' } }] });
    const before = hero(event);
    const [firing] = runEvents({ before, after: before, manualEventId: 'e-chain' }).firings;
    expect(firing.failedSteps).toEqual([1]);
    expect(firing.effects.map((effect) => effect.text)).toContain('Low roll');
  });

  it('ends the event at a false condition when the step says to stop', () => {
    const event = attackChain(5);
    event.steps[1].stopIfFalse = true;
    event.steps.push({ id: 's3', effects: [{ id: 'f4', kind: 'log.message', params: { message: 'Never' } }] });
    const before = hero(event);
    const [firing] = runEvents({ before, after: before, manualEventId: 'e-chain' }).firings;
    expect(firing.effects.map((effect) => effect.text)).toEqual([expect.stringContaining('Attack'), 'Miss with 5']);
  });

  it('skips a false step quietly when it has no otherwise effects', () => {
    const event = attackChain(5);
    delete event.steps[1].otherwise;
    const before = hero(event);
    const result = runEvents({ before, after: before, manualEventId: 'e-chain' });
    expect(result.firings[0].effects).toHaveLength(1);
    expect(result.firings[0].conditionFailed).toBe(true);
  });

  it('reads the result of an otherwise effect as 0 when that branch did not run', () => {
    const event = attackChain(15);
    event.steps[1].otherwise = [{ id: 'f3', kind: 'dice.roll', resultName: 'retry', params: { dice: '1d1 + 4' } }];
    event.steps.push({ id: 's3', condition: '@event_retry_total == 0', effects: [{ id: 'f4', kind: 'log.message', params: { message: 'No retry' } }] });
    const before = hero(event);
    expect(getEventProblems(before, event)).toEqual([]);
    const [firing] = runEvents({ before, after: before, manualEventId: 'e-chain' }).firings;
    expect(firing.effects.map((effect) => effect.text)).toContain('No retry');
  });

  it('lets later conditions see sheet changes made by earlier steps', () => {
    const event: StepEvent = {
      id: 'e-sheet',
      enabled: true,
      trigger: { kind: 'manual' },
      steps: [
        { id: 's1', effects: [{ id: 'f1', kind: 'label.add', target: 'xp', params: { amount: '5' } }] },
        { id: 's2', condition: '@xp >= 5', effects: [{ id: 'f2', kind: 'label.add', target: 'xp', params: { amount: '10' } }] },
      ],
    };
    const before = hero(event);
    const result = runEvents({ before, after: before, manualEventId: 'e-sheet' });
    expect(result.character.variables?.find((variable) => variable.label === 'xp')?.value).toBe(15);
  });

  it('passes the other roll kinds along under the result name', () => {
    const event: StepEvent = {
      id: 'e-roller',
      enabled: true,
      trigger: { kind: 'manual' },
      steps: [
        { id: 's1', effects: [{ id: 'f1', kind: 'roller.roll', widgetId: 'w-roller', resultName: 'swing' }] },
        { id: 's2', condition: '@event_swing_highest >= 1', effects: [{ id: 'f2', kind: 'log.message', params: { message: 'Rolled {@event_swing_total}' } }] },
      ],
    };
    const before = character([roller], [event]);
    const [firing] = runEvents({ before, after: before, manualEventId: 'e-roller' }).firings;
    expect(firing.conditionFailed).toBeUndefined();
    expect(firing.effects[1].text).toMatch(/^Rolled \d+$/);
  });

  it('only offers a result to what runs after it', () => {
    const event = attackChain(15);
    expect(getEventProblems(hero(event), event)).toEqual([]);
    const labelsAt = (id: string) => getEventLabelsAt(event, getEventParts(event).find((part) => (part.effect?.id ?? part.step.id) === id)!);
    expect(labelsAt('f1')).toEqual({});
    expect(Object.keys(labelsAt('s2'))).toEqual(['event_attack_total', 'event_attack_highest', 'event_attack_lowest']);
    expect(labelsAt('f3')).toHaveProperty('event_attack_total');

    const early: StepEvent = { ...event, steps: [{ ...event.steps[1], id: 's0' }, event.steps[0]] };
    expect(getEventProblems(hero(early), early)).toEqual(['Uses @event_attack_total, which isn\'t available where it\'s used']);

    const sameStep: StepEvent = {
      ...event,
      steps: [{ id: 's1', effects: [event.steps[0].effects[0], { id: 'f9', kind: 'log.message', params: { message: '{@event_attack_total}' } }] }],
    };
    expect(getEventProblems(hero(sameStep), sameStep)).toEqual([]);
    const before: StepEvent = { ...sameStep, steps: [{ id: 's1', effects: [sameStep.steps[0].effects[1], sameStep.steps[0].effects[0]] }] };
    expect(getEventProblems(hero(before), before)).toHaveLength(1);
  });

  it('flags result names that are reused or cannot be read', () => {
    const event = attackChain(15);
    const second = { ...event.steps[0].effects[0], id: 'f5' };
    const twice: StepEvent = { ...event, steps: [{ id: 's1', effects: [event.steps[0].effects[0], second] }] };
    expect(getEventProblems(hero(twice), twice)).toEqual([
      'Effect 1: Another effect already uses the result name "attack"',
      'Effect 2: Another effect already uses the result name "attack"',
    ]);
  });

  it('flags otherwise effects that have no condition', () => {
    const event = attackChain(15);
    delete event.steps[1].condition;
    expect(getEventProblems(hero(event), event)).toEqual(['Step 2, otherwise effects never run without a condition']);
  });

  it('reads events saved with a single condition and effect list', () => {
    const legacy = { id: 'e-old', enabled: true, trigger: { kind: 'manual' }, condition: '@xp == 0', effects: [{ id: 'f1', kind: 'label.add', target: 'xp', params: { amount: '3' } }] };
    const before = { ...hero(attackChain(5)), events: [legacy as unknown as StepEvent] };
    const result = runEvents({ before, after: before, manualEventId: 'e-old' });
    expect(result.character.variables?.find((variable) => variable.label === 'xp')?.value).toBe(3);
  });
});

describe('steps nested in the sides of a condition', () => {
  const log = (id: string, message: string): CharacterEventEffect => ({ id, kind: 'log.message', params: { message } });
  // `1d1 + n` always totals n + 1, so the roll is predictable.
  const attack = (total: number): StepEvent => ({
    id: 'e-nested',
    enabled: true,
    trigger: { kind: 'manual' },
    steps: [
      { id: 's1', effects: [{ id: 'f1', kind: 'dice.roll', resultName: 'attack', params: { dice: `1d1 + ${total - 1}`, title: 'Attack' } }] },
      {
        id: 's2',
        condition: '@event_attack_total >= 12',
        effects: [log('f2', 'Hit')],
        steps: [
          {
            id: 's3',
            condition: '@event_attack_total >= 20',
            effects: [{ id: 'f3', kind: 'dice.roll', resultName: 'bonus', params: { dice: '1d1 + 5', title: 'Critical' } }],
            otherwise: [log('f4', 'Normal')],
          },
          { id: 's4', effects: [log('f5', 'Damage {@event_bonus_total}')] },
        ],
        otherwise: [log('f6', 'Miss')],
        otherwiseSteps: [
          { id: 's5', condition: '@event_attack_total <= 1', effects: [log('f7', 'Fumble')], stopIfFalse: true },
          { id: 's6', effects: [log('f8', 'Drop')] },
        ],
      },
      { id: 's7', effects: [log('f9', 'Done')] },
    ],
  });
  const run = (event: StepEvent) => {
    const before = character([health], [event]);
    return runEvents({ before, after: before, manualEventId: event.id }).firings[0];
  };
  const texts = (event: StepEvent) => run(event).effects.slice(1).map((effect) => effect.text);

  it('follows the conditions down each side and meets again after them', () => {
    expect(texts(attack(20))).toEqual(['Hit', expect.stringContaining('Critical'), 'Damage 6', 'Done']);
    expect(texts(attack(15))).toEqual(['Hit', 'Normal', 'Damage 0', 'Done']);
    expect(texts(attack(1))).toEqual(['Miss', 'Fumble', 'Drop', 'Done']);
  });

  it('ends the whole event when a nested condition says to stop', () => {
    expect(texts(attack(5))).toEqual(['Miss']);
  });

  it('reports nested effects under their first-level step', () => {
    const firing = run(attack(15));
    expect(firing.conditionFailed).toBe(true);
    // Only a first-level condition that is false is listed.
    expect(firing.failedSteps).toBeUndefined();
    expect(firing.effects.map((effect) => [effect.step, effect.otherwise])).toEqual([[0, undefined], [1, undefined], [1, true], [1, undefined], [2, undefined]]);
    expect(run(attack(5)).failedSteps).toEqual([1]);
  });

  it('offers a nested result to what follows it, but not to the other side of its condition', () => {
    const event = attack(15);
    const hero = character([health], [event]);
    expect(getEventProblems(hero, event)).toEqual([]);

    const sideways: StepEvent = { ...event, steps: [event.steps[0], { ...event.steps[1], steps: [{ ...event.steps[1].steps![0], otherwise: [log('f4', 'Normal {@event_bonus_total}')] }] }] };
    expect(getEventProblems(character([health], [sideways]), sideways)).toEqual(['Uses @event_bonus_total, which isn\'t available where it\'s used']);
  });

  it('gives ids to nested steps and effects that have none', () => {
    const stored = { id: 'e', enabled: true, trigger: { kind: 'manual' }, steps: [{ id: 's1', condition: '1', effects: [], steps: [{ id: '', effects: [{ kind: 'log.message' }] }] }] };
    const [step] = normalizeEvent(stored as unknown as StepEvent).steps;
    expect(step.steps![0].id).toBeTruthy();
    expect(step.steps![0].effects[0].id).toBeTruthy();
  });
});

describe('jumps from a side of a condition', () => {
  const log = (id: string, message: string): CharacterEventEffect => ({ id, kind: 'log.message', params: { message } });
  const event = (): StepEvent => ({
    id: 'e-jump',
    enabled: true,
    trigger: { kind: 'manual' },
    steps: [
      { id: 's1', condition: '1', effects: [log('f1', 'Yes')], otherwise: [log('f2', 'No')], steps: [{ id: 's1a', condition: '1', effects: [log('f3', 'Inner')] }] },
      { id: 's2', effects: [log('f4', 'Middle')] },
      { id: 's3', effects: [log('f5', 'Last')] },
    ],
  });
  const texts = (item: StepEvent) => {
    const before = character([health], [item]);
    return runEvents({ before, after: before, manualEventId: item.id }).firings[0].effects.map((effect) => effect.text);
  };

  it('carries on at the step a side jumps to, skipping the ones between', () => {
    const jumping = event();
    jumping.steps[0].jump = 's3';
    expect(texts(jumping)).toEqual(['Yes', 'Inner', 'Last']);
  });

  it('ends the event when a side jumps to the end, and only that side', () => {
    const jumping = event();
    jumping.steps[0].condition = '0';
    jumping.steps[0].otherwiseJump = 'end';
    expect(texts(jumping)).toEqual(['No']);
    jumping.steps[0].condition = '1';
    expect(texts(jumping)).toEqual(['Yes', 'Inner', 'Middle', 'Last']);
  });

  it('jumps out of a step nested in a side', () => {
    const jumping = event();
    jumping.steps[0].steps![0].jump = 's3';
    expect(texts(jumping)).toEqual(['Yes', 'Inner', 'Last']);
  });

  it('jumps into a step of another branch, then carries on after the branch it is in', () => {
    const jumping = event();
    jumping.steps.unshift({ id: 's0', condition: '1', effects: [log('f0', 'Start')], jump: 's1a' });
    jumping.steps[1].condition = '0';
    jumping.steps[1].steps!.push({ id: 's1b', effects: [log('f6', 'After inner')] });
    expect(texts(jumping)).toEqual(['Start', 'Inner', 'After inner', 'Middle', 'Last']);
  });

  it('jumps into the middle of a list of effects, and carries on from there', () => {
    const jumping = event();
    jumping.steps[0].otherwise = [log('f2', 'No'), log('f2b', 'No again'), log('f2c', 'No last')];
    jumping.steps.unshift({ id: 's0', condition: '1', effects: [log('f0', 'Start')], jump: 'f2b' });
    jumping.steps[1].condition = '0';
    expect(texts(jumping)).toEqual(['Start', 'No again', 'No last', 'Middle', 'Last']);
  });

  it('jumps back to an earlier step, and stops a loop that never ends', () => {
    const jumping = event();
    jumping.steps[2].condition = '1';
    jumping.steps[2].jump = 's2';
    const result = texts(jumping);
    expect(result.slice(0, 3)).toEqual(['Yes', 'Inner', 'Middle']);
    expect(result.filter((text) => text === 'Last')).toHaveLength(MAX_JUMPS + 1);
  });
});

describe('asking the player', () => {
  const log = (id: string, message: string): CharacterEventEffect => ({ id, kind: 'log.message', params: { message } });
  const ask = (id: string, params: Record<string, string>, resultName = 'pick'): CharacterEventEffect => ({ id, kind: 'dialog.show', resultName, params });
  const event = (effects: CharacterEventEffect[], extra: Partial<StepEvent['steps'][number]> = {}): StepEvent => ({
    id: 'e-ask',
    name: 'Rest',
    enabled: true,
    trigger: { kind: 'manual' },
    steps: [{ id: 's1', effects, ...extra }],
  });
  const run = (item: StepEvent, answers?: Parameters<typeof runEvents>[0]['answers']) => {
    const before = character([health], [item]);
    return runEvents({ before, after: before, manualEventId: item.id, answers });
  };
  const yesNo = ask('a1', { type: 'yesno', title: 'Sleep outside?' });

  it('stops with the question until it has an answer, then reads the answer in what follows', () => {
    const item = event([yesNo, log('f1', '{@event_pick_text} = {@event_pick_value}')]);
    try {
      run(item);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(PromptNeeded);
      expect((error as PromptNeeded).prompt).toMatchObject({ kind: 'yesno', title: 'Sleep outside?', icon: '', description: '', eventTitle: expect.any(String), cancellable: true });
    }
    const firing = run(item, [{ cancelled: false, value: 0, text: 'No' }]).firings[0];
    expect(firing.effects.map((effect) => effect.text)).toEqual(['Sleep outside? → No', 'No = 0']);
    expect(firing.effects[0].skipped).toBe(false);
  });

  it('asks several questions in order and lets a condition use the answer', () => {
    const item = event([ask('a1',     { type: 'slider', title: 'How many?', min: '0', max: '5' }, 'count')], {
          steps: [{ id: 's2', condition: '@event_count_value >= 3', effects: [ask('a2', { type: 'text', title: 'Name?' }, 'name')], otherwise: [log('f2', 'Few')] }],
    });
    let thrown: unknown;
    try {
      run(item, [{ cancelled: false, value: 4, text: '4' }]);
    } catch (error) {
      thrown = error;
    }
    expect((thrown as PromptNeeded).prompt.title).toBe('Name?');
    const texts = run(item, [{ cancelled: false, value: 4, text: '4' }, { cancelled: false, value: 0, text: 'Bob' }]).firings[0].effects.map((effect) => effect.text);
    expect(texts).toEqual(['How many? → 4', 'Name? → Bob']);
    expect(run(item, [{ cancelled: false, value: 1, text: '1' }]).firings[0].effects.map((effect) => effect.text)).toEqual(['How many? → 1', 'Few']);
  });

  it('ends the event, nested steps included, when the player cancels', () => {
    const item = event([yesNo, log('f1', 'After')], { steps: [{ id: 's2', effects: [log('f2', 'Nested')] }] });
    item.steps.push({ id: 's3', effects: [log('f3', 'Later')] });
    const firing = run(item, [{ cancelled: true, value: 0, text: '' }]).firings[0];
    expect(firing.effects.map((effect) => effect.text)).toEqual(['Sleep outside?: cancelled']);
  });

  it('ends the event, nested steps included, at an End effect', () => {
    const item = event([log('f1', 'Before'), { id: 'e1', kind: 'event.end' }, log('f2', 'After')], { steps: [{ id: 's2', effects: [log('f3', 'Nested')] }] });
    item.steps.push({ id: 's3', effects: [log('f4', 'Later')] });
    const firing = run(item).firings[0];
    expect(firing.effects.map((effect) => effect.text)).toEqual(['Before', 'The event ends here']);
    expect(firing.effects[1].skipped).toBe(false);
  });

  it('reports a question that has nothing to choose from', () => {
    const item = event([ask('a1', { type: 'radio', title: 'Pick' })]);
    expect(getEventProblems(character([health], [item]), item)).toEqual(['Effect 1: Add at least one option, separated by commas']);
  });

  it('shows a plain message with an icon and description, and can not be cancelled', () => {
    const item = event([ask('a1', { title: 'Watch out', icon: '⚠️', description: 'Line one\nLine two' }), log('f1', 'After')]);
    try {
      run(item);
      expect.unreachable();
    } catch (error) {
      expect((error as PromptNeeded).prompt).toMatchObject({ kind: 'none', title: 'Watch out', icon: '⚠️', description: 'Line one\nLine two', cancellable: false });
    }
    const firing = run(item, [{ cancelled: false, value: 0, text: '' }]).firings[0];
    expect(firing.effects.map((effect) => effect.text)).toEqual(['Showed "Watch out"', 'After']);
    const empty = event([ask('a2', {})]);
    expect(getEventProblems(character([health], [empty]), empty)).toEqual(['Effect 1: Add a title or a description']);
  });
});

describe('parseOptions', () => {
  it('splits on commas and numbers the options unless they give a value', () => {
    expect(parseOptions('Easy, Normal = 5 , Hard,, ')).toEqual([
      { label: 'Easy', value: 1 },
      { label: 'Normal', value: 5 },
      { label: 'Hard', value: 3 },
    ]);
    expect(parseOptions('a = b')).toEqual([{ label: 'a = b', value: 1 }]);
  });
});

describe('event registry', () => {
  it('declares effect data with unique keys that work as labels', () => {
    for (const def of getAllEffectDefs()) {
      const keys = (def.outputs ?? []).map((output) => output.key);
      expect(new Set(keys).size, def.kind).toBe(keys.length);
      for (const key of keys) expect(key, def.kind).toMatch(/^[a-z][a-z0-9]*$/);
    }
  });
  it('declares trigger data with unique keys that work as labels', () => {
    for (const def of getAllTriggerDefs()) {
      const keys = (def.outputs ?? []).map((output) => output.key);
      expect(new Set(keys).size, def.kind).toBe(keys.length);
      for (const key of keys) expect(key, def.kind).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });
  it('has unique kinds for triggers and effects', () => {
    const triggerKinds = getAllTriggerDefs().map((def) => def.kind);
    const effectKinds = getAllEffectDefs().map((def) => def.kind);
    expect(new Set(triggerKinds).size).toBe(triggerKinds.length);
    expect(new Set(effectKinds).size).toBe(effectKinds.length);
    const widgetTriggers = (['HEALTH_BAR', 'DICE_ROLLER', 'DICE_TRAY', 'STEP_DICE', 'WALLET'] as const)
      .flatMap((type) => getWidgetEventDefs(type).triggers);
    for (const def of widgetTriggers) expect(getAllTriggerDefs()).toContain(def);
  });

  it('describes triggers and effects as sentences', () => {
    const hero = character([health, bloodied], [bloodiedEvent], [{ id: 'v1', label: 'xp', value: 0 }]);
    expect(describeTrigger(hero, bloodiedEvent.trigger)).toBe('Health · Current HP drops below 50%');
    expect(describeEffect(hero, bloodiedEvent.effects[0])).toBe('Turn on Bloodied');
    expect(describeEffect(hero, { id: 'x', kind: 'label.add', target: 'xp', params: { amount: '-2' } })).toBe('Subtract 2 from @xp');
    expect(describeEffect(hero, { id: 'y', kind: 'label.set', target: 'gone' })).toBe('Set @gone (missing) to 0');
  });
});

describe('interpolateText', () => {
  it('replaces formulas in braces and leaves text that is not a formula', () => {
    expect(interpolateText('HP {@hp * 2}, {not a formula!}', { hp: 4 })).toBe('HP 8, {not a formula!}');
  });
});
