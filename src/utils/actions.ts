import { v4 as uuidv4 } from 'uuid';
import type { ActionType, WidgetData } from '../types';

export const MAX_ACTIONS_PER_TYPE = 99;
export const ACTION_ICON_MIN_SIZE = 14;
export const ACTION_ICON_MAX_SIZE = 44;
export const ACTION_LIST_ICON_SIZE = 32;
export const ACTION_LIST_MIN_CELL_WIDTH = 96;

export const ACTION_ICON_KEYS = [
  'circle', 'diamond', 'square', 'hexagon', 'star', 'bolt', 'sword', 'shield', 'hourglass', 'heart', 'flame', 'move',
] as const;

export type ActionIconKey = typeof ACTION_ICON_KEYS[number];

export const ACTION_ICON_LABELS: Record<ActionIconKey, string> = {
  circle: 'Circle', diamond: 'Diamond', square: 'Square', hexagon: 'Hexagon', star: 'Star', bolt: 'Bolt',
  sword: 'Sword', shield: 'Shield', hourglass: 'Hourglass', heart: 'Heart', flame: 'Flame', move: 'Movement',
};

// Paths on a 24x24 grid, filled with currentColor.
export const ACTION_ICON_PATHS: Record<ActionIconKey, string> = {
  circle: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  diamond: 'M12 2 22 12 12 22 2 12z',
  square: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z',
  hexagon: 'M12 2l8.66 5v10L12 22l-8.66-5V7z',
  star: 'M12 2l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 18l-6.4 3.6 1.4-7.1-5.3-5 7.2-.9z',
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
  sword: 'M20 3h1v1l-9.5 9.5-1.5-1.5zM8.6 13.4l2 2-1.6 1.6 1.2 1.2-1.4 1.4-1.2-1.2-2.3 2.3-1.4-1.4 2.3-2.3-1.2-1.2 1.4-1.4 1.2 1.2z',
  shield: 'M12 2l8 3v6c0 5-3.4 9.3-8 11-4.6-1.7-8-6-8-11V5z',
  hourglass: 'M6 2h12v3c0 3-2.5 5-4.5 7 2 2 4.5 4 4.5 7v3H6v-3c0-3 2.5-5 4.5-7C8.5 10 6 8 6 5z',
  heart: 'M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z',
  flame: 'M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-4 3-7 1 1 2 2 2 3 1-2 1-5 1-8z',
  move: 'M3 5l8 7-8 7zm9 0l8 7-8 7z',
};

export const ACTION_COLORS = ['#2f80ed', '#27ae60', '#eb5757', '#f2994a', '#9b51e0', '#f2c94c', '#56ccf2', '#e0529c'];

export function isActionIconKey(icon: string | undefined): icon is ActionIconKey {
  return !!icon && (ACTION_ICON_KEYS as readonly string[]).includes(icon);
}

export function getActionMax(max: number | undefined): number {
  return Number.isFinite(max) ? Math.max(0, Math.min(MAX_ACTIONS_PER_TYPE, Math.round(max as number))) : 0;
}

/** Actions still available, kept between 0 and the maximum. */
export function getActionsLeft(action: Pick<ActionType, 'current' | 'max'>): number {
  const max = getActionMax(action.max);
  return Number.isFinite(action.current) ? Math.max(0, Math.min(max, Math.round(action.current))) : max;
}

export function getActionTypeName(action: Pick<ActionType, 'name'>, index: number): string {
  return action.name?.trim() || `Action ${index + 1}`;
}

export function createActionType(overrides: Partial<ActionType> = {}): ActionType {
  const max = overrides.max ?? 1;
  return { id: uuidv4(), name: '', max, current: overrides.current ?? max, icon: 'circle', ...overrides };
}

export function createDefaultActionTypes(): ActionType[] {
  return [
    createActionType({ name: 'Action', icon: 'circle', color: ACTION_COLORS[1] }),
    createActionType({ name: 'Bonus Action', icon: 'diamond', color: ACTION_COLORS[3] }),
    createActionType({ name: 'Reaction', icon: 'bolt', color: ACTION_COLORS[0] }),
  ];
}

export function restoreAllActions(actions: ActionType[]): ActionType[] {
  return actions.map((action) => ({ ...action, current: getActionMax(action.max) }));
}

export interface InitiativeRefillEvent {
  kind: 'round' | 'turn';
  /** Whose turn it is, for 'turn'. */
  name?: string;
  trackerId: string;
}

const sameName = (a: string | undefined, b: string | undefined) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/** Whether an Initiative Tracker event should refill this Actions widget. */
export function shouldAutoRefill(data: Pick<WidgetData, 'actionsAutoRefill' | 'actionsRefillOn' | 'actionsRefillTurnName' | 'actionsRefillTrackerId'>, event: InitiativeRefillEvent): boolean {
  if (data.actionsAutoRefill === false) return false;
  if (data.actionsRefillTrackerId && data.actionsRefillTrackerId !== event.trackerId) return false;
  if ((data.actionsRefillOn ?? 'round') !== event.kind) return false;
  if (event.kind === 'turn' && data.actionsRefillTurnName?.trim()) return sameName(event.name, data.actionsRefillTurnName);
  return true;
}

