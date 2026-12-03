import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { ActionType, Widget } from '../../types';
import { useStore } from '../../store/useStore';
import { addTimelineEvent } from '../../store/useTimelineStore';
import { collectLabels, isFormulaBroken } from '../../utils/formulaEngine';
import { getActionMax, getActionsLeft, getActionsLayout, getActionsListLayout, getActionTypeName, restoreAllActions } from '../../utils/actions';
import { InlineFormulaText } from '../InlineFormulaText';
import { ResetIcon } from '../icons';
import { Tooltip } from '../Tooltip';
import { WidgetEmptyState } from './WidgetPrimitives';
import { ActionIcon } from './ActionIcon';
import './ActionsWidget.css';

interface Props {
  widget: Widget;
  mode: 'play' | 'print';
  width: number;
  height: number;
  interactive?: boolean;
  /** List view: the height is free, so the layout follows the real width instead of fitting a box. */
  fitContent?: boolean;
}

const HEADER_HEIGHT = 24;
const GRID_PADDING = 4;

export default function ActionsWidget({ widget, mode, width: boxWidth, height, interactive = true, fitContent = false }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [measuredWidth, setMeasuredWidth] = useState<number | undefined>();
  useEffect(() => {
    const root = rootRef.current;
    if (!fitContent || !root || typeof ResizeObserver === 'undefined') return;
    const update = () => setMeasuredWidth(root.clientWidth || undefined);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    return () => observer.disconnect();
  }, [fitContent]);
  const width = fitContent ? measuredWidth ?? boxWidth : boxWidth;

  const updateWidgetData = useStore((state) => state.updateWidgetData);
  const characters = useStore((state) => state.characters);
  const activeCharacterId = useStore((state) => state.activeCharacterId);
  const character = characters.find((item) => item.id === activeCharacterId);
  const labels = useMemo(() => (character ? collectLabels(character) : {}), [character]);

  const { label, actionTypes = [], actionsShowNames = true, actionsShowCounts = true, showResetButton = true, hideWidgetHeader } = widget.data;
  const isPrint = mode === 'print';
  const enabled = interactive && !isPrint && !widget.locked;
  const showReset = showResetButton && enabled;
  const showTitle = !!label && !hideWidgetHeader;
  const hasHeader = showTitle || (showReset && !hideWidgetHeader);
  const showLabels = actionsShowNames || actionsShowCounts;
  const allReady = actionTypes.every((action) => getActionsLeft(action) >= getActionMax(action.max));

  const layout = useMemo(() => {
    const counts = actionTypes.map((action) => getActionMax(action.max));
    const innerWidth = Math.max(1, width - GRID_PADDING);
    if (fitContent) return getActionsListLayout(counts, innerWidth, { showLabels });
    return getActionsLayout(counts, innerWidth, Math.max(1, height - (hasHeader ? HEADER_HEIGHT + 4 : 0) - GRID_PADDING), { showLabels });
  }, [actionTypes, width, height, hasHeader, showLabels, fitContent]);

  const setLeft = (action: ActionType, index: number, left: number) => {
    const max = getActionMax(action.max);
    const before = getActionsLeft(action);
    const next = Math.max(0, Math.min(max, left));
    if (next === before) return;
    updateWidgetData(widget.id, { actionTypes: actionTypes.map((item) => (item.id === action.id ? { ...item, current: next } : item)) });
    const name = getActionTypeName(action, index);
    addTimelineEvent(label || 'Actions', 'ACTIONS', `${name}: ${next < before ? 'used' : 'restored'} (${next} / ${max} left)`, next < before ? '🎯' : '↺');
  };

  const newTurn = () => {
    updateWidgetData(widget.id, { actionTypes: restoreAllActions(actionTypes) });
    addTimelineEvent(label || 'Actions', 'ACTIONS', 'New turn: all actions restored', '↺');
  };

  const baseLabelFont = Math.max(10, Math.min(14, layout.labelHeight - 2));
  // Shrink the label text so the longest name fits its column, and drop the counts when they no longer fit beside it.
  const cellWidth = (Math.max(1, width - GRID_PADDING) - layout.gap * (layout.columns - 1)) / layout.columns;
  const longestName = actionsShowNames ? Math.max(1, ...actionTypes.map((action, index) => getActionTypeName(action, index).length)) : 0;
  const labelFont = longestName ? Math.max(9, Math.min(baseLabelFont, cellWidth / (longestName * 0.62))) : baseLabelFont;
  const countsFit = !actionsShowNames || longestName * labelFont * 0.62 + labelFont * 3.4 <= cellWidth;
  const showCounts = actionsShowCounts && countsFit;

  return (
    <div ref={rootRef} className="actions-widget">
      {hasHeader && (
        <div className={`widget-structure-header flex min-h-6 flex-shrink-0 items-center gap-2`}>
          {showTitle && <div className="widget-structure-title min-w-0 flex-1 truncate"><InlineFormulaText text={label} /></div>}
          {showReset && (
            <div className="actions-widget__controls widget-structure-controls ml-auto flex flex-shrink-0 items-center gap-1" data-touch-camera-ignore="true">
              <Tooltip content="New turn: restore all actions">
                <button
                  type="button"
                  aria-label="New turn: restore all actions"
                  disabled={allReady}
                  className="widget-control widget-control--subtle flex h-6 w-6 items-center justify-center disabled:opacity-35"
                  onMouseDown={(event) => event.stopPropagation()}
                  onClick={newTurn}
                >
                  <ResetIcon className="h-3 w-3" />
                </button>
              </Tooltip>
            </div>
          )}
        </div>
      )}

      {actionTypes.length === 0 ? (
        <WidgetEmptyState title="No action types" hint="Add action types in the widget editor." compact />
      ) : (
        <div
          className={`actions-widget__grid${layout.overflow ? ' actions-widget__grid--overflow' : ''}`}
          style={{ gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`, gap: layout.gap } as CSSProperties}
          onWheel={(event) => {
            const element = event.currentTarget;
            if (element.scrollHeight > element.clientHeight) event.stopPropagation();
          }}
        >
          {actionTypes.map((action, index) => {
            const max = getActionMax(action.max);
            const left = getActionsLeft(action);
            const name = getActionTypeName(action, index);
            const computed = !!action.currentFormula?.trim();
            const broken = [action.currentFormula, action.maxFormula].some((formula) => formula?.trim() && isFormulaBroken(formula, labels));
            const interactiveIcons = enabled && !computed;
            const columns = layout.iconColumns[index] ?? max;
            return (
              <div key={action.id} className="actions-widget__type" data-touch-camera-ignore="true">
                {showLabels && (
                  <div className="actions-widget__label" style={{ height: layout.labelHeight, fontSize: labelFont }}>
                    {actionsShowNames && <span className="actions-widget__name">{name}</span>}
                    {showCounts && <span className="actions-widget__count">{left}/{max}</span>}
                  </div>
                )}
                <div
                  className="actions-widget__icons"
                  role="group"
                  aria-label={`${name}: ${left} of ${max} left`}
                  style={{ gridTemplateColumns: `repeat(${Math.max(1, columns)}, ${layout.iconSize}px)`, gap: layout.gap, marginTop: showLabels ? 2 : 0 }}
                >
                  {Array.from({ length: max }, (_, slot) => {
                    const used = slot >= left;
                    const title = broken ? 'A formula for this action type is broken' : computed ? 'Computed by a formula' : used ? 'Click to restore' : 'Click to use';
                    return (
                      <Tooltip key={slot} content={title}>
                        <button
                          type="button"
                          className="actions-widget__icon"
                          style={{ width: layout.iconSize, height: layout.iconSize }}
                          disabled={!interactiveIcons}
                          aria-pressed={used}
                          aria-label={`${name} ${slot + 1}: ${used ? 'used' : 'available'}`}
                          onMouseDown={(event) => event.stopPropagation()}
                          onClick={() => setLeft(action, index, used ? slot + 1 : slot)}
                        >
                          <ActionIcon icon={action.icon} color={action.color} size={Math.round(layout.iconSize * 0.86)} used={used} />
                        </button>
                      </Tooltip>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
