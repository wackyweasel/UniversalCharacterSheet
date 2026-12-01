import { describe, expect, it } from 'vitest';
import type { Character, GridMapToken } from '../types';
import {
  DEFAULT_PARTY_STAT_SLOTS,
  autoMapPartyStats,
  extractInitiativeBonus,
  extractPartyMemberSnapshot,
  getSemanticStatColor,
  listCharacterStatSources,
  parseStatSource,
  resolveLiveGridMapToken,
  serializeStatSource,
  type PartyStatSlot,
} from './partyStats';

function makeCharacter(): Character {
  return {
    id: 'c1',
    name: 'Lyra',
    activeSheetId: 's1',
    sheets: [{
      id: 's1',
      name: 'Main',
      widgets: [
        {
          id: 'w-hp',
          type: 'HEALTH_BAR',
          x: 0,
          y: 0,
          data: { label: 'Hit Points', currentValue: 22, maxValue: 30, fillColor: '#dc2626', enableTemporaryHp: true, temporaryValue: 5 },
        },
        {
          id: 'w-stats',
          type: 'NUMBER_DISPLAY',
          x: 0,
          y: 0,
          data: {
            label: 'Combat',
            displayNumbers: [
              { id: 'ac-1', label: 'Armor Class', value: 17, valueLabel: 'ac' },
              { id: 'init-1', label: 'Initiative', value: 3, valueLabel: 'init' },
            ],
          },
        },
        {
          id: 'w-stress',
          type: 'THRESHOLD_TRACK',
          x: 0,
          y: 0,
          data: { label: 'Stress', currentValue: 4, maxValue: 10, fillColor: '#7c3aed' },
        },
        {
          id: 'w-cond',
          type: 'TOGGLE_GROUP',
          x: 0,
          y: 0,
          data: {
            label: 'Conditions',
            toggleItems: [
              { id: 'c-1', name: 'Poisoned', active: true },
              { id: 'c-2', name: 'Prone', active: false },
            ],
          },
        },
        {
          id: 'w-img',
          type: 'IMAGE',
          x: 0,
          y: 0,
          data: { imageUrl: 'data:image/png;base64,iVBORw0KGgo=' },
        },
      ],
    }],
  };
}

