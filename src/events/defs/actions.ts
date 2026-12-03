import type { ActionType, Widget } from '../../types';
import { getActionMax, getActionsLeft, getActionTypeName } from '../../utils/actions';
import { findItemIndex, isAnyTarget, itemKey, plural } from '../helpers';
import type { EffectDef, EventOption, SpecContext, TargetSpec, TriggerDef } from '../types';

const hasFormula = (formula: string | undefined) => !!formula?.trim();

function actionTypes(widget: Widget | undefined): ActionType[] {
  return widget?.type === 'ACTIONS' ? widget.data.actionTypes ?? [] : [];
}

function typeOptions({ widget }: SpecContext): EventOption[] {
  return actionTypes(widget).map((action, index) => ({ value: itemKey(action.name, index, action.id), label: getActionTypeName(action, index) }));
}

function findType(actions: ActionType[], target: string | undefined): number {
  return findItemIndex(actions, target, (action) => action.name, (action) => action.id);
}

const ACTION_TARGET: TargetSpec = { label: 'Action type', options: typeOptions, any: 'Any type' };

function actionTrigger(kind: string, label: string, verb: string, test: (before: number, after: number, max: number) => boolean): TriggerDef {
  return {
    kind,
    label,
    mode: 'state',
    target: ACTION_TARGET,
    outputs: [
      { key: 'actions', label: 'Actions changed', type: 'number' },
      { key: 'actions_left', label: 'Actions left of that type', type: 'number' },
      { key: 'total_left', label: 'Actions left in total', type: 'number' },
    ],
    detect: ({ prev, next, trigger }) => {
      const before = actionTypes(prev);
      const after = actionTypes(next);
      const wanted = isAnyTarget(trigger.target) ? -1 : findType(after, trigger.target);
      if (wanted === -1 && !isAnyTarget(trigger.target)) return null;
      const totalLeft = after.reduce((sum, action) => sum + getActionsLeft(action), 0);
      for (const [index, action] of after.entries()) {
        if (wanted !== -1 && index !== wanted) continue;
        const old = before.find((candidate) => candidate.id === action.id);
        if (!old) continue;
        const was = getActionsLeft(old);
        const now = getActionsLeft(action);
        if (!test(was, now, getActionMax(action.max))) continue;
        return {
          data: { actions: Math.abs(now - was), actions_left: now, total_left: totalLeft },
          text: `${getActionTypeName(action, index)} ${verb} (${plural(now, 'left', 'left')})`,
        };
      }
      return null;
    },
    describe: (d) => `${d.widget}: ${d.target || 'any action type'} ${verb}`,
  };
}

export const actionUsedTrigger = actionTrigger('actions.used', 'An action is used', 'used', (before, after) => after < before);
export const actionRestoredTrigger = actionTrigger('actions.restored', 'An action is restored', 'restored', (before, after) => after > before);
export const actionDepletedTrigger = actionTrigger('actions.depleted', 'An action type runs out', 'ran out', (before, after, max) => max > 0 && before > 0 && after === 0);

export const actionUseEffect: EffectDef = {
  kind: 'actions.use',
  label: 'Use an action',
  target: { label: 'Action type', options: typeOptions },
  params: [{ key: 'count', label: 'Actions', type: 'amount', default: '1', placeholder: '1' }],
  apply: (ctx) => {
    const actions = actionTypes(ctx.widget);
    const index = findType(actions, ctx.effect.target);
    if (index < 0) return null;
    const action = actions[index];
    const name = getActionTypeName(action, index);
    if (hasFormula(action.currentFormula)) return { text: `${name} is computed and can't be changed directly` };
    const left = getActionsLeft(action);
    const count = Math.max(1, Math.round(ctx.amount('count')?.value ?? 1));
    if (left < count) return { text: `Not enough ${name.toLowerCase()} left` };
    const next = [...actions];
    next[index] = { ...action, current: left - count };
    return { data: { actionTypes: next }, text: `Used ${plural(count, name.toLowerCase())} (${left - count} left)` };
  },
  describe: (d) => `Use ${d.target || 'an action'} in ${d.widget}`,
};

export const actionRestoreEffect: EffectDef = {
  kind: 'actions.restore',
  label: 'Restore actions (new turn)',
  target: { ...ACTION_TARGET, any: 'All types' },
  params: [{ key: 'count', label: 'Actions (blank = all)', type: 'amount', default: '', placeholder: 'all' }],
  apply: (ctx) => {
    const actions = actionTypes(ctx.widget);
    if (actions.length === 0) return null;
    const all = isAnyTarget(ctx.effect.target);
    const wanted = all ? -1 : findType(actions, ctx.effect.target);
    if (!all && wanted < 0) return null;
    const raw = ctx.params.count?.trim();
    const count = raw ? Math.max(0, Math.round(ctx.amount('count')?.value ?? 0)) : Infinity;
    let restored = 0;
    const next = actions.map((action, index) => {
      if ((wanted !== -1 && index !== wanted) || hasFormula(action.currentFormula)) return action;
      const left = getActionsLeft(action);
      const back = Math.min(getActionMax(action.max) - left, count);
      restored += back;
      return back > 0 ? { ...action, current: left + back } : action;
    });
    if (restored === 0) return { text: 'No actions to restore' };
    return { data: { actionTypes: next }, text: `Restored ${plural(restored, 'action')}` };
  },
  describe: (d) => `Restore ${d.params.count?.trim() || 'all'} actions (${d.target || 'all types'}) in ${d.widget}`,
};

export const ACTION_TRIGGERS = [actionUsedTrigger, actionRestoredTrigger, actionDepletedTrigger];
export const ACTION_EFFECTS = [actionUseEffect, actionRestoreEffect];
