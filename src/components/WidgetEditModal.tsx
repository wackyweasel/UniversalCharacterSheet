import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Widget, WidgetType } from '../types';
import { useStore } from '../store/useStore';
import { useTutorialStore, TUTORIAL_STEPS, getTutorialStepIndex, isTutorialStep } from '../store/useTutorialStore';
import { PencilIcon, XIcon } from './icons';
import { WidgetEventsSection } from './events/WidgetEventsSection';

// Import all editors
import {
  NumberEditor,
  NumberDisplayEditor,
  FormEditor,
  MixedFieldsEditor,
  ListEditor,
  TextEditor,
  LabelEditor,
  CheckboxEditor,
  ProgressBarEditor,
  ProgressClockEditor,
  HealthBarEditor,
  DiceRollerEditor,
  DiceTrayEditor,
  SpellSlotEditor,
  ActionsEditor,
  ImageEditor,
  PoolEditor,
  ToggleEditor,
  ConditionEditor,
  TimeTrackerEditor,
  TableEditor,
  RestButtonEditor,
  EventButtonEditor,
  MapSketcherEditor,
  GridMapEditor,
  RollTableEditor,
  InitiativeTrackerEditor,
  InventoryEditor,
  InventorySlotsEditor,
  InventoryGridEditor,
  DeckEditor,
  CardTableEditor,
  TimerEditor,
  StepDiceEditor,
  WalletEditor,
  ThresholdTrackEditor,
  ExperienceLevelEditor,
  SkillTreeEditor,
  DicePoolEditor,
  CalendarEditor,
  WidgetHeaderEditor,
} from './editors';

// Widget preview components (play mode view)
import NumberWidget from './widgets/NumberWidget';
import NumberDisplayWidget from './widgets/NumberDisplayWidget';
import LabelWidget from './widgets/LabelWidget';
import ToggleWidget from './widgets/ToggleWidget';
import ListWidget from './widgets/ListWidget';
import TextWidget from './widgets/TextWidget';
import CheckboxWidget from './widgets/CheckboxWidget';
import HealthBarWidget from './widgets/HealthBarWidget';
import DiceRollerWidget from './widgets/DiceRollerWidget';
import DiceTrayWidget from './widgets/DiceTrayWidget';
import SpellSlotWidget from './widgets/SpellSlotWidget';
import ActionsWidget from './widgets/ActionsWidget';
import ImageWidget from './widgets/ImageWidget';
import PoolWidget from './widgets/PoolWidget';
import ConditionWidget from './widgets/ConditionWidget';
import TableWidget from './widgets/TableWidget';
import TimeTrackerWidget from './widgets/TimeTrackerWidget';
import FormWidget from './widgets/FormWidget';
import MixedFieldsWidget from './widgets/MixedFieldsWidget';
import RestButtonWidget from './widgets/RestButtonWidget';
import EventButtonWidget from './widgets/EventButtonWidget';
import ProgressBarWidget from './widgets/ProgressBarWidget';
import ProgressClockWidget from './widgets/ProgressClockWidget';
import MapSketcherWidget from './widgets/MapSketcherWidget';
import GridMapWidget from './widgets/GridMapWidget';
import RollTableWidget from './widgets/RollTableWidget';
import InitiativeTrackerWidget from './widgets/InitiativeTrackerWidget';
import InventoryWidget from './widgets/InventoryWidget';
import InventorySlotsWidget from './widgets/InventorySlotsWidget';
import InventoryGridWidget from './widgets/InventoryGridWidget';
import DeckWidget from './widgets/DeckWidget';
import CardTableWidget from './widgets/CardTableWidget';
import TimerWidget from './widgets/TimerWidget';
import StepDiceWidget from './widgets/StepDiceWidget';
import WalletWidget from './widgets/WalletWidget';
import ThresholdTrackWidget from './widgets/ThresholdTrackWidget';
import ExperienceLevelWidget from './widgets/ExperienceLevelWidget';
import SkillTreeWidget from './widgets/SkillTreeWidget';
import DicePoolWidget from './widgets/DicePoolWidget';
import CalendarWidget from './widgets/CalendarWidget';

interface Props {
  widget: Widget;
  onClose: () => void;
}

const NOTE_DATA_KEYS = ['text', 'richText', 'noteTabs', 'activeNoteTabId'] as const;

