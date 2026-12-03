import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, InventoryItem } from '../types';
import { useStore } from './useStore';
import { useUndoStore } from './useUndoStore';

vi.hoisted(() => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
  });
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({}));
});

const item = (id: string, extra: Partial<InventoryItem> = {}): InventoryItem => ({ id, name: id, fields: [], ...extra });

const hero = (): Character => ({
  id: 'hero',
  name: 'Hero',
  activeSheetId: 'main',
  sheets: [{
    id: 'main',
    name: 'Main',
    widgets: [
      { id: 'bag', type: 'INVENTORY', x: 0, y: 0, data: { inventoryItems: [item('rope'), item('torch')] } },
      {
        id: 'equipment',
        type: 'INVENTORY_SLOTS',
        x: 0,
        y: 0,
        data: {
          inventoryItems: [item('helm', { slotId: 'head' })],
          inventorySlots: [{ id: 'head', name: 'Head', x: 0, y: 0, w: 50, h: 50 }],
        },
      },
      {
        id: 'pack',
        type: 'INVENTORY_GRID',
        x: 0,
        y: 0,
        data: {
          inventoryGridColumns: 3,
          inventoryGridRows: 2,
          inventoryItems: [
            item('sword', { shape: [{ x: 0, y: 0 }, { x: 0, y: 1 }], gridPosition: { x: 0, y: 0 } }),
            item('shield', { gridPosition: { x: 2, y: 1 } }),
          ],
        },
      },
    ],
  }],
});

const itemsOf = (widgetId: string) => useStore.getState().characters[0].sheets[0].widgets.find((widget) => widget.id === widgetId)!.data.inventoryItems!;

