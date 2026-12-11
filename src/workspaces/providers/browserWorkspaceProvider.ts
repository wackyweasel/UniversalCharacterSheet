import type { Character } from '../../types';
import type { CustomTheme } from '../../store/useCustomThemeStore';
import type { AnyTemplate } from '../../store/useTemplateStore';
import type { UserPreset } from '../../store/useUserPresetStore';
import { migrateCharacter } from '../../utils/characterClone';
import type { StorageWorkspace, StoredWorkspaceMode, WorkspaceCharacterTimeline } from '../types';
import { createWorkspaceDocument } from '../workspaceDocument';
import type { WorkspaceProvider } from './types';

export const BROWSER_WORKSPACE_ID = 'browser';
export const BROWSER_WORKSPACE_NAME = 'Browser';

const CHARACTER_STORAGE_KEY = 'ucs:store';
const TIMELINE_STORAGE_KEY = 'ucs:timeline';
const LIBRARIES_STORAGE_KEY = 'ucs:browser-workspace-libraries';
const LEGACY_CUSTOM_THEMES_STORAGE_KEY = 'ucs:custom-themes';
const LEGACY_TEMPLATES_STORAGE_KEY = 'ucs:templates';
const LEGACY_USER_PRESETS_STORAGE_KEY = 'ucs:userPresets';
const BROWSER_WORKSPACE_STORAGE_KEYS = [
  CHARACTER_STORAGE_KEY,
  TIMELINE_STORAGE_KEY,
  LIBRARIES_STORAGE_KEY,
  LEGACY_CUSTOM_THEMES_STORAGE_KEY,
  LEGACY_TEMPLATES_STORAGE_KEY,
  LEGACY_USER_PRESETS_STORAGE_KEY,
];

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

interface BrowserCharacterData {
  characters?: Character[];
  activeCharacterId?: string | null;
  mode?: StoredWorkspaceMode;
}

interface BrowserTimelineData {
  eventsByCharacter?: Record<string, WorkspaceCharacterTimeline>;
  orderNewestFirst?: boolean;
  showFormulas?: boolean;
  showEvents?: boolean;
  showToasts?: boolean;
}

interface BrowserLibraryData {
  customThemes?: CustomTheme[];
  templates?: AnyTemplate[];
  userPresets?: UserPreset[];
}

function parseStoredValue<T>(storage: StorageLike, key: string): T | null {
  const raw = storage.getItem(key);
  if (!raw) return null;
  return JSON.parse(raw) as T;
}

export function createBrowserWorkspace(now = new Date()): StorageWorkspace {
  const timestamp = now.toISOString();
  return {
    id: BROWSER_WORKSPACE_ID,
    name: BROWSER_WORKSPACE_NAME,
    provider: 'browser',
    createdAt: timestamp,
    lastOpenedAt: timestamp,
  };
}

export function resetBrowserWorkspaceStorage(storage: Pick<Storage, 'removeItem'> = localStorage): void {
  BROWSER_WORKSPACE_STORAGE_KEYS.forEach((key) => storage.removeItem(key));
}

export function createBrowserWorkspaceProvider(storage: StorageLike = localStorage): WorkspaceProvider {
  const written = new Map<string, { sources: unknown[]; serialized: string }>();

  // localStorage writes are synchronous disk I/O, so skip keys whose content is unchanged.
  // `sources` lets us skip serializing too while the same in-memory data is still what is stored.
  const writeIfChanged = (key: string, sources: unknown[], serialize: () => string) => {
    const known = written.get(key);
    if (known && known.sources.every((source, index) => source === sources[index]) && storage.getItem(key) === known.serialized) return;
    const serialized = serialize();
    if (storage.getItem(key) !== serialized) storage.setItem(key, serialized);
    written.set(key, { sources, serialized });
  };

  return {
    async load(workspace) {
      const characterData = parseStoredValue<BrowserCharacterData>(storage, CHARACTER_STORAGE_KEY);
      const timelineData = parseStoredValue<BrowserTimelineData>(storage, TIMELINE_STORAGE_KEY);
      const libraryData = parseStoredValue<BrowserLibraryData>(storage, LIBRARIES_STORAGE_KEY);
      const legacyTemplates = parseStoredValue<{ templates?: AnyTemplate[] }>(storage, LEGACY_TEMPLATES_STORAGE_KEY);
      const legacyUserPresets = parseStoredValue<{ userPresets?: UserPreset[] }>(storage, LEGACY_USER_PRESETS_STORAGE_KEY);
      const characters = (characterData?.characters ?? []).map(migrateCharacter);

      return {
        document: createWorkspaceDocument({
          workspaceId: workspace.id,
          name: workspace.name,
          characters,
          eventsByCharacter: timelineData?.eventsByCharacter ?? {},
          activeCharacterId: characterData?.activeCharacterId,
          mode: characterData?.mode,
          customThemes: libraryData?.customThemes
            ?? parseStoredValue<CustomTheme[]>(storage, LEGACY_CUSTOM_THEMES_STORAGE_KEY)
            ?? [],
          templates: libraryData?.templates ?? legacyTemplates?.templates ?? [],
          userPresets: libraryData?.userPresets ?? legacyUserPresets?.userPresets ?? [],
        }),
        fingerprint: null,
      };
    },

    async save(_workspace, document) {
      writeIfChanged(CHARACTER_STORAGE_KEY, [document.characters, document.activeCharacterId, document.mode], () => JSON.stringify({
        characters: document.characters,
        activeCharacterId: document.activeCharacterId,
        mode: document.activeCharacterId ? document.mode : 'play',
      }));

      writeIfChanged(TIMELINE_STORAGE_KEY, [document.eventsByCharacter], () => {
        const currentTimeline = parseStoredValue<BrowserTimelineData>(storage, TIMELINE_STORAGE_KEY);
        return JSON.stringify({
          eventsByCharacter: document.eventsByCharacter,
          orderNewestFirst: currentTimeline?.orderNewestFirst ?? false,
          showFormulas: currentTimeline?.showFormulas ?? true,
          showEvents: currentTimeline?.showEvents,
          showToasts: currentTimeline?.showToasts,
        });
      });

      writeIfChanged(LIBRARIES_STORAGE_KEY, [document.customThemes, document.templates, document.userPresets], () => JSON.stringify({
        customThemes: document.customThemes ?? [],
        templates: document.templates ?? [],
        userPresets: document.userPresets ?? [],
      }));

      return { fingerprint: null };
    },
  };
}