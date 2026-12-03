import { create } from 'zustand';

const STORAGE_KEY = 'ucs:hide-attached-edges';
const LAYOUT_LOCK_STORAGE_KEY = 'ucs:layout-locked';

interface SheetSettingsState {
  hideAttachedEdges: boolean;
  setHideAttachedEdges: (hidden: boolean) => void;
  /** Canvas only: hides header edit buttons and disables moving, resizing and attaching widgets. */
  layoutLocked: boolean;
  setLayoutLocked: (locked: boolean) => void;
}

const loadFlag = (key: string) => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'false') === true;
  } catch {
    return false;
  }
};

const saveFlag = (key: string, value: boolean) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Keep the in-memory preference when storage is unavailable.
  }
};

export const useSheetSettingsStore = create<SheetSettingsState>((set) => ({
  hideAttachedEdges: loadFlag(STORAGE_KEY),
  setHideAttachedEdges: (hidden) => {
    saveFlag(STORAGE_KEY, hidden);
    set({ hideAttachedEdges: hidden });
  },
  layoutLocked: loadFlag(LAYOUT_LOCK_STORAGE_KEY),
  setLayoutLocked: (locked) => {
    saveFlag(LAYOUT_LOCK_STORAGE_KEY, locked);
    set({ layoutLocked: locked });
  },
}));
