import type { InventoryGridCell, InventoryItem, WidgetData } from '../types';
import { getDefaultInventoryData } from './inventory';

export const GRID_MIN_SIZE = 1;
export const GRID_MAX_SIZE = 12;
export const GRID_DEFAULT_COLUMNS = 6;
export const GRID_DEFAULT_ROWS = 4;
export const INVENTORY_GRID_DEFAULT_SIZE = { width: 300, height: 260 };

/** The widest or tallest an item shape can be, in squares. */
export const SHAPE_MAX_SIZE = 6;

export interface InventoryGridSize {
  columns: number;
  rows: number;
}

export type GridOccupancy = ReadonlyMap<string, string>;

const SINGLE_CELL: readonly InventoryGridCell[] = Object.freeze([Object.freeze({ x: 0, y: 0 })]);

export function cellKey(x: number, y: number): string {
  return `${x},${y}`;
}

function clampSize(value: unknown, fallback: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(GRID_MAX_SIZE, Math.max(GRID_MIN_SIZE, number));
}

export function getGridSize(data: Pick<WidgetData, 'inventoryGridColumns' | 'inventoryGridRows'>): InventoryGridSize {
  return {
    columns: clampSize(data.inventoryGridColumns, GRID_DEFAULT_COLUMNS),
    rows: clampSize(data.inventoryGridRows, GRID_DEFAULT_ROWS),
  };
}

export function clampGridDimension(value: number): number {
  return clampSize(value, GRID_MIN_SIZE);
}

export function getDefaultInventoryGridData(): Pick<
  WidgetData,
  'inventoryItems' | 'inventoryDefaultFields' | 'inventoryEncumbrance' | 'inventoryGridColumns' | 'inventoryGridRows'
> {
  // Same default attributes and weight tracking as the Inventory and Equipment widgets.
  return {
    ...getDefaultInventoryData(),
    inventoryGridColumns: GRID_DEFAULT_COLUMNS,
    inventoryGridRows: GRID_DEFAULT_ROWS,
  };
}

/**
 * Cleans a list of squares: drops anything that is not a whole, non-negative coordinate, removes
 * duplicates, moves the shape to the top left corner and keeps it within {@link SHAPE_MAX_SIZE}.
 * An empty result becomes a single square.
 */
