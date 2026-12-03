import { v4 as uuidv4 } from 'uuid';
import type {
  Character,
  CompendiumSection,
  CompendiumTokenConfig,
  GridMapTokenSize,
  InventoryFieldTemplate,
  InventoryFieldType,
  InventoryGridCell,
  InventoryItem,
  InventoryItemField,
  ItemEffect,
  NumericTargetCollection,
  NumericTargetReference,
  Widget,
} from '../types';
import {
  adaptInventoryItem,
  cloneItemEffects,
  coerceInventoryFieldValue,
  createInventoryItemField,
  ensureWeightTemplate,
  fromCodexItem,
  getInventoryItemEndpoint,
  isInventoryWidgetType,
  linkInventoryFieldsToTemplates,
  normalizeInventoryQuantity,
  toCodexItem,
} from './inventory';
import { isGameIconName, isHexColor } from './gameIcons';
import { canPlaceShape, getGridOccupancy, getGridSize, getItemShape, normalizeShape, placeItemInGrid } from './inventoryGrid';
import { getSlotItems, getSlotMaxItems } from './inventorySlots';
import { stripCompendiumSectionImages } from './stripImages';

type CompendiumSource = Pick<Character, 'compendium'>;

export const COMPENDIUM_EXPORT_KIND = 'ucs-compendium';
export const COMPENDIUM_EXPORT_VERSION = 1;

const DEFAULT_SECTION_NAMES = ['Gear', 'Spells', 'Feats', 'NPCs'];
const FIELD_TYPES: InventoryFieldType[] = ['text', 'number', 'checkbox', 'textarea'];

export function getDefaultCompendiumSections(): CompendiumSection[] {
  return DEFAULT_SECTION_NAMES.map((name) => ({ id: `default-${name.toLowerCase()}`, name, items: [] }));
}

/** Sections in display order. A character that never edited its compendium shows the default sections. */
export function getCompendiumSections(character: CompendiumSource | undefined): CompendiumSection[] {
  return character?.compendium ?? getDefaultCompendiumSections();
}

/** The widget's own attribute templates plus the linked section's stat block. The widget wins when both define the same name and type. */
export function getWidgetItemTemplates(
  widgetTemplates: InventoryFieldTemplate[],
  character: CompendiumSource | undefined,
  sectionId: string | undefined,
): InventoryFieldTemplate[] {
  const sectionTemplates = sectionId
    ? getCompendiumSections(character).find((section) => section.id === sectionId)?.defaultFields
    : undefined;
  if (!sectionTemplates?.length) return widgetTemplates;
  const key = (template: InventoryFieldTemplate) => `${template.name.trim().toLowerCase()}:${template.type}`;
  const taken = new Set(widgetTemplates.map(key));
  const extra = sectionTemplates.filter((template) => !taken.has(key(template)));
  return extra.length > 0 ? [...widgetTemplates, ...extra] : widgetTemplates;
}

export function countCompendiumItems(sections: CompendiumSection[]): number {
  return sections.reduce((total, section) => total + section.items.length, 0);
}

function withSections<T extends CompendiumSource>(character: T, sections: CompendiumSection[]): T {
  return { ...character, compendium: sections };
}

export function addCompendiumSection<T extends CompendiumSource>(character: T, section: { id: string; name: string }): T {
  const name = section.name.trim();
  if (!name) return character;
  return withSections(character, [...getCompendiumSections(character), { id: section.id, name, items: [] }]);
}

export function renameCompendiumSection<T extends CompendiumSource>(character: T, sectionId: string, name: string): T {
  const trimmed = name.trim();
  const sections = getCompendiumSections(character);
  const current = sections.find((section) => section.id === sectionId);
  if (!trimmed || !current || current.name === trimmed) return character;
  return withSections(character, sections.map((section) => (section.id === sectionId ? { ...section, name: trimmed } : section)));
}

/** Deletes a section together with every entry in it. */
export function deleteCompendiumSection<T extends CompendiumSource>(character: T, sectionId: string): T {
  const sections = getCompendiumSections(character);
  if (!sections.some((section) => section.id === sectionId)) return character;
  return withSections(character, sections.filter((section) => section.id !== sectionId));
}

