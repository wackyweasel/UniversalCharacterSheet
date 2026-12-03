import { v4 as uuidv4 } from 'uuid';
import {
  Character,
  InventoryEncumbranceSettings,
  InventoryFieldTemplate,
  InventoryFieldType,
  InventoryFieldValue,
  InventoryItem,
  InventoryItemField,
  ItemEffect,
  NumericTargetReference,
  Widget,
  WidgetData,
  WidgetType,
} from '../types';

export const DEFAULT_INVENTORY_ENCUMBRANCE: InventoryEncumbranceSettings = {
  enabled: true,
  unit: 'kg',
  includeInGlobalLoad: true,
  showGlobalCounter: false,
};

export function getDefaultInventoryData(): Pick<
  WidgetData,
  'inventoryItems' | 'inventoryDefaultFields' | 'inventoryEncumbrance'
> {
  const defaultFields = [
    createInventoryFieldTemplate('Value', 'text'),
    createInventoryFieldTemplate('Notes', 'text'),
  ];

  return {
    inventoryItems: [],
    inventoryDefaultFields: ensureWeightTemplate(defaultFields),
    inventoryEncumbrance: { ...DEFAULT_INVENTORY_ENCUMBRANCE },
  };
}

/** A compendium is an inventory-style list with no weight or encumbrance. */
export function getDefaultCompendiumData(): Pick<WidgetData, 'inventoryItems' | 'inventoryDefaultFields'> {
  return {
    inventoryItems: [],
    inventoryDefaultFields: [],
  };
}

export function getDefaultInventoryFieldValue(type: InventoryFieldType): InventoryFieldValue {
  if (type === 'number') return 0;
  if (type === 'checkbox') return false;
  return '';
}

export function normalizeInventoryFieldType(type: InventoryFieldType): Exclude<InventoryFieldType, 'textarea'> {
  return type === 'textarea' ? 'text' : type;
}

export function coerceInventoryFieldValue(
  value: InventoryFieldValue,
  type: InventoryFieldType,
): InventoryFieldValue {
  if (type === 'number') {
    const numericValue = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(numericValue) ? numericValue : 0;
  }
  if (type === 'checkbox') return typeof value === 'boolean' ? value : Boolean(value);
  return typeof value === 'string' ? value : String(value);
}

export function createInventoryFieldTemplate(
  name: string,
  type: InventoryFieldType,
  reserved?: 'weight',
): InventoryFieldTemplate {
  const normalizedType = reserved === 'weight' ? 'number' : normalizeInventoryFieldType(type);
  return {
    id: uuidv4(),
    name: reserved === 'weight' ? 'Weight' : name,
    type: normalizedType,
    defaultValue: getDefaultInventoryFieldValue(normalizedType),
    reserved,
  };
}

export function createInventoryItemField(
  name: string,
  type: InventoryFieldType,
  value: InventoryFieldValue = getDefaultInventoryFieldValue(type),
  reserved?: 'weight',
  templateId?: string,
): InventoryItemField {
  const normalizedType = reserved === 'weight' ? 'number' : normalizeInventoryFieldType(type);
  return {
    id: uuidv4(),
    name: reserved === 'weight' ? 'Weight' : name,
    type: normalizedType,
    value: coerceInventoryFieldValue(value, normalizedType),
    reserved,
    templateId,
  };
}

export function createInventoryItem(
  name: string,
  templates: InventoryFieldTemplate[],
): InventoryItem {
  return {
    id: uuidv4(),
    name,
    fields: templates.map((template) => createInventoryItemField(
      template.name,
      template.type,
      template.defaultValue,
      template.reserved,
      template.id,
    )),
  };
}

export function normalizeInventoryQuantity(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const quantity = Number(value);
  return Number.isFinite(quantity) ? Math.max(0, Math.floor(quantity)) : undefined;
}

export function getInventoryItemQuantity(item: InventoryItem): number | undefined {
  return normalizeInventoryQuantity(item.quantity);
}

