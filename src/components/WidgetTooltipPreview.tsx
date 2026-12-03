import { Widget, WidgetType } from '../types';
import { AnyTemplate, isGroupTemplate } from '../store/useTemplateStore';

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

const PREVIEW_IMAGE = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#d6c7a4"/>
        <stop offset="100%" stop-color="#84745b"/>
      </linearGradient>
    </defs>
    <rect width="320" height="180" fill="url(#bg)"/>
    <circle cx="160" cy="68" r="34" fill="#f5ead4" fill-opacity="0.85"/>
    <path d="M95 156c15-37 47-58 65-58 19 0 52 21 66 58" fill="#2e2a26" fill-opacity="0.5"/>
  </svg>`
)}`;

const PREVIEW_WIDGETS: Record<WidgetType, Widget> = {
  NUMBER: {
    id: 'preview-number',
    type: 'NUMBER',
    x: 0,
    y: 0,
    w: 220,
    h: 118,
    locked: true,
    data: {
      label: 'Trackers',
      numberItems: [
        { name: 'Ammo', value: 6 },
        { name: 'Luck', value: 2 },
      ],
    },
  },
  NUMBER_DISPLAY: {
    id: 'preview-number-display',
    type: 'NUMBER_DISPLAY',
    x: 0,
    y: 0,
    w: 220,
    h: 112,
    locked: true,
    data: {
      label: 'Stats',
      displayLayout: 'horizontal',
      displayNumbers: [
        { label: 'STR', value: 14 },
        { label: 'DEX', value: 12 },
        { label: 'WIL', value: 16 },
      ],
    },
  },
  LABEL: {
    id: 'preview-label',
    type: 'LABEL',
    x: 0,
    y: 0,
    w: 220,
    h: 32,
    locked: true,
    data: {
      label: 'Section Label',
    },
  },
  LIST: {
    id: 'preview-list',
    type: 'LIST',
    x: 0,
    y: 0,
    w: 220,
    h: 120,
    locked: true,
    data: {
      label: 'Inventory',
      itemCount: 3,
      items: ['Silver key', 'Rope', 'Torch'],
    },
  },
  TEXT: {
    id: 'preview-text',
    type: 'TEXT',
    x: 0,
    y: 0,
    w: 220,
    h: 120,
    locked: true,
    data: {
      label: 'Notes',
      text: 'Meet the ferryman before dusk. The western gate is trapped.',
    },
  },
  CHECKBOX: {
    id: 'preview-checkbox',
    type: 'CHECKBOX',
    x: 0,
    y: 0,
    w: 220,
    h: 120,
    locked: true,
    data: {
      label: 'Checklist',
      checkboxItems: [
        { name: 'Rations', checked: true },
        { name: 'Torches', checked: false },
        { name: 'Waterskin', checked: true },
      ],
    },
  },
  HEALTH_BAR: {
    id: 'preview-health',
    type: 'HEALTH_BAR',
    x: 0,
    y: 0,
    w: 220,
    h: 92,
    locked: true,
    data: {
      label: 'Health',
      currentValue: 17,
      temporaryValue: 5,
      maxValue: 25,
      increment: 1,
    },
  },
  DICE_ROLLER: {
    id: 'preview-dice-roller',
    type: 'DICE_ROLLER',
    x: 0,
    y: 0,
    w: 220,
    h: 120,
    locked: true,
    data: {
      label: 'Roll',
      diceGroups: [
        { count: 2, faces: 20 },
        { count: 1, faces: 6 },
      ],
      modifier: 3,
    },
  },
  DICE_TRAY: {
    id: 'preview-dice-tray',
    type: 'DICE_TRAY',
    x: 0,
    y: 0,
    w: 220,
    h: 116,
    locked: true,
    data: {
      label: 'Dice Tray',
      availableDice: [4, 6, 8, 10, 12, 20],
    },
  },
  SPELL_SLOT: {
    id: 'preview-spell-slot',
    type: 'SPELL_SLOT',
    x: 0,
    y: 0,
    w: 220,
    h: 132,
    locked: true,
    data: {
      label: 'Spell Slots',
      spellLevels: [
        { level: 1, max: 4, used: 1 },
        { level: 2, max: 3, used: 2 },
        { level: 3, max: 2, used: 1 },
      ],
    },
  },
  ACTIONS: {
    id: 'preview-actions',
    type: 'ACTIONS',
    x: 0,
    y: 0,
    w: 240,
    h: 120,
    locked: true,
    data: {
      label: 'Actions',
      actionsShowNames: true,
      actionsShowCounts: true,
      actionTypes: [
        { id: 'a', name: 'Action', max: 1, current: 1, icon: 'circle', color: '#22c55e' },
        { id: 'b', name: 'Bonus Action', max: 1, current: 0, icon: 'diamond', color: '#f97316' },
        { id: 'r', name: 'Reaction', max: 1, current: 1, icon: 'bolt', color: '#3b82f6' },
      ],
    },
  },
  IMAGE: {
    id: 'preview-image',
    type: 'IMAGE',
    x: 0,
    y: 0,
    w: 220,
    h: 150,
    locked: true,
    data: {
      label: 'Portrait',
      imageUrl: PREVIEW_IMAGE,
    },
  },
  POOL: {
    id: 'preview-pool',
    type: 'POOL',
    x: 0,
    y: 0,
    w: 220,
    h: 118,
    locked: true,
    data: {
      label: 'Resources',
      poolResources: [
        { name: 'Stress', current: 4, max: 6, style: 'dots' },
        { name: 'Mana', current: 2, max: 4, style: 'squares' },
      ],
      showPoolCount: false,
    },
  },
  TOGGLE: {
    id: 'preview-toggle',
    type: 'TOGGLE',
    x: 0,
    y: 0,
    w: 220,
    h: 52,
    locked: true,
    data: {
      label: 'Torch Lit',
      toggleState: true,
      inlineLabel: true,
      toggleColor: '#d97706',
    },
  },
  TOGGLE_GROUP: {
    id: 'preview-toggle-group',
    type: 'TOGGLE_GROUP',
    x: 0,
    y: 0,
    w: 220,
    h: 96,
    locked: true,
    data: {
      label: 'Conditions',
      toggleItems: [
        { name: 'Poisoned', active: true },
        { name: 'Blessed', active: false },
        { name: 'Hidden', active: false },
      ],
    },
  },
  TABLE: {
    id: 'preview-table',
    type: 'TABLE',
    x: 0,
    y: 0,
    w: 220,
    h: 136,
    locked: true,
    data: {
      label: 'Table',
      columns: ['Name', 'Qty', 'Wt'],
      rows: [
        { cells: ['Potion', '2', '1'] },
        { cells: ['Rope', '1', '3'] },
      ],
    },
  },
  TIME_TRACKER: {
    id: 'preview-time-tracker',
    type: 'TIME_TRACKER',
    x: 0,
    y: 0,
    w: 220,
    h: 136,
    locked: true,
    data: {
      label: 'Temporary Effects',
      timedEffects: [
        { name: 'Shield', remainingSeconds: 18, initialSeconds: 30 },
        { name: 'Light', remainingSeconds: 420, initialSeconds: 600 },
      ],
      roundMode: false,
      effectSuggestions: ['Bless', 'Poison', 'Haste'],
    },
  },
  FORM: {
    id: 'preview-form',
    type: 'FORM',
    x: 0,
    y: 0,
    w: 220,
    h: 120,
    locked: true,
    data: {
      label: 'Character Info',
      labelWidth: 36,
      formItems: [
        { name: 'Class', value: 'Ranger' },
        { name: 'Origin', value: 'Woodlands' },
      ],
    },
  },
  MIXED_FIELDS: {
    id: 'preview-mixed-fields',
    type: 'MIXED_FIELDS',
    x: 0,
    y: 0,
    w: 240,
    h: 166,
    locked: true,
    data: {
      label: 'Adventurer',
      labelWidth: 34,
      mixedFields: [
        { type: 'text', name: 'Calling', value: 'Pathfinder' },
        { type: 'number', name: 'Armor', value: 2, minValue: 0 },
        { type: 'progress', name: 'Journey', current: 3, max: 6, showValues: true },
        { type: 'resource', name: 'Supply', current: 3, max: 5, style: 'dots' },
        { type: 'menu', name: 'Stance', value: 'Guarded', options: ['Bold', 'Guarded', 'Cautious'] },
      ],
    },
  },
  REST_BUTTON: {
    id: 'preview-rest-button',
    type: 'REST_BUTTON',
    x: 0,
    y: 0,
    w: 220,
    h: 92,
    locked: true,
    data: {
      label: 'Rest',
      buttonText: 'Take Rest',
      healToFull: true,
      clearConditions: true,
    },
  },
  EVENT_BUTTON: {
    id: 'preview-event-button',
    type: 'EVENT_BUTTON',
    x: 0,
    y: 0,
    w: 220,
    h: 92,
    locked: true,
    data: {
      label: 'Second Wind',
      buttonText: 'Second Wind',
    },
  },
  PROGRESS_BAR: {
    id: 'preview-progress-bar',
    type: 'PROGRESS_BAR',
    x: 0,
    y: 0,
    w: 220,
    h: 92,
    locked: true,
    data: {
      label: 'Progress',
      currentValue: 6,
      maxValue: 8,
      showPercentage: false,
      showValues: true,
    },
  },
  PROGRESS_CLOCK: {
    id: 'preview-progress-clock',
    type: 'PROGRESS_CLOCK',
    x: 0,
    y: 0,
    w: 240,
    h: 170,
    locked: true,
    data: {
      label: 'Progress clocks',
      clockSize: 90,
      clockItems: [
        { id: 'escape', name: 'Escape', segments: 4, value: 3 },
        { id: 'alarm', name: 'Alarm', segments: 6, value: 2, fillColor: '#b83f45' },
      ],
    },
  },
  MAP_SKETCHER: {
    id: 'preview-map-sketcher',
    type: 'MAP_SKETCHER',
    x: 0,
    y: 0,
    w: 220,
    h: 150,
    locked: true,
    data: {
      label: 'Map',
      gridEnabled: true,
      gridSize: 20,
      strokeColor: '#333333',
      strokeWidth: 2,
      corridorWidth: 10,
      mapShapes: [
        {
          id: 'room-1',
          type: 'rectangle',
          points: [],
          bounds: { x: 18, y: 16, width: 58, height: 42 },
          color: '#333333',
          strokeWidth: 2,
        },
        {
          id: 'hall-1',
          type: 'corridor',
          points: [],
          corridorStart: { x: 76, y: 37 },
          corridorEnd: { x: 126, y: 37 },
          corridorWidth: 10,
          color: '#333333',
          strokeWidth: 2,
        },
        {
          id: 'room-2',
          type: 'rectangle',
          points: [],
          bounds: { x: 126, y: 16, width: 52, height: 64 },
          color: '#333333',
          strokeWidth: 2,
        },
      ],
    },
  },
  GRID_MAP: {
    id: 'preview-grid-map',
    type: 'GRID_MAP',
    x: 0,
    y: 0,
    w: 220,
    h: 180,
    locked: true,
    data: {
      label: 'Grid Map',
      gridMapGridSize: 28,
      gridMapGridColor: '#cbd5e1',
      gridMapWallColor: '#334155',
      gridMapWallWidth: 4,
      gridMapDefaultTokenColor: '#2563eb',
      gridMapTokens: [
        {
          id: 'token-1', name: 'Hero', column: 2, row: 2, color: '#2563eb',
          attributes: [{ id: 'hp-1', kind: 'bar', name: 'HP', value: 7, max: 10, color: '#ef4444', showOnToken: true }],
        },
        {
          id: 'token-2', name: 'Guard', column: 5, row: 3, color: '#dc2626',
          attributes: [{ id: 'cond-1', kind: 'condition', name: 'Poisoned', color: '#16a34a', showOnToken: true }],
        },
      ],
      gridMapWalls: [
        { id: 'wall-1', start: { column: 1, row: 1 }, end: { column: 6, row: 1 } },
        { id: 'wall-2', start: { column: 6, row: 1 }, end: { column: 6, row: 5 } },
      ],
    },
  },
  ROLL_TABLE: {
    id: 'preview-roll-table',
    type: 'ROLL_TABLE',
    x: 0,
    y: 0,
    w: 220,
    h: 132,
    locked: true,
    data: {
      label: 'Random Table',
      showRollTableItems: true,
      rollTableItems: [
        { text: 'Quiet corridor', weight: 2 },
        { text: 'Enemy patrol', weight: 3 },
        { text: 'Strange omen', weight: 1 },
      ],
    },
  },
  INITIATIVE_TRACKER: {
    id: 'preview-initiative-tracker',
    type: 'INITIATIVE_TRACKER',
    x: 0,
    y: 0,
    w: 220,
    h: 168,
    locked: true,
    data: {
      label: 'Initiative Tracker',
      initiativePool: [
        { name: 'Scout', diceFaces: 20, flatBonus: 2 },
        { name: 'Ghoul', diceFaces: 20, flatBonus: 1 },
      ],
      initiativeEncounter: [
        { id: 'enc-1', name: 'Scout', diceFaces: 20, flatBonus: 2, rollResult: 18 },
        { id: 'enc-2', name: 'Ghoul', diceFaces: 20, flatBonus: 1, rollResult: 12 },
      ],
      initiativeShowRollButton: true,
      initiativeCurrentIndex: 0,
      initiativeAdvanceTimeTrackers: false,
      initiativeAdvanceByRound: true,
      initiativeAdvanceTimeAmount: 1,
      initiativeAdvanceTimeUnit: 'rounds',
    },
  },
  INVENTORY: {
    id: 'preview-inventory',
    type: 'INVENTORY',
    x: 0,
    y: 0,
    w: 220,
    h: 150,
    locked: true,
    data: {
      label: 'Backpack',
      inventoryItems: [
        {
          id: 'item-rope',
          name: 'Silk rope',
          fields: [
            { id: 'field-rope-weight', name: 'Weight', type: 'number', value: 5, reserved: 'weight' },
            { id: 'field-rope-notes', name: 'Notes', type: 'textarea', value: '50 feet' },
          ],
        },
        {
          id: 'item-potion',
          name: 'Healing potion',
          fields: [
            { id: 'field-potion-weight', name: 'Weight', type: 'number', value: 0.5, reserved: 'weight' },
            { id: 'field-potion-value', name: 'Value', type: 'number', value: 50 },
          ],
        },
      ],
      inventoryDefaultFields: [],
      inventoryEncumbrance: {
        enabled: true,
        unit: 'kg',
        localCapacity: 30,
        includeInGlobalLoad: true,
        showGlobalCounter: false,
      },
    },
  },
  INVENTORY_SLOTS: {
    id: 'preview-inventory-slots',
    type: 'INVENTORY_SLOTS',
    x: 0,
    y: 0,
    w: 220,
    h: 220,
    locked: true,
    data: {
      label: 'Equipment',
      inventorySlots: [
        { id: 'slot-head', name: 'Head', x: 34, y: 2, w: 32, h: 22 },
        { id: 'slot-left', name: 'Left hand', x: 2, y: 2, w: 28, h: 70 },
        { id: 'slot-right', name: 'Right hand', x: 70, y: 2, w: 28, h: 70 },
        { id: 'slot-torso', name: 'Torso', x: 34, y: 28, w: 32, h: 44 },
        { id: 'slot-boots', name: 'Boots', x: 34, y: 76, w: 32, h: 22 },
      ],
      inventoryItems: [
        {
          id: 'item-sword',
          slotId: 'slot-right',
          name: 'Longsword',
          fields: [
            { id: 'field-sword-weight', name: 'Weight', type: 'number', value: 1.5, reserved: 'weight' },
            { id: 'field-sword-notes', name: 'Notes', type: 'text', value: '1d8 slashing' },
          ],
        },
        {
          id: 'item-helm',
          slotId: 'slot-head',
          name: 'Iron helm',
          fields: [
            { id: 'field-helm-weight', name: 'Weight', type: 'number', value: 1.2, reserved: 'weight' },
          ],
        },
      ],
      inventoryDefaultFields: [],
      inventoryEncumbrance: {
        enabled: false,
        unit: 'kg',
        includeInGlobalLoad: true,
        showGlobalCounter: false,
      },
    },
  },
  INVENTORY_GRID: {
    id: 'preview-inventory-grid',
    type: 'INVENTORY_GRID',
    x: 0,
    y: 0,
    w: 220,
    h: 180,
    locked: true,
    data: {
      label: 'Inventory',
      inventoryGridColumns: 4,
      inventoryGridRows: 3,
      inventoryItems: [
        {
          id: 'item-sword',
          name: 'Sword',
          shape: [{ x: 0, y: 0 }, { x: 0, y: 1 }],
          gridPosition: { x: 0, y: 0 },
          fields: [{ id: 'field-sword-notes', name: 'Notes', type: 'text', value: 'd6 damage' }],
        },
        {
          id: 'item-ring',
          name: 'Ring',
          shape: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 2, y: 1 }, { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }],
          gridPosition: { x: 1, y: 0 },
          fields: [],
        },
        {
          id: 'item-torch',
          name: 'Torch',
          gridPosition: { x: 2, y: 1 },
          fields: [],
        },
      ],
      inventoryDefaultFields: [],
    },
  },
  COMPENDIUM: {
    id: 'preview-compendium',
    type: 'COMPENDIUM',
    x: 0,
    y: 0,
    w: 220,
    h: 150,
    locked: true,
    data: {
      label: 'Spellbook',
      inventoryItems: [
        {
          id: 'entry-firebolt',
          name: 'Firebolt',
          fields: [
            { id: 'field-firebolt-level', name: 'Level', type: 'number', value: 1 },
            { id: 'field-firebolt-range', name: 'Range', type: 'text', value: '120 ft' },
          ],
        },
        {
          id: 'entry-shield',
          name: 'Shield',
          fields: [
            { id: 'field-shield-level', name: 'Level', type: 'number', value: 1 },
            { id: 'field-shield-time', name: 'Casting time', type: 'text', value: 'Reaction' },
          ],
        },
      ],
      inventoryDefaultFields: [],
    },
  },
  DECK: {
    id: 'preview-deck',
    type: 'DECK',
    x: 0,
    y: 0,
    w: 220,
    h: 126,
    locked: true,
    data: {
      label: 'Deck',
      deckCards: [
        { name: 'Ace of Blades', amount: 1 },
        { name: 'Moon', amount: 2 },
        { name: 'Skull', amount: 1 },
      ],
      deckState: {
        remaining: ['Ace of Blades', 'Moon'],
        discarded: ['Skull'],
      },
      showDeckCards: true,
    },
  },
  DECK_OF_CARDS: {
    id: 'preview-card-table',
    type: 'DECK_OF_CARDS',
    x: 0,
    y: 0,
    w: 180,
    h: 252,
    locked: true,
    data: {
      label: 'Deck of Cards',
      cardTableCards: [
        { id: 'card-moon', title: 'The Moon', symbol: '☾', body: 'Trust the path hidden in shadow.', faceUp: false },
        { id: 'card-blade', title: 'The Blade', symbol: '⚔', body: 'Act before the opening closes.', faceUp: false },
        { id: 'card-star', title: 'North Star', symbol: '✦', body: 'Choose a direction.\nDo not look back.', faceUp: true },
      ],
      cardTableShowDiscard: true,
      cardTableShowGrabAll: true,
    },
  },
  TIMER: {
    id: 'preview-timer',
    type: 'TIMER',
    x: 0,
    y: 0,
    w: 220,
    h: 108,
    locked: true,
    data: {
      label: 'Timer',
      timerElapsed: 272000,
      timerRunning: false,
      timerCountDown: true,
      timerDuration: 600000,
    },
  },
  STEP_DICE: {
    id: 'preview-step-dice',
    type: 'STEP_DICE',
    x: 0,
    y: 0,
    w: 220,
    h: 126,
    locked: true,
    data: {
      label: 'Step Dice',
      stepDiceChain: [4, 6, 8, 10, 12, 20],
      stepDiceItems: [
        { name: 'Agility', currentStep: 2 },
        { name: 'Spirit', currentStep: 3 },
        { name: 'Might', currentStep: 1 },
      ],
    },
  },
  WALLET: {
    id: 'preview-wallet',
    type: 'WALLET',
    x: 0,
    y: 0,
    w: 220,
    h: 130,
    locked: true,
    data: {
      label: 'Wallet',
      walletCurrencies: [
        { name: 'cp', amount: 14, rate: 1 },
        { name: 'sp', amount: 7, rate: 10 },
        { name: 'gp', amount: 35, rate: 10 },
      ],
      walletShowTotal: true,
    },
  },
  THRESHOLD_TRACK: {
    id: 'preview-threshold-track',
    type: 'THRESHOLD_TRACK',
    x: 0,
    y: 0,
    w: 240,
    h: 92,
    locked: true,
    data: {
      label: 'Wounds',
      currentValue: 5,
      minValue: 0,
      maxValue: 10,
      trackStyle: 'steps',
      trackThresholds: [
        { id: 'preview-zone-1', name: 'Bruised', value: 3 },
        { id: 'preview-zone-2', name: 'Hurt', value: 6, modifier: -1 },
        { id: 'preview-zone-3', name: 'Crippled', value: 9, modifier: -2 },
      ],
    },
  },
  XP_LEVEL: {
    id: 'preview-xp-level',
    type: 'XP_LEVEL',
    x: 0,
    y: 0,
    w: 240,
    h: 96,
    locked: true,
    data: {
      label: 'Experience',
      currentValue: 1450,
      xpLevels: [
        { id: 'preview-level-1', xp: 0 },
        { id: 'preview-level-2', xp: 300 },
        { id: 'preview-level-3', xp: 900 },
        { id: 'preview-level-4', xp: 2700 },
      ],
    },
  },
  SKILL_TREE: {
    id: 'preview-skill-tree',
    type: 'SKILL_TREE',
    x: 0,
    y: 0,
    w: 300,
    h: 130,
    locked: true,
    data: {
      label: 'Talents',
      currentValue: 3,
      skillNodes: [
        { id: 'preview-skill-1', name: 'Foundation', cost: 1, requires: [], unlocked: true },
        { id: 'preview-skill-2', name: 'Technique', cost: 1, requires: ['preview-skill-1'], unlocked: true },
        { id: 'preview-skill-3', name: 'Mastery', cost: 2, requires: ['preview-skill-2'], unlocked: false },
        { id: 'preview-skill-4', name: 'Specialty', cost: 2, requires: ['preview-skill-1'], unlocked: false },
      ],
    },
  },
  DICE_POOL: {
    id: 'preview-dice-pool',
    type: 'DICE_POOL',
    x: 0,
    y: 0,
    w: 240,
    h: 130,
    locked: true,
    data: {
      label: 'Dice pool',
      dicePoolFaces: 10,
      dicePoolRule: 'successes',
      dicePoolTarget: 8,
      dicePoolOnesCancel: true,
      dicePoolComponents: [
        { id: 'preview-pool-1', name: 'Strength', dice: 3, active: true },
        { id: 'preview-pool-2', name: 'Brawl', dice: 2, active: true },
        { id: 'preview-pool-3', name: 'Knife', dice: 1, active: false },
      ],
    },
  },
  CALENDAR: {
    id: 'preview-calendar',
    type: 'CALENDAR',
    x: 0,
    y: 0,
    w: 240,
    h: 220,
    locked: true,
    data: {
      label: 'Calendar',
      calendarMode: 'gregorian',
      calendarTime: Date.UTC(2026, 9, 16, 18, 30) / 1000,
      calendarViews: ['month'],
      calendarNotes: [
        { id: 'preview-note-1', time: Date.UTC(2026, 9, 21, 12) / 1000, title: 'Festival' },
        { id: 'preview-note-2', time: Date.UTC(2026, 9, 31, 20) / 1000, title: 'Full moon', color: '#9333ea' },
      ],
    },
  },
};

