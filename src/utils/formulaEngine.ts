import { Character, Widget, WidgetData, NumberItem, DisplayNumber, PoolResource, InitiativeParticipant, DiceGroup, TableRow, TableColumnSettings, TableRowSettings, ToggleItem, TimedEffect, CheckboxItem, MixedField, InventoryItemField, RollTableItem } from '../types';
import { DEFAULT_MODIFIER_RANGES, getModifierForValue, SECONDARY_PRIMARY_LABEL } from './modifierRanges';
import type { CharacterVariable, DicePoolComponent, ExperienceLevel, NumericTargetCollection, NumericTargetReference, ProgressClockItem, TableMerge, TrackThreshold } from '../types';
import { getClockSegments, getClockValue } from './progressClock';
import { getActionMax, getActionsLeft } from './actions';
import { DEFAULT_VARIABLE_GROUP_NAME, getVariableGroupNames } from './variableGroups';
import { clampTrackValue, getTrackBounds, getTrackDerivedValue } from './thresholdTrack';
import { getExperienceDerivedValue, normalizeXp } from './experienceLevel';
import { getSkillDerivedValue, normalizeSkillPoints } from './skillTree';
import { getDicePoolDerivedValue, normalizeDiceCount, normalizePoolTarget } from './dicePool';
import { getCalendarLabelValues } from './calendar';
import { getSlotMaxItems } from './inventorySlots';
import { isCoveredTableCell, validateTableMerges } from './tableCells';
import { collectNumericTargets, findNumericTarget, numericTargetKey, writeNumericTarget } from './numericTargets';
import { reconcileItemEffects } from './itemEffects';
import { getWidgetEffectSources } from './widgetEffects';
import {
  extractFormulaLabelReferences,
  hasFormulaStringLiteral,
  mapOutsideFormulaStrings,
  maskFormulaStringLiterals,
  normalizeFormulaStringLiterals,
  parseFormulaStringLiteral,
  type FormulaLabels,
  type FormulaValue,
} from './formulaSyntax';

export const CUSTOM_VARIABLES_SHEET = 'Character';

/**
 * Collects all labels and their current values from a character.
 * Scans all sheets and all widgets.
 */
export function collectLabels(character: Character): FormulaLabels {
  const labels: FormulaLabels = {};
  const deferredCellFormulas: { expression: string; assign: (value: FormulaValue) => void }[] = [];

  for (const variable of character.variables ?? []) {
    if (variable.label) labels[variable.label] = getVariableLabelValue(variable);
  }

  for (const sheet of character.sheets) {
    for (const widget of sheet.widgets) {
      const data = widget.data;
      const effective = (field: string, collection: NumericTargetCollection, entryId: string) => Object.values(character.itemEffectValues ?? {}).find(({ target }) => (
        target.kind === 'widget' && target.widgetId === widget.id && target.collection === collection && target.entryId === entryId && target.field === field
      ))?.effective;

      // Collect from fieldLabels (for simple scalar fields)
      if (data.fieldLabels) {
        for (const [field, labelName] of Object.entries(data.fieldLabels)) {
          if (labelName) {
            const value = getFieldValue(data, field);
            if (value !== undefined && !isNaN(value)) {
              labels[labelName] = value;
            }
          }
        }
      }

      // Collect roll-table option weight labels
      if (data.rollTableItems) {
        for (const item of data.rollTableItems as RollTableItem[]) {
          if (item.weightLabel) labels[item.weightLabel] = item.weight ?? 0;
        }
      }

      forEachInventoryLabel(data, (labelName, value) => {
        labels[labelName] = value;
      });

      for (const slot of data.inventorySlots ?? []) {
        if (slot.maxItemsLabel) labels[slot.maxItemsLabel] = getSlotMaxItems(slot);
      }

      for (const item of data.formItems ?? []) {
        if (item.valueLabel) labels[item.valueLabel] = toTextLabelValue(item.value ?? '');
      }

      // Collect from NumberItem arrays
      if (data.numberItems) {
        for (const item of data.numberItems as NumberItem[]) {
          if (item.valueLabel) {
            labels[item.valueLabel] = item.value ?? 0;
          }
          if (item.minValueLabel) {
            labels[item.minValueLabel] = item.minValue ?? 0;
          }
          if (item.maxValueLabel) {
            labels[item.maxValueLabel] = item.maxValue ?? 0;
          }
        }
      }

      // Collect from DisplayNumber arrays
      if (data.displayNumbers) {
        for (const item of data.displayNumbers as DisplayNumber[]) {
          if (item.valueLabel) {
            labels[item.valueLabel] = item.value ?? 0;
          }
          if (item.minValueLabel) {
            labels[item.minValueLabel] = item.minValue ?? 0;
          }
          if (item.maxValueLabel) {
            labels[item.maxValueLabel] = item.maxValue ?? 0;
          }
          if (item.secondaryValueLabel) {
            labels[item.secondaryValueLabel] = item.secondaryValue ?? 0;
          }
        }
      }

      // Collect from PoolResource arrays
      for (const clock of data.clockItems ?? []) {
        if (clock.segmentsLabel) labels[clock.segmentsLabel] = effective('segments', 'clockItems', clock.id) ?? getClockSegments(clock.segments);
        if (clock.valueLabel) labels[clock.valueLabel] = effective('value', 'clockItems', clock.id) ?? getClockValue(clock.value, clock.segments);
      }

      for (const threshold of data.trackThresholds ?? []) {
        if (threshold.valueLabel) labels[threshold.valueLabel] = threshold.value;
      }

      for (const level of data.xpLevels ?? []) {
        if (level.xpLabel) labels[level.xpLabel] = level.xp;
      }

      for (const skill of data.skillNodes ?? []) {
        if (skill.unlockedLabel) labels[skill.unlockedLabel] = skill.unlocked ? 1 : 0;
      }

      for (const component of data.dicePoolComponents ?? []) {
        if (component.diceLabel) labels[component.diceLabel] = effective('dice', 'dicePoolComponents', component.id) ?? normalizeDiceCount(component.dice);
      }

      for (const action of data.actionTypes ?? []) {
        if (action.maxLabel) labels[action.maxLabel] = effective('max', 'actionTypes', action.id) ?? getActionMax(action.max);
        if (action.currentLabel) labels[action.currentLabel] = effective('current', 'actionTypes', action.id) ?? getActionsLeft(action);
      }

      if (data.poolResources) {
        for (const res of data.poolResources as PoolResource[]) {
          if (res.maxLabel) labels[res.maxLabel] = res.max ?? 0;
          if (res.currentLabel) labels[res.currentLabel] = res.current ?? 0;
        }
      }

      if (data.mixedFields) {
        for (const field of data.mixedFields as MixedField[]) {
          if (field.type === 'number') {
            if (field.valueLabel) labels[field.valueLabel] = field.value;
            if (field.minValueLabel) labels[field.minValueLabel] = field.minValue ?? 0;
            if (field.maxValueLabel) labels[field.maxValueLabel] = field.maxValue ?? 0;
          }
          if (field.type === 'progress' || field.type === 'resource') {
            if (field.currentLabel) labels[field.currentLabel] = field.current;
            if (field.type === 'progress' && field.minLabel) labels[field.minLabel] = field.min ?? 0;
            if (field.maxLabel) labels[field.maxLabel] = field.max;
          }
          if (field.type === 'switch' && field.valueLabel) {
            labels[field.valueLabel] = field.value ? 1 : 0;
          }
          if (field.type === 'menu' && field.valueLabel) {
            labels[field.valueLabel] = field.value;
          }
          if (field.type === 'text' && field.valueLabel) {
            labels[field.valueLabel] = toTextLabelValue(field.value ?? '');
          }
        }
      }

      // Collect from InitiativeParticipant arrays
      if (data.initiativePool) {
        for (const p of data.initiativePool as InitiativeParticipant[]) {
          if (p.flatBonusLabel) labels[p.flatBonusLabel] = p.flatBonus ?? 0;
        }
      }

      // Collect from DiceGroup arrays
      if (data.diceGroups) {
        for (const g of data.diceGroups as DiceGroup[]) {
          if (g.countLabel) labels[g.countLabel] = g.count ?? 0;
        }
      }

      // Collect from Table cell and generated row/column labels
      if (data.rows) {
        const merges = validateTableMerges(data).merges;
        const columnSettings = data.tableColumnSettings || [];
        const rowSettings = data.tableRowSettings || [];
        for (const [rowIndex, row] of (data.rows as TableRow[]).entries()) {
          const rowLabel = getTableRowSetting(rowSettings, rowIndex).label;
          for (const [colIndex, cell] of row.cells.entries()) {
            if (isCoveredTableCell(merges, rowIndex, colIndex)) continue;
            const value = typeof cell === 'string' ? cell : cell.value;
            const inlineFormula = value.trim().match(/^\{([^{}]+)\}$/)?.[1];
            if (inlineFormula) {
              // Whole-cell {formula} text is displayed evaluated, so its label must hold the result too.
              const assignCellLabels = (cellValue: FormulaValue) => {
                if (typeof cell !== 'string' && cell.label) labels[cell.label] = cellValue;
                const columnLabel = getTableColumnSetting(columnSettings, colIndex).label;
                if (columnLabel) labels[`${columnLabel}${rowIndex + 1}`] = cellValue;
                if (rowLabel) labels[`${rowLabel}${colIndex + 1}`] = cellValue;
              };
              deferredCellFormulas.push({ expression: inlineFormula, assign: assignCellLabels });
              continue;
            }
            const cellValue: FormulaValue | undefined = value.trim() ? toTextLabelValue(value) : undefined;
            if (typeof cell !== 'string' && cell.label) {
              if (cellValue !== undefined) labels[cell.label] = cellValue;
            }
            const columnLabel = getTableColumnSetting(columnSettings, colIndex).label;
            if (columnLabel && cellValue !== undefined) {
              labels[`${columnLabel}${rowIndex + 1}`] = cellValue;
            }
            if (rowLabel && cellValue !== undefined) {
              labels[`${rowLabel}${colIndex + 1}`] = cellValue;
            }
          }
        }
      }

      // Collect from Condition (TOGGLE_GROUP) widgets: each toggle item name is a label (1 = active, 0 = inactive)
      if (data.toggleItems) {
        for (const item of data.toggleItems as ToggleItem[]) {
          if (item.name) {
            labels[item.name] = item.active ? 1 : 0;
          }
        }
      }

      // Collect from Checklist widgets: each item name is a label (1 = checked, 0 = unchecked)
      if (data.checkboxItems) {
        for (const item of data.checkboxItems as CheckboxItem[]) {
          if (item.name) {
            labels[item.name] = item.checked ? 1 : 0;
          }
        }
      }

      // Collect from Time Tracker widgets: non-expired effects are 1, expired are 0
      if (data.timedEffects) {
        for (const effect of data.timedEffects as TimedEffect[]) {
          if (effect.name) {
            labels[effect.name] = effect.remainingSeconds > 0 ? 1 : 0;
          }
        }
      }

      if (widget.type === 'CALENDAR' && data.calendarLabels) {
        Object.assign(labels, getCalendarLabelValues(data));
      }
    }
  }

  // Resolve deferred cell formulas repeatedly so cells that depend on other cells also resolve.
  let pending = deferredCellFormulas;
  for (let pass = 0; pass < deferredCellFormulas.length && pending.length > 0; pass++) {
    const unresolved: typeof pending = [];
    for (const entry of pending) {
      const result = evaluateFormulaValue(entry.expression, labels);
      if (result === null || hasUnresolvedRefs(entry.expression, labels)) unresolved.push(entry);
      else entry.assign(result);
    }
    if (unresolved.length === pending.length) break;
    pending = unresolved;
  }

  return labels;
}

function getFieldValue(data: WidgetData, field: string): number | undefined {
  switch (field) {
    case 'minValue': return typeof data.minValue === 'number' ? data.minValue : undefined;
    case 'maxValue': return typeof data.maxValue === 'number' ? data.maxValue : undefined;
    case 'currentValue': return typeof data.currentValue === 'number' ? data.currentValue : undefined;
    case 'temporaryValue': return typeof data.temporaryValue === 'number' ? data.temporaryValue : undefined;
    case 'increment': return typeof data.increment === 'number' ? data.increment : undefined;
    case 'maxPool': return typeof data.maxPool === 'number' ? data.maxPool : undefined;
    case 'currentPool': return typeof data.currentPool === 'number' ? data.currentPool : undefined;
    case 'modifier': return typeof data.modifier === 'number' ? data.modifier : undefined;
    case 'healFlatAmount': return typeof data.healFlatAmount === 'number' ? data.healFlatAmount : undefined;
    case 'state': return typeof data.toggleState === 'boolean' ? Number(data.toggleState) : undefined;
    case 'localCapacity': return typeof data.inventoryEncumbrance?.localCapacity === 'number' ? data.inventoryEncumbrance.localCapacity : undefined;
    case 'globalCapacity': return typeof data.inventoryEncumbrance?.globalCapacity === 'number' ? data.inventoryEncumbrance.globalCapacity : undefined;
    case 'trackZone':
    case 'trackModifier': return getTrackDerivedValue(data, field);
    case 'xpLevel':
    case 'xpToNext': return getExperienceDerivedValue(data, field);
    case 'skillPointsLeft':
    case 'skillsUnlocked': return getSkillDerivedValue(data, field);
    case 'dicePoolTarget': return typeof data.dicePoolTarget === 'number' ? data.dicePoolTarget : undefined;
    case 'dicePoolSize': return getDicePoolDerivedValue(data, field);
    default: return undefined;
  }
}

