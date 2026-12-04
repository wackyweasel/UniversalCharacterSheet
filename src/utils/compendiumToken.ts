import { v4 as uuidv4 } from 'uuid';
import type {
  CompendiumTokenConfig,
  GridMapToken,
  GridMapTokenAttribute,
  InventoryFieldTemplate,
  InventoryItem,
} from '../types';
import { createInventoryFieldTemplate } from './inventory';
import { gameIconToImageDataUrl, type ItemArtFields } from './gameIcons';

export const GRID_MAP_COMPENDIUM_DRAG_EVENT = 'ucs:grid-map-compendium-drag';
export const GRID_MAP_COMPENDIUM_DROP_EVENT = 'ucs:grid-map-compendium-drop';

export interface GridMapCompendiumDragDetail {
  widgetId: string | null;
  clientX: number;
  clientY: number;
  item: InventoryItem;
  sectionDefaultToken?: CompendiumTokenConfig;
}

export interface GridMapCompendiumDropDetail {
  widgetId: string;
  clientX: number;
  clientY: number;
  item: InventoryItem;
  sectionDefaultToken?: CompendiumTokenConfig;
}

export function dispatchGridMapCompendiumDrag(detail: GridMapCompendiumDragDetail | null) {
  window.dispatchEvent(new CustomEvent<GridMapCompendiumDragDetail | null>(GRID_MAP_COMPENDIUM_DRAG_EVENT, { detail }));
}

export function dispatchGridMapCompendiumDrop(detail: GridMapCompendiumDropDetail) {
  window.dispatchEvent(new CustomEvent<GridMapCompendiumDropDetail>(GRID_MAP_COMPENDIUM_DROP_EVENT, { detail }));
}

export interface CompendiumTemplatePreset {
  id: string;
  label: string;
  fields: () => InventoryFieldTemplate[];
  token: CompendiumTokenConfig;
}

function makeTemplateField(name: string, type: 'text' | 'number' | 'checkbox', defaultValue: string | number | boolean): InventoryFieldTemplate {
  return { ...createInventoryFieldTemplate(name, type), defaultValue };
}

export const COMPENDIUM_TEMPLATE_PRESETS: CompendiumTemplatePreset[] = [
  {
    id: 'fantasy-enemy',
    label: 'Fantasy Enemy',
    fields: () => [
      makeTemplateField('HP', 'number', 10),
      makeTemplateField('AC', 'number', 12),
      makeTemplateField('Init', 'number', 0),
      makeTemplateField('Speed', 'text', '30 ft'),
      makeTemplateField('Attack', 'text', ''),
    ],
    token: { color: '#dc2626', size: 'medium', hpGmOnly: true },
  },
  {
    id: 'scifi-enemy',
    label: 'Sci-Fi / Horror Enemy',
    fields: () => [
      makeTemplateField('HP', 'number', 15),
      makeTemplateField('Armor', 'number', 0),
      makeTemplateField('Combat', 'number', 40),
      makeTemplateField('Instinct', 'number', 30),
      makeTemplateField('Attack', 'text', ''),
    ],
    token: { color: '#b91c1c', size: 'medium', hpGmOnly: true },
  },
  {
    id: 'simple-npc',
    label: 'Simple NPC',
    fields: () => [
      makeTemplateField('HP', 'number', 8),
      makeTemplateField('Defense', 'number', 10),
      makeTemplateField('Init', 'number', 0),
    ],
    token: { color: '#d97706', size: 'medium', hpGmOnly: true },
  },
];

const HP_NAMES = new Set(['hp', 'health', 'hit points', 'hitpoints', 'max hp', 'vitality', 'life', 'wounds', 'vigor']);
const AC_NAMES = new Set(['ac', 'armor class', 'armour class', 'armor', 'armour', 'defense', 'defence', 'evasion', 'guard']);
const INIT_NAMES = new Set(['init', 'initiative', 'ini', 'init bonus', 'initiative bonus', 'reflex']);
const STRESS_NAMES = new Set(['stress', 'sanity', 'san', 'strain', 'resolve', 'morale']);

function normalizeFieldName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function parseFraction(raw: string | number | boolean): { value: number; max: number } | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const rounded = Math.max(0, Math.round(raw));
    return { value: rounded, max: rounded };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const slash = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
    if (slash) {
      const value = Math.max(0, Math.round(Number(slash[1])));
      const max = Math.max(0, Math.round(Number(slash[2])));
      return { value, max };
    }
    const plain = Number(trimmed);
    if (trimmed !== '' && Number.isFinite(plain)) {
      const rounded = Math.max(0, Math.round(plain));
      return { value: rounded, max: rounded };
    }
  }
  return null;
}

function parseNumeric(raw: string | number | boolean): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/^\+/, '');
    if (cleaned === '') return null;
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Generates a unique token name when spawning multiple copies of the same Compendium enemy:
 * first copy is "Goblin", second is "Goblin 2", third is "Goblin 3", etc.
 */
export function getNextNumberedTokenName(
  baseName: string,
  existingTokens: readonly Pick<GridMapToken, 'name'>[],
): string {
  const clean = baseName.trim() || 'Token';
  const existingLower = new Set(existingTokens.map((t) => t.name.trim().toLowerCase()));
  if (!existingLower.has(clean.toLowerCase())) return clean;
  let suffix = 2;
  while (existingLower.has(`${clean} ${suffix}`.toLowerCase())) {
    suffix += 1;
  }
  return `${clean} ${suffix}`;
}

