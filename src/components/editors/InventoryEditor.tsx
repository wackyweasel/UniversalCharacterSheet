import { useMemo } from 'react';
import { InventoryFieldTemplate, InventoryFieldType } from '../../types';
import { useStore } from '../../store/useStore';
import { getCompendiumSections, getWidgetItemTemplates } from '../../utils/compendium';
import { usePointerReorder } from '../../hooks';
import {
  coerceInventoryFieldValue,
  createInventoryFieldTemplate,
  DEFAULT_INVENTORY_ENCUMBRANCE,
  getInventoryWidgetTerms,
  normalizeInventoryFieldType,
  setInventoryEncumbranceEnabled,
} from '../../utils/inventory';
import { GripVerticalIcon, PlusIcon, TrashIcon } from '../icons';
import { Tooltip } from '../Tooltip';
import { LabeledNumberField } from './LabeledNumberField';
import { EditorProps } from './types';
import { CollapsibleSection } from './CollapsibleSection';
import { getAutoActivateItems } from '../../utils/itemEffects';

const FIELD_TYPES: { value: InventoryFieldType; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'checkbox', label: 'Checkbox' },
];

const inputClass = 'h-8 w-full rounded-button border border-theme-border bg-theme-paper px-2 text-xs text-theme-ink focus:border-theme-accent focus:outline-none';

