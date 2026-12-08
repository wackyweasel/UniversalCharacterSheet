import { CSSProperties, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { InventoryGridCell, InventoryItem, Widget } from '../../types';
import { useStore } from '../../store/useStore';
import { addTimelineEvent } from '../../store/useTimelineStore';
import { getWidgetItemTemplates } from '../../utils/compendium';
import { duplicateInventoryItem, getCharacterGlobalInventoryLoad, getInventoryItemQuantity, getInventoryLoad } from '../../utils/inventory';
import { getGridSize, getItemShape, getShapeBounds, layoutInventoryGrid } from '../../utils/inventoryGrid';
import { useInventoryItemDrag } from '../../hooks/useInventoryItemDrag';
import { InventoryEditor } from '../editors/InventoryEditor';
import { InlineFormulaText } from '../InlineFormulaText';
import { InlineDiceRichText } from '../InlineDiceRichText';
import { InlineDiceText } from '../InlineDiceText';
import { MinusIcon, PencilIcon, PlusIcon, XIcon } from '../icons';
import { Tooltip } from '../Tooltip';
import InventoryItemDialog from './InventoryItemDialog';
import { ItemArt, ShapeSliceArt } from './ItemArt';
import {
  describeInventoryItemChange,
  formatFieldValue,
  ItemActivation,
  isInventoryFieldEmpty,
  LoadMeter,
} from './inventoryItemDisplay';

interface InventoryGridWidgetProps {
  widget: Widget;
  mode: 'play' | 'print';
  width: number;
  height: number;
  showFieldControls?: boolean;
  interactive?: boolean;
}

// Vertical layout gives widgets an effectively unbounded height, so the grid then sizes itself from its width.
const UNBOUNDED_HEIGHT = 5000;
const HIDE_DELAY_MS = 120;
const POPOVER_GAP = 6;
const POPOVER_MARGIN = 8;
const TAP_SLOP_PX = 6;

interface Inspection {
  itemId: string;
  rect: DOMRect;
  /** Opened by a touch: it stays until the next tap elsewhere. */
  pinned: boolean;
}

/** Whether the square of the item's box has a neighbour in the shape, used to outline only the shape's outer edge. */
function createNeighbourCheck(shape: readonly InventoryGridCell[]) {
  const squares = new Set(shape.map((cell) => `${cell.x},${cell.y}`));
  return (x: number, y: number) => squares.has(`${x},${y}`);
}

interface GridItemProps {
  item: InventoryItem;
  position: InventoryGridCell;
  columns: number;
  rows: number;
  active: boolean;
  canInteract: boolean;
  onPointerDown: (item: InventoryItem, event: React.PointerEvent<HTMLElement>) => void;
  onPointerEnter: (item: InventoryItem, event: React.PointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: React.PointerEvent<HTMLElement>) => void;
  onActivate: (item: InventoryItem, element: HTMLElement) => void;
}

function InventoryGridItem({
  item,
  position,
  columns,
  rows,
  active,
  canInteract,
  onPointerDown,
  onPointerEnter,
  onPointerLeave,
  onActivate,
}: GridItemProps) {
  const shape = getItemShape(item);
  const { width, height } = getShapeBounds(shape);
  const hasNeighbour = createNeighbourCheck(shape);
  const quantity = getInventoryItemQuantity(item);
  const lastCell = shape[shape.length - 1];
  const fontSize = 'calc(var(--grid-cell) * 0.24)';

  return (
    <div
      data-inventory-item-row="true"
      data-inventory-item-id={item.id}
      data-inventory-grid-item="true"
      data-active={active ? 'true' : undefined}
      data-touch-camera-ignore="true"
      className="inventory-grid-item text-theme-ink"
      style={{
        left: `${(position.x / columns) * 100}%`,
        top: `${(position.y / rows) * 100}%`,
        width: `${(width / columns) * 100}%`,
        height: `${(height / rows) * 100}%`,
      }}
      onPointerDown={canInteract ? (event) => onPointerDown(item, event) : undefined}
      onPointerEnter={canInteract ? (event) => onPointerEnter(item, event) : undefined}
      onPointerLeave={canInteract ? onPointerLeave : undefined}
    >
      {shape.map((cell, index) => {
        const noTop = !hasNeighbour(cell.x, cell.y - 1);
        const noBottom = !hasNeighbour(cell.x, cell.y + 1);
        const noLeft = !hasNeighbour(cell.x - 1, cell.y);
        const noRight = !hasNeighbour(cell.x + 1, cell.y);
        const isAnchor = index === 0;
        return (
          <div
            key={`${cell.x},${cell.y}`}
            className={`inventory-grid-item__cell bg-theme-paper ${canInteract ? 'inventory-grid-item__cell--interactive' : ''}`}
            style={{
              left: `${(cell.x / width) * 100}%`,
              top: `${(cell.y / height) * 100}%`,
              width: `${100 / width}%`,
              height: `${100 / height}%`,
              borderTopWidth: noTop ? 1 : 0,
              borderBottomWidth: noBottom ? 1 : 0,
              borderLeftWidth: noLeft ? 1 : 0,
              borderRightWidth: noRight ? 1 : 0,
              borderTopLeftRadius: noTop && noLeft ? 4 : 0,
              borderTopRightRadius: noTop && noRight ? 4 : 0,
              borderBottomLeftRadius: noBottom && noLeft ? 4 : 0,
              borderBottomRightRadius: noBottom && noRight ? 4 : 0,
            }}
            {...(isAnchor && canInteract ? {
              role: 'button',
              tabIndex: 0,
              'aria-label': `${item.name}. Press Enter for details.`,
              onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                event.stopPropagation();
                onActivate(item, event.currentTarget.parentElement ?? event.currentTarget);
              },
            } : { 'aria-hidden': true })}
          >
            <ShapeSliceArt item={item} cell={cell} width={width} height={height} fontSize={fontSize} />
            {quantity !== undefined && cell === lastCell && (
              <span
                className="pointer-events-none absolute bottom-0 right-0 z-10 rounded-tl bg-theme-paper/70 px-[0.2em] font-body font-semibold leading-none tabular-nums text-theme-muted"
                style={{ fontSize: 'calc(var(--grid-cell) * 0.2)' }}
              >
                ×{quantity}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function InventoryGridPopover({
  item,
  widget,
  rect,
  canInteract,
  onEdit,
  onQuantityChange,
  onPointerEnter,
  onPointerLeave,
}: {
  item: InventoryItem;
  widget: Widget;
  rect: DOMRect;
  canInteract: boolean;
  onEdit: () => void;
  onQuantityChange: (quantity: number) => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<{ left: number; top: number } | null>(null);
  const quantity = getInventoryItemQuantity(item);
  const hasDescription = Boolean(item.description?.trim());
  const visibleFields = item.fields
    .map((field, index) => ({ field, index }))
    .filter(({ field }) => !isInventoryFieldEmpty(field));

  // Sits below the item, or above it when there is no room, and never leaves the viewport.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    const left = Math.min(Math.max(POPOVER_MARGIN, rect.left + rect.width / 2 - width / 2), window.innerWidth - width - POPOVER_MARGIN);
    const below = rect.bottom + POPOVER_GAP;
    const top = below + height <= window.innerHeight - POPOVER_MARGIN
      ? below
      : Math.max(POPOVER_MARGIN, rect.top - POPOVER_GAP - height);
    setPlacement({ left: Math.max(POPOVER_MARGIN, left), top });
  }, [rect, item]);

  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      data-inventory-grid-popover="true"
      data-touch-camera-ignore="true"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onMouseDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      className="fixed max-h-[60vh] w-60 max-w-[calc(100vw-16px)] overflow-y-auto rounded-theme border-[length:var(--border-width)] border-theme-border bg-theme-paper p-2 text-theme-ink shadow-theme"
      style={{
        left: placement?.left ?? 0,
        top: placement?.top ?? 0,
        visibility: placement ? 'visible' : 'hidden',
        zIndex: 9000,
      }}
    >
      <div className="flex items-start gap-1.5">
        <ItemArt item={item} className="h-8 w-8" />
        <div className="min-w-0 flex-1">
          <p className="break-words font-heading text-xs font-bold leading-4 [overflow-wrap:anywhere]">
            <InlineFormulaText text={item.name} />
            {quantity !== undefined && <span className="ml-1 font-body font-normal text-theme-muted">×{quantity}</span>}
          </p>
        </div>
        <ItemActivation item={item} widget={widget} canInteract={canInteract} />
        {canInteract && (
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Edit ${item.name}`}
            className="widget-control flex h-6 w-6 flex-shrink-0 items-center justify-center"
          >
            <PencilIcon className="h-3 w-3" />
          </button>
        )}
      </div>
      {canInteract && quantity !== undefined && (
        <div className="mt-1.5 flex items-center gap-1.5 text-[11px]">
          <span className="text-theme-muted">Quantity</span>
          <button
            type="button"
            onClick={() => onQuantityChange(Math.max(0, quantity - 1))}
            disabled={quantity <= 0}
            aria-label={`Decrease quantity of ${item.name}`}
            className="widget-control flex h-6 w-6 items-center justify-center disabled:cursor-not-allowed disabled:opacity-35"
          >
            <MinusIcon className="h-3 w-3" />
          </button>
          <span className="min-w-[1.5rem] text-center font-bold tabular-nums">{quantity}</span>
          <button
            type="button"
            onClick={() => onQuantityChange(quantity + 1)}
            aria-label={`Increase quantity of ${item.name}`}
            className="widget-control flex h-6 w-6 items-center justify-center"
          >
            <PlusIcon className="h-3 w-3" />
          </button>
        </div>
      )}
      {visibleFields.length > 0 && (
        <dl className="mt-1.5 space-y-0.5 font-body">
          {visibleFields.map(({ field, index }) => (
            <div key={field.id} className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-[11px] leading-4">
              <dt className="min-w-0 break-words text-theme-muted [overflow-wrap:anywhere]"><InlineFormulaText text={field.name} /></dt>
              <dd className={`min-w-0 whitespace-pre-wrap break-words font-medium [overflow-wrap:anywhere] ${field.type === 'number' ? 'tabular-nums' : ''}`}>
                {field.type === 'text' || field.type === 'textarea'
                  ? <InlineDiceText text={formatFieldValue(item, index)} widget={widget} />
                  : formatFieldValue(item, index)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {hasDescription && (
        <div className="notes-rich-text__content !min-h-0 !p-0 !pt-1.5 !text-[11px]">
          <InlineDiceRichText html={item.description!} widget={widget} />
        </div>
      )}
      {visibleFields.length === 0 && !hasDescription && !item.effects?.length && (
        <p className="mt-1 text-[11px] text-theme-muted">No attributes.</p>
      )}
    </div>,
    document.body,
  );
}

function InventoryGridWidget({
  widget,
  mode,
  height,
  showFieldControls = true,
  interactive = true,
}: InventoryGridWidgetProps) {
  const updateWidgetData = useStore((state) => state.updateWidgetData);
  const saveInventoryItem = useStore((state) => state.saveInventoryItem);
  const characters = useStore((state) => state.characters);
  const activeCharacterId = useStore((state) => state.activeCharacterId);
  const activeCharacter = characters.find((character) => character.id === activeCharacterId);

  const { label, inventoryItems = [], inventoryDefaultFields = [] } = widget.data;
  const title = label || 'Inventory';
  const itemTemplates = useMemo(
    () => getWidgetItemTemplates(inventoryDefaultFields, activeCharacter, widget.data.inventoryCompendiumSectionId),
    [inventoryDefaultFields, activeCharacter, widget.data.inventoryCompendiumSectionId],
  );
  const isPrintMode = mode === 'print';
  const canInteract = interactive && !isPrintMode;
  const controlsVisible = canInteract && showFieldControls && widget.data.showFieldControls !== false;
  const size = getGridSize(widget.data);
  const encumbrance = widget.data.inventoryEncumbrance;
  const localLoad = useMemo(() => getInventoryLoad(inventoryItems), [inventoryItems]);
  const globalLoad = useMemo(() => getCharacterGlobalInventoryLoad(activeCharacter), [activeCharacter]);
  const [weightOptionsOpen, setWeightOptionsOpen] = useState(false);
  const layout = useMemo(() => layoutInventoryGrid(inventoryItems, size), [inventoryItems, size.columns, size.rows]);
  const [dialogItem, setDialogItem] = useState<InventoryItem | null | undefined>(undefined);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const { startDrag } = useInventoryItemDrag({ widget, items: inventoryItems, canInteract });
  const hideTimerRef = useRef<number | null>(null);
  const downRef = useRef<{ x: number; y: number; pointerType: string } | null>(null);
  const unbounded = height >= UNBOUNDED_HEIGHT;
  const inspectedItem = inspection ? inventoryItems.find((item) => item.id === inspection.itemId) : undefined;

  const cancelHide = useCallback(() => {
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = null;
  }, []);

  const scheduleHide = useCallback(() => {
    cancelHide();
    hideTimerRef.current = window.setTimeout(() => {
      setInspection((current) => (current?.pinned ? current : null));
    }, HIDE_DELAY_MS);
  }, [cancelHide]);

  useEffect(() => cancelHide, [cancelHide]);

  // A touch-opened popover closes on the next tap anywhere else, and whenever the view moves under it.
  useEffect(() => {
    if (!inspection) return;
    const close = () => setInspection(null);
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest('[data-inventory-grid-popover="true"], [data-inventory-grid-item="true"]')) return;
      close();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [inspection]);

  useEffect(() => {
    if (inspection && !inspectedItem) setInspection(null);
  }, [inspection, inspectedItem]);

  const inspect = (item: InventoryItem, element: HTMLElement, pinned: boolean) => {
    cancelHide();
    setInspection({ itemId: item.id, rect: element.getBoundingClientRect(), pinned });
  };

  const handleItemPointerDown = (item: InventoryItem, event: React.PointerEvent<HTMLElement>) => {
    downRef.current = { x: event.clientX, y: event.clientY, pointerType: event.pointerType };
    cancelHide();
    setInspection(null);
    startDrag(item, event);
  };

  const handleItemPointerEnter = (item: InventoryItem, event: React.PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'touch') return;
    inspect(item, event.currentTarget, false);
  };

  // A tap with a finger shows the attributes; a click with a mouse opens the editor.
  const handleItemClick = (event: React.MouseEvent<HTMLElement>) => {
    const row = (event.target as Element).closest<HTMLElement>('[data-inventory-grid-item="true"]');
    const item = inventoryItems.find((entry) => entry.id === row?.dataset.inventoryItemId);
    const down = downRef.current;
    downRef.current = null;
    if (!row || !item || !down) return;
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > TAP_SLOP_PX) return;
    if (down.pointerType === 'touch') {
      if (inspection?.itemId === item.id) setInspection(null);
      else inspect(item, row, true);
      return;
    }
    setInspection(null);
    setDialogItem(item);
  };

  useEffect(() => {
    if (!weightOptionsOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setWeightOptionsOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [weightOptionsOpen]);

  const renderLoadMeter = (props: { value: number; capacity?: number; unit: string; label: string }) => {
    const meter = <LoadMeter {...props} />;
    if (!canInteract) return meter;
    return (
      <Tooltip content="Edit weight and encumbrance options">
        <button
          type="button"
          onClick={() => setWeightOptionsOpen(true)}
          onMouseDown={(event) => event.stopPropagation()}
          aria-label={`Edit ${props.label.toLowerCase()} and encumbrance options`}
          data-touch-camera-ignore="true"
          className="block w-full min-w-0 rounded text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-theme-accent"
        >
          {meter}
        </button>
      </Tooltip>
    );
  };

  const deleteItem = (item: InventoryItem) => {
    updateWidgetData(widget.id, { inventoryItems: inventoryItems.filter((entry) => entry.id !== item.id) });
    addTimelineEvent(title, 'INVENTORY_GRID', `Removed: ${item.name}`, '➖');
    setDialogItem(undefined);
  };

  const gridStyle: CSSProperties = {
    display: 'grid',
    gridTemplateColumns: `repeat(${size.columns}, minmax(0, 1fr))`,
    gridTemplateRows: `repeat(${size.rows}, minmax(0, 1fr))`,
    containerType: 'size',
    '--grid-cell': `calc(100cqw / ${size.columns})`,
    ...(unbounded
      ? { width: '100%', aspectRatio: `${size.columns} / ${size.rows}` }
      : {
          width: `min(100%, calc(100cqh * ${size.columns} / ${size.rows}))`,
          aspectRatio: `${size.columns} / ${size.rows}`,
        }),
  } as CSSProperties;

  return (
    <div className="flex h-full min-h-0 flex-col gap-1 overflow-hidden">
      <div className={`inventory-widget__header widget-structure-header flex min-h-6 flex-shrink-0 items-center gap-2 ${controlsVisible ? 'inventory-widget__header--edit' : ''}`}>
        <div className="widget-structure-title min-w-0 flex-1 truncate">{title}</div>
        {controlsVisible && (
          <div className="widget-structure-controls ml-auto flex flex-shrink-0 items-center gap-1">
            <Tooltip content="Add inventory item">
              <button
                type="button"
                onClick={() => setDialogItem(null)}
                onMouseDown={(event) => event.stopPropagation()}
                aria-label="Add inventory item"
                className="widget-control widget-control--subtle flex h-6 w-6 items-center justify-center"
              >
                <PlusIcon className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </div>
        )}
      </div>

      {encumbrance?.enabled && (
        <div className={`grid flex-shrink-0 gap-1 px-[3px] ${encumbrance.showGlobalCounter ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
          {renderLoadMeter({ value: localLoad, capacity: encumbrance.localCapacity, unit: encumbrance.unit || 'kg', label: 'Total weight' })}
          {encumbrance.showGlobalCounter && (
            renderLoadMeter({ value: globalLoad, capacity: encumbrance.globalCapacity, unit: encumbrance.unit || 'kg', label: 'Global weight' })
          )}
        </div>
      )}

      <div
        className={`relative flex min-w-0 justify-center ${unbounded ? 'w-full flex-shrink-0' : 'min-h-0 flex-1 items-center'}`}
        style={unbounded ? undefined : { containerType: 'size' }}
        onClick={canInteract ? handleItemClick : undefined}
      >
        <div
          data-inventory-grid-drop="true"
          data-inventory-widget-id={widget.id}
          data-grid-columns={size.columns}
          data-grid-rows={size.rows}
          className="inventory-grid relative"
          style={unbounded ? gridStyle : { ...gridStyle, maxHeight: '100%' }}
        >
          {Array.from({ length: size.columns * size.rows }, (_, index) => (
            <div key={index} className="inventory-grid__cell" aria-hidden="true" />
          ))}
          {inventoryItems.map((item) => {
            const position = layout.positions.get(item.id);
            if (!position) return null;
            return (
              <InventoryGridItem
                key={item.id}
                item={item}
                position={position}
                columns={size.columns}
                rows={size.rows}
                active={inspection?.itemId === item.id}
                canInteract={canInteract}
                onPointerDown={handleItemPointerDown}
                onPointerEnter={handleItemPointerEnter}
                onPointerLeave={scheduleHide}
                onActivate={(entry, element) => inspect(entry, element, true)}
              />
            );
          })}
          <div data-inventory-grid-preview="true" className="pointer-events-none absolute inset-0" />
        </div>
      </div>

      {layout.unplaced.length > 0 && (
        <p className="flex-shrink-0 px-1 text-[10px] leading-4 text-theme-muted">
          No room on the grid for:{' '}
          {layout.unplaced.map((item, index) => (
            <span key={item.id}>
              {index > 0 && ', '}
              {canInteract
                ? <button type="button" className="underline hover:text-theme-accent" onClick={() => setDialogItem(item)}>{item.name}</button>
                : item.name}
            </span>
          ))}
        </p>
      )}

      {inspection && inspectedItem && (
        <InventoryGridPopover
          item={inspectedItem}
          widget={widget}
          rect={inspection.rect}
          canInteract={canInteract}
          onEdit={() => {
            setInspection(null);
            setDialogItem(inspectedItem);
          }}
          onPointerEnter={cancelHide}
          onPointerLeave={scheduleHide}
          onQuantityChange={(quantity) => {
            const updated = { ...inspectedItem, quantity };
            saveInventoryItem({ sourceWidgetId: widget.id, targetWidgetId: widget.id, item: updated });
            const description = describeInventoryItemChange(inspectedItem, updated);
            if (description) addTimelineEvent(title, 'INVENTORY_GRID', description, '✏️');
          }}
        />
      )}

      {dialogItem !== undefined && canInteract && (
        <InventoryItemDialog
          key={dialogItem?.id || 'new-item'}
          item={dialogItem || undefined}
          defaultFields={itemTemplates}
          allowShape
          allowAddMultiple={false}
          onClose={() => setDialogItem(undefined)}
          onSave={(item) => {
            const previousItem = inventoryItems.find((entry) => entry.id === item.id);
            saveInventoryItem({ sourceWidgetId: widget.id, targetWidgetId: widget.id, item });
            if (!previousItem) {
              const quantity = getInventoryItemQuantity(item);
              addTimelineEvent(title, 'INVENTORY_GRID', `Added: ${item.name}${quantity !== undefined ? ` (x${quantity})` : ''}`, '➕');
              return;
            }
            const description = describeInventoryItemChange(previousItem, item);
            if (description) addTimelineEvent(title, 'INVENTORY_GRID', description, '✏️');
          }}
          onDelete={dialogItem ? () => deleteItem(dialogItem) : undefined}
          onClone={dialogItem ? (item) => {
            const clone = duplicateInventoryItem(item);
            saveInventoryItem({ sourceWidgetId: widget.id, targetWidgetId: widget.id, item: clone });
            addTimelineEvent(title, 'INVENTORY_GRID', `Added: ${clone.name}`, '➕');
          } : undefined}
        />
      )}

      {weightOptionsOpen && canInteract && createPortal(
        <div
          data-touch-camera-ignore="true"
          className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/55 p-4 animate-fade-in"
          onClick={() => setWeightOptionsOpen(false)}
          onMouseDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={`inventory-grid-weight-options-title-${widget.id}`}
            className="flex max-h-[min(90vh,760px)] w-full max-w-lg flex-col overflow-hidden rounded-theme border-[length:var(--border-width)] border-theme-border bg-theme-paper text-theme-ink shadow-theme animate-modal-in"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex flex-shrink-0 items-start justify-between gap-3 border-b border-theme-border px-4 py-3">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-theme-muted">{title}</p>
                <h2 id={`inventory-grid-weight-options-title-${widget.id}`} className="mt-0.5 font-heading text-lg font-bold">
                  Weight &amp; encumbrance
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setWeightOptionsOpen(false)}
                aria-label="Close weight options"
                className="widget-control flex h-7 w-7 flex-shrink-0 items-center justify-center"
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="min-h-0 overflow-y-auto overscroll-contain p-4">
              <InventoryEditor
                widget={widget}
                updateData={(data) => updateWidgetData(widget.id, data)}
                weightOptionsOnly
              />
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

export default memo(InventoryGridWidget);
