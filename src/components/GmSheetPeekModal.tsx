import { useEffect, useMemo, useState } from 'react';
import { Eye, LoaderCircle, Search } from 'lucide-react';
import type { Character, TableCell, Widget } from '../types';
import { useSessionStore } from '../store/useSessionStore';
import { getWidgetTypeLabel } from '../utils/widgetMetadata';
import { XIcon } from './icons';

function formatTableCell(cell: string | TableCell | undefined): string {
  if (cell === undefined || cell === null) return '';
  if (typeof cell === 'string') return cell;
  return String(cell.value ?? '');
}

function formatDiceRollerSummary(widget: Widget): string {
  const d = widget.data;
  const mod = Number(d.modifier) || 0;
  const modSuffix = mod === 0 ? '' : ` ${mod > 0 ? '+' : '-'} ${Math.abs(mod)}`;
  if (d.diceUseExpression && d.diceExpression?.trim()) {
    return `${d.diceExpression.trim()}${modSuffix}`;
  }
  const groups = d.diceGroups && d.diceGroups.length > 0
    ? d.diceGroups.map((g) => `${g.count}d${g.customDiceName || g.faces}`).join(' + ')
    : '1d20';
  return `${groups}${modSuffix}`;
}

function getWidgetSearchText(widget: Widget): string {
  const d = widget.data;
  const parts: string[] = [
    d.label || '',
    getWidgetTypeLabel(widget.type),
    ...(d.numberItems || []).map((i) => i.name || ''),
    ...(d.displayNumbers || []).map((i) => i.label || ''),
    ...(d.formItems || []).map((i) => `${i.name || ''} ${i.value || ''}`),
    ...(d.mixedFields || []).map((f) => f.name || ''),
    ...(d.poolResources || []).map((r) => r.name || ''),
    ...(d.toggleItems || []).map((t) => t.name || ''),
    ...(d.inventoryItems || []).map((i) => i.name || ''),
    ...(d.items || []),
    ...(d.columns || []),
    d.text || '',
  ];
  return parts.join(' ').toLowerCase();
}

