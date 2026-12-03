import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CompendiumSection,
  CompendiumTokenConfig,
  GridMapTokenSize,
  InventoryFieldTemplate,
  InventoryFieldType,
  InventoryItem,
  InventoryItemField,
} from '../../types';
import { TOKEN_SIZES, TOKEN_SIZE_NAMES, readCompendiumItemImage, readTokenImage } from '../../utils/gridMapTokens';
import { resolveCompendiumTokenConfig } from '../../utils/compendiumToken';
import {
  coerceInventoryFieldValue,
  createInventoryItem,
  createInventoryItemField,
  ensureItemWeight,
  linkInventoryFieldsToTemplates,
  normalizeInventoryFieldType,
  normalizeInventoryQuantity,
  promoteItemWeight,
  toCodexItem,
} from '../../utils/inventory';
import { usePointerReorder } from '../../hooks';
import { useStore } from '../../store/useStore';
import { createCompendiumEntryFromItem, getCompendiumSections, instantiateCompendiumItem } from '../../utils/compendium';
import { GripVerticalIcon, PlusIcon, TrashIcon, UploadIcon, XIcon } from '../icons';
import { TextFormulaControls } from '../editors/TextFormulaControls';
import { RichTextField } from '../RichTextField';
import { Tooltip } from '../Tooltip';
import { VariableLabelControl } from '../VariableLabelControl';
import { AddMultipleToggle } from './StructureDialogControls';
import { ItemEffectsEditor } from './ItemEffectsEditor';
import { getItemEffectBaseValues } from '../../utils/itemEffects';
import { isTutorialStep, useTutorialStore } from '../../store/useTutorialStore';

interface InventoryItemDialogProps {
  item?: InventoryItem;
  defaultFields: InventoryFieldTemplate[];
  onClose: () => void;
  onSave: (item: InventoryItem) => void;
  onDelete?: () => void;
  onClone?: (item: InventoryItem) => void;
  /** Offers the "Keep adding items" toggle for new items. Disabled for single-item containers like slots. */
  allowAddMultiple?: boolean;
  /** What an item is called in the UI ("item" for inventories, "entry" for compendiums). */
  noun?: string;
  /** Offers quantity tracking. Disabled for compendiums. */
  allowQuantity?: boolean;
  /** Offers filling a new item from the character's compendium and saving the item to it. Disabled in the compendium panel itself. */
  allowCompendium?: boolean;
  /** Offers an optional standard weight attribute instead of a fixed default one. Used by the compendium panel. */
  optionalWeight?: boolean;
  /** Offers an optional compressed item/entry image picker. */
  allowImage?: boolean;
  /** Offers Grid Map token appearance/visibility settings (used for Compendium entries / enemies). */
  allowTokenSettings?: boolean;
  /** Optional section-level default token settings inherited unless overridden on this entry. */
  sectionDefaultToken?: CompendiumTokenConfig;
}

const FIELD_TYPES: { value: Exclude<InventoryFieldType, 'textarea'>; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'checkbox', label: 'Checkbox' },
];

const inputClass = 'h-8 w-full rounded-button border border-theme-border bg-theme-paper px-2 text-xs text-theme-ink focus:border-theme-accent focus:outline-none';

