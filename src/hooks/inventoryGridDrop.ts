import type { InventoryGridCell, InventoryItem, Widget } from '../types';
import {
  canPlaceShape,
  getAbsoluteCells,
  getGridOccupancy,
  getGridSize,
  getItemShape,
  getShapeBounds,
} from '../utils/inventoryGrid';

export const GRID_SELECTOR = '[data-inventory-grid-drop="true"]';
const GRID_PREVIEW_SELECTOR = '[data-inventory-grid-preview="true"]';

export interface GridDropResult {
  widgetId: string;
  /** The square the item's top left corner would land on. */
  cell: InventoryGridCell;
  valid: boolean;
}

/** Which square of an item's box is held while dragging. Items from other widgets are held by their middle. */
export function getCenterGrabOffset(item: Pick<InventoryItem, 'shape'>): InventoryGridCell {
  const { width, height } = getShapeBounds(getItemShape(item));
  return { x: Math.floor((width - 1) / 2), y: Math.floor((height - 1) / 2) };
}

/** The square of an item's box under the pointer, used to keep the item from jumping when picked up on a grid. */
export function getGrabOffsetOnGrid(itemElement: HTMLElement, clientX: number, clientY: number): InventoryGridCell | null {
  const grid = itemElement.closest<HTMLElement>(GRID_SELECTOR);
  const columns = Number(grid?.dataset.gridColumns);
  const rows = Number(grid?.dataset.gridRows);
  if (!grid || !(columns > 0) || !(rows > 0)) return null;
  const gridRect = grid.getBoundingClientRect();
  const itemRect = itemElement.getBoundingClientRect();
  const cellWidth = gridRect.width / columns;
  const cellHeight = gridRect.height / rows;
  if (!(cellWidth > 0) || !(cellHeight > 0)) return null;
  return {
    x: Math.max(0, Math.floor((clientX - itemRect.left) / cellWidth)),
    y: Math.max(0, Math.floor((clientY - itemRect.top) / cellHeight)),
  };
}

export function resolveGridDrop(
  grid: HTMLElement,
  widget: Widget,
  item: Pick<InventoryItem, 'id' | 'shape'>,
  grabOffset: InventoryGridCell,
  clientX: number,
  clientY: number,
): GridDropResult | null {
  const size = getGridSize(widget.data);
  const rect = grid.getBoundingClientRect();
  if (!(rect.width > 0) || !(rect.height > 0)) return null;
  const column = Math.floor(((clientX - rect.left) / rect.width) * size.columns);
  const row = Math.floor(((clientY - rect.top) / rect.height) * size.rows);
  const cell = { x: column - grabOffset.x, y: row - grabOffset.y };
  const occupancy = getGridOccupancy(widget.data.inventoryItems ?? [], size, item.id);
  return { widgetId: widget.id, cell, valid: canPlaceShape(getItemShape(item), cell, size, occupancy) };
}

export function clearGridDropPreview() {
  document.querySelectorAll<HTMLElement>(GRID_PREVIEW_SELECTOR).forEach((preview) => preview.replaceChildren());
}

/** Draws the item's shape over the squares it would cover, green when it fits and red when it does not. */
export function showGridDropPreview(grid: HTMLElement, item: Pick<InventoryItem, 'shape'>, drop: GridDropResult) {
  clearGridDropPreview();
  const preview = grid.querySelector<HTMLElement>(GRID_PREVIEW_SELECTOR);
  const columns = Number(grid.dataset.gridColumns);
  const rows = Number(grid.dataset.gridRows);
  if (!preview || !(columns > 0) || !(rows > 0)) return;
  getAbsoluteCells(getItemShape(item), drop.cell)
    .filter((cell) => cell.x >= 0 && cell.y >= 0 && cell.x < columns && cell.y < rows)
    .forEach((cell) => {
      const element = document.createElement('div');
      element.className = `inventory-grid__preview ${drop.valid ? 'inventory-grid__preview--ok' : 'inventory-grid__preview--blocked'}`;
      element.style.left = `${(cell.x / columns) * 100}%`;
      element.style.top = `${(cell.y / rows) * 100}%`;
      element.style.width = `${100 / columns}%`;
      element.style.height = `${100 / rows}%`;
      preview.appendChild(element);
    });
}
