import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Eye, LoaderCircle, Lock, LogIn, Plus, RefreshCw, Shield, SlidersHorizontal, Trash2, Unlock, UserX, Users } from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import { useStore } from '../store/useStore';
import { guestCopyId, readLastPlayerCharacterId, readPlayerTablePrefs, useSessionStore } from '../store/useSessionStore';
import type { ParticipantRole, SessionMode } from '../collab/protocol';
import {
  DEFAULT_PARTY_STAT_SLOTS,
  autoMapPartyStats,
  describeAutoInitiative,
  getSemanticStatColor,
  listCharacterConditionSources,
  listCharacterPortraitSources,
  listCharacterStatSources,
  parseStatSource,
  serializeStatSource,
  type PartyConditionsSource,
  type PartyInitiativeSource,
  type PartyPortraitSource,
  type PartyStatKind,
  type PartyStatSlot,
} from '../collab/partyStats';
import PartyBar from './PartyBar';

/** Parses a pasted invite URL (with `#join=<id>[&role=spectator]`) or raw room code (`ucs-...`). */
function parseJoinInput(raw: string): { hostId: string; role: ParticipantRole } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hashIdx = trimmed.indexOf('#join=');
  const fragment = hashIdx !== -1 ? trimmed.slice(hashIdx + '#join='.length) : trimmed;
  const [rawId, ...rest] = fragment.split('&');
  const hostId = decodeURIComponent(rawId.trim());
  if (!hostId) return null;
  const params = new URLSearchParams(rest.join('&'));
  const role: ParticipantRole = params.get('role') === 'spectator' ? 'spectator' : 'editor';
  return { hostId, role };
}

export { PartyBar as SessionIndicator };

const primaryButton = 'px-4 py-2 rounded-button font-body text-sm font-bold bg-theme-accent text-theme-paper hover:bg-theme-accent-hover disabled:opacity-50 disabled:cursor-not-allowed';
const secondaryButton = 'px-3.5 py-2 rounded-button font-body text-sm border border-theme-border hover:bg-theme-accent/10';
const inputClass = 'mt-1 w-full px-3 py-2 bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-button text-theme-ink text-sm';
const disclosureSummary = 'flex cursor-pointer list-none items-center gap-2 px-2.5 py-2 text-xs font-semibold hover:text-theme-accent [&::-webkit-details-marker]:hidden';

function NameField({ autoFocus, label = 'Your name' }: { autoFocus?: boolean; label?: string }) {
  const displayName = useSessionStore((state) => state.displayName);
  const setDisplayName = useSessionStore((state) => state.setDisplayName);
  return (
    <label className="mt-4 block font-body text-sm font-semibold">
      {label}
      <input
        autoFocus={autoFocus}
        value={displayName}
        maxLength={32}
        placeholder="Shown to the others"
        onChange={(event) => setDisplayName(event.target.value)}
        className={inputClass}
      />
    </label>
  );
}

function CopyLink({ label, link, secondaryLink, secondaryLabel }: { label: string; link: string; secondaryLink?: string | null; secondaryLabel?: string }) {
  const [copied, setCopied] = useState(false);
  const [copiedSecondary, setCopiedSecondary] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!copiedSecondary) return;
    const timer = window.setTimeout(() => setCopiedSecondary(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedSecondary]);

  const copy = async (value: string, mark: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(value);
      mark(true);
    } catch {
      // Clipboard access can be blocked; the link stays selectable in the field.
    }
  };

  return (
    <div className="mt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="font-body text-[11px] font-bold uppercase tracking-wider text-theme-muted">{label}</p>
        {secondaryLink && (
          <button
            type="button"
            onClick={() => void copy(secondaryLink, setCopiedSecondary)}
            className="flex items-center gap-1 rounded-button px-1.5 py-0.5 text-[11px] font-semibold text-theme-muted transition-colors hover:bg-theme-accent/10 hover:text-theme-ink"
            title="Copy read-only spectator invite link"
          >
            {copiedSecondary ? <Check className="h-3 w-3 text-green-500" /> : <Eye className="h-3 w-3" />}
            {copiedSecondary ? 'Spectator link copied' : (secondaryLabel || 'Copy spectator link')}
          </button>
        )}
      </div>
      <div className="mt-1 flex gap-2">
        <input
          readOnly
          value={link}
          aria-label={label}
          onFocus={(event) => event.currentTarget.select()}
          className="min-w-0 flex-1 px-2.5 py-1.5 bg-theme-background border-[length:var(--border-width)] border-theme-border rounded-button font-body text-xs text-theme-ink"
        />
        <button type="button" onClick={() => void copy(link, setCopied)} className={`${secondaryButton} !py-1.5 !px-3 flex items-center gap-1.5 text-xs`}>
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

/** The invite link is the same every time you host from this browser; renewing it cuts off everyone holding the old one. */
function RenewLink({ reusable, onRenew }: { reusable: boolean; onRenew: () => void }) {
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-theme-muted">
      <p className="min-w-0 flex-1">
        {reusable
          ? 'This link stays the same every time you host from this browser.'
          : 'Another tab is using your usual link, so this session has a temporary one.'}
      </p>
      {confirming ? (
        <span className="flex items-center gap-1.5">
          <span className="font-semibold text-theme-ink">Disconnects everyone.</span>
          <button type="button" onClick={() => { setConfirming(false); onRenew(); }} className="rounded-button border border-red-500/60 px-2 py-0.5 font-semibold text-red-500 hover:bg-red-600 hover:text-white">Generate</button>
          <button type="button" onClick={() => setConfirming(false)} className="rounded-button px-2 py-0.5 font-semibold hover:text-theme-ink">Cancel</button>
        </span>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className="flex items-center gap-1 rounded-button px-1.5 py-0.5 font-semibold transition-colors hover:bg-theme-accent/10 hover:text-theme-ink">
          <RefreshCw className="h-3 w-3" />
          Generate a new link
        </button>
      )}
    </div>
  );
}

