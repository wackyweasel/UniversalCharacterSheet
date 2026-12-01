import type { Character, GridMapToken, GridMapTokenAttribute, Widget } from '../types';
import { collectLabels } from '../utils/formulaEngine';
import { TOKEN_IMAGE_MAX_BYTES, compressToBudget } from '../utils/gridMapTokens';

export type PartyStatKind = 'bar' | 'value';

/** One stat slot the GM wants to see on every player's party card. */
export interface PartyStatSlot {
  id: string;
  name: string;
  kind: PartyStatKind;
  /** Optional keyword/label hint used for automatic matching (e.g. "hp", "ac", "stress"). */
  hint?: string;
  color?: string;
}

export const DEFAULT_PARTY_STAT_SLOTS: PartyStatSlot[] = [
  { id: 'hp', name: 'HP', kind: 'bar', hint: 'hp', color: '#ef4444' },
  { id: 'init', name: 'Init', kind: 'value', hint: 'init', color: '#f59e0b' },
  { id: 'ac', name: 'AC', kind: 'value', hint: 'ac', color: '#0ea5e9' },
];

/** Returns a semantic accent color for common TTRPG stat names so multi-bar cards & tokens are distinct. */
export function getSemanticStatColor(name: string, kind: PartyStatKind): string {
  const n = name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const words = new Set(n.split(' ').filter(Boolean));
  if (words.has('hp') || words.has('health') || words.has('vitality') || words.has('life') || words.has('wounds') || words.has('vigor') || words.has('heart') || n.includes('hit point')) {
    return '#ef4444';
  }
  if (words.has('stress') || words.has('sanity') || words.has('san') || words.has('strain') || words.has('panic') || words.has('corruption') || words.has('fear') || words.has('dread') || words.has('terror')) {
    return '#8b5cf6';
  }
  if (words.has('mana') || words.has('mp') || words.has('magic') || words.has('focus') || words.has('energy') || words.has('spirit') || words.has('power') || words.has('willpower') || words.has('resolve') || words.has('ki') || words.has('psi')) {
    return '#3b82f6';
  }
  if (words.has('ac') || words.has('armor') || words.has('armour') || words.has('shield') || words.has('ward') || words.has('defense') || words.has('defence') || words.has('evasion') || words.has('guard') || words.has('dodge')) {
    return '#0ea5e9';
  }
  if (words.has('stamina') || words.has('endurance') || words.has('fatigue') || words.has('exhaustion') || words.has('supply') || words.has('fuel') || words.has('ammo')) {
    return '#16a34a';
  }
  if (words.has('init') || words.has('initiative') || words.has('ini') || words.has('reflex') || words.has('luck') || words.has('fate') || words.has('hero') || words.has('inspiration') || words.has('xp') || words.has('exp')) {
    return '#f59e0b';
  }
  return kind === 'bar' ? '#ef4444' : '#3b82f6';
}

export type PartyStatSource =
  | { kind: 'none' }
  | { kind: 'healthBar'; widgetId: string }
  | { kind: 'progressBar'; widgetId: string }
  | { kind: 'thresholdTrack'; widgetId: string }
  | { kind: 'pool'; widgetId: string; resourceIndex: number }
  | { kind: 'mixedProgress'; widgetId: string; fieldIndex: number }
  | { kind: 'numberItem'; widgetId: string; itemIndex: number }
  | { kind: 'displayNumber'; widgetId: string; itemIndex: number }
  | { kind: 'formItem'; widgetId: string; itemIndex: number }
  | { kind: 'mixedValue'; widgetId: string; fieldIndex: number }
  | { kind: 'label'; label: string; maxLabel?: string };

export type PartyStatMapping = Record<string, PartyStatSource>;

export type PartyPortraitSource =
  | { kind: 'auto' }
  | { kind: 'none' }
  | { kind: 'imageWidget'; widgetId: string };

export type PartyConditionsSource =
  | { kind: 'auto' }
  | { kind: 'none' }
  | { kind: 'widget'; widgetId: string };

export type PartyInitiativeSource =
  | { kind: 'auto' }
  | PartyStatSource;

export interface PartyAutoFieldOverrides {
  portrait?: PartyPortraitSource;
  conditions?: PartyConditionsSource;
  initiative?: PartyInitiativeSource;
}

export interface PartyWidgetChoice {
  widgetId: string;
  label: string;
  detail?: string;
}

export interface PartyStatOption {
  key: string;
  source: PartyStatSource;
  group: 'Bars & Pools' | 'Stats & Fields' | 'Labels';
  label: string;
  searchText: string;
  isBar: boolean;
  /** True when the label comes from a boolean toggle/condition/checkbox widget (excluded from auto-matching). */
  isConditionOrToggle?: boolean;
  preview: string;
}

export interface PartyStatValue {
  slotId: string;
  name: string;
  kind: PartyStatKind;
  color?: string;
  value?: number;
  max?: number;
  temp?: number;
  text?: string;
}

export interface PartyCondition {
  name: string;
  color?: string;
}