/** Updates a section's default stat-block attribute templates and/or default Grid Map token settings. */
export function updateCompendiumSectionTemplate<T extends CompendiumSource>(
  character: T,
  sectionId: string,
  template: {
    defaultFields?: InventoryFieldTemplate[];
    defaultToken?: CompendiumTokenConfig;
  },
): T {
  const sections = getCompendiumSections(character);
  if (!sections.some((section) => section.id === sectionId)) return character;
  const cleanFields = template.defaultFields?.filter((field) => field.name.trim().length > 0);
  const hasTokenConfig = Boolean(
    template.defaultToken
    && (
      template.defaultToken.color
      || template.defaultToken.size
      || template.defaultToken.image
      || template.defaultToken.hidden !== undefined
      || template.defaultToken.visionRadius !== undefined
      || template.defaultToken.hpGmOnly !== undefined
    ),
  );
  return withSections(
    character,
    sections.map((section) => {
      if (section.id !== sectionId) return section;
      const next: CompendiumSection = {
        id: section.id,
        name: section.name,
        items: section.items,
      };
      if (cleanFields && cleanFields.length > 0) next.defaultFields = cleanFields;
      if (hasTokenConfig && template.defaultToken) next.defaultToken = { ...template.defaultToken };
      return next;
    }),
  );
}

/** Adds an entry to a section (optionally before `beforeItemId`), or replaces the entry that has the same id. */
export function saveCompendiumItem<T extends CompendiumSource>(
  character: T,
  sectionId: string,
  item: InventoryItem,
  beforeItemId?: string | null,
): T {
  const sections = getCompendiumSections(character);
  if (!sections.some((section) => section.id === sectionId)) return character;
  return withSections(character, sections.map((section) => {
    if (section.id !== sectionId) return section;
    const exists = section.items.some((entry) => entry.id === item.id);
    if (exists) {
      return {
        ...section,
        items: section.items.map((entry) => (entry.id === item.id ? item : entry)),
      };
    }
    const beforeIndex = beforeItemId ? section.items.findIndex((entry) => entry.id === beforeItemId) : -1;
    if (beforeIndex < 0) {
      return { ...section, items: [...section.items, item] };
    }
    const nextItems = [...section.items];
    nextItems.splice(beforeIndex, 0, item);
    return { ...section, items: nextItems };
  }));
}

export function deleteCompendiumItem<T extends CompendiumSource>(character: T, sectionId: string, itemId: string): T {
  const sections = getCompendiumSections(character);
  const section = sections.find((entry) => entry.id === sectionId);
  if (!section?.items.some((item) => item.id === itemId)) return character;
  return withSections(character, sections.map((entry) => (
    entry.id === sectionId ? { ...entry, items: entry.items.filter((item) => item.id !== itemId) } : entry
  )));
}

/** Reorders an entry within a section or moves it into another section. */
export function moveCompendiumItem<T extends CompendiumSource>(
  character: T,
  options: {
    sourceSectionId: string;
    targetSectionId: string;
    itemId: string;
    /** Entry in the target section to insert before; null/undefined appends to the end. */
    beforeItemId?: string | null;
  },
): T {
  const { sourceSectionId, targetSectionId, itemId, beforeItemId } = options;
  const sections = getCompendiumSections(character);
  const sourceSection = sections.find((section) => section.id === sourceSectionId);
  const targetSection = sections.find((section) => section.id === targetSectionId);
  if (!sourceSection || !targetSection) return character;

  const sourceIndex = sourceSection.items.findIndex((entry) => entry.id === itemId);
  if (sourceIndex < 0) return character;
  if (sourceSectionId === targetSectionId && beforeItemId === itemId) return character;

  const movedItem = sourceSection.items[sourceIndex];

  if (sourceSectionId === targetSectionId) {
    const remaining = sourceSection.items.filter((entry) => entry.id !== itemId);
    const beforeIndex = beforeItemId ? remaining.findIndex((entry) => entry.id === beforeItemId) : -1;
    const insertIndex = beforeIndex >= 0 ? beforeIndex : remaining.length;
    if (insertIndex === sourceIndex) return character;
    const nextItems = [...remaining];
    nextItems.splice(insertIndex, 0, movedItem);
    return withSections(
      character,
      sections.map((section) => (section.id === sourceSectionId ? { ...section, items: nextItems } : section)),
    );
  }

  const nextSourceItems = sourceSection.items.filter((entry) => entry.id !== itemId);
  const targetBase = targetSection.items.some((entry) => entry.id === movedItem.id)
    ? { ...movedItem, id: uuidv4() }
    : movedItem;
  const beforeIndex = beforeItemId ? targetSection.items.findIndex((entry) => entry.id === beforeItemId) : -1;
  const insertIndex = beforeIndex >= 0 ? beforeIndex : targetSection.items.length;
  const nextTargetItems = [...targetSection.items];
  nextTargetItems.splice(insertIndex, 0, targetBase);

  return withSections(
    character,
    sections.map((section) => {
      if (section.id === sourceSectionId) return { ...section, items: nextSourceItems };
      if (section.id === targetSectionId) return { ...section, items: nextTargetItems };
      return section;
    }),
  );
}