function getWidgetTitle(type: WidgetType): string {
  const titles: Record<WidgetType, string> = {
    'NUMBER': 'Number Tracker',
    'NUMBER_DISPLAY': 'Number Display',
    'LABEL': 'Label',
    'LIST': 'List',
    'TEXT': 'Text',
    'CHECKBOX': 'Checklist',
    'HEALTH_BAR': 'Health Bar',
    'DICE_ROLLER': 'Dice Roller',
    'DICE_TRAY': 'Dice Tray',
    'SPELL_SLOT': 'Spell Slots',
    'ACTIONS': 'Actions',
    'IMAGE': 'Image',
    'POOL': 'Resource Pool',
    'TOGGLE': 'Switch',
    'TOGGLE_GROUP': 'Conditions',
    'TABLE': 'Table',
    'TIME_TRACKER': 'Temporary Effects',
    'FORM': 'Form',
    'MIXED_FIELDS': 'Mixed Fields',
    'REST_BUTTON': 'Rest Button',
    'EVENT_BUTTON': 'Event Button',
    'PROGRESS_BAR': 'Progress Bar',
    'PROGRESS_CLOCK': 'Progress Clocks',
    'MAP_SKETCHER': 'Map Sketcher',
    'GRID_MAP': 'Grid Map',
    'ROLL_TABLE': 'Roll Table',
    'INITIATIVE_TRACKER': 'Initiative Tracker',
    'INVENTORY': 'Inventory',
    'INVENTORY_SLOTS': 'Equipment',
    'INVENTORY_GRID': 'Mausritter Inventory',
    'COMPENDIUM': 'Codex',
    'DECK': 'Legacy Deck of Cards',
    'DECK_OF_CARDS': 'Deck of Cards',
    'TIMER': 'Timer',
    'STEP_DICE': 'Step Dice',
    'WALLET': 'Wallet',
    'THRESHOLD_TRACK': 'Threshold Track',
    'XP_LEVEL': 'XP & Level',
    'SKILL_TREE': 'Skill Tree',
    'DICE_POOL': 'Dice Pool',
    'CALENDAR': 'Calendar',
  };
  return titles[type] || 'Widget';
}

