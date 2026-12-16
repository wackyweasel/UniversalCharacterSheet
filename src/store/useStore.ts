import { create } from 'zustand';
import { v4 as uuidv4 } from 'uuid';
import { createDefaultActionTypes } from '../utils/actions';
import { Character, CharacterEvent, CharacterVariable, InventoryItem, ItemEffect, TimedEffect, Widget, WidgetAutoStackOptions, WidgetData, WidgetType, Sheet } from '../types';
import { CharacterPreset } from '../presets';
import { getCoveringSnapshotId, useUndoStore } from './useUndoStore';
import { useTelemetryStore } from './useTelemetryStore';
import { resolveCharacterFormulas, FormulaChange } from '../utils/formulaEngine';
import { applyRest, type RestOptions } from '../utils/rest';
import { useTimelineStore } from './useTimelineStore';
import {
  adaptInventoryItem,
  ensureItemWeight,
  getDefaultCompendiumData,
  getDefaultInventoryData,
  getInventoryItemEndpoint,
  isInventoryWidgetType,
  moveInventoryItemBetweenLists,
  moveInventoryItemToSlot,
  splitInventoryItem as splitInventoryItemData,
} from '../utils/inventory';
import { getDefaultInventorySlotsData, getSlotMaxItems, INVENTORY_SLOTS_DEFAULT_SIZE } from '../utils/inventorySlots';
import {
  getDefaultInventoryGridData,
  getGridSize,
  INVENTORY_GRID_DEFAULT_SIZE,
  layoutInventoryGrid,
  moveInventoryItemToCell,
  placeItemInGrid,
  saveItemInGrid,
  withoutGridPosition,
} from '../utils/inventoryGrid';
import { getCardTableBackDesign, getCardTableCards, getCardTableDiscardedCards, normalizeCardTableOrigins } from '../utils/cardTable';
import { cloneWidgetData, collectWidgetDataIds, migrateCharacter, remapCharacterIds } from '../utils/characterClone';
import { normalizeWidgetGeometry, snapWidgetCoordinate, snapWidgetDimension, WIDGET_GRID_SIZE } from '../utils/widgetGeometry';
import { attachWidgetPairs } from '../utils/widgetAttach';
import { createDefaultWalletCurrencies } from '../utils/wallet';
import { EXPERIENCE_PRESETS, createExperienceLevels } from '../utils/experienceLevel';
import { createDefaultCalendarData } from '../utils/calendar';
import { convertWidgetData } from '../utils/widgetConversion';
import { removeAllLabelsFromCharacter, removeLabelFromCharacter, renameLabelInCharacter } from '../utils/characterVariables';
import { addVariableGroup, copyVariableData, deleteVariableGroup, moveVariableToGroup, renameVariableGroup } from '../utils/variableGroups';
import {
  addCompendiumSection,
  copyCompendiumData,
  copyCompendiumItemToWidgetData,
  createCompendiumEntryFromItem,
  deleteCompendiumItem,
  deleteCompendiumSection,
  getCompendiumSections,
  mergeCompendiumSections,
  moveCompendiumItem,
  renameCompendiumSection,
  replaceCompendiumSections,
  saveCompendiumItem,
  updateCompendiumSectionTemplate,
  type CompendiumImportMode,
  type CompendiumMergeResult,
} from '../utils/compendium';
import { withEventsSuppressed } from '../events/suppress';
import { copyStepsWithFreshIds, normalizeEvent } from '../events/steps';
import { getEventTelemetryDetails, type EventTelemetrySource } from '../events/telemetry';
import { areEventsSuppressed } from '../events/suppress';
import { bindEffectTargets, bindItemEffectTargets } from '../utils/numericTargets';
import { getItemEffectBaseValues, getItemEffectProblems, prepareItemArrivals, reconcileItemEffects, stripItemEffectContributions } from '../utils/itemEffects';
import { getWidgetEffectSources, mapWidgetEffects, setWidgetSourceActive, setWidgetSourceEffects } from '../utils/widgetEffects';
import { removeAllCharacterFormulas, updateCharacterFormula, type CharacterFormula } from '../utils/characterFormulas';
import type { AutomationsTab } from './useAutomationsPanelStore';
import type { GroupTemplate, WidgetTemplate } from './useTemplateStore';

type Mode = 'play' | 'vertical' | 'print';
export type WidgetSelectionSource = 'pointer' | 'touch';
type PresetTelemetrySource = 'builtin_preset' | 'user_preset' | 'unknown';
type ImportTelemetrySource = 'json_file' | 'raw_json' | 'unknown';
type CharacterOpenTelemetrySource = 'character_list' | 'character_switcher';
type StoreTelemetryCategory = 'character' | 'sheet' | 'widget' | 'template' | 'theme' | 'view' | 'event';

interface CharacterCreatorRequest {
  initialName: string;
  replaceCharacterId?: string;
}

interface StoreTelemetryEvent {
  eventName: string;
  category: StoreTelemetryCategory;
  characterId?: string | null;
  sheetId?: string | null;
  widgetType?: WidgetType | null;
  source?: string | null;
  metadata?: Record<string, string | number | boolean | null | undefined>;
}

// Helper to get the active sheet's widgets from a character
function getActiveSheetWidgets(character: Character): Widget[] {
  const sheet = character.sheets.find(s => s.id === character.activeSheetId);
  return sheet?.widgets || [];
}

const DEFAULT_WIDGET_Z_INDEX = 10;

function getNextWidgetZIndex(widgets: Widget[]): number {
  return Math.max(
    DEFAULT_WIDGET_Z_INDEX,
    100,
    ...widgets.map(widget => widget.zIndex ?? DEFAULT_WIDGET_Z_INDEX),
  ) + 1;
}

// Splits a group into its still-connected parts; lone widgets leave the group.
function splitGroupComponents(widgets: Widget[], groupId: string): Widget[] {
  const memberIds = widgets.filter(w => w.groupId === groupId).map(w => w.id);
  if (memberIds.length === 0) return widgets;

  const memberSet = new Set(memberIds);
  const adjacency = new Map<string, string[]>();
  for (const w of widgets) {
    if (memberSet.has(w.id)) adjacency.set(w.id, (w.attachedTo || []).filter(id => memberSet.has(id)));
  }

  const visited = new Set<string>();
  const components: string[][] = [];
  for (const startId of memberIds) {
    if (visited.has(startId)) continue;
    const component: string[] = [];
    const queue = [startId];
    while (queue.length > 0) {
      const currentId = queue.shift()!;
      if (visited.has(currentId)) continue;
      visited.add(currentId);
      component.push(currentId);
      for (const neighbor of adjacency.get(currentId) || []) {
        if (!visited.has(neighbor)) queue.push(neighbor);
      }
    }
    components.push(component);
  }

  // The first multi-widget part keeps the original group ID.
  const widgetToGroupId = new Map<string, string | undefined>();
  let keptGroupId = false;
  for (const component of components) {
    let componentGroupId: string | undefined;
    if (component.length > 1) {
      componentGroupId = keptGroupId ? uuidv4() : groupId;
      keptGroupId = true;
    }
    for (const wid of component) widgetToGroupId.set(wid, componentGroupId);
  }

  return widgets.map(w => {
    if (!widgetToGroupId.has(w.id)) return w;
    const newGroupId = widgetToGroupId.get(w.id);
    return newGroupId ? { ...w, groupId: newGroupId } : { ...w, groupId: undefined, attachedTo: undefined };
  });
}

// Breaks the attachment between each pair of widgets, splitting groups that fall apart.
function detachWidgetPairs(widgets: Widget[], pairs: [string, string][]): Widget[] {
  const removed = new Map<string, Set<string>>();
  for (const [a, b] of pairs) {
    removed.set(a, (removed.get(a) ?? new Set()).add(b));
    removed.set(b, (removed.get(b) ?? new Set()).add(a));
  }
  const groupIds = new Set<string>();
  let result = widgets.map(w => {
    const ids = removed.get(w.id);
    if (!ids || !w.attachedTo?.some(id => ids.has(id))) return w;
    if (w.groupId) groupIds.add(w.groupId);
    return { ...w, attachedTo: w.attachedTo.filter(id => !ids.has(id)) };
  });
  for (const groupId of groupIds) result = splitGroupComponents(result, groupId);
  return result;
}

// Helper to update the active sheet's widgets
function updateActiveSheetWidgets(character: Character, updateFn: (widgets: Widget[]) => Widget[]): Character {
  return {
    ...character,
    sheets: character.sheets.map(s => 
      s.id === character.activeSheetId 
        ? { ...s, widgets: updateFn(s.widgets) }
        : s
    )
  };
}

function recordStoreEvent(
  state: Pick<StoreState, 'characters' | 'transientCharacterIds' | 'activeCharacterId' | 'mode'>,
  event: StoreTelemetryEvent
) {
  const characterId = event.characterId === undefined ? state.activeCharacterId : event.characterId;
  if (characterId && state.transientCharacterIds.includes(characterId)) return;

  const character = characterId ? state.characters.find(c => c.id === characterId) : undefined;

  useTelemetryStore.getState().recordEvent({
    eventName: event.eventName,
    category: event.category,
    characterId: characterId ?? null,
    sheetId: event.sheetId ?? character?.activeSheetId ?? null,
    mode: state.mode,
    widgetType: event.widgetType ?? null,
    source: event.source ?? null,
    metadata: event.metadata,
  });
}

function getPresetCreatedEventName(source: PresetTelemetrySource): string {
  if (source === 'builtin_preset') return 'character_created_from_builtin_preset';
  if (source === 'user_preset') return 'character_created_from_user_preset';
  return 'character_created_from_preset';
}

function getImportEventName(source: ImportTelemetrySource): string {
  if (source === 'json_file') return 'character_imported_json_file';
  if (source === 'raw_json') return 'character_imported_raw_json';
  return 'character_imported';
}

interface StoreState {
  characters: Character[];
  transientCharacterIds: string[];
  activeCharacterId: string | null;
  mode: Mode;
  editingWidgetId: string | null;
  selectedWidgetId: string | null;
  selectedWidgetSource: WidgetSelectionSource | null;
  characterCreatorRequest: CharacterCreatorRequest | null;
  
  // Actions
  createCharacter: (name: string) => void;
  createCharacterFromPreset: (preset: CharacterPreset, name?: string, telemetrySource?: PresetTelemetrySource) => void;
  replaceBlankCharacterFromPreset: (characterId: string, preset: CharacterPreset, name?: string, telemetrySource?: PresetTelemetrySource) => boolean;
  createTransientCharacter: (name: string) => void;
  createTransientCharacterFromPreset: (preset: CharacterPreset, name?: string) => void;
  cleanupTransientCharacters: () => void;
  importCharacter: (character: Character, telemetrySource?: ImportTelemetrySource) => void;
  duplicateCharacter: (id: string) => void;
  reorderCharacter: (characterId: string, newIndex: number) => void;
  selectCharacter: (id: string | null, telemetrySource?: CharacterOpenTelemetrySource) => void;
  deleteCharacter: (id: string) => void;
  updateCharacterName: (id: string, name: string) => void;
  updateCharacterTheme: (id: string, theme: string) => void;
  requestCharacterCreator: (request: CharacterCreatorRequest) => void;
  clearCharacterCreatorRequest: () => void;
  setMode: (mode: Mode) => void;
  setEditingWidgetId: (id: string | null) => void;
  setSelectedWidgetId: (id: string | null, source?: WidgetSelectionSource) => void;
  
  // Sheet Actions
  createSheet: (name: string) => void;
  selectSheet: (sheetId: string) => void;
  deleteSheet: (sheetId: string) => void;
  renameSheet: (sheetId: string, name: string) => void;
  toggleSheetGmOnly: (sheetId: string) => void;
  setCharacterTableStatSlots: (characterId: string, slots: Character['tableStatSlots']) => void;
  reorderSheets: (sheetIds: string[]) => void;
  
  // Widget Actions (for active character's active sheet)
  addWidget: (type: WidgetType, x: number, y: number, viewport?: { pan: { x: number; y: number }; scale: number; width: number; height: number }, placement?: 'smart' | 'exact') => void;
  cloneWidget: (widgetId: string) => void;
  convertWidget: (widgetId: string, targetType: WidgetType, options?: { choice?: number; height?: number }) => void;
  addWidgetFromTemplate: (template: Pick<WidgetTemplate, 'type' | 'w' | 'h' | 'data' | 'sourceWidgetId'>, viewport?: { pan: { x: number; y: number }; scale: number; width: number; height: number }) => void;
  addGroupFromTemplate: (template: Pick<GroupTemplate, 'widgets' | 'attachments'>, viewport?: { pan: { x: number; y: number }; scale: number; width: number; height: number }) => void;
  updateWidgetPosition: (id: string, x: number, y: number) => void;
  // Moves (and optionally resizes) many widgets as one undo step.
  applyWidgetLayouts: (
    layouts: { id: string; x: number; y: number; w?: number; h?: number }[],
    actionDescription: string,
    extras?: {
      attachPairs?: [string, string][];
      // Attachments to break once the layouts are applied.
      detachPairs?: [string, string][];
      // Replaces each listed widget's Auto Stack preferences (undefined clears them).
      autoStackOptions?: Record<string, WidgetAutoStackOptions | undefined>;
    },
  ) => void;
  bringWidgetToFront: (id: string) => void;
  updateWidgetSize: (id: string, w: number | undefined, h: number | undefined) => void;
  updateWidgetData: (id: string, data: any) => void;
  // Updates widgets on any sheet of the active character as one undo step.
  updateWidgetsData: (updates: { id: string; data: Partial<WidgetData> }[], actionDescription?: string) => void;
  toggleCardTableCard: (widgetId: string, cardId: string) => void;
  setCardTableCardsFaceUp: (widgetId: string, faceUp: boolean) => void;
  moveCardTableCard: (options: { sourceWidgetId: string; targetWidgetId: string; cardId: string }) => void;
  moveAllCardTableCards: (options: { sourceWidgetId: string; targetWidgetId: string }) => void;
  discardCardTableCard: (options: { sourceWidgetId: string; targetWidgetId: string; cardId: string }) => void;
  discardAllCardTableCards: (options: { sourceWidgetId: string; targetWidgetId: string }) => void;
  restoreCardTableCards: (widgetId: string, cardIds: string[], position: import('../types').CardTableRestorePosition) => void;
  gatherCardTableCards: (widgetId: string, shuffle: boolean, setFaceDown: boolean) => void;
  resetCardTableCards: (widgetId: string) => void;
  moveInventoryItem: (options: {
    sourceWidgetId: string;
    targetWidgetId: string;
    itemId: string;
    targetIndex: number;
    /** Drop onto a slot of an inventory slots widget instead of a list position. */
    targetSlotId?: string;
    /** Drop onto a grid inventory: the square the item's top left corner lands on. */
    targetCell?: import('../types').InventoryGridCell;
  }) => void;
  saveInventoryItem: (options: {
    sourceWidgetId: string;
    targetWidgetId: string;
    item: import('../types').InventoryItem;
  }) => void;
  setInventoryItemActive: (widgetId: string, itemId: string, active: boolean) => void;
  saveWidgetEffects: (widgetId: string, sourceKey: string, effects: ItemEffect[]) => WidgetData;
  setWidgetEffectSourceActive: (widgetId: string, sourceKey: string, active: boolean) => void;
  addTimedEffect: (widgetId: string, effect: TimedEffect) => void;
  splitInventoryItem: (options: {
    widgetId: string;
    itemId: string;
    keptQuantity: number;
    splitQuantity: number;
  }) => void;
  removeWidget: (id: string) => void;
  toggleWidgetLock: (id: string) => void;
  reorderWidget: (widgetId: string, newIndex: number, listColumns?: Record<string, number>) => void;
  moveWidgetToSheet: (widgetId: string, targetSheetId: string) => void;
  
  // Widget Group Actions (for snap+attach)
  attachWidgets: (widgetId1: string, widgetId2: string, targetDelta?: { x: number; y: number }) => void;
  detachWidgets: (widgetId1: string, widgetId2: string) => void;
  detachWidgetFrom: (widgetId: string, neighborIds: string[]) => void;
  getWidgetsInGroup: (groupId: string) => Widget[];
  moveWidgetGroup: (widgetId: string, deltaX: number, deltaY: number) => void;
  
  // Bulk Group Actions (for group-level operations)
  cloneGroup: (groupId: string) => void;
  removeGroup: (groupId: string) => void;
  toggleGroupLock: (groupId: string) => void;
  moveGroupToSheet: (groupId: string, targetSheetId: string) => void;
  detachAllInGroup: (groupId: string) => void;
  
  // Rest Action (for Rest Button widget)
  performRest: (options: RestOptions) => void;

  // Variable and label actions (active character)
  addVariable: (variable: Omit<CharacterVariable, 'id'>) => string | null;
  updateVariable: (id: string, patch: Partial<Omit<CharacterVariable, 'id'>>, options?: { updateReferences?: boolean }) => void;
  saveCharacterFormula: (source: CharacterFormula, formula: string | undefined) => void;
  renameLabel: (from: string, to: string, updateReferences: boolean) => void;
  addVariableGroup: (name: string) => string | null;
  renameVariableGroup: (id: string, name: string) => void;
  deleteVariableGroup: (id: string) => void;
  moveVariable: (id: string, groupId: string, beforeVariableId?: string | null) => void;
  removeLabel: (label: string) => void;