/** Copies the compendium, e.g. when creating a character from a preset. */
export function copyCompendiumData(source: CompendiumSource): CompendiumSource {
  return source.compendium ? { compendium: JSON.parse(JSON.stringify(source.compendium)) } : {};
}

function stripHtml(html: string): string {
  return new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
}

/** Plain text of an entry's description, for previews and search. */
export function getCompendiumDescriptionText(item: InventoryItem): string {
  return item.description ? stripHtml(item.description).replace(/\s+/g, ' ').trim() : '';
}

export const MAX_TAG_LENGTH = 30;
export const MAX_TAGS_PER_ENTRY = 12;

/** Trims and collapses whitespace, drops empty and repeated tags (ignoring case), and limits length and count. */
export function normalizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const tag = entry.replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LENGTH).trim();
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= MAX_TAGS_PER_ENTRY) break;
  }
  return tags;
}

/** Every distinct tag used by the sections' entries, sorted, with how many entries use it. */
export function collectCompendiumTags(sections: CompendiumSection[]): { tag: string; count: number }[] {
  const counts = new Map<string, { tag: string; count: number }>();
  sections.forEach((section) => section.items.forEach((item) => {
    normalizeTags(item.tags).forEach((tag) => {
      const existing = counts.get(tag.toLowerCase());
      if (existing) existing.count += 1;
      else counts.set(tag.toLowerCase(), { tag, count: 1 });
    });
  }));
  return Array.from(counts.values()).sort((a, b) => a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' }));
}

/** Whether the entry has every one of the tags (ignoring case). No tags selected matches everything. */
export function compendiumItemHasTags(item: InventoryItem, tags: readonly string[]): boolean {
  if (tags.length === 0) return true;
  const own = new Set(normalizeTags(item.tags).map((tag) => tag.toLowerCase()));
  return tags.every((tag) => own.has(tag.toLowerCase()));
}

export function compendiumItemMatches(item: InventoryItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    item.name,
    ...(item.tags ?? []),
    ...item.fields.flatMap((field) => [field.name, String(field.value)]),
    getCompendiumDescriptionText(item),
  ].join('\n').toLowerCase();
  return haystack.includes(needle);
}

/** Converts a widget item into a standalone compendium entry with fresh ids. */
export function createCompendiumEntryFromItem(item: InventoryItem): InventoryItem | null {
  const name = item.name.trim();
  if (!name) return null;
  const { slotId: _slotId, active: _active, gridPosition: _gridPosition, description, ...rest } = item;
  const trimmedDescription = description?.trim() ? description : undefined;
  return toCodexItem({
    ...rest,
    id: uuidv4(),
    name,
    ...(trimmedDescription ? { description: trimmedDescription } : {}),
    fields: item.fields.map((field) => ({ ...field, id: uuidv4(), templateId: undefined })),
    ...(item.effects ? { effects: cloneItemEffects(item.effects) } : {}),
  });
}