/**
 * Merges an entry's token config over its section's default token config. Unless the entry has its own token image,
 * the token shows the entry's image or icon.
 */
export function resolveCompendiumTokenConfig(
  itemToken?: CompendiumTokenConfig,
  sectionDefaultToken?: CompendiumTokenConfig,
  fallbackColor = '#dc2626',
  itemArt?: ItemArtFields,
): Required<Pick<CompendiumTokenConfig, 'color' | 'size' | 'hpGmOnly'>> & Pick<CompendiumTokenConfig, 'image' | 'hidden' | 'visionRadius'> {
  return {
    color: itemToken?.color || sectionDefaultToken?.color || fallbackColor,
    size: itemToken?.size || sectionDefaultToken?.size || 'medium',
    image: itemToken?.image || itemArt?.image || gameIconToImageDataUrl(itemArt?.icon, itemArt?.iconColor) || sectionDefaultToken?.image,
    hidden: itemToken?.hidden ?? sectionDefaultToken?.hidden,
    visionRadius: itemToken?.visionRadius ?? sectionDefaultToken?.visionRadius,
    hpGmOnly: itemToken?.hpGmOnly ?? sectionDefaultToken?.hpGmOnly ?? true,
  };
}

/**
 * Converts a Compendium entry (and optional section default token settings) into a ready-to-drop GridMapToken.
 * Automatically builds HP/Stress bars, AC/Init pills, and preserves other stat-block fields on the token.
 */
export function createGridMapTokenFromCompendiumItem(
  item: InventoryItem,
  options: {
    column: number;
    row: number;
    sectionDefaultToken?: CompendiumTokenConfig;
    existingTokens?: readonly GridMapToken[];
    defaultColor?: string;
  },
): GridMapToken {
  const config = resolveCompendiumTokenConfig(item.token, options.sectionDefaultToken, options.defaultColor || '#dc2626', item);
  const name = getNextNumberedTokenName(item.name, options.existingTokens ?? []);
  const attributes: GridMapTokenAttribute[] = [];

  for (const field of item.fields) {
    const fieldName = field.name.trim();
    if (!fieldName) continue;
    if (field.reserved === 'weight') continue;
    const normalized = normalizeFieldName(fieldName);

    if (field.type === 'checkbox') {
      if (field.value === true) {
        attributes.push({
          id: uuidv4(),
          kind: 'condition',
          name: fieldName.slice(0, 24),
          color: '#f97316',
          showOnToken: true,
          visibleToPlayers: true,
        });
      }
      continue;
    }

    if (HP_NAMES.has(normalized)) {
      const frac = parseFraction(field.value);
      if (frac && frac.max > 0) {
        attributes.push({
          id: uuidv4(),
          kind: 'bar',
          name: 'HP',
          value: frac.value,
          max: frac.max,
          color: '#ef4444',
          showOnToken: true,
          visibleToPlayers: !config.hpGmOnly,
        });
        continue;
      }
    }

    if (STRESS_NAMES.has(normalized)) {
      const frac = parseFraction(field.value);
      if (frac && frac.max > 0) {
        attributes.push({
          id: uuidv4(),
          kind: 'bar',
          name: fieldName.slice(0, 24),
          value: frac.value,
          max: frac.max,
          color: '#8b5cf6',
          showOnToken: true,
          visibleToPlayers: !config.hpGmOnly,
        });
        continue;
      }
    }

    if (AC_NAMES.has(normalized)) {
      const num = parseNumeric(field.value);
      if (num !== null) {
        attributes.push({
          id: uuidv4(),
          kind: 'number',
          name: fieldName.slice(0, 24),
          value: num,
          color: '#0ea5e9',
          showOnToken: true,
          visibleToPlayers: !config.hpGmOnly,
        });
        continue;
      }
    }

    if (INIT_NAMES.has(normalized)) {
      const num = parseNumeric(field.value);
      if (num !== null) {
        attributes.push({
          id: uuidv4(),
          kind: 'number',
          name: 'Init',
          value: num,
          color: '#f59e0b',
          showOnToken: false,
          visibleToPlayers: false,
        });
        continue;
      }
    }

    if (field.type === 'number') {
      const num = parseNumeric(field.value);
      if (num !== null) {
        attributes.push({
          id: uuidv4(),
          kind: 'number',
          name: fieldName.slice(0, 24),
          value: num,
          color: '#64748b',
          showOnToken: false,
          visibleToPlayers: !config.hpGmOnly,
        });
      }
    } else if (typeof field.value === 'string' && field.value.trim() !== '') {
      attributes.push({
        id: uuidv4(),
        kind: 'text',
        name: fieldName.slice(0, 24),
        value: field.value.trim().slice(0, 40),
        color: '#64748b',
        showOnToken: false,
        visibleToPlayers: !config.hpGmOnly,
      });
    }
  }

  return {
    id: uuidv4(),
    name,
    color: config.color,
    size: config.size,
    ...(config.image ? { image: config.image } : {}),
    column: options.column,
    row: options.row,
    showName: true,
    ...(config.hidden ? { hidden: true } : {}),
    ...(config.visionRadius !== undefined ? { visionRadius: config.visionRadius } : {}),
    linkedInitiativeName: name,
    sourceCompendiumItemId: item.id,
    attributes,
  };
}