export function splitInventoryItem(
  item: InventoryItem,
  keptQuantity: number,
  splitQuantity: number,
  cloneSource = item,
): [InventoryItem, InventoryItem] | null {
  const quantity = getInventoryItemQuantity(item);
  const normalizedKeptQuantity = normalizeInventoryQuantity(keptQuantity);
  const normalizedSplitQuantity = normalizeInventoryQuantity(splitQuantity);
  if (
    quantity === undefined
    || normalizedKeptQuantity === undefined
    || normalizedSplitQuantity === undefined
    || normalizedKeptQuantity <= 0
    || normalizedSplitQuantity <= 0
    || normalizedKeptQuantity + normalizedSplitQuantity !== quantity
  ) return null;

  return [
    { ...item, quantity: normalizedKeptQuantity },
    {
      ...duplicateInventoryItem(cloneSource),
      quantity: normalizedSplitQuantity,
    },
  ];
}

export function duplicateInventoryItem(item: InventoryItem): InventoryItem {
  const id = uuidv4();
  const fields = item.fields.map((field) => ({ ...field, id: uuidv4() }));
  const ids = new Map([[item.id, id], ...item.fields.map((field, index) => [field.id, fields[index].id] as [string, string])]);
  return {
    ...item,
    id,
    fields,
    ...(item.effects ? { effects: cloneItemEffects(item.effects, ids), active: undefined } : {}),
  };
}

export function cloneItemEffects(effects: ItemEffect[] | undefined, ids = new Map<string, string>()): ItemEffect[] | undefined {
  return effects?.map((effect) => ({
    ...effect, id: uuidv4(), ...(effect.target ? { target: effect.target.kind === 'widget' && effect.target.entryId
      ? { ...effect.target, entryId: ids.get(effect.target.entryId) ?? effect.target.entryId } : { ...effect.target } } : {}),
  }));
}

export function cloneInventoryData(data: WidgetData): WidgetData {
  return {
    ...data,
    inventoryItems: data.inventoryItems?.map((item) => ({
      ...item,
      id: uuidv4(),
      fields: item.fields.map((field) => ({
        ...field,
        id: uuidv4(),
      })),
    })),
  };
}

export function linkInventoryFieldsToTemplates(
  fields: InventoryItemField[],
  templates: InventoryFieldTemplate[],
): InventoryItemField[] {
  const claimedTemplateIds = new Set<string>();
  const templateIds = new Set(templates.map((template) => template.id));
  const linkedFields = fields.map((field) => {
    const normalizedField = { ...field, type: normalizeInventoryFieldType(field.type) };
    let template = field.templateId && templateIds.has(field.templateId)
      ? templates.find((entry) => entry.id === field.templateId)
      : undefined;

    if (!template && field.reserved) {
      template = templates.find((entry) => entry.reserved === field.reserved && !claimedTemplateIds.has(entry.id));
    }
    if (!template) {
      template = templates.find((entry) => (
        !claimedTemplateIds.has(entry.id)
        && entry.name.trim().toLowerCase() === field.name.trim().toLowerCase()
        && normalizeInventoryFieldType(entry.type) === normalizedField.type
      ));
    }
    if (!template || claimedTemplateIds.has(template.id)) {
      return { ...normalizedField, templateId: undefined };
    }

    claimedTemplateIds.add(template.id);
    return { ...normalizedField, templateId: template.id };
  });

  const defaultFields = templates.flatMap((template) => {
    const field = linkedFields.find((entry) => entry.templateId === template.id);
    return field ? [field] : [];
  });
  const additionalFields = linkedFields.filter((field) => !field.templateId || !templateIds.has(field.templateId));
  return [...defaultFields, ...additionalFields];
}

