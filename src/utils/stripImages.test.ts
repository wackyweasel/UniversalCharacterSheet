import { describe, expect, it } from 'vitest';
import type { Character, Widget } from '../types';
import { stripImages } from './stripImages';

function characterWith(widget: Widget): Character {
  return { id: 'c', name: 'Test', activeSheetId: 's', sheets: [{ id: 's', name: 'Sheet', widgets: [widget] }] } as unknown as Character;
}

describe('stripImages', () => {
  it('removes grid map background and token images but keeps the rest', () => {
    const widget = {
      id: 'w',
      type: 'GRID_MAP',
      data: {
        gridMapBackgroundImage: 'data:image/webp;base64,AAAA',
        gridMapBackgroundColor: '#112233',
        gridMapTokens: [{ id: 't', name: 'Hero', color: '#fff', column: 1, row: 2, image: 'data:image/webp;base64,BBBB' }],
      },
    } as unknown as Widget;

    const data = stripImages(characterWith(widget)).sheets[0].widgets[0].data;

    expect(data.gridMapBackgroundImage).toBeUndefined();
    expect(data.gridMapBackgroundColor).toBe('#112233');
    expect(data.gridMapTokens).toEqual([expect.objectContaining({ id: 't', name: 'Hero', column: 1, row: 2 })]);
    expect(data.gridMapTokens?.[0].image).toBeUndefined();
  });

  it('removes image widget urls', () => {
    const widget = { id: 'w', type: 'IMAGE', data: { imageUrl: 'data:image/png;base64,AAAA' } } as unknown as Widget;
    expect(stripImages(characterWith(widget)).sheets[0].widgets[0].data.imageUrl).toBeUndefined();
  });

  it('removes uploaded skill images but keeps skill icons and colors', () => {
    const widget = { id: 'w', type: 'SKILL_TREE', data: { skillNodes: [
      { id: 'a', name: 'Cleave', cost: 1, requires: [], unlocked: false, image: 'data:image/png;base64,AAAA' },
      { id: 'b', name: 'Dodge', cost: 1, requires: [], unlocked: false, icon: 'sword', iconColor: '#ff0000' },
    ] } } as unknown as Widget;
    const [cleave, dodge] = stripImages(characterWith(widget)).sheets[0].widgets[0].data.skillNodes!;
    expect('image' in cleave).toBe(false);
    expect(cleave.name).toBe('Cleave');
    expect(dodge).toMatchObject({ icon: 'sword', iconColor: '#ff0000' });
  });

  it('removes uploaded item images from every widget that holds items, but keeps icons, colors and shapes', () => {
    const item = (id: string) => ({
      id, name: id, fields: [], image: 'data:image/webp;base64,IMG', icon: 'sword', iconColor: '#ff0000', shape: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
    });
    const widgets = (['INVENTORY', 'INVENTORY_SLOTS', 'INVENTORY_GRID', 'COMPENDIUM'] as const).map((type) => (
      { id: type, type, x: 0, y: 0, data: { inventoryItems: [item(type)] } } as unknown as Widget
    ));
    const stripped = stripImages({ id: 'c', name: 'C', activeSheetId: 's', sheets: [{ id: 's', name: 'Main', widgets }] });
    stripped.sheets[0].widgets.forEach((widget) => {
      const [entry] = widget.data.inventoryItems!;
      expect(entry.image, widget.type).toBeUndefined();
      expect(entry, widget.type).toMatchObject({ icon: 'sword', iconColor: '#ff0000', shape: [{ x: 0, y: 0 }, { x: 1, y: 0 }] });
    });
  });

  it('removes images from compendium entries, section default tokens, and inventory/codex widget items', () => {
    const character: Character = {
      id: 'c',
      name: 'GM Table',
      activeSheetId: 's',
      compendium: [{
        id: 'sec-1',
        name: 'Enemies',
        defaultToken: { color: '#dc2626', image: 'data:image/webp;base64,SEC' },
        items: [{
          id: 'item-1',
          name: 'Goblin',
          image: 'data:image/webp;base64,ITEM',
          fields: [{ id: 'f1', name: 'HP', type: 'number', value: 7 }],
          token: { color: '#16a34a', size: 'medium', image: 'data:image/webp;base64,TOK', hpGmOnly: true },
        }],
      }],
      sheets: [{
        id: 's',
        name: 'Main',
        widgets: [{
          id: 'w-inv',
          type: 'INVENTORY',
          x: 0,
          y: 0,
          data: {
            inventoryItems: [{
              id: 'inv-1',
              name: 'Magic Sword',
              image: 'data:image/webp;base64,SWORD',
              fields: [],
              token: { color: '#3b82f6', image: 'data:image/webp;base64,SWORDTOK' },
            }],
          },
        }],
      }],
    };

    const stripped = stripImages(character);
    const sec = stripped.compendium?.[0];
    expect(sec?.defaultToken).toEqual({ color: '#dc2626' });
    expect(sec?.items[0].image).toBeUndefined();
    expect(sec?.items[0].token).toEqual({ color: '#16a34a', size: 'medium', hpGmOnly: true });
    expect(sec?.items[0].fields).toEqual([{ id: 'f1', name: 'HP', type: 'number', value: 7 }]);

    const invItem = stripped.sheets[0].widgets[0].data.inventoryItems?.[0];
    expect(invItem?.image).toBeUndefined();
    expect(invItem?.token).toEqual({ color: '#3b82f6' });
  });
});