function renderWidgetSummary(widget: Widget) {
  const d = widget.data;
  switch (widget.type) {
    case 'HEALTH_BAR':
    case 'PROGRESS_BAR':
    case 'THRESHOLD_TRACK': {
      const cur = widget.type === 'HEALTH_BAR' ? (d.currentValue ?? 10) : (Number(d.currentValue) || 0);
      const max = widget.type === 'HEALTH_BAR' ? (d.maxValue ?? 10) : (Number(d.maxValue) || 0);
      const pct = max > 0 ? Math.max(0, Math.min(100, (cur / max) * 100)) : 0;
      return (
        <div className="space-y-1">
          <div className="flex items-baseline justify-between text-sm font-bold">
            <span>{cur} / {max}</span>
            {d.enableTemporaryHp && (Number(d.temporaryValue) || 0) > 0 && (
              <span className="text-xs text-sky-500">+{d.temporaryValue} temp</span>
            )}
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-theme-border/40">
            <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: d.fillColor || '#ef4444' }} />
          </div>
        </div>
      );
    }
    case 'NUMBER':
      if (d.numberItems && d.numberItems.length > 0) {
        return (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            {d.numberItems.map((item, idx) => (
              <div key={item.id ?? idx} className="flex items-center justify-between gap-1 border-b border-theme-border/30 py-0.5">
                <dt className="truncate text-theme-muted">{item.name}</dt>
                <dd className="font-bold tabular-nums">{item.value}{item.maxValue !== undefined ? `/${item.maxValue}` : ''}</dd>
              </div>
            ))}
          </dl>
        );
      }
      return <p className="text-base font-bold tabular-nums">{d.value ?? 0}</p>;
    case 'NUMBER_DISPLAY':
      return (
        <div className="flex flex-wrap gap-2">
          {(d.displayNumbers || []).map((item, idx) => (
            <div key={item.id ?? idx} className="min-w-[68px] rounded-button border border-theme-border bg-theme-background px-2 py-1 text-center">
              <div className="truncate text-[10px] text-theme-muted">{item.label}</div>
              <div className="text-sm font-bold tabular-nums">
                {item.showPositiveSign && item.value > 0 ? `+${item.value}` : item.value}
                {item.maxValue !== undefined ? `/${item.maxValue}` : ''}
              </div>
            </div>
          ))}
        </div>
      );
    case 'FORM':
      return (
        <dl className="space-y-1 text-xs">
          {(d.formItems || []).map((item, idx) => (
            <div key={idx} className="flex items-baseline justify-between gap-2 border-b border-theme-border/30 py-0.5">
              <dt className="text-theme-muted">{item.name}</dt>
              <dd className="text-right font-semibold">{item.value || '—'}</dd>
            </div>
          ))}
        </dl>
      );
    case 'MIXED_FIELDS':
      return (
        <dl className="space-y-1 text-xs">
          {(d.mixedFields || []).map((field, idx) => (
            <div key={field.id ?? idx} className="flex items-baseline justify-between gap-2 border-b border-theme-border/30 py-0.5">
              <dt className="text-theme-muted">{field.name}</dt>
              <dd className="text-right font-semibold">
                {field.type === 'progress' || field.type === 'resource'
                  ? `${field.current}/${field.max}`
                  : field.type === 'switch'
                    ? (field.value ? 'On' : 'Off')
                    : field.type === 'step-dice'
                      ? `Step ${field.currentStep + 1}`
                      : String(field.value || '—')}
              </dd>
            </div>
          ))}
        </dl>
      );
    case 'POOL':
      if (d.poolResources && d.poolResources.length > 0) {
        return (
          <ul className="space-y-1 text-xs">
            {d.poolResources.map((res, idx) => (
              <li key={res.id ?? idx} className="flex justify-between gap-2">
                <span className="truncate text-theme-muted">{res.name}</span>
                <span className="font-bold tabular-nums">{res.current} / {res.max}</span>
              </li>
            ))}
          </ul>
        );
      }
      return <p className="text-sm font-bold tabular-nums">{d.currentPool ?? 0} / {d.maxPool ?? 0}</p>;
    case 'TOGGLE_GROUP': {
      const items = d.toggleItems || [];
      const active = items.filter((item) => item.active);
      return active.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {active.map((item, idx) => (
            <span key={item.id ?? idx} className="rounded-full bg-orange-500/20 px-2 py-0.5 text-xs font-semibold text-orange-600 dark:text-orange-300">
              {item.name}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-xs text-theme-muted">None active</p>
      );
    }
    case 'SPELL_SLOT':
      return (
        <div className="flex flex-wrap gap-2 text-xs">
          {(d.spellLevels || []).map((lvl, idx) => (
            <span key={lvl.id ?? idx} className="rounded-button border border-theme-border bg-theme-background px-2 py-0.5 font-semibold tabular-nums">
              Lv {lvl.level}: {Math.max(0, lvl.max - lvl.used)}/{lvl.max}
            </span>
          ))}
        </div>
      );
    case 'INVENTORY':
    case 'INVENTORY_SLOTS':
    case 'INVENTORY_GRID':
    case 'COMPENDIUM': {
      const items = d.inventoryItems || [];
      return items.length > 0 ? (
        <ul className="max-h-36 space-y-1 overflow-y-auto text-xs">
          {items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 border-b border-theme-border/30 py-0.5">
              <span className="truncate font-medium">{item.name}</span>
              {item.quantity !== undefined && item.quantity !== 1 && (
                <span className="text-theme-muted">×{item.quantity}</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-theme-muted">Empty</p>
      );
    }
    case 'WALLET':
      return (
        <div className="flex flex-wrap gap-2 text-xs font-semibold">
          {(d.walletCurrencies || []).map((cur, idx) => (
            <span key={cur.id ?? idx} className="rounded-button border border-theme-border bg-theme-background px-2 py-0.5 tabular-nums">
              {cur.amount} {cur.name}
            </span>
          ))}
        </div>
      );
    case 'LIST': {
      const nonEmpty = (d.items || []).filter((entry) => entry.trim().length > 0);
      return nonEmpty.length > 0 ? (
        <ul className="max-h-32 list-disc space-y-0.5 overflow-y-auto pl-4 text-xs">
          {nonEmpty.map((entry, idx) => (
            <li key={idx} className="break-words">{entry}</li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-theme-muted">Empty list</p>
      );
    }
    case 'DICE_ROLLER': {
      const formula = formatDiceRollerSummary(widget);
      return <span className="inline-block rounded-button border border-theme-border bg-theme-background px-2 py-0.5 font-mono text-xs font-bold text-theme-ink">{formula}</span>;
    }
    case 'TABLE': {
      const columns = d.columns || [];
      const rows = (d.rows || []).filter((row) => row.cells.some((c) => formatTableCell(c).trim() !== ''));
      if (rows.length === 0) {
        return <p className="text-xs text-theme-muted">Empty table</p>;
      }
      const previewRows = rows.slice(0, 6);
      return (
        <div className="max-h-40 overflow-auto">
          <table className="w-full border-collapse text-[11px]">
            {columns.length > 0 && (
              <thead>
                <tr className="border-b border-theme-border/60 text-left text-[10px] uppercase text-theme-muted">
                  {columns.map((col, ci) => (
                    <th key={ci} className="px-1.5 py-1 font-semibold">{col}</th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {previewRows.map((row, ri) => (
                <tr key={ri} className="border-b border-theme-border/25 last:border-b-0">
                  {(columns.length > 0 ? columns : row.cells).map((_, ci) => (
                    <td key={ci} className="px-1.5 py-1 text-theme-ink">{formatTableCell(row.cells[ci]) || '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > previewRows.length && (
            <p className="mt-1 text-[10px] text-theme-muted">+{rows.length - previewRows.length} more rows</p>
          )}
        </div>
      );
    }
    case 'TEXT': {
      const text = d.noteTabs && d.noteTabs.length > 0
        ? d.noteTabs.map((tab) => `${tab.name}: ${(tab.text || '').trim()}`).join('\n')
        : (d.text || '').trim();
      return <p className="max-h-32 overflow-y-auto whitespace-pre-wrap text-xs text-theme-ink/90">{text || 'Empty note'}</p>;
    }
    case 'CHECKBOX':
      return (
        <ul className="space-y-0.5 text-xs">
          {(d.checkboxItems || []).map((item, idx) => (
            <li key={item.id ?? idx} className={item.checked ? 'line-through text-theme-muted' : ''}>
              {item.checked ? '☑' : '☐'} {item.name}
            </li>
          ))}
        </ul>
      );
    case 'IMAGE':
      return d.imageUrl && d.imageUrl.startsWith('data:image/') ? (
        <img src={d.imageUrl} alt={d.label || 'Character image'} className="max-h-40 w-full rounded object-contain" />
      ) : (
        <p className="text-xs text-theme-muted">No image</p>
      );
    case 'TIME_TRACKER': {
      const effects = d.timedEffects || [];
      return effects.length > 0 ? (
        <ul className="space-y-0.5 text-xs">
          {effects.map((effect, idx) => (
            <li key={effect.id ?? idx} className="flex justify-between gap-2">
              <span className="truncate">{effect.name}</span>
              <span className="tabular-nums text-theme-muted">{effect.remainingSeconds}s</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-theme-muted">No active effects</p>
      );
    }
    default:
      return <p className="text-xs text-theme-muted">{getWidgetTypeLabel(widget.type)}</p>;
  }
}

function SheetReadOnlyBody({ character }: { character: Character }) {
  const [sheetId, setSheetId] = useState(character.activeSheetId || character.sheets[0]?.id || '');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!character.sheets.some((s) => s.id === sheetId)) {
      setSheetId(character.sheets[0]?.id || '');
    }
  }, [character.sheets, sheetId]);

  const activeSheet = character.sheets.find((s) => s.id === sheetId) || character.sheets[0];
  const trimmedQuery = query.trim().toLowerCase();
  const visibleWidgets = useMemo(() => {
    const base = (activeSheet?.widgets || []).filter((widget) => widget.type !== 'LABEL');
    if (!trimmedQuery) return base;
    return base.filter((widget) => getWidgetSearchText(widget).includes(trimmedQuery));
  }, [activeSheet?.widgets, trimmedQuery]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-theme-border px-4 py-2">
        {character.sheets.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {character.sheets.map((sheet) => (
              <button
                key={sheet.id}
                type="button"
                onClick={() => setSheetId(sheet.id)}
                className={`rounded-button border px-2.5 py-1 text-xs font-semibold transition-colors ${
                  sheet.id === activeSheet?.id
                    ? 'border-theme-accent bg-theme-accent text-theme-paper'
                    : 'border-theme-border bg-theme-background text-theme-ink hover:bg-theme-accent/10'
                }`}
              >
                {sheet.name}
              </button>
            ))}
          </div>
        )}
        <div className="relative ml-auto min-w-[180px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-theme-muted" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter widgets or stats…"
            aria-label="Filter widgets or stats"
            className="w-full rounded-button border border-theme-border bg-theme-background py-1 pl-8 pr-2.5 text-xs text-theme-ink focus:border-theme-accent focus:outline-none"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {!activeSheet || activeSheet.widgets.length === 0 ? (
          <p className="py-10 text-center text-sm text-theme-muted">This sheet has no widgets.</p>
        ) : visibleWidgets.length === 0 ? (
          <p className="py-10 text-center text-sm text-theme-muted">No widgets match “{query}”.</p>
        ) : (
          <div className="columns-1 gap-3 space-y-3 sm:columns-2">
            {visibleWidgets.map((widget) => (
              <section
                key={widget.id}
                className="break-inside-avoid rounded-theme border border-theme-border bg-theme-background/50 p-3"
              >
                <header className="mb-2 flex items-center justify-between gap-2 border-b border-theme-border/50 pb-1">
                  <h4 className="truncate font-heading text-xs font-bold text-theme-ink">
                    {widget.data.label?.trim() || getWidgetTypeLabel(widget.type)}
                  </h4>
                  <span className="shrink-0 text-[10px] uppercase tracking-wide text-theme-muted">
                    {getWidgetTypeLabel(widget.type)}
                  </span>
                </header>
                {renderWidgetSummary(widget)}
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Read-only live modal letting the GM inspect a connected player's character sheet in Table Mode. */
export default function GmSheetPeekModal() {
  const inspectedMember = useSessionStore((state) => state.inspectedMember);
  const participants = useSessionStore((state) => state.participants);
  const partyMembers = useSessionStore((state) => state.partyMembers);
  const inspectPartyMember = useSessionStore((state) => state.inspectPartyMember);

  useEffect(() => {
    if (!inspectedMember) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') inspectPartyMember(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedMember, inspectPartyMember]);

  if (!inspectedMember) return null;

  const participant = participants.find((p) => p.id === inspectedMember.participantId);
  const party = partyMembers.find((m) => m.participantId === inspectedMember.participantId);

  return (
    <>
      <div className="fixed inset-0 z-[115] bg-black/55 backdrop-blur-[1px]" onClick={() => inspectPartyMember(null)} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Inspect player character sheet"
        className="fixed left-1/2 top-1/2 z-[115] flex max-h-[88dvh] w-[92vw] max-w-3xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-theme border-[length:var(--border-width)] border-theme-border bg-theme-paper text-theme-ink shadow-2xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-theme-border bg-theme-background/70 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
              style={{ backgroundColor: participant?.color || '#2563eb' }}
            >
              <Eye className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate font-heading text-base font-bold">
                {inspectedMember.character?.name || party?.characterName || participant?.name || 'Player Sheet'}
              </h2>
              <p className="truncate text-xs text-theme-muted">
                Live read-only view{participant ? ` · Played by ${participant.name}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => inspectPartyMember(null)}
            aria-label="Close sheet inspector"
            className="flex h-8 w-8 items-center justify-center rounded-button border border-theme-border text-theme-muted hover:bg-theme-accent hover:text-theme-paper"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </header>

        {inspectedMember.character ? (
          <SheetReadOnlyBody character={inspectedMember.character} />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
            <LoaderCircle className="h-6 w-6 animate-spin text-theme-accent" />
            <p className="text-sm font-semibold">Loading {party?.characterName || 'player'}&apos;s sheet…</p>
            <p className="text-xs text-theme-muted">
              Make sure the player has &ldquo;Allow GM to inspect my sheet&rdquo; enabled.
            </p>
          </div>
        )}
      </div>
    </>
  );
}