export function ensureWeightTemplate(templates: InventoryFieldTemplate[]): InventoryFieldTemplate[] {
  const reservedIndex = templates.findIndex((template) => template.reserved === 'weight');
  if (reservedIndex >= 0) {
    return templates.map((template, index) => index === reservedIndex
      ? { ...template, name: 'Weight', type: 'number', defaultValue: coerceInventoryFieldValue(template.defaultValue, 'number'), reserved: 'weight' }
      : template);
  }

  const compatibleIndex = templates.findIndex((template) => (
    template.type === 'number' && template.name.trim().toLowerCase() === 'weight'
  ));
  if (compatibleIndex >= 0) {
    return templates.map((template, index) => index === compatibleIndex
      ? { ...template, name: 'Weight', type: 'number', defaultValue: coerceInventoryFieldValue(template.defaultValue, 'number'), reserved: 'weight' }
      : template);
  }

  return [createInventoryFieldTemplate('Weight', 'number', 'weight'), ...templates];
}

export function ensureItemWeight(item: InventoryItem): InventoryItem {
  const reservedIndex = item.fields.findIndex((field) => field.reserved === 'weight');
  if (reservedIndex >= 0) {
    return {
      ...item,
      fields: item.fields.map((field, index) => index === reservedIndex
        ? { ...field, name: 'Weight', type: 'number', value: coerceInventoryFieldValue(field.value, 'number'), reserved: 'weight' }
        : field),
    };
  }

  const compatibleIndex = item.fields.findIndex((field) => (
    field.type === 'number' && field.name.trim().toLowerCase() === 'weight'
  ));
  if (compatibleIndex >= 0) {
    return {
      ...item,
      fields: item.fields.map((field, index) => index === compatibleIndex
        ? { ...field, name: 'Weight', type: 'number', value: coerceInventoryFieldValue(field.value, 'number'), reserved: 'weight' }
        : field),
    };
  }

  return {
    ...item,
    fields: [createInventoryItemField('Weight', 'number', 0, 'weight'), ...item.fields],
  };
}

/** Flags the item's existing weight attribute as the standard one, without adding a weight when there is none. */
export function promoteItemWeight(item: InventoryItem): InventoryItem {
  const hasWeight = item.fields.some((field) => (
    field.reserved === 'weight' || (field.type === 'number' && field.name.trim().toLowerCase() === 'weight')
  ));
  return hasWeight ? ensureItemWeight(item) : item;
}

export function setInventoryEncumbranceEnabled(
  items: InventoryItem[],
  templates: InventoryFieldTemplate[],
  enabled: boolean,
): { items: InventoryItem[]; templates: InventoryFieldTemplate[] } {
  if (enabled) {
    return {
      items: items.map(ensureItemWeight),
      templates: ensureWeightTemplate(templates),
    };
  }

  return {
    items,
    templates: templates.filter((template) => template.reserved !== 'weight'),
  };
}

export function getInventoryItemWeight(item: InventoryItem): number {
  const weightField = item.fields.find((field) => field.reserved === 'weight');
  const weight = weightField?.type === 'number' ? Number(weightField.value) : 0;
  if (!Number.isFinite(weight)) return 0;
  const quantity = getInventoryItemQuantity(item);
  return weight * (quantity === undefined ? 1 : quantity);
}

export function getInventoryLoad(items: InventoryItem[]): number {
  return items.reduce((total, item) => total + getInventoryItemWeight(item), 0);
}

export function getCharacterGlobalInventoryLoad(character: Character | undefined): number {
  if (!character) return 0;
  return character.sheets.reduce((characterTotal, sheet) => (
    characterTotal + sheet.widgets.reduce((sheetTotal, widget) => {
      if (!isInventoryWidgetType(widget.type)) return sheetTotal;
      const settings = widget.data.inventoryEncumbrance;
      if (!settings?.enabled || !settings.includeInGlobalLoad) return sheetTotal;
      return sheetTotal + getInventoryLoad(widget.data.inventoryItems || []);
    }, 0)
  ), 0);
}

/** Widgets that hold inventory items: the list inventory, the slot-based one, the grid one and the codex. */
export function isInventoryWidgetType(type: WidgetType | undefined): type is 'INVENTORY' | 'INVENTORY_SLOTS' | 'INVENTORY_GRID' | 'COMPENDIUM' {
  return type === 'INVENTORY' || type === 'INVENTORY_SLOTS' || type === 'INVENTORY_GRID' || type === 'COMPENDIUM';
}