/**
 * Builds a new item for an inventory, equipment or compendium widget from a compendium entry.
 * Attributes matching the widget's default attributes fill them in; the rest stay as additional attributes.
 */
export function instantiateCompendiumItem(
  item: InventoryItem,
  templates: InventoryFieldTemplate[],
  options: { allowQuantity?: boolean } = {},
): InventoryItem {
  const { slotId: _slotId, active: _active, gridPosition: _gridPosition, tags: _tags, ...entry } = item;
  const source = options.allowQuantity === false ? toCodexItem(entry) : fromCodexItem(entry);
  const { quantity, ...rest } = source;
  const tracksWeight = templates.some((template) => template.reserved === 'weight');
  // Without encumbrance a weight is just another attribute.
  const fields = source.fields.map((field) => ({
    ...field,
    id: uuidv4(),
    reserved: tracksWeight ? field.reserved : undefined,
    templateId: undefined,
  }));
  const linked = linkInventoryFieldsToTemplates(fields, templates);
  const defaultFields = templates.map((template) => {
    const existing = linked.find((field) => field.templateId === template.id);
    if (!existing) {
      return createInventoryItemField(template.name, template.type, template.defaultValue, template.reserved, template.id);
    }
    return template.reserved
      ? { ...existing, name: template.name, type: template.type, value: coerceInventoryFieldValue(existing.value, template.type), reserved: template.reserved }
      : existing;
  });
  const additionalFields = linked.filter((field) => !field.templateId);

  return {
    ...rest,
    id: uuidv4(),
    ...(quantity !== undefined ? { quantity } : {}),
    fields: [...defaultFields, ...additionalFields],
    ...(item.effects ? { effects: cloneItemEffects(item.effects) } : {}),
  };
}

class InvalidEffectImport extends Error {}

const TARGET_COLLECTIONS: NumericTargetCollection[] = [
  'numberItems', 'displayNumbers', 'mixedFields', 'poolResources', 'clockItems',
  'trackThresholds', 'xpLevels', 'dicePoolComponents', 'diceGroups', 'initiativePool',
  'rollTableItems', 'inventorySlots', 'inventoryItems', 'inventoryFields', 'tableCells',
  'spellLevels', 'stepDiceItems', 'walletCurrencies', 'skillNodes', 'actionTypes',
];

function sanitizeEffects(value: unknown): ItemEffect[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new InvalidEffectImport('Item effects must be a list.');
  return value.map((effect: unknown) => {
    if (!effect || typeof effect !== 'object') throw new InvalidEffectImport('An item effect is invalid.');
    const raw = effect as Record<string, unknown>;
    if (typeof raw.amount !== 'number' || !Number.isFinite(raw.amount)) throw new InvalidEffectImport('An item effect has an invalid amount.');
    let target: NumericTargetReference | undefined;
    if (raw.target !== undefined) {
      if (!raw.target || typeof raw.target !== 'object') throw new InvalidEffectImport('An item effect has an invalid target.');
      const ref = raw.target as Record<string, unknown>;
      if (ref.kind === 'variable' && typeof ref.variableId === 'string' && ref.variableId) target = { kind: 'variable', variableId: ref.variableId };
      else if (ref.kind === 'widget' && typeof ref.widgetId === 'string' && ref.widgetId && typeof ref.field === 'string' && ref.field) {
        if (ref.collection !== undefined && (!TARGET_COLLECTIONS.includes(ref.collection as NumericTargetCollection) || typeof ref.entryId !== 'string' || !ref.entryId)) throw new InvalidEffectImport('An item effect has an invalid nested target.');
        target = {
          kind: 'widget', widgetId: ref.widgetId, field: ref.field,
          ...(ref.collection !== undefined ? { collection: ref.collection as NumericTargetCollection, entryId: String(ref.entryId) } : {}),
        };
      } else throw new InvalidEffectImport('An item effect has an invalid target.');
    }
    return {
      id: uuidv4(), amount: raw.amount, target,
      ...(typeof raw.targetName === 'string' ? { targetName: raw.targetName } : {}),
      ...(raw.allowExceedLimits === true ? { allowExceedLimits: true } : {}),
    };
  });
}

