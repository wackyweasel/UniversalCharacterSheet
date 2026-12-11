import { create } from 'zustand';
import { useStore } from './useStore';
import { useTelemetryStore } from './useTelemetryStore';
import { getCoveringSnapshotId } from './useUndoStore';

export type TimelineVisibility = 'public' | 'whisper' | 'secret';

export interface TimelineEvent {
  id: string;
  timestamp: number;
  widgetLabel: string;
  widgetType: string;
  description: string;
  icon: string;
  /** Undo snapshot that reverts the change this event describes. */
  undoId?: string;
  /** Character event that logged this entry. */
  characterEventId?: string;
  /** Who made the change, for entries logged during a live session. */
  author?: string;
  authorColor?: string;
  /** Visibility in live sessions: public (default), whisper (player -> GM only), or secret (GM local only). */
  visibility?: TimelineVisibility;
}

/** Lets a live session name the author of local entries and share them with the others. */
export interface LiveTimelineBridge {
  authorFor(characterId: string): { author: string; authorColor: string; visibility?: TimelineVisibility } | null;
  publish(characterId: string, entry: Pick<TimelineEvent, 'widgetLabel' | 'widgetType' | 'description' | 'icon'>, visibility?: TimelineVisibility): void;
}

let liveTimelineBridge: LiveTimelineBridge | null = null;

export function setLiveTimelineBridge(bridge: LiveTimelineBridge | null): void {
  liveTimelineBridge = bridge;
}

/** Per-character timeline data */
export interface CharacterTimeline {
  events: TimelineEvent[];
  nextId: number;
}

export function getTimelineDayKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

interface TimelineState {
  /** Events keyed by character ID */
  eventsByCharacter: Record<string, CharacterTimeline>;
  isOpen: boolean;
  orderNewestFirst: boolean;
  showFormulas: boolean;
  /** Shows entries logged by character events. */
  showEvents: boolean;
  showToasts: boolean;
  
  addEvent: (characterId: string, event: Omit<TimelineEvent, 'id' | 'timestamp'>, options?: { remote?: boolean }) => void;
  removeEvent: (characterId: string, eventId: string) => void;
  removeEventsByUndoId: (characterId: string, undoId: string) => TimelineEvent[];
  clearEventsForDay: (characterId: string, dayKey: string) => void;
  restoreEvents: (characterId: string, events: TimelineEvent[]) => void;
  clearEvents: (characterId: string) => void;
  toggleOpen: () => void;
  setOpen: (open: boolean) => void;
  toggleOrder: () => void;
  toggleShowFormulas: () => void;
  toggleShowEvents: () => void;
  toggleShowToasts: () => void;
  replaceWorkspaceEvents: (eventsByCharacter: Record<string, CharacterTimeline>) => void;
}

const STORAGE_KEY = 'ucs:timeline';

// Load persisted state from localStorage
function loadPersistedState(): { eventsByCharacter: Record<string, CharacterTimeline>; orderNewestFirst: boolean; showFormulas: boolean; showEvents: boolean; showToasts: boolean } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { eventsByCharacter: {}, orderNewestFirst: false, showFormulas: true, showEvents: true, showToasts: false };
    const data = JSON.parse(raw);

    // Migrate from old single-list format
    if (Array.isArray(data.events)) {
      return { eventsByCharacter: {}, orderNewestFirst: data.orderNewestFirst ?? false, showFormulas: data.showFormulas ?? true, showEvents: data.showEvents ?? true, showToasts: data.showToasts ?? false };
    }

    return {
      eventsByCharacter: data.eventsByCharacter && typeof data.eventsByCharacter === 'object'
        ? data.eventsByCharacter
        : {},
      orderNewestFirst: data.orderNewestFirst ?? false,
      showFormulas: data.showFormulas ?? true,
      showEvents: data.showEvents ?? true,
      showToasts: data.showToasts ?? false,
    };
  } catch {
    return { eventsByCharacter: {}, orderNewestFirst: false, showFormulas: true, showEvents: true, showToasts: false };
  }
}

const persisted = loadPersistedState();

