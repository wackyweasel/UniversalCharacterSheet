import { describe, expect, it } from 'vitest';
import type { Character, InventoryItem, Widget } from '../types';
import { copyCompendiumItemToWidgetData } from './compendium';
import {
  adaptInventoryItem,
  getCharacterGlobalInventoryLoad,
  getDefaultInventoryData,
  getInventoryLoad,
  moveInventoryItemBetweenLists,
} from './inventory';
import {
  canPlaceShape,
  createRectangleShape,
  findFirstFreePosition,
  getDefaultInventoryGridData,
  getGridOccupancy,
  getGridSize,
  getItemShape,
  layoutInventoryGrid,
  moveInventoryItemToCell,
  normalizeShape,
  placeItemInGrid,
  resizeInventoryGrid,
  saveItemInGrid,
  SHAPE_MAX_SIZE,
  withItemShape,
} from './inventoryGrid';

const size = { columns: 4, rows: 3 };
const item = (id: string, extra: Partial<InventoryItem> = {}): InventoryItem => ({ id, name: id, fields: [], ...extra });
const ring = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 2, y: 1 }, { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }];

describe('item shapes', () => {
  it('moves the shape to the corner, removes duplicates and sorts the squares', () => {
    expect(normalizeShape([{ x: 3, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 3 }])).toEqual([
      { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 },
    ]);
  });

  it('ignores invalid squares and falls back to a single square', () => {
    expect(normalizeShape([{ x: -1, y: 0 }, { x: 0.5, y: 0 }, null, { x: 'a', y: 1 }])).toEqual([{ x: 0, y: 0 }]);
    expect(normalizeShape('nope')).toEqual([{ x: 0, y: 0 }]);
    expect(getItemShape(item('plain'))).toEqual([{ x: 0, y: 0 }]);
  });

  it('keeps shapes within the maximum size', () => {
    const shape = normalizeShape([{ x: 0, y: 0 }, { x: SHAPE_MAX_SIZE, y: 0 }, { x: 0, y: SHAPE_MAX_SIZE + 4 }]);
    expect(shape).toEqual([{ x: 0, y: 0 }]);
  });

  it('stores a single square as no shape at all', () => {
    expect(withItemShape(item('a', { shape: createRectangleShape(2, 1) }), [{ x: 4, y: 4 }]).shape).toBeUndefined();
    expect(withItemShape(item('a'), createRectangleShape(1, 2)).shape).toEqual([{ x: 0, y: 0 }, { x: 0, y: 1 }]);
  });
});

describe('placing shapes', () => {
  it('rejects shapes that leave the grid or overlap another item', () => {
    const occupancy = getGridOccupancy([item('a', { gridPosition: { x: 1, y: 0 } })], size);
    const wide = createRectangleShape(2, 1);
    expect(canPlaceShape(wide, { x: 2, y: 0 }, size, occupancy)).toBe(true);
    expect(canPlaceShape(wide, { x: 0, y: 0 }, size, occupancy)).toBe(false);
    expect(canPlaceShape(wide, { x: 3, y: 0 }, size, occupancy)).toBe(false);
    expect(canPlaceShape(wide, { x: 0, y: -1 }, size, occupancy)).toBe(false);
  });

  it('lets another item sit in the hole of a ring-shaped item', () => {
    const ringItem = item('ring', { shape: ring, gridPosition: { x: 0, y: 0 } });
    const occupancy = getGridOccupancy([ringItem], size);
    expect(canPlaceShape([{ x: 0, y: 0 }], { x: 1, y: 1 }, size, occupancy)).toBe(true);
    expect(canPlaceShape([{ x: 0, y: 0 }], { x: 0, y: 1 }, size, occupancy)).toBe(false);
    const laid = layoutInventoryGrid([ringItem, item('gem', { gridPosition: { x: 1, y: 1 } })], size);
    expect(laid.positions.get('gem')).toEqual({ x: 1, y: 1 });
    expect(laid.unplaced).toEqual([]);
  });

  it('finds the first free spot row by row', () => {
    const occupancy = getGridOccupancy([item('a', { gridPosition: { x: 0, y: 0 } }), item('b', { gridPosition: { x: 1, y: 0 } })], size);
    expect(findFirstFreePosition([{ x: 0, y: 0 }], size, occupancy)).toEqual({ x: 2, y: 0 });
    expect(findFirstFreePosition(createRectangleShape(4, 1), size, occupancy)).toEqual({ x: 0, y: 1 });
    expect(findFirstFreePosition(createRectangleShape(5, 1), size, occupancy)).toBeNull();
  });

  it('keeps valid positions, resolves clashes and reports items with no room', () => {
    const tiny = { columns: 2, rows: 1 };
    const laid = layoutInventoryGrid([
      item('a', { gridPosition: { x: 0, y: 0 } }),
      item('b', { gridPosition: { x: 0, y: 0 } }),
      item('c'),
    ], tiny);
    expect(laid.positions.get('a')).toEqual({ x: 0, y: 0 });
    expect(laid.positions.get('b')).toEqual({ x: 1, y: 0 });
    expect(laid.unplaced.map((entry) => entry.id)).toEqual(['c']);
  });

  it('adds new items at the first free spot and fails when the grid is full', () => {
    const items = [item('a', { gridPosition: { x: 0, y: 0 } })];
    expect(saveItemInGrid(items, item('b'), size)?.find((entry) => entry.id === 'b')?.gridPosition).toEqual({ x: 1, y: 0 });
    const full = layoutInventoryGrid([], { columns: 1, rows: 1 });
    expect(full.unplaced).toEqual([]);
    expect(placeItemInGrid([item('x', { gridPosition: { x: 0, y: 0 } })], item('y'), { columns: 1, rows: 1 })).toBeNull();
  });

  it('keeps an edited item where it is, or moves it when its new shape no longer fits', () => {
    const other = item('other', { gridPosition: { x: 1, y: 0 } });
    const kept = saveItemInGrid([other, item('a', { gridPosition: { x: 0, y: 0 } })], item('a', { gridPosition: { x: 0, y: 0 } }), size)!;
    expect(kept.find((entry) => entry.id === 'a')?.gridPosition).toEqual({ x: 0, y: 0 });
    const grown = item('a', { gridPosition: { x: 0, y: 0 }, shape: createRectangleShape(2, 1) });
    const moved = saveItemInGrid([other, item('a', { gridPosition: { x: 0, y: 0 } })], grown, size)!;
    expect(moved.find((entry) => entry.id === 'a')?.gridPosition).toEqual({ x: 2, y: 0 });
  });
});