export interface PartyMemberSnapshot {
  participantId: string;
  characterName: string;
  /** Small embedded data URL portrait (omitted if none or too large). */
  portrait?: string;
  stats: PartyStatValue[];
  conditions: PartyCondition[];
  /** Auto-detected (or mapped) initiative flat bonus used when adding the player to Initiative Tracker. */
  initiativeBonus?: number;
  shareSheetWithGm: boolean;
  updatedAt: number;
}

const MAX_PORTRAIT_DATA_URL_LENGTH = 90_000;

export function serializeStatSource(source: PartyStatSource): string {
  switch (source.kind) {
    case 'none':
      return 'none';
    case 'healthBar':
    case 'progressBar':
    case 'thresholdTrack':
      return `${source.kind}:${source.widgetId}`;
    case 'pool':
      return `pool:${source.widgetId}:${source.resourceIndex}`;
    case 'mixedProgress':
      return `mixedProgress:${source.widgetId}:${source.fieldIndex}`;
    case 'numberItem':
      return `numberItem:${source.widgetId}:${source.itemIndex}`;
    case 'displayNumber':
      return `displayNumber:${source.widgetId}:${source.itemIndex}`;
    case 'formItem':
      return `formItem:${source.widgetId}:${source.itemIndex}`;
    case 'mixedValue':
      return `mixedValue:${source.widgetId}:${source.fieldIndex}`;
    case 'label':
      return source.maxLabel ? `label:${source.label}:${source.maxLabel}` : `label:${source.label}`;
  }
}

export function parseStatSource(key: string): PartyStatSource {
  if (!key || key === 'none') return { kind: 'none' };
  const parts = key.split(':');
  const [kind, a, b] = parts;
  switch (kind) {
    case 'healthBar':
    case 'progressBar':
    case 'thresholdTrack':
      return a ? { kind, widgetId: a } : { kind: 'none' };
    case 'pool':
      return a ? { kind: 'pool', widgetId: a, resourceIndex: Number(b) || 0 } : { kind: 'none' };
    case 'mixedProgress':
      return a ? { kind: 'mixedProgress', widgetId: a, fieldIndex: Number(b) || 0 } : { kind: 'none' };
    case 'numberItem':
      return a ? { kind: 'numberItem', widgetId: a, itemIndex: Number(b) || 0 } : { kind: 'none' };
    case 'displayNumber':
      return a ? { kind: 'displayNumber', widgetId: a, itemIndex: Number(b) || 0 } : { kind: 'none' };
    case 'formItem':
      return a ? { kind: 'formItem', widgetId: a, itemIndex: Number(b) || 0 } : { kind: 'none' };
    case 'mixedValue':
      return a ? { kind: 'mixedValue', widgetId: a, fieldIndex: Number(b) || 0 } : { kind: 'none' };
    case 'label':
      return a ? { kind: 'label', label: a, ...(b ? { maxLabel: b } : {}) } : { kind: 'none' };
    default:
      return { kind: 'none' };
  }
}