function recordTimelineEvent(eventName: string, metadata?: Record<string, string | number | boolean | null | undefined>) {
  const storeState = useStore.getState();
  const characterId = storeState.activeCharacterId;
  if (characterId && storeState.transientCharacterIds.includes(characterId)) return;

  const character = characterId ? storeState.characters.find(c => c.id === characterId) : undefined;
  useTelemetryStore.getState().recordEvent({
    eventName,
    category: 'timeline',
    characterId: characterId ?? null,
    sheetId: character?.activeSheetId ?? null,
    mode: storeState.mode,
    source: 'timeline_sidebar',
    metadata,
  });
}

export const useTimelineStore = create<TimelineState>((set, get) => ({
  eventsByCharacter: persisted.eventsByCharacter,
  isOpen: false,
  orderNewestFirst: persisted.orderNewestFirst,
  showFormulas: persisted.showFormulas,
  showEvents: persisted.showEvents,
  showToasts: persisted.showToasts,
  
  addEvent: (characterId, event, options) => {
    // Entries that arrive from other participants already carry their author and are not shared again.
    const live = options?.remote ? null : liveTimelineBridge?.authorFor(characterId) ?? null;
    set((state) => {
      const charTimeline = state.eventsByCharacter[characterId] ?? { events: [], nextId: 1 };
      const newEvent: TimelineEvent = {
        ...event,
        ...live,
        undoId: options?.remote ? undefined : event.undoId ?? getCoveringSnapshotId(characterId),
        id: String(charTimeline.nextId),
        timestamp: Date.now(),
      };
      return {
        eventsByCharacter: {
          ...state.eventsByCharacter,
          [characterId]: {
            events: [...charTimeline.events, newEvent].slice(-200),
            nextId: charTimeline.nextId + 1,
          },
        },
      };
    });
    if (live) {
      liveTimelineBridge?.publish(characterId, {
        widgetLabel: event.widgetLabel,
        widgetType: event.widgetType,
        description: event.description,
        icon: event.icon,
      }, live.visibility);
    }
  },

  removeEventsByUndoId: (characterId, undoId) => {
    const charTimeline = get().eventsByCharacter[characterId];
    const removed = charTimeline?.events.filter((event) => event.undoId === undoId) ?? [];
    if (!charTimeline || removed.length === 0) return [];

    set((state) => ({
      eventsByCharacter: {
        ...state.eventsByCharacter,
        [characterId]: {
          ...charTimeline,
          events: charTimeline.events.filter((event) => event.undoId !== undoId),
        },
      },
    }));
    return removed;
  },

  removeEvent: (characterId, eventId) => set((state) => {
    const charTimeline = state.eventsByCharacter[characterId];
    if (!charTimeline) return state;

    recordTimelineEvent('timeline_event_deleted', { eventId });

    return {
      eventsByCharacter: {
        ...state.eventsByCharacter,
        [characterId]: {
          ...charTimeline,
          events: charTimeline.events.filter((event) => event.id !== eventId),
        },
      },
    };
  }),

  clearEventsForDay: (characterId, dayKey) => set((state) => {
    const charTimeline = state.eventsByCharacter[characterId];
    if (!charTimeline) return state;

    const eventsToRemove = charTimeline.events.filter(
      (event) => getTimelineDayKey(event.timestamp) === dayKey,
    );
    if (eventsToRemove.length === 0) return state;

    recordTimelineEvent('timeline_day_cleared', {
      eventCount: eventsToRemove.length,
      day: dayKey,
    });

    return {
      eventsByCharacter: {
        ...state.eventsByCharacter,
        [characterId]: {
          ...charTimeline,
          events: charTimeline.events.filter(
            (event) => getTimelineDayKey(event.timestamp) !== dayKey,
          ),
        },
      },
    };
  }),

  restoreEvents: (characterId, events) => set((state) => {
    if (events.length === 0) return state;

    const charTimeline = state.eventsByCharacter[characterId] ?? { events: [], nextId: 1 };
    const existingIds = new Set(charTimeline.events.map((event) => event.id));
    const eventsToRestore = events.filter((event) => !existingIds.has(event.id));
    if (eventsToRestore.length === 0) return state;

    const restoredEvents = [...charTimeline.events, ...eventsToRestore]
      .sort((a, b) => a.timestamp - b.timestamp)
      .slice(-200);
    const nextId = restoredEvents.reduce((highestId, event) => {
      const numericId = Number(event.id);
      return Number.isFinite(numericId) ? Math.max(highestId, numericId + 1) : highestId;
    }, charTimeline.nextId);

    recordTimelineEvent('timeline_events_restored', { eventCount: eventsToRestore.length });

    return {
      eventsByCharacter: {
        ...state.eventsByCharacter,
        [characterId]: {
          events: restoredEvents,
          nextId,
        },
      },
    };
  }),
  
  clearEvents: (characterId) => set((state) => {
    const eventCount = state.eventsByCharacter[characterId]?.events.length ?? 0;
    if (eventCount > 0) {
      recordTimelineEvent('timeline_cleared', { eventCount });
    }

    return {
      eventsByCharacter: {
        ...state.eventsByCharacter,
        [characterId]: { events: [], nextId: state.eventsByCharacter[characterId]?.nextId ?? 1 },
      },
    };
  }),
  
  toggleOpen: () => set((state) => ({ isOpen: !state.isOpen })),
  
  setOpen: (open) => set({ isOpen: open }),
  
  toggleOrder: () => set((state) => {
    recordTimelineEvent('timeline_order_changed', { newestFirst: !state.orderNewestFirst });
    return { orderNewestFirst: !state.orderNewestFirst };
  }),
  toggleShowFormulas: () => set((state) => {
    recordTimelineEvent('timeline_formula_visibility_changed', { showFormulas: !state.showFormulas });
    return { showFormulas: !state.showFormulas };
  }),
  toggleShowEvents: () => set((state) => {
    recordTimelineEvent('timeline_event_visibility_changed', { showEvents: !state.showEvents });
    return { showEvents: !state.showEvents };
  }),
  toggleShowToasts: () => set((state) => {
    recordTimelineEvent('timeline_toasts_changed', { showToasts: !state.showToasts });
    return { showToasts: !state.showToasts };
  }),
  replaceWorkspaceEvents: (eventsByCharacter) => set({ eventsByCharacter }),
}));