/**
 * Instantiates a copy of a compendium entry and inserts it into an Inventory, Equipment or Codex widget.
 */
export function copyCompendiumItemToWidgetData(
  entry: InventoryItem,
  widget: Pick<Widget, 'type' | 'data'>,
  options: { targetIndex?: number; targetSlotId?: string; targetCell?: InventoryGridCell } = {},
): { items: InventoryItem[]; createdItem: InventoryItem } | null {
  if (!isInventoryWidgetType(widget.type)) return null;
  const currentItems = widget.data.inventoryItems ?? [];
  const endpoint = getInventoryItemEndpoint(widget);
  const templates = endpoint.tracksWeight
    ? ensureWeightTemplate(widget.data.inventoryDefaultFields ?? [])
    : (widget.data.inventoryDefaultFields ?? []);

  if (widget.type === 'INVENTORY_GRID') {
    if (options.targetSlotId !== undefined) return null;
    const instantiated = adaptInventoryItem(instantiateCompendiumItem(entry, templates, { allowQuantity: true }), endpoint, endpoint);
    const size = getGridSize(widget.data);
    // Without a drop square the item takes the first free spot; a drop square must fit exactly.
    const createdItem = options.targetCell
      ? (canPlaceShape(getItemShape(instantiated), options.targetCell, size, getGridOccupancy(currentItems, size))
        ? { ...instantiated, gridPosition: { x: options.targetCell.x, y: options.targetCell.y } }
        : null)
      : placeItemInGrid(currentItems, instantiated, size);
    return createdItem ? { items: [...currentItems, createdItem], createdItem } : null;
  }
  if (options.targetCell !== undefined) return null;

  if (widget.type === 'INVENTORY_SLOTS') {
    if (!options.targetSlotId) return null;
    const slot = widget.data.inventorySlots?.find((candidate) => candidate.id === options.targetSlotId);
    if (!slot) return null;
    if (getSlotItems(currentItems, slot.id).length >= getSlotMaxItems(slot)) return null;
    const instantiated = instantiateCompendiumItem(entry, templates, { allowQuantity: true });
    const createdItem: InventoryItem = {
      ...adaptInventoryItem(instantiated, endpoint, endpoint),
      slotId: slot.id,
    };
    return { items: [...currentItems, createdItem], createdItem };
  }

  if (options.targetSlotId !== undefined) return null;
  const isCodex = widget.type === 'COMPENDIUM';
  const instantiated = instantiateCompendiumItem(entry, templates, { allowQuantity: !isCodex });
  const createdItem = adaptInventoryItem(instantiated, endpoint, endpoint);
  const nextItems = [...currentItems];
  const insertionIndex = options.targetIndex === undefined
    ? nextItems.length
    : Math.max(0, Math.min(options.targetIndex, nextItems.length));
  nextItems.splice(insertionIndex, 0, createdItem);
  return { items: nextItems, createdItem };
}

function sanitizeField(value: unknown): InventoryItemField | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.name !== 'string') return null;
  const type = FIELD_TYPES.includes(raw.type as InventoryFieldType) ? (raw.type as InventoryFieldType) : 'text';
  const rawValue = typeof raw.value === 'string' || typeof raw.value === 'number' || typeof raw.value === 'boolean' ? raw.value : '';
  const reserved = raw.reserved === 'weight' ? 'weight' : undefined;
  return {
    ...createInventoryItemField(raw.name, type, coerceInventoryFieldValue(rawValue, type), reserved),
    ...(typeof raw.valueLabel === 'string' && raw.valueLabel ? { valueLabel: raw.valueLabel } : {}),
    ...(typeof raw.valueFormula === 'string' && raw.valueFormula ? { valueFormula: raw.valueFormula } : {}),
  };
}

const TOKEN_SIZE_SET = new Set<GridMapTokenSize>(['tiny', 'medium', 'large', 'huge', 'gargantuan']);