export function renderWidget(widget: Widget) {
  const props = {
    widget,
    mode: 'play' as const,
    width: widget.w || 220,
    height: widget.h || 120,
  };

  switch (widget.type) {
    case 'NUMBER': return <NumberWidget {...props} showFieldControls={false} />;
    case 'NUMBER_DISPLAY': return <NumberDisplayWidget {...props} showFieldControls={false} />;
    case 'LABEL': return <LabelWidget widget={widget} />;
    case 'LIST': return <ListWidget {...props} showFieldControls={false} />;
    case 'TEXT': return <TextWidget {...props} showFieldControls={false} />;
    case 'CHECKBOX': return <CheckboxWidget {...props} showFieldControls={false} interactive={false} />;
    case 'HEALTH_BAR': return <HealthBarWidget {...props} interactive={false} />;
    case 'DICE_ROLLER': return <DiceRollerWidget {...props} interactive={false} />;
    case 'DICE_TRAY': return <DiceTrayWidget {...props} interactive={false} />;
    case 'SPELL_SLOT': return <SpellSlotWidget {...props} />;
    case 'ACTIONS': return <ActionsWidget {...props} interactive={false} />;
    case 'IMAGE': return <ImageWidget {...props} showUploadControl={false} />;
    case 'POOL': return <PoolWidget {...props} showFieldControls={false} interactive={false} />;
    case 'TOGGLE': return <ToggleWidget {...props} interactive={false} />;
    case 'TOGGLE_GROUP': return <ConditionWidget {...props} showFieldControls={false} interactive={false} />;
    case 'TABLE': return <TableWidget {...props} />;
    case 'TIME_TRACKER': return <TimeTrackerWidget {...props} />;
    case 'FORM': return <FormWidget {...props} showFieldControls={false} />;
    case 'MIXED_FIELDS': return <MixedFieldsWidget {...props} showFieldControls={false} interactive={false} />;
    case 'REST_BUTTON': return <RestButtonWidget {...props} />;
    case 'EVENT_BUTTON': return <EventButtonWidget {...props} interactive={false} />;
    case 'PROGRESS_BAR': return <ProgressBarWidget {...props} interactive={false} />;
    case 'PROGRESS_CLOCK': return <ProgressClockWidget {...props} interactive={false} showFieldControls={false} />;
    case 'MAP_SKETCHER': return <MapSketcherWidget {...props} />;
    case 'GRID_MAP': return <GridMapWidget {...props} interactive={false} />;
    case 'ROLL_TABLE': return <RollTableWidget {...props} />;
    case 'INITIATIVE_TRACKER': return <InitiativeTrackerWidget {...props} />;
    case 'INVENTORY': return <InventoryWidget {...props} showFieldControls={false} interactive={false} />;
    case 'COMPENDIUM': return <InventoryWidget {...props} showFieldControls={false} interactive={false} />;
    case 'INVENTORY_SLOTS': return <InventorySlotsWidget {...props} showFieldControls={false} interactive={false} />;
    case 'INVENTORY_GRID': return <InventoryGridWidget {...props} showFieldControls={false} interactive={false} />;
    case 'DECK': return <DeckWidget {...props} />;
    case 'DECK_OF_CARDS': return <CardTableWidget {...props} interactive={false} render3D={false} showControls previewOnly />;
    case 'TIMER': return <TimerWidget {...props} />;
    case 'STEP_DICE': return <StepDiceWidget {...props} showFieldControls={false} interactive={false} />;
    case 'WALLET': return <WalletWidget {...props} interactive={false} />;
    case 'THRESHOLD_TRACK': return <ThresholdTrackWidget {...props} interactive={false} />;
    case 'XP_LEVEL': return <ExperienceLevelWidget {...props} interactive={false} />;
    case 'SKILL_TREE': return <SkillTreeWidget {...props} interactive={false} />;
    case 'DICE_POOL': return <DicePoolWidget {...props} interactive={false} />;
    case 'CALENDAR': return <CalendarWidget {...props} interactive={false} />;
    default: return null;
  }
}