function allWidgets(character: Character): Widget[] {
  return character.sheets.flatMap((sheet) => sheet.widgets);
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const INITIATIVE_SYNONYMS = ['initiative', 'init', 'ini', 'initiative bonus', 'init bonus', 'initiative modifier', 'init mod', 'reflex'];

const SLOT_SYNONYMS: Record<string, string[]> = {
  hp: ['hp', 'health', 'hit points', 'hitpoints', 'vitality', 'life', 'wounds', 'vigor', 'heart'],
  ac: ['ac', 'armor class', 'armour class', 'armor', 'armour', 'defense', 'defence', 'evasion', 'dodge', 'guard'],
  stress: ['stress', 'strain', 'sanity', 'san', 'resolve', 'composure', 'mind'],
  mana: ['mana', 'mp', 'magic', 'energy', 'stamina', 'focus', 'ki', 'spirit', 'power'],
  initiative: INITIATIVE_SYNONYMS,
  init: INITIATIVE_SYNONYMS,
  ini: INITIATIVE_SYNONYMS,
  perception: ['passive perception', 'perception', 'notice', 'awareness'],
};

function expandKeywords(slot: PartyStatSlot): string[] {
  const base = [slot.hint, slot.name, slot.id]
    .filter((entry): entry is string => Boolean(entry && entry.trim()))
    .map(normalizeToken)
    .filter(Boolean);
  const keywords = new Set<string>(base);
  for (const term of base) {
    const synonyms = SLOT_SYNONYMS[term];
    if (synonyms) {
      for (const synonym of synonyms) keywords.add(synonym);
    }
  }
  return [...keywords];
}

function scoreMatch(candidateText: string, keywords: string[], exactBoost = 0): number {
  const normalized = normalizeToken(candidateText);
  if (!normalized) return 0;
  const words = normalized.split(' ');
  let best = 0;
  for (let index = 0; index < keywords.length; index += 1) {
    const keyword = keywords[index];
    const priorityBonus = index === 0 ? 15 : 0;
    if (normalized === keyword) {
      best = Math.max(best, 100 + priorityBonus + exactBoost);
    } else if (keyword.includes(' ')) {
      // Multi-word phrase match on word boundaries (e.g. "armor class" in "base armor class").
      if (` ${normalized} `.includes(` ${keyword} `)) {
        best = Math.max(best, 80 + priorityBonus);
      }
    } else if (words.includes(keyword)) {
      best = Math.max(best, 75 + priorityBonus);
    } else if (keyword.length >= 5 && words.some((word) => word.startsWith(keyword))) {
      // Prefix match only for 5+ char words so "ac" never matches "academics" and "strain" never matches "restrained".
      best = Math.max(best, 55 + priorityBonus);
    }
  }
  return best;
}

/** Lists every bar, stat field, and `@label` on a character that a player can map to a GM slot. */
export function listCharacterStatSources(character: Character): PartyStatOption[] {
  const options: PartyStatOption[] = [];
  const widgets = allWidgets(character);

  for (const widget of widgets) {
    const title = widget.data.label?.trim() || '';
    if (widget.type === 'HEALTH_BAR') {
      const current = widget.data.currentValue ?? 10;
      const max = widget.data.maxValue ?? 10;
      const source: PartyStatSource = { kind: 'healthBar', widgetId: widget.id };
      options.push({
        key: serializeStatSource(source),
        source,
        group: 'Bars & Pools',
        label: title || 'Health Bar',
        searchText: `${title} health hp bar`,
        isBar: true,
        preview: `${current}/${max}`,
      });
    } else if (widget.type === 'PROGRESS_BAR') {
      const current = Number(widget.data.currentValue) || 0;
      const max = Number(widget.data.maxValue) || 0;
      const source: PartyStatSource = { kind: 'progressBar', widgetId: widget.id };
      options.push({
        key: serializeStatSource(source),
        source,
        group: 'Bars & Pools',
        label: title || 'Progress Bar',
        searchText: `${title} progress bar`,
        isBar: true,
        preview: `${current}/${max}`,
      });
    } else if (widget.type === 'THRESHOLD_TRACK') {
      const current = Number(widget.data.currentValue) || 0;
      const max = Number(widget.data.maxValue) || 0;
      const source: PartyStatSource = { kind: 'thresholdTrack', widgetId: widget.id };
      options.push({
        key: serializeStatSource(source),
        source,
        group: 'Bars & Pools',
        label: title || 'Threshold Track',
        searchText: `${title} track`,
        isBar: true,
        preview: `${current}/${max}`,
      });
    } else if (widget.type === 'POOL') {
      const resources = widget.data.poolResources;
      if (Array.isArray(resources) && resources.length > 0) {
        resources.forEach((resource, resourceIndex) => {
          const source: PartyStatSource = { kind: 'pool', widgetId: widget.id, resourceIndex };
          const label = title && resource.name ? `${title}: ${resource.name}` : resource.name || title || 'Resource Pool';
          options.push({
            key: serializeStatSource(source),
            source,
            group: 'Bars & Pools',
            label,
            searchText: `${resource.name || ''} ${title}`,
            isBar: true,
            preview: `${resource.current}/${resource.max}`,
          });
        });
      } else {
        const source: PartyStatSource = { kind: 'pool', widgetId: widget.id, resourceIndex: -1 };
        const current = Number(widget.data.currentPool) || 0;
        const max = Number(widget.data.maxPool) || 0;
        options.push({
          key: serializeStatSource(source),
          source,
          group: 'Bars & Pools',
          label: title || 'Resource Pool',
          searchText: `${title} pool`,
          isBar: true,
          preview: `${current}/${max}`,
        });
      }
    } else if (widget.type === 'NUMBER') {
      const items = widget.data.numberItems;
      if (Array.isArray(items) && items.length > 0) {
        items.forEach((item, itemIndex) => {
          const source: PartyStatSource = { kind: 'numberItem', widgetId: widget.id, itemIndex };
          const label = title && item.name ? `${title}: ${item.name}` : item.name || title || 'Number';
          options.push({
            key: serializeStatSource(source),
            source,
            group: 'Stats & Fields',
            label,
            searchText: `${item.name || ''} ${item.valueLabel || ''} ${title}`,
            isBar: item.maxValue !== undefined,
            preview: item.maxValue !== undefined ? `${item.value}/${item.maxValue}` : String(item.value),
          });
        });
      } else {
        const source: PartyStatSource = { kind: 'numberItem', widgetId: widget.id, itemIndex: -1 };
        const value = Number(widget.data.value) || 0;
        options.push({
          key: serializeStatSource(source),
          source,
          group: 'Stats & Fields',
          label: title || 'Number',
          searchText: `${title} ${widget.data.fieldLabels?.value || ''}`,
          isBar: widget.data.maxValue !== undefined,
          preview: String(value),
        });
      }
    } else if (widget.type === 'NUMBER_DISPLAY') {
      (widget.data.displayNumbers || []).forEach((item, itemIndex) => {
        const source: PartyStatSource = { kind: 'displayNumber', widgetId: widget.id, itemIndex };
        const label = title && item.label ? `${title}: ${item.label}` : item.label || title || 'Number';
        options.push({
          key: serializeStatSource(source),
          source,
          group: 'Stats & Fields',
          label,
          searchText: `${item.label || ''} ${item.valueLabel || ''} ${title}`,
          isBar: item.maxValue !== undefined,
          preview: item.maxValue !== undefined ? `${item.value}/${item.maxValue}` : String(item.value),
        });
      });
    } else if (widget.type === 'FORM') {
      (widget.data.formItems || []).forEach((item, itemIndex) => {
        const source: PartyStatSource = { kind: 'formItem', widgetId: widget.id, itemIndex };
        const label = title && item.name ? `${title}: ${item.name}` : item.name || title || 'Field';
        options.push({
          key: serializeStatSource(source),
          source,
          group: 'Stats & Fields',
          label,
          searchText: `${item.name || ''} ${item.valueLabel || ''} ${title}`,
          isBar: false,
          preview: item.value || '—',
        });
      });
    } else if (widget.type === 'MIXED_FIELDS') {
      (widget.data.mixedFields || []).forEach((field, fieldIndex) => {
        if (field.type === 'progress' || field.type === 'resource') {
          const source: PartyStatSource = { kind: 'mixedProgress', widgetId: widget.id, fieldIndex };
          const label = title && field.name ? `${title}: ${field.name}` : field.name || title || 'Progress';
          options.push({
            key: serializeStatSource(source),
            source,
            group: 'Bars & Pools',
            label,
            searchText: `${field.name || ''} ${title}`,
            isBar: true,
            preview: `${field.current}/${field.max}`,
          });
        } else if (field.type === 'number' || field.type === 'text' || field.type === 'menu') {
          const source: PartyStatSource = { kind: 'mixedValue', widgetId: widget.id, fieldIndex };
          const label = title && field.name ? `${title}: ${field.name}` : field.name || title || 'Field';
          options.push({
            key: serializeStatSource(source),
            source,
            group: 'Stats & Fields',
            label,
            searchText: `${field.name || ''} ${'valueLabel' in field ? field.valueLabel || '' : ''} ${title}`,
            isBar: false,
            preview: String(field.value ?? '—'),
          });
        }
      });
    }
  }

  // Track `@labels` originating from boolean toggle/condition/checkbox widgets so auto-matching skips them
  // (e.g. D&D 5e's `@Restrained` condition will not auto-match a `Stress` bar slot).
  const booleanLabelKeys = new Set<string>();
  for (const widget of widgets) {
    if (widget.type === 'TOGGLE_GROUP') {
      for (const item of widget.data.toggleItems || []) {
        if (item.name?.trim()) booleanLabelKeys.add(item.name.trim().toLowerCase());
      }
    } else if (widget.type === 'CHECKBOX') {
      for (const item of widget.data.checkboxItems || []) {
        if (item.name?.trim()) booleanLabelKeys.add(item.name.trim().toLowerCase());
      }
    } else if (widget.type === 'TOGGLE') {
      if (widget.data.fieldLabels?.value?.trim()) booleanLabelKeys.add(widget.data.fieldLabels.value.trim().toLowerCase());
    }
  }

  const labels = collectLabels(character);
  const labelKeys = Object.keys(labels).sort((a, b) => a.localeCompare(b));
  for (const labelName of labelKeys) {
    const val = labels[labelName];
    const maxCandidate = [`max_${labelName}`, `${labelName}_max`, `max${labelName}`].find((candidate) => (
      candidate in labels && typeof labels[candidate] === 'number'
    ));
    const source: PartyStatSource = maxCandidate && typeof val === 'number'
      ? { kind: 'label', label: labelName, maxLabel: maxCandidate }
      : { kind: 'label', label: labelName };
    options.push({
      key: serializeStatSource(source),
      source,
      group: 'Labels',
      label: `@${labelName}`,
      searchText: labelName,
      isBar: Boolean(maxCandidate && typeof val === 'number'),
      isConditionOrToggle: booleanLabelKeys.has(labelName.toLowerCase()),
      preview: maxCandidate && typeof val === 'number' ? `${val}/${labels[maxCandidate]}` : String(val),
    });
  }

  return options;
}

/** Auto-matches GM-requested party stat slots to the best matching widget or `@label` on a character. */
export function autoMapPartyStats(character: Character, slots: PartyStatSlot[]): PartyStatMapping {
  const options = listCharacterStatSources(character);
  const mapping: PartyStatMapping = {};
  const usedKeys = new Set<string>();

  for (const slot of slots) {
    const keywords = expandKeywords(slot);
    const isHealthSlot = keywords.includes('hp') || keywords.includes('health');
    let bestOption: PartyStatOption | null = null;
    let bestScore = 0;

    for (const option of options) {
      if (usedKeys.has(option.key)) continue;
      if (option.isConditionOrToggle) continue;
      const isLabel = option.source.kind === 'label';
      let score = scoreMatch(option.searchText, keywords, isLabel ? 12 : 0);

      if (slot.kind === 'bar') {
        if (option.source.kind === 'healthBar') {
          // A Health Bar widget is a strong default for any HP/health bar slot even when unnamed.
          score = Math.max(score, isHealthSlot ? 120 : 0);
          if (score > 0) score += 20;
        } else if (option.isBar && score > 0) {
          score += 15;
        }
      } else if (slot.kind === 'value') {
        if (!option.isBar && score > 0) score += 10;
      }

      if (score > bestScore) {
        bestScore = score;
        bestOption = option;
      }
    }

    if (bestOption && bestScore >= 50) {
      mapping[slot.id] = bestOption.source;
      usedKeys.add(bestOption.key);
    } else if (slot.kind === 'bar' && isHealthSlot) {
      const fallbackHealth = options.find((option) => option.source.kind === 'healthBar' && !usedKeys.has(option.key));
      if (fallbackHealth) {
        mapping[slot.id] = fallbackHealth.source;
        usedKeys.add(fallbackHealth.key);
      } else {
        mapping[slot.id] = { kind: 'none' };
      }
    } else {
      mapping[slot.id] = { kind: 'none' };
    }
  }

  return mapping;
}

function readStatSource(
  widgetsById: Map<string, Widget>,
  labels: Record<string, number | string>,
  slot: PartyStatSlot,
  source: PartyStatSource | undefined,
): PartyStatValue | null {
  if (!source || source.kind === 'none') return null;
  const fallbackColor = slot.color || getSemanticStatColor(slot.name, slot.kind);

  switch (source.kind) {
    case 'healthBar': {
      const widget = widgetsById.get(source.widgetId);
      if (!widget || widget.type !== 'HEALTH_BAR') return null;
      const value = widget.data.currentValue ?? 10;
      const max = widget.data.maxValue ?? 10;
      const temp = widget.data.enableTemporaryHp ? (Number(widget.data.temporaryValue) || 0) : 0;
      return {
        slotId: slot.id,
        name: slot.name,
        kind: slot.kind,
        color: slot.color || widget.data.fillColor || fallbackColor,
        value,
        max,
        ...(temp > 0 ? { temp } : {}),
      };
    }
    case 'progressBar':
    case 'thresholdTrack': {
      const widget = widgetsById.get(source.widgetId);
      if (!widget) return null;
      return {
        slotId: slot.id,
        name: slot.name,
        kind: slot.kind,
        color: slot.color || widget.data.fillColor || fallbackColor,
        value: Number(widget.data.currentValue) || 0,
        max: Number(widget.data.maxValue) || 0,
      };
    }
    case 'pool': {
      const widget = widgetsById.get(source.widgetId);
      if (!widget || widget.type !== 'POOL') return null;
      if (source.resourceIndex >= 0 && Array.isArray(widget.data.poolResources)) {
        const res = widget.data.poolResources[source.resourceIndex];
        if (!res) return null;
        return { slotId: slot.id, name: slot.name, kind: slot.kind, color: fallbackColor, value: res.current, max: res.max };
      }
      return {
        slotId: slot.id,
        name: slot.name,
        kind: slot.kind,
        color: fallbackColor,
        value: Number(widget.data.currentPool) || 0,
        max: Number(widget.data.maxPool) || 0,
      };
    }
    case 'mixedProgress': {
      const widget = widgetsById.get(source.widgetId);
      const field = widget?.data.mixedFields?.[source.fieldIndex];
      if (!field || (field.type !== 'progress' && field.type !== 'resource')) return null;
      return {
        slotId: slot.id,
        name: slot.name,
        kind: slot.kind,
        color: slot.color || (field.type === 'progress' ? field.fillColor : undefined) || fallbackColor,
        value: field.current,
        max: field.max,
      };
    }
    case 'numberItem': {
      const widget = widgetsById.get(source.widgetId);
      if (!widget || widget.type !== 'NUMBER') return null;
      if (source.itemIndex >= 0 && Array.isArray(widget.data.numberItems)) {
        const item = widget.data.numberItems[source.itemIndex];
        if (!item) return null;
        return {
          slotId: slot.id,
          name: slot.name,
          kind: slot.kind,
          color: fallbackColor,
          value: item.value,
          ...(item.maxValue !== undefined ? { max: item.maxValue } : {}),
        };
      }
      return {
        slotId: slot.id,
        name: slot.name,
        kind: slot.kind,
        color: fallbackColor,
        value: Number(widget.data.value) || 0,
        ...(widget.data.maxValue !== undefined ? { max: widget.data.maxValue } : {}),
      };
    }
    case 'displayNumber': {
      const widget = widgetsById.get(source.widgetId);
      const item = widget?.data.displayNumbers?.[source.itemIndex];
      if (!item) return null;
      return {
        slotId: slot.id,
        name: slot.name,
        kind: slot.kind,
        color: fallbackColor,
        value: item.value,
        ...(item.maxValue !== undefined ? { max: item.maxValue } : {}),
      };
    }
    case 'formItem': {
      const widget = widgetsById.get(source.widgetId);
      const item = widget?.data.formItems?.[source.itemIndex];
      if (!item) return null;
      const numeric = Number(item.value);
      return Number.isFinite(numeric) && item.value.trim() !== ''
        ? { slotId: slot.id, name: slot.name, kind: slot.kind, color: fallbackColor, value: numeric }
        : { slotId: slot.id, name: slot.name, kind: 'value', color: fallbackColor, text: item.value.slice(0, 32) };
    }
    case 'mixedValue': {
      const widget = widgetsById.get(source.widgetId);
      const field = widget?.data.mixedFields?.[source.fieldIndex];
      if (!field || !('value' in field)) return null;
      if (typeof field.value === 'number') {
        return { slotId: slot.id, name: slot.name, kind: slot.kind, color: fallbackColor, value: field.value };
      }
      const str = String(field.value ?? '');
      const numeric = Number(str);
      return Number.isFinite(numeric) && str.trim() !== ''
        ? { slotId: slot.id, name: slot.name, kind: slot.kind, color: fallbackColor, value: numeric }
        : { slotId: slot.id, name: slot.name, kind: 'value', color: fallbackColor, text: str.slice(0, 32) };
    }
    case 'label': {
      if (!(source.label in labels)) return null;
      const raw = labels[source.label];
      if (typeof raw === 'number') {
        const maxVal = source.maxLabel && typeof labels[source.maxLabel] === 'number'
          ? (labels[source.maxLabel] as number)
          : undefined;
        return {
          slotId: slot.id,
          name: slot.name,
          kind: slot.kind,
          color: fallbackColor,
          value: raw,
          ...(maxVal !== undefined ? { max: maxVal } : {}),
        };
      }
      return { slotId: slot.id, name: slot.name, kind: 'value', color: fallbackColor, text: String(raw).slice(0, 32) };
    }
  }
}

const AUTO_INITIATIVE_SLOT: PartyStatSlot = {
  id: '__auto_init__',
  name: 'Initiative',
  kind: 'value',
  hint: 'initiative',
};

function parseSignedNumeric(value: number | string | undefined): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/^\+/, '');
    if (cleaned === '') return undefined;
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return Math.round(parsed);
  }
  return undefined;
}