export default function WidgetEditModal({ widget, onClose }: Props) {
  const updateWidgetData = useStore((state) => state.updateWidgetData);
  const updateWidgetSize = useStore((state) => state.updateWidgetSize);
  const tutorialStep = useTutorialStore((state) => state.tutorialStep);
  const advanceTutorial = useTutorialStore((state) => state.advanceTutorial);
  const [localData, setLocalData] = useState({ ...widget.data });
  const [localWidth, setLocalWidth] = useState(widget.w || 200);
  const previewFrameRef = useRef<HTMLDivElement>(null);
  const [previewScale, setPreviewScale] = useState(1);
  const isImageWidget = widget.type === 'IMAGE';
  const isWidgetHeaderHidden = widget.type !== 'LABEL' && widget.type !== 'IMAGE' && localData.hideWidgetHeader === true;
  const isWidgetEditButtonHidden = localData.hideWidgetEditButton === true;
  const hasEditableWidgetHeader = widget.type !== 'LABEL' && !isWidgetHeaderHidden && !isWidgetEditButtonHidden;
  const hasInlineWidgetHeader = (widget.type === 'PROGRESS_BAR' || widget.type === 'TOGGLE') && localData.inlineLabel === true;
  const currentTutorialId = tutorialStep !== null ? TUTORIAL_STEPS[tutorialStep]?.id : undefined;
  const isAutomationCloseStep =
    currentTutorialId === 'automation-close-number-display' ||
    currentTutorialId === 'automation-close-dice-roller' ||
    currentTutorialId === 'advanced-close-dice-roller' ||
    currentTutorialId === 'events-close-widget';
  // Keep Done disabled while the form-editing tutorial steps are in progress.
  const isDoneLockedForTutorial = tutorialStep !== null
    && tutorialStep >= getTutorialStepIndex('widget-label')
    && tutorialStep < getTutorialStepIndex('form-click-done');

  const handleUpdateData = (data: any) => {
    const newData = { ...localData, ...data };
    setLocalData(newData);
    updateWidgetData(widget.id, data);
  };

  // The notes preview edits content and tabs straight in the store; keep the local copy in step.
  useEffect(() => {
    if (widget.type !== 'TEXT') return;
    setLocalData((current) => {
      if (NOTE_DATA_KEYS.every((key) => current[key] === widget.data[key])) return current;
      const next = { ...current };
      for (const key of NOTE_DATA_KEYS) (next as Record<string, unknown>)[key] = widget.data[key];
      return next;
    });
  }, [widget.type, widget.data]);

  const handleUpdateWidth = (width: number) => {
    setLocalWidth(width);
    updateWidgetSize(widget.id, width, widget.h || 0);
  };

  // Preview and sheet read the height from the store, so there is no local copy to keep in step.
  const handleUpdateHeight = (height: number) => {
    updateWidgetSize(widget.id, localWidth, height);
  };

  // Create a preview widget with the current data and width
  const previewWidget = { ...widget, data: localData, w: localWidth };
  const renderedPreviewWidget = {
    ...previewWidget,
    data: {
      ...previewWidget.data,
      label: isWidgetHeaderHidden ? undefined : previewWidget.data.label,
      showFieldControls: isWidgetHeaderHidden && widget.type !== 'INVENTORY_SLOTS' ? false : previewWidget.data.showFieldControls,
      showTableEditButton: isWidgetHeaderHidden ? false : previewWidget.data.showTableEditButton,
    },
  };

  const renderEditor = () => {
    const editorProps = { widget: previewWidget, updateData: handleUpdateData, updateWidth: handleUpdateWidth, updateHeight: handleUpdateHeight };
    
    switch (widget.type) {
      case 'NUMBER': return <NumberEditor {...editorProps} />;
      case 'NUMBER_DISPLAY': return <NumberDisplayEditor {...editorProps} />;
      case 'LABEL': return <LabelEditor {...editorProps} />;
      case 'LIST': return <ListEditor {...editorProps} />;
      case 'TEXT': return <TextEditor {...editorProps} />;
      case 'CHECKBOX': return <CheckboxEditor {...editorProps} />;
      case 'HEALTH_BAR': return <HealthBarEditor {...editorProps} />;
      case 'DICE_ROLLER': return <DiceRollerEditor {...editorProps} />;
      case 'DICE_TRAY': return <DiceTrayEditor {...editorProps} />;
      case 'SPELL_SLOT': return <SpellSlotEditor {...editorProps} />;
      case 'ACTIONS': return <ActionsEditor {...editorProps} />;
      case 'IMAGE': return <ImageEditor {...editorProps} />;
      case 'POOL': return <PoolEditor {...editorProps} />;
      case 'TOGGLE': return <ToggleEditor {...editorProps} />;
      case 'TOGGLE_GROUP': return <ConditionEditor {...editorProps} />;
      case 'TABLE': return <TableEditor {...editorProps} />;
      case 'TIME_TRACKER': return <TimeTrackerEditor {...editorProps} />;
      case 'FORM': return <FormEditor {...editorProps} />;
      case 'MIXED_FIELDS': return <MixedFieldsEditor {...editorProps} />;
      case 'REST_BUTTON': return <RestButtonEditor {...editorProps} />;
      case 'EVENT_BUTTON': return <EventButtonEditor {...editorProps} />;
      case 'PROGRESS_BAR': return <ProgressBarEditor {...editorProps} />;
      case 'PROGRESS_CLOCK': return <ProgressClockEditor {...editorProps} />;
      case 'MAP_SKETCHER': return <MapSketcherEditor {...editorProps} />;
      case 'GRID_MAP': return <GridMapEditor {...editorProps} />;
      case 'ROLL_TABLE': return <RollTableEditor {...editorProps} />;
      case 'INITIATIVE_TRACKER': return <InitiativeTrackerEditor {...editorProps} />;
      case 'INVENTORY': return <InventoryEditor {...editorProps} />;
      case 'COMPENDIUM': return <InventoryEditor {...editorProps} />;
      case 'INVENTORY_SLOTS': return <InventorySlotsEditor {...editorProps} />;
      case 'INVENTORY_GRID': return <InventoryGridEditor {...editorProps} />;
      case 'DECK': return <DeckEditor {...editorProps} />;
      case 'DECK_OF_CARDS': return <CardTableEditor {...editorProps} />;
      case 'TIMER': return <TimerEditor {...editorProps} />;
      case 'STEP_DICE': return <StepDiceEditor {...editorProps} />;
      case 'WALLET': return <WalletEditor {...editorProps} />;
      case 'THRESHOLD_TRACK': return <ThresholdTrackEditor {...editorProps} />;
      case 'XP_LEVEL': return <ExperienceLevelEditor {...editorProps} />;
      case 'SKILL_TREE': return <SkillTreeEditor {...editorProps} />;
      case 'DICE_POOL': return <DicePoolEditor {...editorProps} />;
      case 'CALENDAR': return <CalendarEditor {...editorProps} />;
      default: return null;
    }
  };

  // Get actual widget dimensions for preview
  const getPreviewDimensions = () => {
    const actualWidth = localWidth || widget.w || 200;
    const actualHeight = widget.h || 120;
    
    return {
      width: actualWidth,
      height: actualHeight
    };
  };

  const renderPreview = () => {
    const { width: previewWidth, height: previewHeight } = getPreviewDimensions();
    
    const props = {
      widget: renderedPreviewWidget,
      mode: 'play' as const,
      width: Math.max(20, previewWidth - 16),
      height: Math.max(20, previewHeight - 16),
    };
    
    switch (widget.type) {
      case 'NUMBER': return <NumberWidget {...props} />;
      case 'NUMBER_DISPLAY': return <NumberDisplayWidget {...props} />;
      case 'LABEL': return <LabelWidget widget={renderedPreviewWidget} />;
      case 'LIST': return <ListWidget {...props} />;
      case 'TEXT': return <TextWidget {...props} />;
      case 'CHECKBOX': return <CheckboxWidget {...props} />;
      case 'HEALTH_BAR': return <HealthBarWidget {...props} interactive={false} />;
      case 'DICE_ROLLER': return <DiceRollerWidget {...props} interactive={false} />;
      case 'DICE_TRAY': return <DiceTrayWidget {...props} interactive={false} />;
      case 'SPELL_SLOT': return <SpellSlotWidget {...props} />;
      case 'ACTIONS': return <ActionsWidget {...props} interactive={false} />;
      case 'IMAGE': return <ImageWidget {...props} showUploadControl={false} />;
      case 'POOL': return <PoolWidget {...props} />;
      case 'TOGGLE': return <ToggleWidget {...props} interactive={false} />;
      case 'TOGGLE_GROUP': return <ConditionWidget {...props} />;
      case 'TABLE': return <TableWidget {...props} />;
      case 'TIME_TRACKER': return <TimeTrackerWidget {...props} />;
      case 'FORM': return <FormWidget {...props} />;
      case 'MIXED_FIELDS': return <MixedFieldsWidget {...props} />;
      case 'REST_BUTTON': return <RestButtonWidget {...props} />;
      case 'EVENT_BUTTON': return <EventButtonWidget {...props} interactive={false} />;
      case 'PROGRESS_BAR': return <ProgressBarWidget {...props} interactive={false} />;
      case 'PROGRESS_CLOCK': return <ProgressClockWidget {...props} interactive={false} />;
      case 'MAP_SKETCHER': return <MapSketcherWidget {...props} />;
      case 'GRID_MAP': return <GridMapWidget {...props} interactive={false} />;
      case 'ROLL_TABLE': return <RollTableWidget {...props} />;
      case 'INITIATIVE_TRACKER': return <InitiativeTrackerWidget {...props} />;
      case 'INVENTORY': return <InventoryWidget {...props} />;
      case 'COMPENDIUM': return <InventoryWidget {...props} />;
      case 'INVENTORY_SLOTS': return <InventorySlotsWidget {...props} />;
      case 'INVENTORY_GRID': return <InventoryGridWidget {...props} />;
      case 'DECK': return <DeckWidget {...props} />;
      case 'DECK_OF_CARDS': return <CardTableWidget {...props} interactive={false} render3D={false} showControls previewOnly />;
      case 'TIMER': return <TimerWidget {...props} />;
      case 'STEP_DICE': return <StepDiceWidget {...props} />;
      case 'WALLET': return <WalletWidget {...props} interactive={false} />;
      case 'THRESHOLD_TRACK': return <ThresholdTrackWidget {...props} interactive={false} />;
      case 'XP_LEVEL': return <ExperienceLevelWidget {...props} interactive={false} />;
      case 'SKILL_TREE': return <SkillTreeWidget {...props} interactive={false} />;
      case 'DICE_POOL': return <DicePoolWidget {...props} interactive={false} />;
      case 'CALENDAR': return <CalendarWidget {...props} interactive={false} />;
      default: return null;
    }
  };

  const previewDimensions = getPreviewDimensions();

  useLayoutEffect(() => {
    const frame = previewFrameRef.current;
    if (!frame) return;

    const updateScale = () => {
      const styles = window.getComputedStyle(frame);
      const horizontalPadding = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight);
      const verticalPadding = parseFloat(styles.paddingTop) + parseFloat(styles.paddingBottom);
      const availableWidth = frame.clientWidth - horizontalPadding;
      const explicitHeight = parseFloat(styles.height);
      const maxHeight = parseFloat(styles.maxHeight);
      const heightLimit = widget.type === 'TEXT' && Number.isFinite(explicitHeight) ? explicitHeight : maxHeight;
      const availableHeight = Number.isFinite(heightLimit) ? heightLimit - verticalPadding : frame.clientHeight - verticalPadding;
      const widthScale = availableWidth > 0 ? availableWidth / previewDimensions.width : 1;
      const heightScale = availableHeight > 0 ? availableHeight / previewDimensions.height : 1;
      const nextScale = Math.max(0.1, Math.min(widthScale, heightScale));

      setPreviewScale((currentScale) => Math.abs(currentScale - nextScale) > 0.001 ? nextScale : currentScale);
    };

    updateScale();
    const resizeObserver = new ResizeObserver(updateScale);
    resizeObserver.observe(frame);
    return () => resizeObserver.disconnect();
  }, [previewDimensions.width, previewDimensions.height]);

  // Close on escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return createPortal(
    <div 
      className="widget-edit-modal__backdrop fixed inset-0 flex items-center justify-center z-50 p-4 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      onMouseMove={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onDragOver={(e) => e.preventDefault()}
    >
      <div
        className={`widget-edit-modal__dialog widget-edit-modal__dialog--${widget.type.toLowerCase()} bg-theme-paper border-[length:var(--border-width)] border-theme-border rounded-theme shadow-theme w-full max-w-6xl max-h-[90vh] overflow-hidden flex flex-col animate-modal-in`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="widget-edit-modal-title"
      >
        {/* Header */}
        <div className="widget-edit-modal__header flex items-center justify-between border-b border-theme-border">
          <div className="widget-edit-modal__title-group">
            <span className="widget-edit-modal__eyebrow">Widget settings</span>
            <h2 id="widget-edit-modal-title" className="widget-edit-modal__title font-bold text-theme-ink font-heading">
              Edit {getWidgetTitle(widget.type)}
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="widget-edit-modal__close w-8 h-8 flex items-center justify-center text-theme-muted hover:text-theme-ink hover:bg-theme-background rounded-button transition-colors"
          >
            <XIcon className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="widget-edit-modal__body flex-1">
          <div className={`widget-edit-modal__layout ${isImageWidget ? 'widget-edit-modal__layout--image' : ''}`}>
            {/* Editor Section */}
            <section className="widget-edit-modal__settings min-w-0" aria-label="Settings">
              <div className="widget-edit-modal__editor-content">
                <WidgetHeaderEditor widget={previewWidget} updateData={handleUpdateData} />
                {renderEditor()}
                <WidgetEventsSection widgetId={widget.id} />
              </div>
            </section>

            {/* Preview Section */}
            <aside className="widget-edit-modal__preview-pane flex-shrink-0" aria-labelledby="widget-edit-modal-preview-title">
              <div className="widget-edit-modal__pane-heading">
                <h3 id="widget-edit-modal-preview-title">{isImageWidget ? 'Canvas preview' : 'Preview'}</h3>
              </div>
              <div
                ref={previewFrameRef}
                className="widget-edit-modal__preview-frame"
              >
                <div
                  className="widget-edit-modal__preview-scaler"
                  style={{
                    height: `${previewDimensions.height * previewScale}px`,
                    width: `${previewDimensions.width * previewScale}px`,
                  }}
                >
                  <div
                    className="widget-edit-modal__preview-surface widget-surface relative rounded-theme bg-theme-paper"
                    style={{
                      height: `${previewDimensions.height}px`,
                      transform: `scale(${previewScale})`,
                      transformOrigin: 'top left',
                      width: `${previewDimensions.width}px`,
                    }}
                  >
                    <div
                      className={`widget-content pointer-events-none ${
                        isWidgetHeaderHidden
                          ? 'widget-content--header-hidden'
                          : hasEditableWidgetHeader
                            ? `widget-content--editable-header ${hasInlineWidgetHeader ? 'widget-content--progress-inline-edit' : ''}`
                            : ''
                      }`}
                    >
                      {hasEditableWidgetHeader && (
                        <span className="widget-header-edit-button widget-control widget-control--subtle" aria-hidden="true">
                          <PencilIcon className="h-3 w-3" />
                        </span>
                      )}
                      {renderPreview()}
                    </div>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        </div>

        {/* Footer */}
        <div className="widget-edit-modal__footer border-t border-theme-border flex justify-end">
          <button
            data-tutorial="edit-done-button"
            disabled={isDoneLockedForTutorial}
            onClick={() => {
              if (isTutorialStep(tutorialStep, 'form-click-done')) {
                advanceTutorial();
              }
              if (isAutomationCloseStep) {
                advanceTutorial();
              }
              onClose();
            }}
            className={`widget-edit-modal__done px-4 py-2 bg-theme-accent text-theme-paper rounded-button font-medium transition-opacity ${
              isDoneLockedForTutorial
                ? 'opacity-50 cursor-not-allowed' 
                : 'hover:opacity-90'
            } ${isTutorialStep(tutorialStep, 'form-click-done') || isAutomationCloseStep ? 'outline outline-4 outline-blue-500 outline-offset-2' : ''}`}
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