function StatSlotsEditor({
  slots,
  onChange,
}: {
  slots: PartyStatSlot[];
  onChange: (next: PartyStatSlot[]) => void;
}) {
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<PartyStatKind>('value');

  const addSlot = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const id = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '_') || uuidv4().slice(0, 8);
    const uniqueId = slots.some((s) => s.id === id) ? `${id}_${uuidv4().slice(0, 4)}` : id;
    onChange([
      ...slots,
      {
        id: uniqueId,
        name: trimmed.slice(0, 24),
        kind: newKind,
        hint: trimmed.toLowerCase(),
        color: getSemanticStatColor(trimmed, newKind),
      },
    ]);
    setNewName('');
  };

  return (
    <div className="mt-2 rounded-theme border border-theme-border bg-theme-background/50 p-3">
      <p className="font-body text-xs font-bold uppercase tracking-wider text-theme-muted">Tracked Party Stats</p>
      <p className="mt-1 text-[11px] text-theme-muted">
        Players auto-match these from their own widgets or <code className="font-mono">@labels</code> — no sheet redesign required.
      </p>

      {slots.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {slots.map((slot) => (
            <li key={slot.id} className="flex items-center gap-2 rounded-button border border-theme-border bg-theme-paper px-2.5 py-1 text-xs">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: slot.color || getSemanticStatColor(slot.name, slot.kind) }} />
              <span className="min-w-0 flex-1 truncate font-semibold">{slot.name}</span>
              <span className="rounded bg-theme-background px-1.5 py-0.5 text-[10px] uppercase text-theme-muted">{slot.kind}</span>
              <button
                type="button"
                onClick={() => onChange(slots.filter((s) => s.id !== slot.id))}
                aria-label={`Remove ${slot.name}`}
                className="text-theme-muted hover:text-red-500"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2 flex items-stretch gap-1.5">
        <input
          value={newName}
          maxLength={24}
          placeholder="Add stat (e.g. Stress, Armor)"
          onChange={(event) => setNewName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              addSlot();
            }
          }}
          className="min-w-0 flex-1 rounded-button border border-theme-border bg-theme-paper px-2.5 py-1.5 text-xs text-theme-ink"
        />
        <select
          aria-label="Stat display type"
          value={newKind}
          onChange={(event) => setNewKind(event.target.value as PartyStatKind)}
          className="rounded-button border border-theme-border bg-theme-paper px-2 py-1.5 text-xs text-theme-ink"
        >
          <option value="bar">Bar</option>
          <option value="value">Value</option>
        </select>
        <button
          type="button"
          onClick={addSlot}
          disabled={!newName.trim()}
          className="flex items-center gap-1 rounded-button bg-theme-accent px-2.5 py-1.5 text-xs font-bold text-theme-paper hover:bg-theme-accent-hover disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          Add
        </button>
      </div>

      <p className="mt-2.5 border-t border-theme-border/60 pt-2 text-[11px] leading-snug text-theme-muted">
        <strong className="font-semibold text-theme-ink">Also auto-detected:</strong>{' '}
        Portrait, active Conditions &amp; Temporary Effects, and Initiative bonus{' '}
        (matches <code className="font-mono">Initiative</code>, <code className="font-mono">Init</code>, <code className="font-mono">Reflex</code>, or <code className="font-mono">@init</code> when adding to Initiative Tracker).
      </p>
    </div>
  );
}