function getInventoryFieldLabelValue(field: InventoryItemField): FormulaValue | undefined {
  if (!field.valueLabel) return undefined;
  if (field.type === 'text' || field.type === 'textarea') return toTextLabelValue(String(field.value ?? ''));
  if (field.type === 'checkbox') return field.value ? 1 : 0;
  const value = typeof field.value === 'number' ? field.value : Number(field.value);
  return Number.isFinite(value) ? value : 0;
}

export function getVariableLabelValue(variable: CharacterVariable): FormulaValue {
  if (typeof variable.value === 'number') return Number.isFinite(variable.value) ? variable.value : 0;
  return toTextLabelValue(String(variable.value ?? ''));
}

/** Text that is entirely a number is exposed as a number so it keeps working in arithmetic. */
function toTextLabelValue(text: string): FormulaValue {
  const trimmed = text.trim();
  const num = Number(trimmed);
  return trimmed !== '' && Number.isFinite(num) ? num : text;
}

function forEachInventoryLabel(
  data: WidgetData,
  callback: (labelName: string, value: FormulaValue, itemId: string, field: InventoryItemField) => void,
) {
  for (const item of data.inventoryItems || []) {
    for (const field of item.fields) {
      const value = getInventoryFieldLabelValue(field);
      if (value !== undefined) callback(field.valueLabel!, value, item.id, field);
    }
  }
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getTableColumnSetting(settings: (TableColumnSettings | null | undefined)[] | undefined, colIndex: number): TableColumnSettings {
  const setting = settings?.[colIndex];
  return setting && typeof setting === 'object' ? setting : {};
}

function getTableRowSetting(settings: (TableRowSettings | null | undefined)[] | undefined, rowIndex: number): TableRowSettings {
  const setting = settings?.[rowIndex];
  return setting && typeof setting === 'object' ? setting : {};
}

function getTableCellLabel(cell: TableRow['cells'][number] | undefined): string | undefined {
  return !cell || typeof cell === 'string' ? undefined : cell.label;
}

function getTableRowControlledLabels(row: TableRow, rowIndex: number, columnSettings: (TableColumnSettings | null | undefined)[], rowSetting: TableRowSettings, merges: TableMerge[] | undefined): string[] {
  const labels: string[] = [];
  if (rowSetting.label) {
    labels.push(rowSetting.label);
    row.cells.forEach((_, colIndex) => {
      if (!isCoveredTableCell(merges, rowIndex, colIndex)) labels.push(`${rowSetting.label}${colIndex + 1}`);
    });
  }

  row.cells.forEach((cell, colIndex) => {
    if (isCoveredTableCell(merges, rowIndex, colIndex)) return;
    const cellLabel = getTableCellLabel(cell);
    if (cellLabel) labels.push(cellLabel);
  });

  columnSettings.forEach((_, colIndex) => {
    if (isCoveredTableCell(merges, rowIndex, colIndex)) return;
    const columnLabel = getTableColumnSetting(columnSettings, colIndex).label;
    if (columnLabel) {
      labels.push(columnLabel, `${columnLabel}${rowIndex + 1}`);
    }
  });

  return Array.from(new Set(labels));
}

function getTableColumnControlledLabels(rows: TableRow[], colIndex: number, columnSetting: TableColumnSettings, rowSettings: (TableRowSettings | null | undefined)[], merges: TableMerge[] | undefined): string[] {
  const labels: string[] = [];
  if (columnSetting.label) {
    labels.push(columnSetting.label);
    rows.forEach((_, rowIndex) => {
      if (!isCoveredTableCell(merges, rowIndex, colIndex)) labels.push(`${columnSetting.label}${rowIndex + 1}`);
    });
  }

  rows.forEach((row, rowIndex) => {
    if (isCoveredTableCell(merges, rowIndex, colIndex)) return;
    const cellLabel = getTableCellLabel(row.cells[colIndex]);
    if (cellLabel) labels.push(cellLabel);

    const rowLabel = getTableRowSetting(rowSettings, rowIndex).label;
    if (rowLabel) {
      labels.push(rowLabel, `${rowLabel}${colIndex + 1}`);
    }
  });

  return Array.from(new Set(labels));
}

type FormulaFunctionName = 'IF' | 'SWITCH' | 'THRESHOLD' | 'VALUE' | 'SUM';

/**
 * Finds the rightmost (innermost) conditional formula function in the expression.
 */
function findInnermostFormulaFunction(expr: string): { name: FormulaFunctionName; index: number; argsStart: number } | null {
  const maskedExpr = maskFormulaStringLiterals(expr);
  if (maskedExpr === null) return null;
  const regex = /\b(IF|SWITCH|THRESHOLD|VALUE|SUM)\s*\(/gi;
  let lastMatch: { name: FormulaFunctionName; index: number; argsStart: number } | null = null;
  let match;
  while ((match = regex.exec(maskedExpr)) !== null) {
    lastMatch = { name: match[1].toUpperCase() as FormulaFunctionName, index: match.index, argsStart: match.index + match[0].length };
  }
  return lastMatch;
}

/**
 * Parses the comma-separated arguments of a function call starting right after
 * the opening parenthesis, respecting nested parentheses.
 */
function parseFunctionArguments(expr: string, startAfterParen: number): { args: string[]; argSpans: { start: number; end: number }[]; endIndex: number } | null {
  let depth = 1;
  let argStart = startAfterParen;
  let inString = false;
  let escaped = false;
  const args: string[] = [];
  const argSpans: { start: number; end: number }[] = [];
  for (let i = startAfterParen; i < expr.length; i++) {
    const ch = expr[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) {
        args.push(expr.substring(argStart, i));
        argSpans.push({ start: argStart, end: i });
        return { args, argSpans, endIndex: i };
      }
    } else if (ch === ',' && depth === 1) {
      args.push(expr.substring(argStart, i));
      argSpans.push({ start: argStart, end: i });
      argStart = i + 1;
    }
  }
  return null;
}

function parseGeneratedLabelGroupReference(arg: string): string | null {
  const match = arg.trim().match(/^@([a-zA-Z_][a-zA-Z0-9_]*)$/);
  return match ? match[1] : null;
}

function extractGeneratedLabelGroupReferencesFromExpression(expr: string): string[] {
  const refs = extractFormulaLabelReferences(expr);
  return refs ? Array.from(new Set(refs)) : [];
}

function getGeneratedLabelIndexes(labelPrefix: string, labels: FormulaLabels): number[] {
  const prefixRegex = new RegExp(`^${escapeRegex(labelPrefix)}([1-9]\\d*)$`);
  return Object.entries(labels)
    .map(([label, value]) => {
      const match = label.match(prefixRegex);
      return match && typeof value === 'number' && isFinite(value) ? parseInt(match[1], 10) : null;
    })
    .filter((index): index is number => index !== null)
    .sort((a, b) => a - b);
}

function stripGeneratedLabelGroupReferences(formula: string): string {
  const replacements: { start: number; end: number; value: string }[] = [];
  const maskedFormula = maskFormulaStringLiterals(formula);
  if (maskedFormula === null) return formula;
  const regex = /\b(THRESHOLD|VALUE|SUM)\s*\(/gi;
  let match;

  while ((match = regex.exec(maskedFormula)) !== null) {
    const functionName = match[1].toUpperCase();
    const parsed = parseFunctionArguments(formula, match.index + match[0].length);
    if (!parsed) continue;

    if (functionName === 'SUM') {
      const span = parsed.argSpans[0];
      if (!span) continue;
      const arg = parsed.args[0] || '';
      const maskedArg = maskFormulaStringLiterals(arg);
      if (maskedArg === null) continue;
      const refRegex = /@([a-zA-Z_][a-zA-Z0-9_]*)\b/g;
      let refMatch;
      while ((refMatch = refRegex.exec(maskedArg)) !== null) {
        replacements.push({
          start: span.start + refMatch.index,
          end: span.start + refMatch.index + refMatch[0].length,
          value: refMatch[1],
        });
      }
    } else {
      const argIndex = functionName === 'THRESHOLD' ? 1 : 0;
      const labelPrefix = parseGeneratedLabelGroupReference(parsed.args[argIndex] || '');
      const span = parsed.argSpans[argIndex];
      if (labelPrefix && span) {
        replacements.push({ start: span.start, end: span.end, value: labelPrefix });
      }
    }
  }

  return replacements
    .sort((a, b) => b.start - a.start)
    .reduce((result, replacement) => (
      result.substring(0, replacement.start) + replacement.value + result.substring(replacement.end)
    ), formula);
}

function collectGeneratedLabelGroupReferences(formula: string): string[] {
  const references: string[] = [];
  const maskedFormula = maskFormulaStringLiterals(formula);
  if (maskedFormula === null) return references;
  const regex = /\b(THRESHOLD|VALUE|SUM)\s*\(/gi;
  let match;

  while ((match = regex.exec(maskedFormula)) !== null) {
    const functionName = match[1].toUpperCase();
    const parsed = parseFunctionArguments(formula, match.index + match[0].length);
    if (!parsed) continue;

    if (functionName === 'SUM') {
      references.push(...extractGeneratedLabelGroupReferencesFromExpression(parsed.args[0] || ''));
    } else {
      const argIndex = functionName === 'THRESHOLD' ? 1 : 0;
      const labelPrefix = parseGeneratedLabelGroupReference(parsed.args[argIndex] || '');
      if (labelPrefix) {
        references.push(labelPrefix);
      }
    }
  }

  return Array.from(new Set(references));
}

function formulaReferencesLabel(formula: string, label: string): boolean {
  const directRefs = extractFormulaLabelReferences(formula) || [];
  if (directRefs.some((ref) => ref === label)) return true;

  return collectGeneratedLabelGroupReferences(formula).some(labelPrefix => {
    const generatedLabelRegex = new RegExp(`^${escapeRegex(labelPrefix)}[1-9]\d*$`);
    return labelPrefix === label || generatedLabelRegex.test(label);
  });
}

function formulaReferencesAnyLabel(formula: string, labels: string[]): boolean {
  return labels.some(label => formulaReferencesLabel(formula, label));
}

/** Argument spans that name a whole generated-label group: SUM(@col), VALUE(@col, i), THRESHOLD(v, @col). */
function getGeneratedLabelGroupSpans(formula: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  const maskedFormula = maskFormulaStringLiterals(formula);
  if (maskedFormula === null) return spans;
  const regex = /\b(THRESHOLD|VALUE|SUM)\s*\(/gi;
  let match;
  while ((match = regex.exec(maskedFormula)) !== null) {
    const parsed = parseFunctionArguments(formula, match.index + match[0].length);
    const span = parsed?.argSpans[match[1].toUpperCase() === 'THRESHOLD' ? 1 : 0];
    if (span) spans.push(span);
  }
  return spans;
}

/**
 * Row/column formulas run once per cell. A bare reference to another label of the same axis
 * (`@cv` in a column formula, `@other_row` in a row formula) means "that label at this cell's position",
 * i.e. `@cv3` for the cell in row 3. Group references (SUM, VALUE, THRESHOLD) and real labels keep their meaning.
 * Positions without a labelled cell read as 0, like any empty value.
 */
function bindTableAxisReferences(formula: string, labels: FormulaLabels, axisLabels: ReadonlySet<string>, position: number): string {
  if (axisLabels.size === 0) return formula;
  const maskedFormula = maskFormulaStringLiterals(formula);
  if (maskedFormula === null) return formula;
  const groupSpans = getGeneratedLabelGroupSpans(formula);
  const regex = /@([A-Za-z_][A-Za-z0-9_]*)/g;
  let result = '';
  let cursor = 0;
  let match;
  while ((match = regex.exec(maskedFormula)) !== null) {
    const name = match[1];
    if (!axisLabels.has(name) || Object.prototype.hasOwnProperty.call(labels, name)) continue;
    if (groupSpans.some(span => match!.index >= span.start && match!.index < span.end)) continue;
    const generated = `${name}${position}`;
    result += formula.slice(cursor, match.index) + (Object.prototype.hasOwnProperty.call(labels, generated) ? `@${generated}` : '0');
    cursor = match.index + match[0].length;
  }
  return result + formula.slice(cursor);
}

function getTableAxisLabels(settings: (TableColumnSettings | TableRowSettings | null | undefined)[]): Set<string> {
  const axisLabels = new Set<string>();
  for (const setting of settings) {
    if (setting && typeof setting === 'object' && setting.label) axisLabels.add(setting.label);
  }
  return axisLabels;
}

export interface TableFormulaContext {
  rows: TableRow[];
  columnSettings: (TableColumnSettings | null | undefined)[];
  rowSettings: (TableRowSettings | null | undefined)[];
  merges: TableMerge[] | undefined;
}

/**
 * Finds the formula that drives a table cell (cell, then row, then column) and its per-cell form with axis references bound.
 * With skipSelfReferences, row/column formulas that read labels they themselves generate are ignored, as the engine never runs them.
 */
function getTableCellFormula(
  table: TableFormulaContext,
  rowIndex: number,
  colIndex: number,
  labels: FormulaLabels,
  skipSelfReferences: boolean,
): { formula: string; bound: string } | null {
  const row = table.rows[rowIndex];
  if (!row) return null;
  const cell = row.cells[colIndex];
  const cellFormula = cell && typeof cell !== 'string' ? cell.formula : undefined;
  if (cellFormula) return { formula: cellFormula, bound: cellFormula };

  const rowSetting = getTableRowSetting(table.rowSettings, rowIndex);
  if (rowSetting.formula) {
    const { formula } = rowSetting;
    if (skipSelfReferences && formulaReferencesAnyLabel(formula, getTableRowControlledLabels(row, rowIndex, table.columnSettings, rowSetting, table.merges))) return null;
    return { formula, bound: bindTableAxisReferences(formula, labels, getTableAxisLabels(table.rowSettings), colIndex + 1) };
  }

  const columnSetting = getTableColumnSetting(table.columnSettings, colIndex);
  if (columnSetting.formula) {
    const { formula } = columnSetting;
    if (skipSelfReferences && formulaReferencesAnyLabel(formula, getTableColumnControlledLabels(table.rows, colIndex, columnSetting, table.rowSettings, table.merges))) return null;
    return { formula, bound: bindTableAxisReferences(formula, labels, getTableAxisLabels(table.columnSettings), rowIndex + 1) };
  }
  return null;
}

/** The formula text to evaluate for a table cell, with row/column formula references bound to the cell's own row/column. */
export function getTableCellEvaluationFormula(table: TableFormulaContext, rowIndex: number, colIndex: number, labels: FormulaLabels): string | undefined {
  return getTableCellFormula(table, rowIndex, colIndex, labels, false)?.bound;
}

function findTopLevelRangeOperator(expr: string): number | null {
  const maskedExpr = maskFormulaStringLiterals(expr);
  if (maskedExpr === null) return null;
  let depth = 0;
  for (let i = 0; i < maskedExpr.length - 1; i++) {
    const ch = maskedExpr[i];
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
    } else if (ch === '.' && expr[i + 1] === '.' && depth === 0) {
      return i;
    }
  }
  return null;
}

function findTopLevelComparison(expr: string): { index: number; operator: string } | null {
  const maskedExpr = maskFormulaStringLiterals(expr);
  if (maskedExpr === null) return null;
  let depth = 0;
  for (let index = 0; index < maskedExpr.length; index += 1) {
    const char = maskedExpr[index];
    if (char === '(') {
      depth += 1;
      continue;
    }
    if (char === ')') {
      depth -= 1;
      continue;
    }
    if (depth !== 0) continue;

    const twoCharacterOperator = maskedExpr.slice(index, index + 2);
    if (twoCharacterOperator === '<>' || twoCharacterOperator === '<=' || twoCharacterOperator === '>=') {
      return { index, operator: twoCharacterOperator };
    }
    if (char === '=' || char === '<' || char === '>') {
      return { index, operator: char };
    }
  }
  return null;
}

function unwrapFormulaParentheses(expr: string): string {
  let result = expr.trim();
  while (result.startsWith('(') && result.endsWith(')')) {
    let depth = 0;
    let closesAtEnd = true;
    for (let index = 0; index < result.length; index += 1) {
      if (result[index] === '(') depth += 1;
      if (result[index] === ')') depth -= 1;
      if (depth === 0 && index < result.length - 1) {
        closesAtEnd = false;
        break;
      }
    }
    if (!closesAtEnd) break;
    result = result.slice(1, -1).trim();
  }
  return result;
}

function formatLabelReplacement(value: FormulaValue): string {
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

const IDENTIFIER_LABEL = /^[A-Za-z0-9_]+$/;
const complexLabelReplacementCache = new WeakMap<FormulaLabels, Array<[RegExp, string]>>();

/** Labels with spaces or punctuation (e.g. checklist item names) still need a dedicated, longest-first regex. */
function getComplexLabelReplacements(labels: FormulaLabels): Array<[RegExp, string]> {
  let replacements = complexLabelReplacementCache.get(labels);
  if (!replacements) {
    replacements = Object.entries(labels)
      .filter(([label]) => !IDENTIFIER_LABEL.test(label))
      .sort((a, b) => b[0].length - a[0].length)
      .map(([label, value]) => [new RegExp(`@${escapeRegex(label)}\\b`, 'g'), formatLabelReplacement(value)]);
    complexLabelReplacementCache.set(labels, replacements);
  }
  return replacements;
}

// One lookup per @token: compiling a regex per label per formula dominated table edits on label-heavy sheets.
function replaceFormulaReferences(expr: string, labels: FormulaLabels): string | null {
  const complexReplacements = getComplexLabelReplacements(labels);
  return mapOutsideFormulaStrings(expr, (segment) => {
    let replaced = segment;
    for (const [pattern, value] of complexReplacements) {
      replaced = replaced.replace(pattern, value);
    }
    return replaced.replace(/@([A-Za-z0-9_]+)/g, (token, name: string) => {
      if (Object.prototype.hasOwnProperty.call(labels, name)) return formatLabelReplacement(labels[name]);
      return /^[A-Za-z_]/.test(name) ? '0' : token;
    });
  });
}

function formulaContainsText(expr: string, labels: FormulaLabels): boolean {
  if (hasFormulaStringLiteral(expr)) return true;
  const refs = extractFormulaLabelReferences(expr) || [];
  return refs.some((label) => typeof labels[label] === 'string');
}

function buildNumericExpression(expr: string, labels: FormulaLabels): string | null {
  if (!expr.trim() || formulaContainsText(expr, labels)) return null;
  return replaceFormulaReferences(expr, labels);
}

/** An unquoted word like `druid` used as a comparison operand is treated as text. */
function isBareTextOperand(expr: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_ '-]*$/.test(expr.trim());
}

function buildConditionOperand(expr: string, labels: FormulaLabels): string | null {
  const trimmed = expr.trim();
  const literal = parseFormulaStringLiteral(trimmed);
  if (literal !== null) return JSON.stringify(literal);
  if (isBareTextOperand(trimmed)) return JSON.stringify(trimmed);

  const referenceMatch = trimmed.match(/^@([a-zA-Z_][a-zA-Z0-9_]*)$/);
  if (referenceMatch && typeof labels[referenceMatch[1]] === 'string') {
    return JSON.stringify(labels[referenceMatch[1]]);
  }

  if (trimmed && formulaContainsText(trimmed, labels)) return replaceFormulaReferences(trimmed, labels);
  return buildNumericExpression(trimmed, labels);
}

function buildConditionExpression(condition: string, labels: FormulaLabels): string | null {
  const normalizedCondition = unwrapFormulaParentheses(condition);
  const comparison = findTopLevelComparison(normalizedCondition);
  if (!comparison) return buildNumericExpression(normalizedCondition, labels);

  const left = normalizedCondition.substring(0, comparison.index).trim();
  const right = normalizedCondition.substring(comparison.index + comparison.operator.length).trim();
  if (!left || !right) return null;

  const isTextComparison = formulaContainsText(left, labels) || formulaContainsText(right, labels)
    || isBareTextOperand(left) || isBareTextOperand(right);
  if (isTextComparison && comparison.operator !== '=' && comparison.operator !== '<>') return null;

  const leftExpression = buildConditionOperand(left, labels);
  const rightExpression = buildConditionOperand(right, labels);
  if (!leftExpression || !rightExpression) return null;

  const operator = comparison.operator === '=' ? '===' : comparison.operator === '<>' ? '!==' : comparison.operator;
  return `(${leftExpression} ${operator} ${rightExpression})`;
}

function buildSwitchCaseExpression(
  switchValue: string,
  caseValue: string,
  resultValue: string,
  fallbackValue: string,
  labels: FormulaLabels,
): string | null {
  const rangeIndex = findTopLevelRangeOperator(caseValue);
  if (rangeIndex !== null) {
    const rangeStart = caseValue.substring(0, rangeIndex).trim();
    const rangeEnd = caseValue.substring(rangeIndex + 2).trim();
    if (!rangeStart || !rangeEnd) return null;

    const switchExpression = buildNumericExpression(switchValue, labels);
    const rangeStartExpression = buildNumericExpression(rangeStart, labels);
    const rangeEndExpression = buildNumericExpression(rangeEnd, labels);
    if (!switchExpression || !rangeStartExpression || !rangeEndExpression) return null;

    const lowerBound = `min((${rangeStartExpression}), (${rangeEndExpression}))`;
    const upperBound = `max((${rangeStartExpression}), (${rangeEndExpression}))`;
    return `(((${switchExpression}) >= ${lowerBound}) ? ((${switchExpression}) <= ${upperBound}) : 0) ? ${resultValue} : ${fallbackValue}`;
  }

  const condition = buildConditionExpression(`${switchValue} = ${caseValue}`, labels);
  return condition ? `(${condition} ? ${resultValue} : ${fallbackValue})` : null;
}

function buildSwitchExpression(args: string[], labels: FormulaLabels): string | null {
  if (args.length < 3) return null;

  const switchValue = args[0].trim();
  const caseArgs = args.slice(1).map(arg => arg.trim());
  const hasDefault = caseArgs.length % 2 === 1;
  const defaultValue = hasDefault ? caseArgs[caseArgs.length - 1] : '(0 / 0)';
  const casePairs = hasDefault ? caseArgs.slice(0, -1) : caseArgs;

  if (casePairs.length < 2 || casePairs.length % 2 !== 0) return null;

  let expression = defaultValue;
  for (let i = casePairs.length - 2; i >= 0; i -= 2) {
    const caseValue = casePairs[i];
    const resultValue = casePairs[i + 1];
    const caseExpression = buildSwitchCaseExpression(switchValue, caseValue, resultValue, expression, labels);
    if (!caseExpression) return null;
    expression = `(${caseExpression})`;
  }

  return `(${expression})`;
}

function buildThresholdExpression(args: string[], labels: FormulaLabels): string | null {
  if (args.length !== 2 && args.length !== 3) return null;

  const valueExpression = args[0].trim();
  const labelPrefix = parseGeneratedLabelGroupReference(args[1]);
  const startValue = args[2]?.trim() || '0';

  if (!valueExpression || !startValue || !labelPrefix) return null;

  const prefixRegex = new RegExp(`^${escapeRegex(labelPrefix)}([1-9]\\d*)$`);
  const thresholds = Object.entries(labels)
    .map(([label, value]) => {
      const match = label.match(prefixRegex);
      return match && typeof value === 'number' ? { index: parseInt(match[1], 10), value } : null;
    })
    .filter((item): item is { index: number; value: number } => item !== null && isFinite(item.value))
    .sort((a, b) => a.index - b.index);

  if (thresholds.length === 0) return null;

  const reachedTerms = thresholds.map(({ value }) => `((${valueExpression}) >= (${value}) ? 1 : 0)`);
  return `((${startValue}) + ${reachedTerms.join(' + ')})`;
}

function buildGeneratedLabelValueExpression(args: string[], labels: FormulaLabels): string | null {
  if (args.length !== 2 && args.length !== 3) return null;

  const labelPrefix = parseGeneratedLabelGroupReference(args[0]);
  const indexExpression = args[1].trim();
  const fallbackValue = args[2]?.trim() || '(0 / 0)';

  if (!indexExpression || !fallbackValue || !labelPrefix) return null;

  const prefixRegex = new RegExp(`^${escapeRegex(labelPrefix)}([1-9]\\d*)$`);
  const values = Object.entries(labels)
    .map(([label, value]) => {
      const match = label.match(prefixRegex);
      return match && (typeof value === 'string' || isFinite(value)) ? { index: parseInt(match[1], 10), value } : null;
    })
    .filter((item): item is { index: number; value: FormulaValue } => item !== null)
    .sort((a, b) => b.index - a.index);

  if (values.length === 0) return null;

  let expression = fallbackValue;
  for (const { index, value } of values) {
    expression = `((${indexExpression}) === (${index}) ? ${typeof value === 'string' ? JSON.stringify(value) : value} : ${expression})`;
  }

  return `(${expression})`;
}

function buildGeneratedLabelSumExpression(args: string[], labels: FormulaLabels): string | null {
  if (args.length !== 1) return null;

  const sumExpression = args[0].trim();
  if (!sumExpression) return null;

  const labelPrefixes = extractGeneratedLabelGroupReferencesFromExpression(sumExpression);
  if (labelPrefixes.length === 0) return null;

  const rowIndexes = Array.from(new Set(
    labelPrefixes.flatMap(labelPrefix => getGeneratedLabelIndexes(labelPrefix, labels))
  )).sort((a, b) => a - b);

  if (rowIndexes.length === 0) return '(0)';

  const rowExpressions = rowIndexes.map(index => (
    `(${sumExpression.replace(/@([a-zA-Z_][a-zA-Z0-9_]*)\b/g, (_match, labelPrefix) => (
      typeof labels[`${labelPrefix}${index}`] === 'string' ? '0' : `@${labelPrefix}${index}`
    ))})`
  ));

  return `(${rowExpressions.join(' + ')})`;
}

/**
 * Converts Excel-style comparison operators in a condition string to JS equivalents.
 * <> → !=, standalone = → ==, <=/>=/</> kept as-is.
 */
/**
 * Processes IF(), SWITCH(), THRESHOLD(), VALUE(), and SUM() calls in an expression,
 * converting them to JavaScript expressions. Handles nesting by processing innermost calls first.
 */
function processFormulaFunctions(expr: string, labels: FormulaLabels): string | null {
  let result = expr;
  const MAX_ITERATIONS = 100;
  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    const functionMatch = findInnermostFormulaFunction(result);
    if (functionMatch === null) break;
    const parsed = parseFunctionArguments(result, functionMatch.argsStart);
    if (!parsed) return null;

    let replacement: string | null = null;
    if (functionMatch.name === 'IF') {
      if (parsed.args.length !== 3) return null;
      const condition = buildConditionExpression(parsed.args[0].trim(), labels);
      if (!condition) return null;
      const trueVal = parsed.args[1].trim();
      const falseVal = parsed.args[2].trim();
      replacement = `(${condition} ? ${trueVal} : ${falseVal})`;
    } else if (functionMatch.name === 'SWITCH') {
      replacement = buildSwitchExpression(parsed.args, labels);
    } else if (functionMatch.name === 'THRESHOLD') {
      replacement = buildThresholdExpression(parsed.args, labels);
    } else if (functionMatch.name === 'VALUE') {
      replacement = buildGeneratedLabelValueExpression(parsed.args, labels);
    } else {
      replacement = buildGeneratedLabelSumExpression(parsed.args, labels);
    }

    if (!replacement) return null;
    result = result.substring(0, functionMatch.index) + replacement + result.substring(parsed.endIndex + 1);
  }
  return result;
}

/**
 * Evaluates a formula string, replacing @label references with values.
 * Supports basic arithmetic: +, -, *, /, parentheses, floor/ceil/round/min/max/abs,
 * IF(condition, value_if_true, value_if_false) with =, <>, <, >, <=, >= comparisons,
 * and SWITCH(value, case1, result1, case2, result2, default). SWITCH cases
 * can be single values or inclusive ranges like 1..5. THRESHOLD(value, @labelPrefix, start?)
 * counts generated labels like labelPrefix1, labelPrefix2, etc. that value has reached.
 * VALUE(@labelPrefix, index, fallback?) reads a generated label value by row index.
 * SUM(@labelPrefix) sums all generated label values for a column, returning 0 when empty.
 * SUM(@qty * @weight) sums a row-wise expression across matching generated labels.
 * Returns the computed number, or null if evaluation fails.
 */
export function evaluateFormula(formula: string, labels: FormulaLabels): number | null {
  const result = evaluateFormulaValue(formula, labels);
  return typeof result === 'number' ? result : null;
}

/** Like evaluateFormula, but also returns text results. Returns null if evaluation fails. */
export function evaluateFormulaValue(formula: string, labels: FormulaLabels): FormulaValue | null {
  if (!formula || !formula.trim()) return null;

  let expr: string | null = formula.trim();

  // Process formula functions before replacing @refs so @column can be used as a generated-label group reference.
  expr = processFormulaFunctions(expr, labels);
  if (expr === null) return null;

  // Replace @label references with their values
  expr = replaceFormulaReferences(expr, labels);
  if (expr === null) return null;
  expr = normalizeFormulaStringLiterals(expr);
  if (expr === null) return null;

  // Replace floor/ceil/round with Math equivalents
  const expressionWithMathFunctions = mapOutsideFormulaStrings(expr, (segment) => segment
    .replace(/\bfloor\s*\(/g, 'Math.floor(')
    .replace(/\bceil\s*\(/g, 'Math.ceil(')
    .replace(/\bround\s*\(/g, 'Math.round(')
    .replace(/\bmin\s*\(/g, 'Math.min(')
    .replace(/\bmax\s*\(/g, 'Math.max(')
    .replace(/\babs\s*\(/g, 'Math.abs('));
  if (expressionWithMathFunctions === null) return null;
  expr = expressionWithMathFunctions;

  // Validate: only allow safe characters (digits, operators, parens, spaces, dots, commas, Math methods, and ternary/comparison operators)
  const maskedExpr = maskFormulaStringLiterals(expr);
  if (maskedExpr === null) return null;
  const safeExpr = maskedExpr
    .replace(/Math\.(floor|ceil|round|min|max|abs)/g, '') // Remove known Math methods
    .replace(/[\d\s+\-*/().,?:!=<>]/g, ''); // Remove safe characters
  if (safeExpr.length > 0) return null;

  try {
    const result = Function(`"use strict"; return (${expr})`)() as unknown;
    if (typeof result === 'string') return result;
    if (typeof result !== 'number' || !isFinite(result)) return null;
    return Math.round(result * 100) / 100; // Round to 2 decimal places
  } catch {
    return null;
  }
}

/**
 * Checks whether a formula contains @label references that don't exist in the provided labels.
 * Returns true if the formula has at least one unresolved reference.
 */
export function hasUnresolvedRefs(formula: string, labels: FormulaLabels): boolean {
  if (!formula || !formula.trim()) return false;
  const formulaWithoutGroupRefs = stripGeneratedLabelGroupReferences(formula);
  const refs = extractFormulaLabelReferences(formulaWithoutGroupRefs);
  if (!refs) return false;
  for (const ref of refs) {
    if (!(ref in labels)) return true;
  }
  return false;
}

/**
 * Checks whether a formula is broken: either has unresolved @label references
 * or is syntactically invalid (evaluateFormula returns null).
 */
export function isFormulaBroken(formula: string, labels: FormulaLabels, resultType: 'number' | 'text' = 'number'): boolean {
  if (!formula || !formula.trim()) return false;
  if (hasUnresolvedRefs(formula, labels)) return true;
  return (resultType === 'text' ? evaluateFormulaValue(formula, labels) : evaluateFormula(formula, labels)) === null;
}

function assertEffectDependencies(character: Character): void {
  const graph = buildDependencyGraph(character);
  const labels = collectLabels(character);
  const targets = collectNumericTargets(character);
  const node = (ref: NumericTargetReference) => `effect-target:${numericTargetKey(ref)}`;
  const link = (from: string, to: string[]) => { graph[from] = [...(graph[from] ?? []), ...to]; };
  for (const target of targets) {
    const key = node(target.ref);
    if (target.formula) link(key, extractFormulaRefs(target.formula, labels));
    if (target.label) link(target.label, [key]);
    if (target.ref.kind === 'widget' && target.ref.collection === 'tableCells') {
      const { widgetId } = target.ref;
      const widget = character.sheets.flatMap((sheet) => sheet.widgets).find((widget) => widget.id === widgetId);
      const row = Number(target.path[1]), column = Number(target.path[3]);
      const rowLabel = widget?.data.tableRowSettings?.[row]?.label;
      const columnLabel = widget?.data.tableColumnSettings?.[column]?.label;
      if (rowLabel) link(`${rowLabel}${column + 1}`, [key]);
      if (columnLabel) link(`${columnLabel}${row + 1}`, [key]);
    }
  }
  const automaticSources: string[] = [];
  for (const sheet of character.sheets) for (const widget of sheet.widgets) {
    if (widget.data.secondaryDisplayAutoCompute) for (const item of widget.data.displayNumbers ?? []) {
      if (item.secondaryValueLabel) link(item.secondaryValueLabel, [node({ kind: 'widget', widgetId: widget.id, collection: 'displayNumbers', entryId: item.id, field: 'value' })]);
    }
    const trackTargets = targets.filter((target) => target.ref.kind === 'widget' && target.ref.widgetId === widget.id && (
      !target.ref.collection && ['currentValue', 'minValue', 'maxValue'].includes(target.ref.field)
      || target.ref.collection === 'trackThresholds' && target.ref.field === 'value'
    )).map((target) => node(target.ref));
    if (widget.type === 'THRESHOLD_TRACK') for (const field of ['trackZone', 'trackModifier']) {
      const label = widget.data.fieldLabels?.[field];
      if (label) link(label, trackTargets);
    }
    for (const source of getWidgetEffectSources(widget)) {
      if (!source.effects.length) continue;
      const key = `effect-source:${widget.id}:${source.key}`;
      const mixedField = source.collection === 'mixedFields' ? widget.data.mixedFields?.[source.index!] : undefined;
      const formula = mixedField?.type === 'switch'
        ? mixedField.valueFormula
        : !source.collection ? widget.data.fieldFormulas?.state : undefined;
      const dependencies = source.collection === 'trackThresholds' ? trackTargets : formula ? extractFormulaRefs(formula, labels) : [];
      if (!dependencies.length) continue;
      link(key, dependencies);
      automaticSources.push(key);
      for (const effect of source.effects) if (effect.target && effect.amount !== 0) link(node(effect.target), [key]);
    }
  }
  for (const source of automaticSources) {
    const pending = [...(graph[source] ?? [])], visited = new Set<string>();
    while (pending.length) {
      const key = pending.pop()!;
      if (key === source) throw new Error('Effects and formulas cannot settle: an Effect changes a value used to determine its own activation.');
      if (visited.has(key)) continue;
      visited.add(key);
      pending.push(...(graph[key] ?? []));
    }
  }
}

/**
 * Resolves formulas and Effects together, exposing final values to dependent formulas.
 * Returns null when unchanged, otherwise includes changes for timeline logging.
 * Effects settle within 100 passes or throw for a dependency loop; ordinary formulas retain two passes.
 */
export function resolveCharacterFormulas(character: Character): (Character & { _formulaChanges: FormulaChange[] }) | null {
  let current = character;
  let anyChanges = false;
  const allChanges: FormulaChange[] = [];
  const hasEffects = character.sheets.some((sheet) => sheet.widgets.some((widget) => (
    getWidgetEffectSources(widget).some((source) => source.effects.length > 0)
  ))) || Object.keys(character.itemEffectValues ?? {}).length > 0;
  const seen = new Set<string>();
  const maxPasses = hasEffects ? 100 : 2;
  if (hasEffects) assertEffectDependencies(character);

  for (let pass = 0; pass < maxPasses; pass++) {
    const before = current;
    const fingerprint = hasEffects ? JSON.stringify(current) : '';
    if (hasEffects && seen.has(fingerprint)) throw new Error('Effects and formulas cannot settle: a circular dependency changes an Effect source or target.');
    if (hasEffects) seen.add(fingerprint);
    const labels = collectLabels(current);
    const formulaTargets = hasEffects ? collectNumericTargets(current).filter((target) => (
      target.formula && !target.problem && current.itemEffectValues?.[numericTargetKey(target.ref)]
    )) : [];
    // Formulas read final labels but write their raw results, not yesterday's adjusted values.
    for (const target of formulaTargets) {
      current = writeNumericTarget(current, target.ref, current.itemEffectValues![numericTargetKey(target.ref)].base);
    }
    let passChanged = false;

    const updatedSheets = current.sheets.map(sheet => {
      const updatedWidgets = sheet.widgets.map(widget => {
        const result = resolveWidgetFormulas(widget, labels, current.itemEffectValues);
        if (result) {
          passChanged = true;
          return result;
        }
        return widget;
      });
      return passChanged ? { ...sheet, widgets: updatedWidgets } : sheet;
    });

    let variablesChanged = false;
    const updatedVariables = current.variables?.map(variable => {
      if (!variable.formula?.trim()) return variable;
      const computed = evaluateFormulaValue(variable.formula, labels);
      if (computed === null || computed === variable.value) return variable;
      variablesChanged = true;
      return { ...variable, value: computed };
    });

    if (passChanged || variablesChanged) {
      current = {
        ...current,
        sheets: passChanged ? updatedSheets : current.sheets,
        ...(variablesChanged ? { variables: updatedVariables } : {}),
      };
    }
    if (formulaTargets.length) {
      const states = { ...current.itemEffectValues };
      for (const target of formulaTargets) {
        const key = numericTargetKey(target.ref);
        const resolved = findNumericTarget(current, target.ref);
        if (resolved) states[key] = { target: target.ref, base: resolved.value, effective: resolved.value };
      }
      current = { ...current, itemEffectValues: states };
    }
    if (hasEffects) current = reconcileItemEffects(undefined, current);
    const stable = hasEffects ? JSON.stringify(current) === fingerprint : !passChanged && !variablesChanged;
    if (stable) {
      current = before;
      break;
    }
    anyChanges = true;
    for (const [sheetIndex, sheet] of current.sheets.entries()) {
      for (const [widgetIndex, widget] of sheet.widgets.entries()) {
        allChanges.push(...detectFormulaChanges(before.sheets[sheetIndex].widgets[widgetIndex], widget, sheet.name));
      }
    }
    for (const [index, variable] of (current.variables ?? []).entries()) {
      const old = before.variables?.[index];
      if (old && variable.formula && old.value !== variable.value) allChanges.push({
        widgetLabel: 'Standalone labels', fieldName: `@${variable.label}`,
        oldValue: old.value, newValue: variable.value, formula: variable.formula, sheetName: '',
      });
    }
    if (hasEffects && pass === maxPasses - 1) throw new Error('Effects and formulas cannot settle: too many dependent changes.');
  }

  return anyChanges ? { ...current, _formulaChanges: allChanges } : null;
}

export interface FormulaChange {
  widgetLabel: string;
  fieldName: string;
  oldValue: FormulaValue;
  newValue: FormulaValue;
  formula: string;
  sheetName: string;
}

function detectFormulaChanges(oldWidget: Widget, newWidget: Widget, sheetName: string): FormulaChange[] {
  const changes: FormulaChange[] = [];
  const widgetLabel = oldWidget.data.label || oldWidget.type;

  // Check field-level formulas
  if (oldWidget.data.fieldFormulas) {
    for (const [field, formula] of Object.entries(oldWidget.data.fieldFormulas)) {
      if (formula) {
        const oldVal = getFieldValue(oldWidget.data, field);
        const newVal = getFieldValue(newWidget.data, field);
        if (oldVal !== undefined && newVal !== undefined && oldVal !== newVal) {
          changes.push({ widgetLabel, fieldName: field, oldValue: oldVal, newValue: newVal, formula, sheetName });
        }
      }
    }
  }

  // Check array item formula changes
  const checkArrayChanges = (
    oldItems: any[] | undefined,
    newItems: any[] | undefined,
    valueField: string,
    formulaField: string,
    nameField: string
  ) => {
    if (!oldItems || !newItems) return;
    for (let i = 0; i < Math.min(oldItems.length, newItems.length); i++) {
      if (newItems[i][formulaField] && oldItems[i][valueField] !== newItems[i][valueField]) {
        changes.push({
          widgetLabel,
          fieldName: `${oldItems[i][nameField] || `item ${i}`}`,
          oldValue: oldItems[i][valueField],
          newValue: newItems[i][valueField],
          formula: newItems[i][formulaField],
          sheetName
        });
      }
    }
  };

  checkArrayChanges(oldWidget.data.numberItems, newWidget.data.numberItems, 'value', 'valueFormula', 'name');
  checkArrayChanges(oldWidget.data.inventorySlots, newWidget.data.inventorySlots, 'maxItems', 'maxItemsFormula', 'name');
  checkArrayChanges(oldWidget.data.clockItems, newWidget.data.clockItems, 'segments', 'segmentsFormula', 'name');
  checkArrayChanges(oldWidget.data.clockItems, newWidget.data.clockItems, 'value', 'valueFormula', 'name');
  checkArrayChanges(oldWidget.data.trackThresholds, newWidget.data.trackThresholds, 'value', 'valueFormula', 'name');
  checkArrayChanges(oldWidget.data.xpLevels, newWidget.data.xpLevels, 'xp', 'xpFormula', 'name');
  checkArrayChanges(oldWidget.data.dicePoolComponents, newWidget.data.dicePoolComponents, 'dice', 'diceFormula', 'name');
  checkArrayChanges(oldWidget.data.numberItems, newWidget.data.numberItems, 'minValue', 'minValueFormula', 'name');
  checkArrayChanges(oldWidget.data.numberItems, newWidget.data.numberItems, 'maxValue', 'maxValueFormula', 'name');
  checkArrayChanges(oldWidget.data.displayNumbers, newWidget.data.displayNumbers, 'value', 'valueFormula', 'label');
  checkArrayChanges(oldWidget.data.displayNumbers, newWidget.data.displayNumbers, 'minValue', 'minValueFormula', 'label');
  checkArrayChanges(oldWidget.data.displayNumbers, newWidget.data.displayNumbers, 'maxValue', 'maxValueFormula', 'label');
  checkArrayChanges(oldWidget.data.displayNumbers, newWidget.data.displayNumbers, 'secondaryValue', 'secondaryValueFormula', 'label');
  checkArrayChanges(oldWidget.data.diceGroups, newWidget.data.diceGroups, 'count', 'countFormula', 'customDiceName');
  checkArrayChanges(oldWidget.data.rollTableItems, newWidget.data.rollTableItems, 'weight', 'weightFormula', 'text');
  checkArrayChanges(oldWidget.data.mixedFields, newWidget.data.mixedFields, 'value', 'valueFormula', 'name');
  checkArrayChanges(oldWidget.data.mixedFields, newWidget.data.mixedFields, 'minValue', 'minValueFormula', 'name');
  checkArrayChanges(oldWidget.data.mixedFields, newWidget.data.mixedFields, 'maxValue', 'maxValueFormula', 'name');
  checkArrayChanges(oldWidget.data.mixedFields, newWidget.data.mixedFields, 'current', 'currentFormula', 'name');
  checkArrayChanges(oldWidget.data.mixedFields, newWidget.data.mixedFields, 'max', 'maxFormula', 'name');

  checkArrayChanges(oldWidget.data.actionTypes, newWidget.data.actionTypes, 'max', 'maxFormula', 'name');
  checkArrayChanges(oldWidget.data.actionTypes, newWidget.data.actionTypes, 'current', 'currentFormula', 'name');

  // Pool resources: check max and current separately
  if (oldWidget.data.poolResources && newWidget.data.poolResources) {
    for (let i = 0; i < Math.min(oldWidget.data.poolResources.length, newWidget.data.poolResources.length); i++) {
      const oldRes = oldWidget.data.poolResources[i] as PoolResource;
      const newRes = newWidget.data.poolResources[i] as PoolResource;
      if (newRes.maxFormula && oldRes.max !== newRes.max) {
        changes.push({ widgetLabel, fieldName: `${oldRes.name} max`, oldValue: oldRes.max, newValue: newRes.max, formula: newRes.maxFormula, sheetName });
      }
      if (newRes.currentFormula && oldRes.current !== newRes.current) {
        changes.push({ widgetLabel, fieldName: `${oldRes.name} current`, oldValue: oldRes.current, newValue: newRes.current, formula: newRes.currentFormula, sheetName });
      }
    }
  }

  // Initiative participants
  if (oldWidget.data.initiativePool && newWidget.data.initiativePool) {
    for (let i = 0; i < Math.min(oldWidget.data.initiativePool.length, newWidget.data.initiativePool.length); i++) {
      const oldP = oldWidget.data.initiativePool[i] as InitiativeParticipant;
      const newP = newWidget.data.initiativePool[i] as InitiativeParticipant;
      if (newP.flatBonusFormula && oldP.flatBonus !== newP.flatBonus) {
        changes.push({ widgetLabel, fieldName: `${oldP.name} bonus`, oldValue: oldP.flatBonus, newValue: newP.flatBonus, formula: newP.flatBonusFormula, sheetName });
      }
    }
  }

  // Table cell and generated row/column formula changes
  if (oldWidget.data.rows && newWidget.data.rows) {
    const merges = validateTableMerges(newWidget.data).merges;
    const oldRows = oldWidget.data.rows as TableRow[];
    const newRows = newWidget.data.rows as TableRow[];
    const table: TableFormulaContext = {
      rows: newRows, merges,
      columnSettings: newWidget.data.tableColumnSettings || [],
      rowSettings: newWidget.data.tableRowSettings || [],
    };
    for (let r = 0; r < Math.min(oldRows.length, newRows.length); r++) {
      for (let c = 0; c < Math.min(oldRows[r].cells.length, newRows[r].cells.length); c++) {
        if (isCoveredTableCell(merges, r, c)) continue;
        const oldCell = oldRows[r].cells[c];
        const newCell = newRows[r].cells[c];
        const formula = getTableCellFormula(table, r, c, {}, true)?.formula;
        if (formula) {
          const oldVal = toTextLabelValue(typeof oldCell === 'string' ? oldCell : oldCell.value);
          const newVal = toTextLabelValue(typeof newCell === 'string' ? newCell : newCell.value);
          if (oldVal !== newVal && String(newVal).trim() !== '') {
            changes.push({ widgetLabel, fieldName: `cell[${r},${c}]`, oldValue: oldVal, newValue: newVal, formula, sheetName });
          }
        }
      }
    }
  }

  return changes;
}

/**
 * Resolves formulas in a single widget. Returns the updated widget or null if unchanged.
 */
function resolveWidgetFormulas(widget: Widget, labels: FormulaLabels, effectValues?: Character['itemEffectValues']): Widget | null {
  let changed = false;
  const updates: Partial<WidgetData> = {};
  const effectState = (field: string, collection?: string, entryId?: string) => Object.values(effectValues ?? {}).find(({ target }) => (
    target.kind === 'widget' && target.widgetId === widget.id && target.field === field
    && target.collection === collection && target.entryId === entryId
  ));
  const controlled = (field: string, collection?: string, entryId?: string) => !!effectState(field, collection, entryId);
  const effective = (field: string, value: number | undefined, collection?: string, entryId?: string) => effectState(field, collection, entryId)?.effective ?? value;

  // Resolve field-level formulas
  if (widget.data.fieldFormulas) {
    for (const [field, formula] of Object.entries(widget.data.fieldFormulas)) {
      if (formula) {
        const computed = evaluateFormula(formula, labels);
        if (computed !== null) {
          const clampsCurrentValue = field === 'currentValue' && (
            (widget.type === 'PROGRESS_BAR' && !widget.data.allowOutOfRange)
            || widget.type === 'THRESHOLD_TRACK'
            || widget.type === 'XP_LEVEL'
            || widget.type === 'SKILL_TREE'
          );
          if (clampsCurrentValue) {
            updates.currentValue = computed;
            if (controlled(field) && computed !== getFieldValue(widget.data, field)) changed = true;
            continue;
          }

          const currentVal = getFieldValue(widget.data, field);
          const resolvedValue = controlled(field) || controlled(`inventoryEncumbrance.${field}`) ? computed
            : field === 'localCapacity' || field === 'globalCapacity' || field === 'temporaryValue'
            ? Math.max(0, computed)
            : field === 'dicePoolTarget'
              ? normalizePoolTarget(computed)
              : field === 'state'
              ? Number(computed !== 0)
              : computed;
          if (currentVal !== resolvedValue) {
            changed = true;
            switch (field) {
              case 'maxValue': updates.maxValue = resolvedValue; break;
              case 'minValue': updates.minValue = resolvedValue; break;
              case 'currentValue': updates.currentValue = resolvedValue; break;
              case 'temporaryValue': updates.temporaryValue = resolvedValue; break;
              case 'increment': updates.increment = resolvedValue; break;
              case 'maxPool': updates.maxPool = resolvedValue; break;
              case 'currentPool': updates.currentPool = resolvedValue; break;
              case 'modifier': updates.modifier = resolvedValue; break;
              case 'healFlatAmount': updates.healFlatAmount = resolvedValue; break;
              case 'dicePoolTarget': updates.dicePoolTarget = resolvedValue; break;
              case 'state': updates.toggleState = resolvedValue === 1; break;
              case 'localCapacity':
              case 'globalCapacity':
                if (widget.data.inventoryEncumbrance) {
                  updates.inventoryEncumbrance = {
                    ...widget.data.inventoryEncumbrance,
                    ...updates.inventoryEncumbrance,
                    [field]: resolvedValue,
                  };
                }
                break;
            }
          }
        }
      }
    }
  }

  // Resolve roll-table option weight formulas
  if (widget.data.rollTableItems) {
    let itemsChanged = false;
    const updatedItems = (widget.data.rollTableItems as RollTableItem[]).map((item) => {
      if (!item.weightFormula) return item;
      const computed = evaluateFormula(item.weightFormula, labels);
      if (computed === null) return item;

      const resolvedWeight = controlled('weight', 'rollTableItems', item.id) ? computed : Math.max(0, computed);
      if (resolvedWeight === item.weight) return item;

      itemsChanged = true;
      return { ...item, weight: resolvedWeight };
    });

    if (itemsChanged) {
      changed = true;
      updates.rollTableItems = updatedItems;
    }
  }

  if (widget.data.inventorySlots?.some((slot) => slot.maxItemsFormula)) {
    let slotsChanged = false;
    const updatedSlots = widget.data.inventorySlots.map((slot) => {
      if (!slot.maxItemsFormula) return slot;
      const computed = evaluateFormula(slot.maxItemsFormula, labels);
      if (computed === null) return slot;

      const resolvedMax = controlled('maxItems', 'inventorySlots', slot.id) ? computed : Math.max(1, Math.floor(computed));
      if (resolvedMax === slot.maxItems) return slot;

      slotsChanged = true;
      return { ...slot, maxItems: resolvedMax };
    });

    if (slotsChanged) {
      changed = true;
      updates.inventorySlots = updatedSlots;
    }
  }

  if (widget.type === 'PROGRESS_BAR' && !widget.data.allowOutOfRange) {
    const maxValue = effective('maxValue', updates.maxValue ?? widget.data.maxValue) ?? 100;
    const minValue = Math.min(maxValue, effective('minValue', updates.minValue ?? widget.data.minValue) ?? 0);
    if (!controlled('minValue') && widget.data.minValue !== minValue) {
      changed = true;
      updates.minValue = minValue;
    }
    const originalCurrentValue = widget.data.currentValue ?? minValue;
    const currentValue = updates.currentValue ?? originalCurrentValue;
    const clampedValue = Math.max(minValue, Math.min(maxValue, currentValue));
    if (!controlled('currentValue') && originalCurrentValue !== clampedValue) {
      changed = true;
      updates.currentValue = clampedValue;
    }
  }

  if (widget.type === 'THRESHOLD_TRACK') {
    const { min, max } = getTrackBounds({
      minValue: effective('minValue', updates.minValue ?? widget.data.minValue),
      maxValue: effective('maxValue', updates.maxValue ?? widget.data.maxValue),
    });
    const originalValue = widget.data.currentValue;
    const nextValue = updates.currentValue ?? originalValue;
    if (nextValue !== undefined) {
      const clampedValue = clampTrackValue(nextValue, min, max);
      if (!controlled('currentValue') && clampedValue !== originalValue) {
        changed = true;
        updates.currentValue = clampedValue;
      }
    }
  }

  if (widget.type === 'XP_LEVEL') {
    const originalValue = widget.data.currentValue;
    const nextValue = updates.currentValue ?? originalValue;
    if (nextValue !== undefined) {
      const normalizedValue = normalizeXp(nextValue);
      if (!controlled('currentValue') && normalizedValue !== originalValue) {
        changed = true;
        updates.currentValue = normalizedValue;
      }
    }
  }

  if (widget.type === 'SKILL_TREE') {
    const originalValue = widget.data.currentValue;
    const nextValue = updates.currentValue ?? originalValue;
    if (nextValue !== undefined) {
      const normalizedValue = normalizeSkillPoints(nextValue);
      if (!controlled('currentValue') && normalizedValue !== originalValue) {
        changed = true;
        updates.currentValue = normalizedValue;
      }
    }
  }

  // Resolve NumberItem formulas
  if (widget.data.numberItems) {
    let itemsChanged = false;
    const updatedItems = (widget.data.numberItems as NumberItem[]).map(item => {
      let updatedItem = item;
      if (item.minValueFormula) {
        const computed = evaluateFormula(item.minValueFormula, labels);
        if (computed !== null && computed !== item.minValue) {
          updatedItem = { ...updatedItem, minValue: computed };
        }
      }
      if (item.maxValueFormula) {
        const computed = evaluateFormula(item.maxValueFormula, labels);
        if (computed !== null && computed !== item.maxValue) {
          updatedItem = { ...updatedItem, maxValue: computed };
        }
      }
      if (item.valueFormula) {
        const computed = evaluateFormula(item.valueFormula, labels);
        if (computed !== null && computed !== item.value) {
          updatedItem = { ...updatedItem, value: computed };
        }
      }
      const minValue = effective('minValue', updatedItem.minValue, 'numberItems', item.id);
      const maxValue = effective('maxValue', updatedItem.maxValue, 'numberItems', item.id);
      if (!controlled('value', 'numberItems', item.id) && (minValue === undefined || maxValue === undefined || minValue <= maxValue)) {
        const clampedValue = Math.max(minValue ?? -Infinity, Math.min(maxValue ?? Infinity, updatedItem.value));
        if (clampedValue !== updatedItem.value) {
          updatedItem = { ...updatedItem, value: clampedValue };
        }
      }
      if (updatedItem !== item) {
        itemsChanged = true;
        return updatedItem;
      }
      return item;
    });
    if (itemsChanged) {
      changed = true;
      updates.numberItems = updatedItems;
    }
  }

  // Resolve DisplayNumber formulas
  if (widget.data.displayNumbers) {
    let itemsChanged = false;
    const updatedItems = (widget.data.displayNumbers as DisplayNumber[]).map(item => {
      let updatedItem = item;
      if (item.minValueFormula) {
        const computed = evaluateFormula(item.minValueFormula, labels);
        if (computed !== null && computed !== item.minValue) {
          updatedItem = { ...updatedItem, minValue: computed };
        }
      }
      if (item.maxValueFormula) {
        const computed = evaluateFormula(item.maxValueFormula, labels);
        if (computed !== null && computed !== item.maxValue) {
          updatedItem = { ...updatedItem, maxValue: computed };
        }
      }
      if (item.valueFormula) {
        const computed = evaluateFormula(item.valueFormula, labels);
        if (computed !== null && computed !== item.value) {
          updatedItem = { ...updatedItem, value: computed };
        }
      }
      if (item.secondaryValueFormula && !widget.data.secondaryDisplayAutoCompute) {
        const computed = evaluateFormula(item.secondaryValueFormula, labels);
        if (computed !== null && computed !== item.secondaryValue) {
          updatedItem = { ...updatedItem, secondaryValue: computed };
        }
      }
      if (widget.data.secondaryDisplayAutoCompute) {
        const primary = item.valueFormula ? effectState('value', 'displayNumbers', item.id)?.effective ?? updatedItem.value : updatedItem.value;
        const modifier = widget.data.secondaryDisplayAutoMode === 'formula'
          ? evaluateFormula(widget.data.secondaryDisplayFormula ?? '', { ...labels, [SECONDARY_PRIMARY_LABEL]: primary }) ?? 0
          : getModifierForValue(primary, widget.data.secondaryDisplayModifierRanges ?? DEFAULT_MODIFIER_RANGES) ?? 0;
        if (modifier !== item.secondaryValue) {
          updatedItem = { ...updatedItem, secondaryValue: modifier };
        }
      }
      const minValue = effective('minValue', updatedItem.minValue, 'displayNumbers', item.id);
      const maxValue = effective('maxValue', updatedItem.maxValue, 'displayNumbers', item.id);
      if (!controlled('value', 'displayNumbers', item.id) && (minValue === undefined || maxValue === undefined || minValue <= maxValue)) {
        const clampedValue = Math.max(minValue ?? -Infinity, Math.min(maxValue ?? Infinity, updatedItem.value));
        if (clampedValue !== updatedItem.value) {
          updatedItem = { ...updatedItem, value: clampedValue };
        }
      }
      if (updatedItem !== item) {
        itemsChanged = true;
        return updatedItem;
      }
      return item;
    });
    if (itemsChanged) {
      changed = true;
      updates.displayNumbers = updatedItems;
    }
  }

  if (widget.data.clockItems) {
    const clockItems = widget.data.clockItems.map((clock) => resolveProgressClockFormulas(clock, labels, {
      value: controlled('value', 'clockItems', clock.id), segments: controlled('segments', 'clockItems', clock.id),
      segmentLimit: effectState('segments', 'clockItems', clock.id)?.effective,
    }));
    if (clockItems.some((clock, index) => clock !== widget.data.clockItems![index])) {
      changed = true;
      updates.clockItems = clockItems;
    }
  }

  if (widget.data.trackThresholds) {
    const trackThresholds = widget.data.trackThresholds.map((threshold) => {
      if (threshold.valueFormula && controlled('value', 'trackThresholds', threshold.id)) {
        const value = evaluateFormula(threshold.valueFormula, labels);
        return value === null || value === threshold.value ? threshold : { ...threshold, value };
      }
      return resolveTrackThresholdFormulas(threshold, labels);
    });
    if (trackThresholds.some((threshold, index) => threshold !== widget.data.trackThresholds![index])) {
      changed = true;
      updates.trackThresholds = trackThresholds;
    }
  }

  if (widget.data.xpLevels) {
    const xpLevels = widget.data.xpLevels.map((level) => {
      if (level.xpFormula && controlled('xp', 'xpLevels', level.id)) {
        const xp = evaluateFormula(level.xpFormula, labels);
        return xp === null || xp === level.xp ? level : { ...level, xp };
      }
      return resolveExperienceLevelFormulas(level, labels);
    });
    if (xpLevels.some((level, index) => level !== widget.data.xpLevels![index])) {
      changed = true;
      updates.xpLevels = xpLevels;
    }
  }

  if (widget.data.dicePoolComponents) {
    const dicePoolComponents = widget.data.dicePoolComponents.map((component) => {
      if (component.diceFormula && controlled('dice', 'dicePoolComponents', component.id)) {
        const dice = evaluateFormula(component.diceFormula, labels);
        return dice === null || dice === component.dice ? component : { ...component, dice };
      }
      return resolveDicePoolComponentFormulas(component, labels);
    });
    if (dicePoolComponents.some((component, index) => component !== widget.data.dicePoolComponents![index])) {
      changed = true;
      updates.dicePoolComponents = dicePoolComponents;
    }
  }

  if (widget.data.actionTypes) {
    const actionTypes = widget.data.actionTypes.map((action) => {
      let next = action;
      for (const field of ['max', 'current'] as const) {
        const formula = action[`${field}Formula`];
        if (!formula) continue;
        const computed = evaluateFormula(formula, labels);
        if (computed === null) continue;
        const value = controlled(field, 'actionTypes', action.id) ? computed
          : field === 'max' ? getActionMax(computed) : getActionsLeft({ max: getActionMax(next.max), current: computed });
        if (value !== next[field]) next = { ...next, [field]: value };
      }
      return next;
    });
    if (actionTypes.some((action, index) => action !== widget.data.actionTypes![index])) {
      changed = true;
      updates.actionTypes = actionTypes;
    }
  }

  // Resolve PoolResource formulas
  if (widget.data.poolResources) {
    let itemsChanged = false;
    const updatedItems = (widget.data.poolResources as PoolResource[]).map(res => {
      let r = res;
      if (res.maxFormula) {
        const computed = evaluateFormula(res.maxFormula, labels);
        if (computed !== null && computed !== res.max) {
          itemsChanged = true;
          r = { ...r, max: computed };
        }
      }
      if (res.currentFormula) {
        const computed = evaluateFormula(res.currentFormula, labels);
        if (computed !== null && computed !== res.current) {
          itemsChanged = true;
          r = { ...r, current: computed };
        }
      }
      return r;
    });
    if (itemsChanged) {
      changed = true;
      updates.poolResources = updatedItems;
    }
  }

  if (widget.data.mixedFields) {
    let fieldsChanged = false;
    const updatedFields = (widget.data.mixedFields as MixedField[]).map((field) => {
      if (field.type === 'number') {
        let updatedField = field;
        if (field.minValueFormula) {
          const computed = evaluateFormula(field.minValueFormula, labels);
          if (computed !== null && computed !== field.minValue) updatedField = { ...updatedField, minValue: computed };
        }
        if (field.maxValueFormula) {
          const computed = evaluateFormula(field.maxValueFormula, labels);
          if (computed !== null && computed !== field.maxValue) updatedField = { ...updatedField, maxValue: computed };
        }
        if (field.valueFormula) {
          const computed = evaluateFormula(field.valueFormula, labels);
          if (computed !== null && computed !== field.value) updatedField = { ...updatedField, value: computed };
        }
        const min = effective('minValue', updatedField.minValue, 'mixedFields', field.id);
        const max = effective('maxValue', updatedField.maxValue, 'mixedFields', field.id);
        if (!controlled('value', 'mixedFields', field.id) && (min === undefined || max === undefined || min <= max)) {
          const value = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, updatedField.value));
          if (value !== updatedField.value) updatedField = { ...updatedField, value };
        }
        if (updatedField !== field) fieldsChanged = true;
        return updatedField;
      }

      if (field.type === 'progress') {
        let updatedField = field;
        if (field.minFormula) {
          const computed = evaluateFormula(field.minFormula, labels);
          if (computed !== null && computed !== field.min) updatedField = { ...updatedField, min: computed };
        }
        if (field.maxFormula) {
          const computed = evaluateFormula(field.maxFormula, labels);
          if (computed !== null) {
            const max = controlled('max', 'mixedFields', field.id) ? computed : Math.max(effective('min', updatedField.min, 'mixedFields', field.id) ?? 0, computed);
            if (max !== field.max) updatedField = { ...updatedField, max };
          }
        }
        if (field.currentFormula) {
          const computed = evaluateFormula(field.currentFormula, labels);
          if (computed !== null && computed !== updatedField.current) updatedField = { ...updatedField, current: computed };
        }
        const max = effective('max', updatedField.max, 'mixedFields', field.id)!;
        const min = Math.min(max, effective('min', updatedField.min, 'mixedFields', field.id) ?? 0);
        if (!controlled('min', 'mixedFields', field.id) && updatedField.min !== min) updatedField = { ...updatedField, min };
        const current = Math.max(min, Math.min(max, updatedField.current));
        if (!controlled('current', 'mixedFields', field.id) && current !== updatedField.current) updatedField = { ...updatedField, current };
        if (updatedField !== field) fieldsChanged = true;
        return updatedField;
      }

      if (field.type === 'resource') {
        let updatedField = field;
        if (field.maxFormula) {
          const computed = evaluateFormula(field.maxFormula, labels);
          if (computed !== null) {
            const max = controlled('max', 'mixedFields', field.id) ? computed : Math.max(1, computed);
            if (max !== field.max) updatedField = { ...updatedField, max };
          }
        }
        if (field.currentFormula) {
          const computed = evaluateFormula(field.currentFormula, labels);
          if (computed !== null && computed !== updatedField.current) updatedField = { ...updatedField, current: computed };
        }
        const current = Math.max(0, Math.min(effective('max', updatedField.max, 'mixedFields', field.id)!, updatedField.current));
        if (!controlled('current', 'mixedFields', field.id) && current !== updatedField.current) updatedField = { ...updatedField, current };
        if (updatedField !== field) fieldsChanged = true;
        return updatedField;
      }

      if (field.type === 'text' && field.valueFormula) {
        const computed = evaluateFormulaValue(field.valueFormula, labels);
        if (computed !== null && String(computed) !== field.value) {
          fieldsChanged = true;
          return { ...field, value: String(computed) };
        }
      }

      if (field.type === 'switch' && field.valueFormula) {
        const computed = evaluateFormula(field.valueFormula, labels);
        if (computed !== null && (computed !== 0) !== field.value) {
          fieldsChanged = true;
          return { ...field, value: computed !== 0 };
        }
      }

      return field;
    });
    if (fieldsChanged) {
      changed = true;
      updates.mixedFields = updatedFields;
    }
  }

  if (widget.data.formItems?.some((item) => item.valueFormula)) {
    let itemsChanged = false;
    const updatedItems = widget.data.formItems.map((item) => {
      if (!item.valueFormula) return item;
      const computed = evaluateFormulaValue(item.valueFormula, labels);
      if (computed === null || String(computed) === item.value) return item;
      itemsChanged = true;
      return { ...item, value: String(computed) };
    });
    if (itemsChanged) {
      changed = true;
      updates.formItems = updatedItems;
    }
  }

  if (widget.data.inventoryItems?.some((item) => item.fields.some((field) => field.valueFormula))) {
    let itemsChanged = false;
    const updatedItems = widget.data.inventoryItems.map((item) => {
      let fieldsChanged = false;
      const fields = item.fields.map((field) => {
        if (!field.valueFormula || (field.type !== 'number' && field.type !== 'text' && field.type !== 'textarea')) return field;
        const computed = field.type === 'number' ? evaluateFormula(field.valueFormula, labels) : evaluateFormulaValue(field.valueFormula, labels);
        if (computed === null || (field.type === 'number' ? computed === field.value : String(computed) === field.value)) return field;
        fieldsChanged = true;
        return { ...field, value: field.type === 'number' ? computed : String(computed) };
      });
      if (!fieldsChanged) return item;
      itemsChanged = true;
      return { ...item, fields };
    });
    if (itemsChanged) {
      changed = true;
      updates.inventoryItems = updatedItems;
    }
  }

  // Resolve InitiativeParticipant formulas
  if (widget.data.initiativePool) {
    let itemsChanged = false;
    const updatedItems = (widget.data.initiativePool as InitiativeParticipant[]).map(p => {
      if (!p.flatBonusFormula) return p;
      const computed = evaluateFormula(p.flatBonusFormula, labels);
      if (computed !== null && computed !== p.flatBonus) {
        itemsChanged = true;
        return { ...p, flatBonus: computed };
      }
      return p;
    });
    if (itemsChanged) {
      changed = true;
      updates.initiativePool = updatedItems;
      // Encounter entries are copies of pool participants, matched by name.
      if (widget.data.initiativeEncounter) {
        updates.initiativeEncounter = widget.data.initiativeEncounter.map((entry) => {
          const source = updatedItems.find((p) => p.flatBonusFormula && p.name === entry.name);
          return source && !entry.isTemporary && entry.flatBonus !== source.flatBonus
            ? { ...entry, flatBonus: source.flatBonus }
            : entry;
        });
      }
    }
  }

  // Resolve DiceGroup formulas
  if (widget.data.diceGroups) {
    let itemsChanged = false;
    const updatedItems = (widget.data.diceGroups as DiceGroup[]).map(g => {
      if (!g.countFormula) return g;
      const computed = evaluateFormula(g.countFormula, labels);
      if (computed !== null && computed !== g.count) {
        itemsChanged = true;
        return { ...g, count: controlled('count', 'diceGroups', g.id) ? computed : Math.max(1, Math.round(computed)) };
      }
      return g;
    });
    if (itemsChanged) {
      changed = true;
      updates.diceGroups = updatedItems;
    }
  }

  // Resolve Table cell and generated row/column formulas
  if (widget.data.rows) {
    const merges = validateTableMerges(widget.data).merges;
    let rowsChanged = false;
    const table: TableFormulaContext = {
      rows: widget.data.rows as TableRow[], merges,
      columnSettings: widget.data.tableColumnSettings || [],
      rowSettings: widget.data.tableRowSettings || [],
    };
    const updatedRows = table.rows.map((row, rowIndex) => {
      let rowChanged = false;
      const updatedCells = row.cells.map((cell, colIndex) => {
        if (isCoveredTableCell(merges, rowIndex, colIndex)) return cell;
        const formula = getTableCellFormula(table, rowIndex, colIndex, labels, true)?.bound;
        if (!formula) return cell;
        const computed = evaluateFormulaValue(formula, labels);
        if (computed !== null) {
          const newValue = String(computed);
          const currentValue = typeof cell === 'string' ? cell : cell.value;
          if (newValue !== currentValue) {
            rowChanged = true;
            return typeof cell === 'string' ? { value: newValue } : { ...cell, value: newValue };
          }
        }
        return cell;
      });
      if (rowChanged) {
        rowsChanged = true;
        return { ...row, cells: updatedCells };
      }
      return row;
    });
    if (rowsChanged) {
      changed = true;
      updates.rows = updatedRows;
    }
  }

  if (!changed) return null;
  return { ...widget, data: { ...widget.data, ...updates } };
}

/**
 * Gets a list of all available labels for display in the formula editor.
 */
export function resolveProgressClockFormulas(clock: ProgressClockItem, labels: FormulaLabels, controlled: { value?: boolean; segments?: boolean; segmentLimit?: number } = {}): ProgressClockItem {
  const rawSegments = (clock.segmentsFormula && !isFormulaBroken(clock.segmentsFormula, labels) ? evaluateFormula(clock.segmentsFormula, labels) : null) ?? clock.segments;
  const segments = controlled.segments ? rawSegments : getClockSegments(rawSegments);
  const rawValue = (clock.valueFormula && !isFormulaBroken(clock.valueFormula, labels) ? evaluateFormula(clock.valueFormula, labels) : null) ?? clock.value;
  const value = controlled.value ? rawValue : getClockValue(rawValue, controlled.segmentLimit ?? segments);
  return segments === clock.segments && value === clock.value ? clock : { ...clock, segments, value };
}

export function resolveTrackThresholdFormulas(threshold: TrackThreshold, labels: FormulaLabels): TrackThreshold {
  if (!threshold.valueFormula || isFormulaBroken(threshold.valueFormula, labels)) return threshold;
  const computed = evaluateFormula(threshold.valueFormula, labels);
  if (computed === null || !Number.isFinite(computed)) return threshold;
  const value = Math.round(computed);
  return value === threshold.value ? threshold : { ...threshold, value };
}

export function resolveExperienceLevelFormulas(level: ExperienceLevel, labels: FormulaLabels): ExperienceLevel {
  if (!level.xpFormula || isFormulaBroken(level.xpFormula, labels)) return level;
  const computed = evaluateFormula(level.xpFormula, labels);
  if (computed === null || !Number.isFinite(computed)) return level;
  const xp = normalizeXp(computed);
  return xp === level.xp ? level : { ...level, xp };
}

export function resolveDicePoolComponentFormulas(component: DicePoolComponent, labels: FormulaLabels): DicePoolComponent {
  if (!component.diceFormula || isFormulaBroken(component.diceFormula, labels)) return component;
  const computed = evaluateFormula(component.diceFormula, labels);
  if (computed === null || !Number.isFinite(computed)) return component;
  const dice = normalizeDiceCount(computed);
  return dice === component.dice ? component : { ...component, dice };
}

export function getAvailableLabels(character: Character): { label: string; value: FormulaValue; widgetLabel: string; sheetName: string }[] {
  const result: { label: string; value: FormulaValue; widgetLabel: string; sheetName: string }[] = [];

  const groupNames = getVariableGroupNames(character);
  for (const variable of character.variables ?? []) {
    if (variable.label) {
      const widgetLabel = groupNames.get(variable.id) ?? DEFAULT_VARIABLE_GROUP_NAME;
      result.push({ label: variable.label, value: getVariableLabelValue(variable), widgetLabel, sheetName: CUSTOM_VARIABLES_SHEET });
    }
  }

  for (const sheet of character.sheets) {
    for (const widget of sheet.widgets) {
      const widgetLabel = widget.data.label || widget.type;
      const data = widget.data;

      if (data.fieldLabels) {
        for (const [field, labelName] of Object.entries(data.fieldLabels)) {
          if (labelName) {
            const value = getFieldValue(data, field) ?? 0;
            result.push({ label: labelName, value, widgetLabel, sheetName: sheet.name });
          }
        }
      }

      forEachInventoryLabel(data, (labelName, value) => {
        result.push({ label: labelName, value, widgetLabel, sheetName: sheet.name });
      });

      for (const slot of data.inventorySlots ?? []) {
        if (slot.maxItemsLabel) result.push({ label: slot.maxItemsLabel, value: getSlotMaxItems(slot), widgetLabel, sheetName: sheet.name });
      }

      for (const item of data.formItems ?? []) {
        if (item.valueLabel) result.push({ label: item.valueLabel, value: toTextLabelValue(item.value ?? ''), widgetLabel, sheetName: sheet.name });
      }

      if (data.numberItems) {
        for (const item of data.numberItems as NumberItem[]) {
          if (item.valueLabel) {
            result.push({ label: item.valueLabel, value: item.value, widgetLabel, sheetName: sheet.name });
          }
          if (item.minValueLabel) {
            result.push({ label: item.minValueLabel, value: item.minValue ?? 0, widgetLabel, sheetName: sheet.name });
          }
          if (item.maxValueLabel) {
            result.push({ label: item.maxValueLabel, value: item.maxValue ?? 0, widgetLabel, sheetName: sheet.name });
          }
        }
      }

      if (data.displayNumbers) {
        for (const item of data.displayNumbers as DisplayNumber[]) {
          if (item.valueLabel) {
            result.push({ label: item.valueLabel, value: item.value, widgetLabel, sheetName: sheet.name });
          }
          if (item.minValueLabel) {
            result.push({ label: item.minValueLabel, value: item.minValue ?? 0, widgetLabel, sheetName: sheet.name });
          }
          if (item.maxValueLabel) {
            result.push({ label: item.maxValueLabel, value: item.maxValue ?? 0, widgetLabel, sheetName: sheet.name });
          }
          if (item.secondaryValueLabel) {
            result.push({ label: item.secondaryValueLabel, value: item.secondaryValue ?? 0, widgetLabel, sheetName: sheet.name });
          }
        }
      }

      if (data.poolResources) {
        for (const res of data.poolResources as PoolResource[]) {
          if (res.maxLabel) result.push({ label: res.maxLabel, value: res.max, widgetLabel, sheetName: sheet.name });
          if (res.currentLabel) result.push({ label: res.currentLabel, value: res.current, widgetLabel, sheetName: sheet.name });
        }
      }

      for (const action of data.actionTypes ?? []) {
        if (action.maxLabel) result.push({ label: action.maxLabel, value: getActionMax(action.max), widgetLabel, sheetName: sheet.name });
        if (action.currentLabel) result.push({ label: action.currentLabel, value: getActionsLeft(action), widgetLabel, sheetName: sheet.name });
      }

      for (const clock of data.clockItems ?? []) {
        if (clock.segmentsLabel) result.push({ label: clock.segmentsLabel, value: getClockSegments(clock.segments), widgetLabel, sheetName: sheet.name });
        if (clock.valueLabel) result.push({ label: clock.valueLabel, value: getClockValue(clock.value, clock.segments), widgetLabel, sheetName: sheet.name });
      }

      for (const threshold of data.trackThresholds ?? []) {
        if (threshold.valueLabel) result.push({ label: threshold.valueLabel, value: threshold.value, widgetLabel, sheetName: sheet.name });
      }

      for (const level of data.xpLevels ?? []) {
        if (level.xpLabel) result.push({ label: level.xpLabel, value: level.xp, widgetLabel, sheetName: sheet.name });
      }

      for (const skill of data.skillNodes ?? []) {
        if (skill.unlockedLabel) result.push({ label: skill.unlockedLabel, value: skill.unlocked ? 1 : 0, widgetLabel, sheetName: sheet.name });
      }

      for (const component of data.dicePoolComponents ?? []) {
        if (component.diceLabel) result.push({ label: component.diceLabel, value: normalizeDiceCount(component.dice), widgetLabel, sheetName: sheet.name });
      }

      if (data.mixedFields) {
        for (const field of data.mixedFields as MixedField[]) {
          if (field.type === 'number') {
            if (field.valueLabel) result.push({ label: field.valueLabel, value: field.value, widgetLabel, sheetName: sheet.name });
            if (field.minValueLabel) result.push({ label: field.minValueLabel, value: field.minValue ?? 0, widgetLabel, sheetName: sheet.name });
            if (field.maxValueLabel) result.push({ label: field.maxValueLabel, value: field.maxValue ?? 0, widgetLabel, sheetName: sheet.name });
          }
          if (field.type === 'progress' || field.type === 'resource') {
            if (field.currentLabel) result.push({ label: field.currentLabel, value: field.current, widgetLabel, sheetName: sheet.name });
            if (field.maxLabel) result.push({ label: field.maxLabel, value: field.max, widgetLabel, sheetName: sheet.name });
          }
          if (field.type === 'switch' && field.valueLabel) {
            result.push({ label: field.valueLabel, value: field.value ? 1 : 0, widgetLabel, sheetName: sheet.name });
          }
          if (field.type === 'menu' && field.valueLabel) {
            result.push({ label: field.valueLabel, value: field.value, widgetLabel, sheetName: sheet.name });
          }
          if (field.type === 'text' && field.valueLabel) {
            result.push({ label: field.valueLabel, value: toTextLabelValue(field.value ?? ''), widgetLabel, sheetName: sheet.name });
          }
        }
      }

      if (data.initiativePool) {
        for (const p of data.initiativePool as InitiativeParticipant[]) {
          if (p.flatBonusLabel) result.push({ label: p.flatBonusLabel, value: p.flatBonus, widgetLabel, sheetName: sheet.name });
        }
      }

      if (data.diceGroups) {
        for (const g of data.diceGroups as DiceGroup[]) {
          if (g.countLabel) result.push({ label: g.countLabel, value: g.count, widgetLabel, sheetName: sheet.name });
        }
      }

      // Table cell and generated row/column labels
      if (data.rows) {
        const merges = validateTableMerges(data).merges;
        const columnSettings = data.tableColumnSettings || [];
        const rowSettings = data.tableRowSettings || [];
        for (const [rowIndex, row] of (data.rows as TableRow[]).entries()) {
          const rowLabel = getTableRowSetting(rowSettings, rowIndex).label;
          for (const [colIndex, cell] of row.cells.entries()) {
            if (isCoveredTableCell(merges, rowIndex, colIndex)) continue;
            const value = typeof cell === 'string' ? cell : cell.value;
            const cellValue: FormulaValue = toTextLabelValue(value);
            if (typeof cell !== 'string' && cell.label) {
              result.push({ label: cell.label, value: cellValue, widgetLabel, sheetName: sheet.name });
            }
            const columnLabel = getTableColumnSetting(columnSettings, colIndex).label;
            if (columnLabel) {
              result.push({ label: `${columnLabel}${rowIndex + 1}`, value: cellValue, widgetLabel, sheetName: sheet.name });
            }
            if (rowLabel) {
              result.push({ label: `${rowLabel}${colIndex + 1}`, value: cellValue, widgetLabel, sheetName: sheet.name });
            }
          }
        }
      }

      // Condition (TOGGLE_GROUP) items
      if (data.toggleItems) {
        for (const item of data.toggleItems as ToggleItem[]) {
          if (item.name) {
            result.push({ label: item.name, value: item.active ? 1 : 0, widgetLabel, sheetName: sheet.name });
          }
        }
      }

      // Checklist items (1 = checked, 0 = unchecked)
      if (data.checkboxItems) {
        for (const item of data.checkboxItems as CheckboxItem[]) {
          if (item.name) {
            result.push({ label: item.name, value: item.checked ? 1 : 0, widgetLabel, sheetName: sheet.name });
          }
        }
      }

      // Time Tracker effects (non-expired = 1, expired = 0)
      if (data.timedEffects) {
        for (const effect of data.timedEffects as TimedEffect[]) {
          if (effect.name) {
            result.push({ label: effect.name, value: effect.remainingSeconds > 0 ? 1 : 0, widgetLabel, sheetName: sheet.name });
          }
        }
      }

      if (widget.type === 'CALENDAR' && data.calendarLabels) {
        for (const [label, value] of Object.entries(getCalendarLabelValues(data))) {
          result.push({ label, value, widgetLabel, sheetName: sheet.name });
        }
      }
    }
  }

  return result;
}

/**
 * Extracts @label references from a formula string.
 */
function extractFormulaRefs(formula: string, labels: FormulaLabels = {}): string[] {
  const formulaWithoutGroupRefs = stripGeneratedLabelGroupReferences(formula);
  const refs = extractFormulaLabelReferences(formulaWithoutGroupRefs) || [];

  // A bare row/column label stands for the same-position cell, so depend on every cell it could read.
  const groupPrefixes = refs.filter(ref => !(ref in labels));
  for (const labelPrefix of [...collectGeneratedLabelGroupReferences(formula), ...groupPrefixes]) {
    const prefixRegex = new RegExp(`^${escapeRegex(labelPrefix)}([1-9]\\d*)$`);
    refs.push(
      ...Object.keys(labels)
        .filter(label => prefixRegex.test(label))
        .sort((a, b) => {
          const aIndex = parseInt(a.match(prefixRegex)?.[1] || '0', 10);
          const bIndex = parseInt(b.match(prefixRegex)?.[1] || '0', 10);
          return aIndex - bIndex;
        })
    );
  }

  return Array.from(new Set(refs));
}

/**
 * Builds a dependency graph: label -> list of labels it depends on (via its formula).
 * Scans all widgets in the character for formulas associated with labels.
 */
export function buildDependencyGraph(character: Character): Record<string, string[]> {
  const graph: Record<string, string[]> = {};
  const labels = collectLabels(character);

  for (const variable of character.variables ?? []) {
    if (variable.label && variable.formula) graph[variable.label] = extractFormulaRefs(variable.formula, labels);
  }

  for (const sheet of character.sheets) {
    for (const widget of sheet.widgets) {
      const data = widget.data;

      // Field-level: fieldLabels[field] is the label, fieldFormulas[field] is the formula
      if (data.fieldLabels && data.fieldFormulas) {
        for (const [field, labelName] of Object.entries(data.fieldLabels)) {
          if (labelName && data.fieldFormulas[field]) {
            graph[labelName] = extractFormulaRefs(data.fieldFormulas[field], labels);
          }
        }
      }

      // Labels derived from the widget state (active zone, level) depend on the labels that feed that state
      if (data.fieldLabels && (widget.type === 'THRESHOLD_TRACK' || widget.type === 'XP_LEVEL' || widget.type === 'SKILL_TREE' || widget.type === 'DICE_POOL')) {
        const isTrack = widget.type === 'THRESHOLD_TRACK';
        const isSkillTree = widget.type === 'SKILL_TREE';
        const isDicePool = widget.type === 'DICE_POOL';
        const sources = [
          data.fieldLabels.currentValue,
          ...(isTrack ? [data.fieldLabels.minValue, data.fieldLabels.maxValue] : []),
          ...(isTrack ? (data.trackThresholds ?? []).map((threshold) => threshold.valueLabel) : []),
          ...(widget.type === 'XP_LEVEL' ? (data.xpLevels ?? []).map((level) => level.xpLabel) : []),
          ...(isSkillTree ? (data.skillNodes ?? []).map((skill) => skill.unlockedLabel) : []),
          ...(isDicePool ? (data.dicePoolComponents ?? []).map((component) => component.diceLabel) : []),
        ].filter((source): source is string => !!source);
        const derivedFields = isTrack ? ['trackZone', 'trackModifier'] : isSkillTree ? ['skillPointsLeft', 'skillsUnlocked'] : isDicePool ? ['dicePoolSize'] : ['xpLevel', 'xpToNext'];
        for (const field of derivedFields) {
          const derivedLabel = data.fieldLabels[field];
          if (derivedLabel) graph[derivedLabel] = Array.from(new Set(sources));
        }
      }

      // Roll-table option weights
      if (data.rollTableItems) {
        for (const item of data.rollTableItems as RollTableItem[]) {
          if (item.weightLabel && item.weightFormula) {
            graph[item.weightLabel] = extractFormulaRefs(item.weightFormula, labels);
          }
        }
      }

      for (const slot of data.inventorySlots ?? []) {
        if (slot.maxItemsLabel && slot.maxItemsFormula) {
          graph[slot.maxItemsLabel] = extractFormulaRefs(slot.maxItemsFormula, labels);
        }
      }

      // NumberItem arrays
      if (data.numberItems) {
        for (const item of data.numberItems as NumberItem[]) {
          if (item.valueLabel && item.valueFormula) {
            graph[item.valueLabel] = extractFormulaRefs(item.valueFormula, labels);
          }
          if (item.minValueLabel && item.minValueFormula) {
            graph[item.minValueLabel] = extractFormulaRefs(item.minValueFormula, labels);
          }
          if (item.maxValueLabel && item.maxValueFormula) {
            graph[item.maxValueLabel] = extractFormulaRefs(item.maxValueFormula, labels);
          }
        }
      }

      // DisplayNumber arrays
      if (data.displayNumbers) {
        for (const item of data.displayNumbers as DisplayNumber[]) {
          if (item.valueLabel && item.valueFormula) {
            graph[item.valueLabel] = extractFormulaRefs(item.valueFormula, labels);
          }
          if (item.minValueLabel && item.minValueFormula) {
            graph[item.minValueLabel] = extractFormulaRefs(item.minValueFormula, labels);
          }
          if (item.maxValueLabel && item.maxValueFormula) {
            graph[item.maxValueLabel] = extractFormulaRefs(item.maxValueFormula, labels);
          }
          if (item.secondaryValueLabel && item.secondaryValueFormula && !data.secondaryDisplayAutoCompute) {
            graph[item.secondaryValueLabel] = extractFormulaRefs(item.secondaryValueFormula, labels);
          }
          if (item.secondaryValueLabel && data.secondaryDisplayAutoCompute && data.secondaryDisplayAutoMode === 'formula' && data.secondaryDisplayFormula) {
            const refs = extractFormulaRefs(data.secondaryDisplayFormula, labels).filter(ref => ref !== SECONDARY_PRIMARY_LABEL);
            graph[item.secondaryValueLabel] = item.valueLabel ? [...refs, item.valueLabel] : refs;
          }
        }
      }

      // PoolResource arrays
      for (const clock of data.clockItems ?? []) {
        if (clock.segmentsLabel && clock.segmentsFormula) graph[clock.segmentsLabel] = extractFormulaRefs(clock.segmentsFormula, labels);
        if (clock.valueLabel && clock.valueFormula) graph[clock.valueLabel] = extractFormulaRefs(clock.valueFormula, labels);
      }

      for (const threshold of data.trackThresholds ?? []) {
        if (threshold.valueLabel && threshold.valueFormula) graph[threshold.valueLabel] = extractFormulaRefs(threshold.valueFormula, labels);
      }

      for (const level of data.xpLevels ?? []) {
        if (level.xpLabel && level.xpFormula) graph[level.xpLabel] = extractFormulaRefs(level.xpFormula, labels);
      }

      for (const component of data.dicePoolComponents ?? []) {
        if (component.diceLabel && component.diceFormula) graph[component.diceLabel] = extractFormulaRefs(component.diceFormula, labels);
      }

      for (const res of data.poolResources ?? []) {
        if (res.maxLabel && res.maxFormula) graph[res.maxLabel] = extractFormulaRefs(res.maxFormula, labels);
        if (res.currentLabel && res.currentFormula) graph[res.currentLabel] = extractFormulaRefs(res.currentFormula, labels);
      }

      for (const action of data.actionTypes ?? []) {
        if (action.maxLabel && action.maxFormula) graph[action.maxLabel] = extractFormulaRefs(action.maxFormula, labels);
        if (action.currentLabel && action.currentFormula) graph[action.currentLabel] = extractFormulaRefs(action.currentFormula, labels);
      }

      if (data.mixedFields) {
        for (const field of data.mixedFields as MixedField[]) {
          if (field.type === 'number') {
            if (field.valueLabel && field.valueFormula) graph[field.valueLabel] = extractFormulaRefs(field.valueFormula, labels);
            if (field.minValueLabel && field.minValueFormula) graph[field.minValueLabel] = extractFormulaRefs(field.minValueFormula, labels);
            if (field.maxValueLabel && field.maxValueFormula) graph[field.maxValueLabel] = extractFormulaRefs(field.maxValueFormula, labels);
          }
          if (field.type === 'progress' || field.type === 'resource') {
            if (field.currentLabel && field.currentFormula) graph[field.currentLabel] = extractFormulaRefs(field.currentFormula, labels);
            if (field.maxLabel && field.maxFormula) graph[field.maxLabel] = extractFormulaRefs(field.maxFormula, labels);
          }
          if (field.type === 'text' && field.valueLabel && field.valueFormula) {
            graph[field.valueLabel] = extractFormulaRefs(field.valueFormula, labels);
          }
          if (field.type === 'switch' && field.valueLabel && field.valueFormula) {
            graph[field.valueLabel] = extractFormulaRefs(field.valueFormula, labels);
          }
        }
      }

      for (const item of data.formItems ?? []) {
        if (item.valueLabel && item.valueFormula) graph[item.valueLabel] = extractFormulaRefs(item.valueFormula, labels);
      }

      for (const item of data.inventoryItems ?? []) {
        for (const field of item.fields) {
          if (field.valueLabel && field.valueFormula) graph[field.valueLabel] = extractFormulaRefs(field.valueFormula, labels);
        }
      }

      // InitiativeParticipant arrays
      if (data.initiativePool) {
        for (const p of data.initiativePool as InitiativeParticipant[]) {
          if (p.flatBonusLabel && p.flatBonusFormula) {
            graph[p.flatBonusLabel] = extractFormulaRefs(p.flatBonusFormula, labels);
          }
        }
      }

      // DiceGroup arrays
      if (data.diceGroups) {
        for (const g of data.diceGroups as DiceGroup[]) {
          if (g.countLabel && g.countFormula) {
            graph[g.countLabel] = extractFormulaRefs(g.countFormula, labels);
          }
        }
      }

      // Table cell and generated row/column formulas
      if (data.rows) {
        const merges = validateTableMerges(data).merges;
        const columnSettings = data.tableColumnSettings || [];
        const rowSettings = data.tableRowSettings || [];
        const table: TableFormulaContext = { rows: data.rows as TableRow[], columnSettings, rowSettings, merges };
        for (const [rowIndex, row] of table.rows.entries()) {
          const rowSetting = getTableRowSetting(rowSettings, rowIndex);
          const rowLabel = rowSetting.label;
          for (const [colIndex, cell] of row.cells.entries()) {
            if (isCoveredTableCell(merges, rowIndex, colIndex)) continue;
            if (typeof cell !== 'string' && cell.label && cell.formula) {
              graph[cell.label] = extractFormulaRefs(cell.formula, labels);
            }
            const columnLabel = getTableColumnSetting(columnSettings, colIndex).label;
            const effectiveFormula = getTableCellEvaluationFormula(table, rowIndex, colIndex, labels);
            if (rowLabel && effectiveFormula) {
              graph[`${rowLabel}${colIndex + 1}`] = extractFormulaRefs(effectiveFormula, labels);
            }
            if (columnLabel && effectiveFormula) {
              graph[`${columnLabel}${rowIndex + 1}`] = extractFormulaRefs(effectiveFormula, labels);
            }
          }
        }
      }
    }
  }

  return graph;
}

/**
 * Checks whether setting a formula for `sourceLabel` that references the given labels
 * would create a circular dependency.
 * Returns the cycle path if circular (e.g. ["a", "b", "c", "a"]), or null if safe.
 */
export function detectCircularReference(
  sourceLabel: string,
  formulaStr: string,
  character: Character
): string[] | null {
  const graph = buildDependencyGraph(character);

  // Temporarily add the proposed edge
  const labels = collectLabels(character);
  const proposedDeps = extractFormulaRefs(formulaStr, labels);
  graph[sourceLabel] = proposedDeps;

  // DFS cycle detection
  const visited = new Set<string>();
  const inStack = new Set<string>();
  const path: string[] = [];

  function dfs(node: string): string[] | null {
    if (inStack.has(node)) {
      // Found a cycle — extract the cycle portion
      const cycleStart = path.indexOf(node);
      return [...path.slice(cycleStart), node];
    }
    if (visited.has(node)) return null;

    visited.add(node);
    inStack.add(node);
    path.push(node);

    for (const dep of (graph[node] || [])) {
      const cycle = dfs(dep);
      if (cycle) return cycle;
    }

    path.pop();
    inStack.delete(node);
    return null;
  }

  return dfs(sourceLabel);
}
