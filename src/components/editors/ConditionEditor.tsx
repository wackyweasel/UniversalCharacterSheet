import React, { useRef, useState } from 'react';
import { ToggleItem } from '../../types';
import { usePointerReorder } from '../../hooks';
import { EditorProps } from './types';
import { TooltipEditButton } from './TooltipEditButton';
import { Tooltip } from '../Tooltip';
import { GripVerticalIcon, SearchIcon, TrashIcon } from '../icons';
import { CollapsibleSection } from './CollapsibleSection';
import { EffectsEditButton } from './EffectsEditButton';
import { GameIcon } from '../widgets/ItemArt';
import { ItemIconPicker } from '../widgets/ItemIconPicker';

export function ConditionEditor({ widget, updateData }: EditorProps) {
  const { toggleItems = [] } = widget.data;
  const [newItemName, setNewItemName] = useState('');
  const [iconPickerId, setIconPickerId] = useState<string | null>(null);
  const toggleItemsList = toggleItems as ToggleItem[];
  const toggleItemIdsRef = useRef(new WeakMap<ToggleItem, string>());
  const nextToggleItemIdRef = useRef(0);
  const getToggleItemId = (item: ToggleItem) => {
    const existingId = toggleItemIdsRef.current.get(item);
    if (existingId) return existingId;
    const id = `condition-item-${nextToggleItemIdRef.current++}`;
    toggleItemIdsRef.current.set(item, id);
    return id;
  };
  const reorderableItems = toggleItemsList.map((item) => ({ id: getToggleItemId(item), item }));
  const { setRowRef, startDrag, handleReorderKey } = usePointerReorder({
    items: reorderableItems,
    onReorder: (items) => updateData({ toggleItems: items.map(({ item }) => item) }),
  });

  const SUGGESTIONS = [
    'Blinded', 'Charmed', 'Frightened', 'Poisoned', 'Stunned', 
    'Prone', 'Invisible', 'Paralyzed', 'Unconscious', 'Exhausted',
    'Afraid', 'Angry', 'Confused', 'Wounded', 'Dazed'
  ];

  const addItem = (name: string) => {
    if (name.trim() && !toggleItems.some((item: ToggleItem) => item.name.toLowerCase() === name.trim().toLowerCase())) {
      updateData({ 
        toggleItems: [...toggleItems, { name: name.trim(), active: false }]
      });
    }
    setNewItemName('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    addItem(newItemName);
  };

  const removeItem = (index: number) => {
    const updated = [...toggleItems];
    updated.splice(index, 1);
    updateData({ toggleItems: updated });
  };

  const existingNames = toggleItemsList.map((item) => item.name.toLowerCase());
  const iconPickerItem = reorderableItems.find((entry) => entry.id === iconPickerId);

  const setItemIcon = (id: string, icon: string | undefined) => {
    const index = reorderableItems.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    const { icon: _previousIcon, ...rest } = toggleItemsList[index];
    const updatedItem: ToggleItem = icon ? { ...rest, icon } : rest;
    toggleItemIdsRef.current.set(updatedItem, id);
    const updated = [...toggleItemsList];
    updated[index] = updatedItem;
    updateData({ toggleItems: updated });
    setIconPickerId(null);
  };
  const availableSuggestions = SUGGESTIONS.filter(s => !existingNames.includes(s.toLowerCase()));

  return (
    <div className="widget-editor widget-editor--conditions space-y-4">

      <CollapsibleSection>
        <div className="widget-editor__section-heading">
          <h3 id={`conditions-title-${widget.id}`} className="widget-editor__section-title">Conditions</h3>
          <span className="widget-editor__section-count">{toggleItems.length}</span>
        </div>
        <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
          {reorderableItems.map(({ id, item }, idx) => (
              <div
                key={id}
                ref={(element) => setRowRef(id, element)}
                className="pointer-sort-row flex items-center gap-1 rounded-button border border-theme-border bg-theme-paper px-2 py-1 text-sm transition-colors"
              >
                <Tooltip content="Drag to reorder">
                  <button
                    type="button"
                    className="flex h-10 w-10 flex-shrink-0 cursor-grab items-center justify-center rounded-button px-1 text-theme-muted select-none touch-none hover:text-theme-ink active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
                    onPointerDown={(event) => startDrag(id, event)}
                    onKeyDown={(event) => handleReorderKey(id, event)}
                    disabled={toggleItemsList.length < 2}
                    aria-label={`Reorder ${item.name || `condition ${idx + 1}`}`}
                    title="Drag to reorder. Arrow keys also work."
                  >
                    <GripVerticalIcon className="h-4 w-4" />
                  </button>
                </Tooltip>
                <div className="min-w-0 flex-1 space-y-1">
                  <span className="block break-words text-theme-ink [overflow-wrap:anywhere]">{item.name}</span>
                  <EffectsEditButton widget={widget} collection="toggleItems" index={idx} onSave={updateData} compact />
                </div>
                <Tooltip content={item.icon ? 'Change icon' : 'Add an icon'}>
                  <button
                    type="button"
                    onClick={() => setIconPickerId(id)}
                    aria-label={item.icon ? `Change icon of ${item.name}` : `Add an icon to ${item.name}`}
                    className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-button border border-theme-border text-theme-ink transition-colors hover:border-theme-accent"
                  >
                    {item.icon ? <GameIcon name={item.icon} className="h-5 w-5" /> : <SearchIcon className="h-4 w-4 text-theme-muted" />}
                  </button>
                </Tooltip>
                <TooltipEditButton
                  tooltip={item.tooltip}
                  itemName={item.name}
                  buttonClassName="h-10 w-10"
                  onSave={(t) => {
                    const updatedItem = { ...toggleItemsList[idx], tooltip: t };
                    toggleItemIdsRef.current.set(updatedItem, id);
                    const updated = [...toggleItemsList];
                    updated[idx] = updatedItem;
                    updateData({ toggleItems: updated });
                  }}
                />
                <button
                  type="button"
                  onClick={() => removeItem(idx)}
                  className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-button border border-theme-border text-red-500 transition-colors hover:border-red-500 hover:text-red-700"
                  aria-label={`Delete ${item.name || `condition ${idx + 1}`}`}
                  title="Delete condition"
                >
                  <TrashIcon className="h-4 w-4" />
                </button>
              </div>
          ))}
        </div>
        <form onSubmit={handleSubmit} className="widget-editor__add-row flex gap-2">
          <input
            type="text"
            value={newItemName}
            onChange={(e) => setNewItemName(e.target.value)}
            placeholder="Add condition..."
            className="flex-1 px-2 py-1 border border-theme-border rounded-button bg-theme-paper text-theme-ink text-sm"
          />
          <button
            type="submit"
            className="px-3 py-1 bg-theme-accent text-theme-paper rounded-button text-sm hover:opacity-90"
          >
            Add
          </button>
        </form>
        {availableSuggestions.length > 0 && (
          <div className="mt-3">
            <span className="text-xs font-medium text-theme-muted">Quick add common conditions</span>
            <div className="flex flex-wrap gap-1 mt-1">
              {availableSuggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  onClick={() => addItem(suggestion)}
                  className="px-2 py-0.5 text-xs border border-theme-border rounded-button text-theme-ink hover:bg-theme-accent hover:text-theme-paper"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}
      </CollapsibleSection>
      {iconPickerItem && (
        <ItemIconPicker
          value={iconPickerItem.item.icon}
          onClose={() => setIconPickerId(null)}
          onClear={() => setItemIcon(iconPickerItem.id, undefined)}
          onSelect={(icon) => setItemIcon(iconPickerItem.id, icon)}
        />
      )}
    </div>
  );
}