/** Where an item lives. Codex widgets track neither quantity nor weight. */
export interface InventoryItemEndpoint {
  type: WidgetType | undefined;
  tracksWeight: boolean;
}

export function getInventoryItemEndpoint(widget: Pick<Widget, 'type' | 'data'>): InventoryItemEndpoint {
  return {
    type: widget.type,
    tracksWeight: widget.type !== 'COMPENDIUM' && widget.data.inventoryEncumbrance?.enabled === true,
  };
}

function isQuantityField(field: InventoryItemField): boolean {
  return field.type === 'number'
    && !field.reserved
    && field.name.trim().toLowerCase() === 'quantity'
    && String(field.value).trim() !== '';
}

/** Follows an item's own numeric values when its quantity/attribute representation changes. */
export function remapInventoryItemTarget(ref: NumericTargetReference, source: InventoryItem, destination: InventoryItem, widgetId: string): NumericTargetReference | undefined {
  if (ref.kind !== 'widget') return undefined;
  if (ref.collection === 'inventoryItems' && ref.entryId === source.id && ref.field === 'quantity') {
    if (destination.quantity !== undefined) return { ...ref, widgetId, entryId: destination.id };
    if (source.quantity !== undefined) {
      const quantity = destination.fields[destination.fields.length - 1];
      if (quantity && isQuantityField(quantity)) return { ...ref, widgetId, collection: 'inventoryFields', entryId: quantity.id, field: 'value' };
    }
  }
  if (ref.collection === 'inventoryFields' && source.fields.some((field) => field.id === ref.entryId)) {
    if (destination.fields.some((field) => field.id === ref.entryId)) return { ...ref, widgetId };
    if (source.quantity === undefined && destination.quantity !== undefined && source.fields.find(isQuantityField)?.id === ref.entryId) {
      return { ...ref, widgetId, collection: 'inventoryItems', entryId: destination.id, field: 'quantity' };
    }
  }
  return undefined;
}

/** A codex shows an item's quantity and weight as ordinary attributes. */
export function toCodexItem(item: InventoryItem): InventoryItem {
  const quantity = getInventoryItemQuantity(item);
  if (quantity === undefined && !('quantity' in item) && !item.fields.some((field) => field.reserved)) return item;
  const { quantity: _quantity, ...rest } = item;
  const fields = item.fields.map((field) => (field.reserved ? { ...field, reserved: undefined } : field));
  return {
    ...rest,
    fields: quantity === undefined ? fields : [...fields, createInventoryItemField('Quantity', 'number', quantity)],
  };
}

/** The reverse of {@link toCodexItem}: a "Quantity" attribute becomes the item's real quantity. */
export function fromCodexItem(item: InventoryItem): InventoryItem {
  if (getInventoryItemQuantity(item) !== undefined) return item;
  const index = item.fields.findIndex(isQuantityField);
  if (index < 0) return item;
  const quantity = normalizeInventoryQuantity(item.fields[index].value);
  if (quantity === undefined) return item;
  return { ...item, quantity, fields: item.fields.filter((_, fieldIndex) => fieldIndex !== index) };
}

/** Prepares an item for another widget so its quantity and weight keep working there. */
export function adaptInventoryItem(
  item: InventoryItem,
  source: InventoryItemEndpoint,
  target: InventoryItemEndpoint,
): InventoryItem {
  const sourceIsCodex = source.type === 'COMPENDIUM';
  const targetIsCodex = target.type === 'COMPENDIUM';
  let adapted = item;
  if (targetIsCodex && !sourceIsCodex) adapted = toCodexItem(item);
  else if (!targetIsCodex && sourceIsCodex) adapted = fromCodexItem(item);
  return target.tracksWeight ? ensureItemWeight(adapted) : adapted;
}

export function getInventoryWidgetTerms(type: WidgetType | undefined): { title: string; noun: string } {
  return type === 'COMPENDIUM'
    ? { title: 'Codex', noun: 'entry' }
    : { title: 'Inventory', noun: 'item' };
}