function sanitizeTokenConfig(value: unknown): CompendiumTokenConfig | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const config: CompendiumTokenConfig = {};
  if (typeof raw.color === 'string' && raw.color.trim()) config.color = raw.color.trim();
  if (typeof raw.size === 'string' && TOKEN_SIZE_SET.has(raw.size as GridMapTokenSize)) config.size = raw.size as GridMapTokenSize;
  if (typeof raw.image === 'string' && raw.image.startsWith('data:image/')) config.image = raw.image;
  if (typeof raw.hidden === 'boolean') config.hidden = raw.hidden;
  if (typeof raw.visionRadius === 'number' && Number.isFinite(raw.visionRadius)) config.visionRadius = Math.max(0, Math.min(30, raw.visionRadius));
  if (typeof raw.hpGmOnly === 'boolean') config.hpGmOnly = raw.hpGmOnly;
  return Object.keys(config).length > 0 ? config : undefined;
}

function sanitizeTemplateField(value: unknown): InventoryFieldTemplate | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) return null;
  const type = FIELD_TYPES.includes(raw.type as InventoryFieldType) ? (raw.type as InventoryFieldType) : 'text';
  const rawDefault = typeof raw.defaultValue === 'string' || typeof raw.defaultValue === 'number' || typeof raw.defaultValue === 'boolean'
    ? coerceInventoryFieldValue(raw.defaultValue, type)
    : coerceInventoryFieldValue('', type);
  return {
    id: uuidv4(),
    name,
    type,
    defaultValue: rawDefault,
  };
}

function sanitizeItem(value: unknown): InventoryItem | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) return null;
  const quantity = normalizeInventoryQuantity(raw.quantity);
  const image = typeof raw.image === 'string' && raw.image.startsWith('data:image/') ? raw.image : undefined;
  const icon = !image && isGameIconName(raw.icon) ? raw.icon : undefined;
  const iconColor = icon && isHexColor(raw.iconColor) ? raw.iconColor.toLowerCase() : undefined;
  const shape = Array.isArray(raw.shape) ? normalizeShape(raw.shape) : undefined;
  const tags = normalizeTags(raw.tags);
  const token = sanitizeTokenConfig(raw.token);
  return toCodexItem({
    id: uuidv4(),
    name,
    ...(quantity !== undefined ? { quantity } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(shape && shape.length > 1 ? { shape } : {}),
    ...(image ? { image } : {}),
    ...(icon ? { icon } : {}),
    ...(iconColor ? { iconColor } : {}),
    ...(typeof raw.description === 'string' && raw.description.trim() ? { description: raw.description } : {}),
    fields: (Array.isArray(raw.fields) ? raw.fields : []).flatMap((field) => sanitizeField(field) ?? []),
    ...(raw.effects !== undefined ? { effects: sanitizeEffects(raw.effects) } : {}),
    ...(token ? { token } : {}),
  });
}

function sanitizeSection(value: unknown): CompendiumSection | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) return null;
  const defaultFields = Array.isArray(raw.defaultFields)
    ? raw.defaultFields.flatMap((field) => sanitizeTemplateField(field) ?? [])
    : [];
  const defaultToken = sanitizeTokenConfig(raw.defaultToken);
  return {
    id: uuidv4(),
    name,
    items: (Array.isArray(raw.items) ? raw.items : []).flatMap((item) => sanitizeItem(item) ?? []),
    ...(defaultFields.length > 0 ? { defaultFields } : {}),
    ...(defaultToken ? { defaultToken } : {}),
  };
}

export function serializeCompendium(
  sections: CompendiumSection[],
  options: { excludeImages?: boolean } = {},
): string {
  const source = options.excludeImages ? sections.map(stripCompendiumSectionImages) : sections;
  return JSON.stringify({
    kind: COMPENDIUM_EXPORT_KIND,
    version: COMPENDIUM_EXPORT_VERSION,
    sections: source.map((section) => ({
      name: section.name,
      ...(section.defaultFields && section.defaultFields.length > 0 ? { defaultFields: section.defaultFields } : {}),
      ...(section.defaultToken ? { defaultToken: section.defaultToken } : {}),
      items: section.items.map(({ slotId: _slotId, active: _active, gridPosition: _gridPosition, ...item }) => item),
    })),
  }, null, 2);
}