/** Lists embedded IMAGE widgets on a character for Portrait selection (regardless of raw image size). */
export function listCharacterPortraitSources(character: Character): PartyWidgetChoice[] {
  const choices: PartyWidgetChoice[] = [];
  for (const widget of allWidgets(character)) {
    if (widget.type !== 'IMAGE') continue;
    const url = widget.data.imageUrl;
    if (typeof url !== 'string' || !url.startsWith('data:image/')) continue;
    choices.push({
      widgetId: widget.id,
      label: widget.data.label?.trim() || 'Image',
    });
  }
  return choices;
}

/** Lists TOGGLE_GROUP (Conditions) and TIME_TRACKER (Temporary Effects) widgets for Conditions selection. */
export function listCharacterConditionSources(character: Character): PartyWidgetChoice[] {
  const choices: PartyWidgetChoice[] = [];
  for (const widget of allWidgets(character)) {
    if (widget.type === 'TOGGLE_GROUP') {
      const activeCount = (widget.data.toggleItems || []).filter((i) => i.active && i.name?.trim()).length;
      choices.push({
        widgetId: widget.id,
        label: widget.data.label?.trim() || 'Conditions',
        detail: `${activeCount} active`,
      });
    } else if (widget.type === 'TIME_TRACKER') {
      const activeCount = (widget.data.timedEffects || []).filter((e) => e.remainingSeconds > 0 && e.name?.trim()).length;
      choices.push({
        widgetId: widget.id,
        label: widget.data.label?.trim() || 'Temporary Effects',
        detail: `${activeCount} active`,
      });
    }
  }
  return choices;
}

