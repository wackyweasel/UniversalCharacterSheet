import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { InlineFormulaText } from '../InlineFormulaText';
import { createPortal } from 'react-dom';
import { Widget, PoolResource } from '../../types';
import { useStore } from '../../store/useStore';
import { addTimelineEvent } from '../../store/useTimelineStore';
import { collectLabels, isFormulaBroken } from '../../utils/formulaEngine';
import { getResourceSymbol as getSymbolForStyle, isEmojiResourceStyle, isLiteralResourceStyle } from '../../utils/resourceSymbols';
import { Tooltip } from '../Tooltip';
import { ResourceStylePicker } from '../ResourceStylePicker';
import { AddMultipleToggle, SelectionActions } from './StructureDialogControls';
import { WidgetItemColumns } from './WidgetPrimitives';
import { PoolEditor } from '../editors/PoolEditor';

interface Props {
  widget: Widget;
  mode: 'play' | 'print';
  width: number;
  height: number;
  showFieldControls?: boolean;
  interactive?: boolean;
}

// Helper to get className for a style
const getClassNameForStyle = (filled: boolean, style: string, symbolSize: string) => {
  const base = `${symbolSize} flex items-center justify-center transition-all cursor-pointer hover:scale-125`;
  if (isEmojiResourceStyle(style)) {
    return base;
  }
  if (isLiteralResourceStyle(style)) {
    return `${base} ${filled ? 'text-theme-ink' : 'opacity-30 grayscale'}`;
  }
  return `${base} ${filled ? 'text-theme-ink' : 'text-theme-muted'}`;
};

function AddResourceModal({ resourceNumber, onConfirm, onCancel }: { resourceNumber: number; onConfirm: (resource: PoolResource, keepOpen: boolean) => void; onCancel: () => void }) {
  const [name, setName] = useState(`Resource ${resourceNumber}`);
  const [amount, setAmount] = useState('5');
  const [style, setStyle] = useState('dots');
  const [addMultiple, setAddMultiple] = useState(false);

  const submit = () => {
    const boundedAmount = Math.max(1, Math.min(100, parseInt(amount, 10) || 1));
    onConfirm({ name: name.trim() || `Resource ${resourceNumber}`, current: boundedAmount, max: boundedAmount, style }, addMultiple);
    if (addMultiple) setName('');
  };

  return (
    <div
      data-touch-camera-ignore="true"
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/55 p-4"
      onClick={onCancel}
      onMouseDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="pool-add-resource-title"
        className="w-full max-w-sm rounded-button border border-theme-border bg-theme-paper p-4 text-theme-ink shadow-theme"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        onClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel();
        }}
      >
        <h3 id="pool-add-resource-title" className="font-heading text-base font-bold">Add resource</h3>
        <label className="mt-3 block text-sm font-medium" htmlFor="pool-resource-name">Name</label>
        <input
          id="pool-resource-name"
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="mt-1 h-10 w-full rounded-button border border-theme-border bg-theme-paper px-3 text-theme-ink focus:border-theme-accent focus:outline-none"
        />
        <AddMultipleToggle checked={addMultiple} onChange={setAddMultiple} />
        <label className="mt-3 block text-sm font-medium" htmlFor="pool-resource-amount">Amount</label>
        <input
          id="pool-resource-amount"
          type="number"
          min="1"
          max="100"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          className="mt-1 h-10 w-full rounded-button border border-theme-border bg-theme-paper px-3 text-center font-bold text-theme-ink focus:border-theme-accent focus:outline-none"
        />
        <div className="mt-3">
          <ResourceStylePicker value={style} onChange={setStyle} />
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="widget-control px-3 py-1.5 text-sm">Cancel</button>
          <button type="submit" className="widget-control widget-control--primary px-3 py-1.5 text-sm">Add resource</button>
        </div>
      </form>
    </div>
  );
}

