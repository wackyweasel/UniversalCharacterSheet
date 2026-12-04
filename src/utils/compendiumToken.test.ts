import { describe, expect, it } from 'vitest';
import type { GridMapToken, InventoryItem } from '../types';
import {
  COMPENDIUM_TEMPLATE_PRESETS,
  createGridMapTokenFromCompendiumItem,
  getNextNumberedTokenName,
  resolveCompendiumTokenConfig,
} from './compendiumToken';

describe('compendiumToken', () => {
  it('uses the entry image for the token unless the token has its own image', () => {
    const image = 'data:image/png;base64,AAAA';
    const custom = 'data:image/png;base64,BBBB';
    expect(resolveCompendiumTokenConfig(undefined, undefined, '#dc2626', { image }).image).toBe(image);
    expect(resolveCompendiumTokenConfig({ image: custom }, undefined, '#dc2626', { image }).image).toBe(custom);
  });

  const goblin: InventoryItem = {
    id: 'goblin-1',
    name: 'Goblin',
    description: '<p>Scimitar: 1d20+4 to hit, 1d6+2 slashing.</p>',
    fields: [
      { id: 'f1', name: 'HP', type: 'number', value: 7 },
      { id: 'f2', name: 'AC', type: 'number', value: 15 },
      { id: 'f3', name: 'Init', type: 'number', value: 2 },
      { id: 'f4', name: 'Speed', type: 'text', value: '30 ft' },
      { id: 'f5', name: 'Nimble', type: 'checkbox', value: true },
    ],
    token: {
      color: '#16a34a',
      size: 'medium',
      hpGmOnly: true,
    },
  };

  it('auto-numbers duplicate enemy tokens spawned on the map', () => {
    expect(getNextNumberedTokenName('Goblin', [])).toBe('Goblin');
    const existing: Pick<GridMapToken, 'name'>[] = [{ name: 'Goblin' }, { name: 'Goblin 2' }];
    expect(getNextNumberedTokenName('Goblin', existing)).toBe('Goblin 3');
  });

  it('converts a Compendium stat block into a Grid Map token with HP bar, AC, Init, and source link', () => {
    const token = createGridMapTokenFromCompendiumItem(goblin, {
      column: 4,
      row: 6,
      existingTokens: [{ id: 't0', name: 'Goblin', color: '#16a34a', column: 1, row: 1 }],
    });

    expect(token.name).toBe('Goblin 2');
    expect(token.color).toBe('#16a34a');
    expect(token.column).toBe(4);
    expect(token.row).toBe(6);
    expect(token.sourceCompendiumItemId).toBe('goblin-1');
    expect(token.linkedInitiativeName).toBe('Goblin 2');

    const hp = token.attributes?.find((a) => a.name === 'HP');
    expect(hp).toMatchObject({ kind: 'bar', value: 7, max: 7, showOnToken: true, visibleToPlayers: false });

    const ac = token.attributes?.find((a) => a.name === 'AC');
    expect(ac).toMatchObject({ kind: 'number', value: 15, showOnToken: true });

    const init = token.attributes?.find((a) => a.name === 'Init');
    expect(init).toMatchObject({ kind: 'number', value: 2, showOnToken: false, visibleToPlayers: false });

    const speed = token.attributes?.find((a) => a.name === 'Speed');
    expect(speed).toMatchObject({ kind: 'text', value: '30 ft', showOnToken: false });

    const cond = token.attributes?.find((a) => a.name === 'Nimble');
    expect(cond).toMatchObject({ kind: 'condition', showOnToken: true });
  });

  it('inherits section defaultToken settings when the entry has no explicit token config', () => {
    const bareOrc: InventoryItem = {
      id: 'orc-1',
      name: 'Orc',
      fields: [{ id: 'f1', name: 'Health', type: 'text', value: '15/15' }],
    };
    const token = createGridMapTokenFromCompendiumItem(bareOrc, {
      column: 2,
      row: 3,
      sectionDefaultToken: { color: '#991b1b', size: 'large', hidden: true, hpGmOnly: false },
    });

    expect(token.color).toBe('#991b1b');
    expect(token.size).toBe('large');
    expect(token.hidden).toBe(true);
    expect(token.attributes?.[0]).toMatchObject({ kind: 'bar', name: 'HP', value: 15, max: 15, visibleToPlayers: true });
  });

  it('provides ready-to-use stat block presets with default fields and token config', () => {
    expect(COMPENDIUM_TEMPLATE_PRESETS.length).toBeGreaterThanOrEqual(3);
    const fantasy = COMPENDIUM_TEMPLATE_PRESETS[0];
    expect(fantasy.fields().map((f) => f.name)).toContain('HP');
    expect(fantasy.fields().map((f) => f.name)).toContain('AC');
    expect(fantasy.fields().map((f) => f.name)).toContain('Init');
  });
});