/** Extracts active conditions from TOGGLE_GROUP and TIME_TRACKER widgets on a character (or a single chosen widget). */
export function extractActiveConditions(
  character: Character,
  source: PartyConditionsSource = { kind: 'auto' },
): PartyCondition[] {
  if (source.kind === 'none') return [];
  const seen = new Set<string>();
  const conditions: PartyCondition[] = [];
  const widgets = source.kind === 'widget'
    ? allWidgets(character).filter((w) => w.id === source.widgetId)
    : allWidgets(character);

  for (const widget of widgets) {
    if (widget.type === 'TOGGLE_GROUP') {
      for (const item of widget.data.toggleItems || []) {
        const name = item.name?.trim();
        if (!item.active || !name) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        conditions.push({ name: name.slice(0, 28), color: '#f97316' });
      }
    } else if (widget.type === 'TIME_TRACKER') {
      for (const effect of widget.data.timedEffects || []) {
        const name = effect.name?.trim();
        if (!name || effect.remainingSeconds <= 0) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        conditions.push({ name: name.slice(0, 28), color: '#0ea5e9' });
      }
    }
  }

  return conditions.slice(0, 12);
}

/** Finds the raw embedded data URL from the character's IMAGE widgets (any size, for async thumbnailing). */
export function extractRawCharacterPortrait(
  character: Character,
  source: PartyPortraitSource = { kind: 'auto' },
): string | undefined {
  if (source.kind === 'none') return undefined;
  const widgets = source.kind === 'imageWidget'
    ? allWidgets(character).filter((w) => w.id === source.widgetId)
    : allWidgets(character);
  for (const widget of widgets) {
    if (widget.type !== 'IMAGE') continue;
    const url = widget.data.imageUrl;
    if (typeof url === 'string' && url.startsWith('data:image/')) {
      return url;
    }
  }
  return undefined;
}

