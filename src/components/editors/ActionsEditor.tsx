import { useMemo } from 'react';
import { useStore } from '../../store/useStore';
import type { ActionType } from '../../types';
import type { EditorProps } from './types';
import { createActionType, ACTION_COLORS, ACTION_ICON_KEYS, ACTION_ICON_LABELS, getActionMax, getActionsLeft, isActionIconKey, MAX_ACTIONS_PER_TYPE } from '../../utils/actions';
import { LabeledNumberField } from './LabeledNumberField';
import { CollapsibleSection } from './CollapsibleSection';
import { Tooltip } from '../Tooltip';
import { ChevronDownIcon, ChevronUpIcon, TrashIcon } from '../icons';
import { ActionIcon } from '../widgets/ActionIcon';
import { IconPickerField } from '../events/IconPickerField';

const inputClass = 'h-10 min-w-0 flex-1 rounded-button border border-theme-border bg-theme-paper px-2 py-1 text-sm text-theme-ink focus:border-theme-accent focus:outline-none';

export function ActionsEditor({ widget, updateData }: EditorProps) {
  const {
    actionTypes = [],
    actionsShowNames = true,
    actionsShowCounts = true,
    showResetButton = true,
    actionsAutoRefill: autoRefill = true,
    actionsRefillOn: refillOn = 'round',
    actionsRefillTurnName = '',
    actionsRefillTrackerId = '',
  } = widget.data;

  const characters = useStore((state) => state.characters);
  const activeCharacterId = useStore((state) => state.activeCharacterId);
  const trackers = useMemo(() => {
    const character = characters.find((item) => item.id === activeCharacterId);
    return (character?.sheets ?? []).flatMap((sheet) => sheet.widgets).filter((item) => item.type === 'INITIATIVE_TRACKER');
  }, [characters, activeCharacterId]);
  const participantNames = useMemo(() => {
    const names = new Set<string>();
    for (const tracker of trackers) {
      if (actionsRefillTrackerId && tracker.id !== actionsRefillTrackerId) continue;
      for (const entry of [...(tracker.data.initiativeEncounter ?? []), ...(tracker.data.initiativePool ?? [])]) {
        if (entry.name.trim()) names.add(entry.name.trim());
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [trackers, actionsRefillTrackerId]);

  const save = (next: ActionType[]) => updateData({ actionTypes: next });
  const update = (index: number, patch: Partial<ActionType>) => save(actionTypes.map((action, i) => (i === index ? { ...action, ...patch } : action)));

  const add = () => save([...actionTypes, createActionType({ name: `Action ${actionTypes.length + 1}`, color: ACTION_COLORS[actionTypes.length % ACTION_COLORS.length] })]);
  const remove = (index: number) => save(actionTypes.filter((_, i) => i !== index));
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= actionTypes.length) return;
    const next = [...actionTypes];
    [next[index], next[target]] = [next[target], next[index]];
    save(next);
  };

  const setMax = (index: number, action: ActionType, value: number) => {
    const max = getActionMax(value);
    const wasFull = getActionsLeft(action) >= getActionMax(action.max);
    // Adding an action while all are ready makes the new one ready too.
    update(index, { max, current: wasFull ? max : Math.min(getActionsLeft(action), max) });
  };

  return (
    <div className="widget-editor widget-editor--actions space-y-4">
      <CollapsibleSection>
        <div className="widget-editor__section-heading">
          <h3 id={`actions-title-${widget.id}`} className="widget-editor__section-title">Action types</h3>
          <span className="widget-editor__section-count">{actionTypes.length}</span>
        </div>
        <p className="mb-2 text-xs text-theme-muted">
          Each type is one kind of action per turn, such as Action, Bonus Action or Reaction. Give it a name, a count and an icon.
        </p>
        <div className="space-y-3">
          {actionTypes.map((action, index) => {
            const name = action.name || `Action ${index + 1}`;
            return (
              <div key={action.id} className="space-y-3 rounded-theme border border-theme-border p-3">
                <div className="flex items-center gap-2">
                  <div className="flex flex-shrink-0 gap-1">
                    <Tooltip content="Move up">
                      <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move ${name} up`} className="widget-control h-10 w-10 min-h-0 p-1 disabled:cursor-not-allowed disabled:opacity-30">
                        <ChevronUpIcon className="h-3.5 w-3.5" />
                      </button>
                    </Tooltip>
                    <Tooltip content="Move down">
                      <button type="button" onClick={() => move(index, 1)} disabled={index === actionTypes.length - 1} aria-label={`Move ${name} down`} className="widget-control h-10 w-10 min-h-0 p-1 disabled:cursor-not-allowed disabled:opacity-30">
                        <ChevronDownIcon className="h-3.5 w-3.5" />
                      </button>
                    </Tooltip>
                  </div>
                  <input className={inputClass} value={action.name} onChange={(event) => update(index, { name: event.target.value })} placeholder="Action type name" aria-label={`Name of ${name}`} />
                  <button
                    type="button"
                    onClick={() => remove(index)}
                    aria-label={`Remove ${name}`}
                    title="Delete action type"
                    className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-button border border-theme-border text-red-500 transition-colors hover:border-red-500 hover:text-red-700"
                  >
                    <TrashIcon className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-2">
                  <div>
                    <label className="mb-1 block text-xs text-theme-muted">Per turn</label>
                    <LabeledNumberField
                      value={action.max}
                      onChange={(value) => setMax(index, action, value)}
                      fieldLabel={action.maxLabel}
                      onFieldLabelChange={(label) => update(index, { maxLabel: label })}
                      formula={action.maxFormula}
                      onFormulaChange={(formula) => update(index, { maxFormula: formula })}
                      min={0}
                      max={MAX_ACTIONS_PER_TYPE}
                      compact
                      controlHeight="input"
                      allowEmpty
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-theme-muted">Left right now</label>
                    <LabeledNumberField
                      value={action.current}
                      onChange={(value) => update(index, { current: getActionsLeft({ max: action.max, current: value }) })}
                      fieldLabel={action.currentLabel}
                      onFieldLabelChange={(label) => update(index, { currentLabel: label })}
                      formula={action.currentFormula}
                      onFormulaChange={(formula) => update(index, { currentFormula: formula })}
                      min={0}
                      max={getActionMax(action.max)}
                      compact
                      controlHeight="input"
                      allowEmpty
                    />
                  </div>
                </div>

                <div>
                  <span className="mb-1 block text-xs font-bold uppercase text-theme-muted">Icon</span>
                  <div role="group" aria-label={`Icon for ${name}`} className="flex flex-wrap gap-1">
                    {ACTION_ICON_KEYS.map((key) => (
                      <Tooltip key={key} content={ACTION_ICON_LABELS[key]}>
                        <button
                          type="button"
                          aria-label={ACTION_ICON_LABELS[key]}
                          aria-pressed={action.icon === key || (!action.icon && key === 'circle')}
                          onClick={() => update(index, { icon: key })}
                          className={`widget-control flex h-9 w-9 min-h-0 items-center justify-center p-1 ${action.icon === key || (!action.icon && key === 'circle') ? 'widget-control--primary' : ''}`}
                        >
                          <ActionIcon icon={key} color="currentColor" size={20} />
                        </button>
                      </Tooltip>
                    ))}
                  </div>
                  <div className="mt-2">
                    <IconPickerField
                      label="Or use an emoji"
                      value={isActionIconKey(action.icon) ? '' : action.icon ?? ''}
                      onChange={(value) => update(index, { icon: value.trim() ? value : 'circle' })}
                    />
                  </div>
                </div>

                <div>
                  <span className="mb-1 block text-xs font-bold uppercase text-theme-muted">Color</span>
                  <div role="group" aria-label={`Color for ${name}`} className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Theme color"
                      aria-pressed={!action.color}
                      title="Theme color"
                      onClick={() => update(index, { color: undefined })}
                      className={`h-7 rounded-button border px-2 text-xs ${!action.color ? 'border-theme-accent bg-theme-accent text-theme-paper' : 'border-theme-border text-theme-ink'}`}
                    >
                      Theme
                    </button>
                    {ACTION_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        aria-label={`Color ${color}`}
                        aria-pressed={action.color === color}
                        onClick={() => update(index, { color })}
                        className={`h-7 w-7 rounded-full border-2 ${action.color === color ? 'border-theme-ink' : 'border-transparent'}`}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                    <input
                      type="color"
                      aria-label={`Custom color for ${name}`}
                      value={action.color && /^#[0-9a-f]{6}$/i.test(action.color) ? action.color : '#808080'}
                      onChange={(event) => update(index, { color: event.target.value })}
                      className="h-7 w-9 cursor-pointer rounded-button border border-theme-border bg-transparent p-0.5"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="widget-editor__add-row">
          <button
            type="button"
            onClick={add}
            className="w-full rounded-button border border-theme-border px-3 py-2 text-sm text-theme-ink transition-colors hover:bg-theme-accent hover:text-theme-paper"
          >
            + Add action type
          </button>
        </div>
      </CollapsibleSection>

      <CollapsibleSection>
        <div className="widget-editor__section-heading">
          <h3 id={`actions-refill-title-${widget.id}`} className="widget-editor__section-title">Auto refill</h3>
        </div>
        <div className="space-y-3">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={autoRefill} onChange={(event) => updateData({ actionsAutoRefill: event.target.checked })} className="h-4 w-4 accent-theme-accent" />
            <span className="text-sm text-theme-ink">Refill when an Initiative Tracker advances</span>
          </label>
          {autoRefill && (
            <div className="ml-6 space-y-3 border-l-2 border-theme-accent pl-3">
              <div role="radiogroup" aria-label="Refill timing" className="space-y-1.5">
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name={`actions-refill-on-${widget.id}`} checked={refillOn === 'round'} onChange={() => updateData({ actionsRefillOn: 'round' })} className="h-4 w-4 accent-theme-accent" />
                  <span className="text-sm text-theme-ink">At the start of each new round</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name={`actions-refill-on-${widget.id}`} checked={refillOn === 'turn'} onChange={() => updateData({ actionsRefillOn: 'turn' })} className="h-4 w-4 accent-theme-accent" />
                  <span className="text-sm text-theme-ink">When a character's turn starts</span>
                </label>
              </div>
              {refillOn === 'turn' && (
                <div>
                  <label htmlFor={`actions-refill-name-${widget.id}`} className="mb-1 block text-xs text-theme-muted">Character (leave empty for anyone's turn)</label>
                  <input
                    id={`actions-refill-name-${widget.id}`}
                    className={`${inputClass} w-full`}
                    list={`actions-refill-names-${widget.id}`}
                    value={actionsRefillTurnName}
                    onChange={(event) => updateData({ actionsRefillTurnName: event.target.value })}
                    placeholder="Anyone"
                  />
                  <datalist id={`actions-refill-names-${widget.id}`}>
                    {participantNames.map((name) => <option key={name} value={name} />)}
                  </datalist>
                </div>
              )}
              {trackers.length > 1 && (
                <div>
                  <label htmlFor={`actions-refill-tracker-${widget.id}`} className="mb-1 block text-xs text-theme-muted">Initiative Tracker</label>
                  <select id={`actions-refill-tracker-${widget.id}`} className={`${inputClass} w-full`} value={actionsRefillTrackerId} onChange={(event) => updateData({ actionsRefillTrackerId: event.target.value || undefined })}>
                    <option value="">Any Initiative Tracker</option>
                    {trackers.map((tracker, index) => <option key={tracker.id} value={tracker.id}>{tracker.data.label || `Initiative Tracker ${index + 1}`}</option>)}
                  </select>
                </div>
              )}
              <div>
                <span className="mb-1 block text-xs text-theme-muted">Action types to refill</span>
                <div className="space-y-1.5">
                  {actionTypes.map((action, index) => (
                    <label key={action.id} className="flex cursor-pointer items-center gap-2">
                      <input type="checkbox" checked={action.autoRefill !== false} onChange={(event) => update(index, { autoRefill: event.target.checked })} className="h-4 w-4 accent-theme-accent" />
                      <span className="text-sm text-theme-ink">{action.name || `Action ${index + 1}`}</span>
                    </label>
                  ))}
                  {actionTypes.length === 0 && <p className="text-xs text-theme-muted">Add an action type first.</p>}
                </div>
              </div>
              <p className="text-xs text-theme-muted">Types whose "left right now" comes from a formula are never refilled. The new turn button always restores every type.</p>
            </div>
          )}
        </div>
      </CollapsibleSection>

      <CollapsibleSection>
        <div className="widget-editor__section-heading">
          <h3 id={`actions-display-title-${widget.id}`} className="widget-editor__section-title">Display</h3>
        </div>
        <div className="space-y-2">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={actionsShowNames} onChange={(event) => updateData({ actionsShowNames: event.target.checked })} className="h-4 w-4 accent-theme-accent" />
            <span className="text-sm text-theme-ink">Show action type names</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={actionsShowCounts} onChange={(event) => updateData({ actionsShowCounts: event.target.checked })} className="h-4 w-4 accent-theme-accent" />
            <span className="text-sm text-theme-ink">Show how many are left (e.g. 2/3)</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={showResetButton} onChange={(event) => updateData({ showResetButton: event.target.checked })} className="h-4 w-4 accent-theme-accent" />
            <span className="text-sm text-theme-ink">Show the new turn button</span>
          </label>
          <p className="text-xs text-theme-muted">Icons grow or shrink to fit the widget, and the types sit side by side when the widget is wide.</p>
        </div>
      </CollapsibleSection>
    </div>
  );
}