function HostParticipantManager() {
  const participants = useSessionStore((state) => state.participants);
  const partyMembers = useSessionStore((state) => state.partyMembers);
  const setGuestRole = useSessionStore((state) => state.setGuestRole);
  const kickGuest = useSessionStore((state) => state.kickGuest);
  const inspectPartyMember = useSessionStore((state) => state.inspectPartyMember);
  const closeDialog = useSessionStore((state) => state.closeDialog);

  if (participants.length === 0) return null;
  const partyById = new Map(partyMembers.map((m) => [m.participantId, m]));

  return (
    <div className="mt-4">
      <p className="font-body text-xs font-bold uppercase tracking-wider text-theme-muted">In this session ({participants.length})</p>
      <ul className="mt-1.5 max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
        {participants.map((participant) => {
          const member = partyById.get(participant.id);
          const showSubName = Boolean(
            member && member.characterName.trim().toLowerCase() !== participant.name.trim().toLowerCase(),
          );
          return (
            <li key={participant.id} className="flex items-center gap-2 rounded-button border border-theme-border/70 bg-theme-background/50 px-2.5 py-1.5 font-body text-xs">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: participant.color }} aria-hidden="true" />
              <div className="min-w-0 flex-1 truncate">
                <span className="font-semibold">{member ? member.characterName : participant.name}</span>
                {showSubName && <span className="ml-1.5 text-theme-muted">({participant.name})</span>}
              </div>
              {participant.isHost ? (
                <span className="rounded bg-theme-accent/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-theme-accent">Host</span>
              ) : (
                <div className="flex shrink-0 items-center gap-1">
                  {member?.shareSheetWithGm && (
                    <button
                      type="button"
                      onClick={() => {
                        closeDialog();
                        inspectPartyMember(participant.id);
                      }}
                      title="Inspect player sheet"
                      className="flex h-6 w-6 items-center justify-center rounded-button border border-theme-border bg-theme-paper text-theme-ink hover:bg-theme-accent hover:text-theme-paper"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <select
                    aria-label={`Role for ${participant.name}`}
                    value={participant.role}
                    onChange={(event) => setGuestRole(participant.id, event.target.value as ParticipantRole)}
                    className={`h-6 cursor-pointer rounded-button border px-1.5 text-[10px] font-semibold transition-colors ${
                      participant.role === 'spectator'
                        ? 'border-sky-500/50 bg-sky-500/15 text-sky-600 dark:text-sky-300'
                        : 'border-theme-border bg-theme-paper text-theme-ink hover:bg-theme-accent/10'
                    }`}
                  >
                    <option value="editor">Editor</option>
                    <option value="spectator">Spectator</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => kickGuest(participant.id)}
                    title={`Remove ${participant.name} from session`}
                    aria-label={`Remove ${participant.name}`}
                    className="flex h-6 w-6 items-center justify-center rounded-button border border-theme-border bg-theme-paper text-red-500 hover:bg-red-500 hover:text-white"
                  >
                    <UserX className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Which characters are shared in a session and which players can open each one. */
function SharedCharactersManager() {
  const access = useSessionStore((state) => state.access);
  const participants = useSessionStore((state) => state.participants);
  const addSharedCharacter = useSessionStore((state) => state.addSharedCharacter);
  const removeSharedCharacter = useSessionStore((state) => state.removeSharedCharacter);
  const setStartCharacter = useSessionStore((state) => state.setStartCharacter);
  const setCharacterAccess = useSessionStore((state) => state.setCharacterAccess);
  const characters = useStore((state) => state.characters);
  const transientCharacterIds = useStore((state) => state.transientCharacterIds);
  const [open, setOpen] = useState(false);
  // A change that would take a character away from players who are looking at it asks where to send them.
  const [pending, setPending] = useState<
    | { kind: 'access'; target: string | 'all'; characterId: string }
    | { kind: 'remove'; characterId: string }
    | null
  >(null);
  const [destination, setDestination] = useState('');
  const promptRef = useRef<HTMLDivElement>(null);

  // The prompt can sit below the fold of the dialog, so bring it into view when it appears.
  useEffect(() => {
    if (pending) promptRef.current?.scrollIntoView({ block: 'nearest' });
  }, [pending]);

  if (!access) return null;
  const shared = access.characters;
  const guests = participants.filter((participant) => !participant.isHost);
  const sharedIds = new Set(shared.map((entry) => entry.id));
  const unshared = characters.filter((character) => !sharedIds.has(character.id) && !transientCharacterIds.includes(character.id));
  const nameOf = (id: string) => shared.find((entry) => entry.id === id)?.name ?? 'Character';

  const viewersOf = (characterId: string, target?: string | 'all') => guests.filter((guest) => {
    const state = access.guests[guest.id];
    return state?.viewing === characterId && (target === undefined || target === 'all' || target === guest.id);
  });

  const viewersNow = pending ? viewersOf(pending.characterId, pending.kind === 'access' ? pending.target : undefined) : [];
  // Only characters every affected player can open are offered as a destination.
  const destinationsFor = (characterId: string, viewers: typeof guests) => shared.filter((entry) => (
    entry.id !== characterId && viewers.every((guest) => access.guests[guest.id]?.access.includes(entry.id))
  ));
  const destinationOptions = pending && viewersNow.length ? destinationsFor(pending.characterId, viewersNow) : [];
  const selectedDestination = destinationOptions.find((entry) => entry.id === destination) ?? destinationOptions[0];
  const withoutDestination = pending ? viewersNow.filter((guest) => !destinationsFor(pending.characterId, [guest]).length) : [];

  const revoke = (change: NonNullable<typeof pending>, redirectTo?: string) => {
    if (change.kind === 'access') setCharacterAccess(change.target, change.characterId, false, redirectTo);
    else removeSharedCharacter(change.characterId, redirectTo);
    setPending(null);
  };

  const startRevoke = (next: NonNullable<typeof pending>) => {
    const target = next.kind === 'access' ? next.target : undefined;
    const viewers = viewersOf(next.characterId, target);
    if (viewers.length === 0) {
      revoke(next);
      return;
    }
    const options = destinationsFor(next.characterId, viewers);
    setDestination(options.find((entry) => entry.id === access.startId)?.id ?? options[0]?.id ?? '');
    setPending(next);
  };

  const toggleAccess = (target: string | 'all', characterId: string, allowed: boolean) => {
    if (allowed) setCharacterAccess(target, characterId, true);
    else startRevoke({ kind: 'access', target, characterId });
  };

  return (
    <div className="mt-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => { setPending(null); setOpen((value) => !value); }}
        className="flex w-full items-center gap-2 rounded-button border border-theme-border bg-theme-background/50 px-3 py-2 text-left text-xs transition-colors hover:border-theme-accent"
      >
        <Users className="h-3.5 w-3.5 shrink-0 text-theme-accent" />
        <div className="min-w-0 flex-1">
          <span className="font-semibold text-theme-ink">Characters &amp; access</span>
          <p className="truncate text-[11px] text-theme-muted">{shared.length === 1 ? '1 character shared' : `${shared.length} characters shared`}</p>
        </div>
        {open ? <ChevronDown className="h-4 w-4 shrink-0 text-theme-muted" /> : <ChevronRight className="h-4 w-4 shrink-0 text-theme-muted" />}
      </button>

      {open && (
        <div className="mt-2 space-y-3 font-body text-xs">
          <ul className="space-y-1.5">
            {shared.map((entry) => {
              if (access.boardId === entry.id) {
                return (
                  <li key={entry.id} className="flex items-center gap-2 px-2.5 py-1.5">
                    <span className="min-w-0 flex-1 break-words font-semibold">{entry.name}</span>
                    <span className="shrink-0 text-[11px] text-theme-muted">Table board · Everyone</span>
                  </li>
                );
              }
              const allowedCount = guests.filter((guest) => access.guests[guest.id]?.access.includes(entry.id)).length;
              const canSetStart = !access.boardId && shared.length > 1;
              return (
                <li key={entry.id}>
                  <details className="group rounded-button border border-theme-border/70 bg-theme-background/50">
                    <summary className={disclosureSummary}>
                      <span className="min-w-0 flex-1 break-words">{entry.name}</span>
                      {canSetStart && access.startId === entry.id && <span className="text-[11px] text-theme-muted">Start</span>}
                      {guests.length > 0 && <span className="shrink-0 text-[11px] text-theme-muted">{allowedCount}/{guests.length} {guests.length === 1 ? 'player' : 'players'}</span>}
                      <ChevronRight className="h-4 w-4 shrink-0 group-open:rotate-90" />
                    </summary>
                    <div className="border-t border-theme-border/60 px-2.5 py-1">
                      {canSetStart && (
                        <label className="flex cursor-pointer items-center gap-2 py-2">
                          <input
                            type="radio"
                            name="shared-start-character"
                            checked={access.startId === entry.id}
                            onChange={() => setStartCharacter(entry.id)}
                            className="h-4 w-4 accent-theme-accent"
                          />
                          New players start here
                        </label>
                      )}
                      <label className="flex cursor-pointer items-center gap-2 py-2 font-semibold">
                        <input
                          type="checkbox"
                          checked={access.everyone.includes(entry.id)}
                          onChange={(event) => toggleAccess('all', entry.id, event.target.checked)}
                          className="h-4 w-4 shrink-0 accent-theme-accent"
                        />
                        Everyone, including new players
                      </label>
                      {guests.map((guest) => (
                        <label key={guest.id} className="flex cursor-pointer items-center gap-2 py-2">
                          <input
                            type="checkbox"
                            checked={access.guests[guest.id]?.access.includes(entry.id) ?? false}
                            onChange={(event) => toggleAccess(guest.id, entry.id, event.target.checked)}
                            aria-label={`${guest.name} can open ${entry.name}`}
                            className="h-4 w-4 shrink-0 accent-theme-accent"
                          />
                          <span className="min-w-0 flex-1 break-words">{guest.name}</span>
                          {access.guests[guest.id]?.viewing === entry.id && <span className="text-[11px] text-theme-muted">Viewing</span>}
                        </label>
                      ))}
                      {shared.length > 1 && (
                        <button
                          type="button"
                          onClick={() => startRevoke({ kind: 'remove', characterId: entry.id })}
                          aria-label={`Stop sharing ${entry.name}`}
                          className="flex items-center gap-2 py-2 text-red-500 hover:underline"
                        >
                          <Trash2 className="h-4 w-4" />
                          Stop sharing
                        </button>
                      )}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>

          {unshared.length > 0 && (
            <select
              aria-label="Share another character"
              value=""
              onChange={(event) => event.target.value && addSharedCharacter(event.target.value)}
              className={`${inputClass} !mt-0`}
            >
              <option value="">Share another character…</option>
              {unshared.map((character) => (
                <option key={character.id} value={character.id}>{character.name}</option>
              ))}
            </select>
          )}

          {pending && (
            <div ref={promptRef} role="alertdialog" aria-label="Where should these players go?" className="space-y-2 rounded-button border border-amber-500/50 bg-amber-500/10 p-2.5">
              <p className="break-words">
                {viewersNow.length > 0
                  ? `${viewersNow.map((guest) => guest.name).join(', ')} ${viewersNow.length === 1 ? 'is' : 'are'} currently on `
                  : 'No one is currently on '}
                <strong>{nameOf(pending.characterId)}</strong>.
              </p>
              {selectedDestination ? (
                <>
                  <p>Send them to:</p>
                  <select
                    aria-label="Send them to"
                    value={selectedDestination.id}
                    onChange={(event) => setDestination(event.target.value)}
                    className={`${inputClass} !mt-0`}
                  >
                    {destinationOptions.map((entry) => (
                      <option key={entry.id} value={entry.id}>{entry.name}</option>
                    ))}
                  </select>
                  <p className="text-[11px] text-theme-muted">Only characters they can open are listed.</p>
                </>
              ) : (
                <>
                  {withoutDestination.length < viewersNow.length && <p>Each player with another available character will switch to it automatically.</p>}
                  {withoutDestination.length > 0 && <p>Waiting for access to another character: {withoutDestination.map((guest) => guest.name).join(', ')}.</p>}
                </>
              )}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setPending(null)} className={`${secondaryButton} !py-1 !px-2.5 text-xs`}>Cancel</button>
                <button type="button" onClick={() => revoke(pending, selectedDestination?.id)} className={`${primaryButton} !py-1 !px-2.5 text-xs`}>
                  {pending.kind === 'remove' ? 'Stop sharing' : 'Remove access'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function GuestParticipantList() {
  const participants = useSessionStore((state) => state.participants);
  if (participants.length === 0) return null;
  return (
    <div className="mt-4">
      <p className="font-body text-xs font-bold uppercase tracking-wider text-theme-muted">In this session</p>
      <ul className="mt-1 space-y-1">
        {participants.map((participant) => (
          <li key={participant.id} className="flex items-center gap-2 font-body text-sm">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: participant.color }} aria-hidden="true" />
            <span className="truncate">{participant.name}</span>
            {participant.isHost && <span className="text-xs text-theme-muted">host</span>}
            {!participant.isHost && participant.role === 'spectator' && <span className="text-xs text-sky-500">spectator</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function PlayerStatMappingSection() {
  const characters = useStore((state) => state.characters);
  const transientCharacterIds = useStore((state) => state.transientCharacterIds);
  const playerCharacterId = useSessionStore((state) => state.playerCharacterId);
  const statSlots = useSessionStore((state) => state.statSlots);
  const playerStatMapping = useSessionStore((state) => state.playerStatMapping);
  const playerAutoFieldOverrides = useSessionStore((state) => state.playerAutoFieldOverrides);
  const shareSheetWithGm = useSessionStore((state) => state.shareSheetWithGm);
  const setPlayerCharacter = useSessionStore((state) => state.setPlayerCharacter);
  const setPlayerStatMapping = useSessionStore((state) => state.setPlayerStatMapping);
  const setPlayerAutoFieldOverrides = useSessionStore((state) => state.setPlayerAutoFieldOverrides);
  const setShareSheetWithGm = useSessionStore((state) => state.setShareSheetWithGm);

  const savedCharacters = useMemo(
    () => characters.filter((c) => !transientCharacterIds.includes(c.id)),
    [characters, transientCharacterIds],
  );
  const selectedCharacter = savedCharacters.find((c) => c.id === playerCharacterId);
  const options = useMemo(
    () => (selectedCharacter ? listCharacterStatSources(selectedCharacter) : []),
    [selectedCharacter],
  );
  const portraitChoices = useMemo(
    () => (selectedCharacter ? listCharacterPortraitSources(selectedCharacter) : []),
    [selectedCharacter],
  );
  const conditionChoices = useMemo(
    () => (selectedCharacter ? listCharacterConditionSources(selectedCharacter) : []),
    [selectedCharacter],
  );
  const autoInitPreview = useMemo(
    () => (selectedCharacter ? describeAutoInitiative(selectedCharacter) : null),
    [selectedCharacter],
  );
  const barsGroup = options.filter((o) => o.group === 'Bars & Pools');
  const fieldsGroup = options.filter((o) => o.group === 'Stats & Fields');
  const labelsGroup = options.filter((o) => o.group === 'Labels');

  const portraitValue = (() => {
    const src = playerAutoFieldOverrides.portrait;
    if (!src || src.kind === 'auto') return 'auto';
    if (src.kind === 'none') return 'none';
    return `widget:${src.widgetId}`;
  })();

  const conditionsValue = (() => {
    const src = playerAutoFieldOverrides.conditions;
    if (!src || src.kind === 'auto') return 'auto';
    if (src.kind === 'none') return 'none';
    return `widget:${src.widgetId}`;
  })();

  const initiativeValue = (() => {
    const src = playerAutoFieldOverrides.initiative;
    if (!src || src.kind === 'auto') return 'auto';
    return serializeStatSource(src);
  })();

  const autoPortraitHint = portraitChoices[0] ? portraitChoices[0].label : 'None found';
  const autoConditionsHint = conditionChoices.length > 0
    ? conditionChoices.map((c) => c.label).slice(0, 2).join(', ') + (conditionChoices.length > 2 ? ` +${conditionChoices.length - 2}` : '')
    : 'None found';
  const autoInitHint = autoInitPreview
    ? `${autoInitPreview.label} (${autoInitPreview.bonus >= 0 ? `+${autoInitPreview.bonus}` : autoInitPreview.bonus})`
    : 'None found (+0)';

  const optionByKey = useMemo(() => new Map(options.map((opt) => [opt.key, opt])), [options]);
  const matchedStatSummary = useMemo(() => {
    const parts: string[] = [];
    for (const slot of statSlots) {
      const key = serializeStatSource(playerStatMapping[slot.id] ?? { kind: 'none' });
      const matched = optionByKey.get(key);
      if (matched) parts.push(`${slot.name}: ${matched.preview}`);
    }
    if (autoInitPreview && (!playerAutoFieldOverrides.initiative || playerAutoFieldOverrides.initiative.kind === 'auto')) {
      parts.push(`Init ${autoInitPreview.bonus >= 0 ? `+${autoInitPreview.bonus}` : autoInitPreview.bonus}`);
    }
    return parts;
  }, [autoInitPreview, optionByKey, playerAutoFieldOverrides.initiative, playerStatMapping, statSlots]);

  const hasAutoOverrides = Boolean(
    (playerAutoFieldOverrides.portrait && playerAutoFieldOverrides.portrait.kind !== 'auto')
    || (playerAutoFieldOverrides.conditions && playerAutoFieldOverrides.conditions.kind !== 'auto')
    || (playerAutoFieldOverrides.initiative && playerAutoFieldOverrides.initiative.kind !== 'auto'),
  );
  const [customizeStatsOpen, setCustomizeStatsOpen] = useState(
    () => Boolean(selectedCharacter && statSlots.length > 0 && matchedStatSummary.length === 0),
  );
  const [autoFieldsOpen, setAutoFieldsOpen] = useState(() => hasAutoOverrides);

  return (
    <div className="mt-4 space-y-3 rounded-theme border border-theme-border bg-theme-background/50 p-3">
      <label className="block font-body text-xs font-bold uppercase tracking-wider text-theme-muted">
        Your Character at the Table
        <select
          value={playerCharacterId ?? ''}
          onChange={(event) => setPlayerCharacter(event.target.value || null)}
          className={`${inputClass} !mt-1.5 font-normal`}
        >
          <option value="">No character (observer only)</option>
          {savedCharacters.map((character) => (
            <option key={character.id} value={character.id}>{character.name}</option>
          ))}
        </select>
      </label>

      {selectedCharacter && (
        <div className="space-y-2">
          <button
            type="button"
            aria-expanded={customizeStatsOpen}
            onClick={() => setCustomizeStatsOpen((open) => !open)}
            className="flex w-full items-center gap-2 rounded-button border border-theme-border bg-theme-paper px-2.5 py-1.5 text-left text-xs transition-colors hover:border-theme-accent"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-theme-accent" />
            <div className="min-w-0 flex-1">
              <span className="font-semibold text-theme-ink">Customize synced stats</span>
              <p className="truncate text-[11px] text-theme-muted">
                {matchedStatSummary.length > 0
                  ? matchedStatSummary.join(' · ')
                  : 'No stats matched yet — click to map'}
              </p>
            </div>
            {customizeStatsOpen
              ? <ChevronDown className="h-4 w-4 shrink-0 text-theme-muted" />
              : <ChevronRight className="h-4 w-4 shrink-0 text-theme-muted" />}
          </button>

          {customizeStatsOpen && (
            <div className="space-y-2 rounded-button border border-theme-border/70 bg-theme-paper/60 p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-body text-[11px] font-bold uppercase tracking-wider text-theme-muted">
                  {statSlots.length > 0 ? 'Map stats to Party Bar' : 'Party Sync'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPlayerStatMapping(autoMapPartyStats(selectedCharacter, statSlots));
                    setPlayerAutoFieldOverrides({});
                  }}
                  className="flex items-center gap-1 rounded-button border border-theme-border bg-theme-paper px-2 py-0.5 text-[11px] font-semibold text-theme-ink hover:bg-theme-accent/10"
                >
                  <RefreshCw className="h-3 w-3" />
                  Auto-match all
                </button>
              </div>

              {statSlots.map((slot) => {
                const currentKey = serializeStatSource(playerStatMapping[slot.id] ?? { kind: 'none' });
                return (
                  <label key={slot.id} className="grid grid-cols-[minmax(0,96px)_1fr] items-center gap-2 text-xs">
                    <span className="truncate font-semibold text-theme-ink">
                      {slot.name}
                      <span className="ml-1 text-[10px] font-normal text-theme-muted">({slot.kind})</span>
                    </span>
                    <select
                      value={currentKey}
                      onChange={(event) => {
                        setPlayerStatMapping({
                          ...playerStatMapping,
                          [slot.id]: parseStatSource(event.target.value),
                        });
                      }}
                      className="min-w-0 rounded-button border border-theme-border bg-theme-paper px-2 py-1 text-xs text-theme-ink"
                    >
                      <option value="none">— Hide / Not mapped —</option>
                      {barsGroup.length > 0 && (
                        <optgroup label="Bars & Pools">
                          {barsGroup.map((opt) => (
                            <option key={opt.key} value={opt.key}>{opt.label} ({opt.preview})</option>
                          ))}
                        </optgroup>
                      )}
                      {fieldsGroup.length > 0 && (
                        <optgroup label="Stats & Fields">
                          {fieldsGroup.map((opt) => (
                            <option key={opt.key} value={opt.key}>{opt.label} ({opt.preview})</option>
                          ))}
                        </optgroup>
                      )}
                      {labelsGroup.length > 0 && (
                        <optgroup label="Labels">
                          {labelsGroup.map((opt) => (
                            <option key={opt.key} value={opt.key}>{opt.label} ({opt.preview})</option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </label>
                );
              })}

              <div className="border-t border-theme-border/60 pt-2">
                <button
                  type="button"
                  aria-expanded={autoFieldsOpen}
                  onClick={() => setAutoFieldsOpen((open) => !open)}
                  className="flex w-full items-center justify-between text-left text-[11px] font-bold uppercase tracking-wider text-theme-muted hover:text-theme-ink"
                >
                  <span>Auto-Detected Fields (Portrait, Conditions, Init)</span>
                  {autoFieldsOpen
                    ? <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                    : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
                </button>

                {autoFieldsOpen && (
                  <div className="mt-2 space-y-2">
                    <label className="grid grid-cols-[minmax(0,96px)_1fr] items-center gap-2 text-xs">
                      <span className="truncate font-semibold text-theme-ink">Portrait</span>
                      <select
                        aria-label="Portrait source"
                        value={portraitValue}
                        onChange={(event) => {
                          const val = event.target.value;
                          const next: PartyPortraitSource = val === 'auto'
                            ? { kind: 'auto' }
                            : val === 'none'
                              ? { kind: 'none' }
                              : { kind: 'imageWidget', widgetId: val.slice(7) };
                          setPlayerAutoFieldOverrides({ ...playerAutoFieldOverrides, portrait: next });
                        }}
                        className="min-w-0 rounded-button border border-theme-border bg-theme-paper px-2 py-1 text-xs text-theme-ink"
                      >
                        <option value="auto">Auto ({autoPortraitHint})</option>
                        <option value="none">— Hide portrait —</option>
                        {portraitChoices.map((choice) => (
                          <option key={choice.widgetId} value={`widget:${choice.widgetId}`}>{choice.label}</option>
                        ))}
                      </select>
                    </label>

                    <label className="grid grid-cols-[minmax(0,96px)_1fr] items-center gap-2 text-xs">
                      <span className="truncate font-semibold text-theme-ink">Conditions</span>
                      <select
                        aria-label="Conditions source"
                        value={conditionsValue}
                        onChange={(event) => {
                          const val = event.target.value;
                          const next: PartyConditionsSource = val === 'auto'
                            ? { kind: 'auto' }
                            : val === 'none'
                              ? { kind: 'none' }
                              : { kind: 'widget', widgetId: val.slice(7) };
                          setPlayerAutoFieldOverrides({ ...playerAutoFieldOverrides, conditions: next });
                        }}
                        className="min-w-0 rounded-button border border-theme-border bg-theme-paper px-2 py-1 text-xs text-theme-ink"
                      >
                        <option value="auto">Auto ({autoConditionsHint})</option>
                        <option value="none">— Hide conditions —</option>
                        {conditionChoices.map((choice) => (
                          <option key={choice.widgetId} value={`widget:${choice.widgetId}`}>
                            {choice.label}{choice.detail ? ` (${choice.detail})` : ''}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="grid grid-cols-[minmax(0,96px)_1fr] items-center gap-2 text-xs">
                      <span className="truncate font-semibold text-theme-ink">Initiative</span>
                      <select
                        aria-label="Initiative bonus source"
                        value={initiativeValue}
                        onChange={(event) => {
                          const val = event.target.value;
                          const next: PartyInitiativeSource = val === 'auto' ? { kind: 'auto' } : parseStatSource(val);
                          setPlayerAutoFieldOverrides({ ...playerAutoFieldOverrides, initiative: next });
                        }}
                        className="min-w-0 rounded-button border border-theme-border bg-theme-paper px-2 py-1 text-xs text-theme-ink"
                      >
                        <option value="auto">Auto ({autoInitHint})</option>
                        <option value="none">— None (+0) —</option>
                        {fieldsGroup.length > 0 && (
                          <optgroup label="Stats & Fields">
                            {fieldsGroup.map((opt) => (
                              <option key={opt.key} value={opt.key}>{opt.label} ({opt.preview})</option>
                            ))}
                          </optgroup>
                        )}
                        {labelsGroup.length > 0 && (
                          <optgroup label="Labels">
                            {labelsGroup.map((opt) => (
                              <option key={opt.key} value={opt.key}>{opt.label} ({opt.preview})</option>
                            ))}
                          </optgroup>
                        )}
                        {barsGroup.length > 0 && (
                          <optgroup label="Bars & Pools">
                            {barsGroup.map((opt) => (
                              <option key={opt.key} value={opt.key}>{opt.label} ({opt.preview})</option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </label>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {selectedCharacter && (
        <label className="flex cursor-pointer items-center gap-2 text-xs text-theme-ink">
          <input
            type="checkbox"
            checked={shareSheetWithGm}
            onChange={(event) => setShareSheetWithGm(event.target.checked)}
            className="h-4 w-4 accent-theme-accent"
          />
          Allow GM to inspect my sheet (read-only)
        </label>
      )}
    </div>
  );
}

export default function SessionDialog() {
  const role = useSessionStore((state) => state.role);
  const sessionMode = useSessionStore((state) => state.sessionMode);
  const selfRole = useSessionStore((state) => state.selfRole);
  const locked = useSessionStore((state) => state.locked);
  const phase = useSessionStore((state) => state.phase);
  const link = useSessionStore((state) => state.link);
  const spectatorLink = useSessionStore((state) => state.spectatorLink);
  const statSlots = useSessionStore((state) => state.statSlots);
  const detail = useSessionStore((state) => state.detail);
  const hostId = useSessionStore((state) => state.hostId);
  const characterId = useSessionStore((state) => state.characterId);
  const boardCharacterId = useSessionStore((state) => state.boardCharacterId);
  const multipleGuestCharacters = useSessionStore((state) => state.guestCharacters.length > 1);
  const dialogOpen = useSessionStore((state) => state.dialogOpen);
  const pendingJoinId = useSessionStore((state) => state.pendingJoinId);
  const pendingJoinRole = useSessionStore((state) => state.pendingJoinRole);
  const closeDialog = useSessionStore((state) => state.closeDialog);
  const startHosting = useSessionStore((state) => state.startHosting);
  const joinSession = useSessionStore((state) => state.joinSession);
  const leaveSession = useSessionStore((state) => state.leaveSession);
  const renewInviteLink = useSessionStore((state) => state.renewInviteLink);
  const linkReusable = useSessionStore((state) => state.linkReusable);
  const saveGuestCopy = useSessionStore((state) => state.saveGuestCopy);
  const setLocked = useSessionStore((state) => state.setLocked);
  const setStatSlots = useSessionStore((state) => state.setStatSlots);

  const activeCharacterId = useStore((state) => state.activeCharacterId);
  const characters = useStore((state) => state.characters);
  const transientCharacterIds = useStore((state) => state.transientCharacterIds);
  const activeCharacter = characters.find((character) => character.id === (characterId ?? activeCharacterId));
  const copyId = useSessionStore((state) => guestCopyId(state, activeCharacterId));
  const sharedName = activeCharacter?.name;
  const boardName = characters.find((character) => character.id === boardCharacterId)?.name;
  const savedCharacters = useMemo(
    () => characters.filter((character) => !transientCharacterIds.includes(character.id)),
    [characters, transientCharacterIds],
  );

  const [idleTab, setIdleTab] = useState<'host' | 'join'>('host');
  const [manualJoinCode, setManualJoinCode] = useState('');
  const [hostModeDraft, setHostModeDraft] = useState<SessionMode>('table');
  const [slotsDraft, setSlotsDraft] = useState<PartyStatSlot[]>(() => activeCharacter?.tableStatSlots ?? DEFAULT_PARTY_STAT_SLOTS);
  const [extraShareIds, setExtraShareIds] = useState<string[]>([]);
  const [configureStartOpen, setConfigureStartOpen] = useState(false);
  const [configureHostOpen, setConfigureHostOpen] = useState(false);
  const [joinCharId, setJoinCharId] = useState<string>('');
  const [joinShareSheet, setJoinShareSheet] = useState<boolean>(true);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!dialogOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeDialog();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [closeDialog, dialogOpen]);

  useEffect(() => {
    if (!dialogOpen) {
      setNotice(null);
      setConfigureStartOpen(false);
      setConfigureHostOpen(false);
      setExtraShareIds([]);
      return;
    }
    setSlotsDraft(activeCharacter?.tableStatSlots ?? DEFAULT_PARTY_STAT_SLOTS);

    const lastId = readLastPlayerCharacterId();
    const preferredJoinId = (lastId && savedCharacters.some((c) => c.id === lastId))
      ? lastId
      : (activeCharacterId && !transientCharacterIds.includes(activeCharacterId))
        ? activeCharacterId
        : (savedCharacters[0]?.id ?? '');
    setJoinCharId(preferredJoinId);
    const savedPrefs = readPlayerTablePrefs(preferredJoinId || null);
    setJoinShareSheet(savedPrefs.shareSheetWithGm ?? true);
  }, [activeCharacter?.tableStatSlots, activeCharacterId, dialogOpen, savedCharacters, transientCharacterIds]);

  if (!dialogOpen) return null;

  const canHostActive = !!activeCharacterId && !transientCharacterIds.includes(activeCharacterId);
  const busy = phase === 'starting' || phase === 'connecting';
  const joinTarget = pendingJoinId !== null && role !== 'host' && !(role === 'guest' && phase === 'active') ? pendingJoinId : null;

  let title = idleTab === 'join' ? 'Join a Live Session' : 'Host a Live Session';
  let body;
  if (joinTarget) {
    title = pendingJoinRole === 'spectator' ? 'Join as Spectator' : 'Join Live Session';
    body = (
      <>
        <p className="font-body text-sm text-theme-muted mt-2">
          {pendingJoinRole === 'spectator'
            ? 'You were invited as a read-only spectator. You can watch the table, maps, and timeline live without editing.'
            : 'Choose which character you’re bringing to the table — your sheet stays saved locally while your stats, portrait, and rolls sync live.'}
        </p>
        <NameField autoFocus />
        {pendingJoinRole !== 'spectator' && savedCharacters.length > 0 && (
          <div className="mt-3 space-y-2 rounded-theme border border-theme-border bg-theme-background/50 p-3">
            <label className="block font-body text-xs font-bold uppercase tracking-wider text-theme-muted">
              Your Character
              <select
                value={joinCharId}
                onChange={(event) => setJoinCharId(event.target.value)}
                className={`${inputClass} !mt-1 font-normal`}
              >
                <option value="">Join without a character</option>
                {savedCharacters.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            {joinCharId && (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-theme-ink">
                <input
                  type="checkbox"
                  checked={joinShareSheet}
                  onChange={(event) => setJoinShareSheet(event.target.checked)}
                  className="h-4 w-4 accent-theme-accent"
                />
                Allow GM to inspect my sheet (read-only)
              </label>
            )}
          </div>
        )}
        {detail && <p role="alert" className="mt-3 font-body text-sm text-red-500">{detail}</p>}
        <div className="flex justify-end gap-2 mt-6">
          <button type="button" onClick={closeDialog} className={secondaryButton}>Cancel</button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void joinSession(joinTarget, {
              requestedRole: pendingJoinRole,
              playerCharacterId: pendingJoinRole === 'spectator' ? null : (joinCharId || null),
              shareSheetWithGm: joinShareSheet,
            })}
            className={`${primaryButton} flex items-center gap-2`}
          >
            {busy && <LoaderCircle className="h-4 w-4 animate-spin" />}
            Join session
          </button>
        </div>
      </>
    );
  } else if (role === 'host') {
    title = sessionMode === 'table' ? 'Hosting Table / VTT' : 'Hosting Co-Edit Session';
    body = (
      <>
        <p className="font-body text-sm text-theme-muted mt-2">
          {sessionMode === 'table'
            ? `${sharedName || 'Your board'} is live as the shared Table. Sheets marked GM-only and hidden tokens stay private on your screen.`
            : `${sharedName || 'Your character'} is shared for real-time co-editing while this tab stays open.`}
        </p>

        {phase === 'starting' || !link ? (
          <p className="mt-4 flex items-center gap-2 font-body text-sm"><LoaderCircle className="h-4 w-4 animate-spin" />Starting the session…</p>
        ) : (
          <>
            <CopyLink
              label={sessionMode === 'table' ? 'Player invite link' : 'Editor invite link'}
              link={link}
              secondaryLink={spectatorLink}
              secondaryLabel="Copy spectator link"
            />
            <RenewLink reusable={linkReusable} onRenew={() => void renewInviteLink()} />
          </>
        )}

        {detail && <p role="alert" className="mt-3 font-body text-sm text-amber-500">{detail}</p>}
        <HostParticipantManager />
        <SharedCharactersManager />

        <div className="mt-4">
          <button
            type="button"
            aria-expanded={configureHostOpen}
            onClick={() => setConfigureHostOpen((open) => !open)}
            className="flex w-full items-center gap-2 rounded-button border border-theme-border bg-theme-background/50 px-3 py-2 text-left text-xs transition-colors hover:border-theme-accent"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-theme-accent" />
            <div className="min-w-0 flex-1">
              <span className="font-semibold text-theme-ink">Configure session</span>
              <p className="truncate text-[11px] text-theme-muted">
                {locked ? 'Locked' : 'Open to joins'}
                {sessionMode === 'table' && statSlots.length > 0 ? ` · Tracking ${statSlots.map((s) => s.name).join(', ')}` : ''}
              </p>
            </div>
            {configureHostOpen
              ? <ChevronDown className="h-4 w-4 shrink-0 text-theme-muted" />
              : <ChevronRight className="h-4 w-4 shrink-0 text-theme-muted" />}
          </button>

          {configureHostOpen && (
            <div className="mt-2 space-y-3">
              <div className="flex items-center justify-between rounded-button border border-theme-border bg-theme-background/50 px-3 py-2">
                <div className="flex items-center gap-2 text-xs">
                  {locked ? <Lock className="h-4 w-4 text-amber-500" /> : <Unlock className="h-4 w-4 text-theme-muted" />}
                  <div>
                    <p className="font-semibold text-theme-ink">{locked ? 'Session locked' : 'Open to joins'}</p>
                    <p className="text-[11px] text-theme-muted">{locked ? 'New players cannot join' : 'Anyone with the link can join'}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLocked(!locked)}
                  className={`${secondaryButton} !py-1 !px-2.5 text-xs font-semibold`}
                >
                  {locked ? 'Unlock' : 'Lock'}
                </button>
              </div>
              {sessionMode === 'table' && <StatSlotsEditor slots={statSlots} onChange={setStatSlots} />}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 mt-5">
          <button type="button" onClick={closeDialog} className={primaryButton}>Done</button>
          <button type="button" onClick={leaveSession} className="px-3.5 py-2 rounded-button font-body text-sm font-semibold border border-red-500/60 text-red-500 hover:bg-red-600 hover:text-white transition-colors">End session</button>
        </div>
      </>
    );
  } else if (role === 'guest') {
    title = phase === 'active'
      ? (sessionMode === 'table' ? 'Connected to Table' : 'In a Live Session')
      : phase === 'connecting'
        ? 'Connecting…'
        : 'Session ended';
    body = (
      <>
        {phase === 'connecting' && <p className="mt-4 flex items-center gap-2 font-body text-sm"><LoaderCircle className="h-4 w-4 animate-spin" />Connecting to the host…</p>}
        {phase === 'active' && (
          <p className="font-body text-sm text-theme-muted mt-2">
            {selfRole === 'spectator'
              ? `Viewing ${sharedName ? `“${sharedName}”` : 'the shared board'} as a read-only spectator.`
              : sessionMode === 'table'
                ? `Connected to ${boardName ? `“${boardName}”` : 'the GM table'}. Switch ${multipleGuestCharacters ? 'between characters and the Table Board' : 'between your own sheet and the Table Board'} from the session dock.`
                : `Co-editing ${sharedName ? `“${sharedName}”` : 'the shared character'} with the host.`}
          </p>
        )}
        {phase !== 'active' && phase !== 'connecting' && (
          <p className="font-body text-sm text-theme-muted mt-2">
            {detail ?? 'The session is over.'} The copy on screen stays available until you leave.
          </p>
        )}
        {phase === 'active' && sessionMode === 'table' && selfRole !== 'spectator' && <PlayerStatMappingSection />}
        {phase === 'active' && <GuestParticipantList />}
        {notice && <p role="status" className="mt-3 font-body text-sm text-green-600">{notice}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 mt-6">
          <div>
            {phase !== 'connecting' && copyId && (
              <button
                type="button"
                onClick={() => setNotice(saveGuestCopy() ? 'A copy was added to your workspace.' : 'Nothing to save.')}
                className="px-2.5 py-1.5 rounded-button font-body text-xs font-semibold text-theme-muted hover:bg-theme-accent/10 hover:text-theme-ink transition-colors"
              >
                {copyId === boardCharacterId ? 'Save table copy' : 'Save character copy'}
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {phase === 'lost' && hostId && <button type="button" onClick={() => void joinSession(hostId)} className={secondaryButton}>Reconnect</button>}
            <button type="button" onClick={leaveSession} className="px-3.5 py-2 rounded-button font-body text-sm font-semibold border border-red-500/60 text-red-500 hover:bg-red-600 hover:text-white transition-colors">Leave session</button>
            <button type="button" onClick={closeDialog} className={primaryButton}>{phase === 'active' ? 'Done' : 'Close'}</button>
          </div>
        </div>
      </>
    );
  } else {
    const parsedManualJoin = parseJoinInput(manualJoinCode);
    body = (
      <>
        <p className="font-body text-sm text-theme-muted mt-2">
          Play together peer-to-peer right from your browser — no account or server needed.
        </p>

        {/* Host vs Join tab switcher */}
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-button border border-theme-border bg-theme-background p-1" role="tablist" aria-label="Host or join session">
          <button
            type="button"
            role="tab"
            aria-selected={idleTab === 'host'}
            onClick={() => setIdleTab('host')}
            className={`flex items-center justify-center gap-1.5 rounded-button px-3 py-1.5 font-body text-xs font-bold transition-colors ${
              idleTab === 'host'
                ? 'bg-theme-accent text-theme-paper'
                : 'text-theme-muted hover:text-theme-ink'
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            Host Session
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={idleTab === 'join'}
            onClick={() => setIdleTab('join')}
            className={`flex items-center justify-center gap-1.5 rounded-button px-3 py-1.5 font-body text-xs font-bold transition-colors ${
              idleTab === 'join'
                ? 'bg-theme-accent text-theme-paper'
                : 'text-theme-muted hover:text-theme-ink'
            }`}
          >
            <LogIn className="h-3.5 w-3.5" />
            Join Session
          </button>
        </div>

        {idleTab === 'join' ? (
          <>
            <label className="mt-4 block font-body text-sm font-semibold">
              Invite link or room code
              <input
                autoFocus
                value={manualJoinCode}
                placeholder="Paste invite link or ucs-… code"
                onChange={(event) => setManualJoinCode(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && parsedManualJoin && !busy) {
                    event.preventDefault();
                    void joinSession(parsedManualJoin.hostId, {
                      requestedRole: parsedManualJoin.role,
                      playerCharacterId: parsedManualJoin.role === 'spectator' ? null : (joinCharId || null),
                      shareSheetWithGm: joinShareSheet,
                    });
                  }
                }}
                className={inputClass}
              />
            </label>
            <NameField />
            {savedCharacters.length > 0 && (
              <div className="mt-3 space-y-2 rounded-theme border border-theme-border bg-theme-background/50 p-3">
                <label className="block font-body text-xs font-bold uppercase tracking-wider text-theme-muted">
                  Your Character
                  <select
                    value={joinCharId}
                    onChange={(event) => setJoinCharId(event.target.value)}
                    className={`${inputClass} !mt-1 font-normal`}
                  >
                    <option value="">Join without a character</option>
                    {savedCharacters.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </label>
                {joinCharId && (
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-theme-ink">
                    <input
                      type="checkbox"
                      checked={joinShareSheet}
                      onChange={(event) => setJoinShareSheet(event.target.checked)}
                      className="h-4 w-4 accent-theme-accent"
                    />
                    Allow GM to inspect my sheet (read-only)
                  </label>
                )}
              </div>
            )}
            {detail && <p role="alert" className="mt-3 font-body text-sm text-red-500">{detail}</p>}
            <div className="flex justify-end gap-2 mt-6">
              <button type="button" onClick={closeDialog} className={secondaryButton}>Cancel</button>
              <button
                type="button"
                disabled={!parsedManualJoin || busy}
                onClick={() => parsedManualJoin && void joinSession(parsedManualJoin.hostId, {
                  requestedRole: parsedManualJoin.role,
                  playerCharacterId: parsedManualJoin.role === 'spectator' ? null : (joinCharId || null),
                  shareSheetWithGm: joinShareSheet,
                })}
                className={`${primaryButton} flex items-center gap-2`}
              >
                {busy && <LoaderCircle className="h-4 w-4 animate-spin" />}
                Join session
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Session mode selector */}
            <div className="mt-4 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Session mode">
              <button
                type="button"
                role="radio"
                aria-checked={hostModeDraft === 'table'}
                onClick={() => setHostModeDraft('table')}
                className={`rounded-theme border p-3 text-left transition-colors ${
                  hostModeDraft === 'table'
                    ? 'border-theme-accent bg-theme-accent/15'
                    : 'border-theme-border bg-theme-background/50 hover:bg-theme-accent/5'
                }`}
              >
                <div className="flex flex-wrap items-center gap-1.5 font-heading text-sm font-bold text-theme-ink">
                  <Shield className="h-4 w-4 text-theme-accent" />
                  <span>Table / VTT</span>
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-body text-[9px] font-bold uppercase tracking-wide text-amber-600 dark:text-amber-300">
                    Experimental
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-theme-muted">
                  GM shares map, initiative &amp; handouts; players bring their own characters.
                </p>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={hostModeDraft === 'coedit'}
                onClick={() => setHostModeDraft('coedit')}
                className={`rounded-theme border p-3 text-left transition-colors ${
                  hostModeDraft === 'coedit'
                    ? 'border-theme-accent bg-theme-accent/15'
                    : 'border-theme-border bg-theme-background/50 hover:bg-theme-accent/5'
                }`}
              >
                <div className="flex items-center gap-1.5 font-heading text-sm font-bold text-theme-ink">
                  <Users className="h-4 w-4 text-theme-accent" />
                  Co-Edit Sheet
                </div>
                <p className="mt-1 text-[11px] leading-snug text-theme-muted">
                  Collaborate on one or more shared characters in real time.
                </p>
              </button>
            </div>

            {canHostActive ? (
              <p className="font-body text-sm mt-3">
                {hostModeDraft === 'table' ? 'Table board:' : 'Character:'} <strong>{sharedName}</strong>
              </p>
            ) : (
              <p className="font-body text-sm text-amber-500 mt-3">Open one of your saved characters to host a session.</p>
            )}

            {canHostActive && savedCharacters.length > 1 && (
              <details className="group mt-3 rounded-button border border-theme-border bg-theme-background/50 font-body">
                <summary className={disclosureSummary}>
                  <ChevronRight className="h-4 w-4 shrink-0 group-open:rotate-90" />
                  {extraShareIds.length
                    ? `${extraShareIds.length} additional character${extraShareIds.length === 1 ? '' : 's'} selected`
                    : 'Share additional characters (optional)'}
                </summary>
                <p className="mb-1 px-2.5 text-[11px] text-theme-muted">
                  After starting, choose who can open each character in Characters &amp; access.
                </p>
                <div className="max-h-32 overflow-y-auto px-2.5 pb-1">
                  {savedCharacters.filter((character) => character.id !== activeCharacterId).map((character) => (
                    <label key={character.id} className="flex cursor-pointer items-center gap-2 py-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={extraShareIds.includes(character.id)}
                        onChange={(event) => setExtraShareIds((current) => (
                          event.target.checked ? [...current, character.id] : current.filter((id) => id !== character.id)
                        ))}
                        className="h-4 w-4 shrink-0 accent-theme-accent"
                      />
                      <span className="min-w-0 break-words">{character.name}</span>
                    </label>
                  ))}
                </div>
              </details>
            )}

            <NameField label={hostModeDraft === 'table' ? 'GM display name' : 'Your name'} />
            {hostModeDraft === 'table' && (
              <div className="mt-4">
                <button
                  type="button"
                  aria-expanded={configureStartOpen}
                  onClick={() => setConfigureStartOpen((open) => !open)}
                  className="flex w-full items-center gap-2 rounded-button border border-theme-border bg-theme-background/50 px-3 py-2 text-left text-xs transition-colors hover:border-theme-accent"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-theme-accent" />
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-theme-ink">Configure session</span>
                    <p className="truncate text-[11px] text-theme-muted">
                      {slotsDraft.length > 0
                        ? `Tracked stats: ${slotsDraft.map((s) => s.name).join(', ')} · Auto-detects portrait & init`
                        : 'No custom tracked stats · Auto-detects portrait & init'}
                    </p>
                  </div>
                  {configureStartOpen
                    ? <ChevronDown className="h-4 w-4 shrink-0 text-theme-muted" />
                    : <ChevronRight className="h-4 w-4 shrink-0 text-theme-muted" />}
                </button>
                {configureStartOpen && <StatSlotsEditor slots={slotsDraft} onChange={setSlotsDraft} />}
              </div>
            )}
            {detail && <p role="alert" className="mt-3 font-body text-sm text-red-500">{detail}</p>}

            <div className="flex justify-end gap-2 mt-6">
              <button type="button" onClick={closeDialog} className={secondaryButton}>Cancel</button>
              <button
                type="button"
                disabled={!canHostActive}
                onClick={() => activeCharacterId && void startHosting(activeCharacterId, { mode: hostModeDraft, statSlots: slotsDraft, characterIds: extraShareIds })}
                className={primaryButton}
              >
                {hostModeDraft === 'table' ? 'Start Table Session' : 'Start Co-Edit Session'}
              </button>
            </div>
          </>
        )}
      </>
    );
  }

  const showTableExperimentalBadge = (role === 'host' || role === 'guest') && sessionMode === 'table';

  return (
    <>
      <div className="fixed inset-0 bg-black/50 z-[110] animate-fade-in" onClick={closeDialog} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-dialog-title"
        className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[110] p-6 rounded-theme shadow-xl w-[92vw] max-w-[500px] max-h-[90dvh] overflow-y-auto bg-theme-paper text-theme-ink border-[length:var(--border-width)] border-theme-border animate-fade-in"
      >
        <p className="font-body text-xs font-bold uppercase tracking-wider text-theme-muted flex items-center gap-1.5">
          <Users className="h-3.5 w-3.5" />Live Session
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h2 id="session-dialog-title" className="font-heading font-bold text-xl">{title}</h2>
          {showTableExperimentalBadge && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-body text-[10px] font-bold uppercase tracking-wide text-amber-600 dark:text-amber-300">
              Experimental
            </span>
          )}
        </div>
        {body}
      </div>
    </>
  );
}