export default function WidgetTooltipPreview({ type }: { type: WidgetType }) {
  const widget = PREVIEW_WIDGETS[type];

  return (
    <div className={`pointer-events-none${type === 'DECK_OF_CARDS' ? ' widget-tooltip-preview--deck-of-cards' : ''}`}>
      <div
        className="bg-theme-paper text-theme-ink border-[length:var(--border-width)] border-theme-border rounded-theme shadow-theme overflow-hidden"
        style={{
          width: `${widget.w || 220}px`,
          height: `${widget.h || 120}px`,
        }}
      >
        <div className="widget-content">{renderWidget(widget)}</div>
      </div>
    </div>
  );
}

const TEMPLATE_PREVIEW_MAX_WIDTH = 240;
const TEMPLATE_PREVIEW_MAX_HEIGHT = 280;

interface TemplatePreviewItem {
  widget: Widget;
  x: number;
  y: number;
}

function getTemplatePreviewItems(template: AnyTemplate): TemplatePreviewItem[] {
  const toItem = (type: WidgetType, index: number, data: any, w: number | undefined, h: number | undefined, x: number, y: number): TemplatePreviewItem => {
    const fallback = PREVIEW_WIDGETS[type];
    return {
      widget: {
        id: `preview-template-${index}`,
        type,
        x: 0,
        y: 0,
        w: w || fallback?.w || 220,
        h: h || fallback?.h || 120,
        locked: true,
        data: data ?? {},
      },
      x,
      y,
    };
  };

  if (isGroupTemplate(template)) {
    return template.widgets.map((item, index) => toItem(item.type, index, item.data, item.w, item.h, item.relativeX, item.relativeY));
  }
  return [toItem(template.type, 0, { ...template.data, label: template.data?.label || template.name }, template.w, template.h, 0, 0)];
}