// Timeline display preferences are global. Character events are persisted by the active workspace provider.
{
  let saveTimeout: number | null = null;
  useTimelineStore.subscribe((state, previousState) => {
    if (
      state.orderNewestFirst === previousState.orderNewestFirst
      && state.showFormulas === previousState.showFormulas
      && state.showEvents === previousState.showEvents
      && state.showToasts === previousState.showToasts
    ) return;
    if (saveTimeout) window.clearTimeout(saveTimeout);
    saveTimeout = window.setTimeout(() => {
      try {
        const current = (() => {
          try {
            return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as {
              eventsByCharacter?: Record<string, CharacterTimeline>;
            };
          } catch {
            return {};
          }
        })();
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          eventsByCharacter: current.eventsByCharacter ?? {},
          orderNewestFirst: state.orderNewestFirst,
          showFormulas: state.showFormulas,
          showEvents: state.showEvents,
          showToasts: state.showToasts,
        }));
      } catch (e) {
        console.error('Failed to persist timeline', e);
        if (e instanceof DOMException && (e as DOMException).name === 'QuotaExceededError') {
          import('./useStorageWarningStore').then(m => m.useStorageWarningStore.getState().reportSaveFailure());
        }
      }
    }, 300);
  });
}

/** Helper hook to get the current character's events */
export function useCurrentCharacterEvents(): TimelineEvent[] {
  const activeCharacterId = useStore((s) => s.activeCharacterId);
  return useTimelineStore((s) => {
    if (!activeCharacterId) return [];
    return s.eventsByCharacter[activeCharacterId]?.events ?? [];
  });
}

// Helper to add timeline events from anywhere (auto-detects active character)
export function addTimelineEvent(
  widgetLabel: string,
  widgetType: string,
  description: string,
  icon: string,
  undoId?: string,
) {
  const characterId = useStore.getState().activeCharacterId;
  if (!characterId) return;
  useTimelineStore.getState().addEvent(characterId, { widgetLabel, widgetType, description, icon, undoId });
}