describe('partyStats', () => {
  it('auto-maps HP, AC, and custom system stats across varied widgets and labels', () => {
    const character = makeCharacter();
    const slots: PartyStatSlot[] = [
      ...DEFAULT_PARTY_STAT_SLOTS,
      { id: 'stress', name: 'Stress', kind: 'bar', hint: 'stress' },
    ];

    const mapping = autoMapPartyStats(character, slots);
    expect(mapping.hp).toEqual({ kind: 'healthBar', widgetId: 'w-hp' });
    expect(mapping.ac).toEqual({ kind: 'label', label: 'ac' });
    expect(mapping.stress).toEqual({ kind: 'thresholdTrack', widgetId: 'w-stress' });
  });

  it('extracts a compact snapshot with bars, values, portrait, and active conditions', () => {
    const character = makeCharacter();
    const mapping = autoMapPartyStats(character, DEFAULT_PARTY_STAT_SLOTS);
    const snapshot = extractPartyMemberSnapshot('guest-1', character, DEFAULT_PARTY_STAT_SLOTS, mapping, true);

    expect(snapshot.characterName).toBe('Lyra');
    expect(snapshot.portrait).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(snapshot.stats).toEqual([
      { slotId: 'hp', name: 'HP', kind: 'bar', color: '#ef4444', value: 22, max: 30, temp: 5 },
      { slotId: 'init', name: 'Init', kind: 'value', color: '#f59e0b', value: 3 },
      { slotId: 'ac', name: 'AC', kind: 'value', color: '#0ea5e9', value: 17 },
    ]);
    expect(snapshot.conditions).toEqual([{ name: 'Poisoned', color: '#f97316' }]);
    expect(snapshot.initiativeBonus).toBe(3);
  });

  it('auto-detects initiative bonus from widgets, labels, signed form fields, or mapped slots without confusing Speed', () => {
    const dndChar: Character = {
      id: 'c2',
      name: 'Aria',
      activeSheetId: 's1',
      sheets: [{
        id: 's1',
        name: 'Main',
        widgets: [{
          id: 'w-combat',
          type: 'NUMBER',
          x: 0,
          y: 0,
          data: {
            label: 'Combat Stats',
            numberItems: [
              { name: 'Level', value: 1 },
              { name: 'AC', value: 14 },
              { name: 'Init', value: 4 },
              { name: 'Speed', value: 30 },
            ],
          },
        }],
      }],
    };
    expect(extractInitiativeBonus(dndChar)).toBe(4);

    // Character with Speed but no Initiative must NOT report Speed as initiative.
    const speedOnlyChar: Character = {
      id: 'c3',
      name: 'Runner',
      activeSheetId: 's1',
      sheets: [{
        id: 's1',
        name: 'Main',
        widgets: [{
          id: 'w-speed',
          type: 'NUMBER',
          x: 0,
          y: 0,
          data: { numberItems: [{ name: 'Speed', value: 35 }] },
        }],
      }],
    };
    expect(extractInitiativeBonus(speedOnlyChar)).toBeUndefined();

    // Form field with signed "+2" string works too, and mapped GM stat overrides auto-detection.
    const formChar: Character = {
      id: 'c4',
      name: 'Rogue',
      activeSheetId: 's1',
      sheets: [{
        id: 's1',
        name: 'Main',
        widgets: [{
          id: 'w-form',
          type: 'FORM',
          x: 0,
          y: 0,
          data: { formItems: [{ name: 'Initiative Bonus', value: '+2' }] },
        }],
      }],
    };
    expect(extractInitiativeBonus(formChar)).toBe(2);
    expect(extractInitiativeBonus(formChar, [{ slotId: 'ini', name: 'Ini', kind: 'value', value: 5 }])).toBe(5);

    // Explicit overrides work for Portrait, Conditions, and Initiative (including 'none' to hide).
    const fullChar = makeCharacter();
    const hiddenAll = extractPartyMemberSnapshot(
      'guest-1',
      fullChar,
      DEFAULT_PARTY_STAT_SLOTS,
      autoMapPartyStats(fullChar, DEFAULT_PARTY_STAT_SLOTS),
      true,
      {
        portrait: { kind: 'none' },
        conditions: { kind: 'none' },
        initiative: { kind: 'none' },
      },
    );
    expect(hiddenAll.portrait).toBeUndefined();
    expect(hiddenAll.conditions).toEqual([]);
    expect(hiddenAll.initiativeBonus).toBeUndefined();

    // Custom initiative source override (e.g. using AC field as initiative in a homebrew system).
    const customInit = extractInitiativeBonus(fullChar, [], { kind: 'label', label: 'ac' });
    expect(customInit).toBe(17);
  });

  it('round-trips serialized stat sources cleanly', () => {
    const character = makeCharacter();
    const options = listCharacterStatSources(character);
    expect(options.length).toBeGreaterThan(4);
    for (const option of options) {
      expect(parseStatSource(serializeStatSource(option.source))).toEqual(option.source);
    }
  });

  it('merges live party member stats and local health bar links onto grid map tokens', () => {
    const character = makeCharacter();
    const mapping = autoMapPartyStats(character, DEFAULT_PARTY_STAT_SLOTS);
    const snapshot = extractPartyMemberSnapshot('guest-1', character, DEFAULT_PARTY_STAT_SLOTS, mapping, true);

    const partyToken: GridMapToken = {
      id: 't1',
      name: 'Lyra',
      color: '#2563eb',
      column: 2,
      row: 3,
      linkedParticipantId: 'guest-1',
    };
    const resolvedParty = resolveLiveGridMapToken(partyToken, [snapshot], []);
    expect(resolvedParty.image).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(resolvedParty.attributes?.some((a) => a.kind === 'bar' && a.value === 22 && a.max === 30)).toBe(true);
    expect(resolvedParty.attributes?.some((a) => a.kind === 'condition' && a.name === 'Poisoned')).toBe(true);

    const localToken: GridMapToken = {
      id: 't2',
      name: 'Lyra Local',
      color: '#2563eb',
      column: 0,
      row: 0,
      linkedHealthWidgetId: 'w-hp',
    };
    const resolvedLocal = resolveLiveGridMapToken(localToken, [], character.sheets[0].widgets);
    expect(resolvedLocal.attributes?.[0]).toMatchObject({ kind: 'bar', value: 22, max: 30 });
  });

  it('does not false-match short abbreviations or boolean conditions across systems', () => {
    const crossSystemChar: Character = {
      id: 'c-cross',
      name: 'Sable',
      activeSheetId: 's1',
      sheets: [{
        id: 's1',
        name: 'Main',
        widgets: [
          {
            id: 'w-hp',
            type: 'HEALTH_BAR',
            x: 0,
            y: 0,
            data: { label: 'Health', currentValue: 10, maxValue: 12 },
          },
          {
            id: 'w-skills',
            type: 'NUMBER',
            x: 0,
            y: 0,
            data: {
              label: 'Skills',
              numberItems: [
                { id: 'n-acad', name: 'Academics', value: 2 },
                { id: 'n-athl', name: 'Athletics', value: 3 },
              ],
            },
          },
          {
            id: 'w-cond',
            type: 'TOGGLE_GROUP',
            x: 0,
            y: 0,
            data: {
              label: 'Conditions',
              toggleItems: [
                { id: 'c-rest', name: 'Restrained', active: false },
              ],
            },
          },
        ],
      }],
    };
    const slots: PartyStatSlot[] = [
      { id: 'hp', name: 'HP', kind: 'bar', hint: 'hp' },
      { id: 'ac', name: 'AC', kind: 'value', hint: 'ac' },
      { id: 'stress', name: 'Stress', kind: 'bar', hint: 'stress' },
    ];
    const mapping = autoMapPartyStats(crossSystemChar, slots);
    expect(mapping.hp).toEqual({ kind: 'healthBar', widgetId: 'w-hp' });
    expect(mapping.ac).toEqual({ kind: 'none' });
    expect(mapping.stress).toEqual({ kind: 'none' });
  });

  it('assigns distinct semantic default colors for common stat bars', () => {
    const hpColor = getSemanticStatColor('HP', 'bar');
    const stressColor = getSemanticStatColor('Stress', 'bar');
    const manaColor = getSemanticStatColor('Mana', 'bar');
    const acColor = getSemanticStatColor('AC', 'value');
    expect(new Set([hpColor, stressColor, manaColor, acColor]).size).toBe(4);
  });
});