describe('moving items on a grid', () => {
  it('moves an item between squares without colliding with its own old squares', () => {
    const items = [item('bar', { shape: createRectangleShape(3, 1), gridPosition: { x: 0, y: 0 } })];
    const result = moveInventoryItemToCell(items, items, 'bar', { x: 1, y: 0 }, size)!;
    expect(result.targetItems[0].gridPosition).toEqual({ x: 1, y: 0 });
    expect(moveInventoryItemToCell(items, items, 'bar', { x: 2, y: 0 }, size)).toBeNull();
    expect(moveInventoryItemToCell(items, items, 'bar', { x: 0, y: 0 }, size)).toBeNull();
  });

  it('refuses to drop onto other items or off the grid, with no swapping', () => {
    const items = [item('a', { gridPosition: { x: 0, y: 0 } }), item('b', { gridPosition: { x: 1, y: 0 } })];
    expect(moveInventoryItemToCell(items, items, 'a', { x: 1, y: 0 }, size)).toBeNull();
    expect(moveInventoryItemToCell(items, items, 'a', { x: -1, y: 0 }, size)).toBeNull();
  });

  it('takes an item from a list and clears its slot', () => {
    const list = [item('sword', { slotId: 'hand', shape: createRectangleShape(1, 2) })];
    const grid = [item('rope', { gridPosition: { x: 0, y: 0 } })];
    const result = moveInventoryItemToCell(list, grid, 'sword', { x: 1, y: 1 }, size)!;
    expect(result.sourceItems).toEqual([]);
    const moved = result.targetItems.find((entry) => entry.id === 'sword')!;
    expect(moved.gridPosition).toEqual({ x: 1, y: 1 });
    expect('slotId' in moved).toBe(false);
  });

  it('removes the grid position when an item leaves for a list', () => {
    const grid = [item('sword', { gridPosition: { x: 2, y: 1 } })];
    const result = moveInventoryItemBetweenLists(grid, [], 'sword', 0)!;
    expect(result.targetItems[0].gridPosition).toBeUndefined();
  });

  it('fits a moved item through the prepare step', () => {
    const list = [item('a')];
    const result = moveInventoryItemToCell(list, [], 'a', { x: 0, y: 0 }, size, (entry) => ({ ...entry, name: 'prepared' }))!;
    expect(result.targetItems[0].name).toBe('prepared');
  });
});

describe('resizing the grid', () => {
  it('keeps items that still fit, re-places the others and drops what has no room', () => {
    const items = [
      item('a', { gridPosition: { x: 3, y: 0 } }),
      item('b', { gridPosition: { x: 0, y: 0 } }),
      item('wide', { shape: createRectangleShape(3, 1), gridPosition: { x: 0, y: 1 } }),
    ];
    const { items: fitted, removed } = resizeInventoryGrid(items, { columns: 2, rows: 1 });
    expect(removed.map((entry) => entry.id)).toEqual(['wide']);
    expect(fitted.map((entry) => [entry.id, entry.gridPosition])).toEqual([['a', { x: 1, y: 0 }], ['b', { x: 0, y: 0 }]]);
  });

  it('clamps invalid sizes', () => {
    expect(getGridSize({ inventoryGridColumns: 99, inventoryGridRows: 0 })).toEqual({ columns: 12, rows: 1 });
    expect(getGridSize({})).toEqual({ columns: 6, rows: 4 });
  });
});

