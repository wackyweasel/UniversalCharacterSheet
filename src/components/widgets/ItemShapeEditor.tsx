import { useRef, useState } from 'react';
import type { InventoryGridCell, InventoryItem } from '../../types';
import { cellKey, createRectangleShape, getShapeBounds, normalizeShape, SHAPE_MAX_SIZE } from '../../utils/inventoryGrid';
import { ShapeSliceArt } from './ItemArt';

const PRESETS: { label: string; width: number; height: number }[] = [
  { label: '1×1', width: 1, height: 1 },
  { label: '2×1', width: 2, height: 1 },
  { label: '1×2', width: 1, height: 2 },
  { label: '2×2', width: 2, height: 2 },
  { label: '3×1', width: 3, height: 1 },
  { label: '1×3', width: 1, height: 3 },
];

const CANVAS_SQUARES = Array.from({ length: SHAPE_MAX_SIZE * SHAPE_MAX_SIZE }, (_, index) => ({
  x: index % SHAPE_MAX_SIZE,
  y: Math.floor(index / SHAPE_MAX_SIZE),
}));

function toKeys(shape: readonly InventoryGridCell[]): Set<string> {
  return new Set(shape.map((cell) => cellKey(cell.x, cell.y)));
}

function fromKeys(keys: ReadonlySet<string>): InventoryGridCell[] {
  return Array.from(keys, (key) => {
    const [x, y] = key.split(',').map(Number);
    return { x, y };
  });
}

interface ItemShapeEditorProps {
  /** The item, whose picture is shown filling the shape. */
  item: Pick<InventoryItem, 'image' | 'icon' | 'iconColor' | 'name' | 'shape'>;
  /** Called with the cleaned-up shape every time a square changes. */
  onChange: (shape: InventoryGridCell[]) => void;
}

/**
 * Picks the squares an item covers on a grid inventory. Any set of squares works: an L, a ring with a
 * hole in the middle, or pieces that do not touch. Click or drag across squares to switch them.
 */
export function ItemShapeEditor({ item, onChange }: ItemShapeEditorProps) {
  // The raw selection stays where it was drawn, so painting never makes the shape jump to a corner.
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => toKeys(item.shape?.length ? item.shape : [{ x: 0, y: 0 }]));
  const paintRef = useRef<boolean | null>(null);

  const commit = (next: ReadonlySet<string>) => {
    setSelected(next);
    onChange(next.size === 0 ? [] : normalizeShape(fromKeys(next)));
  };

  const paint = (x: number, y: number, on: boolean) => {
    const key = cellKey(x, y);
    if (selected.has(key) === on) return;
    const next = new Set(selected);
    if (on) next.add(key);
    else next.delete(key);
    commit(next);
  };

  const squareAt = (clientX: number, clientY: number): InventoryGridCell | null => {
    const element = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-shape-square]');
    if (!element) return null;
    return { x: Number(element.dataset.x), y: Number(element.dataset.y) };
  };

  const shape = selected.size === 0 ? [] : normalizeShape(fromKeys(selected));
  const bounds = shape.length > 0 ? getShapeBounds(shape) : null;
  const minX = selected.size > 0 ? Math.min(...fromKeys(selected).map((cell) => cell.x)) : 0;
  const minY = selected.size > 0 ? Math.min(...fromKeys(selected).map((cell) => cell.y)) : 0;
  const hasHole = bounds !== null && shape.length < bounds.width * bounds.height;

  return (
    <div>
      <span className="mb-1 block text-xs text-theme-muted">
        The squares this item covers on a grid inventory.
      </span>
      <div className="flex flex-wrap items-start gap-3">
        <div
          role="group"
          aria-label="Item shape"
          className="grid touch-none select-none gap-px rounded-button border border-theme-border bg-theme-border p-px"
          style={{ gridTemplateColumns: `repeat(${SHAPE_MAX_SIZE}, 1.75rem)` }}
          onPointerDown={(event) => {
            const square = squareAt(event.clientX, event.clientY);
            if (!square || event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            paintRef.current = !selected.has(cellKey(square.x, square.y));
            paint(square.x, square.y, paintRef.current);
          }}
          onPointerMove={(event) => {
            if (paintRef.current === null) return;
            const square = squareAt(event.clientX, event.clientY);
            if (square) paint(square.x, square.y, paintRef.current);
          }}
          onPointerUp={() => { paintRef.current = null; }}
          onPointerCancel={() => { paintRef.current = null; }}
        >
          {CANVAS_SQUARES.map(({ x, y }) => {
            const on = selected.has(cellKey(x, y));
            return (
              <button
                key={`${x},${y}`}
                type="button"
                data-shape-square="true"
                data-x={x}
                data-y={y}
                aria-pressed={on}
                aria-label={`Square ${x + 1}, ${y + 1}`}
                // Pointer input is handled by the group so dragging can paint; only keyboard clicks come through here.
                onClick={(event) => {
                  if (event.detail === 0) paint(x, y, !on);
                }}
                className={`relative h-7 w-7 overflow-hidden p-0 ${on ? 'bg-theme-paper' : 'bg-[color-mix(in_srgb,var(--color-background)_60%,transparent)] hover:bg-[color-mix(in_srgb,var(--color-accent)_20%,transparent)]'}`}
              >
                {on && (
                  <span className="absolute inset-0 border border-theme-accent/60" style={{ background: 'color-mix(in srgb, var(--color-accent) 22%, var(--color-paper))' }}>
                    <ShapeSliceArt
                      item={item}
                      cell={{ x: x - minX, y: y - minY }}
                      width={bounds?.width ?? 1}
                      height={bounds?.height ?? 1}
                      fontSize="7px"
                    />
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="flex min-w-[9rem] flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap gap-1">
            {PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => commit(toKeys(createRectangleShape(preset.width, preset.height)))}
                className="widget-control px-2 py-1 text-[11px]"
              >
                {preset.label}
              </button>
            ))}
            <button type="button" onClick={() => commit(new Set())} className="widget-control px-2 py-1 text-[11px]">
              Clear
            </button>
          </div>
          <p className={`text-[11px] leading-4 ${shape.length === 0 ? 'text-red-500' : 'text-theme-muted'}`} role={shape.length === 0 ? 'alert' : undefined}>
            {shape.length === 0
              ? 'Pick at least one square. An empty shape counts as a single square.'
              : `${shape.length} square${shape.length === 1 ? '' : 's'}, in a ${bounds!.width} × ${bounds!.height} box.${hasHole ? ' Empty squares inside the box stay free for other items.' : ''}`}
          </p>
        </div>
      </div>
    </div>
  );
}