export function InventoryEditor({
  widget,
  updateData,
  weightOptionsOnly = false,
}: EditorProps & { weightOptionsOnly?: boolean }) {
  const {
    inventoryItems = [],
    inventoryDefaultFields = [],
    inventoryCompendiumSectionId,
    fieldLabels = {},
    fieldFormulas = {},
  } = widget.data;
  const compendium = useStore((state) => state.characters.find((character) => character.id === state.activeCharacterId)?.compendium);
  const compendiumSections = useMemo(() => getCompendiumSections({ compendium }), [compendium]);
  const linkedSection = compendiumSections.find((section) => section.id === inventoryCompendiumSectionId);
  const linkedTemplates = useMemo(
    () => getWidgetItemTemplates(inventoryDefaultFields, { compendium }, linkedSection?.id).slice(inventoryDefaultFields.length),
    [inventoryDefaultFields, compendium, linkedSection?.id],
  );
  // Codex entries do not track weight.
  const hasWeight = widget.type !== 'COMPENDIUM';
  const { noun } = getInventoryWidgetTerms(widget.type);
  const encumbrance = widget.data.inventoryEncumbrance || DEFAULT_INVENTORY_ENCUMBRANCE;
  const {
    setRowRef: setAttributeRowRef,
    startDrag: startAttributeDrag,
    handleReorderKey: handleAttributeReorderKey,
  } = usePointerReorder({
    items: inventoryDefaultFields,
    onReorder: (fields) => updateData({ inventoryDefaultFields: fields }),
  });

  const updateTemplate = (id: string, update: Partial<InventoryFieldTemplate>) => {
    updateData({
      inventoryDefaultFields: inventoryDefaultFields.map((field) => field.id === id
        ? { ...field, ...update, type: normalizeInventoryFieldType(update.type ?? field.type) }
        : field),
    });
  };

  const changeTemplateType = (field: InventoryFieldTemplate, type: InventoryFieldType) => {
    if (field.reserved) return;
    updateTemplate(field.id, {
      type,
      defaultValue: coerceInventoryFieldValue(field.defaultValue, type),
    });
  };

  const setEncumbranceEnabled = (enabled: boolean) => {
    const normalized = setInventoryEncumbranceEnabled(inventoryItems, inventoryDefaultFields, enabled);
    updateData({
      inventoryItems: normalized.items,
      inventoryDefaultFields: normalized.templates,
      inventoryEncumbrance: { ...encumbrance, enabled },
    });
  };

  const updateEncumbrance = (update: Partial<typeof encumbrance>) => {
    updateData({ inventoryEncumbrance: { ...encumbrance, ...update } });
  };

  const setFieldLabel = (field: string, labelName: string | undefined) => {
    const updated = { ...fieldLabels };
    if (labelName) updated[field] = labelName;
    else delete updated[field];
    updateData({
      fieldLabels: updated,
      ...(labelName && encumbrance[field as 'localCapacity' | 'globalCapacity'] === undefined
        ? { inventoryEncumbrance: { ...encumbrance, [field]: 0 } }
        : {}),
    });
  };

  const setFieldFormula = (field: string, formula: string | undefined) => {
    const updated = { ...fieldFormulas };
    if (formula) updated[field] = formula;
    else delete updated[field];
    updateData({ fieldFormulas: updated });
  };

  const renderDefaultValue = (field: InventoryFieldTemplate) => {
    if (field.type === 'checkbox') {
      return (
        <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-button border border-theme-border px-2 text-xs">
          <input
            type="checkbox"
            checked={Boolean(field.defaultValue)}
            onChange={(event) => updateTemplate(field.id, { defaultValue: event.target.checked })}
            className="h-4 w-4 accent-theme-accent"
          />
          Checked by default
        </label>
      );
    }
    return (
      <input
        type={field.type === 'number' ? 'number' : 'text'}
        step={field.type === 'number' ? 'any' : undefined}
        value={String(field.defaultValue)}
        onChange={(event) => updateTemplate(field.id, {
          defaultValue: field.type === 'number'
            ? (event.target.value === '' ? '' : Number(event.target.value))
            : event.target.value,
        })}
        placeholder="Default value"
        className={inputClass}
      />
    );
  };

  return (
    <div className="widget-editor widget-editor--inventory space-y-4">

      {!weightOptionsOnly && <CollapsibleSection title="Item Effects">
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={getAutoActivateItems(widget)}
            onChange={(event) => updateData({ autoActivateItems: event.target.checked })} className="accent-theme-accent" />
          Automatically activate added items
        </label>
        <p className="mt-1 text-[11px] text-theme-muted">Applies to new items and items moved here, not items already present.</p>
      </CollapsibleSection>}

      {!weightOptionsOnly && <CollapsibleSection>
        <div className="widget-editor__section-heading">
          <div>
            <h3 id={`inventory-attributes-title-${widget.id}`}             className="widget-editor__section-title">New {noun} attributes</h3>
            <p className="mt-0.5 text-[11px] leading-4 text-theme-muted">
                          Added to every new {noun} and customizable on each {noun}.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="widget-editor__section-count">{inventoryDefaultFields.length}</span>
            <button
              type="button"
              onClick={() => updateData({
                inventoryDefaultFields: [...inventoryDefaultFields, createInventoryFieldTemplate('New attribute', 'text')],
              })}
              className="widget-control flex h-10 items-center gap-1 px-2 py-1 text-[11px]"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              Add attribute
            </button>
          </div>
        </div>

        <label className="mt-2 flex flex-col gap-1 text-xs">
          <span className="font-semibold">Also add the stat block of a Compendium section</span>
          <select
            value={compendiumSections.some((section) => section.id === inventoryCompendiumSectionId) ? inventoryCompendiumSectionId : ''}
            onChange={(event) => updateData({ inventoryCompendiumSectionId: event.target.value || undefined })}
            aria-label="Compendium section stat block"
            className={inputClass}
          >
            <option value="">None</option>
            {compendiumSections.map((section) => (
              <option key={section.id} value={section.id}>
                {section.name}{section.defaultFields?.length ? '' : ' (no stat block)'}
              </option>
            ))}
          </select>
          <span className="text-[11px] leading-4 text-theme-muted">New entries also start with the attributes of that section's stat block.</span>
        </label>

        <div className="mt-1.5 border-y border-theme-border">
          {inventoryDefaultFields.length === 0 && linkedTemplates.length === 0 && (
            <div className="px-3 py-3 text-center text-xs text-theme-muted">
              No default attributes
            </div>
          )}
          {inventoryDefaultFields.map((field) => (
            <div
              key={field.id}
              ref={(element) => {
                setAttributeRowRef(field.id, element);
              }}
              data-inventory-attribute-row="true"
              data-inventory-attribute-id={field.id}
              className="inventory-field-row inventory-field-row--defaults grid items-center gap-1.5 py-1.5"
            >
                <button
                  type="button"
                  onPointerDown={(event) => startAttributeDrag(field.id, event)}
                  onKeyDown={(event) => handleAttributeReorderKey(field.id, event)}
                  disabled={inventoryDefaultFields.length < 2}
                  aria-label={`Reorder ${field.name}`}
                  title="Drag to reorder. Arrow keys also work."
                  className="inventory-attribute-drag-handle flex h-10 w-6 touch-none items-center justify-center rounded-button text-theme-muted hover:text-theme-ink disabled:cursor-default disabled:opacity-30"
                >
                  <GripVerticalIcon className="h-3.5 w-3.5" />
                </button>
                <input
                  value={field.name}
                  disabled={Boolean(field.reserved)}
                  onChange={(event) => updateTemplate(field.id, { name: event.target.value })}
                  aria-label="Default attribute name"
                  className={`${inputClass} inventory-field-row__name`}
                />
                <select
                  value={normalizeInventoryFieldType(field.type)}
                  disabled={Boolean(field.reserved)}
                  onChange={(event) => changeTemplateType(field, event.target.value as InventoryFieldType)}
                  aria-label="Default attribute type"
                  className={`${inputClass} inventory-field-row__type`}
                >
                  {FIELD_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                </select>
                <div className="inventory-field-row__value min-w-0">
                  {renderDefaultValue(field)}
                </div>
                <Tooltip content={field.reserved ? 'Weight is required for encumbrance' : 'Remove default attribute'}>
                  <button
                    type="button"
                    disabled={Boolean(field.reserved)}
                    onClick={() => updateData({ inventoryDefaultFields: inventoryDefaultFields.filter((entry) => entry.id !== field.id) })}
                    className="inventory-field-row__delete widget-control h-10 w-10 text-red-500"
                    aria-label={`Remove ${field.name}`}
                  >
                    <TrashIcon className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
            </div>
          ))}
          {linkedTemplates.map((field) => (
            <div
              key={`linked-${field.id}`}
              data-linked-stat-block-row="true"
              className="inventory-field-row inventory-field-row--defaults grid items-center gap-1.5 py-1.5 opacity-70"
            >
              <span className="inventory-field-row__move" aria-hidden="true" />
              <input
                value={field.name}
                disabled
                readOnly
                aria-label="Stat block attribute name"
                className={`${inputClass} inventory-field-row__name`}
              />
              <select
                value={normalizeInventoryFieldType(field.type)}
                disabled
                aria-label="Stat block attribute type"
                className={`${inputClass} inventory-field-row__type`}
              >
                {FIELD_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
              </select>
              <input
                type="text"
                value={field.type === 'checkbox' ? (field.defaultValue ? 'Checked by default' : 'Unchecked by default') : String(field.defaultValue ?? '')}
                disabled
                readOnly
                aria-label="Stat block attribute default value"
                className={`${inputClass} inventory-field-row__value`}
              />
              <span className="inventory-field-row__delete" aria-hidden="true" />
            </div>
          ))}
        </div>
        {linkedSection && linkedTemplates.length > 0 && (
          <p className="mt-1 text-[11px] leading-4 text-theme-muted">
            Read-only attributes from the “{linkedSection.name}” stat block. Edit them in the Compendium.
          </p>
        )}
      </CollapsibleSection>}

      {hasWeight && <CollapsibleSection>
        <div className="widget-editor__section-heading">
          <h3 id={`inventory-weight-title-${widget.id}`} className="widget-editor__section-title">Weight &amp; encumbrance</h3>
        </div>
        <label className="flex cursor-pointer items-start gap-2">
          <input
            type="checkbox"
            checked={encumbrance.enabled}
            onChange={(event) => setEncumbranceEnabled(event.target.checked)}
            className="mt-0.5 h-4 w-4 flex-shrink-0 accent-theme-accent"
          />
          <span className="min-w-0">
            <span className="block text-xs font-semibold text-theme-ink">Calculate encumbrance</span>
            <span className="mt-0.5 block text-[11px] leading-4 text-theme-muted">
              Track item weight against container and global limits.
            </span>
          </span>
        </label>

        {encumbrance.enabled && (
          <div className="mt-3 space-y-3">
            <div className="space-y-2">
              <div>
                <h5 className="text-xs font-semibold text-theme-ink">Container load</h5>
                <p className="mt-0.5 text-[11px] leading-4 text-theme-muted">
                  Set an optional limit and the unit used for item weight.
                </p>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_82px] gap-2">
                <LabeledNumberField
                  value={encumbrance.localCapacity}
                  onChange={(value) => updateEncumbrance({ localCapacity: Math.max(0, value) })}
                  onClear={() => updateEncumbrance({ localCapacity: undefined })}
                  fieldLabel={fieldLabels.localCapacity}
                  onFieldLabelChange={(labelName) => setFieldLabel('localCapacity', labelName)}
                  formula={fieldFormulas.localCapacity}
                  onFormulaChange={(formula) => setFieldFormula('localCapacity', formula)}
                  min={0}
                  step={0.1}
                  placeholder="No limit"
                  hideStepperButtons
                  controlHeight="input"
                  renderRow={({ controls }) => (
                    <div>
                      <span className="mb-0.5 block text-[11px] font-medium text-theme-ink">Capacity</span>
                      {controls}
                    </div>
                  )}
                />
                <label>
                  <span className="mb-0.5 block text-[11px] font-medium text-theme-ink">Unit</span>
                  <input
                    value={encumbrance.unit}
                    onChange={(event) => updateEncumbrance({ unit: event.target.value })}
                    placeholder="kg"
                    className={inputClass}
                  />
                </label>
              </div>
            </div>

            <div className="border-t border-theme-border pt-3">
              <h5 className="text-xs font-semibold text-theme-ink">Global weight</h5>
              <p className="mt-0.5 text-[11px] leading-4 text-theme-muted">
                Control how this container contributes to and displays the character total.
              </p>

              <div className="mt-2 space-y-2">
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    checked={encumbrance.includeInGlobalLoad}
                    onChange={(event) => updateEncumbrance({ includeInGlobalLoad: event.target.checked })}
                    className="mt-0.5 h-4 w-4 flex-shrink-0 accent-theme-accent"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-theme-ink">Include in global weight</span>
                    <span className="block text-[11px] leading-4 text-theme-muted">Count this container's items in the character total.</span>
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    checked={encumbrance.showGlobalCounter}
                    onChange={(event) => updateEncumbrance({ showGlobalCounter: event.target.checked })}
                    className="mt-0.5 h-4 w-4 flex-shrink-0 accent-theme-accent"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-theme-ink">Show global weight on widget</span>
                    <span className="block text-[11px] leading-4 text-theme-muted">Display the character total below this container's load.</span>
                  </span>
                </label>

                {encumbrance.showGlobalCounter && (
                  <LabeledNumberField
                    value={encumbrance.globalCapacity}
                    onChange={(value) => updateEncumbrance({ globalCapacity: Math.max(0, value) })}
                    onClear={() => updateEncumbrance({ globalCapacity: undefined })}
                    fieldLabel={fieldLabels.globalCapacity}
                    onFieldLabelChange={(labelName) => setFieldLabel('globalCapacity', labelName)}
                    formula={fieldFormulas.globalCapacity}
                    onFormulaChange={(formula) => setFieldFormula('globalCapacity', formula)}
                    min={0}
                    step={0.1}
                    placeholder="No limit"
                    hideStepperButtons
                    controlHeight="input"
                    className="pl-6"
                    renderRow={({ controls }) => (
                      <div className="grid gap-1 sm:grid-cols-[120px_minmax(0,1fr)] sm:items-center sm:gap-2">
                        <span className="text-[11px] font-medium text-theme-ink">Global capacity</span>
                        {controls}
                      </div>
                    )}
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </CollapsibleSection>}
    </div>
  );
}