describe('grid inventory store actions', () => {
  beforeEach(() => {
    useUndoStore.getState().clearAllHistory();
    useStore.getState()._replaceWorkspaceState({ characters: [hero()], activeCharacterId: 'hero', mode: 'play' });
  });

  it('drops an item from another widget onto a free square', () => {
    useStore.getState().moveInventoryItem({ sourceWidgetId: 'bag', targetWidgetId: 'pack', itemId: 'rope', targetIndex: 0, targetCell: { x: 1, y: 0 } });
    expect(itemsOf('bag').map((entry) => entry.id)).toEqual(['torch']);
    expect(itemsOf('pack').find((entry) => entry.id === 'rope')?.gridPosition).toEqual({ x: 1, y: 0 });
  });

  it('refuses a drop that overlaps another item and leaves everything untouched', () => {
    useStore.getState().moveInventoryItem({ sourceWidgetId: 'bag', targetWidgetId: 'pack', itemId: 'rope', targetIndex: 0, targetCell: { x: 0, y: 1 } });
    expect(itemsOf('bag').map((entry) => entry.id)).toEqual(['rope', 'torch']);
    expect(itemsOf('pack')).toHaveLength(2);
  });

  it('needs a square to drop on a grid and ignores squares for other widgets', () => {
    useStore.getState().moveInventoryItem({ sourceWidgetId: 'bag', targetWidgetId: 'pack', itemId: 'rope', targetIndex: 0 });
    useStore.getState().moveInventoryItem({ sourceWidgetId: 'pack', targetWidgetId: 'bag', itemId: 'sword', targetIndex: 0, targetCell: { x: 0, y: 0 } });
    expect(itemsOf('pack')).toHaveLength(2);
    expect(itemsOf('bag')).toHaveLength(2);
  });

  it('moves an item within the grid, including onto squares it already covers', () => {
    useStore.getState().moveInventoryItem({ sourceWidgetId: 'pack', targetWidgetId: 'pack', itemId: 'sword', targetIndex: 0, targetCell: { x: 0, y: 0 } });
    useStore.getState().moveInventoryItem({ sourceWidgetId: 'pack', targetWidgetId: 'pack', itemId: 'sword', targetIndex: 0, targetCell: { x: 1, y: 0 } });
    expect(itemsOf('pack').find((entry) => entry.id === 'sword')?.gridPosition).toEqual({ x: 1, y: 0 });
  });

  it('takes the grid position off items that leave for a list or a slot', () => {
    useStore.getState().moveInventoryItem({ sourceWidgetId: 'pack', targetWidgetId: 'bag', itemId: 'shield', targetIndex: 0 });
    expect(itemsOf('bag')[0].gridPosition).toBeUndefined();
    useStore.getState().moveInventoryItem({ sourceWidgetId: 'pack', targetWidgetId: 'equipment', itemId: 'sword', targetIndex: 0, targetSlotId: 'head' });
    const equipped = itemsOf('equipment').find((entry) => entry.id === 'sword');
    expect(equipped).toMatchObject({ slotId: 'head' });
    expect(equipped?.gridPosition).toBeUndefined();
  });

  it('puts the item swapped out of a full slot back on the grid', () => {
    useStore.getState().moveInventoryItem({ sourceWidgetId: 'pack', targetWidgetId: 'equipment', itemId: 'shield', targetIndex: 0, targetSlotId: 'head' });
    expect(itemsOf('equipment').map((entry) => entry.id)).toEqual(['shield']);
    const helm = itemsOf('pack').find((entry) => entry.id === 'helm');
    expect(helm?.gridPosition).toEqual({ x: 2, y: 1 });
    expect(helm?.slotId).toBeUndefined();
  });

  it('cancels the whole swap when the swapped-out item has no room on the grid', () => {
    useStore.getState().updateWidgetData('pack', {
      inventoryItems: [
        item('a', { shape: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], gridPosition: { x: 0, y: 0 } }),
        item('b', { shape: [{ x: 0, y: 0 }, { x: 1, y: 0 }], gridPosition: { x: 0, y: 1 } }),
        item('c', { gridPosition: { x: 2, y: 1 } }),
      ],
    });
    useStore.getState().updateWidgetData('equipment', { inventoryItems: [item('plate', { slotId: 'head', shape: [{ x: 0, y: 0 }, { x: 1, y: 0 }] })] });
    useStore.getState().moveInventoryItem({ sourceWidgetId: 'pack', targetWidgetId: 'equipment', itemId: 'c', targetIndex: 0, targetSlotId: 'head' });
    expect(itemsOf('equipment').map((entry) => entry.id)).toEqual(['plate']);
    expect(itemsOf('pack').map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
  });

  it('saves new items at the first free spot and reports a full grid', () => {
    useStore.getState().saveInventoryItem({ sourceWidgetId: 'pack', targetWidgetId: 'pack', item: item('map') });
    expect(itemsOf('pack').find((entry) => entry.id === 'map')?.gridPosition).toEqual({ x: 1, y: 0 });
    useStore.getState().saveInventoryItem({ sourceWidgetId: 'pack', targetWidgetId: 'pack', item: item('bell') });
    useStore.getState().saveInventoryItem({ sourceWidgetId: 'pack', targetWidgetId: 'pack', item: item('coin') });
    expect(() => useStore.getState().saveInventoryItem({ sourceWidgetId: 'pack', targetWidgetId: 'pack', item: item('rock') })).toThrow(/no room/i);
    expect(itemsOf('pack').some((entry) => entry.id === 'rock')).toBe(false);
  });

  it('moves an edited item that outgrew its spot, and refuses one that fits nowhere', () => {
    useStore.getState().saveInventoryItem({
      sourceWidgetId: 'pack',
      targetWidgetId: 'pack',
      item: item('shield', { gridPosition: { x: 2, y: 1 }, shape: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }),
    });
    expect(itemsOf('pack').find((entry) => entry.id === 'shield')?.gridPosition).toEqual({ x: 1, y: 0 });
    expect(() => useStore.getState().saveInventoryItem({
      sourceWidgetId: 'pack',
      targetWidgetId: 'pack',
      item: item('shield', { shape: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }] }),
    })).toThrow(/no room/i);
    expect(itemsOf('pack').find((entry) => entry.id === 'shield')?.shape).toHaveLength(2);
  });

  it('copies a compendium entry onto a chosen square', () => {
    const created = useStore.getState().copyCompendiumItemToWidget({ item: item('entry', { name: 'Lantern' }), targetWidgetId: 'pack', targetCell: { x: 1, y: 1 } });
    expect(created?.gridPosition).toEqual({ x: 1, y: 1 });
    expect(useStore.getState().copyCompendiumItemToWidget({ item: item('entry', { name: 'Lantern' }), targetWidgetId: 'pack', targetCell: { x: 0, y: 0 } })).toBeNull();
  });
});
