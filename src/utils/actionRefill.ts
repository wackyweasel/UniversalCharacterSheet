import { useStore } from '../store/useStore';
import { addTimelineEvent } from '../store/useTimelineStore';
import { autoRefillActions, shouldAutoRefill, type InitiativeRefillEvent } from './actions';

/** Called by Initiative Trackers on a new round or a new turn; refills the Actions widgets set to follow it. */
export function refillActionsForInitiative(event: InitiativeRefillEvent) {
  const state = useStore.getState();
  const character = state.characters.find((item) => item.id === state.activeCharacterId);
  if (!character) return;

  const updates: { id: string; data: { actionTypes: NonNullable<ReturnType<typeof autoRefillActions>> } }[] = [];
  const labels: string[] = [];
  for (const sheet of character.sheets) {
    for (const widget of sheet.widgets) {
      if (widget.type !== 'ACTIONS' || !shouldAutoRefill(widget.data, event)) continue;
      const actionTypes = autoRefillActions(widget.data.actionTypes ?? []);
      if (!actionTypes) continue;
      updates.push({ id: widget.id, data: { actionTypes } });
      labels.push(widget.data.label || 'Actions');
    }
  }
  if (!updates.length) return;

  state.updateWidgetsData(updates, 'Refill actions');
  const reason = event.kind === 'round' ? 'new round' : `${event.name || 'a'} turn`;
  labels.forEach((label) => addTimelineEvent(label, 'ACTIONS', `Actions refilled (${reason})`, '↺'));
}