/** Finds a safe, compact embedded portrait image from the character's IMAGE widgets (or a chosen widget). */
export function extractCharacterPortrait(
  character: Character,
  source: PartyPortraitSource = { kind: 'auto' },
): string | undefined {
  const raw = extractRawCharacterPortrait(character, source);
  return raw && raw.length <= MAX_PORTRAIT_DATA_URL_LENGTH ? raw : undefined;
}

const PORTRAIT_THUMB_MAX_DIM = 256;

/**
 * Downscales and compresses an arbitrary embedded `data:image/` portrait into a crisp,
 * wire-safe thumbnail (<= 32 KB) suitable for Party Bar avatars and Grid Map tokens.
 */
export function compressPortraitDataUrl(dataUrl: string): Promise<string | undefined> {
  if (!dataUrl.startsWith('data:image/')) return Promise.resolve(undefined);
  if (dataUrl.length <= MAX_PORTRAIT_DATA_URL_LENGTH) return Promise.resolve(dataUrl);
  if (typeof document === 'undefined' || typeof Image === 'undefined') return Promise.resolve(undefined);

  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      try {
        const baseScale = Math.min(1, PORTRAIT_THUMB_MAX_DIM / Math.max(image.naturalWidth, image.naturalHeight, 1));
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        if (!context) {
          resolve(undefined);
          return;
        }
        let drawnScale = 0;
        const compressed = compressToBudget((scale, quality) => {
          if (scale !== drawnScale) {
            canvas.width = Math.max(1, Math.round(image.naturalWidth * baseScale * scale));
            canvas.height = Math.max(1, Math.round(image.naturalHeight * baseScale * scale));
            context.imageSmoothingQuality = 'high';
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            drawnScale = scale;
          }
          const webp = canvas.toDataURL('image/webp', quality);
          if (webp.startsWith('data:image/webp')) return webp;
          return canvas.toDataURL('image/jpeg', quality);
        }, TOKEN_IMAGE_MAX_BYTES);
        resolve(compressed.length <= MAX_PORTRAIT_DATA_URL_LENGTH ? compressed : undefined);
      } catch {
        resolve(undefined);
      }
    };
    image.onerror = () => resolve(undefined);
    image.src = dataUrl;
  });
}