  // Compendium actions (active character)
  addCompendiumSection: (name: string) => string | null;
  renameCompendiumSection: (id: string, name: string) => void;
  deleteCompendiumSection: (id: string) => void;
  updateCompendiumSectionTemplate: (
    id: string,
    template: {
      defaultFields?: import('../types').InventoryFieldTemplate[];
      defaultToken?: import('../types').CompendiumTokenConfig;
    },
  ) => void;
  saveCompendiumItem: (sectionId: string, item: import('../types').InventoryItem, beforeItemId?: string | null) => InventoryItem | null;
  addItemToCompendium: (options: {
    sectionId: string;
    item: import('../types').InventoryItem;
    beforeItemId?: string | null;
  }) => { entry: import('../types').InventoryItem; sectionName: string } | null;
  deleteCompendiumItem: (sectionId: string, itemId: string) => void;
  moveCompendiumItem: (options: {
    sourceSectionId: string;
    targetSectionId: string;
    itemId: string;
    beforeItemId?: string | null;
  }) => boolean;
  copyCompendiumItemToWidget: (options: {
    item: import('../types').InventoryItem;
    targetWidgetId: string;
    targetIndex?: number;
    targetSlotId?: string;
    targetCell?: import('../types').InventoryGridCell;
  }) => import('../types').InventoryItem | null;
  importCompendiumSections: (sections: import('../types').CompendiumSection[], mode?: CompendiumImportMode) => CompendiumMergeResult | null;
  // Event actions (active character)
  addCharacterEvent: (event: Omit<CharacterEvent, 'id'>, telemetrySource?: EventTelemetrySource) => string | null;
  updateCharacterEvent: (id: string, event: Omit<CharacterEvent, 'id'>, telemetrySource?: EventTelemetrySource) => void;
  removeCharacterEvent: (id: string, telemetrySource?: EventTelemetrySource) => void;
  duplicateCharacterEvent: (id: string) => string | null;
  /** Adds events, already given fresh ids, after the existing ones as one undoable change. */
  importCharacterEvents: (events: CharacterEvent[]) => boolean;
  moveCharacterEvent: (id: string, newIndex: number) => void;
  setCharacterEventEnabled: (id: string, enabled: boolean, telemetrySource?: EventTelemetrySource) => void;
  deleteAllAutomations: (tab: AutomationsTab, editableFormulasOnly?: boolean) => boolean;
  
  // Undo/Redo Actions
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  
  // Helper to take snapshot before undoable action
  _takeSnapshot: (actionDescription: string, isolated?: boolean) => void;
  
  // Replace character state (used by undo/redo)
  _replaceCharacter: (characterId: string, character: Character) => void;
  // Live sessions: show a shared character as a temporary copy, and store changes made by other participants.
  _openSharedCharacter: (character: Character, existingId?: string | null, options?: { keepOthers?: boolean; activate?: boolean }) => string;
  _applyRemoteCharacter: (characterId: string, character: Character) => void;
  _replaceWorkspaceState: (state: {
    characters: Character[];
    activeCharacterId: string | null;
    mode: Mode;
  }) => void;
}

function getActiveCharacter(state: Pick<StoreState, 'characters' | 'activeCharacterId'>): Character | undefined {
  return state.characters.find((character) => character.id === state.activeCharacterId);
}

function withEffectIds(event: CharacterEvent): CharacterEvent {
  return normalizeEvent(event);
}

function resolveActiveCharacterFormulas(
  state: Pick<StoreState, 'activeCharacterId' | 'characters'>,
  characters: Character[],
): Character[] {
  return characters.map((character) => {
    if (character.id !== state.activeCharacterId) return character;

    const previous = state.characters.find((entry) => entry.id === character.id);
    const prepared = reconcileItemEffects(previous, prepareItemArrivals(previous, character));
    const resolved = resolveCharacterFormulas(prepared);
    if (!resolved) return prepared;

    const changes = resolved._formulaChanges;
    if (changes && changes.length > 0 && state.activeCharacterId) {
      const characterId = state.activeCharacterId;
      const undoId = getCoveringSnapshotId(characterId);
      setTimeout(() => {
        for (const change of changes) {
          useTimelineStore.getState().addEvent(characterId, {
            widgetLabel: change.widgetLabel,
            widgetType: 'FORMULA',
            description: `${change.fieldName}: ${change.oldValue} → ${change.newValue}`,
            icon: 'fx',
            undoId,
          });
        }
      }, 0);
    }

    const { _formulaChanges, ...cleanResolved } = resolved;
    return cleanResolved;
  });
}

