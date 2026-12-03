import type { WidgetType } from '../types';

export type WidgetCategory = 'Character Info' | 'Combat' | 'Trackers & Resources' | 'Buttons' | 'Gear & Abilities' | 'Notes & Layout' | 'Randomize' | 'Time Management' | 'Mapping' | 'Legacy';

export interface WidgetOption {
  type: WidgetType;
  label: string;
  category: WidgetCategory;
  keywords?: string;
}

export const WIDGET_OPTIONS: WidgetOption[] = [
  { type: 'IMAGE', label: 'Image', category: 'Character Info', keywords: 'portrait picture artwork' },
  { type: 'FORM', label: 'Fields & stats', category: 'Character Info', keywords: 'form attributes scores details' },
  { type: 'NUMBER_DISPLAY', label: 'Number display', category: 'Character Info', keywords: 'formula calculated total' },
  { type: 'XP_LEVEL', label: 'XP & level', category: 'Character Info', keywords: 'experience points level up advancement progression milestone' },
  { type: 'HEALTH_BAR', label: 'Health bar', category: 'Combat', keywords: 'hp wounds damage' },
  { type: 'ACTIONS', label: 'Actions', category: 'Combat', keywords: 'action economy turn bonus action reaction movement free action points combat round' },
  { type: 'TOGGLE_GROUP', label: 'Conditions', category: 'Combat', keywords: 'status toggle effects' },
  { type: 'SPELL_SLOT', label: 'Spell slots', category: 'Combat', keywords: 'magic casting' },
  { type: 'THRESHOLD_TRACK', label: 'Threshold track', category: 'Combat', keywords: 'doom stress sanity corruption wounds damage zones levels penalty notches track' },
  { type: 'NUMBER', label: 'Number tracker', category: 'Trackers & Resources', keywords: 'counter value resource' },
  { type: 'MIXED_FIELDS', label: 'Mixed fields', category: 'Trackers & Resources', keywords: 'form text number progress resource dice menu dropdown combined' },
  { type: 'POOL', label: 'Resource pool', category: 'Trackers & Resources', keywords: 'tokens points mana' },
  { type: 'PROGRESS_BAR', label: 'Progress bar', category: 'Trackers & Resources', keywords: 'clock advancement track' },
  { type: 'PROGRESS_CLOCK', label: 'Progress clocks', category: 'Trackers & Resources', keywords: 'blades in the dark pie chart segments countdown danger project track' },
  { type: 'TOGGLE', label: 'Switch', category: 'Trackers & Resources', keywords: 'toggle on off boolean state flag' },
  { type: 'REST_BUTTON', label: 'Rest button', category: 'Buttons', keywords: 'reset recover refresh' },
  { type: 'EVENT_BUTTON', label: 'Event button', category: 'Buttons', keywords: 'events trigger run action automation macro click press activate ability' },
  { type: 'INVENTORY', label: 'Inventory', category: 'Gear & Abilities', keywords: 'items equipment backpack hands horse encumbrance weight' },
  { type: 'INVENTORY_SLOTS', label: 'Equipment', category: 'Gear & Abilities', keywords: 'inventory slots gear equipped slots head torso hands rings amulet boots armor' },
  { type: 'INVENTORY_GRID', label: 'Mausritter inventory', category: 'Gear & Abilities', keywords: 'grid inventory mausritter mouse items shapes tetris squares pack paws body slots spatial' },
  { type: 'WALLET', label: 'Wallet', category: 'Gear & Abilities', keywords: 'money coins currency gold silver copper cp sp gp purse funds' },
  { type: 'COMPENDIUM', label: 'Codex', category: 'Gear & Abilities', keywords: 'compendium entries cards spells talents skills abilities feats powers enemies monsters stat blocks bestiary reference collection catalog library' },
  { type: 'SKILL_TREE', label: 'Skill tree', category: 'Gear & Abilities', keywords: 'talents perks abilities upgrades advancement prerequisites unlock points progression' },
  { type: 'TEXT', label: 'Notes', category: 'Notes & Layout', keywords: 'text biography description' },
  { type: 'LIST', label: 'List', category: 'Notes & Layout', keywords: 'abilities equipment simple entries' },
  { type: 'CHECKBOX', label: 'Checklist', category: 'Notes & Layout', keywords: 'check marks tasks' },
  { type: 'TABLE', label: 'Table', category: 'Notes & Layout', keywords: 'grid reference data' },
  { type: 'LABEL', label: 'Label', category: 'Notes & Layout', keywords: 'header heading title section' },
  { type: 'DICE_ROLLER', label: 'Dice roller', category: 'Randomize', keywords: 'roll formula check' },
  { type: 'DICE_TRAY', label: 'Dice tray', category: 'Randomize', keywords: 'roll dice' },
  { type: 'STEP_DICE', label: 'Step dice', category: 'Randomize', keywords: 'die rating savage' },
  { type: 'DICE_POOL', label: 'Dice pool', category: 'Randomize', keywords: 'successes world of darkness shadowrun year zero blades in the dark d10 d6 hits botch traits attribute skill' },
  { type: 'ROLL_TABLE', label: 'Roll table', category: 'Randomize', keywords: 'random result generator' },
  { type: 'DECK', label: 'Legacy Deck of Cards', category: 'Legacy', keywords: 'draw shuffle cards' },
  { type: 'DECK_OF_CARDS', label: 'Deck of Cards', category: 'Randomize', keywords: 'cards deck tabletop flip drag discard' },
  { type: 'INITIATIVE_TRACKER', label: 'Initiative tracker', category: 'Time Management', keywords: 'combat turn order' },
  { type: 'CALENDAR', label: 'Calendar & clock', category: 'Time Management', keywords: 'date time day night hour week month year season world clock campaign travel downtime advance rewind' },
  { type: 'TIMER', label: 'Timer', category: 'Time Management', keywords: 'countdown time' },
  { type: 'TIME_TRACKER', label: 'Temporary effects', category: 'Time Management', keywords: 'duration rounds conditions' },
  { type: 'GRID_MAP', label: 'Grid map', category: 'Mapping', keywords: 'battle vtt tokens walls tactical' },
  { type: 'MAP_SKETCHER', label: 'Map sketcher', category: 'Mapping', keywords: 'draw map diagram' },
];

export const WIDGET_CATEGORIES: WidgetCategory[] = ['Character Info', 'Combat', 'Trackers & Resources', 'Buttons', 'Gear & Abilities', 'Notes & Layout', 'Randomize', 'Time Management', 'Mapping', 'Legacy'];

const WIDGET_LABELS = Object.fromEntries(
  WIDGET_OPTIONS.map(({ type, label }) => [type, label]),
) as Record<WidgetType, string>;

export function getWidgetTypeLabel(type: WidgetType): string {
  return WIDGET_LABELS[type] || type;
}