/** Refills the types that opted in; types driven by a formula are left alone. Returns null when nothing changes. */
export function autoRefillActions(actions: ActionType[]): ActionType[] | null {
  let changed = false;
  const next = actions.map((action) => {
    const max = getActionMax(action.max);
    if (action.autoRefill === false || action.currentFormula?.trim() || getActionsLeft(action) >= max) return action;
    changed = true;
    return { ...action, current: max };
  });
  return changed ? next : null;
}

export interface ActionsLayout {
  columns: number;
  iconSize: number;
  /** Icons per row, for each action type. */
  iconColumns: number[];
  labelHeight: number;
  gap: number;
  overflow: boolean;
}

interface LayoutOptions {
  showLabels: boolean;
  gap?: number;
}

function labelHeightFor(iconSize: number): number {
  return Math.max(12, Math.min(18, Math.round(iconSize * 0.4)));
}

// Splits n icons into evenly filled rows that fit the cell width (5 icons in rows of 3 give 3 + 2, not 4 + 1).
function balancedColumns(count: number, cellWidth: number, iconSize: number, gap: number): number {
  const fitting = Math.max(1, Math.floor((cellWidth + gap) / (iconSize + gap)));
  const rows = Math.ceil(Math.max(1, count) / fitting);
  return Math.max(1, Math.ceil(Math.max(1, count) / rows));
}

function measure(counts: number[], columns: number, width: number, iconSize: number, options: Required<LayoutOptions>) {
  const { gap, showLabels } = options;
  const cellWidth = (width - gap * (columns - 1)) / columns;
  const labelHeight = showLabels ? labelHeightFor(iconSize) + 2 : 0;
  const iconColumns = counts.map((count) => balancedColumns(count, cellWidth, iconSize, gap));
  const cellHeights = counts.map((count, index) => {
    const rows = Math.max(1, Math.ceil(count / iconColumns[index]));
    return labelHeight + rows * iconSize + (rows - 1) * gap;
  });
  let height = 0;
  const gridRows = Math.ceil(counts.length / columns);
  for (let row = 0; row < gridRows; row++) {
    height += Math.max(...cellHeights.slice(row * columns, row * columns + columns));
  }
  height += (gridRows - 1) * gap;
  const widest = Math.max(...iconColumns) * iconSize + (Math.max(...iconColumns) - 1) * gap;
  return { height, iconColumns, fitsWidth: widest <= cellWidth + 0.5, labelHeight: showLabels ? labelHeightFor(iconSize) : 0 };
}

/**
 * Layout for list view, where the height is free: icons keep a fixed size and as many types as fit share a row.
 * A type only gets its own column when its icons fit on one line and its label has room.
 */
export function getActionsListLayout(counts: number[], width: number, options: LayoutOptions): ActionsLayout {
  const resolved = { gap: options.gap ?? 6, showLabels: options.showLabels };
  const safeCounts = counts.length ? counts : [1];
  const safeWidth = Math.max(1, width);
  const widestRow = Math.max(...safeCounts) * (ACTION_LIST_ICON_SIZE + resolved.gap) - resolved.gap;
  const minCell = Math.max(widestRow, options.showLabels ? ACTION_LIST_MIN_CELL_WIDTH : 0);

  let columns = 1;
  for (let candidate = safeCounts.length; candidate > 1; candidate--) {
    if ((safeWidth - resolved.gap * (candidate - 1)) / candidate >= minCell) {
      columns = candidate;
      break;
    }
  }
  const measured = measure(safeCounts, columns, safeWidth, ACTION_LIST_ICON_SIZE, resolved);
  return { columns, iconSize: ACTION_LIST_ICON_SIZE, iconColumns: measured.iconColumns, labelHeight: measured.labelHeight, gap: resolved.gap, overflow: false };
}

/**
 * Picks how many action types sit side by side and the largest icon size that fits the widget.
 * Wide, short widgets get columns; tall, narrow ones stack the types.
 */
export function getActionsLayout(counts: number[], width: number, height: number, options: LayoutOptions): ActionsLayout {
  const resolved = { gap: options.gap ?? 6, showLabels: options.showLabels };
  const safeCounts = counts.length ? counts : [1];
  const safeWidth = Math.max(1, width);

  for (let iconSize = ACTION_ICON_MAX_SIZE; iconSize >= ACTION_ICON_MIN_SIZE; iconSize--) {
    let best: { columns: number; measured: ReturnType<typeof measure> } | null = null;
    // Prefer stacking the types: use the fewest columns that fit at this size.
    for (let columns = 1; columns <= safeCounts.length && !best; columns++) {
      const measured = measure(safeCounts, columns, safeWidth, iconSize, resolved);
      if (measured.fitsWidth && measured.height <= height) best = { columns, measured };
    }
    if (best) {
      return { columns: best.columns, iconSize, iconColumns: best.measured.iconColumns, labelHeight: best.measured.labelHeight, gap: resolved.gap, overflow: false };
    }
  }

  // Nothing fits: stack the types at the smallest size and let the widget scroll.
  const measured = measure(safeCounts, 1, safeWidth, ACTION_ICON_MIN_SIZE, resolved);
  return { columns: 1, iconSize: ACTION_ICON_MIN_SIZE, iconColumns: measured.iconColumns, labelHeight: measured.labelHeight, gap: resolved.gap, overflow: true };
}