function withSlot(item: InventoryItem, slotId: string | undefined): InventoryItem {
  if (item.slotId === slotId && !item.gridPosition) return item;
  const { gridPosition: _gridPosition, ...rest } = item;
  const next: InventoryItem = { ...rest, slotId };
  if (slotId === undefined) delete next.slotId;
  return next;
}

interface InventoryMoveResult {
  sourceItems: InventoryItem[];
  targetItems: InventoryItem[];
}

export function moveInventoryItemBetweenLists(
  sourceItems: InventoryItem[],
  targetItems: InventoryItem[],
  itemId: string,
  targetIndex: number,
  prepareForTarget: (item: InventoryItem) => InventoryItem = (item) => item,
): InventoryMoveResult | null {
  const sourceIndex = sourceItems.findIndex((item) => item.id === itemId);
  if (sourceIndex < 0) return null;

  if (sourceItems === targetItems) {
    const reordered = [...sourceItems];
    const [sourceItem] = reordered.splice(sourceIndex, 1);
    const movedItem = prepareForTarget(sourceItem);
    const adjustedTargetIndex = targetIndex > sourceIndex ? targetIndex - 1 : targetIndex;
    const insertionIndex = Math.max(0, Math.min(adjustedTargetIndex, reordered.length));
    const itemUnchanged = movedItem === sourceItem;
    if (insertionIndex === sourceIndex && itemUnchanged) return null;
    reordered.splice(insertionIndex, 0, movedItem);
    return { sourceItems: reordered, targetItems: reordered };
  }

  if (targetItems.some((item) => item.id === itemId)) return null;
  const movedItem = prepareForTarget(withSlot(sourceItems[sourceIndex], undefined));
  const nextSourceItems = sourceItems.filter((item) => item.id !== itemId);
  const nextTargetItems = [...targetItems];
  const insertionIndex = Math.max(0, Math.min(targetIndex, nextTargetItems.length));
  nextTargetItems.splice(insertionIndex, 0, movedItem);
  return { sourceItems: nextSourceItems, targetItems: nextTargetItems };
}

/**
 * Puts an item into a slot of a slots widget. When the slot is already full, its last item is
 * swapped out: it takes the dragged item's old slot, or its old position in a list.
 */
export function moveInventoryItemToSlot(
  sourceItems: InventoryItem[],
  targetItems: InventoryItem[],
  itemId: string,
  slotId: string,
  prepareForSource: (item: InventoryItem) => InventoryItem = (item) => item,
  prepareForTarget: (item: InventoryItem) => InventoryItem = (item) => item,
  slotCapacity = 1,
): InventoryMoveResult | null {
  const sourceIndex = sourceItems.findIndex((item) => item.id === itemId);
  if (sourceIndex < 0) return null;
  const item = sourceItems[sourceIndex];
  const sameList = sourceItems === targetItems;
  if (sameList ? item.slotId === slotId : targetItems.some((entry) => entry.id === itemId)) return null;

  const residents = targetItems.filter((entry) => entry.slotId === slotId && entry.id !== itemId);
  const occupant = residents.length >= slotCapacity ? residents[residents.length - 1] : undefined;
  const placedItem = withSlot(prepareForTarget(item), slotId);

  if (sameList) {
    const items = sourceItems.map((entry) => {
      if (entry.id === itemId) return placedItem;
      return occupant && entry.id === occupant.id ? withSlot(entry, item.slotId) : entry;
    });
    return { sourceItems: items, targetItems: items };
  }

  const nextSourceItems = sourceItems.filter((entry) => entry.id !== itemId);
  if (occupant) {
    const returnedItem = withSlot(prepareForSource(occupant), item.slotId);
    nextSourceItems.splice(sourceIndex, 0, returnedItem);
  }
  const nextTargetItems = targetItems.filter((entry) => entry.id !== occupant?.id);
  nextTargetItems.push(placedItem);
  return { sourceItems: nextSourceItems, targetItems: nextTargetItems };
}