export function TemplateTooltipPreview({ template }: { template: AnyTemplate }) {
  const items = getTemplatePreviewItems(template);
  if (items.length === 0) return null;

  const minX = Math.min(...items.map((item) => item.x));
  const minY = Math.min(...items.map((item) => item.y));
  const boxWidth = Math.max(...items.map((item) => item.x - minX + (item.widget.w || 0)));
  const boxHeight = Math.max(...items.map((item) => item.y - minY + (item.widget.h || 0)));
  const scale = Math.min(1, TEMPLATE_PREVIEW_MAX_WIDTH / boxWidth, TEMPLATE_PREVIEW_MAX_HEIGHT / boxHeight);

  return (
    <div
      className="pointer-events-none relative"
      style={{ width: `${boxWidth * scale}px`, height: `${boxHeight * scale}px` }}
    >
      <div
        className="absolute left-0 top-0"
        style={{ width: `${boxWidth}px`, height: `${boxHeight}px`, transform: `scale(${scale})`, transformOrigin: 'top left' }}
      >
        {items.map(({ widget, x, y }) => (
          <div
            key={widget.id}
            className="absolute bg-theme-paper text-theme-ink border-[length:var(--border-width)] border-theme-border rounded-theme shadow-theme overflow-hidden"
            style={{ left: `${x - minX}px`, top: `${y - minY}px`, width: `${widget.w}px`, height: `${widget.h}px` }}
          >
            <div className="widget-content">{renderWidget(widget)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}