export const useStore = create<StoreState>((rawSet, get) => {
  const set: typeof rawSet = (update, replace) => rawSet((state) => {
    const patch = typeof update === 'function' ? update(state) : update;
    if (!patch.characters || useUndoStore.getState().isUndoRedoing) return patch;
    const loading = areEventsSuppressed();
    const characters = patch.characters.map((character) => {
      const previous = loading ? undefined : state.characters.find((entry) => entry.id === character.id);
      if (character === previous) return character;
      const prepared = reconcileItemEffects(previous, loading ? character : prepareItemArrivals(previous, character));
      if (prepared === character) return character;
      const resolved = resolveCharacterFormulas(prepared);
      if (!resolved) return prepared;
      const { _formulaChanges: _changes, ...clean } = resolved as Character & { _formulaChanges?: FormulaChange[] };
      return reconcileItemEffects(prepared, clean);
    });
    return { ...patch, characters };
  }, replace);
  // Applies an undoable change to the active character, then re-resolves its formulas.
  const applyCharacterTransform = (description: string, transform: (character: Character) => Character, isolated = false): boolean => {
    const state = get();
    const current = state.characters.find((character) => character.id === state.activeCharacterId);
    if (!current) return false;
    const updated = transform(current);
    if (updated === current) return false;
    get()._takeSnapshot(description, isolated);
    set((latest) => ({
      characters: resolveActiveCharacterFormulas(
        latest,
        latest.characters.map((character) => character.id === current.id ? updated : character),
      ),
    }));
    return true;
  };

  const recordCharacterEvent = (eventName: string, event: Omit<CharacterEvent, 'id'>, source: EventTelemetrySource) => {
    const state = get();
    const character = getActiveCharacter(state);
    if (!character) return;
    const { widgetType, metadata } = getEventTelemetryDetails(character, event);
    recordStoreEvent(state, { eventName, category: 'event', widgetType, source, metadata });
  };

  const api: StoreState = {
    characters: [],
    transientCharacterIds: [],
    activeCharacterId: null,
    mode: 'play',
    editingWidgetId: null,
    selectedWidgetId: null,
    selectedWidgetSource: null,
    characterCreatorRequest: null,

    createCharacter: (name) => set((state) => {
      const defaultSheet: Sheet = {
        id: uuidv4(),
        name: 'Main',
        widgets: []
      };
      const newChar: Character = {
        id: uuidv4(),
        name,
        sheets: [defaultSheet],
        activeSheetId: defaultSheet.id
      };
      recordStoreEvent(state, {
        eventName: 'character_created_blank',
        category: 'character',
        characterId: newChar.id,
        sheetId: defaultSheet.id,
        source: 'blank',
      });
      return { 
        characters: [...state.characters, newChar],
        activeCharacterId: newChar.id,
        mode: state.mode === 'vertical' ? 'vertical' as const : 'play' as const
      };
    }),

    createCharacterFromPreset: (preset, name, telemetrySource = 'unknown') => set((state) => {
      const { sheets: newSheets, activeSheetId, events, itemEffectValues, compendium } = remapCharacterIds(preset);

      const newChar: Character = {
        id: uuidv4(),
        name: name || preset.name,
        theme: preset.theme,
        sheets: newSheets,
        ...copyVariableData(preset),
        ...copyCompendiumData(preset),
        ...(itemEffectValues ? { itemEffectValues } : {}),
        ...(compendium ? { compendium } : {}),
        ...(events ? { events } : {}),
        activeSheetId
      };

      recordStoreEvent(state, {
        eventName: getPresetCreatedEventName(telemetrySource),
        category: 'character',
        characterId: newChar.id,
        sheetId: activeSheetId,
        source: telemetrySource,
        metadata: {
          presetName: preset.name,
          sheetCount: newSheets.length,
          widgetCount: newSheets.reduce((count, sheet) => count + sheet.widgets.length, 0),
        },
      });

      return {
        characters: [...state.characters, newChar],
        activeCharacterId: newChar.id,
        mode: state.mode === 'vertical' ? 'vertical' as const : 'play' as const
      };
    }),

    replaceBlankCharacterFromPreset: (characterId, preset, name, telemetrySource = 'unknown') => {
      const state = get();
      const existingCharacter = state.characters.find((character) => character.id === characterId);
      if (!existingCharacter || existingCharacter.sheets.some((sheet) => sheet.widgets.length > 0)) {
        return false;
      }

      const { sheets: newSheets, activeSheetId, events, itemEffectValues, compendium } = remapCharacterIds(preset);
      const replacement: Character = {
        id: existingCharacter.id,
        name: name || preset.name,
        theme: preset.theme,
        sheets: newSheets,
        ...copyVariableData(preset),
        ...copyCompendiumData(preset),
        ...(itemEffectValues ? { itemEffectValues } : {}),
        ...(compendium ? { compendium } : {}),
        ...(events ? { events } : {}),
        activeSheetId,
      };

      recordStoreEvent(state, {
        eventName: getPresetCreatedEventName(telemetrySource),
        category: 'character',
        characterId: replacement.id,
        sheetId: activeSheetId,
        source: telemetrySource,
        metadata: {
          presetName: preset.name,
          replacedBlankCharacter: true,
          sheetCount: newSheets.length,
          widgetCount: newSheets.reduce((count, sheet) => count + sheet.widgets.length, 0),
        },
      });

      withEventsSuppressed(() => set({
        characters: state.characters.map((character) => character.id === characterId ? replacement : character),
        activeCharacterId: characterId,
        mode: 'play',
        editingWidgetId: null,
        selectedWidgetId: null,
        selectedWidgetSource: null,
      }));
      return true;
    },

    createTransientCharacter: (name) => set((state) => {
      const transientIds = new Set(state.transientCharacterIds);
      state.transientCharacterIds.forEach((id) => {
        useTimelineStore.getState().clearEvents(id);
      });
      const defaultSheet: Sheet = {
        id: uuidv4(),
        name: 'Main',
        widgets: []
      };
      const newChar: Character = {
        id: uuidv4(),
        name,
        sheets: [defaultSheet],
        activeSheetId: defaultSheet.id
      };

      return {
        characters: [...state.characters.filter(c => !transientIds.has(c.id)), newChar],
        transientCharacterIds: [newChar.id],
        activeCharacterId: newChar.id,
        mode: state.mode === 'vertical' ? 'vertical' as const : 'play' as const
      };
    }),

    createTransientCharacterFromPreset: (preset, name) => set((state) => {
      const transientIds = new Set(state.transientCharacterIds);
      state.transientCharacterIds.forEach((id) => {
        useTimelineStore.getState().clearEvents(id);
      });
      const { sheets: newSheets, activeSheetId, events, itemEffectValues, compendium } = remapCharacterIds(preset);

      const newChar: Character = {
        id: uuidv4(),
        name: name || preset.name,
        theme: preset.theme,
        sheets: newSheets,
        ...copyVariableData(preset),
        ...copyCompendiumData(preset),
        ...(itemEffectValues ? { itemEffectValues } : {}),
        ...(compendium ? { compendium } : {}),
        ...(events ? { events } : {}),
        activeSheetId
      };

      return {
        characters: [...state.characters.filter(c => !transientIds.has(c.id)), newChar],
        transientCharacterIds: [newChar.id],
        activeCharacterId: newChar.id,
        mode: state.mode === 'vertical' ? 'vertical' as const : 'play' as const
      };
    }),

    cleanupTransientCharacters: () => set((state) => {
      if (state.transientCharacterIds.length === 0) return state;

      const transientIds = new Set(state.transientCharacterIds);
      state.transientCharacterIds.forEach((id) => {
        useTimelineStore.getState().clearEvents(id);
      });

      return {
        characters: state.characters.filter(c => !transientIds.has(c.id)),
        transientCharacterIds: [],
        activeCharacterId: state.activeCharacterId && transientIds.has(state.activeCharacterId) ? null : state.activeCharacterId,
        editingWidgetId: null,
        selectedWidgetId: null,
        selectedWidgetSource: null,
      };
    }),

    importCharacter: (character, telemetrySource = 'unknown') => set((state) => {
      const { sheets: newSheets, activeSheetId, events, itemEffectValues, compendium } = remapCharacterIds(character);

      const newChar: Character = {
        ...character,
        id: uuidv4(),
        name: character.name,
        sheets: newSheets,
        activeSheetId,
        events,
        itemEffectValues,
        ...(compendium ? { compendium } : {}),
      };

      recordStoreEvent(state, {
        eventName: getImportEventName(telemetrySource),
        category: 'character',
        characterId: newChar.id,
        sheetId: activeSheetId,
        source: telemetrySource,
        metadata: {
          sheetCount: newSheets.length,
          widgetCount: newSheets.reduce((count, sheet) => count + sheet.widgets.length, 0),
        },
      });

      return {
        characters: [...state.characters, newChar]
      };
    }),

    duplicateCharacter: (id) => set((state) => {
      const character = state.characters.find(c => c.id === id);
      if (!character) return state;

      const { sheets: newSheets, activeSheetId, events, itemEffectValues, compendium } = remapCharacterIds(character);

      const newChar: Character = {
        ...character,
        id: uuidv4(),
        name: `${character.name} (copy)`,
        sheets: newSheets,
        activeSheetId,
        events,
        itemEffectValues,
        ...(compendium ? { compendium } : {}),
      };

      recordStoreEvent(state, {
        eventName: 'character_duplicated',
        category: 'character',
        characterId: newChar.id,
        sheetId: activeSheetId,
        source: 'character_menu',
        metadata: {
          sourceCharacterId: id,
          sheetCount: newSheets.length,
          widgetCount: newSheets.reduce((count, sheet) => count + sheet.widgets.length, 0),
        },
      });

      return {
        characters: [...state.characters, newChar]
      };
    }),

    reorderCharacter: (characterId, newIndex) => set((state) => {
      const currentIndex = state.characters.findIndex((character) => character.id === characterId);
      const clampedIndex = Math.max(0, Math.min(newIndex, state.characters.length - 1));
      if (currentIndex < 0 || currentIndex === clampedIndex) return state;

      const characters = [...state.characters];
      const [character] = characters.splice(currentIndex, 1);
      characters.splice(clampedIndex, 0, character);
      return { characters };
    }),

    selectCharacter: (id, telemetrySource = 'character_list') => set((state) => {
      const transientIds = new Set(state.transientCharacterIds);
      const shouldCleanupTransients = id === null && transientIds.size > 0;
      if (shouldCleanupTransients) {
        state.transientCharacterIds.forEach((transientId) => {
          useTimelineStore.getState().clearEvents(transientId);
        });
      }

      if (id) {
        const character = state.characters.find(c => c.id === id);
        if (character) {
          recordStoreEvent(state, {
            eventName: 'character_opened',
            category: 'character',
            characterId: id,
            sheetId: character.activeSheetId,
            source: telemetrySource,
          });
        }
      }

      const remainingCharacters = shouldCleanupTransients ? state.characters.filter(c => !transientIds.has(c.id)) : state.characters;

      return {
        // Recalculate on open so values stored by older formula logic refresh.
        characters: resolveActiveCharacterFormulas({ activeCharacterId: id, characters: state.characters }, remainingCharacters),
        transientCharacterIds: shouldCleanupTransients ? [] : state.transientCharacterIds,
        activeCharacterId: id,
        mode: state.mode === 'vertical' ? 'vertical' as const : 'play' as const,
        editingWidgetId: null,
        selectedWidgetId: null,
        selectedWidgetSource: null,
      };
    }),

    deleteCharacter: (id) => set((state) => {
      const character = state.characters.find(c => c.id === id);
      if (character) {
        recordStoreEvent(state, {
          eventName: 'character_deleted',
          category: 'character',
          characterId: id,
          sheetId: character.activeSheetId,
          source: 'character_menu',
          metadata: {
            sheetCount: character.sheets.length,
            widgetCount: character.sheets.reduce((count, sheet) => count + sheet.widgets.length, 0),
          },
        });
        useTimelineStore.getState().clearEvents(id);
        useUndoStore.getState().clearHistory(id);
      }

      return {
        characters: state.characters.filter(c => c.id !== id),
        activeCharacterId: state.activeCharacterId === id ? null : state.activeCharacterId
      };
    }),

    updateCharacterName: (id, name) => set((state) => {
      const character = state.characters.find(c => c.id === id);
      if (character && character.name !== name) {
        recordStoreEvent(state, {
          eventName: 'character_renamed',
          category: 'character',
          characterId: id,
          sheetId: character.activeSheetId,
          source: 'character_name',
        });
      }

      return {
        characters: state.characters.map(c => c.id === id ? { ...c, name } : c)
      };
    }),

    updateCharacterTheme: (id, theme) => set((state) => {
      const character = state.characters.find(c => c.id === id);
      if (character && character.theme !== theme) {
        recordStoreEvent(state, {
          eventName: 'character_theme_changed',
          category: 'theme',
          characterId: id,
          sheetId: character.activeSheetId,
          source: 'theme_selection',
          metadata: { themeId: theme },
        });
      }

      return {
        characters: state.characters.map(c => c.id === id ? { ...c, theme } : c)
      };
    }),

    requestCharacterCreator: (request) => set({ characterCreatorRequest: request }),

    clearCharacterCreatorRequest: () => set({ characterCreatorRequest: null }),

    setMode: (mode) => set((state) => {
      if (state.mode !== mode) {
        recordStoreEvent(state, {
          eventName: 'mode_changed',
          category: 'view',
          source: 'sheet_toolbar',
          metadata: {
            previousMode: state.mode,
            nextMode: mode,
          },
        });
      }

      return { mode, selectedWidgetId: null, selectedWidgetSource: null };
    }),

    setEditingWidgetId: (id) => set({ editingWidgetId: id }),

    setSelectedWidgetId: (id, source = 'pointer') => set({
      selectedWidgetId: id,
      selectedWidgetSource: id ? source : null,
    }),

    // Sheet Actions
    createSheet: (name) => set((state) => {
      if (!state.activeCharacterId) return state;
      
      const newSheet: Sheet = {
        id: uuidv4(),
        name,
        widgets: []
      };
      recordStoreEvent(state, {
        eventName: 'sheet_created',
        category: 'sheet',
        sheetId: newSheet.id,
        source: 'sheet_selector',
        metadata: { sheetCount: (state.characters.find(c => c.id === state.activeCharacterId)?.sheets.length ?? 0) + 1 },
      });
      
      return {
        characters: state.characters.map(c => {
          if (c.id === state.activeCharacterId) {
            return {
              ...c,
              sheets: [...c.sheets, newSheet],
              activeSheetId: newSheet.id
            };
          }
          return c;
        })
      };
    }),

    selectSheet: (sheetId) => set((state) => {
      if (!state.activeCharacterId) return state;
      const character = state.characters.find(c => c.id === state.activeCharacterId);
      if (!character || character.activeSheetId === sheetId) return state;

      recordStoreEvent(state, {
        eventName: 'sheet_selected',
        category: 'sheet',
        sheetId,
        source: 'sheet_selector',
        metadata: { previousSheetId: character.activeSheetId },
      });
      
      return {
        characters: state.characters.map(c => {
          if (c.id === state.activeCharacterId) {
            return { ...c, activeSheetId: sheetId };
          }
          return c;
        })
      };
    }),

    deleteSheet: (sheetId) => {
      // Take snapshot before deleting sheet
      get()._takeSnapshot('Delete sheet');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        const character = state.characters.find(c => c.id === state.activeCharacterId);
        const sheet = character?.sheets.find(s => s.id === sheetId);
        if (character && sheet && character.sheets.length > 1) {
          recordStoreEvent(state, {
            eventName: 'sheet_deleted',
            category: 'sheet',
            sheetId,
            source: 'sheet_selector',
            metadata: { widgetCount: sheet.widgets.length },
          });
        }
        
        return {
          characters: state.characters.map(c => {
            if (c.id !== state.activeCharacterId) return c;
            
            // Don't delete if it's the only sheet
            if (c.sheets.length <= 1) return c;
            
            const newSheets = c.sheets.filter(s => s.id !== sheetId);
            const newActiveSheetId = c.activeSheetId === sheetId 
              ? newSheets[0].id 
              : c.activeSheetId;
            
            return {
              ...c,
              sheets: newSheets,
              activeSheetId: newActiveSheetId
            };
          })
        };
      });
    },

    renameSheet: (sheetId, name) => set((state) => {
      if (!state.activeCharacterId) return state;
      const character = state.characters.find(c => c.id === state.activeCharacterId);
      const sheet = character?.sheets.find(s => s.id === sheetId);
      if (sheet && sheet.name !== name) {
        recordStoreEvent(state, {
          eventName: 'sheet_renamed',
          category: 'sheet',
          sheetId,
          source: 'sheet_selector',
        });
      }
      
      return {
        characters: state.characters.map(c => {
          if (c.id !== state.activeCharacterId) return c;
          
          return {
            ...c,
            sheets: c.sheets.map(s => 
              s.id === sheetId ? { ...s, name } : s
            )
          };
        })
      };
    }),

    toggleSheetGmOnly: (sheetId) => set((state) => {
      if (!state.activeCharacterId) return state;
      return {
        characters: state.characters.map((c) => {
          if (c.id !== state.activeCharacterId) return c;
          return {
            ...c,
            sheets: c.sheets.map((s) => (
              s.id === sheetId ? { ...s, gmOnly: !s.gmOnly } : s
            )),
          };
        }),
      };
    }),

    setCharacterTableStatSlots: (characterId, slots) => set((state) => ({
      characters: state.characters.map((c) => (
        c.id === characterId ? { ...c, tableStatSlots: slots } : c
      )),
    })),

    reorderSheets: (sheetIds) => {
      const character = get().characters.find(c => c.id === get().activeCharacterId);
      if (!character || sheetIds.length !== character.sheets.length) return;
      const byId = new Map(character.sheets.map(s => [s.id, s]));
      if (sheetIds.some(id => !byId.has(id)) || new Set(sheetIds).size !== sheetIds.length) return;
      if (sheetIds.every((id, index) => character.sheets[index].id === id)) return;

      get()._takeSnapshot('Reorder sheets');
      set((state) => ({
        characters: state.characters.map(c => (
          c.id === state.activeCharacterId
            ? { ...c, sheets: sheetIds.map(id => byId.get(id)!) }
            : c
        )),
      }));
    },

    addWidget: (type, x, y, viewport, placement = 'smart') => {
      // Take snapshot before the change
      get()._takeSnapshot('Add widget');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        
        // Find the active character and get current widgets
        const activeChar = state.characters.find(c => c.id === state.activeCharacterId);
        if (!activeChar) return state;
        
        const currentWidgets = getActiveSheetWidgets(activeChar);
        
        // Calculate smart position
        let finalX = x;
        let finalY = y;
        const GRID_SIZE = WIDGET_GRID_SIZE;
        const DEFAULT_WIDTH = 200;
        const DEFAULT_HEIGHT = 120;
        const newWidgetWidth = snapWidgetDimension(
          type === 'GRID_MAP' ? 640 : type === 'INVENTORY' || type === 'COMPENDIUM' ? 300 : type === 'INVENTORY_SLOTS' ? INVENTORY_SLOTS_DEFAULT_SIZE.width : type === 'INVENTORY_GRID' ? INVENTORY_GRID_DEFAULT_SIZE.width : type === 'PROGRESS_CLOCK' ? 360 : type === 'DECK_OF_CARDS' ? 150 : type === 'LABEL' ? 160 : type === 'TOGGLE' ? 140 : type === 'THRESHOLD_TRACK' ? 280 : type === 'XP_LEVEL' ? 240 : type === 'SKILL_TREE' ? 440 : type === 'DICE_POOL' ? 260 : type === 'CALENDAR' ? 340 : type === 'ACTIONS' ? 300 : DEFAULT_WIDTH,
          DEFAULT_WIDTH,
        ) ?? DEFAULT_WIDTH;
        const newWidgetHeight = snapWidgetDimension(
          type === 'GRID_MAP' ? 460 : type === 'INVENTORY' || type === 'COMPENDIUM' ? 180 : type === 'INVENTORY_SLOTS' ? INVENTORY_SLOTS_DEFAULT_SIZE.height : type === 'INVENTORY_GRID' ? INVENTORY_GRID_DEFAULT_SIZE.height : type === 'DECK_OF_CARDS' ? 210 : type === 'PROGRESS_CLOCK' ? 180 : type === 'LABEL' ? 30 : type === 'TOGGLE' ? 50 : type === 'WALLET' ? 140 : type === 'THRESHOLD_TRACK' || type === 'XP_LEVEL' ? 100 : type === 'SKILL_TREE' ? 190 : type === 'DICE_POOL' ? 230 : type === 'CALENDAR' ? 340 : type === 'ACTIONS' ? 120 : DEFAULT_HEIGHT,
          DEFAULT_HEIGHT,
        ) ?? DEFAULT_HEIGHT;
        const GAP = 20;
        
        // Helper to check if a rectangle overlaps with any existing widget
        const overlapsWidget = (testX: number, testY: number, testW: number, testH: number): boolean => {
          return currentWidgets.some(w => {
            const wRight = w.x + (w.w || DEFAULT_WIDTH);
            const wBottom = w.y + (w.h || DEFAULT_HEIGHT);
            const testRight = testX + testW;
            const testBottom = testY + testH;
            return !(testX >= wRight || testRight <= w.x || testY >= wBottom || testBottom <= w.y);
          });
        };
        
        if (placement !== 'exact' && viewport && currentWidgets.length === 0) {
          // Calculate visible area in canvas coordinates
          const visibleLeft = -viewport.pan.x / viewport.scale;
          const visibleTop = -viewport.pan.y / viewport.scale;
          const visibleWidth = viewport.width / viewport.scale;
          const visibleHeight = viewport.height / viewport.scale;
          const visibleRight = visibleLeft + visibleWidth;
          const visibleBottom = visibleTop + visibleHeight;
          
          // Add some padding from edges
          const PADDING = 40;
          const searchLeft = Math.max(0, visibleLeft + PADDING);
          const searchTop = Math.max(0, visibleTop + PADDING);
          const searchRight = visibleRight - PADDING - newWidgetWidth;
          const searchBottom = visibleBottom - PADDING - newWidgetHeight;
          
          // Search for first available position in visible area (left to right, top to bottom)
          let found = false;
          const SEARCH_STEP = GRID_SIZE * 2; // Search in steps of 20px for efficiency
          
          for (let testY = searchTop; testY <= searchBottom && !found; testY += SEARCH_STEP) {
            for (let testX = searchLeft; testX <= searchRight && !found; testX += SEARCH_STEP) {
              const snappedX = Math.round(testX / GRID_SIZE) * GRID_SIZE;
              const snappedY = Math.round(testY / GRID_SIZE) * GRID_SIZE;
              
              if (!overlapsWidget(snappedX, snappedY, newWidgetWidth, newWidgetHeight)) {
                finalX = snappedX;
                finalY = snappedY;
                found = true;
              }
            }
          }
          
          // If no space found in visible area, place at center of visible area
          if (!found) {
            finalX = Math.round((visibleLeft + visibleWidth / 2 - newWidgetWidth / 2) / GRID_SIZE) * GRID_SIZE;
            finalY = Math.round((visibleTop + visibleHeight / 2 - newWidgetHeight / 2) / GRID_SIZE) * GRID_SIZE;
          }
        } else if (placement !== 'exact' && currentWidgets.length === 0) {
          // No widgets and no viewport - place in center of viewport (roughly)
          finalX = Math.round(400 / GRID_SIZE) * GRID_SIZE;
          finalY = Math.round(300 / GRID_SIZE) * GRID_SIZE;
        } else if (placement !== 'exact') {
          // Fallback: Find the bounding box of all existing widgets
          const minX = Math.min(...currentWidgets.map(w => w.x));
          const maxX = Math.max(...currentWidgets.map(w => w.x + (w.w || DEFAULT_WIDTH)));
          const minY = Math.min(...currentWidgets.map(w => w.y));
          const maxY = Math.max(...currentWidgets.map(w => w.y + (w.h || DEFAULT_HEIGHT)));
          
          // Place new widget to the right of existing widgets
          finalX = Math.round((maxX + GAP) / GRID_SIZE) * GRID_SIZE;
          finalY = Math.round(minY / GRID_SIZE) * GRID_SIZE;
          
          // If it would be too far right (> 1500px), start a new row below
          if (finalX > 1500) {
            finalX = Math.round(minX / GRID_SIZE) * GRID_SIZE;
            finalY = Math.round((maxY + GAP) / GRID_SIZE) * GRID_SIZE;
          }
        }
        
        const getDefaultLabel = (widgetType: WidgetType): string => {
          const defaultLabels: Record<WidgetType, string> = {
            'NUMBER': 'Trackers',
            'NUMBER_DISPLAY': 'Stats',
            'LABEL': 'Label',
            'LIST': 'List',
            'TEXT': 'Notes',
            'CHECKBOX': 'Checklist',
            'HEALTH_BAR': 'Health',
            'DICE_ROLLER': 'Roll',
            'DICE_TRAY': 'Dice Tray',
            'SPELL_SLOT': 'Spell Slots',
            'IMAGE': '',
            'POOL': 'Resources',
            'TOGGLE': 'Switch',
            'TOGGLE_GROUP': 'Conditions',
            'TABLE': 'Table',
            'TIME_TRACKER': 'Temporary Effects',
            'FORM': 'Character Info',
            'MIXED_FIELDS': 'Mixed Fields',
            'REST_BUTTON': 'Rest',
            'EVENT_BUTTON': 'Event button',
            'PROGRESS_BAR': 'Progress',
            'PROGRESS_CLOCK': 'Progress clocks',
            'MAP_SKETCHER': 'Map',
            'GRID_MAP': 'Grid Map',
            'ROLL_TABLE': 'Random Table',
            'INITIATIVE_TRACKER': 'Initiative Tracker',
            'INVENTORY': 'Inventory',
            'COMPENDIUM': 'Codex',
            'INVENTORY_SLOTS': 'Equipment',
            'INVENTORY_GRID': 'Inventory',
            'DECK': 'Legacy Deck of Cards',
            'DECK_OF_CARDS': 'Deck of Cards',
            'TIMER': 'Timer',
            'STEP_DICE': 'Step Dice',
            'WALLET': 'Wallet',
            'THRESHOLD_TRACK': 'Track',
            'XP_LEVEL': 'Experience',
            'SKILL_TREE': 'Skills',
            'DICE_POOL': 'Dice pool',
            'CALENDAR': 'Calendar',
            'ACTIONS': 'Actions',
          };
          return defaultLabels[widgetType] || '';
        };

        const snappedX = snapWidgetCoordinate(finalX);
        const snappedY = snapWidgetCoordinate(finalY);
        const newWidget: Widget = {
          id: uuidv4(),
          type,
          x: snappedX,
          y: snappedY,
          w: newWidgetWidth,
          h: newWidgetHeight,
          zIndex: getNextWidgetZIndex(currentWidgets),
          data: {
            label: getDefaultLabel(type),
            value: 0,
            items: [],
            text: '',
            ...(type === 'NUMBER_DISPLAY' ? {
              displayLayout: 'auto' as const,
              numberBoxFixedAspectRatio: true,
              numberBoxScale: 100,
            } : {}),
            ...(type === 'HEALTH_BAR' ? { showIncrementButtons: true, temporaryValue: 0, enableTemporaryHp: true } : {}),
            ...(type === 'PROGRESS_BAR' ? { showPercentage: false, showIncrementButtons: false } : {}),
            ...(type === 'PROGRESS_CLOCK' ? {
              clockItems: [{ id: uuidv4(), name: '', segments: 6, value: 0 }],
              clockLayout: 'auto' as const,
              clockSize: 100,
            } : {}),
            ...(type === 'ACTIONS' ? { actionTypes: createDefaultActionTypes(), actionsShowNames: true, actionsShowCounts: true } : {}),
            ...(type === 'POOL' ? {
              poolResources: [{ name: 'Resource 1', max: 5, current: 5, style: 'dots' }],
              showPoolCount: false,
            } : {}),
            ...(type === 'TOGGLE' ? { toggleState: false, inlineLabel: true } : {}),
            ...(type === 'EVENT_BUTTON' ? { buttonText: 'Event button' } : {}),
            ...(type === 'TIME_TRACKER' ? {
              effectSuggestions: [
                'Poisoned',
                'Burning',
                'Blinded',
                'Charmed',
                'Frightened',
                'Stunned',
                'Prone',
                'Restrained',
                'Slowed',
                'Hasted',
                'Invisible',
                'Blessed',
              ],
            } : {}),
            ...(type === 'MIXED_FIELDS' ? { mixedFields: [], labelWidth: 33 } : {}),
            ...(type === 'GRID_MAP' ? {
              gridMapTokens: [],
              gridMapWalls: [],
              gridMapGridType: 'square',
              gridMapGridSize: 32,
              gridMapGridColor: '#cbd5e1',
              gridMapGridOpacity: 0.3,
              gridMapWallColor: '#64748b',
              gridMapWallWidth: 4,
              gridMapDefaultTokenColor: '#2563eb',
              gridMapCellDistance: 5,
              gridMapDistanceUnit: 'ft',
            } : {}),
            ...(type === 'INVENTORY' ? getDefaultInventoryData() : {}),
            ...(type === 'COMPENDIUM' ? getDefaultCompendiumData() : {}),
            ...(type === 'INVENTORY_SLOTS' ? getDefaultInventorySlotsData() : {}),
            ...(type === 'INVENTORY_GRID' ? getDefaultInventoryGridData() : {}),
            ...(type === 'WALLET' ? { walletCurrencies: createDefaultWalletCurrencies(), walletShowTotal: true } : {}),
            ...(type === 'THRESHOLD_TRACK' ? {
              currentValue: 0,
              minValue: 0,
              maxValue: 10,
              trackStyle: 'steps' as const,
              trackThresholdMode: 'rising' as const,
              trackShowZoneNames: true,
              showValues: true,
              showIncrementButtons: true,
              trackThresholds: [
                { id: uuidv4(), name: 'Uneasy', value: 3 },
                { id: uuidv4(), name: 'Strained', value: 6, modifier: -1 },
                { id: uuidv4(), name: 'Critical', value: 9, modifier: -2 },
              ],
            } : {}),
            ...(type === 'XP_LEVEL' ? {
              currentValue: 0,
              xpLevels: createExperienceLevels(EXPERIENCE_PRESETS[0].thresholds),
              xpFirstLevel: 1,
              xpShowLevelName: true,
            } : {}),
            ...(type === 'SKILL_TREE' ? (() => {
              const [foundation, technique, specialty, capstone] = [uuidv4(), uuidv4(), uuidv4(), uuidv4()];
              return {
                currentValue: 3,
                skillTreeUsePoints: true,
                skillTreeOrientation: 'horizontal' as const,
                skillNodes: [
                  { id: foundation, name: 'Foundation', cost: 1, requires: [], unlocked: false },
                  { id: technique, name: 'Technique', cost: 1, requires: [foundation], unlocked: false },
                  { id: specialty, name: 'Specialty', cost: 2, requires: [foundation], unlocked: false },
                  { id: capstone, name: 'Capstone', cost: 3, requires: [technique, specialty], unlocked: false },
                ],
              };
            })() : {}),
            ...(type === 'CALENDAR' ? createDefaultCalendarData() : {}),
            ...(type === 'DICE_POOL' ? {
              dicePoolFaces: 10,
              dicePoolRule: 'successes' as const,
              dicePoolTarget: 8,
              dicePoolOnesCancel: true,
              dicePoolShowBonus: true,
              dicePoolComponents: [
                { id: uuidv4(), name: 'Attribute', dice: 3, active: false },
                { id: uuidv4(), name: 'Skill', dice: 2, active: false },
                { id: uuidv4(), name: 'Gear', dice: 1, active: false },
              ],
            } : {}),
            ...(type === 'DECK_OF_CARDS' ? {
              cardTableCards: [],
              cardTableDiscardedCards: [],
              cardTableShowDiscard: true,
              cardTableShowGrabAll: true,
            } : {}),
          }
        };

        recordStoreEvent(state, {
          eventName: 'widget_added',
          category: 'widget',
          widgetType: type,
          source: viewport ? 'toolbox_visible_area' : 'toolbox',
          metadata: { x: snappedX, y: snappedY },
        });

        return {
          characters: state.characters.map(c => {
            if (c.id === state.activeCharacterId) {
              return updateActiveSheetWidgets(c, widgets => [...widgets, newWidget]);
            }
            return c;
          })
        };
      });
    },

    convertWidget: (widgetId, targetType, options = {}) => {
      const character = get().characters.find((c) => c.id === get().activeCharacterId);
      const widget = character ? getActiveSheetWidgets(character).find((candidate) => candidate.id === widgetId) : undefined;
      const conversion = widget ? convertWidgetData(widget, targetType, { choice: options.choice, character }) : null;
      if (!widget || !conversion) return;

      get()._takeSnapshot('Convert widget');

      set((state) => {
        let characters = state.characters.map((c) => (
          c.id === state.activeCharacterId
            ? updateActiveSheetWidgets(conversion.character ?? c, (widgets) => widgets.map((w) => (
                w.id === widgetId
                  ? {
                      ...w,
                      type: targetType,
                      data: conversion.data,
                      ...(options.height ? { h: snapWidgetDimension(options.height) } : {}),
                    }
                  : w
              )))
            : c
        ));
        characters = resolveActiveCharacterFormulas(state, characters);

        recordStoreEvent(state, {
          eventName: 'widget_converted',
          category: 'widget',
          widgetType: targetType,
          source: 'widget_menu',
          metadata: { widgetId, from: widget.type },
        });

        return { characters };
      });
    },

    cloneWidget: (widgetId) => {
      // Take snapshot before the change
      get()._takeSnapshot('Clone widget');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        
        const activeChar = state.characters.find(c => c.id === state.activeCharacterId);
        if (!activeChar) return state;
        
        const currentWidgets = getActiveSheetWidgets(activeChar);
        const sourceWidget = currentWidgets.find(w => w.id === widgetId);
        if (!sourceWidget) return state;
        
        const OFFSET = 30; // Offset the clone slightly from original
        
        const newWidgetId = uuidv4();
        const baseSourceWidget = stripItemEffectContributions(activeChar).sheets.flatMap((sheet) => sheet.widgets).find((widget) => widget.id === widgetId)!;
        const normalizedSourceWidget = normalizeWidgetGeometry(baseSourceWidget);
        const newWidget: Widget = {
          id: newWidgetId,
          type: normalizedSourceWidget.type,
          x: snapWidgetCoordinate(normalizedSourceWidget.x + OFFSET),
          y: snapWidgetCoordinate(normalizedSourceWidget.y + OFFSET),
          w: normalizedSourceWidget.w,
          h: normalizedSourceWidget.h,
          zIndex: getNextWidgetZIndex(currentWidgets),
          data: cloneWidgetData(normalizedSourceWidget.type, normalizedSourceWidget.data, newWidgetId, normalizedSourceWidget.id),
        };

        recordStoreEvent(state, {
          eventName: 'widget_cloned',
          category: 'widget',
          widgetType: sourceWidget.type,
          source: 'widget_menu',
          metadata: { sourceWidgetId: widgetId },
        });

        return {
          characters: state.characters.map(c => {
            if (c.id === state.activeCharacterId) {
              return updateActiveSheetWidgets(c, widgets => [...widgets, newWidget]);
            }
            return c;
          })
        };
      });
    },

    addWidgetFromTemplate: (template, viewport) => {
      // Take snapshot before the change
      get()._takeSnapshot('Add widget from template');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        
        const activeChar = state.characters.find(c => c.id === state.activeCharacterId);
        if (!activeChar) return state;
        
        const currentWidgets = getActiveSheetWidgets(activeChar);
        
        // Calculate smart position (same logic as addWidget)
        let finalX = 100;
        let finalY = 100;
        const GRID_SIZE = WIDGET_GRID_SIZE;
        const GAP = 20;
        const DEFAULT_WIDTH = snapWidgetDimension(template.w, 200) ?? 200;
        const DEFAULT_HEIGHT = snapWidgetDimension(template.h, 120) ?? 120;
        
        // Helper to check if a rectangle overlaps with any existing widget
        const overlapsWidget = (testX: number, testY: number, testW: number, testH: number): boolean => {
          return currentWidgets.some(w => {
            const wRight = w.x + (w.w || 200);
            const wBottom = w.y + (w.h || 120);
            const testRight = testX + testW;
            const testBottom = testY + testH;
            return !(testX >= wRight || testRight <= w.x || testY >= wBottom || testBottom <= w.y);
          });
        };
        
        if (viewport) {
          // Calculate visible area in canvas coordinates
          const visibleLeft = -viewport.pan.x / viewport.scale;
          const visibleTop = -viewport.pan.y / viewport.scale;
          const visibleWidth = viewport.width / viewport.scale;
          const visibleHeight = viewport.height / viewport.scale;
          const visibleRight = visibleLeft + visibleWidth;
          const visibleBottom = visibleTop + visibleHeight;
          
          // Add some padding from edges
          const PADDING = 40;
          const searchLeft = Math.max(0, visibleLeft + PADDING);
          const searchTop = Math.max(0, visibleTop + PADDING);
          const searchRight = visibleRight - PADDING - DEFAULT_WIDTH;
          const searchBottom = visibleBottom - PADDING - DEFAULT_HEIGHT;
          
          // Search for first available position in visible area (left to right, top to bottom)
          let found = false;
          const SEARCH_STEP = GRID_SIZE * 2;
          
          for (let testY = searchTop; testY <= searchBottom && !found; testY += SEARCH_STEP) {
            for (let testX = searchLeft; testX <= searchRight && !found; testX += SEARCH_STEP) {
              const snappedX = Math.round(testX / GRID_SIZE) * GRID_SIZE;
              const snappedY = Math.round(testY / GRID_SIZE) * GRID_SIZE;
              
              if (!overlapsWidget(snappedX, snappedY, DEFAULT_WIDTH, DEFAULT_HEIGHT)) {
                finalX = snappedX;
                finalY = snappedY;
                found = true;
              }
            }
          }
          
          // If no space found in visible area, place at center of visible area
          if (!found) {
            finalX = Math.round((visibleLeft + visibleWidth / 2 - DEFAULT_WIDTH / 2) / GRID_SIZE) * GRID_SIZE;
            finalY = Math.round((visibleTop + visibleHeight / 2 - DEFAULT_HEIGHT / 2) / GRID_SIZE) * GRID_SIZE;
          }
        } else if (currentWidgets.length === 0) {
          finalX = Math.round(400 / GRID_SIZE) * GRID_SIZE;
          finalY = Math.round(300 / GRID_SIZE) * GRID_SIZE;
        } else {
          const minX = Math.min(...currentWidgets.map(w => w.x));
          const maxX = Math.max(...currentWidgets.map(w => w.x + (w.w || 200)));
          const minY = Math.min(...currentWidgets.map(w => w.y));
          const maxY = Math.max(...currentWidgets.map(w => w.y + (w.h || 120)));
          
          finalX = Math.round((maxX + GAP) / GRID_SIZE) * GRID_SIZE;
          finalY = Math.round(minY / GRID_SIZE) * GRID_SIZE;
          
          if (finalX > 1500) {
            finalX = Math.round(minX / GRID_SIZE) * GRID_SIZE;
            finalY = Math.round((maxY + GAP) / GRID_SIZE) * GRID_SIZE;
          }
        }
        
        const newWidgetId = uuidv4();
        const newWidget: Widget = {
          id: newWidgetId,
          type: template.type,
          x: snapWidgetCoordinate(finalX),
          y: snapWidgetCoordinate(finalY),
          w: DEFAULT_WIDTH,
          h: DEFAULT_HEIGHT,
          zIndex: getNextWidgetZIndex(currentWidgets),
          data: cloneWidgetData(template.type, template.data, newWidgetId, template.sourceWidgetId),
        };

        recordStoreEvent(state, {
          eventName: 'widget_added_from_template',
          category: 'template',
          widgetType: template.type,
          source: 'template_panel',
          metadata: { x: snapWidgetCoordinate(finalX), y: snapWidgetCoordinate(finalY) },
        });

        return {
          characters: state.characters.map(c => {
            if (c.id === state.activeCharacterId) {
              return updateActiveSheetWidgets(c, widgets => [...widgets, newWidget]);
            }
            return c;
          })
        };
      });
    },

    addGroupFromTemplate: (template, viewport) => {
      // Take snapshot before the change
      get()._takeSnapshot('Add group from template');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        
        const activeChar = state.characters.find(c => c.id === state.activeCharacterId);
        if (!activeChar) return state;
        
        const currentWidgets = getActiveSheetWidgets(activeChar);
        const templateWidgets = template.widgets.map((widget) => ({
          ...widget,
          relativeX: snapWidgetCoordinate(widget.relativeX),
          relativeY: snapWidgetCoordinate(widget.relativeY),
          w: snapWidgetDimension(widget.w, 200) ?? 200,
          h: snapWidgetDimension(widget.h, 120) ?? 120,
        }));
        
        // Calculate the bounding box of the group template
        let groupWidth = 0;
        let groupHeight = 0;
        templateWidgets.forEach(w => {
          const right = w.relativeX + w.w;
          const bottom = w.relativeY + w.h;
          groupWidth = Math.max(groupWidth, right);
          groupHeight = Math.max(groupHeight, bottom);
        });
        
        // Calculate smart position (same logic as addWidget)
        let finalX = 100;
        let finalY = 100;
        const GRID_SIZE = WIDGET_GRID_SIZE;
        const GAP = 20;
        
        // Helper to check if a rectangle overlaps with any existing widget
        const overlapsWidget = (testX: number, testY: number, testW: number, testH: number): boolean => {
          return currentWidgets.some(w => {
            const wRight = w.x + (w.w || 200);
            const wBottom = w.y + (w.h || 120);
            const testRight = testX + testW;
            const testBottom = testY + testH;
            return !(testX >= wRight || testRight <= w.x || testY >= wBottom || testBottom <= w.y);
          });
        };
        
        if (viewport) {
          // Calculate visible area in canvas coordinates
          const visibleLeft = -viewport.pan.x / viewport.scale;
          const visibleTop = -viewport.pan.y / viewport.scale;
          const visibleWidth = viewport.width / viewport.scale;
          const visibleHeight = viewport.height / viewport.scale;
          const visibleRight = visibleLeft + visibleWidth;
          const visibleBottom = visibleTop + visibleHeight;
          
          // Add some padding from edges
          const PADDING = 40;
          const searchLeft = Math.max(0, visibleLeft + PADDING);
          const searchTop = Math.max(0, visibleTop + PADDING);
          const searchRight = visibleRight - PADDING - groupWidth;
          const searchBottom = visibleBottom - PADDING - groupHeight;
          
          // Search for first available position in visible area
          let found = false;
          const SEARCH_STEP = GRID_SIZE * 2;
          
          for (let testY = searchTop; testY <= searchBottom && !found; testY += SEARCH_STEP) {
            for (let testX = searchLeft; testX <= searchRight && !found; testX += SEARCH_STEP) {
              const snappedX = Math.round(testX / GRID_SIZE) * GRID_SIZE;
              const snappedY = Math.round(testY / GRID_SIZE) * GRID_SIZE;
              
              if (!overlapsWidget(snappedX, snappedY, groupWidth, groupHeight)) {
                finalX = snappedX;
                finalY = snappedY;
                found = true;
              }
            }
          }
          
          // If no space found in visible area, place at center
          if (!found) {
            finalX = Math.round((visibleLeft + visibleWidth / 2 - groupWidth / 2) / GRID_SIZE) * GRID_SIZE;
            finalY = Math.round((visibleTop + visibleHeight / 2 - groupHeight / 2) / GRID_SIZE) * GRID_SIZE;
          }
        } else if (currentWidgets.length === 0) {
          finalX = Math.round(400 / GRID_SIZE) * GRID_SIZE;
          finalY = Math.round(300 / GRID_SIZE) * GRID_SIZE;
        } else {
          const minX = Math.min(...currentWidgets.map(w => w.x));
          const maxX = Math.max(...currentWidgets.map(w => w.x + (w.w || 200)));
          const minY = Math.min(...currentWidgets.map(w => w.y));
          const maxY = Math.max(...currentWidgets.map(w => w.y + (w.h || 120)));
          
          finalX = Math.round((maxX + GAP) / GRID_SIZE) * GRID_SIZE;
          finalY = Math.round(minY / GRID_SIZE) * GRID_SIZE;
          
          if (finalX > 1500) {
            finalX = Math.round(minX / GRID_SIZE) * GRID_SIZE;
            finalY = Math.round((maxY + GAP) / GRID_SIZE) * GRID_SIZE;
          }
        }
        
        // Generate new IDs for each widget
        const newGroupId = uuidv4();
        const widgetIds = templateWidgets.map(() => uuidv4());
        const entryIds = new Map<string, string>();
        const sourceWidgetIds = new Map<string, string>();
        templateWidgets.forEach((widget, index) => {
          if (widget.sourceWidgetId) sourceWidgetIds.set(widget.sourceWidgetId, widgetIds[index]);
          collectWidgetDataIds(widget.data, entryIds);
        });
        const groupZIndex = getNextWidgetZIndex(currentWidgets);
        
        // Create the new widgets
        const newWidgets: Widget[] = templateWidgets.map((wt, idx) => ({
          id: widgetIds[idx],
          type: wt.type,
          x: snapWidgetCoordinate(finalX + wt.relativeX),
          y: snapWidgetCoordinate(finalY + wt.relativeY),
          w: wt.w,
          h: wt.h,
          zIndex: groupZIndex,
          groupId: newGroupId,
          data: cloneWidgetData(wt.type, wt.data, widgetIds[idx], wt.sourceWidgetId, entryIds, sourceWidgetIds),
        }));
        
        // Set up attachedTo based on the attachments array
        template.attachments.forEach(([idx1, idx2]) => {
          const w1 = newWidgets[idx1];
          const w2 = newWidgets[idx2];
          if (w1 && w2) {
            w1.attachedTo = w1.attachedTo || [];
            w2.attachedTo = w2.attachedTo || [];
            if (!w1.attachedTo.includes(w2.id)) {
              w1.attachedTo.push(w2.id);
            }
            if (!w2.attachedTo.includes(w1.id)) {
              w2.attachedTo.push(w1.id);
            }
          }
        });

        recordStoreEvent(state, {
          eventName: 'widget_group_added_from_template',
          category: 'template',
          source: 'template_panel',
          metadata: {
            widgetCount: newWidgets.length,
            attachmentCount: template.attachments.length,
          },
        });
        
        return {
          characters: state.characters.map(c => {
            if (c.id === state.activeCharacterId) {
              return updateActiveSheetWidgets(c, widgets => [...widgets, ...newWidgets]);
            }
            return c;
          })
        };
      });
    },

    updateWidgetPosition: (id, x, y) => {
      // Take snapshot before the change (for moving widgets)
      get()._takeSnapshot('Move widget');
      const snappedX = snapWidgetCoordinate(x);
      const snappedY = snapWidgetCoordinate(y);
      
      set((state) => ({
        characters: state.characters.map(c => {
          if (c.id === state.activeCharacterId) {
            return updateActiveSheetWidgets(c, widgets => 
              widgets.map(w => w.id === id ? { ...w, x: snappedX, y: snappedY } : w)
            );
          }
          return c;
        })
      }));
    },

    applyWidgetLayouts: (layouts, actionDescription, extras) => {
      if (layouts.length === 0) return;
      get()._takeSnapshot(actionDescription);
      const layoutById = new Map(layouts.map(layout => [layout.id, layout]));
      set((state) => ({
        characters: state.characters.map(c => {
          if (c.id !== state.activeCharacterId) return c;
          return updateActiveSheetWidgets(c, widgets => {
            const arranged = widgets.map(w => {
              const layout = layoutById.get(w.id);
              if (!layout) return w;
              return {
                ...w,
                x: snapWidgetCoordinate(layout.x),
                y: snapWidgetCoordinate(layout.y),
                ...(layout.w === undefined ? {} : { w: snapWidgetDimension(layout.w) }),
                ...(layout.h === undefined ? {} : { h: snapWidgetDimension(layout.h) }),
                ...(extras?.autoStackOptions && w.id in extras.autoStackOptions ? { autoStack: extras.autoStackOptions[w.id] } : {}),
              };
            });
            const attached = extras?.attachPairs?.length ? attachWidgetPairs(arranged, extras.attachPairs) : arranged;
            return extras?.detachPairs?.length ? detachWidgetPairs(attached, extras.detachPairs) : attached;
          });
        })
      }));
    },

    bringWidgetToFront: (widgetId) => set((state) => {
      if (!state.activeCharacterId) return state;

      const character = state.characters.find(c => c.id === state.activeCharacterId);
      if (!character) return state;

      const widgets = getActiveSheetWidgets(character);
      const widget = widgets.find(candidate => candidate.id === widgetId);
      if (!widget) return state;

      const widgetsToRaise = new Set(
        widget.groupId
          ? widgets.filter(candidate => candidate.groupId === widget.groupId).map(candidate => candidate.id)
          : [widgetId]
      );
      // Already on top: skip the update so pointerdown doesn't re-render and persist the whole sheet.
      const topOtherZIndex = Math.max(
        100,
        ...widgets.filter(candidate => !widgetsToRaise.has(candidate.id)).map(candidate => candidate.zIndex ?? DEFAULT_WIDGET_Z_INDEX),
      );
      if (widgets.every(candidate => !widgetsToRaise.has(candidate.id) || (candidate.zIndex ?? DEFAULT_WIDGET_Z_INDEX) > topOtherZIndex)) {
        return state;
      }
      const zIndex = getNextWidgetZIndex(widgets);

      return {
        characters: state.characters.map(c => {
          if (c.id !== state.activeCharacterId) return c;
          return updateActiveSheetWidgets(c, currentWidgets => currentWidgets.map(currentWidget =>
            widgetsToRaise.has(currentWidget.id) ? { ...currentWidget, zIndex } : currentWidget
          ));
        })
      };
    }),

    updateWidgetSize: (id, w, h) => {
      get()._takeSnapshot('Resize widget');
      const snappedWidth = snapWidgetDimension(w);
      const snappedHeight = snapWidgetDimension(h);

      set((state) => ({
        characters: state.characters.map(c => {
          if (c.id === state.activeCharacterId) {
            return updateActiveSheetWidgets(c, widgets =>
              widgets.map(widget => widget.id === id
                ? { ...widget, w: snappedWidth, h: snappedHeight }
                : widget
              )
            );
          }
          return c;
        })
      }));
    },

    updateWidgetData: (id, data) => {
      // Take snapshot for widget data changes (interactions and editing)
      get()._takeSnapshot('Update widget');
      
      set((state) => {
        // First, apply primary update to the target widget
        let updatedCharacters = state.characters.map(c => {
          if (c.id === state.activeCharacterId) {
            return updateActiveSheetWidgets(c, widgets => 
              widgets.map(w => w.id === id ? { ...w, data: { ...w.data, ...data } } : w)
            );
          }
          return c;
        });

        // Then, resolve formulas across the entire character
        updatedCharacters = resolveActiveCharacterFormulas(state, updatedCharacters);

        return { characters: updatedCharacters };
      });
    },

    updateWidgetsData: (updates, actionDescription = 'Update widgets') => {
      if (updates.length === 0) return;
      get()._takeSnapshot(actionDescription);

      set((state) => {
        const dataById = new Map<string, Partial<WidgetData>>();
        for (const update of updates) dataById.set(update.id, { ...dataById.get(update.id), ...update.data });
        let updatedCharacters = state.characters.map((character) => {
          if (character.id !== state.activeCharacterId) return character;
          return {
            ...character,
            sheets: character.sheets.map((sheet) => (
              sheet.widgets.some((widget) => dataById.has(widget.id))
                ? {
                    ...sheet,
                    widgets: sheet.widgets.map((widget) => {
                      const data = dataById.get(widget.id);
                      return data ? { ...widget, data: { ...widget.data, ...data } } : widget;
                    }),
                  }
                : sheet
            )),
          };
        });
        updatedCharacters = resolveActiveCharacterFormulas(state, updatedCharacters);
        return { characters: updatedCharacters };
      });
    },

    toggleCardTableCard: (widgetId, cardId) => {
      const state = get();
      const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
      const activeSheet = character?.sheets.find((sheet) => sheet.id === character.activeSheetId);
      const widget = activeSheet?.widgets.find((entry) => entry.id === widgetId);
      if (!widget || widget.type !== 'DECK_OF_CARDS') return;
      const cards = normalizeCardTableOrigins(
        getCardTableCards(widget.data),
        widget.id,
        getCardTableBackDesign(widget.data),
      );
      if (!cards.some((card) => card.id === cardId)) return;

      get()._takeSnapshot('Flip card');
      set((currentState) => ({
        characters: currentState.characters.map((entry) => {
          if (entry.id !== currentState.activeCharacterId) return entry;
          return updateActiveSheetWidgets(entry, (widgets) => widgets.map((candidate) => (
            candidate.id === widgetId
              ? {
                  ...candidate,
                  data: {
                    ...candidate.data,
                    cardTableCards: normalizeCardTableOrigins(
                      getCardTableCards(candidate.data),
                      candidate.id,
                      getCardTableBackDesign(candidate.data),
                    ).map((card) => (
                      card.id === cardId ? { ...card, faceUp: !card.faceUp } : card
                    )),
                  },
                }
              : candidate
          )));
        }),
      }));
    },

    setCardTableCardsFaceUp: (widgetId, faceUp) => {
      const state = get();
      const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
      const activeSheet = character?.sheets.find((sheet) => sheet.id === character.activeSheetId);
      const widget = activeSheet?.widgets.find((entry) => entry.id === widgetId);
      if (!widget || widget.type !== 'DECK_OF_CARDS') return;
      const cards = normalizeCardTableOrigins(
        getCardTableCards(widget.data),
        widget.id,
        getCardTableBackDesign(widget.data),
      );
      if (!cards.length || cards.every((card) => card.faceUp === faceUp)) return;

      get()._takeSnapshot(faceUp ? 'Reveal all cards' : 'Hide all cards');
      set((currentState) => ({
        characters: currentState.characters.map((entry) => {
          if (entry.id !== currentState.activeCharacterId) return entry;
          return updateActiveSheetWidgets(entry, (widgets) => widgets.map((candidate) => (
            candidate.id === widgetId
              ? {
                  ...candidate,
                  data: {
                    ...candidate.data,
                    cardTableCards: normalizeCardTableOrigins(
                      getCardTableCards(candidate.data),
                      candidate.id,
                      getCardTableBackDesign(candidate.data),
                    ).map((card) => ({ ...card, faceUp })),
                  },
                }
              : candidate
          )));
        }),
      }));
    },

    moveCardTableCard: ({ sourceWidgetId, targetWidgetId, cardId }) => {
      if (sourceWidgetId === targetWidgetId) return;
      const state = get();
      const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
      const activeSheet = character?.sheets.find((sheet) => sheet.id === character.activeSheetId);
      const sourceWidget = activeSheet?.widgets.find((widget) => widget.id === sourceWidgetId);
      const targetWidget = activeSheet?.widgets.find((widget) => widget.id === targetWidgetId);
      if (!sourceWidget || !targetWidget || sourceWidget.type !== 'DECK_OF_CARDS' || targetWidget.type !== 'DECK_OF_CARDS') return;
      const sourceCards = normalizeCardTableOrigins(
        getCardTableCards(sourceWidget.data),
        sourceWidget.id,
        getCardTableBackDesign(sourceWidget.data),
      );
      const targetCards = normalizeCardTableOrigins(
        getCardTableCards(targetWidget.data),
        targetWidget.id,
        getCardTableBackDesign(targetWidget.data),
      );
      const card = sourceCards[0];
      if (!card || card.id !== cardId) return;

      get()._takeSnapshot('Move card');
      set((currentState) => ({
        characters: currentState.characters.map((entry) => {
          if (entry.id !== currentState.activeCharacterId) return entry;
          return updateActiveSheetWidgets(entry, (widgets) => widgets.map((widget) => {
            if (widget.id === sourceWidgetId) {
              return { ...widget, data: { ...widget.data, cardTableCards: sourceCards.slice(1) } };
            }
            if (widget.id === targetWidgetId) {
              return { ...widget, data: { ...widget.data, cardTableCards: [{ ...card }, ...targetCards] } };
            }
            return widget;
          }));
        }),
      }));
    },

    moveAllCardTableCards: ({ sourceWidgetId, targetWidgetId }) => {
      if (sourceWidgetId === targetWidgetId) return;
      const state = get();
      const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
      const activeSheet = character?.sheets.find((sheet) => sheet.id === character.activeSheetId);
      const sourceWidget = activeSheet?.widgets.find((widget) => widget.id === sourceWidgetId);
      const targetWidget = activeSheet?.widgets.find((widget) => widget.id === targetWidgetId);
      if (!sourceWidget || !targetWidget || sourceWidget.type !== 'DECK_OF_CARDS' || targetWidget.type !== 'DECK_OF_CARDS') return;
      const sourceCards = normalizeCardTableOrigins(
        getCardTableCards(sourceWidget.data),
        sourceWidget.id,
        getCardTableBackDesign(sourceWidget.data),
      );
      if (sourceCards.length === 0) return;
      const targetCards = normalizeCardTableOrigins(
        getCardTableCards(targetWidget.data),
        targetWidget.id,
        getCardTableBackDesign(targetWidget.data),
      );

      get()._takeSnapshot('Move Entire Deck of Cards');
      set((currentState) => ({
        characters: currentState.characters.map((entry) => {
          if (entry.id !== currentState.activeCharacterId) return entry;
          return updateActiveSheetWidgets(entry, (widgets) => widgets.map((widget) => {
            if (widget.id === sourceWidgetId) {
              return { ...widget, data: { ...widget.data, cardTableCards: [] } };
            }
            if (widget.id === targetWidgetId) {
              return { ...widget, data: { ...widget.data, cardTableCards: [...sourceCards, ...targetCards] } };
            }
            return widget;
          }));
        }),
      }));
    },

    discardCardTableCard: ({ sourceWidgetId, targetWidgetId, cardId }) => {
      const state = get();
      const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
      const activeSheet = character?.sheets.find((sheet) => sheet.id === character.activeSheetId);
      const sourceWidget = activeSheet?.widgets.find((widget) => widget.id === sourceWidgetId);
      const targetWidget = activeSheet?.widgets.find((widget) => widget.id === targetWidgetId);
      if (!sourceWidget || !targetWidget || sourceWidget.type !== 'DECK_OF_CARDS' || targetWidget.type !== 'DECK_OF_CARDS') return;
      const sourceCards = normalizeCardTableOrigins(
        getCardTableCards(sourceWidget.data),
        sourceWidget.id,
        getCardTableBackDesign(sourceWidget.data),
      );
      const card = sourceCards[0];
      if (!card || card.id !== cardId) return;
      const targetDiscardedCards = normalizeCardTableOrigins(
        getCardTableDiscardedCards(targetWidget.data),
        targetWidget.id,
        getCardTableBackDesign(targetWidget.data),
      );

      get()._takeSnapshot('Discard card');
      set((currentState) => ({
        characters: currentState.characters.map((entry) => {
          if (entry.id !== currentState.activeCharacterId) return entry;
          return updateActiveSheetWidgets(entry, (widgets) => widgets.map((widget) => {
            if (widget.id === sourceWidgetId && widget.id === targetWidgetId) {
              return {
                ...widget,
                data: {
                  ...widget.data,
                  cardTableCards: sourceCards.slice(1),
                  cardTableDiscardedCards: [{ ...card }, ...targetDiscardedCards],
                },
              };
            }
            if (widget.id === sourceWidgetId) {
              return { ...widget, data: { ...widget.data, cardTableCards: sourceCards.slice(1) } };
            }
            if (widget.id === targetWidgetId) {
              return {
                ...widget,
                data: { ...widget.data, cardTableDiscardedCards: [{ ...card }, ...targetDiscardedCards] },
              };
            }
            return widget;
          }));
        }),
      }));
    },

    discardAllCardTableCards: ({ sourceWidgetId, targetWidgetId }) => {
      const state = get();
      const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
      const activeSheet = character?.sheets.find((sheet) => sheet.id === character.activeSheetId);
      const sourceWidget = activeSheet?.widgets.find((widget) => widget.id === sourceWidgetId);
      const targetWidget = activeSheet?.widgets.find((widget) => widget.id === targetWidgetId);
      if (!sourceWidget || !targetWidget || sourceWidget.type !== 'DECK_OF_CARDS' || targetWidget.type !== 'DECK_OF_CARDS') return;
      const sourceCards = normalizeCardTableOrigins(
        getCardTableCards(sourceWidget.data),
        sourceWidget.id,
        getCardTableBackDesign(sourceWidget.data),
      );
      if (sourceCards.length === 0) return;
      const targetDiscardedCards = normalizeCardTableOrigins(
        getCardTableDiscardedCards(targetWidget.data),
        targetWidget.id,
        getCardTableBackDesign(targetWidget.data),
      );

      get()._takeSnapshot('Discard Entire Deck of Cards');
      set((currentState) => ({
        characters: currentState.characters.map((entry) => {
          if (entry.id !== currentState.activeCharacterId) return entry;
          return updateActiveSheetWidgets(entry, (widgets) => widgets.map((widget) => {
            if (widget.id === sourceWidgetId && widget.id === targetWidgetId) {
              return {
                ...widget,
                data: {
                  ...widget.data,
                  cardTableCards: [],
                  cardTableDiscardedCards: [...sourceCards, ...targetDiscardedCards],
                },
              };
            }
            if (widget.id === sourceWidgetId) {
              return { ...widget, data: { ...widget.data, cardTableCards: [] } };
            }
            if (widget.id === targetWidgetId) {
              return {
                ...widget,
                data: { ...widget.data, cardTableDiscardedCards: [...sourceCards, ...targetDiscardedCards] },
              };
            }
            return widget;
          }));
        }),
      }));
    },

    restoreCardTableCards: (widgetId, cardIds, position) => {
      if (cardIds.length === 0) return;
      const state = get();
      const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
      const activeSheet = character?.sheets.find((sheet) => sheet.id === character.activeSheetId);
      const widget = activeSheet?.widgets.find((entry) => entry.id === widgetId);
      if (!widget || widget.type !== 'DECK_OF_CARDS') return;
      const cards = normalizeCardTableOrigins(
        getCardTableCards(widget.data),
        widget.id,
        getCardTableBackDesign(widget.data),
      );
      const discardedCards = normalizeCardTableOrigins(
        getCardTableDiscardedCards(widget.data),
        widget.id,
        getCardTableBackDesign(widget.data),
      );
      const requestedIds = new Set(cardIds);
      const restoredCards = discardedCards.filter((card) => requestedIds.has(card.id));
      if (restoredCards.length === 0) return;
      const nextCards = position === 'top'
        ? [...restoredCards, ...cards]
        : position === 'bottom'
          ? [...cards, ...restoredCards]
          : restoredCards.reduce((entries, card) => {
              const insertionIndex = Math.floor(Math.random() * (entries.length + 1));
              entries.splice(insertionIndex, 0, card);
              return entries;
            }, [...cards]);

      get()._takeSnapshot(`${restoredCards.length === 1 ? 'Return discarded card' : 'Return discarded cards'} to ${position}`);
      set((currentState) => ({
        characters: currentState.characters.map((entry) => {
          if (entry.id !== currentState.activeCharacterId) return entry;
          return updateActiveSheetWidgets(entry, (widgets) => widgets.map((candidate) => (
            candidate.id === widgetId
              ? {
                  ...candidate,
                  data: {
                    ...candidate.data,
                    cardTableCards: nextCards,
                    cardTableDiscardedCards: discardedCards.filter((card) => !requestedIds.has(card.id)),
                  },
                }
              : candidate
          )));
        }),
      }));
    },

    gatherCardTableCards: (widgetId, shuffle, setFaceDown) => {
      const state = get();
      const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
      const activeSheet = character?.sheets.find((sheet) => sheet.id === character.activeSheetId);
      const originWidget = activeSheet?.widgets.find((widget) => widget.id === widgetId);
      if (!originWidget || originWidget.type !== 'DECK_OF_CARDS' || !activeSheet) return;

      const normalizedByWidget = new Map(activeSheet.widgets
        .filter((widget) => widget.type === 'DECK_OF_CARDS')
        .map((widget) => [
          widget.id,
          {
            cards: normalizeCardTableOrigins(
              getCardTableCards(widget.data),
              widget.id,
              getCardTableBackDesign(widget.data),
            ),
            discardedCards: normalizeCardTableOrigins(
              getCardTableDiscardedCards(widget.data),
              widget.id,
              getCardTableBackDesign(widget.data),
            ),
          },
        ]));
      const ownedCards = Array.from(normalizedByWidget.values())
        .flatMap((location) => [...location.cards, ...location.discardedCards])
        .concat((activeSheet.cardTableUnhostedCards ?? []).filter((card) => card.originWidgetId === widgetId))
        .filter((card) => card.originWidgetId === widgetId);

      ownedCards.sort((left, right) => (left.originOrder ?? 0) - (right.originOrder ?? 0));
      const homeLocation = normalizedByWidget.get(widgetId) ?? { cards: [], discardedCards: [] };
      const homeCards = homeLocation.cards;
      const visitingCards = homeCards.filter((card) => card.originWidgetId !== widgetId);
      const visitingDiscardedCards = homeLocation.discardedCards.filter((card) => card.originWidgetId !== widgetId);
      const gatheredHomeCards = [...ownedCards, ...visitingCards];
      if (shuffle) {
        const originalOrder = gatheredHomeCards.map((card) => card.id);
        for (let index = gatheredHomeCards.length - 1; index > 0; index -= 1) {
          const swapIndex = Math.floor(Math.random() * (index + 1));
          [gatheredHomeCards[index], gatheredHomeCards[swapIndex]] = [gatheredHomeCards[swapIndex], gatheredHomeCards[index]];
        }
        if (gatheredHomeCards.length > 1 && gatheredHomeCards.every((card, index) => card.id === originalOrder[index])) {
          gatheredHomeCards.push(gatheredHomeCards.shift()!);
        }
      }
      const finalHomeCards = setFaceDown
        ? gatheredHomeCards.map((card) => ({ ...card, faceUp: false }))
        : gatheredHomeCards;

      get()._takeSnapshot(`${shuffle ? 'Gather and shuffle cards' : 'Gather cards'}${setFaceDown ? ' face down' : ''}`);
      set((currentState) => ({
        characters: currentState.characters.map((entry) => {
          if (entry.id !== currentState.activeCharacterId) return entry;
          return {
            ...entry,
            sheets: entry.sheets.map((sheet) => {
              if (sheet.id !== entry.activeSheetId) return sheet;
              return {
                ...sheet,
                cardTableUnhostedCards: (sheet.cardTableUnhostedCards ?? [])
                  .filter((card) => card.originWidgetId !== widgetId),
                widgets: sheet.widgets.map((widget) => {
                  const location = normalizedByWidget.get(widget.id);
                  if (!location) return widget;
                  if (widget.id === widgetId) {
                    return {
                      ...widget,
                      data: {
                        ...widget.data,
                        cardTableCards: finalHomeCards,
                        cardTableDiscardedCards: visitingDiscardedCards,
                      },
                    };
                  }
                  return {
                    ...widget,
                    data: {
                      ...widget.data,
                      cardTableCards: location.cards.filter((card) => card.originWidgetId !== widgetId),
                      cardTableDiscardedCards: location.discardedCards.filter((card) => card.originWidgetId !== widgetId),
                    },
                  };
                }),
              };
            }),
          };
        }),
      }));
    },

    resetCardTableCards: (widgetId) => {
      get().gatherCardTableCards(widgetId, false, true);
    },

    moveInventoryItem: ({ sourceWidgetId, targetWidgetId, itemId, targetIndex, targetSlotId, targetCell }) => {
      const state = get();
      const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
      const activeSheet = character?.sheets.find((sheet) => sheet.id === character.activeSheetId);
      const sourceWidget = activeSheet?.widgets.find((widget) => widget.id === sourceWidgetId);
      const targetWidget = activeSheet?.widgets.find((widget) => widget.id === targetWidgetId);
      if (!sourceWidget || !targetWidget || !isInventoryWidgetType(sourceWidget.type) || !isInventoryWidgetType(targetWidget.type)) return;
      // Slots need a slot to drop on, grids need a square, and lists need a position.
      if ((targetWidget.type === 'INVENTORY_SLOTS') !== (targetSlotId !== undefined)) return;
      if ((targetWidget.type === 'INVENTORY_GRID') !== (targetCell !== undefined)) return;

      const sourceEndpoint = getInventoryItemEndpoint(sourceWidget);
      const targetEndpoint = getInventoryItemEndpoint(targetWidget);
      const prepareForTarget = (item: InventoryItem) => adaptInventoryItem(item, sourceEndpoint, targetEndpoint);
      const prepareForSource = (item: InventoryItem) => adaptInventoryItem(item, targetEndpoint, sourceEndpoint);
      const sourceItems = sourceWidget.data.inventoryItems || [];
      const targetItems = sourceWidgetId === targetWidgetId
        ? sourceItems
        : targetWidget.data.inventoryItems || [];
      const targetSlot = targetWidget.data.inventorySlots?.find((slot) => slot.id === targetSlotId);
      let result: ReturnType<typeof moveInventoryItemBetweenLists>;
      if (targetCell !== undefined) {
        result = moveInventoryItemToCell(sourceItems, targetItems, itemId, targetCell, getGridSize(targetWidget.data), prepareForTarget);
      } else if (targetSlotId !== undefined) {
        result = moveInventoryItemToSlot(sourceItems, targetItems, itemId, targetSlotId, prepareForSource, prepareForTarget, getSlotMaxItems(targetSlot));
        // An item swapped out of a slot has to find room on the grid the dragged item came from.
        if (result && sourceWidget.type === 'INVENTORY_GRID') {
          const returned = result.sourceItems.find((entry) => !sourceItems.some((original) => original.id === entry.id));
          if (returned) {
            const size = getGridSize(sourceWidget.data);
            const others = result.sourceItems.filter((entry) => entry.id !== returned.id);
            const freedPosition = layoutInventoryGrid(sourceItems, size).positions.get(itemId);
            const refit = placeItemInGrid(others, returned, size, freedPosition);
            if (!refit) return;
            result = { ...result, sourceItems: result.sourceItems.map((entry) => (entry.id === returned.id ? refit : entry)) };
          }
        }
      } else {
        result = moveInventoryItemBetweenLists(sourceItems, targetItems, itemId, targetIndex, prepareForTarget);
      }
      if (!result) return;
      const reordered = sourceWidgetId === targetWidgetId && targetSlotId === undefined && targetCell === undefined;

      get()._takeSnapshot(reordered ? 'Reorder inventory item' : 'Move inventory item');
      set((currentState) => {
        recordStoreEvent(currentState, {
          eventName: reordered ? 'inventory_item_reordered' : 'inventory_item_moved',
          category: 'widget',
          widgetType: targetWidget.type,
          source: 'inventory',
          metadata: { sourceWidgetId, targetWidgetId },
        });

        const updatedCharacters = currentState.characters.map((entry) => {
            if (entry.id !== currentState.activeCharacterId) return entry;
            return updateActiveSheetWidgets(entry, (widgets) => widgets.map((widget) => {
              if (sourceWidgetId === targetWidgetId && widget.id === sourceWidgetId) {
                return { ...widget, data: { ...widget.data, inventoryItems: result.sourceItems } };
              }
              if (widget.id === sourceWidgetId) {
                return { ...widget, data: { ...widget.data, inventoryItems: result.sourceItems } };
              }
              if (widget.id === targetWidgetId) {
                return { ...widget, data: { ...widget.data, inventoryItems: result.targetItems } };
              }
              return widget;
            }));
          });
        return { characters: resolveActiveCharacterFormulas(currentState, updatedCharacters) };
      });
    },

    saveInventoryItem: ({ sourceWidgetId, targetWidgetId, item }) => {
      const state = get();
      const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
      const activeSheet = character?.sheets.find((sheet) => sheet.id === character.activeSheetId);
      const sourceWidget = activeSheet?.widgets.find((widget) => widget.id === sourceWidgetId);
      const targetWidget = activeSheet?.widgets.find((widget) => widget.id === targetWidgetId);
      if (!sourceWidget || !targetWidget || !isInventoryWidgetType(sourceWidget.type) || !isInventoryWidgetType(targetWidget.type)) return;

      const bound = bindItemEffectTargets(character!, item);
      const sourceItems = sourceWidget.data.inventoryItems || [];
      const sourceIndex = sourceItems.findIndex((entry) => entry.id === item.id);
      const adaptedItem = adaptInventoryItem(bound.item, getInventoryItemEndpoint(sourceWidget), getInventoryItemEndpoint(targetWidget));
      const savedItem = targetWidget.type === 'INVENTORY_GRID' ? adaptedItem : withoutGridPosition(adaptedItem);
      const targetGridSize = targetWidget.type === 'INVENTORY_GRID' ? getGridSize(targetWidget.data) : undefined;
      let nextSourceItems: typeof sourceItems;
      let nextTargetItems: typeof sourceItems;

      if (sourceWidgetId === targetWidgetId) {
        if (targetGridSize) {
          const gridItems = saveItemInGrid(sourceItems, savedItem, targetGridSize);
          if (!gridItems) throw new Error('There is no room on the grid for this item.');
          nextSourceItems = gridItems;
        } else {
          nextSourceItems = [...sourceItems];
          if (sourceIndex >= 0) nextSourceItems[sourceIndex] = savedItem;
          else nextSourceItems.push(savedItem);
        }
        nextTargetItems = nextSourceItems;
      } else {
        const targetItems = targetWidget.data.inventoryItems || [];
        if (targetItems.some((entry) => entry.id === item.id)) return;
        nextSourceItems = sourceIndex >= 0
          ? sourceItems.filter((entry) => entry.id !== item.id)
          : sourceItems;
        if (targetGridSize) {
          const gridItems = saveItemInGrid(targetItems, savedItem, targetGridSize);
          if (!gridItems) throw new Error('There is no room on the grid for this item.');
          nextTargetItems = gridItems;
        } else {
          nextTargetItems = [...targetItems, savedItem];
        }
      }

      const action = sourceIndex < 0
        ? 'Add inventory item'
        : sourceWidgetId === targetWidgetId
          ? 'Edit inventory item'
          : 'Move inventory item';
      get()._takeSnapshot(action);
      set((currentState) => {
        recordStoreEvent(currentState, {
          eventName: sourceIndex < 0
            ? 'inventory_item_added'
            : sourceWidgetId === targetWidgetId
              ? 'inventory_item_edited'
              : 'inventory_item_moved',
          category: 'widget',
          widgetType: targetWidget.type,
          source: 'inventory_dialog',
          metadata: { sourceWidgetId, targetWidgetId },
        });

        const updatedCharacters = currentState.characters.map((entry) => {
            if (entry.id !== currentState.activeCharacterId) return entry;
            return updateActiveSheetWidgets(bound.character, (widgets) => widgets.map((widget) => {
              if (sourceWidgetId === targetWidgetId && widget.id === sourceWidgetId) {
                return { ...widget, data: { ...widget.data, inventoryItems: nextSourceItems } };
              }
              if (widget.id === sourceWidgetId) {
                return { ...widget, data: { ...widget.data, inventoryItems: nextSourceItems } };
              }
              if (widget.id === targetWidgetId) {
                return { ...widget, data: { ...widget.data, inventoryItems: nextTargetItems } };
              }
              return widget;
            }));
          });
        return { characters: resolveActiveCharacterFormulas(currentState, updatedCharacters) };
      });
    },

    addTimedEffect: (widgetId, effect) => {
      const current = getActiveCharacter(get());
      const widget = current?.sheets.flatMap((sheet) => sheet.widgets).find((entry) => entry.id === widgetId);
      if (!current || !widget || widget.type !== 'TIME_TRACKER' || widget.locked || get().mode === 'print') throw new Error('This timed-effects widget is no longer editable.');
      if (!effect.name.trim() || !Number.isFinite(effect.remainingSeconds) || effect.remainingSeconds <= 0) throw new Error('Enter a name and a positive duration.');
      if (effect.effects?.some((entry) => !Number.isFinite(entry.amount))) throw new Error('Effect amounts must be finite numbers.');
      const bound = bindEffectTargets(current, effect.effects ?? []);
      const saved = { ...effect, id: uuidv4(), effects: bound.effects };
      applyCharacterTransform('Add timed effect', () => ({
        ...bound.character,
        sheets: bound.character.sheets.map((sheet) => ({
          ...sheet, widgets: sheet.widgets.map((entry) => entry.id === widgetId
            ? { ...entry, data: { ...entry.data, timedEffects: [...(entry.data.timedEffects ?? []), saved] } } : entry),
        })),
      }));
    },

    saveWidgetEffects: (widgetId, sourceKey, effects) => {
      const current = getActiveCharacter(get());
      const widget = current?.sheets.flatMap((sheet) => sheet.widgets).find((entry) => entry.id === widgetId);
      if (!current || !widget || get().mode === 'print') throw new Error('This widget is no longer editable.');
      if (!getWidgetEffectSources(widget).some((source) => source.key === sourceKey)) throw new Error('The effect source changed. Open the dialog again.');
      if (effects.some((effect) => !Number.isFinite(effect.amount))) throw new Error('Effect amounts must be finite numbers.');
      const bound = bindEffectTargets(current, effects);
      const boundWidget = bound.character.sheets.flatMap((sheet) => sheet.widgets).find((entry) => entry.id === widgetId)!;
      const updated = setWidgetSourceEffects(boundWidget, sourceKey, bound.effects);
      applyCharacterTransform('Edit effects', () => ({
        ...bound.character,
        sheets: bound.character.sheets.map((sheet) => ({
          ...sheet, widgets: sheet.widgets.map((entry) => entry.id === widgetId ? updated : entry),
        })),
      }));
      return getActiveCharacter(get())!.sheets.flatMap((sheet) => sheet.widgets).find((entry) => entry.id === widgetId)!.data;
    },

    setWidgetEffectSourceActive: (widgetId, sourceKey, active) => {
      const state = get();
      const current = getActiveCharacter(state);
      const widget = current?.sheets.flatMap((sheet) => sheet.widgets).find((entry) => entry.id === widgetId);
      if (!current || !widget || state.mode === 'print' || state.editingWidgetId) throw new Error('Finish editing the widget before changing activation.');
      const source = getWidgetEffectSources(widget, current.itemEffectValues).find((entry) => entry.key === sourceKey);
      if (!source?.effects.length) throw new Error('This effect source is no longer available.');
      const problems = active ? getItemEffectProblems(current, source) : [];
      if (problems.length) throw new Error(problems.join(' '));
      const updated = setWidgetSourceActive(widget, sourceKey, active);
      if (updated === widget) return;
      const changed = applyCharacterTransform(active ? 'Activate effect source' : 'Deactivate effect source', (character) => ({
        ...character,
        sheets: character.sheets.map((sheet) => ({
          ...sheet, widgets: sheet.widgets.map((entry) => entry.id === widgetId ? updated : entry),
        })),
      }));
      if (changed) useTimelineStore.getState().addEvent(current.id, {
        widgetLabel: widget.data.label || widget.type, widgetType: widget.type,
        description: `${active ? 'Activated' : 'Deactivated'}: ${source.name}`, icon: '✨',
      });
    },

    setInventoryItemActive: (widgetId, itemId, active) => {
      const current = getActiveCharacter(get());
      const widget = current?.sheets.flatMap((sheet) => sheet.widgets).find((entry) => entry.id === widgetId);
      const item = widget?.data.inventoryItems?.find((entry) => entry.id === itemId);
      if (!current || !widget || widget.locked || get().mode === 'print' || !item?.effects?.length || item.active === active) return;
      const problems = active ? getItemEffectProblems(current, item) : [];
      if (problems.length) {
        useTimelineStore.getState().addEvent(current.id, {
          widgetLabel: widget.data.label || 'Inventory', widgetType: widget.type,
          description: `Cannot activate ${item.name}: ${problems.join(' ')}`, icon: '⚠️',
        });
        return;
      }
      applyCharacterTransform(active ? 'Activate item' : 'Deactivate item', (character) => ({
        ...character,
        sheets: character.sheets.map((sheet) => ({
          ...sheet, widgets: sheet.widgets.map((entry) => entry.id === widgetId
            ? { ...entry, data: { ...entry.data, inventoryItems: entry.data.inventoryItems?.map((candidate) => candidate.id === itemId ? { ...candidate, active } : candidate) } } : entry),
        })),
      }));
      useTimelineStore.getState().addEvent(current.id, {
        widgetLabel: widget.data.label || 'Inventory', widgetType: widget.type,
        description: `${active ? 'Activated' : 'Deactivated'}: ${item.name}`, icon: '✨',
        undoId: getCoveringSnapshotId(current.id),
      });
    },

    splitInventoryItem: ({ widgetId, itemId, keptQuantity, splitQuantity }) => {
      const state = get();
      const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
      const activeSheet = character?.sheets.find((sheet) => sheet.id === character.activeSheetId);
      const widget = activeSheet?.widgets.find((entry) => entry.id === widgetId);
      if (!widget || (widget.type !== 'INVENTORY' && widget.type !== 'COMPENDIUM')) return;

      const items = widget.data.inventoryItems || [];
      const itemIndex = items.findIndex((entry) => entry.id === itemId);
      if (itemIndex < 0) return;

      const item = widget.data.inventoryEncumbrance?.enabled
        ? ensureItemWeight(items[itemIndex])
        : items[itemIndex];
      const splitItems = splitInventoryItemData(item, keptQuantity, splitQuantity, getItemEffectBaseValues(character, item));
      if (!splitItems) return;

      const nextItems = [...items];
      nextItems.splice(itemIndex, 1, ...splitItems);
      get()._takeSnapshot('Split inventory stack');
      set((currentState) => {
        recordStoreEvent(currentState, {
          eventName: 'inventory_item_split',
          category: 'widget',
          widgetType: widget.type,
          source: 'inventory_quantity_dialog',
          metadata: { widgetId, itemId, keptQuantity, splitQuantity },
        });

        const updatedCharacters = currentState.characters.map((entry) => {
            if (entry.id !== currentState.activeCharacterId) return entry;
            return updateActiveSheetWidgets(entry, (widgets) => widgets.map((entryWidget) => (
              entryWidget.id === widgetId
                ? { ...entryWidget, data: { ...entryWidget.data, inventoryItems: nextItems } }
                : entryWidget
            )));
          });
        return { characters: resolveActiveCharacterFormulas(currentState, updatedCharacters) };
      });
    },

    removeWidget: (id) => {
      // Take snapshot before deleting widget
      get()._takeSnapshot('Delete widget');
      
      set((state) => ({
        characters: state.characters.map(c => {
          if (c.id === state.activeCharacterId) {
            const widget = getActiveSheetWidgets(c).find(w => w.id === id);
            if (widget) {
              recordStoreEvent(state, {
                eventName: 'widget_deleted',
                category: 'widget',
                widgetType: widget.type,
                source: 'widget_menu',
                metadata: { widgetId: id },
              });
            }
            const widgets = getActiveSheetWidgets(c);
            if (!widget || widget.type !== 'DECK_OF_CARDS') {
              return updateActiveSheetWidgets(c, (activeWidgets) => activeWidgets.filter((candidate) => candidate.id !== id));
            }

            const normalizedLocations = new Map(widgets
              .filter((candidate) => candidate.type === 'DECK_OF_CARDS')
              .map((candidate) => [
                candidate.id,
                {
                  cards: normalizeCardTableOrigins(
                    getCardTableCards(candidate.data),
                    candidate.id,
                    getCardTableBackDesign(candidate.data),
                  ),
                  discardedCards: normalizeCardTableOrigins(
                    getCardTableDiscardedCards(candidate.data),
                    candidate.id,
                    getCardTableBackDesign(candidate.data),
                  ),
                },
              ]));
            const deletedLocation = normalizedLocations.get(id);
            const visitingCards = deletedLocation
              ? [...deletedLocation.cards, ...deletedLocation.discardedCards]
                  .filter((card) => card.originWidgetId !== id)
              : [];

            return {
              ...c,
              sheets: c.sheets.map((sheet) => {
                if (sheet.id !== c.activeSheetId) return sheet;
                return {
                  ...sheet,
                  cardTableUnhostedCards: [
                    ...(sheet.cardTableUnhostedCards ?? []).filter((card) => card.originWidgetId !== id),
                    ...visitingCards,
                  ],
                  widgets: widgets
                    .filter((candidate) => candidate.id !== id)
                    .map((candidate) => {
                      const location = normalizedLocations.get(candidate.id);
                      if (!location) return candidate;
                      return {
                        ...candidate,
                        data: {
                          ...candidate.data,
                          cardTableCards: location.cards.filter((card) => card.originWidgetId !== id),
                          cardTableDiscardedCards: location.discardedCards.filter((card) => card.originWidgetId !== id),
                        },
                      };
                    }),
                };
              }),
            };
          }
          return c;
        })
      }));
    },

    toggleWidgetLock: (id) => {
      set((state) => ({
        characters: state.characters.map(c => {
          if (c.id === state.activeCharacterId) {
            const widget = getActiveSheetWidgets(c).find(w => w.id === id);
            if (widget) {
              recordStoreEvent(state, {
                eventName: widget.locked ? 'widget_unlocked' : 'widget_locked',
                category: 'widget',
                widgetType: widget.type,
                source: 'widget_menu',
                metadata: { widgetId: id },
              });
            }
            return updateActiveSheetWidgets(c, widgets =>
              widgets.map(w => w.id === id ? { ...w, locked: !w.locked } : w)
            );
          }
          return c;
        })
      }));
    },

    moveWidgetToSheet: (widgetId, targetSheetId) => {
      // Take snapshot before moving widget
      get()._takeSnapshot('Move widget to sheet');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        
        const character = state.characters.find(c => c.id === state.activeCharacterId);
        if (!character) return state;
        
        // Find the widget in the active sheet
        const activeSheet = character.sheets.find(s => s.id === character.activeSheetId);
        if (!activeSheet) return state;
        
        const widget = activeSheet.widgets.find(w => w.id === widgetId);
        if (!widget) return state;
        
        // Can't move to the same sheet
        if (targetSheetId === character.activeSheetId) return state;
        
        // Check target sheet exists
        const targetSheet = character.sheets.find(s => s.id === targetSheetId);
        if (!targetSheet) return state;

        recordStoreEvent(state, {
          eventName: 'widget_moved_to_sheet',
          category: 'widget',
          widgetType: widget.type,
          sheetId: character.activeSheetId,
          source: 'widget_menu',
          metadata: {
            widgetId,
            targetSheetId,
          },
        });
        
        // Remove widget from attachments and groups when moving
        const widgetToMove = {
          ...normalizeWidgetGeometry(widget),
          groupId: undefined,
          attachedTo: undefined,
        };
        
        return {
          characters: state.characters.map(c => {
            if (c.id !== state.activeCharacterId) return c;
            
            return {
              ...c,
              sheets: c.sheets.map(s => {
                if (s.id === character.activeSheetId) {
                  // Remove from source sheet, also clean up references from other widgets
                  return {
                    ...s,
                    widgets: s.widgets
                      .filter(w => w.id !== widgetId)
                      .map(w => ({
                        ...w,
                        attachedTo: w.attachedTo?.filter(id => id !== widgetId),
                      })),
                  };
                }
                if (s.id === targetSheetId) {
                  // Add to target sheet
                  return {
                    ...s,
                    widgets: [...s.widgets, widgetToMove],
                  };
                }
                return s;
              }),
            };
          }),
        };
      });
    },

    reorderWidget: (widgetId, newIndex, listColumns) => {
      // Take snapshot before reordering (vertical view)
      get()._takeSnapshot('Reorder widget');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        
        return {
          characters: state.characters.map(c => {
            if (c.id !== state.activeCharacterId) return c;
            
            return updateActiveSheetWidgets(c, widgets => {
              const widgetIndex = widgets.findIndex(w => w.id === widgetId);
              if (widgetIndex === -1) return widgets;
              
              const newWidgets = [...widgets];
              const [removed] = newWidgets.splice(widgetIndex, 1);
              newWidgets.splice(newIndex, 0, removed);
              if (!listColumns) return newWidgets;
              return newWidgets.map((widget) => ({
                ...widget,
                listColumn: listColumns[widget.id] ?? widget.listColumn,
              }));
            });
          })
        };
      });
    },

    // Attach two widgets together (create or merge groups)
    attachWidgets: (widgetId1, widgetId2, targetDelta = { x: 0, y: 0 }) => {
      // Take snapshot before attaching
      get()._takeSnapshot('Attach widgets');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        
        return {
          characters: state.characters.map(c => {
            if (c.id !== state.activeCharacterId) return c;
            
            const widgets = getActiveSheetWidgets(c);
            const widget1 = widgets.find(w => w.id === widgetId1);
            const widget2 = widgets.find(w => w.id === widgetId2);
            
            if (!widget1 || !widget2) return c;
            
            // Check if already attached in both directions
            if (widget1.attachedTo?.includes(widgetId2) && widget2.attachedTo?.includes(widgetId1)) return c;

            recordStoreEvent(state, {
              eventName: 'widgets_attached',
              category: 'widget',
              widgetType: widget1.type,
              source: 'attachment_button',
              metadata: {
                widgetId1,
                widgetId2,
                widgetType2: widget2.type,
              },
            });
            
            // Determine the group ID to use
            let newGroupId: string;
            let oldGroupId: string | undefined;
            if (widget1.groupId && widget2.groupId && widget1.groupId !== widget2.groupId) {
              // Both have different groups - merge widget2's group into widget1's
              newGroupId = widget1.groupId;
              oldGroupId = widget2.groupId;
            } else if (widget1.groupId) {
              newGroupId = widget1.groupId;
            } else if (widget2.groupId) {
              newGroupId = widget2.groupId;
            } else {
              newGroupId = uuidv4();
            }
            
            const targetGroupId = widget2.groupId;
            const alreadyShareGroup = !!widget1.groupId && widget1.groupId === targetGroupId;
            const shouldAlignTarget = !alreadyShareGroup && (targetDelta.x !== 0 || targetDelta.y !== 0);
            const groupZIndex = getNextWidgetZIndex(widgets);

            return updateActiveSheetWidgets(c, widgets =>
              widgets.map(w => {
                const isTargetWidget = targetGroupId ? w.groupId === targetGroupId : w.id === widgetId2;
                let updatedWidget = shouldAlignTarget && isTargetWidget
                  ? {
                      ...w,
                      x: snapWidgetCoordinate(w.x + targetDelta.x),
                      y: snapWidgetCoordinate(w.y + targetDelta.y),
                    }
                  : w;

                if (oldGroupId && updatedWidget.groupId === oldGroupId) {
                  updatedWidget = { ...updatedWidget, groupId: newGroupId };
                } else if (updatedWidget.id === widgetId1 || updatedWidget.id === widgetId2) {
                  updatedWidget = { ...updatedWidget, groupId: newGroupId };
                }

                if (updatedWidget.groupId === newGroupId) {
                  updatedWidget = { ...updatedWidget, zIndex: groupZIndex };
                }

                if (updatedWidget.id === widgetId1) {
                  return {
                    ...updatedWidget,
                    attachedTo: Array.from(new Set([...(updatedWidget.attachedTo || []), widgetId2])),
                  };
                }
                if (updatedWidget.id === widgetId2) {
                  return {
                    ...updatedWidget,
                    attachedTo: Array.from(new Set([...(updatedWidget.attachedTo || []), widgetId1])),
                  };
                }
                return updatedWidget;
              })
            );
          })
        };
      });
    },

    // Detach a widget completely from its group
    detachWidgets: (widgetId1, _widgetId2) => {
      // Take snapshot before detaching
      get()._takeSnapshot('Detach widget');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        
        return {
          characters: state.characters.map(c => {
            if (c.id !== state.activeCharacterId) return c;
            
            const widgets = getActiveSheetWidgets(c);
            const widget1 = widgets.find(w => w.id === widgetId1);
            
            if (!widget1) return c;
            if (!widget1.groupId) return c;
            
            const groupId = widget1.groupId;
            const widget1Neighbors = widget1.attachedTo || [];

            recordStoreEvent(state, {
              eventName: 'widget_detached_from_group',
              category: 'widget',
              widgetType: widget1.type,
              source: 'widget_menu',
              metadata: {
                widgetId: widgetId1,
                groupId,
                neighborCount: widget1Neighbors.length,
              },
            });
            
            // Remove widget1 from the group entirely
            const updatedWidgets = widgets.map(w => {
              if (w.id === widgetId1) {
                return { 
                  ...w, 
                  groupId: undefined,
                  attachedTo: undefined
                };
              }
              if (widget1Neighbors.includes(w.id)) {
                return { 
                  ...w, 
                  attachedTo: (w.attachedTo || []).filter(id => id !== widgetId1)
                };
              }
              return w;
            });
            
            return updateActiveSheetWidgets(c, () => splitGroupComponents(updatedWidgets, groupId));
          })
        };
      });
    },

    // Break only the attachments between a widget and the given neighbours
    detachWidgetFrom: (widgetId, neighborIds) => {
      if (neighborIds.length === 0) return;
      get()._takeSnapshot('Detach widget');

      set((state) => {
        if (!state.activeCharacterId) return state;

        return {
          characters: state.characters.map(c => {
            if (c.id !== state.activeCharacterId) return c;

            const widgets = getActiveSheetWidgets(c);
            const widget = widgets.find(w => w.id === widgetId);
            if (!widget?.groupId) return c;

            const removed = new Set(neighborIds.filter(id => widget.attachedTo?.includes(id)));
            if (removed.size === 0) return c;

            const groupId = widget.groupId;
            const updatedWidgets = widgets.map(w => {
              if (w.id === widgetId) {
                return { ...w, attachedTo: (w.attachedTo || []).filter(id => !removed.has(id)) };
              }
              if (removed.has(w.id)) {
                return { ...w, attachedTo: (w.attachedTo || []).filter(id => id !== widgetId) };
              }
              return w;
            });

            return updateActiveSheetWidgets(c, () => splitGroupComponents(updatedWidgets, groupId));
          })
        };
      });
    },

    // Get all widgets in a group (from active sheet)
    getWidgetsInGroup: (groupId) => {
      const state = useStore.getState();
      const character = state.characters.find(c => c.id === state.activeCharacterId);
      if (!character) return [];
      const widgets = getActiveSheetWidgets(character);
      return widgets.filter(w => w.groupId === groupId);
    },

    // Move all widgets in the same group
    moveWidgetGroup: (widgetId, deltaX, deltaY) => {
      // Take snapshot before moving widget group
      get()._takeSnapshot('Move widget');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        
        const character = state.characters.find(c => c.id === state.activeCharacterId);
        if (!character) return state;
        
        const widgets = getActiveSheetWidgets(character);
        const widget = widgets.find(w => w.id === widgetId);
        
        if (!widget || !widget.groupId) {
          return {
            characters: state.characters.map(c => {
              if (c.id === state.activeCharacterId) {
                return updateActiveSheetWidgets(c, widgets => 
                  widgets.map(w => 
                    w.id === widgetId
                      ? {
                          ...w,
                          x: snapWidgetCoordinate(w.x + deltaX),
                          y: snapWidgetCoordinate(w.y + deltaY),
                        }
                      : w
                  )
                );
              }
              return c;
            })
          };
        }
        
        const groupId = widget.groupId;
        return {
          characters: state.characters.map(c => {
            if (c.id === state.activeCharacterId) {
              return updateActiveSheetWidgets(c, widgets => 
                widgets.map(w => 
                  w.groupId === groupId
                    ? {
                        ...w,
                        x: snapWidgetCoordinate(w.x + deltaX),
                        y: snapWidgetCoordinate(w.y + deltaY),
                      }
                    : w
                )
              );
            }
            return c;
          })
        };
      });
    },

    // Clone all widgets in a group
    cloneGroup: (groupId) => {
      get()._takeSnapshot('Clone group');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        
        const character = state.characters.find(c => c.id === state.activeCharacterId);
        if (!character) return state;
        
        const widgets = getActiveSheetWidgets(character);
        const groupWidgets = getActiveSheetWidgets(stripItemEffectContributions(character)).filter(w => w.groupId === groupId);
        
        if (groupWidgets.length === 0) return state;
        
        const OFFSET = 30;
        const newGroupId = uuidv4();
        const groupZIndex = getNextWidgetZIndex(widgets);
        
        // Create a mapping from old IDs to new IDs
        const idMapping = new Map<string, string>();
        const entryIds = new Map<string, string>();
        groupWidgets.forEach(w => {
          idMapping.set(w.id, uuidv4());
          collectWidgetDataIds(w.data, entryIds);
        });
        
        // Clone all widgets with new IDs and updated attachedTo references
        const clonedWidgets: Widget[] = groupWidgets.map(w => ({
          ...normalizeWidgetGeometry(w),
          id: idMapping.get(w.id)!,
          x: snapWidgetCoordinate(w.x + OFFSET),
          y: snapWidgetCoordinate(w.y + OFFSET),
          zIndex: groupZIndex,
          groupId: newGroupId,
          attachedTo: w.attachedTo?.map(id => idMapping.get(id)).filter((id): id is string => id !== undefined),
          locked: w.locked,
          data: cloneWidgetData(w.type, w.data, idMapping.get(w.id)!, w.id, entryIds, idMapping),
        }));

        recordStoreEvent(state, {
          eventName: 'widget_group_cloned',
          category: 'widget',
          source: 'group_menu',
          metadata: {
            groupId,
            widgetCount: groupWidgets.length,
          },
        });
        
        return {
          characters: state.characters.map(c => {
            if (c.id === state.activeCharacterId) {
              return updateActiveSheetWidgets(c, widgets => [...widgets, ...clonedWidgets]);
            }
            return c;
          })
        };
      });
    },

    // Remove all widgets in a group
    removeGroup: (groupId) => {
      get()._takeSnapshot('Delete group');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        const character = state.characters.find(c => c.id === state.activeCharacterId);
        const groupWidgets = character ? getActiveSheetWidgets(character).filter(w => w.groupId === groupId) : [];
        if (groupWidgets.length > 0) {
          recordStoreEvent(state, {
            eventName: 'widget_group_deleted',
            category: 'widget',
            source: 'group_menu',
            metadata: {
              groupId,
              widgetCount: groupWidgets.length,
            },
          });
        }
        
        return {
          characters: state.characters.map(c => {
            if (c.id === state.activeCharacterId) {
              return updateActiveSheetWidgets(c, widgets => 
                widgets.filter(w => w.groupId !== groupId)
              );
            }
            return c;
          })
        };
      });
    },

    // Toggle lock for all widgets in a group
    toggleGroupLock: (groupId) => {
      set((state) => {
        if (!state.activeCharacterId) return state;
        
        const character = state.characters.find(c => c.id === state.activeCharacterId);
        if (!character) return state;
        
        const widgets = getActiveSheetWidgets(character);
        const groupWidgets = widgets.filter(w => w.groupId === groupId);
        
        // Check if any widget in the group is unlocked - if so, lock all; otherwise unlock all
        const anyUnlocked = groupWidgets.some(w => !w.locked);
        const newLockState = anyUnlocked;

        if (groupWidgets.length > 0) {
          recordStoreEvent(state, {
            eventName: newLockState ? 'widget_group_locked' : 'widget_group_unlocked',
            category: 'widget',
            source: 'group_menu',
            metadata: {
              groupId,
              widgetCount: groupWidgets.length,
            },
          });
        }
        
        return {
          characters: state.characters.map(c => {
            if (c.id === state.activeCharacterId) {
              return updateActiveSheetWidgets(c, widgets =>
                widgets.map(w => w.groupId === groupId ? { ...w, locked: newLockState } : w)
              );
            }
            return c;
          })
        };
      });
    },

    // Move all widgets in a group to another sheet
    moveGroupToSheet: (groupId, targetSheetId) => {
      get()._takeSnapshot('Move group to sheet');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        
        const character = state.characters.find(c => c.id === state.activeCharacterId);
        if (!character) return state;
        
        const activeSheet = character.sheets.find(s => s.id === character.activeSheetId);
        if (!activeSheet) return state;
        
        // Can't move to the same sheet
        if (targetSheetId === character.activeSheetId) return state;
        
        // Check target sheet exists
        const targetSheet = character.sheets.find(s => s.id === targetSheetId);
        if (!targetSheet) return state;
        
        // Get all widgets in the group
        const widgetsToMove = activeSheet.widgets.filter(w => w.groupId === groupId);
        if (widgetsToMove.length === 0) return state;

        recordStoreEvent(state, {
          eventName: 'widget_group_moved_to_sheet',
          category: 'widget',
          sheetId: character.activeSheetId,
          source: 'group_menu',
          metadata: {
            groupId,
            targetSheetId,
            widgetCount: widgetsToMove.length,
          },
        });
        
        const widgetIdsToMove = new Set(widgetsToMove.map(w => w.id));
        
        return {
          characters: state.characters.map(c => {
            if (c.id !== state.activeCharacterId) return c;
            
            return {
              ...c,
              sheets: c.sheets.map(s => {
                if (s.id === character.activeSheetId) {
                  // Remove from source sheet, also clean up references from other widgets
                  return {
                    ...s,
                    widgets: s.widgets
                      .filter(w => !widgetIdsToMove.has(w.id))
                      .map(w => ({
                        ...w,
                        attachedTo: w.attachedTo?.filter(id => !widgetIdsToMove.has(id)),
                      })),
                  };
                }
                if (s.id === targetSheetId) {
                  // Add to target sheet (keeping group structure intact)
                  return {
                    ...s,
                    widgets: [...s.widgets, ...widgetsToMove],
                  };
                }
                return s;
              }),
            };
          }),
        };
      });
    },

    // Detach all widgets in a group (dissolve the group)
    detachAllInGroup: (groupId) => {
      get()._takeSnapshot('Detach all in group');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        const character = state.characters.find(c => c.id === state.activeCharacterId);
        const groupWidgets = character ? getActiveSheetWidgets(character).filter(w => w.groupId === groupId) : [];
        if (groupWidgets.length > 0) {
          recordStoreEvent(state, {
            eventName: 'widget_group_detached_all',
            category: 'widget',
            source: 'group_menu',
            metadata: {
              groupId,
              widgetCount: groupWidgets.length,
            },
          });
        }
        
        return {
          characters: state.characters.map(c => {
            if (c.id === state.activeCharacterId) {
              return updateActiveSheetWidgets(c, widgets =>
                widgets.map(w => {
                  if (w.groupId === groupId) {
                    return { ...w, groupId: undefined, attachedTo: undefined };
                  }
                  return w;
                })
              );
            }
            return c;
          })
        };
      });
    },
    
    // Perform rest action on all relevant widgets
    performRest: (options) => {
      // Take snapshot before performing rest (affects multiple widgets)
      get()._takeSnapshot('Rest');
      
      set((state) => {
        if (!state.activeCharacterId) return state;
        return {
          characters: state.characters.map((c) => (c.id === state.activeCharacterId ? applyRest(c, options) : c)),
        };
      });
    },
    
    addVariable: (variable) => {
      const state = get();
      if (!state.activeCharacterId || !variable.label) return null;
      const id = uuidv4();
      applyCharacterTransform(`Add label @${variable.label}`, (character) => ({
        ...character,
        variables: [...(character.variables ?? []), { ...variable, id }],
      }));
      return id;
    },

    saveCharacterFormula: (source, formula) => {
      if (!getActiveCharacter(get()) || get().mode === 'print') throw new Error('This formula is no longer editable.');
      applyCharacterTransform('Edit formula', (character) => updateCharacterFormula(character, source, formula));
    },

    updateVariable: (id, patch, options) => {
      applyCharacterTransform('Update label', (character) => {
        const existing = character.variables?.find((variable) => variable.id === id);
        if (!existing) return character;
        const { label, ...rest } = patch;
        let next = label && label !== existing.label
          ? renameLabelInCharacter(character, existing.label, label, options?.updateReferences ?? true)
          : character;
        if (Object.keys(rest).length === 0) return next;
        next = {
          ...next,
          variables: (next.variables ?? []).map((variable) => {
            if (variable.id !== id) return variable;
            const updated = { ...variable, ...rest };
            if (!updated.formula) delete updated.formula;
            return updated;
          }),
        };
        const after = next.variables?.find((variable) => variable.id === id);
        return after && after.value === existing.value && after.formula === existing.formula && after.label === existing.label
          ? character
          : next;
      });
    },

    renameLabel: (from, to, updateReferences) => {
      applyCharacterTransform(`Rename @${from} to @${to}`, (character) => renameLabelInCharacter(character, from, to, updateReferences));
    },

    removeLabel: (label) => {
      applyCharacterTransform(`Delete @${label}`, (character) => removeLabelFromCharacter(character, label));
    },

    addVariableGroup: (name) => {
      if (!get().activeCharacterId) return null;
      const id = uuidv4();
      applyCharacterTransform(`Add section ${name}`, (character) => addVariableGroup(character, { id, name }));
      return id;
    },

    renameVariableGroup: (id, name) => {
      applyCharacterTransform(`Rename section to ${name}`, (character) => renameVariableGroup(character, id, name));
    },

    deleteVariableGroup: (id) => {
      applyCharacterTransform('Delete section', (character) => deleteVariableGroup(character, id));
    },

    moveVariable: (id, groupId, beforeVariableId) => {
      applyCharacterTransform('Move label', (character) => moveVariableToGroup(character, id, groupId, beforeVariableId));
    },

    addCompendiumSection: (name) => {
      const trimmed = name.trim();
      if (!trimmed || !get().activeCharacterId) return null;
      const id = uuidv4();
      applyCharacterTransform(`Add compendium section ${trimmed}`, (character) => addCompendiumSection(character, { id, name: trimmed }));
      return id;
    },

    renameCompendiumSection: (id, name) => {
      applyCharacterTransform('Rename compendium section', (character) => renameCompendiumSection(character, id, name));
    },

    deleteCompendiumSection: (id) => {
      applyCharacterTransform('Delete compendium section', (character) => deleteCompendiumSection(character, id));
    },

    updateCompendiumSectionTemplate: (id, template) => {
      applyCharacterTransform('Update compendium section template', (character) => updateCompendiumSectionTemplate(character, id, template));
    },

    saveCompendiumItem: (sectionId, item, beforeItemId) => {
      let saved: InventoryItem | null = null;
      const changed = applyCharacterTransform('Save compendium entry', (character) => {
        if (!getCompendiumSections(character).some((section) => section.id === sectionId)) return character;
        const bound = bindItemEffectTargets(character, item);
        saved = { ...bound.item, active: undefined };
        return saveCompendiumItem(bound.character, sectionId, saved, beforeItemId);
      });
      return changed ? saved : null;
    },

    addItemToCompendium: ({ sectionId, item, beforeItemId }) => {
      const current = getActiveCharacter(get());
      if (!current) return null;
      const section = getCompendiumSections(current).find((candidate) => candidate.id === sectionId);
      if (!section) return null;
      const entry = createCompendiumEntryFromItem(getItemEffectBaseValues(current, item));
      if (!entry) return null;
      const saved = applyCharacterTransform('Save compendium entry', (character) =>
        saveCompendiumItem(character, sectionId, entry, beforeItemId),
      );
      return saved ? { entry, sectionName: section.name } : null;
    },

    deleteCompendiumItem: (sectionId, itemId) => {
      applyCharacterTransform('Delete compendium entry', (character) => deleteCompendiumItem(character, sectionId, itemId));
    },

    moveCompendiumItem: ({ sourceSectionId, targetSectionId, itemId, beforeItemId }) => {
      const actionLabel = sourceSectionId === targetSectionId ? 'Reorder compendium entry' : 'Move compendium entry';
      return applyCharacterTransform(actionLabel, (character) =>
        moveCompendiumItem(character, { sourceSectionId, targetSectionId, itemId, beforeItemId }),
      );
    },

    copyCompendiumItemToWidget: ({ item, targetWidgetId, targetIndex, targetSlotId, targetCell }) => {
      const state = get();
      if (state.mode === 'print') return null;
      const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
      const activeSheet = character?.sheets.find((sheet) => sheet.id === character.activeSheetId);
      const targetWidget = activeSheet?.widgets.find((widget) => widget.id === targetWidgetId);
      if (!targetWidget || targetWidget.locked || !isInventoryWidgetType(targetWidget.type)) return null;

      const result = copyCompendiumItemToWidgetData(item, targetWidget, { targetIndex, targetSlotId, targetCell });
      if (!result) return null;

      get()._takeSnapshot('Add inventory item');
      set((currentState) => {
        recordStoreEvent(currentState, {
          eventName: 'inventory_item_added',
          category: 'widget',
          widgetType: targetWidget.type,
          source: 'compendium_drag',
          metadata: { targetWidgetId },
        });

        const updatedCharacters = currentState.characters.map((entry) => {
          if (entry.id !== currentState.activeCharacterId) return entry;
          return updateActiveSheetWidgets(entry, (widgets) => widgets.map((widget) => (
            widget.id === targetWidgetId
              ? { ...widget, data: { ...widget.data, inventoryItems: result.items } }
              : widget
          )));
        });
        return { characters: resolveActiveCharacterFormulas(currentState, updatedCharacters) };
      });

      return result.createdItem;
    },

    importCompendiumSections: (sections, mode = 'add') => {
      const current = getActiveCharacter(get());
      if (!current) return null;
      const result = mode === 'replace'
        ? replaceCompendiumSections(sections)
        : mergeCompendiumSections(getCompendiumSections(current), sections);
      if (result.addedItems === 0 && result.addedSections === 0) return result;
      applyCharacterTransform(mode === 'replace' ? 'Replace compendium' : 'Import compendium', (character) => ({ ...character, compendium: result.sections }));
      return result;
    },

    addCharacterEvent: (event, telemetrySource = 'events_panel') => {
      if (!get().activeCharacterId) return null;
      const id = uuidv4();
      const added = applyCharacterTransform('Add event', (character) => ({
        ...character,
        events: [...(character.events ?? []), withEffectIds({ ...event, id })],
      }));
      if (added) recordCharacterEvent('event_created', event, telemetrySource);
      return id;
    },

    updateCharacterEvent: (id, event, telemetrySource = 'events_panel') => {
      const updated = applyCharacterTransform('Edit event', (character) => {
        if (!character.events?.some((existing) => existing.id === id)) return character;
        return {
          ...character,
          events: character.events.map((existing) => (existing.id === id ? withEffectIds({ ...event, id }) : existing)),
        };
      });
      if (updated) recordCharacterEvent('event_edited', event, telemetrySource);
    },

    removeCharacterEvent: (id, telemetrySource = 'events_panel') => {
      const removed = getActiveCharacter(get())?.events?.find((event) => event.id === id);
      const applied = applyCharacterTransform('Delete event', (character) => {
        if (!character.events?.some((event) => event.id === id)) return character;
        return { ...character, events: character.events.filter((event) => event.id !== id) };
      });
      if (applied && removed) recordCharacterEvent('event_deleted', removed, telemetrySource);
    },

    duplicateCharacterEvent: (id) => {
      const source = getActiveCharacter(get())?.events?.find((event) => event.id === id);
      if (!source) return null;
      const copyId = uuidv4();
      const duplicated = applyCharacterTransform('Duplicate event', (character) => {
        const events = [...(character.events ?? [])];
        const index = events.findIndex((event) => event.id === id);
        if (index < 0) return character;
        const copy: CharacterEvent = JSON.parse(JSON.stringify(normalizeEvent(events[index])));
        copy.id = copyId;
        copy.steps = copyStepsWithFreshIds(copy.steps);
        if (copy.name) copy.name = `${copy.name} (copy)`;
        events.splice(index + 1, 0, copy);
        return { ...character, events };
      });
      if (duplicated) recordCharacterEvent('event_duplicated', source, 'events_panel');
      return copyId;
    },

    importCharacterEvents: (events) => {
      if (events.length === 0 || !get().activeCharacterId) return false;
      const imported = applyCharacterTransform('Import events', (character) => ({
        ...character,
        events: [...(character.events ?? []), ...events.map(withEffectIds)],
      }));
      if (imported) events.forEach((event) => recordCharacterEvent('event_imported', event, 'events_panel'));
      return imported;
    },

    moveCharacterEvent: (id, newIndex) => {
      applyCharacterTransform('Reorder events', (character) => {
        const events = [...(character.events ?? [])];
        const index = events.findIndex((event) => event.id === id);
        const target = Math.max(0, Math.min(newIndex, events.length - 1));
        if (index < 0 || index === target) return character;
        const [moved] = events.splice(index, 1);
        events.splice(target, 0, moved);
        return { ...character, events };
      });
    },

    setCharacterEventEnabled: (id, enabled, telemetrySource = 'events_panel') => {
      const current = getActiveCharacter(get())?.events?.find((event) => event.id === id);
      const toggled = applyCharacterTransform(enabled ? 'Turn on event' : 'Turn off event', (character) => {
        const existing = character.events?.find((event) => event.id === id);
        if (!existing || existing.enabled === enabled) return character;
        return {
          ...character,
          events: character.events!.map((event) => (event.id === id ? { ...event, enabled } : event)),
        };
      });
      if (toggled && current) recordCharacterEvent('event_toggled', { ...current, enabled }, telemetrySource);
    },

    deleteAllAutomations: (tab, editableFormulasOnly = false) => {
      if (!getActiveCharacter(get()) || get().mode === 'print') throw new Error('Automations are no longer editable.');
      return applyCharacterTransform(`Delete all ${tab}`, (character) => {
        switch (tab) {
          case 'labels': return removeAllLabelsFromCharacter(character);
          case 'formulas': return removeAllCharacterFormulas(character, editableFormulasOnly);
          case 'events': return character.events?.length ? { ...character, events: [] } : character;
          case 'effects': {
            let changed = false;
            const sheets = character.sheets.map((sheet) => {
              const widgets = sheet.widgets.map((widget) => mapWidgetEffects(widget, (source) => source.effects.length ? [] : source.effects));
              if (widgets.every((widget, index) => widget === sheet.widgets[index])) return sheet;
              changed = true;
              return { ...sheet, widgets };
            });
            return changed ? { ...character, sheets } : character;
          }
        }
      }, true);
    },

    // Undo/Redo implementations
    _takeSnapshot: (actionDescription, isolated) => {
      const state = get();
      if (!state.activeCharacterId) return;
      
      const character = state.characters.find(c => c.id === state.activeCharacterId);
      if (!character) return;
      
      useUndoStore.getState().takeSnapshot(state.activeCharacterId, character, actionDescription, isolated);
    },
    
    _replaceCharacter: (characterId, character) => set((state) => ({
      characters: state.characters.map(c => c.id === characterId ? migrateCharacter(character) : c)
    })),

    _openSharedCharacter: (character, existingId, options) => {
      const state = get();
      const reuse = existingId && state.transientCharacterIds.includes(existingId) ? existingId : null;
      const id = reuse ?? uuidv4();
      const activate = options?.activate !== false;
      const shared = migrateCharacter({ ...character, id });
      withEventsSuppressed(() => {
        if (reuse) {
          useUndoStore.getState().clearHistory(id);
          rawSet((latest) => ({
            characters: latest.characters.map((entry) => entry.id === id ? { ...shared, activeSheetId: shared.sheets.some((sheet) => sheet.id === entry.activeSheetId) ? entry.activeSheetId : shared.activeSheetId } : entry),
            ...(activate && latest.activeCharacterId !== id ? { activeCharacterId: id, editingWidgetId: null, selectedWidgetId: null, selectedWidgetSource: null } : {}),
          }));
          return;
        }
        // Several shared characters can be open at once; otherwise a new one replaces the previous copy.
        const dropped = options?.keepOthers ? new Set<string>() : new Set(state.transientCharacterIds);
        dropped.forEach((transientId) => useTimelineStore.getState().clearEvents(transientId));
        rawSet((latest) => ({
          characters: [...latest.characters.filter((entry) => !dropped.has(entry.id)), shared],
          transientCharacterIds: [...latest.transientCharacterIds.filter((transientId) => !dropped.has(transientId)), id],
          ...(activate
            ? {
              activeCharacterId: id,
              mode: latest.mode === 'vertical' ? 'vertical' as const : 'play' as const,
              editingWidgetId: null,
              selectedWidgetId: null,
              selectedWidgetSource: null,
            }
            : {}),
        }));
      });
      return id;
    },

    // The sender already resolved formulas and item effects, so this skips the local derivations, automations and undo history.
    _applyRemoteCharacter: (characterId, character) => {
      useUndoStore.getState().clearHistory(characterId);
      withEventsSuppressed(() => rawSet((state) => {
        const widgetIds = new Set(character.sheets.flatMap((sheet) => sheet.widgets.map((widget) => widget.id)));
        const isActive = state.activeCharacterId === characterId;
        const editingGone = isActive && state.editingWidgetId !== null && !widgetIds.has(state.editingWidgetId);
        const selectedGone = isActive && state.selectedWidgetId !== null && !widgetIds.has(state.selectedWidgetId);
        return {
          characters: state.characters.map((entry) => entry.id === characterId ? character : entry),
          ...(editingGone ? { editingWidgetId: null } : {}),
          ...(selectedGone ? { selectedWidgetId: null, selectedWidgetSource: null } : {}),
        };
      }));
    },
    
    undo: () => {
      const state = get();
      if (!state.activeCharacterId) return;
      
      const currentCharacter = state.characters.find(c => c.id === state.activeCharacterId);
      if (!currentCharacter) return;
      
      const undoStore = useUndoStore.getState();
      undoStore.setIsUndoRedoing(true);
      
      const characterId = state.activeCharacterId;
      const restoredCharacter = undoStore.undo(
        characterId,
        currentCharacter,
        (snapshotId) => useTimelineStore.getState().removeEventsByUndoId(characterId, snapshotId),
      );
      if (restoredCharacter) {
        get()._replaceCharacter(state.activeCharacterId, restoredCharacter);
      }
      
      undoStore.setIsUndoRedoing(false);
    },
    
    redo: () => {
      const state = get();
      if (!state.activeCharacterId) return;
      
      const currentCharacter = state.characters.find(c => c.id === state.activeCharacterId);
      if (!currentCharacter) return;
      
      const undoStore = useUndoStore.getState();
      undoStore.setIsUndoRedoing(true);
      
      const characterId = state.activeCharacterId;
      const restoredCharacter = undoStore.redo(
        characterId,
        currentCharacter,
        (events, snapshotId) => useTimelineStore.getState().restoreEvents(
          characterId,
          events.map((event) => ({ ...event, undoId: snapshotId })),
        ),
      );
      if (restoredCharacter) {
        get()._replaceCharacter(state.activeCharacterId, restoredCharacter);
      }
      
      undoStore.setIsUndoRedoing(false);
    },
    
    canUndo: () => {
      const state = get();
      if (!state.activeCharacterId) return false;
      return useUndoStore.getState().canUndo(state.activeCharacterId);
    },
    
    canRedo: () => {
      const state = get();
      if (!state.activeCharacterId) return false;
      return useUndoStore.getState().canRedo(state.activeCharacterId);
    },

    _replaceWorkspaceState: (workspaceState) => withEventsSuppressed(() => set({
      characters: workspaceState.characters.map(migrateCharacter),
      transientCharacterIds: [],
      activeCharacterId: workspaceState.activeCharacterId,
      mode: workspaceState.mode,
      editingWidgetId: null,
      selectedWidgetId: null,
      selectedWidgetSource: null,
      characterCreatorRequest: null,
    })),
  };

  return api;
});
