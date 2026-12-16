import { useState, useRef, useEffect, useCallback, useLayoutEffect, useMemo, useSyncExternalStore, type CSSProperties } from 'react';
import { useStore } from '../store/useStore';
import { useUndoStore } from '../store/useUndoStore';
import { TEMPLATE_TUTORIAL_START_ID, THEME_TUTORIAL_START_ID, useTutorialStore, TUTORIAL_STEPS, getTutorialStepIndex } from '../store/useTutorialStore';
import { applyCanvasInk, applyTheme, applyCustomTheme, THEMES } from '../store/useThemeStore';
import { getCustomTheme } from '../store/useCustomThemeStore';
import { usePrintStore, getEffectiveAspectRatio } from '../store/usePrintStore';
import type { PaperFormat } from '../store/usePrintStore';
import { TUTORIAL_PRESET } from '../presets';
import { usePanZoom, useTouchCamera, useAutoStack, useFitWidgets, useWorkspaceNavigation, usePointerReorder } from '../hooks';
import { getCameraTransform } from '../hooks/usePanZoom';
import { useLiveCursors } from '../hooks/useLiveCursors';
import LiveCursors from './LiveCursors';
import { getCachedGalleryTheme } from '../hooks/useGallery';

const DARK_MODE_STORAGE_KEY = 'ucs:darkMode';
import Sidebar from './Sidebar';
import CanvasContextMenu from './CanvasContextMenu';
import ThemeSidebar from './ThemeSidebar';
import DraggableWidget from './DraggableWidget';
import VerticalWidget from './VerticalWidget';
import AttachmentButtons from './AttachmentButtons';
import AutoStackDialog from './AutoStackDialog';
import CardDeckLayer from './card-table/CardDeckLayer';
import WidgetShadows from './WidgetShadows';
import GroupChrome from './GroupChrome';
import PrintAreaOverlay from './PrintAreaOverlay';
import TutorialBubble, { useTutorialForPage } from './TutorialBubble';
import TimelineSidebar from './TimelineSidebar';
import AutomationsPanel from './AutomationsPanel';
import CompendiumPanel from './CompendiumPanel';
import { EventEditorHost } from './events/EventEditorDialog';
import { subscribeEventFirings } from '../events/runtime';
import { getTriggerDef } from '../events/registry';
import { BUTTON_PRESSED_KIND } from '../events/defs/button';
import { TEXT_BUTTON_KIND } from '../events/defs/textButton';
import TimelineToasts from './TimelineToasts';
import ShareExportMenu from './ShareExportMenu';
import SheetSearch from './SheetSearch';
import WorkspaceToggleGroup from './WorkspaceToggleGroup';
import SheetToolbar from './SheetToolbar';
import PrintToolbar from './PrintToolbar';
import { Tooltip } from './Tooltip';
import { Eye, EyeOff, Pencil, PencilOff } from 'lucide-react';
import { useSheetSettingsStore } from '../store/useSheetSettingsStore';
import { MenuIcon, ChevronDownIcon, ChevronUpIcon, PencilIcon, TrashIcon, CheckIcon, MinusIcon, PlusIcon, ArrowUpDownIcon, GripVerticalIcon } from './icons';
const MIN_CANVAS_SCALE = 0.1;
const MAX_CANVAS_SCALE = 5;
import { useTimelineStore } from '../store/useTimelineStore';
import { useAutomationsPanelStore } from '../store/useAutomationsPanelStore';
import { useEventsPanelStore } from '../store/useEventsPanelStore';
import { useCompendiumPanelStore } from '../store/useCompendiumPanelStore';
import { WidgetType, Widget } from '../types';
import { useTelemetryStore } from '../store/useTelemetryStore';
import { buildSheetSearchIndex, searchSheetIndex, type SheetSearchResult } from '../utils/sheetSearch';
import { snapWidgetCoordinate } from '../utils/widgetGeometry';
import { WIDGET_CONTROLS_DISMISS_EVENT } from './widgetDragRegistry';

// Helper to get active sheet widgets
function getActiveSheetWidgets(character: { sheets: { id: string; widgets: Widget[] }[]; activeSheetId: string }): Widget[] {
  const sheet = character.sheets.find(s => s.id === character.activeSheetId);
  return sheet?.widgets || [];
}

interface UndoRedoControlsProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}

function UndoRedoControls({ canUndo, canRedo, onUndo, onRedo }: UndoRedoControlsProps) {
  const buttonClass = (enabled: boolean) => `w-8 h-8 flex items-center justify-center bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-button text-xs font-body transition-colors ${
    enabled
      ? 'text-theme-ink hover:bg-theme-accent hover:text-theme-paper'
      : 'text-theme-muted opacity-50 cursor-not-allowed'
  }`;

  return (
    <div className="flex items-center gap-1 shrink-0">
      <Tooltip content="Undo (Ctrl+Z)" placement="below">
        <button type="button" onClick={onUndo} disabled={!canUndo} aria-label="Undo" className={buttonClass(canUndo)}>
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5">
            <path d="M3 7v6h6" />
            <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
          </svg>
        </button>
      </Tooltip>
      <Tooltip content="Redo (Ctrl+Y)" placement="below">
        <button type="button" onClick={onRedo} disabled={!canRedo} aria-label="Redo" className={buttonClass(canRedo)}>
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5">
            <path d="M21 7v6h-6" />
            <path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3L21 13" />
          </svg>
        </button>
      </Tooltip>
    </div>
  );
}

interface CharacterNameControlProps {
  name: string;
  editable: boolean;
  onSave: (name: string) => void;
  className: string;
}

function CharacterNameControl({ name, editable, onSave, className }: CharacterNameControlProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);

  useEffect(() => {
    if (!editing) setDraft(name);
  }, [editing, name]);

  const commit = () => {
    const nextName = draft.trim();
    if (nextName && nextName !== name) onSave(nextName);
    if (!nextName) setDraft(name);
    setEditing(false);
  };

  return (
    <div className={className}>
      {editable && editing ? (
        <input
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit();
            if (event.key === 'Escape') {
              setDraft(name);
              setEditing(false);
            }
          }}
          aria-label="Character name"
          autoFocus
          className="h-8 w-full bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-button px-2 text-center font-heading text-sm font-bold text-theme-ink outline-none focus:border-theme-accent"
        />
      ) : (
        <h1 className="min-w-0 font-heading text-sm font-bold text-theme-ink">
          {editable ? (
            <button
              type="button"
              onClick={() => setEditing(true)}
              aria-label="Edit character name"
              className="mx-auto flex max-w-full items-center justify-center gap-1.5 text-theme-ink hover:text-theme-accent transition-colors"
            >
              <span className="truncate">{name}</span>
              <PencilIcon className="h-3.5 w-3.5 shrink-0" />
            </button>
          ) : (
            <span className="block truncate text-center">{name}</span>
          )}
        </h1>
      )}
    </div>
  );
}

interface CanvasZoomTrackProps {
  scale: number;
  disabled: boolean;
  subscribeScalePreview: (listener: () => void) => () => void;
  getScalePreview: () => number | null;
  onScaleChange: (scale: number) => void;
}

/** Follows wheel/pinch previews by itself so the slider moves live without re-rendering the whole sheet. */
function CanvasZoomTrack({ scale, disabled, subscribeScalePreview, getScalePreview, onScaleChange }: CanvasZoomTrackProps) {
  const previewScale = useSyncExternalStore(subscribeScalePreview, getScalePreview, getScalePreview);
  const displayedScale = previewScale ?? scale;
  const percent = Math.round(displayedScale * 100);
  const [valueVisible, setValueVisible] = useState(false);
  const previousScaleRef = useRef(displayedScale);

  useEffect(() => {
    if (previousScaleRef.current === displayedScale) return;
    previousScaleRef.current = displayedScale;
    setValueVisible(true);
    const timer = window.setTimeout(() => setValueVisible(false), 900);
    return () => window.clearTimeout(timer);
  }, [displayedScale]);

  return (
    <div className="canvas-zoom-track">
      <input
        type="range"
        className="canvas-zoom-range"
        min={MIN_CANVAS_SCALE * 100}
        max={MAX_CANVAS_SCALE * 100}
        step="1"
        value={percent}
        onChange={(event) => onScaleChange(Number(event.target.value) / 100)}
        disabled={disabled}
        aria-label="Canvas zoom"
        aria-valuetext={`${percent}%`}
      />
      {valueVisible && (
        <output
          className="canvas-zoom-value"
          style={{ left: `${((displayedScale - MIN_CANVAS_SCALE) / (MAX_CANVAS_SCALE - MIN_CANVAS_SCALE)) * 100}%` }}
          aria-live="polite"
        >
          {percent}%
        </output>
      )}
    </div>
  );
}

