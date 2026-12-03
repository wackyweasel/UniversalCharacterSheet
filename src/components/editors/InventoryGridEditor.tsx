import { useEffect, useState } from 'react';
import type { InventoryItem } from '../../types';
import {
  clampGridDimension,
  getGridSize,
  GRID_MAX_SIZE,
  GRID_MIN_SIZE,
  type InventoryGridSize,
  resizeInventoryGrid,
} from '../../utils/inventoryGrid';
import { CollapsibleSection } from './CollapsibleSection';
import { InventoryEditor } from './InventoryEditor';
import { EditorProps } from './types';

const inputClass = 'h-8 w-full rounded-button border border-theme-border bg-theme-paper px-2 text-xs text-theme-ink focus:border-theme-accent focus:outline-none';
const dangerButtonClass = 'min-h-8 rounded-button border border-red-700 bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700';

/** A whole number that can be erased completely while typing and is clamped when the field loses focus. */
function GridSizeField({ label, value, onCommit }: { label: string; value: number; onCommit: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);

  return (
    <label className="block">
      <span className="mb-0.5 block text-[11px] font-medium text-theme-ink">{label}</span>
      <input
        inputMode="numeric"
        value={text}
        aria-label={label}
        className={inputClass}
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, '');
          setText(digits);
          const parsed = Number(digits);
          if (digits !== '' && parsed >= GRID_MIN_SIZE && parsed <= GRID_MAX_SIZE) onCommit(parsed);
        }}
        onBlur={() => {
          if (text === '') {
            setText(String(value));
            return;
          }
          const clamped = clampGridDimension(Number(text));
          setText(String(clamped));
          onCommit(clamped);
        }}
      />
    </label>
  );
}

export function InventoryGridEditor(props: EditorProps) {
  const { widget, updateData } = props;
  const size = getGridSize(widget.data);
  const items: InventoryItem[] = widget.data.inventoryItems ?? [];
  const [pending, setPending] = useState<{ size: InventoryGridSize; removed: InventoryItem[] } | null>(null);

  const requestSize = (next: InventoryGridSize) => {
    if (next.columns === size.columns && next.rows === size.rows) {
      setPending(null);
      return;
    }
    const outcome = resizeInventoryGrid(items, next);
    if (outcome.removed.length > 0) {
      setPending({ size: next, removed: outcome.removed });
      return;
    }
    setPending(null);
    updateData({ inventoryGridColumns: next.columns, inventoryGridRows: next.rows, inventoryItems: outcome.items });
  };

  const confirmResize = () => {
    if (!pending) return;
    const outcome = resizeInventoryGrid(items, pending.size);
    updateData({ inventoryGridColumns: pending.size.columns, inventoryGridRows: pending.size.rows, inventoryItems: outcome.items });
    setPending(null);
  };

  return (
    <div className="widget-editor widget-editor--inventory space-y-4">
      <CollapsibleSection>
        <div className="widget-editor__section-heading">
          <div>
            <h3 className="widget-editor__section-title">Grid size</h3>
            <p className="mt-0.5 text-[11px] leading-4 text-theme-muted">
              Every item covers one or more squares, in the shape set on the item. Drag items to arrange them, and between this
              and any other inventory, equipment or codex widget.
            </p>
          </div>
        </div>
        <div className="mt-1.5 grid grid-cols-2 gap-2">
          <GridSizeField label="Columns" value={size.columns} onCommit={(columns) => requestSize({ ...size, columns })} />
          <GridSizeField label="Rows" value={size.rows} onCommit={(rows) => requestSize({ ...size, rows })} />
        </div>
        <p className="mt-1 text-[11px] leading-4 text-theme-muted">From {GRID_MIN_SIZE} to {GRID_MAX_SIZE} squares each way.</p>

        {pending && (
          <div className="mt-2 flex flex-wrap items-center justify-end gap-2 rounded-theme border border-theme-border p-2">
            <span className="min-w-0 flex-1 text-[11px] text-theme-muted">
              A {pending.size.columns} × {pending.size.rows} grid has no room for {pending.removed.map((item) => item.name || 'an unnamed item').join(', ')}.
              {' '}{pending.removed.length === 1 ? 'That item' : 'Those items'} will be removed.
            </span>
            <button type="button" onClick={() => setPending(null)} className="widget-control px-2 py-1 text-[11px]">Cancel</button>
            <button type="button" onClick={confirmResize} className={dangerButtonClass}>Resize and remove</button>
          </div>
        )}
      </CollapsibleSection>

      <InventoryEditor {...props} />
    </div>
  );
}