describe('weight tracking on the grid', () => {
  const weightField = (value: number) => ({ id: `w${value}`, name: 'Weight', type: 'number' as const, value, reserved: 'weight' as const });

  it('starts with the same weight tracking and attributes as the Inventory widget', () => {
    const defaults = getDefaultInventoryGridData();
    const inventory = getDefaultInventoryData();
    expect(defaults.inventoryEncumbrance).toEqual(inventory.inventoryEncumbrance);
    expect(defaults.inventoryEncumbrance?.enabled).toBe(true);
    expect(defaults.inventoryDefaultFields?.map((field) => field.name)).toEqual(inventory.inventoryDefaultFields?.map((field) => field.name));
    expect(defaults.inventoryDefaultFields?.some((field) => field.reserved === 'weight')).toBe(true);
  });

  it('counts grid items, with quantities, in the widget total and the character total', () => {
    const grid = {
      id: 'pack',
      type: 'INVENTORY_GRID' as const,
      x: 0,
      y: 0,
      data: {
        ...getDefaultInventoryGridData(),
        inventoryItems: [
          item('rope', { quantity: 2, fields: [weightField(1.5)], gridPosition: { x: 0, y: 0 } }),
          item('torch', { fields: [weightField(0.5)], gridPosition: { x: 1, y: 0 } }),
        ],
      },
    };
    expect(getInventoryLoad(grid.data.inventoryItems)).toBe(3.5);
    const character: Character = { id: 'c', name: 'C', activeSheetId: 's', sheets: [{ id: 's', name: 'S', widgets: [grid] }] };
    expect(getCharacterGlobalInventoryLoad(character)).toBe(3.5);
    grid.data.inventoryEncumbrance = { ...grid.data.inventoryEncumbrance!, includeInGlobalLoad: false };
    expect(getCharacterGlobalInventoryLoad(character)).toBe(0);
  });

  it('adds a weight attribute to items arriving from a widget that does not track weight', () => {
    const arriving = adaptInventoryItem(item('map'), { type: 'COMPENDIUM', tracksWeight: false }, { type: 'INVENTORY_GRID', tracksWeight: true });
    expect(arriving.fields.some((field) => field.reserved === 'weight')).toBe(true);
    const leaving = adaptInventoryItem(arriving, { type: 'INVENTORY_GRID', tracksWeight: true }, { type: 'COMPENDIUM', tracksWeight: false });
    expect(leaving.fields.some((field) => field.reserved)).toBe(false);
  });
});

describe('copying compendium entries onto a grid', () => {
  const widget = (items: InventoryItem[] = []): Pick<Widget, 'type' | 'data'> => ({
    type: 'INVENTORY_GRID',
    data: { inventoryItems: items, inventoryGridColumns: 4, inventoryGridRows: 3, inventoryDefaultFields: [] },
  });
  const entry = item('entry', { name: 'Spear', shape: createRectangleShape(1, 3) });

  it('lands on the requested square when the whole shape fits', () => {
    const result = copyCompendiumItemToWidgetData(entry, widget(), { targetCell: { x: 3, y: 0 } })!;
    expect(result.createdItem.gridPosition).toEqual({ x: 3, y: 0 });
    expect(result.createdItem.shape).toEqual(entry.shape);
    expect(copyCompendiumItemToWidgetData(entry, widget(), { targetCell: { x: 3, y: 1 } })).toBeNull();
    expect(copyCompendiumItemToWidgetData(entry, widget([item('a', { gridPosition: { x: 3, y: 2 } })]), { targetCell: { x: 3, y: 0 } })).toBeNull();
  });

  it('takes the first free spot without a requested square, or nothing when full', () => {
    const blockers = [0, 1, 2, 3].map((x) => item(`b${x}`, { gridPosition: { x, y: 0 } }));
    expect(copyCompendiumItemToWidgetData(entry, widget(), {})!.createdItem.gridPosition).toEqual({ x: 0, y: 0 });
    expect(copyCompendiumItemToWidgetData(entry, widget(blockers), {})).toBeNull();
  });

  it('never carries a grid position or slot from the compendium entry', () => {
    const copy = copyCompendiumItemToWidgetData({ ...entry, gridPosition: { x: 3, y: 3 }, slotId: 'old' }, widget(), {})!;
    expect(copy.createdItem.gridPosition).toEqual({ x: 0, y: 0 });
    expect('slotId' in copy.createdItem).toBe(false);
  });
});