export type CompendiumImportParse =
  | { ok: true; sections: CompendiumSection[] }
  | { ok: false; error: string };

/** Reads exported compendium JSON (or a bare list of sections). Every section, entry and attribute gets a fresh id. */
export function parseCompendiumImport(text: string): CompendiumImportParse {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Enter valid JSON before importing the compendium.' };
  }
  const rawSections = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { sections?: unknown }).sections)
      ? (data as { sections: unknown[] }).sections
      : null;
  if (!rawSections) return { ok: false, error: 'This JSON does not contain a compendium.' };
  let sections: CompendiumSection[];
  try {
    sections = rawSections.flatMap((section) => sanitizeSection(section) ?? []);
  } catch (error) {
    if (error instanceof InvalidEffectImport) return { ok: false, error: error.message };
    throw error;
  }
  if (sections.length === 0) return { ok: false, error: 'This JSON does not contain any compendium sections.' };
  return { ok: true, sections };
}

export interface CompendiumMergeResult {
  sections: CompendiumSection[];
  addedSections: number;
  addedItems: number;
  /** Entries left out because their section already has an entry with the same name. */
  skippedItems: number;
}

const normalizeName = (name: string) => name.trim().toLowerCase();

/** Adds imported entries to the sections that share their name, creating sections that don't exist yet. */
export function mergeCompendiumSections(existing: CompendiumSection[], imported: CompendiumSection[]): CompendiumMergeResult {
  const sections = existing.map((section) => ({ ...section, items: [...section.items] }));
  let addedSections = 0;
  let addedItems = 0;
  let skippedItems = 0;

  for (const incoming of imported) {
    let target = sections.find((section) => normalizeName(section.name) === normalizeName(incoming.name));
    if (!target) {
      target = {
        id: uuidv4(),
        name: incoming.name,
        items: [],
        ...(incoming.defaultFields && incoming.defaultFields.length > 0 ? { defaultFields: incoming.defaultFields } : {}),
        ...(incoming.defaultToken ? { defaultToken: incoming.defaultToken } : {}),
      };
      sections.push(target);
      addedSections += 1;
    } else {
      if (!target.defaultFields?.length && incoming.defaultFields?.length) target.defaultFields = incoming.defaultFields;
      if (!target.defaultToken && incoming.defaultToken) target.defaultToken = incoming.defaultToken;
    }
    for (const item of incoming.items) {
      if (target.items.some((entry) => normalizeName(entry.name) === normalizeName(item.name))) {
        skippedItems += 1;
      } else {
        target.items.push(item);
        addedItems += 1;
      }
    }
  }

  return { sections, addedSections, addedItems, skippedItems };
}

export type CompendiumImportMode = 'add' | 'replace';

/** Discards the existing sections and keeps only the imported ones. */
export function replaceCompendiumSections(imported: CompendiumSection[]): CompendiumMergeResult {
  const sections = imported.map((section) => ({ ...section, items: [...section.items] }));
  return { sections, addedSections: sections.length, addedItems: countCompendiumItems(sections), skippedItems: 0 };
}

export function describeCompendiumReplace(result: Pick<CompendiumMergeResult, 'addedSections' | 'addedItems'>): string {
  const entries = `${result.addedItems} ${result.addedItems === 1 ? 'entry' : 'entries'}`;
  const sections = `${result.addedSections} ${result.addedSections === 1 ? 'section' : 'sections'}`;
  return `Replaced the compendium with ${entries} in ${sections}.`;
}

export function describeCompendiumImport(result: Pick<CompendiumMergeResult, 'addedSections' | 'addedItems' | 'skippedItems'>): string {
  const parts = [`Imported ${result.addedItems} ${result.addedItems === 1 ? 'entry' : 'entries'}`];
  if (result.addedSections > 0) parts[0] += ` and ${result.addedSections} new ${result.addedSections === 1 ? 'section' : 'sections'}`;
  if (result.skippedItems > 0) parts.push(`${result.skippedItems} skipped because an entry with the same name already exists`);
  return `${parts.join(', ')}.`;
}