/**
 * Automatically detects a character's initiative bonus (flat modifier) from mapped stats,
 * matching `@labels` (`@init`, `@initiative`, `@ini`), or widgets (`NUMBER`, `NUMBER_DISPLAY`, `FORM`, `MIXED_FIELDS`),
 * or reads from an explicit player override.
 */
export function extractInitiativeBonus(
  character: Character,
  mappedStats?: readonly PartyStatValue[],
  source: PartyInitiativeSource = { kind: 'auto' },
): number | undefined {
  if (source.kind === 'none') return undefined;
  const widgetsById = new Map(allWidgets(character).map((widget) => [widget.id, widget]));
  const labels = collectLabels(character);

  if (source.kind !== 'auto') {
    const stat = readStatSource(widgetsById, labels, AUTO_INITIATIVE_SLOT, source);
    return stat ? parseSignedNumeric(stat.value ?? stat.text) : undefined;
  }

  if (mappedStats) {
    const mappedInit = mappedStats.find((stat) => {
      const normalized = normalizeToken(stat.name);
      return INITIATIVE_SYNONYMS.includes(normalized) || INITIATIVE_SYNONYMS.includes(normalizeToken(stat.slotId));
    });
    if (mappedInit) {
      const val = parseSignedNumeric(mappedInit.value ?? mappedInit.text);
      if (val !== undefined) return val;
    }
  }

  const auto = autoMapPartyStats(character, [AUTO_INITIATIVE_SLOT]);
  const matched = auto[AUTO_INITIATIVE_SLOT.id];
  if (!matched || matched.kind === 'none') return undefined;

  const stat = readStatSource(widgetsById, labels, AUTO_INITIATIVE_SLOT, matched);
  if (!stat) return undefined;
  return parseSignedNumeric(stat.value ?? stat.text);
}