export default function InventoryItemDialog({
  item,
  defaultFields,
  onClose,
  onSave,
  onDelete,
  onClone,
  allowAddMultiple = true,
  noun = 'item',
  allowQuantity = true,
  allowCompendium = true,
  optionalWeight = false,
  allowImage = false,
  allowTokenSettings = false,
  sectionDefaultToken,
}: InventoryItemDialogProps) {
  const nounLabel = noun.charAt(0).toUpperCase() + noun.slice(1);
  const nounPlural = noun === 'entry' ? 'entries' : `${noun}s`;
  const isEditing = Boolean(item);
  const [draft, setDraft] = useState<InventoryItem>(() => {
    if (!item) return createInventoryItem('', defaultFields);
    const source = allowQuantity ? item : toCodexItem(item);
    const linked = { ...source, fields: linkInventoryFieldsToTemplates(source.fields, defaultFields) };
    return optionalWeight ? promoteItemWeight(linked) : linked;
  });
  const [addMultiple, setAddMultiple] = useState(false);
  const [descriptionEnabled, setDescriptionEnabled] = useState(() => Boolean(item?.description?.trim()));
  const [tokenSectionOpen, setTokenSectionOpen] = useState(() => Boolean(item?.token || sectionDefaultToken));
  const [itemImageError, setItemImageError] = useState<string | null>(null);
  const itemImageInputRef = useRef<HTMLInputElement>(null);
  const [tokenImageError, setTokenImageError] = useState<string | null>(null);
  const tokenFileInputRef = useRef<HTMLInputElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [effectsValid, setEffectsValid] = useState(true);
  const [saveError, setSaveError] = useState<string | null>(null);
  const compendium = useStore((state) => state.characters.find((character) => character.id === state.activeCharacterId)?.compendium);
  const character = useStore((state) => state.characters.find((entry) => entry.id === state.activeCharacterId));
  const compendiumSections = useMemo(() => getCompendiumSections({ compendium }).filter((section) => section.items.length > 0), [compendium]);
  const allCompendiumSections = useMemo(() => getCompendiumSections({ compendium }), [compendium]);
  const saveCompendiumItem = useStore((state) => state.saveCompendiumItem);
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const [savedSectionName, setSavedSectionName] = useState<string | null>(null);
  const showCompendiumPicker = allowCompendium && !isEditing && compendiumSections.length > 0;
  const defaultTemplateIds = new Set(defaultFields.map((field) => field.id));
  const defaultAttributeFields = defaultFields.flatMap((template) => {
    const field = draft.fields.find((entry) => entry.templateId === template.id);
    return field ? [field] : [];
  });
  const weightField = optionalWeight ? draft.fields.find((field) => field.reserved === 'weight') : undefined;
  const additionalAttributeFields = draft.fields.filter((field) => (
    (!field.templateId || !defaultTemplateIds.has(field.templateId)) && field !== weightField
  ));
  const {
    setRowRef: setAttributeRowRef,
    startDrag: startAttributeDrag,
    handleReorderKey: handleAttributeReorderKey,
  } = usePointerReorder({
    items: additionalAttributeFields,
    onReorder: (fields) => setDraft((current) => ({
      ...current,
      fields: [
        ...current.fields.filter((field) => optionalWeight && field.reserved === 'weight'),
        ...defaultFields.flatMap((template) => {
          const field = current.fields.find((entry) => entry.templateId === template.id);
          return field ? [field] : [];
        }),
        ...fields,
      ],
    })),
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const updateField = (fieldId: string, update: Partial<InventoryItemField>) => {
    setDraft((current) => ({
      ...current,
      fields: current.fields.map((field) => field.id === fieldId ? { ...field, ...update } : field),
    }));
  };

  const changeFieldType = (field: InventoryItemField, type: InventoryFieldType) => {
    if (field.reserved) return;
    updateField(field.id, {
      type,
      value: coerceInventoryFieldValue(field.value, type),
      ...(type === 'text' || type === 'textarea' ? {} : { valueFormula: undefined }),
    });
  };

  const addField = () => {
    setDraft((current) => ({
      ...current,
      fields: [...current.fields, createInventoryItemField('', 'text')],
    }));
  };

  const removeField = (fieldId: string) => {
    setDraft((current) => ({
      ...current,
      fields: current.fields.filter((field) => field.id !== fieldId || field.reserved),
    }));
  };

  const setWeightEnabled = (enabled: boolean) => {
    setDraft((current) => enabled
      ? ensureItemWeight(current)
      : { ...current, fields: current.fields.filter((field) => field.reserved !== 'weight') });
  };

  const setQuantityEnabled = (enabled: boolean) => {
    setDraft((current) => ({
      ...current,
      quantity: enabled ? (normalizeInventoryQuantity(current.quantity) ?? 1) : undefined,
    }));
  };

  const setQuantity = (value: string) => {
    setDraft((current) => ({
      ...current,
      quantity: normalizeInventoryQuantity(value) ?? 0,
    }));
  };

  const renderFieldValue = (
    field: InventoryItemField,
    ariaLabel = 'Attribute value',
    placeholder?: string,
  ) => {
    if (field.type === 'checkbox') {
      return (
        <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-button border border-theme-border px-2 text-xs text-theme-ink">
          <input
            type="checkbox"
            checked={Boolean(field.value)}
            onChange={(event) => updateField(field.id, { value: event.target.checked })}
            aria-label={ariaLabel}
            className="h-4 w-4 accent-theme-accent"
          />
          Enabled
        </label>
      );
    }

    return (
      <input
        type={field.type === 'number' ? 'number' : 'text'}
        step={field.type === 'number' ? 'any' : undefined}
        value={String(field.value)}
        aria-label={ariaLabel}
        placeholder={field.valueFormula ? 'Set by formula' : placeholder}
        readOnly={Boolean(field.valueFormula)}
        onChange={(event) => updateField(field.id, {
          value: field.type === 'number'
            ? (event.target.value === '' ? '' : Number(event.target.value))
            : event.target.value,
        })}
        className={inputClass}
      />
    );
  };

  const renderLabeledFieldValue = (
    field: InventoryItemField,
    ariaLabel = 'Attribute value',
    placeholder?: string,
  ) => (
    <div className="flex min-w-0 items-start gap-1.5">
      <div className="min-w-0 flex-1">
        {renderFieldValue(field, ariaLabel, placeholder)}
      </div>
      {(field.type === 'number' || field.type === 'checkbox') && (
        <VariableLabelControl
          valueLabel={field.valueLabel}
          onValueLabelChange={(valueLabel) => updateField(field.id, { valueLabel })}
        />
      )}
      {(field.type === 'text' || field.type === 'textarea') && (
        <TextFormulaControls
          valueLabel={field.valueLabel}
          formula={field.valueFormula}
          onValueLabelChange={(valueLabel) => updateField(field.id, { valueLabel })}
          onFormulaChange={(valueFormula) => updateField(field.id, { valueFormula })}
        />
      )}
    </div>
  );

  const applyCompendiumEntry = (entry: InventoryItem) => {
    setDraft(instantiateCompendiumItem(entry, defaultFields, { allowQuantity }));
    setDescriptionEnabled(Boolean(entry.description?.trim()));
    const tutorial = useTutorialStore.getState();
    if (isTutorialStep(tutorial.tutorialStep, 'compendium-pick-entry')) tutorial.advanceTutorial();
  };

  const saveToCompendium = (section: CompendiumSection) => {
    const entry = createCompendiumEntryFromItem(getItemEffectBaseValues(character, {
      ...draft,
      description: descriptionEnabled ? draft.description : undefined,
    }));
    if (!entry) return;
    if (!effectsValid) return;
    try {
      const saved = saveCompendiumItem(section.id, entry);
      if (!saved) {
        setSaveError('The Compendium section no longer exists.');
        return;
      }
      setDraft((current) => ({ ...current, effects: current.effects?.map((effect, index) => ({
        ...effect, target: saved.effects?.[index]?.target,
      })) }));
    } catch (error) {
      console.error('Could not save Compendium entry', error);
      setSaveError(error instanceof Error ? error.message : 'Could not save this entry.');
      return;
    }
    setSaveMenuOpen(false);
    setSavedSectionName(section.name);
  };

  const handleClone = () => {
    const name = draft.name.trim();
    if (!name || !effectsValid) return;
    try {
      onClone?.(getItemEffectBaseValues(character, { ...draft, name, description: descriptionEnabled && draft.description?.trim() ? draft.description : undefined }));
    } catch (error) {
      console.error('Could not clone item', error);
      setSaveError(error instanceof Error ? error.message : 'Could not clone this item.');
      return;
    }
    onClose();
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const name = draft.name.trim();
    if (!name || !effectsValid) return;
    try {
      onSave({ ...draft, name, description: descriptionEnabled && draft.description?.trim() ? draft.description : undefined });
    } catch (error) {
      console.error('Could not save item', error);
      setSaveError(error instanceof Error ? error.message : 'Could not save this item.');
      return;
    }
    if (!isEditing && addMultiple) {
      setDraft(createInventoryItem('', defaultFields));
      setDescriptionEnabled(false);
      setConfirmDelete(false);
      setSaveMenuOpen(false);
      setSavedSectionName(null);
      return;
    }
    onClose();
  };

  return createPortal(
    <div
      data-touch-camera-ignore="true"
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/50 p-2 animate-fade-in"
      onClick={onClose}
      onMouseDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="inventory-item-dialog-title"
        onSubmit={handleSubmit}
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-theme border-[length:var(--border-width)] border-theme-border bg-theme-paper text-theme-ink shadow-theme animate-modal-in"
      >
        <div className="flex items-center justify-between border-b border-theme-border px-3 py-2">
          <h2 id="inventory-item-dialog-title" className="font-heading text-base font-bold">
            {isEditing ? `Edit ${noun}` : `Add ${noun}`}
          </h2>
          <button type="button" onClick={onClose} aria-label={`Close ${noun} dialog`} className="widget-control h-7 w-7">
            <XIcon className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
          <label className="block">
            <span className="mb-0.5 block text-xs font-semibold">{nounLabel} name</span>
            <input
              data-tutorial="inventory-item-name"
              autoFocus
              value={draft.name}
              onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
              placeholder={noun === 'item' ? 'What is this item?' : 'What is this entry?'}
              className={inputClass}
            />
          </label>

          {(allowImage || Boolean(draft.image)) && (
            <div>
              <span className="mb-1 block text-xs font-semibold">
                Image <span className="font-normal text-theme-muted">(optional, auto-compressed)</span>
              </span>
              <div className="flex items-center gap-2.5">
                {draft.image && draft.image.startsWith('data:image/') && (
                  <img
                    src={draft.image}
                    alt={draft.name || `${nounLabel} preview`}
                    className="h-12 w-12 shrink-0 rounded-button border border-theme-border bg-theme-background object-cover"
                  />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => itemImageInputRef.current?.click()}
                    className="widget-control flex items-center gap-1.5 px-2.5 py-1.5 text-xs"
                  >
                    <UploadIcon className="h-3.5 w-3.5" />
                    {draft.image ? 'Replace image' : 'Upload image'}
                  </button>
                  {draft.image && (
                    <button
                      type="button"
                      onClick={() => setDraft((current) => ({ ...current, image: undefined }))}
                      className="widget-control flex items-center gap-1 px-2.5 py-1.5 text-xs"
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  )}
                </div>
                <input
                  ref={itemImageInputRef}
                  type="file"
                  accept="image/*"
                  aria-label={`Upload ${noun} image`}
                  className="hidden"
                  tabIndex={-1}
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (!file) return;
                    try {
                      const compressed = await readCompendiumItemImage(file);
                      setDraft((current) => ({ ...current, image: compressed }));
                      setItemImageError(null);
                    } catch {
                      setItemImageError('That image could not be loaded.');
                    }
                  }}
                />
              </div>
              {itemImageError && <p role="alert" className="mt-1 text-xs text-red-500">{itemImageError}</p>}
            </div>
          )}

          {showCompendiumPicker && (
            <label className="block">
              <span className="mb-0.5 block text-xs font-semibold">From compendium</span>
              <select
                data-tutorial="inventory-item-compendium"
                value=""
                onChange={(event) => {
                  const entry = compendiumSections.flatMap((section) => section.items).find((candidate) => candidate.id === event.target.value);
                  if (entry) applyCompendiumEntry(entry);
                }}
                className={inputClass}
              >
                <option value="">Choose an entry…</option>
                {compendiumSections.map((section) => (
                  <optgroup key={section.id} label={section.name}>
                    {section.items.map((entry) => (
                      <option key={entry.id} value={entry.id}>{entry.name}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          )}

          {allowQuantity && (
          <div className="space-y-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={draft.quantity !== undefined}
                onChange={(event) => setQuantityEnabled(event.target.checked)}
                className="h-4 w-4 accent-theme-accent"
              />
              Track quantity
            </label>
            {draft.quantity !== undefined && (
              <label className="block max-w-32">
                <span className="mb-0.5 block text-xs font-medium">Quantity</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={draft.quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                  className={inputClass}
                />
              </label>
            )}
          </div>
          )}

          <section>
            <label className="flex cursor-pointer items-center gap-2 font-heading text-xs font-bold">
              <input
                type="checkbox"
                checked={descriptionEnabled}
                onChange={(event) => setDescriptionEnabled(event.target.checked)}
                className="h-4 w-4 accent-theme-accent"
              />
              Description
            </label>
            {descriptionEnabled && (
              <div className="mt-1.5">
                <RichTextField
                  key={draft.id}
                  value={draft.description ?? ''}
                  onChange={(description) => setDraft((current) => ({ ...current, description }))}
                  ariaLabel={`${nounLabel} description`}
                  placeholder="Add a description..."
                />
              </div>
            )}
          </section>

          <ItemEffectsEditor
            key={draft.id}
            item={draft}
            onChange={(effects) => {
              setDraft((current) => ({ ...current, effects }));
              setSaveError(null);
            }}
            onValidityChange={setEffectsValid}
          />
          {saveError && <p role="alert" className="text-xs text-red-500">{saveError}</p>}

          {optionalWeight ? (
            <section data-tutorial="inventory-item-attributes" className="space-y-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={Boolean(weightField)}
                  onChange={(event) => setWeightEnabled(event.target.checked)}
                  className="h-4 w-4 accent-theme-accent"
                />
                Include weight
              </label>
              <p className="text-[11px] leading-4 text-theme-muted">
                Weight is a standard attribute that inventories and equipment can add up for encumbrance.
              </p>
              {weightField && (
                <div className="grid grid-cols-[minmax(88px,0.42fr)_minmax(0,1fr)] items-center gap-2">
                  <span className="text-xs font-medium text-theme-ink">Weight</span>
                  <div className="min-w-0">{renderLabeledFieldValue(weightField, 'Weight value')}</div>
                </div>
              )}
              {defaultAttributeFields.filter((field) => field !== weightField).map((field) => (
                <div key={field.id} className="grid grid-cols-[minmax(88px,0.42fr)_minmax(0,1fr)] items-center gap-2">
                  <span className="min-w-0 break-words text-xs font-medium text-theme-ink [overflow-wrap:anywhere]">
                    {field.name}
                  </span>
                  <div className="min-w-0">
                    {renderLabeledFieldValue(field, `${field.name} value`)}
                  </div>
                </div>
              ))}
            </section>
          ) : (
          <section>
            <h3 data-tutorial="inventory-item-attributes" className="font-heading text-xs font-bold">Default attributes</h3>
            <p className="mt-0.5 text-[11px] leading-4 text-theme-muted">
              Fill in the attributes configured for this {noun === 'entry' ? 'codex' : 'inventory'}.
            </p>

            <div className="mt-1.5 space-y-1.5 border-y border-theme-border py-1.5">
              {defaultAttributeFields.length === 0 && (
                <p className="py-2 text-center text-xs text-theme-muted">No default attributes</p>
              )}
              {defaultAttributeFields.map((field) => (
                <div key={field.id} className="grid grid-cols-[minmax(88px,0.42fr)_minmax(0,1fr)] items-center gap-2">
                  <span className="min-w-0 break-words text-xs font-medium text-theme-ink [overflow-wrap:anywhere]">
                    {field.name}
                  </span>
                  <div className="min-w-0">
                    {renderLabeledFieldValue(field, `${field.name} value`)}
                  </div>
                </div>
              ))}
            </div>
          </section>
          )}

          <section>
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-heading text-xs font-bold">Additional attributes</h3>
                <p className="mt-0.5 text-[11px] leading-4 text-theme-muted">
                  Add information needed only for this {noun}.
                </p>
              </div>
              <button type="button" onClick={addField} className="widget-control flex items-center gap-1 px-2 py-1 text-[11px]">
                <PlusIcon className="h-3 w-3" />
                Add attribute
              </button>
            </div>

            <div className={`mt-1.5 ${additionalAttributeFields.length > 0 ? 'border-y border-theme-border' : ''}`}>
              {additionalAttributeFields.length === 0 && (
                <div className="rounded-button border border-dashed border-theme-border px-3 py-2 text-center text-xs text-theme-muted">
                  No additional attributes
                </div>
              )}
              {additionalAttributeFields.map((field) => (
                <div
                  key={field.id}
                  ref={(element) => setAttributeRowRef(field.id, element)}
                  data-inventory-attribute-row="true"
                  data-inventory-attribute-id={field.id}
                  className="inventory-field-row inventory-field-row--defaults grid items-center gap-1.5 py-1.5"
                >
                    <button
                      type="button"
                      onPointerDown={(event) => startAttributeDrag(field.id, event)}
                      onKeyDown={(event) => handleAttributeReorderKey(field.id, event)}
                      disabled={additionalAttributeFields.length < 2}
                      aria-label={`Reorder ${field.name || 'attribute'}`}
                      title="Drag to reorder. Arrow keys also work."
                      className="inventory-attribute-drag-handle flex h-8 w-6 touch-none items-center justify-center rounded-button text-theme-muted hover:text-theme-ink disabled:cursor-default disabled:opacity-30"
                    >
                      <GripVerticalIcon className="h-3.5 w-3.5" />
                    </button>
                    <input
                      aria-label="Attribute name"
                      required
                      value={field.name}
                      onChange={(event) => updateField(field.id, { name: event.target.value })}
                      placeholder="Attribute name"
                      className={`${inputClass} inventory-field-row__name`}
                    />
                    <select
                      aria-label="Attribute type"
                      value={normalizeInventoryFieldType(field.type)}
                      onChange={(event) => changeFieldType(field, event.target.value as InventoryFieldType)}
                      className={`${inputClass} inventory-field-row__type`}
                    >
                      {FIELD_TYPES.map((type) => (
                        <option key={type.value} value={type.value}>{type.label}</option>
                      ))}
                    </select>
                    <div className="inventory-field-row__value min-w-0">
                      {renderLabeledFieldValue(field, `${field.name || 'Additional attribute'} value`, 'Value')}
                    </div>
                    <Tooltip content="Remove attribute">
                      <button
                        type="button"
                        onClick={() => removeField(field.id)}
                        aria-label={`Remove ${field.name || 'attribute'}`}
                        className="inventory-field-row__delete widget-control h-7 w-7 text-red-500"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                      </button>
                    </Tooltip>
                </div>
              ))}
            </div>
          </section>

          {allowTokenSettings && (() => {
            const effectiveToken = resolveCompendiumTokenConfig(draft.token, sectionDefaultToken, '#dc2626', draft.image);
            const updateToken = (changes: Partial<CompendiumTokenConfig>) => {
              setDraft((current) => ({
                ...current,
                token: {
                  ...current.token,
                  ...changes,
                },
              }));
            };
            const handleTokenImagePicked = async (event: ChangeEvent<HTMLInputElement>) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              try {
                updateToken({ image: await readTokenImage(file) });
                setTokenImageError(null);
              } catch {
                setTokenImageError('That image could not be loaded.');
              }
            };
            return (
              <section className="rounded-theme border border-theme-border bg-theme-background/40 p-2.5">
                <label className="flex cursor-pointer items-center justify-between gap-2 font-heading text-xs font-bold">
                  <span className="flex items-center gap-2">
                    <span
                      className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/70 text-[10px] font-bold text-white"
                      style={{ backgroundColor: effectiveToken.color }}
                    >
                      {effectiveToken.image
                        ? <img src={effectiveToken.image} alt="" className="h-full w-full object-cover" />
                        : (draft.name.trim()[0] || '?').toUpperCase()}
                    </span>
                    <span>Map Token (Grid Map)</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={tokenSectionOpen}
                    onChange={(event) => setTokenSectionOpen(event.target.checked)}
                    className="h-4 w-4 accent-theme-accent"
                  />
                </label>
                {tokenSectionOpen && (
                  <div className="mt-2.5 space-y-2.5 border-t border-theme-border/60 pt-2.5">
                    <div className="grid grid-cols-[auto_1fr_auto] items-end gap-2">
                      <label className="block">
                        <span className="mb-0.5 block text-[11px] font-medium text-theme-muted">Color</span>
                        <span
                          className="relative block h-8 w-11 cursor-pointer overflow-hidden rounded-button border border-theme-border"
                          style={{ backgroundColor: effectiveToken.color }}
                        >
                          <input
                            type="color"
                            aria-label="Token color"
                            value={effectiveToken.color}
                            onChange={(event) => updateToken({ color: event.target.value })}
                            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                          />
                        </span>
                      </label>
                      <label className="block">
                        <span className="mb-0.5 block text-[11px] font-medium text-theme-muted">Size</span>
                        <select
                          aria-label="Token size"
                          value={effectiveToken.size}
                          onChange={(event) => updateToken({ size: event.target.value as GridMapTokenSize })}
                          className={inputClass}
                        >
                          {TOKEN_SIZES.map((sizeOpt) => (
                            <option key={sizeOpt} value={sizeOpt}>{TOKEN_SIZE_NAMES[sizeOpt]}</option>
                          ))}
                        </select>
                      </label>
                      <label className="block w-24">
                        <span className="mb-0.5 block text-[11px] font-medium text-theme-muted">Vision (cells)</span>
                        <input
                          type="number"
                          min={0}
                          max={30}
                          placeholder="Default"
                          aria-label="Token vision range"
                          value={draft.token?.visionRadius ?? ''}
                          onChange={(event) => {
                            const raw = event.target.value.trim();
                            updateToken({ visionRadius: raw === '' ? undefined : Math.max(0, Math.min(30, Number(raw) || 0)) });
                          }}
                          className={inputClass}
                        />
                      </label>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => tokenFileInputRef.current?.click()}
                        className="widget-control flex items-center gap-1.5 px-2.5 py-1 text-[11px]"
                      >
                        <UploadIcon className="h-3 w-3" />
                        {effectiveToken.image ? 'Replace token image' : 'Token image'}
                      </button>
                      {draft.token?.image && (
                        <button
                          type="button"
                          onClick={() => updateToken({ image: undefined })}
                          className="widget-control flex items-center gap-1 px-2 py-1 text-[11px]"
                        >
                          <TrashIcon className="h-3 w-3" />
                          Remove
                        </button>
                      )}
                      <input
                        ref={tokenFileInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        tabIndex={-1}
                        onChange={(event) => void handleTokenImagePicked(event)}
                      />
                      {tokenImageError && <span className="text-[11px] text-red-500">{tokenImageError}</span>}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                      <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                        <input
                          type="checkbox"
                          checked={effectiveToken.hpGmOnly}
                          onChange={(event) => updateToken({ hpGmOnly: event.target.checked })}
                          className="h-3.5 w-3.5 accent-theme-accent"
                        />
                        Hide HP &amp; stats from players (GM only)
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                        <input
                          type="checkbox"
                          checked={Boolean(effectiveToken.hidden)}
                          onChange={(event) => updateToken({ hidden: event.target.checked })}
                          className="h-3.5 w-3.5 accent-theme-accent"
                        />
                        Start hidden on map (ambush)
                      </label>
                    </div>
                  </div>
                )}
              </section>
            );
          })()}

          {!isEditing && allowAddMultiple && (
            <AddMultipleToggle checked={addMultiple} onChange={setAddMultiple} label={`Keep adding ${nounPlural}`} />
          )}
        </div>

        {saveMenuOpen && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-theme-border px-3 py-2">
            <span className="text-xs font-semibold text-theme-ink">Add to section:</span>
            {allCompendiumSections.length === 0 && (
              <span className="text-xs text-theme-muted">No sections. Create one in the Compendium panel.</span>
            )}
            {allCompendiumSections.map((section) => (
              <button
                key={section.id}
                type="button"
                onClick={() => saveToCompendium(section)}
                className="max-w-full truncate rounded-button border border-theme-border px-2 py-1 text-xs text-theme-ink hover:bg-theme-accent hover:text-theme-paper"
              >
                {section.name}
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-theme-border px-3 py-2">
          <div>
            {isEditing && onDelete && (
              confirmDelete ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-theme-muted">Delete this {noun}?</span>
                  <button type="button" onClick={onDelete} className="rounded-button bg-red-600 px-2 py-1 text-xs font-semibold text-white hover:bg-red-700">Delete</button>
                  <button type="button" onClick={() => setConfirmDelete(false)} className="widget-control px-2 py-1 text-xs">Keep</button>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirmDelete(true)} className="widget-control flex items-center gap-1 px-2 py-1 text-xs text-red-500">
                  <TrashIcon className="h-3 w-3" />
                  Delete {noun}
                </button>
              )
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {savedSectionName && (
              <span role="status" className="text-xs text-theme-muted">Added to {savedSectionName}</span>
            )}
            {allowCompendium && (
              <button
                type="button"
                onClick={() => { setSavedSectionName(null); setSaveMenuOpen((open) => !open); }}
                disabled={!draft.name.trim() || !effectsValid}
                aria-expanded={saveMenuOpen}
                className="widget-control px-2.5 py-1 text-xs"
              >
                Add to compendium
              </button>
            )}
            {isEditing && onClone && (
              <button type="button" onClick={handleClone} disabled={!draft.name.trim() || !effectsValid} className="widget-control px-2.5 py-1 text-xs">
                Clone {noun}
              </button>
            )}
            <button type="button" onClick={onClose} className="widget-control px-2.5 py-1 text-xs">Cancel</button>
            <button data-tutorial="inventory-item-save" type="submit" disabled={!draft.name.trim() || !effectsValid} className="widget-control widget-control--primary px-3 py-1 text-xs">
              {isEditing ? `Save ${noun}` : `Add ${noun}`}
            </button>
          </div>
        </div>
      </form>
    </div>,
    document.body,
  );
}