export default function Sheet() {
  const activeCharacterId = useStore((state) => state.activeCharacterId);
  const characters = useStore((state) => state.characters);
  const transientCharacterIds = useStore((state) => state.transientCharacterIds);
  const addWidget = useStore((state) => state.addWidget);
  const mode = useStore((state) => state.mode);
  const setMode = useStore((state) => state.setMode);
  const selectCharacter = useStore((state) => state.selectCharacter);
  const updateCharacterName = useStore((state) => state.updateCharacterName);
  const editingWidgetId = useStore((state) => state.editingWidgetId);
  const setSelectedWidgetId = useStore((state) => state.setSelectedWidgetId);
  const reorderWidget = useStore((state) => state.reorderWidget);
  const createSheet = useStore((state) => state.createSheet);
  const selectSheet = useStore((state) => state.selectSheet);
  const deleteSheet = useStore((state) => state.deleteSheet);
  const renameSheet = useStore((state) => state.renameSheet);
  const toggleSheetGmOnly = useStore((state) => state.toggleSheetGmOnly);
  const reorderSheets = useStore((state) => state.reorderSheets);
  const createTransientCharacterFromPreset = useStore((state) => state.createTransientCharacterFromPreset);
  const cleanupTransientCharacters = useStore((state) => state.cleanupTransientCharacters);
  const updateCharacterTheme = useStore((state) => state.updateCharacterTheme);
  const undo = useStore((state) => state.undo);
  const redo = useStore((state) => state.redo);
  const canUndo = useUndoStore((state) => activeCharacterId ? state.canUndo(activeCharacterId) : false);
  const canRedo = useUndoStore((state) => activeCharacterId ? state.canRedo(activeCharacterId) : false);
  const activeCharacter = characters.find(c => c.id === activeCharacterId);
  const activeSheetId = activeCharacter?.activeSheetId;
  const { workspace, playLayout, listColumns, setPlayLayout, setListColumns } = useWorkspaceNavigation(activeCharacterId, activeSheetId);
  const switchableCharacters = useMemo(() => {
    if (!activeCharacterId || transientCharacterIds.includes(activeCharacterId)) return [];
    const transientIds = new Set(transientCharacterIds);
    return characters.filter((character) => !transientIds.has(character.id));
  }, [activeCharacterId, characters, transientCharacterIds]);
  const recordTelemetryEvent = useTelemetryStore((state) => state.recordEvent);
  
  // Timeline state
  const timelineIsOpen = useTimelineStore((state) => state.isOpen);
  const toggleTimeline = useTimelineStore((state) => state.toggleOpen);
  const setTimelineOpen = useTimelineStore((state) => state.setOpen);
  const requestCharacterCreator = useStore((state) => state.requestCharacterCreator);

  useEffect(() => {
    if (mode === 'print' && timelineIsOpen) {
      setTimelineOpen(false);
    }
  }, [mode, setTimelineOpen, timelineIsOpen]);

  const automationsIsOpen = useAutomationsPanelStore((state) => state.isOpen);
  const toggleAutomations = useAutomationsPanelStore((state) => state.toggleOpen);
  const setAutomationsOpen = useAutomationsPanelStore((state) => state.setOpen);
  const openAutomationsTab = useAutomationsPanelStore((state) => state.openTab);

  useEffect(() => {
    if (mode === 'print' && automationsIsOpen) {
      setAutomationsOpen(false);
    }
  }, [mode, setAutomationsOpen, automationsIsOpen]);

  const eventEditorOpen = useEventsPanelStore((state) => state.editor !== null);
  const eventEditorIsNew = useEventsPanelStore((state) => state.editor !== null && !state.editor.eventId);
  const closeEventEditor = useEventsPanelStore((state) => state.closeEditor);

  useEffect(() => {
    if (mode !== 'print') return;
    if (eventEditorOpen) closeEventEditor();
  }, [closeEventEditor, eventEditorOpen, mode]);

  const compendiumIsOpen = useCompendiumPanelStore((state) => state.isOpen);
  const toggleCompendium = useCompendiumPanelStore((state) => state.toggleOpen);
  const setCompendiumOpen = useCompendiumPanelStore((state) => state.setOpen);

  useEffect(() => {
    if (mode === 'print' && compendiumIsOpen) setCompendiumOpen(false);
  }, [compendiumIsOpen, mode, setCompendiumOpen]);
  
  // Tutorial state
  const tutorialStep = useTutorialStore((state) => state.tutorialStep);
  const exitTutorial = useTutorialStore((state) => state.exitTutorial);
  const advanceTutorial = useTutorialStore((state) => state.advanceTutorial);
  const setTutorialStep = useTutorialStore((state) => state.setTutorialStep);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [themeSidebarCollapsed, setThemeSidebarCollapsed] = useState(true);
  const { isActive: tutorialActiveOnPage } = useTutorialForPage('sheet');
  const isCurrentTutorialStep = (id: string) => tutorialStep !== null && TUTORIAL_STEPS[tutorialStep]?.id === id;
  const tutorialStepId = tutorialStep !== null ? TUTORIAL_STEPS[tutorialStep]?.id : undefined;

  useEffect(() => {
    if (tutorialStepId !== 'automation-activate-effect') return;
    const ring = activeCharacter?.sheets.flatMap((sheet) => sheet.widgets.flatMap((widget) => widget.data.inventoryItems ?? []))
      .find((item) => item.name === 'Ring of Strength');
    if (ring?.active) advanceTutorial();
  }, [tutorialStepId, activeCharacter, advanceTutorial]);

  useEffect(() => {
    if (tutorialStepId !== 'compendium-activate-effect' && tutorialStepId !== 'compendium-deactivate-effect') return;
    const ring = activeCharacter?.sheets.flatMap((sheet) => sheet.widgets
      .filter((widget) => widget.type === 'INVENTORY_SLOTS')
      .flatMap((widget) => widget.data.inventoryItems ?? []))
      .find((item) => item.effects?.length);
    if (ring && Boolean(ring.active) === (tutorialStepId === 'compendium-activate-effect')) advanceTutorial();
  }, [tutorialStepId, activeCharacter, advanceTutorial]);

  const handleToggleCompendium = () => {
    if (isCurrentTutorialStep('compendium-open-panel') || isCurrentTutorialStep('compendium-return-panel')) {
      setCompendiumOpen(true);
      setGridMenuOpen(false);
      advanceTutorial();
    } else {
      toggleCompendium();
    }
  };

  const handleToggleAutomations = () => {
    if (isCurrentTutorialStep('automation-open-panel') || isCurrentTutorialStep('compendium-open-effects')) {
      openAutomationsTab('effects');
      advanceTutorial();
    } else if (isCurrentTutorialStep('advanced-table-open-formulas')) {
      openAutomationsTab('formulas');
      advanceTutorial();
    } else if (isCurrentTutorialStep('events-open-panel')) {
      openAutomationsTab('events');
      advanceTutorial();
    } else {
      toggleAutomations();
    }
  };

  useEffect(() => {
    const step = tutorialStepId;
    if (step === 'automation-open-panel' || step === 'advanced-table-open-formulas') {
      setMode('play');
      setSidebarCollapsed(true);
      setThemeSidebarCollapsed(true);
      setAutomationsOpen(false);
      setTimelineOpen(false);
    } else if (step === 'automation-panel-overview' || step?.startsWith('automation-effects-') || step === 'automation-activate-effect') {
      openAutomationsTab('effects');
    } else if (step?.startsWith('automation-labels-')) {
      openAutomationsTab('labels');
    } else if (step?.startsWith('automation-formula') || step === 'advanced-table-edit-total' || step === 'advanced-table-sum' || step === 'advanced-table-sum-expression' || step === 'advanced-table-lookup' || step === 'advanced-table-apply') {
      openAutomationsTab('formulas');
    } else if (step === 'automation-events-brief') {
      openAutomationsTab('events');
    } else if (step === 'automation-complete' || step === 'advanced-complete') {
      setAutomationsOpen(false);
    } else if (step === 'events-open-panel') {
      setMode('play');
      setAutomationsOpen(false);
      setTimelineOpen(false);
    } else if (
      step === 'events-panel-overview'
      || step === 'events-card'
      || step === 'events-run-manual'
      || step === 'events-card-controls'
      || step === 'events-actions-overview'
      || step === 'events-more-targets'
      || step === 'events-new'
    ) {
      setMode('play');
      openAutomationsTab('events');
    } else if (step === 'events-timeline' || step === 'events-chain' || step === 'events-try-new-result') {
      setMode('play');
      setTimelineOpen(true);
    } else if (
      step === 'events-button-result'
      || step === 'events-inline-result'
      || step === 'events-complete'
    ) {
      setAutomationsOpen(false);
      setTimelineOpen(false);
    }
  }, [tutorialStepId, openAutomationsTab, setAutomationsOpen, setMode, setTimelineOpen, setSidebarCollapsed, setThemeSidebarCollapsed]);

  // Events tutorial: move on once the reader has set off the event the step asks for.
  useEffect(() => subscribeEventFirings((firings) => {
    const { tutorialStep: current, advanceTutorial: advance } = useTutorialStore.getState();
    const stepId = current !== null ? TUTORIAL_STEPS[current]?.id : undefined;
    if (
      stepId !== 'events-try-trigger'
      && stepId !== 'events-run-manual'
      && stepId !== 'events-try-new'
      && stepId !== 'events-button-widget'
      && stepId !== 'events-inline-try'
    ) return;
    const state = useStore.getState();
    const character = state.characters.find((item) => item.id === state.activeCharacterId);
    if (!character) return;
    const attackRoller = character.sheets
      .flatMap((sheet) => sheet.widgets)
      .find((widget) => widget.type === 'DICE_ROLLER' && String(widget.data?.label || '').toLowerCase() === 'attack');
    const matches = firings.some((firing) => {
      const event = character.events?.find((item) => item.id === firing.eventId);
      if (!event) return false;
      const manualTrigger = getTriggerDef(event.trigger.kind)?.mode === 'manual';
      if (stepId === 'events-try-trigger') return !manualTrigger && !firing.manual && !firing.conditionFailed;
      if (stepId === 'events-run-manual') return manualTrigger;
      if (stepId === 'events-button-widget') return !firing.manual && event.trigger.kind === BUTTON_PRESSED_KIND;
      if (stepId === 'events-inline-try') return !firing.manual && event.trigger.kind === TEXT_BUTTON_KIND;
      return !firing.manual && !!attackRoller && event.trigger.widgetId === attackRoller.id;
    });
    if (matches) advance();
  }), []);

  // Events tutorial: the editor lessons need a new event open; closing it goes back to the step that opens it.
  useEffect(() => {
    if ((tutorialStepId === 'events-new' || tutorialStepId === 'events-inline-button') && eventEditorIsNew) {
      advanceTutorial();
    } else if (tutorialStepId?.startsWith('events-editor-') && !eventEditorIsNew) {
      setTutorialStep(getTutorialStepIndex('events-new'));
    } else if (tutorialStepId?.startsWith('events-inline-editor-') && !eventEditorIsNew) {
      setTutorialStep(getTutorialStepIndex('events-inline-button'));
    }
  }, [advanceTutorial, eventEditorIsNew, setTutorialStep, tutorialStepId]);
  
  // Print mode state
  const printerFriendly = usePrintStore((state) => state.printerFriendly);
  const bordersDisabled = usePrintStore((state) => state.bordersDisabled);
  const shadowsDisabled = usePrintStore((state) => state.shadowsDisabled);
  const printArea = usePrintStore((state) => state.printArea);
  const previousMode = usePrintStore((state) => state.previousMode);
  const setPrinterFriendly = usePrintStore((state) => state.setPrinterFriendly);
  const setBordersDisabled = usePrintStore((state) => state.setBordersDisabled);
  const setPrintArea = usePrintStore((state) => state.setPrintArea);
  const setPreviousMode = usePrintStore((state) => state.setPreviousMode);
  const calculatePrintAreaFromWidgets = usePrintStore((state) => state.calculatePrintAreaFromWidgets);
  const resetPrintSettings = usePrintStore((state) => state.resetPrintSettings);
  const paperFormat = usePrintStore((state) => state.paperFormat);
  const setPaperFormat = usePrintStore((state) => state.setPaperFormat);
  const isLandscape = usePrintStore((state) => state.isLandscape);
  const setIsLandscape = usePrintStore((state) => state.setIsLandscape);
  const showInEditMode = usePrintStore((state) => state.showInEditMode);
  const setShowInEditMode = usePrintStore((state) => state.setShowInEditMode);
  
  // Dark mode state (read from localStorage to match CharacterList)
  const [darkMode, setDarkMode] = useState(() => {
    const stored = localStorage.getItem(DARK_MODE_STORAGE_KEY);
    if (stored !== null) {
      return stored === 'true';
    }
    // Fall back to OS preference
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });
  
  // Listen for dark mode changes from CharacterList
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === DARK_MODE_STORAGE_KEY) {
        setDarkMode(e.newValue === 'true');
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);
  
  // Get widgets from active sheet
  const activeSheetWidgets = activeCharacter ? getActiveSheetWidgets(activeCharacter) : [];
  const cardDeckLayerZIndex = Math.max(
    9,
    ...activeSheetWidgets
      .filter((widget) => widget.type === 'DECK_OF_CARDS')
      .map((widget) => widget.zIndex ?? 8),
  );

  const recordSheetWorkflowEvent = useCallback((eventName: string, category: 'view' | 'print' | 'widget', metadata?: Record<string, string | number | boolean | null | undefined>) => {
    if (activeCharacterId && transientCharacterIds.includes(activeCharacterId)) return;

    recordTelemetryEvent({
      eventName,
      category,
      characterId: activeCharacterId,
      sheetId: activeCharacter?.activeSheetId,
      mode,
      source: 'sheet_toolbar',
      metadata,
    });
  }, [activeCharacter?.activeSheetId, activeCharacterId, mode, recordTelemetryEvent, transientCharacterIds]);
  
  // Default sidebar collapsed (toolbox hidden until user clicks "Add Widget")
  const [editingSheetId, setEditingSheetId] = useState<string | null>(null);
  const [editedSheetName, setEditedSheetName] = useState('');
  const [sheetDropdownOpen, setSheetDropdownOpen] = useState(false);
  const [sheetToDelete, setSheetToDelete] = useState<string | null>(null);
  const {
    setRowRef: setSheetRowRef,
    startDrag: startSheetDrag,
    handleReorderKey: handleSheetReorderKey,
  } = usePointerReorder({
    items: activeCharacter?.sheets ?? [],
    onReorder: (sheets) => reorderSheets(sheets.map((sheet) => sheet.id)),
    scrollAreaSelector: '.sheet-dropdown-scroll',
  });
  const [sheetSearchOpen, setSheetSearchOpen] = useState(false);
  const [sheetSearchQuery, setSheetSearchQuery] = useState('');
  const [searchReveal, setSearchReveal] = useState<{ sheetId: string; widgetId: string; key: number } | null>(null);
  const searchRevealSequenceRef = useRef(0);
  
  // Mobile menu state for grid mode
  const [gridMenuOpen, setGridMenuOpen] = useState(false);
  const [attachmentControlsVisible, setAttachmentControlsVisible] = useState(true);
  const layoutLocked = useSheetSettingsStore((state) => state.layoutLocked);
  const setLayoutLocked = useSheetSettingsStore((state) => state.setLayoutLocked);
  const [printMenuOpen, setPrintMenuOpen] = useState(false);
  const [paperFormatDropdownOpen, setPaperFormatDropdownOpen] = useState(false);
  const paperFormatDropdownRef = useRef<HTMLDivElement>(null);
  const [showAutoStackDialog, setShowAutoStackDialog] = useState(false);
  const [wideListLayout, setWideListLayout] = useState(() => window.innerWidth >= 900);

  // Built only while searching: rebuilding on every widget move/raise is costly on large sheets.
  const hasSheetSearchQuery = sheetSearchQuery.trim().length > 0;
  const sheetSearchIndex = useMemo(
    () => activeCharacter && hasSheetSearchQuery ? buildSheetSearchIndex(activeCharacter) : [],
    [activeCharacter, hasSheetSearchQuery],
  );
  const sheetSearchResults = useMemo(
    () => activeCharacter ? searchSheetIndex(sheetSearchIndex, sheetSearchQuery, activeCharacter.activeSheetId) : [],
    [activeCharacter, sheetSearchIndex, sheetSearchQuery],
  );

  useEffect(() => {
    setSheetSearchQuery('');
    setSheetSearchOpen(false);
  }, [activeCharacterId]);

  useEffect(() => {
    const updateWideListLayout = () => setWideListLayout(window.innerWidth >= 900);
    window.addEventListener('resize', updateWideListLayout);
    return () => window.removeEventListener('resize', updateWideListLayout);
  }, []);

  const revealWidget = useCallback((sheetId: string, widgetId: string) => {
    setSearchReveal({
      sheetId,
      widgetId,
      key: ++searchRevealSequenceRef.current,
    });
    if (activeCharacter?.activeSheetId !== sheetId) selectSheet(sheetId);
  }, [activeCharacter?.activeSheetId, selectSheet]);

  const handleSearchResult = useCallback((result: SheetSearchResult) => {
    revealWidget(result.sheetId, result.widgetId);
  }, [revealWidget]);
  
  const verticalListScrollRef = useRef<HTMLDivElement>(null);
  const verticalWidgetRefs = useRef(new Map<string, HTMLDivElement>());
  const previousVerticalRectsRef = useRef(new Map<string, DOMRect>());
  const removeVerticalDragListenersRef = useRef<(() => void) | null>(null);
  const verticalDragRef = useRef<{
    widgetId: string;
    pointerId: number;
    cardElement: HTMLDivElement;
    startX: number;
    startY: number;
    startScrollTop: number;
    order: string[];
    slotRects: DOMRect[];
    startIndex: number;
    targetIndex: number;
    targetColumn: number;
    didMove: boolean;
  } | null>(null);

  // Pan/Zoom camera hook
  const [isPinching, setIsPinching] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const printAreaRef = useRef<HTMLDivElement>(null);

  const getWheelPanBounds = useCallback(() => {
    if (activeSheetWidgets.length === 0) return null;
    const heights = new Map<string, number>();
    printAreaRef.current?.querySelectorAll<HTMLElement>(':scope > .canvas-widget[data-widget-id]').forEach((element) => {
      if (element.dataset.widgetId && element.offsetHeight) heights.set(element.dataset.widgetId, element.offsetHeight);
    });
    let top = Infinity;
    let bottom = -Infinity;
    for (const widget of activeSheetWidgets) {
      top = Math.min(top, widget.y);
      bottom = Math.max(bottom, widget.y + (heights.get(widget.id) || widget.h || 120));
    }
    return { top, bottom };
  }, [activeSheetWidgets]);

  useEffect(() => {
    if (mode === 'vertical') return;

    const workspace = containerRef.current;
    if (!workspace) return;

    const preventBrowserZoom = (event: WheelEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.cancelable) event.preventDefault();
    };

    workspace.addEventListener('wheel', preventBrowserZoom, { capture: true, passive: false });
    return () => workspace.removeEventListener('wheel', preventBrowserZoom, true);
  }, [mode]);
  
  // Clear mobile widget controls unless the touch stays on their selected widget controls.
  const handleBackgroundInteraction = useCallback((touchTarget?: Element | null) => {
    const preserveOverlayFocus = Boolean(touchTarget?.closest(
      '[role="dialog"], [aria-modal="true"], [data-touch-camera-ignore="true"], .fixed.inset-0',
    ));

    if (touchTarget) {
      const selectedWidgetId = useStore.getState().selectedWidgetId;
      const touchedWidgetId = touchTarget.closest('[data-widget-id]')?.getAttribute('data-widget-id');
      const touchedAttachmentControl = touchTarget.closest('[data-attach-widget-ids], .widget-options-menu');
      if ((selectedWidgetId && touchedWidgetId === selectedWidgetId) || touchedAttachmentControl) return;
    }

    // Touching the tapped widget again, e.g. its move bar, keeps the bar shown.
    if (!touchTarget?.closest('.widget-surface--tap-revealed')) {
      window.dispatchEvent(new Event(WIDGET_CONTROLS_DISMISS_EVENT));
    }
    setSelectedWidgetId(null);
    if (preserveOverlayFocus) return;

    // Touching inside the focused text field moves the caret or selection instead of dismissing it.
    const activeElement = document.activeElement;
    if (touchTarget && activeElement instanceof HTMLElement && activeElement.contains(touchTarget)
      && activeElement.matches('input, textarea, [contenteditable="true"]')) return;

    // Blur any focused input/textarea element
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, [setSelectedWidgetId]);
  
  const {
    pan,
    scale,
    panRef,
    scaleRef,
    previewCamera,
    commitCamera,
    subscribeScalePreview,
    getScalePreview,
    isPanning,
    setPan,
    setScale,
    handleMouseDown,
    handleMouseClickCapture,
    handleWheel,
    viewLocked,
    wheelPanEnabled,
    setWheelPanEnabled,
    toggleViewLock,
    initialFitComplete,
    completeInitialFit,
  } = usePanZoom({
    minScale: MIN_CANVAS_SCALE,
    maxScale: MAX_CANVAS_SCALE,
    editingWidgetId,
    characterId: activeCharacterId,
    sheetId: activeSheetId,
    onBackgroundClick: handleBackgroundInteraction,
    contentRef: printAreaRef,
    getWheelPanBounds,
  });

  const dragCamera = useMemo(() => ({
    enabled: wheelPanEnabled && !viewLocked,
    viewportRef: containerRef,
    panRef,
    scaleRef,
    previewCamera,
    commitCamera,
  }), [wheelPanEnabled, viewLocked, panRef, scaleRef, previewCamera, commitCamera]);

  useLiveCursors({
    enabled: mode !== 'vertical' && mode !== 'print',
    containerRef,
    panRef,
    scaleRef,
    sheetId: activeSheetId,
  });

  const viewLockedRef = useRef(viewLocked);
  const wheelPanEnabledRef = useRef(wheelPanEnabled);
  useEffect(() => { viewLockedRef.current = viewLocked; }, [viewLocked]);
  useEffect(() => { wheelPanEnabledRef.current = wheelPanEnabled; }, [wheelPanEnabled]);

  useEffect(() => {
    if (!searchReveal || activeCharacter?.activeSheetId !== searchReveal.sheetId) return;

    let frame = 0;
    if (mode !== 'vertical') {
      frame = window.requestAnimationFrame(() => {
        const viewport = containerRef.current;
        const target = printAreaRef.current?.querySelector<HTMLElement>(`[data-widget-id="${searchReveal.widgetId}"]`);
        if (!viewport || !target) return;
        if (viewLockedRef.current) return;

        const viewportRect = viewport.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const currentScale = scaleRef.current;
        const currentPan = panRef.current;
        const targetCanvasX = (targetRect.left + targetRect.width / 2 - viewportRect.left - currentPan.x) / currentScale;
        const targetCanvasY = (targetRect.top + targetRect.height / 2 - viewportRect.top - currentPan.y) / currentScale;

        if (wheelPanEnabledRef.current) {
          const nextPan = {
            x: currentPan.x,
            y: viewportRect.height / 2 - targetCanvasY * currentScale,
          };
          panRef.current = nextPan;
          setPan(nextPan);
          return;
        }

        const framingScale = currentScale * Math.min(
          viewportRect.width * 0.7 / targetRect.width,
          viewportRect.height * 0.7 / targetRect.height,
        );
        const nextScale = Math.min(MAX_CANVAS_SCALE, Math.max(currentScale, Math.min(framingScale, 2)));
        const nextPan = {
          x: viewportRect.width / 2 - targetCanvasX * nextScale,
          y: viewportRect.height / 2 - targetCanvasY * nextScale,
        };

        scaleRef.current = nextScale;
        panRef.current = nextPan;
        setScale(nextScale);
        setPan(nextPan);
      });
    }

    const timeout = window.setTimeout(() => {
      setSearchReveal((current) => current?.key === searchReveal.key ? null : current);
    }, 1800);

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [activeCharacter?.activeSheetId, mode, searchReveal, setPan, setScale]);

  // Touch camera controls hook
  const getScale = useCallback(() => scaleRef.current, []);
  const getPan = useCallback(() => panRef.current, []);
  const getViewLocked = useCallback(() => viewLockedRef.current, []);

    const setCanvasScaleAtViewportCenter = useCallback((requestedScale: number) => {
      if (viewLockedRef.current) return;
      const nextScale = Math.min(MAX_CANVAS_SCALE, Math.max(MIN_CANVAS_SCALE, requestedScale));
      const currentScale = scaleRef.current;
      if (nextScale === currentScale) return;

      const viewport = containerRef.current;
      const centerX = (viewport?.clientWidth ?? window.innerWidth) / 2;
      const centerY = (viewport?.clientHeight ?? window.innerHeight) / 2;
      const currentPan = panRef.current;
      const canvasX = (centerX - currentPan.x) / currentScale;
      const canvasY = (centerY - currentPan.y) / currentScale;
      const nextPan = {
        x: centerX - canvasX * nextScale,
        y: centerY - canvasY * nextScale,
      };

      // Commit (rather than set state) so a pending wheel preview cannot override the slider or buttons.
      commitCamera(nextPan, nextScale);
    }, [commitCamera]);
  
  const { isTouchPanning } = useTouchCamera({
    onCameraPreview: previewCamera,
    onCameraCommit: commitCamera,
    onPinchingChange: setIsPinching,
    getScale,
    getPan,
    onBackgroundTouch: handleBackgroundInteraction,
    isViewLocked: getViewLocked,
    minScale: MIN_CANVAS_SCALE,
    maxScale: MAX_CANVAS_SCALE,
  });

  // Auto-stack hook
  const { measure: measureAutoStack, apply: applyAutoStack, isAutoStacking } = useAutoStack({
    widgets: activeSheetWidgets,
  });

  // Fit widgets hook
  const { handleFitAllWidgets } = useFitWidgets({
    widgets: activeSheetWidgets,
    scale,
    setScale,
    setPan,
  });

  const frameWidgetForTutorial = useCallback((widgetType: WidgetType, predicate?: (widget: Widget) => boolean) => {
    const targetWidget = activeSheetWidgets.find((widget) => widget.type === widgetType && (!predicate || predicate(widget)));
    if (!targetWidget) {
      handleFitAllWidgets();
      return;
    }

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const newScale = viewportWidth < 640 ? 0.85 : 1;
    const targetX = targetWidget.x + (targetWidget.w || 200);
    const targetY = targetWidget.y;
    const tutorialBottom = viewportWidth < 600 && (widgetType === 'TABLE' || tutorialStepId?.startsWith('compendium-'))
      ? document.querySelector('[data-tutorial-bubble="true"]')?.getBoundingClientRect().bottom ?? 0
      : 0;

    setScale(newScale);
    setPan({
      // Keep the left edge on screen when a wide widget doesn't fit left of the usual spot (phones).
      x: Math.max(viewportWidth * 0.68 - targetX * newScale, 16 - targetWidget.x * newScale),
      y: Math.max(viewportHeight * 0.38, tutorialBottom + 16) - targetY * newScale,
    });
  }, [activeSheetWidgets, handleFitAllWidgets, setPan, setScale, tutorialStepId]);

  const handleToggleThemeSidebar = (closeGridMenu = false) => {
    const wasCollapsed = themeSidebarCollapsed;
    setThemeSidebarCollapsed((current) => !current);

    if (closeGridMenu) {
      setGridMenuOpen(false);
    }

    if (isCurrentTutorialStep(THEME_TUTORIAL_START_ID) && wasCollapsed) {
      advanceTutorial();
    }
  };

  const handleOpenWidgetSidebar = () => {
    if (!sidebarCollapsed) return;
    setSidebarCollapsed(false);

    if (isCurrentTutorialStep('add-widget') || isCurrentTutorialStep('templates-open-toolbox')) {
      advanceTutorial();
    }
  };

  const handleSelectPlayLayout = (layout: 'canvas' | 'list') => {
    setPlayLayout(layout);
    if (layout === 'list' && isCurrentTutorialStep('various-vertical-view')) {
      advanceTutorial();
    }
  };

  // Close paper format dropdown on outside click
  useEffect(() => {
    if (!paperFormatDropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (paperFormatDropdownRef.current && !paperFormatDropdownRef.current.contains(e.target as Node)) {
        setPaperFormatDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [paperFormatDropdownOpen]);

  // Keyboard shortcuts for undo/redo and character search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing = target instanceof HTMLInputElement
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement
        || target?.isContentEditable
        || Boolean(target?.closest('[role="dialog"]'));
      if (isEditing) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSheetSearchOpen(true);
        return;
      }

      if (e.key === 'Escape' && useStore.getState().selectedWidgetId) {
        window.dispatchEvent(new Event(WIDGET_CONTROLS_DISMISS_EVENT));
        setSelectedWidgetId(null);
        return;
      }
      
      // Ctrl+Z for undo
      if (e.ctrlKey && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      }
      // Ctrl+Y or Ctrl+Shift+Z for redo
      if ((e.ctrlKey && e.key === 'y') || (e.ctrlKey && e.shiftKey && e.key === 'z') || (e.ctrlKey && e.shiftKey && e.key === 'Z')) {
        e.preventDefault();
        redo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [undo, redo, setSelectedWidgetId]);

  // Print mode handlers
  const enterPrintMode = useCallback(() => {
    setPreviousMode(mode as 'play' | 'vertical');
    setMode('print');
    // Only calculate print area if there isn't one already (preserve previous)
    if (!printArea) {
      const area = calculatePrintAreaFromWidgets(activeSheetWidgets);
      if (area) {
        setPrintArea(area);
      }
    }
  }, [mode, setMode, setPreviousMode, calculatePrintAreaFromWidgets, activeSheetWidgets, setPrintArea, printArea]);

  const exitPrintMode = useCallback((targetMode?: 'play') => {
    const modeToSwitchTo = targetMode || previousMode || 'play';
    setMode(modeToSwitchTo);
    // If "Show print area on sheet" is on, preserve the print area and that flag
    const keepOverlay = showInEditMode && printArea;
    const savedArea = printArea;
    resetPrintSettings();
    if (keepOverlay) {
      setShowInEditMode(true);
      setPrintArea(savedArea);
    }
  }, [previousMode, setMode, resetPrintSettings, showInEditMode, printArea, setShowInEditMode, setPrintArea]);

  // Handle paper format change: enforce aspect ratio on the print area
  const handlePaperFormatChange = useCallback((format: PaperFormat, landscape: boolean) => {
    setPaperFormat(format);
    setIsLandscape(landscape);
    const ratio = getEffectiveAspectRatio(format, landscape);
    if (ratio && printArea) {
      const newHeight = printArea.width / ratio;
      const deltaY = (newHeight - printArea.height) / 2;
      setPrintArea({
        ...printArea,
        y: printArea.y - deltaY,
        height: newHeight,
      });
    }
  }, [setPaperFormat, setIsLandscape, printArea, setPrintArea]);

  // Recalculate print area on mount if already in print mode (e.g., after page refresh)
  useEffect(() => {
    if (mode === 'print' && !printArea && activeSheetWidgets.length > 0) {
      const area = calculatePrintAreaFromWidgets(activeSheetWidgets);
      if (area) {
        setPrintArea(area);
      }
    }
  }, [mode, printArea, activeSheetWidgets, calculatePrintAreaFromWidgets, setPrintArea]);

  // Apply print mode theme overrides
  useEffect(() => {
    if (mode === 'print' && activeCharacter) {
      const root = document.documentElement;
      
      // First, restore the base theme so toggling OFF works correctly
      const themeId = activeCharacter.theme || 'default';
      const customTheme = getCustomTheme(themeId);
      const communityTheme = getCachedGalleryTheme(themeId);
      if (customTheme) {
        applyCustomTheme(customTheme);
      } else if (communityTheme) {
        applyCustomTheme(communityTheme);
      } else {
        applyTheme(themeId);
      }
      
      // Then apply any active print overrides on top
      if (printerFriendly) {
        // Apply classic theme colors for printer-friendly mode
        const classicTheme = THEMES.find(t => t.id === 'default');
        if (classicTheme) {
          root.style.setProperty('--color-background', classicTheme.colors.background);
          root.style.setProperty('--color-paper', classicTheme.colors.paper);
          root.style.setProperty('--color-ink', classicTheme.colors.ink);
          root.style.setProperty('--color-accent', classicTheme.colors.accent);
          root.style.setProperty('--color-accent-hover', classicTheme.colors.accentHover);
          root.style.setProperty('--color-border', classicTheme.colors.border);
          root.style.setProperty('--color-shadow', classicTheme.colors.shadow);
          root.style.setProperty('--color-muted', classicTheme.colors.muted);
          root.style.setProperty('--color-glow', classicTheme.colors.glow);
          applyCanvasInk();
        }
      }
      
      // Always disable texture in print mode
      root.style.setProperty('--card-texture-key', 'none');
      root.style.setProperty('--card-texture', 'none');
      
      // Note: bordersDisabled is now handled inline in DraggableWidget
      // so buttons keep their borders while widget borders are removed
      
      if (shadowsDisabled) {
        root.style.setProperty('--shadow-style', 'none');
      }
    }
  }, [mode, activeCharacter, printerFriendly, bordersDisabled, shadowsDisabled]);

  // Restore theme when exiting print mode
  useEffect(() => {
    if (mode !== 'print' && activeCharacter) {
      const themeId = activeCharacter.theme || 'default';
      const customTheme = getCustomTheme(themeId);
      const communityTheme = getCachedGalleryTheme(themeId);
      if (customTheme) {
        applyCustomTheme(customTheme);
      } else if (communityTheme) {
        applyCustomTheme(communityTheme);
      } else {
        applyTheme(themeId);
      }
    }
  }, [mode, activeCharacter?.theme]);

  // Print function - uses native browser print with a temporary wrapper element
  const handlePrint = useCallback(() => {
    if (!printArea) return;
    recordSheetWorkflowEvent('print_triggered', 'print', {
      width: Math.round(printArea.width),
      height: Math.round(printArea.height),
      paperFormat,
      isLandscape,
    });
    
    // Get the canvas content
    const canvas = document.querySelector('.print-canvas-content');
    if (!canvas) return;
    
    // Clone the canvas content
    const clone = canvas.cloneNode(true) as HTMLElement;
    
    // Remove the print area overlay from the clone
    const overlays = clone.querySelectorAll('.print-area-overlay');
    overlays.forEach(el => el.remove());
    
    // Remove elements marked with data-print-hide from the clone
    const hiddenElements = clone.querySelectorAll('[data-print-hide="true"]');
    hiddenElements.forEach(el => {
      el.remove();
    });
    
    // Position the clone to show only the print area
    clone.style.transform = `translate(${-printArea.x}px, ${-printArea.y}px)`;
    clone.style.position = 'absolute';
    clone.style.left = '0';
    clone.style.top = '0';
    
    // Create a wrapper element for printing
    const printWrapper = document.createElement('div');
    printWrapper.className = 'print-content-wrapper';
    printWrapper.style.width = `${printArea.width}px`;
    printWrapper.style.height = `${printArea.height}px`;
    printWrapper.style.overflow = 'hidden';
    printWrapper.style.position = 'relative';
    printWrapper.style.background = 'var(--color-paper)';
    printWrapper.appendChild(clone);
    
    // Add the wrapper to the body
    document.body.appendChild(printWrapper);
    
    // Clean up after printing - iOS Safari fires window.print() asynchronously,
    // so a fixed timeout would remove content before iOS renders the print preview.
    // Use afterprint event with a matchMedia fallback and a long safety timeout.
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.removeEventListener('afterprint', cleanup);
      mql?.removeListener(onMqlChange);
      clearTimeout(fallbackTimer);
      if (printWrapper.parentNode) {
        document.body.removeChild(printWrapper);
      }
    };

    // Primary: afterprint event
    window.addEventListener('afterprint', cleanup);

    // Fallback: matchMedia change (covers Safari versions without afterprint)
    const mql = window.matchMedia?.('print');
    const onMqlChange = (e: MediaQueryListEvent | MediaQueryList) => {
      if (!(e as MediaQueryListEvent).matches) cleanup();
    };
    if (mql) {
      // addListener is deprecated but has wider iOS support than addEventListener
      mql.addListener(onMqlChange);
    }

    // Safety net: long timeout so it never stays forever
    const fallbackTimer = setTimeout(cleanup, 60000);

    // Trigger native print
    window.print();
  }, [isLandscape, paperFormat, printArea, recordSheetWorkflowEvent]);

  // Load the complete tutorial sheet once the basic tour reaches the try-it-out step.
  useEffect(() => {
    if (!isCurrentTutorialStep('try-widgets')) return;

    setPlayLayout('canvas');
    setMode('play');

    // Creating the transient character remounts Sheet. The new instance must not create it again.
    // The starter character is transient too, so compare against the full preset widget count.
    const tutorialWidgetCount = TUTORIAL_PRESET.sheets.reduce((count, sheet) => count + sheet.widgets.length, 0);
    if (activeCharacterId && transientCharacterIds.includes(activeCharacterId) && activeSheetWidgets.length >= tutorialWidgetCount) {
      setTimeout(() => {
        handleFitAllWidgets();
      }, 200);
      return;
    }

    createTransientCharacterFromPreset(TUTORIAL_PRESET, 'Tutorial Character');
    setTimeout(() => {
      const newCharId = useStore.getState().activeCharacterId;
      if (newCharId && darkMode) {
        updateCharacterTheme(newCharId, 'classic-dark');
      }
    }, 0);
    setTimeout(() => {
      handleFitAllWidgets();
    }, 200);
  }, [activeCharacterId, createTransientCharacterFromPreset, darkMode, handleFitAllWidgets, setMode, setPlayLayout, transientCharacterIds, tutorialStep, updateCharacterTheme]);

  // Specialty tutorials start from the same complete tutorial sheet on the canvas.
  useEffect(() => {
    if (isCurrentTutorialStep(THEME_TUTORIAL_START_ID) || isCurrentTutorialStep(TEMPLATE_TUTORIAL_START_ID)) {
      setMode('play');
      setSidebarCollapsed(true);
      setThemeSidebarCollapsed(true);
      setTimeout(() => {
        if (isCurrentTutorialStep(TEMPLATE_TUTORIAL_START_ID)) {
          frameWidgetForTutorial('FORM');
        } else {
          handleFitAllWidgets();
        }
      }, 200);
    }
  }, [tutorialStep, frameWidgetForTutorial, handleFitAllWidgets]);

  useEffect(() => {
    const frameAttackRoller = isCurrentTutorialStep('advanced-open-dice-menu');
    const frameNotes = isCurrentTutorialStep('advanced-inline-notes') || isCurrentTutorialStep('advanced-inline-dice-roll');
    const frameTable = isCurrentTutorialStep('advanced-table-overview') || isCurrentTutorialStep('advanced-table-change');
    const frameTotal = isCurrentTutorialStep('advanced-table-result');
    if (!frameAttackRoller && !frameNotes && !frameTable && !frameTotal) return;

    setMode('play');
    setSidebarCollapsed(true);
    setThemeSidebarCollapsed(true);
    setAutomationsOpen(false);
    setTimelineOpen(false);
    setTimeout(() => {
      if (frameAttackRoller) {
        frameWidgetForTutorial('DICE_ROLLER', (widget) => String(widget.data?.label || '').toLowerCase() === 'attack');
      } else if (frameTable) {
        frameWidgetForTutorial('TABLE', (widget) => widget.data.label === 'Cargo');
      } else if (frameTotal) {
        frameWidgetForTutorial('NUMBER', (widget) => widget.data.label === 'Total Load');
      } else {
        frameWidgetForTutorial('TEXT');
      }
    }, 200);
  }, [tutorialStep, frameWidgetForTutorial]);

  useEffect(() => {
    if (!tutorialStepId?.startsWith('compendium-')) return;
    setMode('play');
    setSidebarCollapsed(true);
    setThemeSidebarCollapsed(true);
    setTimelineOpen(false);
    setGridMenuOpen(false);

    if (tutorialStepId === 'compendium-open-panel' || tutorialStepId === 'compendium-return-panel') {
      setCompendiumOpen(false);
      setAutomationsOpen(false);
      setGridMenuOpen(window.innerWidth < 640);
    } else if (tutorialStepId === 'compendium-effects-overview') {
      openAutomationsTab('effects');
    } else if (tutorialStepId === 'compendium-open-effects' || tutorialStepId === 'compendium-pick-entry' || tutorialStepId === 'compendium-save-equipment' || tutorialStepId === 'compendium-complete') {
      setCompendiumOpen(false);
      setAutomationsOpen(false);
    } else if (['compendium-add-equipment', 'compendium-activate-effect', 'compendium-deactivate-effect', 'compendium-effect-result', 'compendium-effect-restored'].includes(tutorialStepId)) {
      setCompendiumOpen(false);
      setAutomationsOpen(false);
      const showStrength = tutorialStepId === 'compendium-effect-result' || tutorialStepId === 'compendium-effect-restored';
      const timer = window.setTimeout(() => frameWidgetForTutorial(showStrength ? 'NUMBER_DISPLAY' : 'INVENTORY_SLOTS'), 200);
      return () => window.clearTimeout(timer);
    } else {
      setCompendiumOpen(true);
    }
  }, [tutorialStepId, frameWidgetForTutorial, openAutomationsTab, setCompendiumOpen, setAutomationsOpen, setMode, setTimelineOpen]);

  useEffect(() => {
    const frames: Record<string, () => void> = {
      'events-try-trigger': () => frameWidgetForTutorial('HEALTH_BAR'),
      'events-try-new': () => frameWidgetForTutorial('DICE_ROLLER', (widget) => String(widget.data?.label || '').toLowerCase() === 'attack'),
      'events-open-widget-menu': () => frameWidgetForTutorial('DICE_ROLLER', (widget) => String(widget.data?.label || '').toLowerCase() === 'attack'),
      'events-button-widget': () => frameWidgetForTutorial('EVENT_BUTTON'),
      'events-inline-button': () => frameWidgetForTutorial('TABLE', (widget) => String(widget.data?.label || '').toLowerCase() === 'spells'),
      'events-inline-try': () => frameWidgetForTutorial('TABLE', (widget) => String(widget.data?.label || '').toLowerCase() === 'spells'),
    };
    const frame = tutorialStepId ? frames[tutorialStepId] : undefined;
    if (!frame) return;

    setMode('play');
    setSidebarCollapsed(true);
    setThemeSidebarCollapsed(true);
    setAutomationsOpen(false);
    setTimelineOpen(false);
    const timer = setTimeout(frame, 200);
    return () => clearTimeout(timer);
    // Only frame when the step changes, not every time a roll or damage changes the widgets.
  }, [tutorialStepId]);

  useEffect(() => {
    if (isCurrentTutorialStep('templates-share-template')) {
      setMode('play');
      setThemeSidebarCollapsed(true);
      setSidebarCollapsed(false);
    }
  }, [tutorialStep]);

  useEffect(() => {
    if (isCurrentTutorialStep('various-print-mode')) {
      setMode('play');
      setSidebarCollapsed(true);
      setThemeSidebarCollapsed(true);
      setTimelineOpen(false);
      setSheetDropdownOpen(false);
    }

    if (isCurrentTutorialStep('various-vertical-view')) {
      if (mode === 'print') {
        exitPrintMode('play');
      } else if (mode !== 'play') {
        setMode('play');
      }
      setSheetDropdownOpen(false);
    }

    if (isCurrentTutorialStep('various-timeline') || isCurrentTutorialStep('various-timeline-overview')) {
      if (mode !== 'play') {
        setMode('play');
      }
      if (isCurrentTutorialStep('various-timeline-overview')) {
        setTimelineOpen(true);
      }
      setSheetDropdownOpen(false);
    }

    if (isCurrentTutorialStep('various-add-sheets') || isCurrentTutorialStep('various-add-sheet-button')) {
      if (mode !== 'play') {
        setMode('play');
      }
      setSidebarCollapsed(true);
      setThemeSidebarCollapsed(true);
      setTimelineOpen(false);
      if (isCurrentTutorialStep('various-add-sheet-button')) {
        setSheetDropdownOpen(true);
      }
    }
  }, [tutorialStep, mode, exitPrintMode, setMode, setTimelineOpen]);

  // Open the hamburger when the current tutorial target lives inside it.
  useEffect(() => {
    const needsAddWidgetButton = isCurrentTutorialStep('add-widget');
    const needsThemeButton = isCurrentTutorialStep(THEME_TUTORIAL_START_ID);
    const needsTemplateToolboxButton = isCurrentTutorialStep('templates-open-toolbox');
    const compactToolbar = window.innerWidth < 480;
    const needsAddButtonInMenu = compactToolbar && (needsAddWidgetButton || needsTemplateToolboxButton);

    // Change Theme always lives in the menu.
    if (needsAddButtonInMenu || needsThemeButton || isCurrentTutorialStep('various-print-mode')) {
      setGridMenuOpen(true);
    }
  }, [tutorialStep]);

  useEffect(() => {
    const needsGridMenuButton =
      window.innerWidth < 480 && (
        isCurrentTutorialStep('various-vertical-view') ||
        isCurrentTutorialStep('various-timeline')
      );

    if (needsGridMenuButton) {
      setGridMenuOpen(true);
    }
  }, [tutorialStep]);

  const autoFitCharacterIdsRef = useRef(new Set<string>());
  useEffect(() => {
    if (!activeCharacterId || autoFitCharacterIdsRef.current.has(activeCharacterId)) return;
    if (initialFitComplete || viewLocked) return;

    if (activeSheetWidgets.length === 0) {
      completeInitialFit();
      autoFitCharacterIdsRef.current.add(activeCharacterId);
      return;
    }

    const timer = window.setTimeout(() => {
      if (!viewLockedRef.current) {
        handleFitAllWidgets();
        completeInitialFit();
        autoFitCharacterIdsRef.current.add(activeCharacterId);
      }
    }, 100);
    return () => window.clearTimeout(timer);
  }, [activeCharacterId, activeSheetId, activeSheetWidgets.length, completeInitialFit, handleFitAllWidgets, initialFitComplete, viewLocked]);

  // Apply character's theme when entering sheet, revert to default when leaving
  useEffect(() => {
    if (activeCharacter) {
      const themeId = activeCharacter.theme || 'default';
      // Check if it's a custom theme
      const customTheme = getCustomTheme(themeId);
      const communityTheme = getCachedGalleryTheme(themeId);
      if (customTheme) {
        applyCustomTheme(customTheme);
      } else if (communityTheme) {
        applyCustomTheme(communityTheme);
      } else {
        applyTheme(themeId);
      }
    }
    return () => {
      // Revert to default theme when component unmounts (going back to main menu)
      applyTheme('default');
    };
  }, [activeCharacter?.theme, activeCharacter?.id]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const addWidgetAtClientPoint = (type: WidgetType, clientX: number, clientY: number) => {
    const canvasRect = containerRef.current?.getBoundingClientRect();
    const viewportX = clientX - (canvasRect?.left ?? 0);
    const viewportY = clientY - (canvasRect?.top ?? 0);
    const x = snapWidgetCoordinate((viewportX - pan.x) / scale);
    const y = snapWidgetCoordinate((viewportY - pan.y) / scale);

    addWidget(type, x, y, undefined, 'exact');
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const type = e.dataTransfer.getData('widgetType') as WidgetType;
    if (type) addWidgetAtClientPoint(type, e.clientX, e.clientY);
  };

  const [canvasContextMenu, setCanvasContextMenu] = useState<{ x: number; y: number } | null>(null);
  const closeCanvasContextMenu = useCallback(() => setCanvasContextMenu(null), []);

  const handleCanvasContextMenu = (e: React.MouseEvent) => {
    if (mode === 'print') return;
    // Only the bare background; widgets and other layers handle their own menus.
    if (e.target !== e.currentTarget && e.target !== printAreaRef.current) return;
    e.preventDefault();
    setCanvasContextMenu({ x: e.clientX, y: e.clientY });
  };

  const registerVerticalWidget = useCallback((widgetId: string, element: HTMLDivElement | null) => {
    if (element) verticalWidgetRefs.current.set(widgetId, element);
    else verticalWidgetRefs.current.delete(widgetId);
  }, []);

  const captureVerticalWidgetRects = () => {
    previousVerticalRectsRef.current = new Map(
      Array.from(verticalWidgetRefs.current.entries()).map(([id, element]) => [id, element.getBoundingClientRect()])
    );
  };

  const updateVerticalDragPreview = (
    drag: NonNullable<typeof verticalDragRef.current>,
    targetIndex: number,
    targetColumn: number,
    scrollDeltaY: number,
  ) => {
    const previewOrder = drag.order.filter((id) => id !== drag.widgetId);
    previewOrder.splice(targetIndex, 0, drag.widgetId);
    const previewColumns = { ...listColumnAssignments, [drag.widgetId]: targetColumn };
    const getCurrentColumn = (widgetId: string) => Math.min(
      listColumnAssignments[widgetId] ?? 0,
      renderedListColumnCount - 1,
    );
    const getPreviewColumn = (widgetId: string) => Math.min(
      previewColumns[widgetId] ?? 0,
      renderedListColumnCount - 1,
    );
    const columnOrigins = new Map<number, { left: number; top: number }>();

    drag.order.forEach((widgetId, index) => {
      const rect = drag.slotRects[index];
      const column = getCurrentColumn(widgetId);
      const current = columnOrigins.get(column);
      if (!current || rect.top < current.top) {
        columnOrigins.set(column, { left: rect.left, top: rect.top });
      }
    });

    const nextTops = new Map(
      Array.from(columnOrigins.entries()).map(([column, origin]) => [column, origin.top - scrollDeltaY]),
    );
    const previewRects = new Map<string, { left: number; top: number }>();
    previewOrder.forEach((widgetId) => {
      const originalIndex = drag.order.indexOf(widgetId);
      const originalRect = drag.slotRects[originalIndex];
      const column = getPreviewColumn(widgetId);
      const origin = columnOrigins.get(column);
      const top = nextTops.get(column);
      if (!originalRect || !origin || top === undefined) return;
      previewRects.set(widgetId, { left: origin.left, top });
      nextTops.set(column, top + originalRect.height);
    });

    drag.order.forEach((widgetId, originalIndex) => {
      if (widgetId === drag.widgetId) return;
      const element = verticalWidgetRefs.current.get(widgetId);
      const originalRect = drag.slotRects[originalIndex];
      const previewRect = previewRects.get(widgetId);
      if (!element || !originalRect || !previewRect) return;

      const deltaX = previewRect.left - originalRect.left;
      const deltaY = previewRect.top - (originalRect.top - scrollDeltaY);
      if (Math.abs(deltaX) < 1 && Math.abs(deltaY) < 1) {
        element.classList.remove('vertical-widget-sort-item--preview-shift');
        element.style.removeProperty('transform');
        return;
      }

      element.classList.add('vertical-widget-sort-item--preview-shift');
      element.style.transform = `translate3d(${deltaX}px, ${deltaY}px, 0)`;
    });
  };

  const clearVerticalDragPreview = (drag: NonNullable<typeof verticalDragRef.current>) => {
    drag.order.forEach((id) => {
      const element = verticalWidgetRefs.current.get(id);
      element?.classList.remove('vertical-widget-sort-item--preview-shift');
      element?.style.removeProperty('transform');
    });
  };

  const finishVerticalDrag = (pointerId?: number, commit = true) => {
    const drag = verticalDragRef.current;
    if (pointerId !== undefined && drag?.pointerId !== pointerId) return;

    removeVerticalDragListenersRef.current?.();
    removeVerticalDragListenersRef.current = null;
    const shouldReorder = Boolean(
      commit && drag?.didMove && (
        drag.targetIndex !== drag.startIndex ||
        drag.targetColumn !== (listColumnAssignments[drag.widgetId] ?? 0)
      )
    );
    if (drag && shouldReorder) captureVerticalWidgetRects();
    if (drag) {
      drag.cardElement.classList.remove('vertical-widget-sort-item--dragging');
      clearVerticalDragPreview(drag);
    }
    if (drag && shouldReorder) {
      const nextListColumns = { ...listColumnAssignments, [drag.widgetId]: drag.targetColumn };
      reorderWidget(drag.widgetId, drag.targetIndex, nextListColumns);
    }
    verticalDragRef.current = null;
  };

  const handleVerticalDragMove = (event: PointerEvent) => {
    const drag = verticalDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;

    event.preventDefault();
    if (!drag.didMove) {
      drag.didMove = true;
      drag.cardElement.classList.add('vertical-widget-sort-item--dragging');
    }

    const scrollArea = verticalListScrollRef.current;
    if (scrollArea) {
      const bounds = scrollArea.getBoundingClientRect();
      const edgeSize = 72;
      if (event.clientY < bounds.top + edgeSize) scrollArea.scrollBy({ top: -14 });
      if (event.clientY > bounds.bottom - edgeSize) scrollArea.scrollBy({ top: 14 });
    }

    const scrollDeltaY = (scrollArea?.scrollTop ?? 0) - drag.startScrollTop;
    drag.cardElement.style.transform = `translate3d(${event.clientX - drag.startX}px, ${event.clientY - drag.startY + scrollDeltaY}px, 0) scale(1.018) rotate(0.2deg)`;

    const columnElements = Array.from(
      verticalListScrollRef.current?.querySelectorAll<HTMLElement>('[data-list-column]') ?? [],
    );
    const targetColumn = columnElements.find((element) => {
      const bounds = element.getBoundingClientRect();
      return event.clientX >= bounds.left && event.clientX <= bounds.right;
    })?.dataset.listColumn;
    const parsedTargetColumn = targetColumn === undefined ? null : Number(targetColumn);
    if (parsedTargetColumn === null || !Number.isFinite(parsedTargetColumn)) return;
    const targetIndexes = drag.order
      .map((widgetId, index) => ({ widgetId, index }))
      .filter(({ widgetId }) => widgetId !== drag.widgetId && listColumnAssignments[widgetId] === parsedTargetColumn);
    const draggedIndex = drag.order.indexOf(drag.widgetId);
    const targetBeforePointer = targetIndexes.find((candidate) => {
      const candidateRect = drag.slotRects[candidate.index];
      return event.clientY < candidateRect.top - scrollDeltaY + candidateRect.height / 2;
    });
    const targetIndex = targetBeforePointer
      ? targetBeforePointer.index - (draggedIndex < targetBeforePointer.index ? 1 : 0)
      : targetIndexes.length > 0
        ? targetIndexes[targetIndexes.length - 1].index + 1 - (draggedIndex < targetIndexes[targetIndexes.length - 1].index + 1 ? 1 : 0)
      : drag.order.length - 1;
    if (targetIndex === drag.targetIndex && parsedTargetColumn === drag.targetColumn) return;

    drag.targetIndex = targetIndex;
    drag.targetColumn = parsedTargetColumn;
    updateVerticalDragPreview(drag, targetIndex, parsedTargetColumn, scrollDeltaY);
  };

  const startVerticalDrag = (widgetId: string, event: React.PointerEvent<HTMLButtonElement>) => {
    if (activeSheetWidgets.length < 2 || event.button !== 0) return;
    const cardElement = verticalWidgetRefs.current.get(widgetId);
    if (!cardElement) return;
    const order = activeSheetWidgets.map((widget) => widget.id);
    const startIndex = order.indexOf(widgetId);
    const slotRects = order.map((id) => verticalWidgetRefs.current.get(id)?.getBoundingClientRect()).filter((rect): rect is DOMRect => Boolean(rect));
    if (startIndex < 0 || slotRects.length !== order.length) return;

    removeVerticalDragListenersRef.current?.();
    verticalDragRef.current = {
      widgetId,
      pointerId: event.pointerId,
      cardElement,
      startX: event.clientX,
      startY: event.clientY,
      startScrollTop: verticalListScrollRef.current?.scrollTop ?? 0,
      order,
      slotRects,
      startIndex,
      targetIndex: startIndex,
      targetColumn: listColumnAssignments[widgetId] ?? 0,
      didMove: false,
    };

    const handlePointerMove = (pointerEvent: PointerEvent) => handleVerticalDragMove(pointerEvent);
    const handlePointerUp = (pointerEvent: PointerEvent) => finishVerticalDrag(pointerEvent.pointerId);
    const handlePointerCancel = (pointerEvent: PointerEvent) => finishVerticalDrag(pointerEvent.pointerId, false);
    const handleWindowBlur = () => finishVerticalDrag(undefined, false);
    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('blur', handleWindowBlur);
    removeVerticalDragListenersRef.current = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('blur', handleWindowBlur);
    };

    event.currentTarget.focus({ preventScroll: true });
  };

  const handleVerticalReorderKey = (widgetId: string, event: React.KeyboardEvent<HTMLButtonElement>) => {
    const currentIndex = activeSheetWidgets.findIndex((widget) => widget.id === widgetId);
    const offset = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (currentIndex < 0 || offset === 0) return;

    // Label widgets are hidden in list view, so step over them.
    let nextIndex = currentIndex + offset;
    while (nextIndex > 0 && nextIndex < activeSheetWidgets.length - 1 && activeSheetWidgets[nextIndex].type === 'LABEL') nextIndex += offset;
    nextIndex = Math.max(0, Math.min(activeSheetWidgets.length - 1, nextIndex));
    if (nextIndex === currentIndex) return;
    event.preventDefault();
    event.stopPropagation();
    captureVerticalWidgetRects();
    reorderWidget(widgetId, nextIndex);
  };

  useEffect(() => () => removeVerticalDragListenersRef.current?.(), []);

  useLayoutEffect(() => {
    if (previousVerticalRectsRef.current.size === 0) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      previousVerticalRectsRef.current.clear();
      return;
    }

    verticalWidgetRefs.current.forEach((element, id) => {
      const previousRect = previousVerticalRectsRef.current.get(id);
      if (!previousRect) return;
      const nextRect = element.getBoundingClientRect();
      const deltaX = previousRect.left - nextRect.left;
      const deltaY = previousRect.top - nextRect.top;
      if (Math.abs(deltaX) < 1 && Math.abs(deltaY) < 1) return;

      element.getAnimations().forEach((animation) => animation.cancel());
      element.animate(
        [
          { transform: `translate(${deltaX}px, ${deltaY}px)` },
          { transform: 'translate(0, 0)' },
        ],
        { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    });

    previousVerticalRectsRef.current.clear();
  }, [activeCharacter]);

  const setAllVerticalWidgetsCollapsed = (collapsed: boolean) => {
    activeSheetWidgets.forEach((widget) => localStorage.setItem(`ucs:vertical-collapsed:${widget.id}`, String(collapsed)));
    window.dispatchEvent(new CustomEvent('vertical-collapse-all', { detail: collapsed }));
  };

  const handleExitToMenu = useCallback(() => {
    setTimelineOpen(false);
    cleanupTransientCharacters();
    selectCharacter(null);
    if (tutorialStep !== null) {
      exitTutorial();
    }
  }, [cleanupTransientCharacters, exitTutorial, selectCharacter, setTimelineOpen, tutorialStep]);

  const handleChoosePresetInstead = useCallback(() => {
    if (!activeCharacter) return;
    const characterIsBlank = activeCharacter.sheets.every((sheet) => sheet.widgets.length === 0);
    const canReplaceBlankCharacter = characterIsBlank && !transientCharacterIds.includes(activeCharacter.id);
    requestCharacterCreator({
      initialName: characterIsBlank ? activeCharacter.name : '',
      replaceCharacterId: canReplaceBlankCharacter ? activeCharacter.id : undefined,
    });
    handleExitToMenu();
  }, [activeCharacter, handleExitToMenu, requestCharacterCreator, transientCharacterIds]);

  if (!activeCharacter) return null;

  const renderedListColumnCount = wideListLayout && listColumns > 1
    ? Math.min(listColumns, Math.max(activeSheetWidgets.length, 1))
    : 1;
  const widgetsPerListColumn = Math.ceil(activeSheetWidgets.length / renderedListColumnCount);
  const hasStoredListColumns = activeSheetWidgets.some((widget) => widget.listColumn !== undefined);
  const listColumnForWidget = (widget: Widget, index: number) => {
    if (widget.listColumn !== undefined) return Math.min(widget.listColumn, renderedListColumnCount - 1);
    if (hasStoredListColumns) return 0;
    return Math.min(Math.floor(index / widgetsPerListColumn), renderedListColumnCount - 1);
  };
  const listColumnAssignments = Object.fromEntries(
    activeSheetWidgets.map((widget, index) => [widget.id, listColumnForWidget(widget, index)]),
  );
  const listWidgetColumns = Array.from({ length: renderedListColumnCount }, () => [] as Widget[]);
  activeSheetWidgets.forEach((widget) => {
    listWidgetColumns[listColumnAssignments[widget.id]].push(widget);
  });

  // Render list layout.
  if (mode === 'vertical') {
    return (
      <div className="vertical-mode-container theme-canvas w-full h-screen overflow-hidden relative bg-theme-background flex flex-col">
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
        />
        <ThemeSidebar
          collapsed={themeSidebarCollapsed}
          onToggle={() => setThemeSidebarCollapsed(!themeSidebarCollapsed)}
        />

        <SheetToolbar
          character={activeCharacter}
          switchableCharacters={switchableCharacters}
          onSelectCharacter={(characterId) => selectCharacter(characterId, 'character_switcher')}
          workspace={workspace}
          playLayout={playLayout}
          listColumns={listColumns}
          menuOpen={gridMenuOpen}
          onMenuOpenChange={setGridMenuOpen}
          onSelectLayout={handleSelectPlayLayout}
          onListColumnsChange={setListColumns}
          onPrintPreview={enterPrintMode}
          onExit={handleExitToMenu}
          onRenameCharacter={(name) => updateCharacterName(activeCharacter.id, name)}
          activeSheetName={activeCharacter.sheets.find((sheet) => sheet.id === activeCharacter.activeSheetId)?.name || 'Sheet'}
          sheetSwitcherOpen={sheetDropdownOpen}
          onToggleSheetSwitcher={() => setSheetDropdownOpen((open) => !open)}
          timelineOpen={timelineIsOpen}
          onToggleTimeline={toggleTimeline}
          automationsOpen={automationsIsOpen}
          onToggleAutomations={handleToggleAutomations}
          compendiumOpen={compendiumIsOpen}
          onToggleCompendium={handleToggleCompendium}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={undo}
          onRedo={redo}
          onAddWidget={() => handleOpenWidgetSidebar()}
          onChangeTheme={() => handleToggleThemeSidebar()}
          changeThemeLabel={themeSidebarCollapsed ? 'Change Theme' : 'Hide Themes'}
          onExpandAll={() => setAllVerticalWidgetsCollapsed(false)}
          onCollapseAll={() => setAllVerticalWidgetsCollapsed(true)}
          onSearch={() => setSheetSearchOpen(true)}
          attachmentControlsVisible={attachmentControlsVisible}
          onToggleAttachmentControls={() => setAttachmentControlsVisible((visible) => !visible)}
          listHighlighted={isCurrentTutorialStep('various-vertical-view')}
        />

        <SheetSearch
          open={sheetSearchOpen}
          query={sheetSearchQuery}
          results={sheetSearchResults}
          onOpenChange={setSheetSearchOpen}
          onQueryChange={setSheetSearchQuery}
          onSelect={handleSearchResult}
          showTrigger={false}
        />

        {sheetDropdownOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setSheetDropdownOpen(false)} />
            <div className="absolute right-2 top-12 z-50 max-h-[calc(100dvh-4rem)] w-[min(240px,calc(100vw-1rem))] overflow-y-auto overscroll-contain rounded-theme border-[length:var(--border-width)] border-theme-border bg-theme-paper py-1 shadow-theme animate-dropdown-in">
              <p className="px-3 pb-1 pt-1.5 font-body text-[10px] font-bold uppercase text-theme-muted">Sheets</p>
              {activeCharacter.sheets.map((sheet) => {
                const isActiveSheet = sheet.id === activeCharacter.activeSheetId;
                return (
                  <button
                    key={sheet.id}
                    type="button"
                    aria-current={isActiveSheet ? 'true' : undefined}
                    onClick={() => {
                      selectSheet(sheet.id);
                      setSheetDropdownOpen(false);
                    }}
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-body text-theme-ink transition-colors hover:bg-theme-accent hover:text-theme-paper ${isActiveSheet ? 'font-semibold' : ''}`}
                  >
                    <span className="min-w-0 flex-1 truncate">{sheet.name}</span>
                    {sheet.gmOnly && (
                      <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold uppercase text-amber-600 dark:text-amber-300">
                        GM
                      </span>
                    )}
                    {isActiveSheet && <CheckIcon className="h-4 w-4 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {/* Legacy header retained during toolbar migration. */}
        <div className="hidden bg-theme-paper border-b-[length:var(--border-width)] border-theme-border px-2 py-2 items-center gap-2 z-30 shrink-0">
          <ShareExportMenu
            character={activeCharacter}
            open={false}
            onOpenChange={setGridMenuOpen}
            onPrintPreview={enterPrintMode}
            onExit={handleExitToMenu}
            workspace={workspace}
            playLayout={playLayout}
            onSelectLayout={handleSelectPlayLayout}
            timelineOpen={timelineIsOpen}
            onToggleTimeline={toggleTimeline}
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={undo}
            onRedo={redo}
            onAddWidget={() => handleOpenWidgetSidebar()}
            onChangeTheme={() => handleToggleThemeSidebar()}
            changeThemeLabel={themeSidebarCollapsed ? 'Change Theme' : 'Hide Themes'}
            onExpandAll={() => setAllVerticalWidgetsCollapsed(false)}
            onCollapseAll={() => setAllVerticalWidgetsCollapsed(true)}
            attachmentControlsVisible={attachmentControlsVisible}
            onToggleAttachmentControls={() => setAttachmentControlsVisible((visible) => !visible)}
          />
          <WorkspaceToggleGroup
            playLayout={playLayout}
            onCanvas={() => handleSelectPlayLayout('canvas')}
            onList={() => handleSelectPlayLayout('list')}
            listHighlighted={isCurrentTutorialStep('various-vertical-view')}
            layoutClassName="min-[720px]:flex"
          />
          <Tooltip content="Open widget panel" placement="below">
            <button
              type="button"
              data-tutorial="add-widget-button"
              onClick={() => handleOpenWidgetSidebar()}
              className="hidden min-[380px]:block w-[72px] h-8 shrink-0 bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-button text-theme-ink text-xs font-body hover:bg-theme-accent hover:text-theme-paper transition-colors"
            >
              Add
            </button>
          </Tooltip>
          <Tooltip content={themeSidebarCollapsed ? 'Open theme panel' : 'Close theme panel'} placement="below">
            <button
              type="button"
              data-tutorial="theme-button"
              onClick={() => handleToggleThemeSidebar()}
              className={`hidden min-[1200px]:block w-[72px] h-8 shrink-0 bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-button text-theme-ink text-xs font-body hover:bg-theme-accent hover:text-theme-paper transition-colors ${isCurrentTutorialStep(THEME_TUTORIAL_START_ID) ? 'ring-4 ring-blue-500 ring-offset-2' : ''}`}
            >
              Theme
            </button>
          </Tooltip>
          <CharacterNameControl
            name={activeCharacter.name}
            editable
            onSave={(name) => updateCharacterName(activeCharacter.id, name)}
            className="hidden absolute left-1/2 -translate-x-1/2 text-center min-[900px]:block w-[120px] min-[960px]:w-[160px] min-[1100px]:w-[240px]"
          />
          <div className="flex-1 min-w-0" />

          <div className="hidden min-[480px]:flex items-center gap-2 shrink-0">
            <UndoRedoControls canUndo={canUndo} canRedo={canRedo} onUndo={undo} onRedo={redo} />
            {workspace === 'play' && (
              <Tooltip content="Open event timeline" placement="below">
                <button
                  onClick={toggleTimeline}
                  aria-controls="timeline-panel"
                  aria-expanded={timelineIsOpen}
                  aria-pressed={timelineIsOpen}
                  className={`hidden min-[560px]:flex w-20 h-8 items-center justify-center border-[length:var(--border-width)] border-theme-border rounded-button text-xs font-body transition-colors ${timelineIsOpen ? 'bg-theme-accent text-theme-paper' : 'bg-theme-background text-theme-ink hover:bg-theme-accent hover:text-theme-paper'}`}
                >
                  Timeline
                </button>
              </Tooltip>
            )}
          </div>
          <div className="hidden min-[800px]:flex items-center gap-1 shrink-0">
            <Tooltip content="Collapse all widgets" placement="below">
              <button
                type="button"
                onClick={() => setAllVerticalWidgetsCollapsed(true)}
                aria-label="Collapse all widgets"
                className="w-8 h-8 flex items-center justify-center bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-button text-theme-ink hover:bg-theme-accent hover:text-theme-paper transition-colors"
              >
                <ChevronUpIcon className="w-4 h-4" />
              </button>
            </Tooltip>
            <Tooltip content="Expand all widgets" placement="below">
              <button
                type="button"
                onClick={() => setAllVerticalWidgetsCollapsed(false)}
                aria-label="Expand all widgets"
                className="w-8 h-8 flex items-center justify-center bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-button text-theme-ink hover:bg-theme-accent hover:text-theme-paper transition-colors"
              >
                <ChevronDownIcon className="w-4 h-4" />
              </button>
            </Tooltip>
          </div>
          <div className="relative shrink-0">
            <Tooltip content="Switch sheet" placement="left">
              <button
                onClick={() => setSheetDropdownOpen(!sheetDropdownOpen)}
                className="h-8 bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-theme px-3 flex items-center gap-1 text-xs font-body hover:bg-theme-accent/10 transition-colors"
              >
                <span className="text-theme-ink truncate max-w-[60px]">
                  {activeCharacter.sheets.find(s => s.id === activeCharacter.activeSheetId)?.name || 'Sheet'}
                </span>
                <ChevronDownIcon className="w-3 h-3 text-theme-muted" />
              </button>
            </Tooltip>

            {sheetDropdownOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setSheetDropdownOpen(false)}
                />
                <div className="absolute top-full right-0 mt-1 bg-theme-paper border-[length:var(--border-width)] border-theme-border shadow-theme rounded-theme overflow-hidden z-50 min-w-[120px] animate-dropdown-in">
                  {activeCharacter.sheets.map((sheet) => (
                    <button
                      key={sheet.id}
                      onClick={() => {
                        selectSheet(sheet.id);
                        setSheetDropdownOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-xs text-left font-body transition-colors ${
                        sheet.id === activeCharacter.activeSheetId
                          ? 'bg-theme-accent text-theme-paper'
                          : 'text-theme-ink hover:bg-theme-accent/20'
                      }`}
                    >
                      {sheet.name}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Vertical Mode Container - scrollable */}
        <div ref={verticalListScrollRef} className="flex-1 overflow-y-auto">
          <div className="w-full px-3 pt-3 pb-24 sm:px-5">
            {/* Widgets in vertical layout */}
            <div
              className={renderedListColumnCount > 1 ? 'mx-auto grid w-full gap-x-5' : undefined}
              style={renderedListColumnCount > 1 ? {
                gridTemplateColumns: `repeat(${renderedListColumnCount}, minmax(0, 1fr))`,
                maxWidth: `calc(${renderedListColumnCount} * 42rem + ${renderedListColumnCount - 1} * 1.25rem)`,
              } : undefined}
            >
              {listWidgetColumns.map((columnWidgets, columnIndex) => (
                <div key={columnIndex} data-list-column={columnIndex} className="min-h-12 min-w-0">
                  {columnWidgets.map((widget) => {
                    const index = activeSheetWidgets.findIndex((item) => item.id === widget.id);
                    return (
                      <VerticalWidget
                        key={widget.id}
                        widget={widget}
                        index={index}
                        totalWidgets={activeSheetWidgets.length}
                        registerElement={registerVerticalWidget}
                        onDragStart={startVerticalDrag}
                        onReorderKey={handleVerticalReorderKey}
                        searchRevealKey={searchReveal?.widgetId === widget.id ? searchReveal.key : undefined}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
            
            {activeSheetWidgets.length === 0 && (
              <div className="text-center text-theme-muted py-12">
                <p className="font-body">No widgets on this sheet</p>
                <button
                  type="button"
                  onClick={() => handleOpenWidgetSidebar()}
                  className="widget-control widget-control--primary mt-3 px-3 py-1.5 text-sm"
                >
                  Add widget
                </button>
              </div>
            )}
          </div>
        </div>

        <CardDeckLayer pan={{ x: 0, y: 0 }} scale={1} />

        {/* Timeline Sidebar */}
        {workspace === 'play' && <TimelineSidebar />}
        {automationsIsOpen && <AutomationsPanel onRevealWidget={revealWidget} />}
        {compendiumIsOpen && <CompendiumPanel />}
        <EventEditorHost />
        {workspace === 'play' && <TimelineToasts />}

        {/* Tutorial Bubble */}
        {tutorialActiveOnPage && <TutorialBubble darkMode={darkMode} />}
      </div>
    );
  }

  // Render Grid Mode (Edit, Play, or Print)
  return (
    <div ref={containerRef} className="canvas-workspace theme-canvas w-full overflow-hidden relative bg-theme-background">
      {mode !== 'print' && (
        <Sidebar 
          collapsed={sidebarCollapsed} 
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
          viewport={containerRef.current ? { pan, scale, width: containerRef.current.clientWidth, height: containerRef.current.clientHeight } : undefined}
        />
      )}
      
      {/* Theme Sidebar */}
      {mode !== 'print' && (
        <ThemeSidebar
          collapsed={themeSidebarCollapsed}
          onToggle={() => setThemeSidebarCollapsed(!themeSidebarCollapsed)}
        />
      )}
      
      {/* Canvas Container - touch events handled globally */}
      <div 
        className={`canvas-touch-surface absolute inset-0 ${isPanning || isTouchPanning.current ? 'cursor-grabbing' : viewLocked || editingWidgetId ? 'cursor-default' : 'cursor-grab'} ${isPinching ? 'pinch-active' : ''}`}
        onMouseDownCapture={handleMouseDown}
        onClickCapture={handleMouseClickCapture}
        onWheel={handleWheel}
        onDragOver={mode !== 'print' ? handleDragOver : undefined}
        onDrop={mode !== 'print' ? handleDrop : undefined}
        onContextMenu={handleCanvasContextMenu}
      >
        {mode !== 'print' && activeSheetWidgets.length === 0 && (
          <div className="absolute inset-0 z-10 flex items-center justify-center p-6 pointer-events-none">
            <div className="pointer-events-auto flex flex-col items-center gap-3 text-center">
              <p className="font-heading text-sm font-bold text-theme-ink">Empty sheet</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(false)}
                  className="h-9 px-3 bg-theme-accent text-theme-paper rounded-button font-body font-semibold text-sm hover:bg-theme-accent-hover transition-colors"
                >
                  Add widget
                </button>
                <button
                  type="button"
                  onClick={handleChoosePresetInstead}
                  className="h-9 px-3 bg-theme-background text-theme-ink border-[length:var(--border-width)] border-theme-border rounded-button font-body font-semibold text-sm hover:bg-theme-accent/10 transition-colors"
                >
                  {activeCharacter.sheets.every((sheet) => sheet.widgets.length === 0)
                    ? 'Use preset'
                    : 'New from preset'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Transformed Content */}
        <div 
          ref={printAreaRef}
          className={`absolute top-0 left-0 w-full h-full origin-top-left print-canvas-content ${isPanning ? 'camera-gesture-active' : ''} ${mode === 'print' ? 'pointer-events-auto' : ''}`}
          style={{ 
            transform: getCameraTransform(pan, scale),
            '--camera-scale': scale,
            // Widgets render at probe sizes while auto stack measures them.
            opacity: isAutoStacking ? 0 : undefined,
          } as CSSProperties}
        >
          {/* Shadow Layer - rendered below all widgets (respect shadowsDisabled in print mode) */}
          {!(mode === 'print' && shadowsDisabled) && (
            <WidgetShadows 
              widgets={activeSheetWidgets} 
              scale={scale}
            />
          )}

            <GroupChrome widgets={activeSheetWidgets} scale={scale} />

          {/* Widgets */}
          {activeSheetWidgets.map(widget => (
            <DraggableWidget 
              key={widget.id} 
              widget={widget} 
              scale={scale}
              dragCamera={dragCamera}
              isSearchTarget={searchReveal?.widgetId === widget.id}
            />
          ))}

          <CardDeckLayer pan={pan} scale={scale} zIndex={cardDeckLayerZIndex} />

          {mode !== 'print' && activeSheetId && <LiveCursors sheetId={activeSheetId} />}

          {/* Attachment buttons for the selected widget */}
          {mode !== 'print' && attachmentControlsVisible && !layoutLocked && (
            <AttachmentButtons 
              widgets={activeSheetWidgets} 
              scale={scale}
            />
          )}
          
          {/* Print Area Overlay - in print mode, or read-only on the canvas when showInEditMode is on */}
          {(mode === 'print' || (showInEditMode && printArea)) && (
            <PrintAreaOverlay 
              scale={scale}
              pan={pan}
              readOnly={mode !== 'print'}
            />
          )}
        </div>
      </div>

      {canvasContextMenu && mode !== 'print' && (
        <CanvasContextMenu
          x={canvasContextMenu.x}
          y={canvasContextMenu.y}
          onClose={closeCanvasContextMenu}
          onSelect={(type) => {
            addWidgetAtClientPoint(type, canvasContextMenu.x, canvasContextMenu.y);
            closeCanvasContextMenu();
          }}
        />
      )}

      {/* Print Mode Header */}
      {mode === 'print' && (
        <PrintToolbar
          menuOpen={printMenuOpen}
          onMenuOpenChange={setPrintMenuOpen}
          onBack={() => exitPrintMode()}
          onExit={() => {
            resetPrintSettings();
            handleExitToMenu();
          }}
          onOpenCanvas={() => exitPrintMode('play')}
          onPrint={handlePrint}
          printerFriendly={printerFriendly}
          onTogglePrinterFriendly={() => setPrinterFriendly(!printerFriendly)}
          bordersDisabled={bordersDisabled}
          onToggleBorders={() => setBordersDisabled(!bordersDisabled)}
          paperFormat={paperFormat}
          isLandscape={isLandscape}
          onPaperFormatChange={handlePaperFormatChange}
          showInEditMode={showInEditMode}
          onToggleShowInEditMode={() => setShowInEditMode(!showInEditMode)}
        />
      )}

      {/* Legacy print header retained during toolbar migration. */}
      {mode === 'print' && (
        <div className="hidden absolute top-0 left-0 right-0 bg-theme-paper border-b-[length:var(--border-width)] border-theme-border px-2 py-2 items-center gap-2 z-30">
          {/* Menu button - only on narrow screens */}
          <button
            onClick={() => setPrintMenuOpen(!printMenuOpen)}
            aria-label="Menu"
            className="sm:hidden w-8 h-8 flex items-center justify-center bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-button text-theme-ink shrink-0 hover:bg-theme-accent hover:text-theme-paper transition-colors"
          >
            <MenuIcon className="w-4 h-4" />
          </button>

          {/* Wide screen: inline buttons */}
          <div className="hidden sm:flex items-center gap-1 shrink-0">
            {/* Exit button */}
            <Tooltip content="Exit to character select" placement="below">
              <button
                onClick={() => {
                  resetPrintSettings();
                  handleExitToMenu();
                }}
                className="px-3 h-8 bg-theme-background border-[length:var(--border-width)] border-red-400 rounded-button text-red-500 text-xs font-body hover:bg-red-500 hover:text-white hover:border-red-500 transition-colors"
              >
                Exit
              </button>
            </Tooltip>
            
            {/* Return to the canvas */}
            <Tooltip content="Exit print preview and return to the canvas" placement="below">
              <button
                onClick={() => exitPrintMode('play')}
                className="px-3 h-8 bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-button text-theme-ink text-xs font-body hover:bg-theme-accent hover:text-theme-paper transition-colors"
              >
                Canvas
              </button>
            </Tooltip>

            <div className="w-px h-6 bg-theme-border" />

            <Tooltip content="Use printer-friendly colors (black &amp; white)" placement="below">
              <button
                onClick={() => setPrinterFriendly(!printerFriendly)}
                className={`px-3 h-8 border-[length:var(--border-width)] border-theme-border rounded-button text-xs font-body transition-colors ${
                  printerFriendly
                    ? 'bg-theme-accent text-theme-paper'
                    : 'bg-theme-background text-theme-ink hover:bg-theme-accent hover:text-theme-paper'
                }`}
              >
                Printer Friendly Theme
              </button>
            </Tooltip>
            <Tooltip content="Hide widget borders" placement="below">
              <button
                onClick={() => setBordersDisabled(!bordersDisabled)}
                className={`px-3 h-8 border-[length:var(--border-width)] border-theme-border rounded-button text-xs font-body transition-colors ${
                  bordersDisabled
                    ? 'bg-theme-accent text-theme-paper'
                    : 'bg-theme-background text-theme-ink hover:bg-theme-accent hover:text-theme-paper'
                }`}
              >
                No Borders
              </button>
            </Tooltip>
            {/* Paper Format dropdown */}
            <div className="relative" ref={paperFormatDropdownRef}>
              <Tooltip content="Force print area to a paper aspect ratio" placement="below">
                <button
                  onClick={() => setPaperFormatDropdownOpen(!paperFormatDropdownOpen)}
                  className={`px-3 h-8 border-[length:var(--border-width)] border-theme-border rounded-button text-xs font-body transition-colors flex items-center gap-1 ${
                    paperFormat !== 'none'
                      ? 'bg-theme-accent text-theme-paper'
                      : 'bg-theme-background text-theme-ink hover:bg-theme-accent hover:text-theme-paper'
                  }`}
                >
                  Paper Format{paperFormat !== 'none' ? `: ${paperFormat === 'a4' ? 'A4' : 'Letter'} ${isLandscape ? 'Landscape' : 'Portrait'}` : ''}
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3">
                    <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
                  </svg>
                </button>
              </Tooltip>
              {paperFormatDropdownOpen && (
                <div className="absolute top-full left-0 mt-1 bg-theme-paper border-[length:var(--border-width)] border-theme-border rounded-theme shadow-theme z-50 overflow-hidden min-w-[140px] animate-dropdown-in">
                  {([
                    ['none', false, 'None'],
                    ['a4', false, 'A4 Portrait'],
                    ['a4', true, 'A4 Landscape'],
                    ['letter', false, 'Letter Portrait'],
                    ['letter', true, 'Letter Landscape'],
                  ] as [PaperFormat, boolean, string][]).map(([fmt, land, label]) => {
                    const isActive = paperFormat === fmt && (fmt === 'none' || isLandscape === land);
                    return (
                      <button
                        key={label}
                        onClick={() => {
                          handlePaperFormatChange(fmt, land);
                          setPaperFormatDropdownOpen(false);
                        }}
                        className={`w-full px-4 py-2 text-sm text-left font-body transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-theme-accent text-theme-paper'
                            : 'text-theme-ink hover:bg-theme-accent hover:text-theme-paper'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {/* Show print area on the canvas */}
            <Tooltip content="Also show the print area rectangle on the sheet" placement="below">
              <button
                onClick={() => setShowInEditMode(!showInEditMode)}
                className={`px-3 h-8 border-[length:var(--border-width)] border-theme-border rounded-button text-xs font-body transition-colors ${
                  showInEditMode
                    ? 'bg-theme-accent text-theme-paper'
                    : 'bg-theme-background text-theme-ink hover:bg-theme-accent hover:text-theme-paper'
                }`}
              >
                Show print area on sheet
              </button>
            </Tooltip>
          </div>
          
          {/* Spacer */}
          <div className="flex-1" />
          
          {/* Print button */}
          <button
            onClick={handlePrint}
            className="px-4 h-8 bg-blue-500 text-white border-[length:var(--border-width)] border-blue-600 rounded-button text-xs font-body hover:bg-blue-600 transition-colors flex items-center gap-2"
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4">
              <polyline points="6 9 6 2 18 2 18 9"/>
              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/>
              <rect x="6" y="14" width="12" height="8"/>
            </svg>
            Print
          </button>
        </div>
      )}

      {/* Print Mode Mobile Menu Dropdown */}
      {false && printMenuOpen && mode === 'print' && (
        <div className="sm:hidden absolute top-12 left-2 bg-theme-paper border-[length:var(--border-width)] border-theme-border rounded-theme shadow-theme z-40 overflow-hidden animate-dropdown-in">
          <button
            onClick={() => {
              resetPrintSettings();
              handleExitToMenu();
              setPrintMenuOpen(false);
            }}
            className="w-full px-4 py-2.5 text-sm text-left font-body text-red-500 hover:bg-red-500 hover:text-white transition-colors whitespace-nowrap"
          >
            Exit
          </button>
          <div className="border-t border-theme-border" />
          <button
            onClick={() => {
              exitPrintMode('play');
              setPrintMenuOpen(false);
            }}
            className="w-full px-4 py-2.5 text-sm text-left font-body text-theme-ink hover:bg-theme-accent hover:text-theme-paper transition-colors whitespace-nowrap"
          >
            Canvas
          </button>
          <div className="border-t border-theme-border" />
          <button
            onClick={() => {
              setPrinterFriendly(!printerFriendly);
              setPrintMenuOpen(false);
            }}
            className={`w-full px-4 py-2.5 text-sm text-left font-body transition-colors whitespace-nowrap flex items-center justify-between gap-3 ${
              printerFriendly 
                ? 'bg-theme-accent text-theme-paper' 
                : 'text-theme-ink hover:bg-theme-accent hover:text-theme-paper'
            }`}
          >
            Printer Friendly Theme {printerFriendly && <CheckIcon className="w-3.5 h-3.5 shrink-0" />}
          </button>
          <button
            onClick={() => {
              setBordersDisabled(!bordersDisabled);
              setPrintMenuOpen(false);
            }}
            className={`w-full px-4 py-2.5 text-sm text-left font-body transition-colors whitespace-nowrap flex items-center justify-between gap-3 ${
              bordersDisabled 
                ? 'bg-theme-accent text-theme-paper' 
                : 'text-theme-ink hover:bg-theme-accent hover:text-theme-paper'
            }`}
          >
            No Borders {bordersDisabled && <CheckIcon className="w-3.5 h-3.5 shrink-0" />}
          </button>
          <div className="border-t border-theme-border" />
          <div className="px-4 py-1.5 text-xs font-body text-theme-ink opacity-60">Paper Format</div>
          {([
            ['none', false, 'None'],
            ['a4', false, 'A4 Portrait'],
            ['a4', true, 'A4 Landscape'],
            ['letter', false, 'Letter Portrait'],
            ['letter', true, 'Letter Landscape'],
          ] as [PaperFormat, boolean, string][]).map(([fmt, land, label]) => {
            const isActive = paperFormat === fmt && (fmt === 'none' || isLandscape === land);
            return (
              <button
                key={label}
                onClick={() => {
                  handlePaperFormatChange(fmt, land);
                  setPrintMenuOpen(false);
                }}
                className={`w-full px-4 py-2.5 text-sm text-left font-body transition-colors whitespace-nowrap flex items-center justify-between gap-3 ${
                  isActive
                    ? 'bg-theme-accent text-theme-paper'
                    : 'text-theme-ink hover:bg-theme-accent hover:text-theme-paper'
                }`}
              >
                {label} {isActive && <CheckIcon className="w-3.5 h-3.5 shrink-0" />}
              </button>
            );
          })}
          <div className="border-t border-theme-border" />
          <button
            onClick={() => {
              setShowInEditMode(!showInEditMode);
              setPrintMenuOpen(false);
            }}
            className={`w-full px-4 py-2.5 text-sm text-left font-body transition-colors whitespace-nowrap flex items-center justify-between gap-3 ${
              showInEditMode
                ? 'bg-theme-accent text-theme-paper'
                : 'text-theme-ink hover:bg-theme-accent hover:text-theme-paper'
            }`}
          >
            Show print area on sheet {showInEditMode && <CheckIcon className="w-3.5 h-3.5 shrink-0" />}
          </button>
        </div>
      )}

      {/* Canvas toolbar (hidden in print mode) */}
      {mode !== 'print' && (
      <SheetToolbar
        overlay
        character={activeCharacter}
        switchableCharacters={switchableCharacters}
        onSelectCharacter={(characterId) => selectCharacter(characterId, 'character_switcher')}
        workspace={workspace}
        playLayout={playLayout}
        listColumns={listColumns}
        menuOpen={gridMenuOpen}
        onMenuOpenChange={setGridMenuOpen}
        onSelectLayout={handleSelectPlayLayout}
        onListColumnsChange={setListColumns}
        onPrintPreview={() => {
          enterPrintMode();
          if (isCurrentTutorialStep('various-print-mode')) advanceTutorial();
        }}
        onExit={handleExitToMenu}
        onRenameCharacter={(name) => updateCharacterName(activeCharacter.id, name)}
        activeSheetName={activeCharacter.sheets.find((sheet) => sheet.id === activeCharacter.activeSheetId)?.name || 'Sheet'}
        sheetSwitcherOpen={sheetDropdownOpen}
        onToggleSheetSwitcher={() => {
          setSheetDropdownOpen((open) => !open);
          if (isCurrentTutorialStep('various-add-sheets')) advanceTutorial();
        }}
        timelineOpen={timelineIsOpen}
        onToggleTimeline={() => {
          if (isCurrentTutorialStep('various-timeline')) {
            setTimelineOpen(true);
            advanceTutorial();
          } else {
            toggleTimeline();
          }
        }}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        onAddWidget={() => handleOpenWidgetSidebar()}
        onChangeTheme={() => handleToggleThemeSidebar()}
        changeThemeLabel={themeSidebarCollapsed ? 'Change Theme' : 'Hide Themes'}
        onAutoStack={() => setShowAutoStackDialog(true)}
        onSearch={() => setSheetSearchOpen(true)}
        automationsOpen={automationsIsOpen}
        onToggleAutomations={handleToggleAutomations}
        compendiumOpen={compendiumIsOpen}
        onToggleCompendium={handleToggleCompendium}
        attachmentControlsVisible={attachmentControlsVisible}
        onToggleAttachmentControls={() => setAttachmentControlsVisible((visible) => !visible)}
        listHighlighted={isCurrentTutorialStep('various-vertical-view')}
      />
      )}

      {mode !== 'print' && (
        <SheetSearch
          open={sheetSearchOpen}
          query={sheetSearchQuery}
          results={sheetSearchResults}
          onOpenChange={setSheetSearchOpen}
          onQueryChange={setSheetSearchQuery}
          onSelect={handleSearchResult}
          showTrigger={false}
        />
      )}

      {/* Legacy canvas header retained during toolbar migration. */}
      {mode !== 'print' && (
      <div className="hidden absolute top-0 left-0 right-0 bg-theme-paper border-b-[length:var(--border-width)] border-theme-border px-2 py-2 items-center gap-2 z-30 relative">
        <ShareExportMenu
          character={activeCharacter}
          open={false}
          onOpenChange={setGridMenuOpen}
          onPrintPreview={() => {
            enterPrintMode();
            if (isCurrentTutorialStep('various-print-mode')) {
              advanceTutorial();
            }
          }}
          onExit={handleExitToMenu}
          workspace={workspace}
          playLayout={playLayout}
          onSelectLayout={handleSelectPlayLayout}
          timelineOpen={timelineIsOpen}
          onToggleTimeline={() => {
            if (isCurrentTutorialStep('various-timeline')) {
              setTimelineOpen(true);
              advanceTutorial();
            } else {
              toggleTimeline();
            }
          }}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={undo}
          onRedo={redo}
          onAddWidget={() => handleOpenWidgetSidebar()}
          onChangeTheme={() => handleToggleThemeSidebar()}
          changeThemeLabel={themeSidebarCollapsed ? 'Change Theme' : 'Hide Themes'}
          onAutoStack={() => setShowAutoStackDialog(true)}
          attachmentControlsVisible={attachmentControlsVisible}
          onToggleAttachmentControls={() => setAttachmentControlsVisible((visible) => !visible)}
        />
        <WorkspaceToggleGroup
          playLayout={playLayout}
          onCanvas={() => handleSelectPlayLayout('canvas')}
          onList={() => handleSelectPlayLayout('list')}
          listHighlighted={isCurrentTutorialStep('various-vertical-view')}
        />
        <Tooltip content="Open widget panel" placement="below">
          <button
            type="button"
            data-tutorial="add-widget-button"
            onClick={() => handleOpenWidgetSidebar()}
            className="hidden min-[320px]:block w-[72px] h-8 shrink-0 bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-button text-theme-ink text-xs font-body hover:bg-theme-accent hover:text-theme-paper transition-colors"
          >
            Add
          </button>
        </Tooltip>
        <Tooltip content={themeSidebarCollapsed ? 'Open theme panel' : 'Close theme panel'} placement="below">
          <button
            type="button"
            data-tutorial="theme-button"
            onClick={() => handleToggleThemeSidebar()}
            className={`hidden min-[640px]:block min-[720px]:hidden min-[1200px]:block w-[72px] h-8 shrink-0 bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-button text-theme-ink text-xs font-body hover:bg-theme-accent hover:text-theme-paper transition-colors ${isCurrentTutorialStep(THEME_TUTORIAL_START_ID) ? 'ring-4 ring-blue-500 ring-offset-2' : ''}`}
          >
            Theme
          </button>
        </Tooltip>
        <CharacterNameControl
          name={activeCharacter.name}
          editable
          onSave={(name) => updateCharacterName(activeCharacter.id, name)}
          className="hidden absolute left-1/2 -translate-x-1/2 text-center min-[900px]:block w-[120px] min-[960px]:w-[160px] min-[1100px]:w-[240px]"
        />
        <div className="flex-1 min-w-0" />

        <div className="hidden min-[480px]:flex items-center gap-2 shrink-0">
          <UndoRedoControls canUndo={canUndo} canRedo={canRedo} onUndo={undo} onRedo={redo} />
          {workspace === 'play' && (
            <Tooltip content="Open event timeline" placement="below">
              <button
                data-tutorial="timeline-button"
                onClick={() => {
                  if (isCurrentTutorialStep('various-timeline')) {
                    setTimelineOpen(true);
                    advanceTutorial();
                  } else {
                    toggleTimeline();
                  }
                }}
                aria-controls="timeline-panel"
                aria-expanded={timelineIsOpen}
                aria-pressed={timelineIsOpen}
                className={`hidden min-[560px]:block w-20 h-8 border-[length:var(--border-width)] border-theme-border rounded-button text-xs font-body transition-colors ${timelineIsOpen ? 'bg-theme-accent text-theme-paper' : 'bg-theme-background text-theme-ink hover:bg-theme-accent hover:text-theme-paper'} ${isCurrentTutorialStep('various-timeline') ? 'outline outline-4 outline-blue-500 outline-offset-2' : ''}`}
              >
                Timeline
              </button>
            </Tooltip>
          )}
        </div>
        <div className="relative shrink-0">
            <Tooltip content="Switch sheet" placement="left">
              <button
                data-tutorial="sheet-selector"
                onClick={() => {
                  setSheetDropdownOpen(!sheetDropdownOpen);
                  if (isCurrentTutorialStep('various-add-sheets')) {
                    advanceTutorial();
                  }
                }}
                className={`h-8 bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-theme px-3 flex items-center gap-1 text-xs font-body hover:bg-theme-accent/10 transition-colors ${isCurrentTutorialStep('various-add-sheets') ? 'outline outline-4 outline-blue-500 outline-offset-2' : ''}`}
              >
                <span className="text-theme-ink truncate max-w-[60px]">
                  {activeCharacter.sheets.find((sheet) => sheet.id === activeCharacter.activeSheetId)?.name || 'Sheet'}
                </span>
                <ChevronDownIcon className="w-3 h-3 text-theme-muted" />
              </button>
            </Tooltip>
        </div>

      </div>
      )}

      {/* Sheet dropdown (shared with header) */}
      {sheetDropdownOpen && (
        <>
          <div 
            className="fixed inset-0 z-40" 
            onClick={() => setSheetDropdownOpen(false)}
          />
          <div className="absolute top-12 right-2 z-50 w-[min(240px,calc(100vw-1rem))] rounded-theme border-[length:var(--border-width)] border-theme-border bg-theme-paper py-1 shadow-theme animate-dropdown-in">
            <p className="px-3 pb-1 pt-1.5 font-body text-[10px] font-bold uppercase text-theme-muted">Sheets</p>
            <div className="sheet-dropdown-scroll max-h-[min(20rem,calc(100dvh-10rem))] overflow-y-auto overscroll-contain">
            {activeCharacter.sheets.map((sheet) => {
              const isActiveSheet = sheet.id === activeCharacter.activeSheetId;
              const canManage = mode !== 'print';
              return (
              <div
                key={sheet.id}
                ref={(element) => setSheetRowRef(sheet.id, element)}
                className={`pointer-sort-row group relative flex items-center text-theme-ink transition-colors ${editingSheetId === sheet.id ? '' : 'hover:bg-theme-accent hover:text-theme-paper'}`}
              >
                {canManage && editingSheetId !== sheet.id && (
                  <button
                    type="button"
                    onPointerDown={(event) => startSheetDrag(sheet.id, event)}
                    onKeyDown={(event) => handleSheetReorderKey(sheet.id, event)}
                    disabled={activeCharacter.sheets.length < 2}
                    aria-label={`Reorder ${sheet.name}`}
                    title="Drag to reorder. Arrow keys also work."
                    className="flex h-9 w-6 flex-shrink-0 cursor-grab touch-none select-none items-center justify-center opacity-40 group-hover:opacity-100 active:cursor-grabbing disabled:invisible"
                  >
                    <GripVerticalIcon className="h-3.5 w-3.5" />
                  </button>
                )}
                {editingSheetId === sheet.id ? (
                  <input
                    type="text"
                    value={editedSheetName}
                    aria-label="Sheet name"
                    onChange={(e) => setEditedSheetName(e.target.value)}
                    onBlur={() => {
                      if (editedSheetName.trim()) {
                        renameSheet(sheet.id, editedSheetName.trim());
                      }
                      setEditingSheetId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        if (editedSheetName.trim()) {
                          renameSheet(sheet.id, editedSheetName.trim());
                        }
                        setEditingSheetId(null);
                      } else if (e.key === 'Escape') {
                        setEditingSheetId(null);
                      }
                    }}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    className="mx-2 my-1 h-8 min-w-0 flex-1 rounded-button border border-theme-accent bg-theme-paper px-2 text-sm text-theme-ink font-body outline-none"
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      aria-current={isActiveSheet ? 'true' : undefined}
                      onClick={() => {
                        selectSheet(sheet.id);
                        setSheetDropdownOpen(false);
                      }}
                      className={`flex h-9 min-w-0 flex-1 items-center gap-2 pr-3 text-left text-sm font-body focus:outline-none ${canManage ? '' : 'pl-3'} ${isActiveSheet ? 'font-semibold' : ''}`}
                    >
                      <span className="min-w-0 flex-1 truncate">{sheet.name}</span>
                      {sheet.gmOnly && (
                        <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold uppercase text-amber-600 dark:text-amber-300" title="Hidden from guests in live sessions">
                          GM
                        </span>
                      )}
                      {isActiveSheet && <CheckIcon className="h-4 w-4 shrink-0" />}
                    </button>
                    {canManage && (
                      <span className="absolute inset-y-0 right-0 flex items-center gap-0.5 bg-theme-accent pl-2 pr-1 text-theme-paper opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:bg-transparent [@media(hover:none)]:pl-0 [@media(hover:none)]:text-inherit [@media(hover:none)]:opacity-100">
                        <button
                          type="button"
                          onClick={() => toggleSheetGmOnly(sheet.id)}
                          aria-label={sheet.gmOnly ? `Make ${sheet.name} visible to guests` : `Mark ${sheet.name} GM-only`}
                          aria-pressed={Boolean(sheet.gmOnly)}
                          title={sheet.gmOnly ? 'GM-only (hidden in live sessions) — click to share' : 'Visible in live sessions — click to hide (GM-only)'}
                          className="flex h-7 w-7 items-center justify-center rounded-button transition-colors hover:bg-theme-accent-hover"
                        >
                          {sheet.gmOnly ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditedSheetName(sheet.name);
                            setEditingSheetId(sheet.id);
                          }}
                          aria-label={`Rename ${sheet.name}`}
                          title="Rename"
                          className="flex h-7 w-7 items-center justify-center rounded-button transition-colors hover:bg-theme-accent-hover"
                        >
                          <PencilIcon className="h-3.5 w-3.5" />
                        </button>
                        {activeCharacter.sheets.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setSheetToDelete(sheet.id)}
                            aria-label={`Delete ${sheet.name}`}
                            title="Delete"
                            className="flex h-7 w-7 items-center justify-center rounded-button transition-colors hover:bg-red-500 hover:text-white"
                          >
                            <TrashIcon className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </span>
                    )}
                  </>
                )}
              </div>
              );
            })}
            </div>
            {mode !== 'print' && (
              <>
                <div className="mx-3 my-1 h-px bg-theme-border opacity-30" role="separator" />
                <button
                  type="button"
                  onClick={() => {
                    createSheet(`Sheet ${activeCharacter.sheets.length + 1}`);
                    if (isCurrentTutorialStep('various-add-sheet-button')) {
                      advanceTutorial();
                    }
                    setSheetDropdownOpen(false);
                  }}
                  data-tutorial="add-sheet-button"
                  className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-body transition-colors ${isCurrentTutorialStep('various-add-sheet-button') ? 'bg-blue-500 text-white font-bold' : 'text-theme-ink hover:bg-theme-accent hover:text-theme-paper'}`}
                >
                  <PlusIcon className="h-4 w-4 shrink-0" />
                  Add sheet
                </button>
              </>
            )}
          </div>
        </>
      )}

      {/* Delete Sheet Confirmation Modal */}
      {sheetToDelete && (
        <>
          <div 
            className="fixed inset-0 bg-black/50 z-50 animate-fade-in" 
            onClick={() => setSheetToDelete(null)}
          />
          <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-theme-paper border-[length:var(--border-width)] border-theme-border shadow-theme rounded-theme p-4 z-50 min-w-[250px] animate-fade-in">
            <h3 className="font-heading text-theme-ink font-bold mb-2">Delete Sheet?</h3>
            <p className="text-sm text-theme-muted font-body mb-4">
              Are you sure you want to delete "{activeCharacter.sheets.find(s => s.id === sheetToDelete)?.name}"? This will delete all widgets on this sheet.
            </p>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setSheetToDelete(null)}
                className="px-3 py-1.5 text-sm font-body text-theme-ink hover:bg-theme-accent/20 rounded-button transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  deleteSheet(sheetToDelete);
                  setSheetToDelete(null);
                  setSheetDropdownOpen(false);
                }}
                className="px-3 py-1.5 text-sm font-body bg-red-500 text-white hover:bg-red-600 rounded-button transition-colors"
              >
                Delete
              </button>
            </div>
          </div>
        </>
      )}

      {showAutoStackDialog && (
        <AutoStackDialog
          measure={measureAutoStack}
          onClose={() => setShowAutoStackDialog(false)}
          onApply={(measurement, settings, options) => {
            setShowAutoStackDialog(false);
            void applyAutoStack(measurement, settings, options);
            recordSheetWorkflowEvent('widgets_auto_stacked', 'widget', {
              widgetCount: activeSheetWidgets.length,
              aspect: settings.aspect,
              gap: settings.gap,
              autoAttach: settings.autoAttach,
              customizedWidgetCount: Object.values(options).filter((value) => value && Object.keys(value).length > 0).length,
            });
          }}
        />
      )}

      {isAutoStacking && !showAutoStackDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center cursor-wait" role="status" aria-live="polite">
          <div className="bg-theme-paper border-[length:var(--border-width)] border-theme-border shadow-theme rounded-theme px-4 py-2 font-body text-sm text-theme-ink animate-fade-in">
            Arranging widgets…
          </div>
        </div>
      )}

      <div
        className="canvas-zoom-dock"
        data-touch-camera-ignore="true"
        role="group"
        aria-label="Canvas view controls"
      >
        <Tooltip content={viewLocked ? 'Unlock view (allow pan & zoom)' : 'Lock view (disable pan & zoom)'}>
          <button
            type="button"
            className={`canvas-zoom-button ${viewLocked ? 'canvas-zoom-button--active' : ''}`}
            onClick={() => {
              recordSheetWorkflowEvent('view_lock_changed', 'view', { locked: !viewLocked });
              toggleViewLock();
            }}
            aria-label={viewLocked ? 'Unlock view' : 'Lock view'}
            aria-pressed={viewLocked}
          >
            {viewLocked ? (
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                <rect x="4" y="11" width="16" height="10" rx="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
            ) : (
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                <rect x="4" y="11" width="16" height="10" rx="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0" />
              </svg>
            )}
          </button>
        </Tooltip>
        <Tooltip content={wheelPanEnabled ? 'Use mouse wheel to zoom' : 'Use mouse wheel to pan up and down'}>
          <button
            type="button"
            className={`canvas-zoom-button canvas-wheel-pan-toggle ${wheelPanEnabled ? 'canvas-zoom-button--active' : ''}`}
            onClick={() => setWheelPanEnabled(!wheelPanEnabled)}
            disabled={viewLocked}
            aria-label={wheelPanEnabled ? 'Use mouse wheel to zoom' : 'Use mouse wheel to pan up and down'}
            aria-pressed={wheelPanEnabled}
          >
            <ArrowUpDownIcon className="h-4 w-4" />
          </button>
        </Tooltip>
        <button
          type="button"
          className="canvas-zoom-button"
          onClick={() => setCanvasScaleAtViewportCenter(scaleRef.current / 1.125)}
          disabled={viewLocked || scale <= MIN_CANVAS_SCALE}
          aria-label="Zoom out"
        >
          <MinusIcon className="h-4 w-4" />
        </button>
        <CanvasZoomTrack
          scale={scale}
          disabled={viewLocked}
          subscribeScalePreview={subscribeScalePreview}
          getScalePreview={getScalePreview}
          onScaleChange={setCanvasScaleAtViewportCenter}
        />
        <button
          type="button"
          className="canvas-zoom-button"
          onClick={() => setCanvasScaleAtViewportCenter(scaleRef.current * 1.125)}
          disabled={viewLocked || scale >= MAX_CANVAS_SCALE}
          aria-label="Zoom in"
        >
          <PlusIcon className="h-4 w-4" />
        </button>
        <Tooltip content="Fit all widgets on screen">
          <button
            type="button"
            data-tutorial="fit-button"
            className={`canvas-zoom-fit ${isCurrentTutorialStep('fit-button') ? 'outline outline-4 outline-blue-500 outline-offset-2' : ''}`}
            onClick={() => {
              if (viewLocked) return;
              handleFitAllWidgets();
              recordSheetWorkflowEvent('view_fit_used', 'view', { widgetCount: activeSheetWidgets.length });
              if (isCurrentTutorialStep('fit-button')) {
                advanceTutorial();
              }
            }}
            disabled={viewLocked}
          >
            Fit
          </button>
        </Tooltip>
        <Tooltip content={layoutLocked ? 'Unlock layout (allow editing, moving and resizing widgets)' : 'Lock layout (hide edit buttons, disable moving, resizing and attaching)'}>
          <button
            type="button"
            className={`canvas-zoom-button ${layoutLocked ? 'canvas-zoom-button--active' : ''}`}
            onClick={() => setLayoutLocked(!layoutLocked)}
            aria-label={layoutLocked ? 'Unlock layout' : 'Lock layout'}
            aria-pressed={layoutLocked}
          >
            {layoutLocked ? <PencilOff className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
          </button>
        </Tooltip>
      </div>

      {/* Timeline Sidebar */}
      {mode === 'play' && <TimelineSidebar />}
      {mode !== 'print' && automationsIsOpen && <AutomationsPanel onRevealWidget={revealWidget} />}
      {mode !== 'print' && compendiumIsOpen && <CompendiumPanel />}
      {mode !== 'print' && <EventEditorHost />}
      {mode === 'play' && <TimelineToasts />}

      {/* Tutorial Bubble */}
      {tutorialActiveOnPage && <TutorialBubble darkMode={darkMode} />}
    </div>
  );
}