function RemoveResourcesModal({ resources, onConfirm, onCancel }: { resources: PoolResource[]; onConfirm: (indexes: Set<number>) => void; onCancel: () => void }) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const canRemove = selected.size > 0 && selected.size < resources.length;

  const toggleSelection = (index: number) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  return (
    <div
      data-touch-camera-ignore="true"
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/55 p-4"
      onClick={onCancel}
      onMouseDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pool-remove-resources-title"
        className="w-full max-w-sm rounded-button border border-theme-border bg-theme-paper p-4 text-theme-ink shadow-theme"
        onClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel();
        }}
      >
        <h3 id="pool-remove-resources-title" className="font-heading text-base font-bold">Remove resources</h3>
        <p className="mt-2 text-sm text-theme-muted">Select resources to remove. At least one resource must remain.</p>
        <SelectionActions
          onCheckAll={() => setSelected(new Set(resources.slice(0, -1).map((_, index) => index)))}
          onUncheckAll={() => setSelected(new Set())}
        />
        <div className="mt-3 max-h-64 space-y-1 overflow-y-auto overscroll-contain pr-1">
          {resources.map((resource, index) => (
            <label key={index} className="flex cursor-pointer items-center gap-3 rounded-button border border-theme-border px-3 py-2 text-sm transition-colors hover:bg-theme-accent hover:text-theme-paper">
              <input
                type="checkbox"
                checked={selected.has(index)}
                onChange={() => toggleSelection(index)}
                className="h-4 w-4 flex-shrink-0 accent-theme-accent"
              />
              <span className="min-w-0 flex-1 truncate">{resource.name || `Resource ${index + 1}`}</span>
              <span className="flex-shrink-0 tabular-nums opacity-70">{resource.current}/{resource.max}</span>
            </label>
          ))}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" autoFocus onClick={onCancel} className="widget-control px-3 py-1.5 text-sm">Cancel</button>
          <button
            type="button"
            onClick={() => onConfirm(selected)}
            disabled={!canRemove}
            className="min-h-8 rounded-button border border-red-700 bg-red-600 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Remove{selected.size > 0 ? ` (${selected.size})` : ''}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PoolWidget({ widget, width, height, mode, showFieldControls = true, interactive = true }: Props) {
  const updateWidgetData = useStore((state) => state.updateWidgetData);
  const characters = useStore((state) => state.characters);
  const activeCharacterId = useStore((state) => state.activeCharacterId);
  const { 
    label, 
    maxPool = 5, 
    currentPool = 5, 
    poolStyle = 'dots',
    showPoolCount = false,
    poolResources = [],
    poolTooltip,
    poolSymbolAlignment = showPoolCount ? 'center' : 'right',
    poolSymbolGap = 6,
    fieldLabels = {},
    itemColumns,
    dynamicLayout = true,
  } = widget.data;
  const controlsVisible = showFieldControls && widget.data.showFieldControls !== false && interactive && mode !== 'print';
  const resourceInteractive = interactive && mode !== 'print';
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [showRemoveDialog, setShowRemoveDialog] = useState(false);
  const [renamingResourceIndex, setRenamingResourceIndex] = useState<number | null>(null);

  // Fixed small sizing
  const symbolSize = 'flex-shrink-0 leading-none';
  const counterClass = 'text-[11px]';
  const gapClass = 'gap-1';

  const legacyFormulas = widget.data.fieldFormulas as Record<string, string> | undefined;
  const resources: PoolResource[] = poolResources.length > 0 ? poolResources : [{
    name: 'Resource 1',
    max: maxPool,
    current: currentPool,
    style: poolStyle,
    maxLabel: fieldLabels.maxPool,
    currentLabel: fieldLabels.currentPool,
    maxFormula: legacyFormulas?.maxPool,
    currentFormula: legacyFormulas?.currentPool,
    tooltip: poolTooltip,
  }];

  const labels = useMemo(() => {
    const char = characters.find(c => c.id === activeCharacterId);
    return char ? collectLabels(char) : {};
  }, [characters, activeCharacterId]);

  const toggleResourcePoint = (resourceIndex: number, pointIndex: number) => {
    const resource = resources[resourceIndex];
    if (!resourceInteractive || resource.currentFormula) return;
    const newResources = [...resources];
    if (pointIndex < resource.current) {
      const newVal = pointIndex;
      newResources[resourceIndex] = { ...resource, current: newVal };
      updateWidgetData(widget.id, { poolResources: newResources });
      addTimelineEvent(label || 'Resource Pool', 'POOL', `${resource.name}: used (${resource.current} → ${newVal} / ${resource.max})`, '🟠');
    } else {
      const newVal = pointIndex + 1;
      newResources[resourceIndex] = { ...resource, current: newVal };
      updateWidgetData(widget.id, { poolResources: newResources });
      addTimelineEvent(label || 'Resource Pool', 'POOL', `${resource.name}: restored (${resource.current} → ${newVal} / ${resource.max})`, '🟢');
    }
  };

  const addResource = (resource: PoolResource, keepOpen: boolean) => {
    updateWidgetData(widget.id, { poolResources: [...resources, resource] });
    if (!keepOpen) setShowAddDialog(false);
    addTimelineEvent(label || 'Resource Pool', 'POOL', `Added ${resource.name}`, '➕');
  };

  const removeResources = (indexes: Set<number>) => {
    const removedNames = resources.filter((_, index) => indexes.has(index)).map((resource) => resource.name);
    const updatedResources = resources.filter((_, index) => !indexes.has(index));
    if (updatedResources.length === 0) return;
    updateWidgetData(widget.id, { poolResources: updatedResources });
    setShowRemoveDialog(false);
    addTimelineEvent(label || 'Resource Pool', 'POOL', `Removed ${removedNames.join(', ')}`, '➖');
  };

  const openRenameResource = (index: number) => {
    if (!resourceInteractive) return;
    setRenamingResourceIndex(index);
  };

  const closeRenameResource = () => {
    setRenamingResourceIndex(null);
  };

  const updateEditedResource = (data: Partial<Widget['data']>) => {
    if (renamingResourceIndex === null || !data.poolResources) return;
    const updated = [...resources];
    if (data.poolResources.length === 0) {
      if (updated.length <= 1) return;
      updated.splice(renamingResourceIndex, 1);
      closeRenameResource();
    } else {
      updated[renamingResourceIndex] = data.poolResources[0];
    }
    updateWidgetData(widget.id, { poolResources: updated });
  };

  const editingResource = renamingResourceIndex === null ? undefined : resources[renamingResourceIndex];
  const editingResourceWidget = editingResource
    ? { ...widget, data: { ...widget.data, poolResources: [editingResource] } }
    : null;

  // Calculate available height for scrollable area
  const headerHeight = controlsVisible ? 18 : label ? 16 : 0;
  const availableHeight = height - headerHeight - 8;
  const itemsRef = useRef<HTMLDivElement>(null);
  const [labelColumnWidth, setLabelColumnWidth] = useState<number | undefined>(undefined);
  // Measured pip row width and glyph width (in em) so pip size can fill the row without guessing glyph advances.
  const [pipMetrics, setPipMetrics] = useState<{ area: number; em: number } | undefined>(undefined);

  // Symbols scale with the widget: limited by the height each resource row gets and by the width left after the names.
  const rowCount = Math.max(1, resources.length);
  const rowBudget = (availableHeight - 8 * (rowCount - 1)) / rowCount;
  const widestRow = Math.max(1, ...resources.map((resource: PoolResource) => resource.max));
  const labelReserve = dynamicLayout ? Math.min(labelColumnWidth ?? 0, width * 0.4) : width * 0.4;
  const pipAreaWidth = width - 32 - labelReserve - (showPoolCount ? 48 : 0);
  const dynamicSymbolGap = 2;
  const dynamicLabelGap = 12;
  const estimatedPipWidth = (pipAreaWidth - (dynamicLayout ? dynamicLabelGap + dynamicSymbolGap : 0) - (dynamicLayout ? dynamicSymbolGap : Math.max(0, poolSymbolGap)) * (widestRow - 1)) / (widestRow * 1.4);
  const pipByWidth = dynamicLayout && pipMetrics
    ? (pipMetrics.area - 2 - dynamicLabelGap - dynamicSymbolGap * (widestRow - 1)) / (widestRow * pipMetrics.em)
    : estimatedPipWidth;
  // Symbols keep a readable minimum size and wrap onto extra lines in narrow widgets instead of shrinking further.
  const MIN_PIP_SIZE = 10;
  const pipSize = Math.floor(Math.max(MIN_PIP_SIZE, Math.min(32, rowBudget / 1.5, pipByWidth)));
  const pipStyle = { height: Math.floor(pipSize * 1.5), fontSize: pipSize };

  // In dynamic layout every resource name shares the width of the widest one (capped at 40%).
  useLayoutEffect(() => {
    const root = itemsRef.current;
    if (!dynamicLayout || !root) return;
    const measure = () => {
      let widest = 0;
      root.querySelectorAll<HTMLElement>('[data-pool-label]').forEach((element) => {
        const previousWidth = element.style.width;
        element.style.width = 'max-content';
        widest = Math.max(widest, element.offsetWidth);
        element.style.width = previousWidth;
      });
      setLabelColumnWidth(widest);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [dynamicLayout, resources, itemColumns, mode]);

  useLayoutEffect(() => {
    const root = itemsRef.current;
    if (!dynamicLayout || !root) return;
    const measure = () => {
      const pipRows = root.querySelectorAll<HTMLElement>('[data-pool-pips]');
      if (pipRows.length === 0) return;
      let em = 0;
      pipRows.forEach((row) => {
        const pip = row.firstElementChild as HTMLElement | null;
        if (!pip || pip.offsetWidth === 0) return;
        // A fixed font size prevents rounded widths from making the size oscillate.
        const sample = pip.cloneNode(true) as HTMLElement;
        Object.assign(sample.style, {
          position: 'absolute',
          left: '0',
          top: '0',
          visibility: 'hidden',
          pointerEvents: 'none',
          fontSize: '32px',
          height: '48px',
          transition: 'none',
          transform: 'none',
        });
        sample.setAttribute('aria-hidden', 'true');
        row.appendChild(sample);
        const sampleWidth = sample.offsetWidth;
        sample.remove();
        em = Math.max(em, sampleWidth / 32);
      });
      if (em === 0) return;
      const area = pipRows[0].offsetWidth;
      setPipMetrics((current) => (current && current.area === area && current.em === em ? current : { area, em }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [dynamicLayout, resources, itemColumns, mode, pipSize]);

  return (
    <div className={`flex flex-col ${gapClass} w-full h-full`}>
      {(label || controlsVisible) && (
        <div className={`widget-structure-header flex min-h-6 flex-shrink-0 items-center gap-2 ${controlsVisible ? 'pr-4' : ''}`}>
          {label && <div className="widget-structure-title min-w-0 flex-1 truncate"><InlineFormulaText text={label} /></div>}
          {controlsVisible && (
            <div className="pool-widget__controls widget-structure-controls ml-auto flex flex-shrink-0 items-center gap-1">
              <Tooltip content={resources.length > 1 ? 'Choose resources to remove' : 'At least one resource is required'}>
                <button
                  type="button"
                  onClick={() => setShowRemoveDialog(true)}
                  onMouseDown={(event) => event.stopPropagation()}
                  disabled={resources.length <= 1}
                  aria-label="Choose resources to remove"
                  className="widget-control widget-control--subtle h-6 w-6 text-sm font-bold"
                >
                  −
                </button>
              </Tooltip>
              <Tooltip content="Add resource">
                <button
                  type="button"
                  onClick={() => setShowAddDialog(true)}
                  onMouseDown={(event) => event.stopPropagation()}
                  aria-label="Add resource"
                  className="widget-control widget-control--subtle h-6 w-6 text-sm font-bold"
                >
                  +
                </button>
              </Tooltip>
            </div>
          )}
        </div>
      )}

      <div
        ref={itemsRef}
        className="flex flex-1 flex-col gap-2 overflow-y-auto pr-1"
        style={{ maxHeight: `${availableHeight}px`, scrollbarGutter: dynamicLayout ? 'stable' : undefined }}
        onWheel={(e) => {
          const el = e.currentTarget;
          if (el.scrollHeight > el.clientHeight) e.stopPropagation();
        }}
      >
          <WidgetItemColumns columns={itemColumns} rowGap={8} items={resources.map((resource: PoolResource, idx: number) => (
            <div key={idx} className={`flex gap-2 ${dynamicLayout ? 'flex-1 items-center' : 'items-start'}`}>
              {resource.name && (
                <button
                  type="button"
                  data-pool-label
                  disabled={!resourceInteractive}
                  aria-label={`Edit resource ${resource.name}`}
                  onClick={() => openRenameResource(idx)}
                  onMouseDown={(event) => event.stopPropagation()}
                  onTouchStart={(event) => event.stopPropagation()}
                  className={`flex h-6 min-w-0 flex-shrink-0 items-center border-0 bg-transparent p-0 text-left font-bold ${counterClass} text-theme-ink font-body enabled:cursor-pointer enabled:hover:underline disabled:cursor-default`}
                  style={dynamicLayout ? { width: labelColumnWidth, maxWidth: '40%' } : { maxWidth: '40%' }}
                >
                  {mode === 'play' && resource.tooltip ? (
                    <Tooltip content={resource.tooltip}><span><InlineFormulaText text={resource.name} /></span></Tooltip>
                  ) : <InlineFormulaText text={resource.name} />}
                </button>
              )}
              <div data-pool-pips className={`flex min-w-0 flex-1 flex-wrap content-start items-center ${dynamicLayout ? '' : poolSymbolAlignment === 'left' ? 'justify-start' : poolSymbolAlignment === 'center' ? 'justify-center' : 'justify-end'}`} style={dynamicLayout ? { columnGap: dynamicSymbolGap, paddingLeft: dynamicLabelGap } : { columnGap: Math.max(0, poolSymbolGap) }}>
                {Array.from({ length: resource.max }).map((_, pointIdx) => (
                  <Tooltip key={pointIdx} content={resource.currentFormula ? 'Value set by formula' : (pointIdx < resource.current ? 'Click to use' : 'Click to restore')}>
                    <button
                      onClick={() => toggleResourcePoint(idx, pointIdx)}
                      onMouseDown={(e) => e.stopPropagation()}
                      disabled={!resourceInteractive || !!resource.currentFormula}
                      aria-label={`${resource.name || 'Resource'} ${pointIdx + 1}: ${pointIdx < resource.current ? 'filled' : 'empty'}`}
                      aria-pressed={pointIdx < resource.current}
                      className={`${getClassNameForStyle(pointIdx < resource.current, resource.style, symbolSize)} ${resource.currentFormula ? '!cursor-default hover:!scale-100' : ''}`}
                      style={pipStyle}
                    >
                      <span className="grid place-items-center">
                        <span className="invisible [grid-area:1/1]" aria-hidden="true">{getSymbolForStyle(true, resource.style)}</span>
                        <span className="[grid-area:1/1]">{getSymbolForStyle(pointIdx < resource.current, resource.style)}</span>
                      </span>
                    </button>
                  </Tooltip>
                ))}
              </div>
              {showPoolCount && (
                <div className={`flex h-6 flex-shrink-0 items-center whitespace-nowrap ${counterClass} text-theme-muted font-body tabular-nums`}>
                  {resource.currentFormula && isFormulaBroken(resource.currentFormula, labels) && (
                    <span className="text-red-500 text-[9px] mr-0.5" title={`Broken formula: ${resource.currentFormula}`}>⚠</span>
                  )}
                  <strong className="text-[13px] font-bold text-theme-ink">{resource.current}</strong>/{resource.max}
                  {resource.maxFormula && isFormulaBroken(resource.maxFormula, labels) && (
                    <span className="text-red-500 text-[9px] ml-0.5" title={`Broken formula: ${resource.maxFormula}`}>⚠</span>
                  )}
                </div>
              )}
            </div>
          ))} />
      </div>

      {showAddDialog && createPortal(
        <AddResourceModal resourceNumber={resources.length + 1} onConfirm={addResource} onCancel={() => setShowAddDialog(false)} />,
        document.body
      )}
      {showRemoveDialog && createPortal(
        <RemoveResourcesModal resources={resources} onConfirm={removeResources} onCancel={() => setShowRemoveDialog(false)} />,
        document.body
      )}
      {editingResourceWidget && createPortal(
        <div
          data-touch-camera-ignore="true"
          className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/55 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeRenameResource();
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby={`pool-resource-edit-title-${widget.id}`}
            className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-theme border border-theme-border bg-theme-paper p-4 text-theme-ink shadow-theme animate-modal-in"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') closeRenameResource();
            }}
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id={`pool-resource-edit-title-${widget.id}`} className="font-heading text-lg font-bold">Edit resource</h2>
              <button type="button" onClick={closeRenameResource} className="widget-control px-3 py-1.5 text-sm">Close</button>
            </div>
            <PoolEditor
              widget={editingResourceWidget}
              updateData={updateEditedResource}
              resourceEditorOnly
              canDeleteResource={resources.length > 1}
            />
          </section>
        </div>,
        document.body,
      )}
    </div>
  );
}