/** Describes what the automatic initiative detector matched on a character (for UI previews). */
export function describeAutoInitiative(
  character: Character,
  mappedStats?: readonly PartyStatValue[],
): { label: string; bonus: number } | null {
  if (mappedStats) {
    const mappedInit = mappedStats.find((stat) => {
      const normalized = normalizeToken(stat.name);
      return INITIATIVE_SYNONYMS.includes(normalized) || INITIATIVE_SYNONYMS.includes(normalizeToken(stat.slotId));
    });
    if (mappedInit) {
      const val = parseSignedNumeric(mappedInit.value ?? mappedInit.text);
      if (val !== undefined) return { label: mappedInit.name, bonus: val };
    }
  }
  const auto = autoMapPartyStats(character, [AUTO_INITIATIVE_SLOT]);
  const matched = auto[AUTO_INITIATIVE_SLOT.id];
  if (!matched || matched.kind === 'none') return null;
  const option = listCharacterStatSources(character).find((opt) => opt.key === serializeStatSource(matched));
  const bonus = extractInitiativeBonus(character, mappedStats, matched);
  if (bonus === undefined) return null;
  return { label: option?.label ?? 'Initiative', bonus };
}

/** Builds a compact, wire-safe party snapshot for a connected player's character. */
export function extractPartyMemberSnapshot(
  participantId: string,
  character: Character,
  slots: PartyStatSlot[],
  mapping: PartyStatMapping,
  shareSheetWithGm: boolean,
  overrides: PartyAutoFieldOverrides = {},
  resolvedPortrait?: string,
): PartyMemberSnapshot {
  const widgets = allWidgets(character);
  const widgetsById = new Map(widgets.map((widget) => [widget.id, widget]));
  const labels = collectLabels(character);

  const stats: PartyStatValue[] = [];
  for (const slot of slots) {
    const stat = readStatSource(widgetsById, labels, slot, mapping[slot.id]);
    if (stat) stats.push(stat);
  }

  const portrait = resolvedPortrait !== undefined
    ? (resolvedPortrait.length <= MAX_PORTRAIT_DATA_URL_LENGTH ? resolvedPortrait : undefined)
    : extractCharacterPortrait(character, overrides.portrait);
  const initiativeBonus = extractInitiativeBonus(character, stats, overrides.initiative);
  return {
    participantId,
    characterName: character.name.trim() || 'Character',
    ...(portrait ? { portrait } : {}),
    stats,
    conditions: extractActiveConditions(character, overrides.conditions),
    ...(initiativeBonus !== undefined ? { initiativeBonus } : {}),
    shareSheetWithGm,
    updatedAt: Date.now(),
  };
}

/**
 * Merges live party member data (or a local linked Health Bar widget) into a GridMapToken
 * for display, keeping custom unlinked attributes intact.
 */
export function resolveLiveGridMapToken(
  token: GridMapToken,
  partyMembers: readonly PartyMemberSnapshot[],
  localWidgets: readonly Widget[],
): GridMapToken {
  let attributes: GridMapTokenAttribute[] | undefined = token.attributes;
  let image = token.image;

  if (token.linkedParticipantId) {
    const member = partyMembers.find((entry) => entry.participantId === token.linkedParticipantId);
    if (member) {
      const synced: GridMapTokenAttribute[] = [];
      for (const stat of member.stats) {
        if (stat.kind === 'bar' && stat.value !== undefined && stat.max !== undefined) {
          synced.push({
            id: `party-bar-${stat.slotId}`,
            kind: 'bar',
            name: stat.name,
            value: stat.value,
            max: stat.max,
            color: stat.color || '#ef4444',
            showOnToken: true,
          });
        } else if (stat.value !== undefined) {
          synced.push({
            id: `party-val-${stat.slotId}`,
            kind: 'number',
            name: stat.name,
            value: stat.value,
            color: stat.color || '#475569',
            showOnToken: true,
          });
        } else if (stat.text) {
          synced.push({
            id: `party-txt-${stat.slotId}`,
            kind: 'text',
            name: stat.name,
            value: stat.text,
            color: stat.color || '#475569',
            showOnToken: true,
          });
        }
      }
      for (const condition of member.conditions) {
        synced.push({
          id: `party-cond-${condition.name.toLowerCase()}`,
          kind: 'condition',
          name: condition.name,
          color: condition.color || '#f97316',
          showOnToken: true,
        });
      }
      const manual = (token.attributes || []).filter((attr) => !attr.id.startsWith('party-'));
      attributes = [...synced, ...manual];
      if (!image && member.portrait) image = member.portrait;
    }
  } else if (token.linkedHealthWidgetId) {
    const health = localWidgets.find((widget) => widget.id === token.linkedHealthWidgetId && widget.type === 'HEALTH_BAR');
    if (health) {
      const syncedBar: GridMapTokenAttribute = {
        id: `health-link-${health.id}`,
        kind: 'bar',
        name: health.data.label?.trim() || 'HP',
        value: health.data.currentValue ?? 10,
        max: health.data.maxValue ?? 10,
        color: health.data.fillColor || '#ef4444',
        showOnToken: true,
      };
      const manual = (token.attributes || []).filter((attr) => !attr.id.startsWith('health-link-'));
      attributes = [syncedBar, ...manual];
    }
  }

  if (attributes === token.attributes && image === token.image) return token;
  return { ...token, image, attributes };
}