export function normalizeShape(cells: unknown): InventoryGridCell[] {
  if (!Array.isArray(cells)) return [...SINGLE_CELL];
  const valid = cells.flatMap((cell): InventoryGridCell[] => {
    const { x, y } = (cell ?? {}) as Partial<InventoryGridCell>;
    return typeof x === 'number' && typeof y === 'number' && Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 ? [{ x, y }] : [];
  });
  if (valid.length === 0) return [...SINGLE_CELL];
  const minX = Math.min(...valid.map((cell) => cell.x));
  const minY = Math.min(...valid.map((cell) => cell.y));
  const seen = new Set<string>();
  const shape = valid
    .map((cell) => ({ x: cell.x - minX, y: cell.y - minY }))
    .filter((cell) => cell.x < SHAPE_MAX_SIZE && cell.y < SHAPE_MAX_SIZE)
    .filter((cell) => {
      const key = cellKey(cell.x, cell.y);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
  return shape.length > 0 ? shape : [...SINGLE_CELL];
}

export function getItemShape(item: Pick<InventoryItem, 'shape'>): InventoryGridCell[] {
  return item.shape && item.shape.length > 0 ? normalizeShape(item.shape) : [...SINGLE_CELL];
}

/** Sets an item's shape. A single square is the default, so it is stored as no shape at all. */
export function withItemShape(item: InventoryItem, shape: readonly InventoryGridCell[]): InventoryItem {
  const { shape: _shape, ...rest } = item;
  const normalized = normalizeShape(shape);
  return normalized.length > 1 ? { ...rest, shape: normalized } : rest;
}

export function getShapeBounds(shape: readonly InventoryGridCell[]): { width: number; height: number } {
  return {
    width: Math.max(...shape.map((cell) => cell.x)) + 1,
    height: Math.max(...shape.map((cell) => cell.y)) + 1,
  };
}

export function createRectangleShape(width: number, height: number): InventoryGridCell[] {
  const cells: InventoryGridCell[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) cells.push({ x, y });
  }
  return cells;
}

export function isRectangleShape(shape: readonly InventoryGridCell[]): boolean {
  const { width, height } = getShapeBounds(shape);
  return shape.length === width * height;
}

function isWholePosition(position: InventoryGridCell | undefined): position is InventoryGridCell {
  return Boolean(position) && Number.isInteger(position!.x) && Number.isInteger(position!.y);
}

export function getAbsoluteCells(shape: readonly InventoryGridCell[], position: InventoryGridCell): InventoryGridCell[] {
  return shape.map((cell) => ({ x: cell.x + position.x, y: cell.y + position.y }));
}

function isInside(cell: InventoryGridCell, size: InventoryGridSize): boolean {
  return cell.x >= 0 && cell.y >= 0 && cell.x < size.columns && cell.y < size.rows;
}

/** Whether every square of the shape is on the grid and free. Holes in the shape do not count as covered. */
export function canPlaceShape(
  shape: readonly InventoryGridCell[],
  position: InventoryGridCell,
  size: InventoryGridSize,
  occupancy: GridOccupancy,
): boolean {
  return getAbsoluteCells(shape, position).every((cell) => isInside(cell, size) && !occupancy.has(cellKey(cell.x, cell.y)));
}

export function findFirstFreePosition(
  shape: readonly InventoryGridCell[],
  size: InventoryGridSize,
  occupancy: GridOccupancy,
): InventoryGridCell | null {
  const { width, height } = getShapeBounds(shape);
  for (let y = 0; y + height <= size.rows; y += 1) {
    for (let x = 0; x + width <= size.columns; x += 1) {
      if (canPlaceShape(shape, { x, y }, size, occupancy)) return { x, y };
    }
  }
  return null;
}

function occupy(occupancy: Map<string, string>, itemId: string, shape: readonly InventoryGridCell[], position: InventoryGridCell) {
  getAbsoluteCells(shape, position).forEach((cell) => occupancy.set(cellKey(cell.x, cell.y), itemId));
}

export interface InventoryGridLayout {
  /** Where each placed item's top left corner sits. */
  positions: Map<string, InventoryGridCell>;
  occupancy: Map<string, string>;
  /** Items that have no room on the grid. */
  unplaced: InventoryItem[];
}

/**
 * Decides where every item sits. Items keep their own position when it is on the grid and not taken by
 * an earlier item; the others take the first free spot. Items that fit nowhere are reported as unplaced.
 */
export function layoutInventoryGrid(items: readonly InventoryItem[], size: InventoryGridSize): InventoryGridLayout {
  const positions = new Map<string, InventoryGridCell>();
  const occupancy = new Map<string, string>();
  const pending: InventoryItem[] = [];

  items.forEach((item) => {
    const shape = getItemShape(item);
    if (isWholePosition(item.gridPosition) && canPlaceShape(shape, item.gridPosition, size, occupancy)) {
      positions.set(item.id, { x: item.gridPosition.x, y: item.gridPosition.y });
      occupy(occupancy, item.id, shape, item.gridPosition);
    } else {
      pending.push(item);
    }
  });

  const unplaced: InventoryItem[] = [];
  pending.forEach((item) => {
    const shape = getItemShape(item);
    const position = findFirstFreePosition(shape, size, occupancy);
    if (!position) {
      unplaced.push(item);
      return;
    }
    positions.set(item.id, position);
    occupy(occupancy, item.id, shape, position);
  });

  return { positions, occupancy, unplaced };
}

function withGridPosition(item: InventoryItem, position: InventoryGridCell): InventoryItem {
  const { slotId: _slotId, ...rest } = item;
  return { ...rest, gridPosition: { x: position.x, y: position.y } };
}

/** Takes an item off the grid when it moves to another kind of widget. */
export function withoutGridPosition(item: InventoryItem): InventoryItem {
  if (!item.gridPosition) return item;
  const { gridPosition: _gridPosition, ...rest } = item;
  return rest;
}

/** Squares covered by the items on a grid, optionally ignoring one item (the one being moved). */
export function getGridOccupancy(items: readonly InventoryItem[], size: InventoryGridSize, ignoreItemId?: string): GridOccupancy {
  // Lay out every item first so squares taken by unpositioned items are respected, then drop the ignored one.
  const layout = layoutInventoryGrid(items, size);
  if (!ignoreItemId) return layout.occupancy;
  const occupancy = new Map<string, string>();
  layout.occupancy.forEach((itemId, key) => {
    if (itemId !== ignoreItemId) occupancy.set(key, itemId);
  });
  return occupancy;
}

/**
 * Puts an item on the grid: at its own position when that is free, otherwise at the first free spot.
 * Returns null when the item fits nowhere.
 */
export function placeItemInGrid(
  items: readonly InventoryItem[],
  item: InventoryItem,
  size: InventoryGridSize,
  preferred?: InventoryGridCell,
): InventoryItem | null {
  const shape = getItemShape(item);
  const occupancy = getGridOccupancy(items, size, item.id);
  const wanted = preferred ?? item.gridPosition;
  const position = isWholePosition(wanted) && canPlaceShape(shape, wanted, size, occupancy)
    ? wanted
    : findFirstFreePosition(shape, size, occupancy);
  return position ? withGridPosition(item, position) : null;
}

/** Adds or replaces an item on the grid, keeping every other item where it is. Null when there is no room. */
export function saveItemInGrid(
  items: readonly InventoryItem[],
  item: InventoryItem,
  size: InventoryGridSize,
): InventoryItem[] | null {
  const existingIndex = items.findIndex((entry) => entry.id === item.id);
  const others = items.filter((entry) => entry.id !== item.id);
  const placed = placeItemInGrid(others, item, size);
  if (!placed) return null;
  if (existingIndex < 0) return [...items, placed];
  const next = [...items];
  next[existingIndex] = placed;
  return next;
}

interface GridMoveResult {
  sourceItems: InventoryItem[];
  targetItems: InventoryItem[];
}

/**
 * Drops an item with its top left corner on a square of a grid. Nothing is swapped: the move only
 * succeeds when the whole shape fits on free squares. Squares inside a hole of another item are free.
 */
export function moveInventoryItemToCell(
  sourceItems: InventoryItem[],
  targetItems: InventoryItem[],
  itemId: string,
  position: InventoryGridCell,
  size: InventoryGridSize,
  prepareForTarget: (item: InventoryItem) => InventoryItem = (item) => item,
): GridMoveResult | null {
  const item = sourceItems.find((entry) => entry.id === itemId);
  if (!item) return null;
  const sameList = sourceItems === targetItems;
  if (!sameList && targetItems.some((entry) => entry.id === itemId)) return null;
  if (!isWholePosition(position)) return null;

  const occupancy = getGridOccupancy(targetItems, size, itemId);
  const prepared = prepareForTarget(item);
  if (!canPlaceShape(getItemShape(prepared), position, size, occupancy)) return null;
  const placed = withGridPosition(prepared, position);

  if (sameList) {
    const current = layoutInventoryGrid(sourceItems, size).positions.get(itemId);
    if (current && current.x === position.x && current.y === position.y && prepared === item) return null;
    const items = sourceItems.map((entry) => (entry.id === itemId ? placed : entry));
    return { sourceItems: items, targetItems: items };
  }
  return {
    sourceItems: sourceItems.filter((entry) => entry.id !== itemId),
    targetItems: [...targetItems, placed],
  };
}

/**
 * Fits the items on a grid of a new size. Items stay where they are when they still fit, the others take
 * the first free spot, and items that fit nowhere are returned as removed.
 */
export function resizeInventoryGrid(
  items: readonly InventoryItem[],
  size: InventoryGridSize,
): { items: InventoryItem[]; removed: InventoryItem[] } {
  const layout = layoutInventoryGrid(items, size);
  const removed = new Set(layout.unplaced.map((item) => item.id));
  return {
    items: items.filter((item) => !removed.has(item.id)).map((item) => withGridPosition(item, layout.positions.get(item.id)!)),
    removed: layout.unplaced,
  };
}
