import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Eye, EyeOff, Lock, MapPin, PanelLeft, PanelRight, Settings, Swords, Users } from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import { hostCharacterIdOf, useSessionStore } from '../store/useSessionStore';
import { useStore } from '../store/useStore';
import type { GridMapToken, InitiativeEncounterEntry } from '../types';
import { getSemanticStatColor, type PartyMemberSnapshot } from '../collab/partyStats';
import { DEFAULT_VISION_RADIUS, computeTokenVisibleCells, getTokenVisionOwnerKey, mergePlayerExploredCells } from '../utils/gridMapTactics';
import { Tooltip } from './Tooltip';

/**
 * Floating VTT / Live Session dock in the bottom-left corner.
 * Shows live status, 1-click My Character <-> Table switching in Table Mode,
 * Whisper / GM Secret toggle, and an expandable Party Roster with GM map/initiative quick-actions.
 */
export default function PartyBar() {
  const role = useSessionStore((state) => state.role);
  const sessionMode = useSessionStore((state) => state.sessionMode);
  const selfRole = useSessionStore((state) => state.selfRole);
  const phase = useSessionStore((state) => state.phase);
  const locked = useSessionStore((state) => state.locked);
  const participants = useSessionStore((state) => state.participants);
  const partyMembers = useSessionStore((state) => state.partyMembers);
  const selfId = useSessionStore((state) => state.selfId);
  const sharedCharacterId = useSessionStore((state) => state.boardCharacterId ?? state.characterId);
  const playerCharacterId = useSessionStore((state) => state.playerCharacterId);
  const whisperMode = useSessionStore((state) => state.whisperMode);
  const dialogOpen = useSessionStore((state) => state.dialogOpen);
  const openDialog = useSessionStore((state) => state.openDialog);
  const setWhisperMode = useSessionStore((state) => state.setWhisperMode);
  const switchTableView = useSessionStore((state) => state.switchTableView);
  const inspectPartyMember = useSessionStore((state) => state.inspectPartyMember);
  const pendingTokenPlacement = useSessionStore((state) => state.pendingTokenPlacement);
  const setPendingTokenPlacement = useSessionStore((state) => state.setPendingTokenPlacement);

  const activeCharacterId = useStore((state) => state.activeCharacterId);
  const characters = useStore((state) => state.characters);
  const updateWidgetData = useStore((state) => state.updateWidgetData);

  const [expanded, setExpanded] = useState(true);
  const [dockSide, setDockSide] = useState<'left' | 'right'>('left');
  const [tipsOpen, setTipsOpen] = useState(false);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const statSlots = useSessionStore((state) => state.statSlots);
  const inviteLink = useSessionStore((state) => state.link);
  const guestCharacters = useSessionStore((state) => state.guestCharacters);
  const openSharedCharacter = useSessionStore((state) => state.openSharedCharacter);

  // Auto-collapse while placing a player token so the entire Grid Map (including bottom-left rooms) is unobstructed.
  useEffect(() => {
    if (pendingTokenPlacement) setExpanded(false);
  }, [pendingTokenPlacement]);

  if (role === 'none' || dialogOpen) return null;

  const live = phase === 'active';
  const isTable = sessionMode === 'table';
  const playerChar = playerCharacterId ? characters.find((c) => c.id === playerCharacterId) : undefined;
  const activeCharacter = characters.find((c) => c.id === activeCharacterId);
  const activeSheet = activeCharacter?.sheets.find((s) => s.id === activeCharacter.activeSheetId);
  const activeGridMap = activeSheet?.widgets.find((w) => w.type === 'GRID_MAP');
  const activeInitiative = activeSheet?.widgets.find((w) => w.type === 'INITIATIVE_TRACKER');

  const viewingTable = activeCharacterId === sharedCharacterId;
  const viewingPlayerChar = Boolean(playerCharacterId && activeCharacterId === playerCharacterId);
  const multipleShared = guestCharacters.length > 1;
  const boardId = isTable ? hostCharacterIdOf(sharedCharacterId) : undefined;
  const board = guestCharacters.find((entry) => entry.id === boardId);
  const activeSharedId = hostCharacterIdOf(activeCharacterId);

  const flashNotice = (msg: string) => {
    setActionToast(msg);
    window.setTimeout(() => setActionToast((cur) => (cur === msg ? null : cur)), 2200);
  };

  const dropTokenOnMap = (member: PartyMemberSnapshot, color: string) => {
    if (!activeGridMap) return;
    const existing = activeGridMap.data.gridMapTokens || [];
    const already = existing.find((t) => t.linkedParticipantId === member.participantId);
    if (already) {
      flashNotice(`${member.characterName}'s token is already linked on this map.`);
      return;
    }
    // Re-link an existing token with the same name (e.g. saved from a previous session) instead of duplicating it.
    // Also migrate any explored Fog of War memory from the old linkedParticipantId to the new one.
    const sameName = existing.find((t) => t.name.trim().toLowerCase() === member.characterName.trim().toLowerCase());
    if (sameName) {
      const relinked: GridMapToken = {
        ...sameName,
        color,
        linkedParticipantId: member.participantId,
      };
      let nextExplored = activeGridMap.data.gridMapPlayerExplored;
      if (sameName.linkedParticipantId && sameName.linkedParticipantId !== member.participantId && nextExplored?.[sameName.linkedParticipantId]?.length) {
        nextExplored = mergePlayerExploredCells(
          nextExplored,
          member.participantId,
          new Set(nextExplored[sameName.linkedParticipantId]),
        );
      }
      if (activeGridMap.data.gridMapFogEnabled && activeGridMap.data.gridMapDynamicVision !== false && activeGridMap.data.gridMapFogExploration !== false) {
        const visible = computeTokenVisibleCells(
          relinked,
          activeGridMap.data.gridMapWalls ?? [],
          activeGridMap.data.gridMapGridType ?? 'square',
          activeGridMap.data.gridMapDefaultVisionRadius ?? DEFAULT_VISION_RADIUS,
        );
        nextExplored = mergePlayerExploredCells(nextExplored, getTokenVisionOwnerKey(relinked), visible);
      }
      updateWidgetData(activeGridMap.id, {
        gridMapTokens: existing.map((t) => (t.id === sameName.id ? relinked : t)),
        ...(nextExplored !== undefined ? { gridMapPlayerExplored: nextExplored } : {}),
      });
      flashNotice(`Re-linked ${member.characterName}'s token to live player & vision.`);
      return;
    }
    // Toggle click-to-place mode so the GM chooses the exact cell on the Grid Map (avoiding accidental Fog reveals in a corner).
    if (pendingTokenPlacement?.participantId === member.participantId) {
      setPendingTokenPlacement(null);
      return;
    }
    setPendingTokenPlacement({
      participantId: member.participantId,
      name: member.characterName,
      color,
      ...(member.portrait ? { portrait: member.portrait } : {}),
    });
    flashNotice(`Click on the Grid Map to place ${member.characterName}.`);
  };

  const formatBonus = (bonus: number) => (bonus >= 0 ? `+${bonus}` : String(bonus));

  const addToInitiative = (member: PartyMemberSnapshot) => {
    if (!activeInitiative) return;
    const encounter = activeInitiative.data.initiativeEncounter || [];
    const flatBonus = member.initiativeBonus ?? 0;
    const existingIndex = encounter.findIndex(
      (entry) => entry.name.trim().toLowerCase() === member.characterName.trim().toLowerCase(),
    );
    if (existingIndex !== -1) {
      const existing = encounter[existingIndex];
      if (existing.flatBonus !== flatBonus) {
        const nextEncounter = encounter.map((entry, idx) => (
          idx === existingIndex ? { ...entry, flatBonus } : entry
        ));
        updateWidgetData(activeInitiative.id, { initiativeEncounter: nextEncounter });
        flashNotice(`Updated ${member.characterName}'s Initiative bonus (${formatBonus(flatBonus)}).`);
      } else {
        flashNotice(`${member.characterName} is already in Initiative.`);
      }
      return;
    }
    const entry: InitiativeEncounterEntry = {
      id: uuidv4(),
      name: member.characterName,
      diceFaces: 20,
      diceExpression: '1d20',
      flatBonus,
      isTemporary: true,
    };
    updateWidgetData(activeInitiative.id, { initiativeEncounter: [...encounter, entry] });
    flashNotice(
      member.initiativeBonus !== undefined
        ? `Added ${member.characterName} to Initiative (${formatBonus(flatBonus)}).`
        : `Added ${member.characterName} to Initiative.`,
    );
  };

  const statusLabel = role === 'host'
    ? live
      ? (isTable ? 'GM · Table' : 'Hosting')
      : 'Starting…'
    : live
      ? (selfRole === 'spectator' ? 'Spectator' : isTable ? 'Table' : 'Live')
      : phase === 'connecting'
        ? 'Connecting…'
        : 'Ended';

  const partyById = new Map(partyMembers.map((member) => [member.participantId, member]));

  // The sheet's centered camera bar (42px tall, up to 560px wide) would collide with the dock on narrower screens, so lift the dock above it.
  const clearCameraBar = activeCharacterId ? 'max-[1199px]:bottom-[calc(max(10px,env(safe-area-inset-bottom))+50px)]' : '';

  return (
    <aside
      aria-label="Live session dock"
      data-print-hide="true"
      className={`fixed bottom-3 ${clearCameraBar} ${dockSide === 'left' ? 'left-3' : 'right-3'} z-[60] flex max-w-[min(300px,calc(100vw-1.5rem))] min-w-[200px] flex-col overflow-hidden rounded-theme border-[length:var(--border-width)] border-theme-border bg-theme-paper text-theme-ink shadow-theme font-body text-xs`}
    >
      {/* Top status bar */}
      <div className="flex items-center gap-1.5 px-2.5 py-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-bold hover:text-theme-accent"
          title={expanded ? 'Collapse session dock' : 'Expand session dock'}
        >
          <span className={`h-2 w-2 shrink-0 rounded-full ${live ? 'bg-green-500' : 'bg-amber-500'}`} aria-hidden="true" />
          <span className="truncate">{statusLabel}</span>
          {live && <span className="shrink-0 text-theme-muted">· {participants.length}</span>}
          {locked && <Lock className="h-3 w-3 shrink-0 text-amber-500" aria-label="Session locked" />}
          {expanded ? <ChevronDown className="ml-auto h-3.5 w-3.5 shrink-0 text-theme-muted" /> : <ChevronUp className="ml-auto h-3.5 w-3.5 shrink-0 text-theme-muted" />}
        </button>

        {live && (
          <button
            type="button"
            onClick={() => setWhisperMode(!whisperMode)}
            aria-pressed={whisperMode}
            title={role === 'host'
              ? (whisperMode ? 'GM Secret Mode ON: your rolls/events stay local only' : 'Switch to GM Secret Mode (local rolls)')
              : (whisperMode ? 'Whisper Mode ON: your rolls/events go only to the GM' : 'Switch to Whisper to GM Mode')}
            className={`flex h-6 shrink-0 items-center gap-1 rounded-button border px-1.5 text-[10px] font-semibold transition-colors ${
              whisperMode
                ? 'border-amber-500 bg-amber-500/20 text-amber-600 dark:text-amber-300'
                : 'border-theme-border bg-theme-background text-theme-muted hover:text-theme-ink'
            }`}
          >
            {whisperMode ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
            <span>{whisperMode ? (role === 'host' ? 'Secret' : 'Whisper') : 'Public'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setDockSide((side) => (side === 'left' ? 'right' : 'left'))}
          aria-label={dockSide === 'left' ? 'Move session dock to bottom-right' : 'Move session dock to bottom-left'}
          title={dockSide === 'left' ? 'Move dock to bottom-right' : 'Move dock to bottom-left'}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-button border border-theme-border bg-theme-background text-theme-muted hover:text-theme-ink"
        >
          {dockSide === 'left' ? <PanelRight className="h-3.5 w-3.5" /> : <PanelLeft className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={openDialog}
          aria-label="Open live session settings"
          title="Live session settings"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-button border border-theme-border bg-theme-background text-theme-ink hover:bg-theme-accent hover:text-theme-paper"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      </div>

      {role === 'guest' && multipleShared && (
        <div className="border-t border-theme-border/60 p-1.5">
          <select
            aria-label="Switch character"
            value={activeSharedId ?? ''}
            onChange={(event) => {
              if (event.target.value) openSharedCharacter(event.target.value);
              else switchTableView('character');
            }}
            className="w-full truncate rounded-button border border-theme-border bg-theme-paper px-2 py-1 text-[11px] font-semibold text-theme-ink"
          >
            {isTable && playerChar ? (
              <optgroup label="My character">
                <option value="">{playerChar.name}</option>
              </optgroup>
            ) : !activeSharedId && <option disabled value="">Open a shared sheet…</option>}
            {board && (
              <optgroup label="Table">
                <option value={board.id}>{board.name}</option>
              </optgroup>
            )}
            <optgroup label="Shared characters">
              {guestCharacters.filter((entry) => entry.id !== boardId).map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.name}</option>
              ))}
            </optgroup>
          </select>
        </div>
      )}

      {/* 1-click Table <-> My Character switcher for guests in Table Mode */}
      {isTable && role === 'guest' && playerChar && !multipleShared && (
        <div className="grid grid-cols-2 gap-1 border-t border-theme-border/60 bg-theme-background/60 p-1.5">
          <button
            type="button"
            onClick={() => switchTableView('character')}
            className={`truncate rounded-button border px-2 py-1 text-[11px] font-semibold transition-colors ${
              viewingPlayerChar
                ? 'border-theme-accent bg-theme-accent text-theme-paper'
                : 'border-theme-border bg-theme-paper text-theme-ink hover:bg-theme-accent/10'
            }`}
            title={`Open your character (${playerChar.name})`}
          >
            {playerChar.name}
          </button>
          <button
            type="button"
            onClick={() => switchTableView('table')}
            className={`truncate rounded-button border px-2 py-1 text-[11px] font-semibold transition-colors ${
              viewingTable
                ? 'border-theme-accent bg-theme-accent text-theme-paper'
                : 'border-theme-border bg-theme-paper text-theme-ink hover:bg-theme-accent/10'
            }`}
            title="Switch to the GM's shared Table Board"
          >
            Table Board
          </button>
        </div>
      )}

      {/* Spectator notice */}
      {role === 'guest' && selfRole === 'spectator' && viewingTable && (
        <div className="border-t border-theme-border/60 bg-sky-500/10 px-2.5 py-1 text-[11px] text-sky-700 dark:text-sky-300">
          Read-only spectator view
        </div>
      )}

      {actionToast && (
        <div role="status" className="border-t border-theme-border/60 bg-theme-accent/15 px-2.5 py-1 text-[11px] font-semibold text-theme-ink">
          {actionToast}
        </div>
      )}

      {/* Expanded Party Roster / Participants */}
      {expanded && participants.length > 0 && (
        <div className="max-h-[44vh] space-y-1.5 overflow-y-auto border-t border-theme-border/60 p-2">
          {isTable ? (
            <>
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-theme-muted">
                <span className="flex items-center gap-1"><Users className="h-3 w-3" /> Party</span>
                <span>{partyMembers.length} active</span>
              </div>
              <ul className="space-y-1.5">
                {participants.map((participant) => {
                  const member = partyById.get(participant.id);
                  const isSelf = participant.id === selfId;
                  return (
                    <li
                      key={participant.id}
                      className="rounded-button border border-theme-border/70 bg-theme-background/70 p-2"
                    >
                      <div className="flex items-center gap-2">
                        {member?.portrait ? (
                          <img
                            src={member.portrait}
                            alt=""
                            className="h-7 w-7 shrink-0 rounded-full border-2 object-cover"
                            style={{ borderColor: participant.color }}
                          />
                        ) : (
                          <span
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                            style={{ backgroundColor: participant.color }}
                          >
                            {(member?.characterName || participant.name)[0]?.toUpperCase() || '?'}
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <span className="truncate font-bold text-theme-ink">
                              {member ? member.characterName : participant.name}
                            </span>
                            {participant.isHost && (
                              <span className="rounded bg-theme-accent/20 px-1 py-0.2 text-[9px] font-bold uppercase text-theme-accent">
                                GM
                              </span>
                            )}
                            {!participant.isHost && participant.role === 'spectator' && (
                              <span className="rounded bg-sky-500/20 px-1 text-[9px] font-semibold uppercase text-sky-600 dark:text-sky-300">
                                Spec
                              </span>
                            )}
                            {isSelf && <span className="text-[10px] text-theme-muted">(you)</span>}
                          </div>
                          {member && member.characterName.trim().toLowerCase() !== participant.name.trim().toLowerCase() && (
                            <p className="truncate text-[10px] text-theme-muted">{participant.name}</p>
                          )}
                        </div>

                        {/* GM Quick Actions for connected players */}
                        {role === 'host' && member && !participant.isHost && (
                          <div className="flex shrink-0 items-center gap-0.5">
                            {member.shareSheetWithGm && (
                              <Tooltip content={`Inspect ${member.characterName}'s live sheet (read-only)`}>
                                <button
                                  type="button"
                                  onClick={() => inspectPartyMember(member.participantId)}
                                  aria-label={`Inspect ${member.characterName}'s sheet`}
                                  className="flex h-6 w-6 items-center justify-center rounded-button border border-theme-border bg-theme-paper text-theme-ink hover:bg-theme-accent hover:text-theme-paper"
                                >
                                  <Eye className="h-3 w-3" />
                                </button>
                              </Tooltip>
                            )}
                            {activeGridMap && (
                              <Tooltip
                                content={pendingTokenPlacement?.participantId === member.participantId
                                  ? `Cancel placing ${member.characterName}`
                                  : `Click a cell on Grid Map to place ${member.characterName} (auto-syncs portrait, stats, conditions & vision)`}
                              >
                                <button
                                  type="button"
                                  onClick={() => dropTokenOnMap(member, participant.color)}
                                  aria-label={`Place ${member.characterName} on Grid Map`}
                                  aria-pressed={pendingTokenPlacement?.participantId === member.participantId}
                                  className={`flex h-6 w-6 items-center justify-center rounded-button border transition-colors ${
                                    pendingTokenPlacement?.participantId === member.participantId
                                      ? 'border-theme-accent bg-theme-accent text-theme-paper'
                                      : 'border-theme-border bg-theme-paper text-theme-ink hover:bg-theme-accent hover:text-theme-paper'
                                  }`}
                                >
                                  <MapPin className="h-3 w-3" />
                                </button>
                              </Tooltip>
                            )}
                            {activeInitiative && (
                              <Tooltip
                                content={member.initiativeBonus !== undefined
                                  ? `Add or sync ${member.characterName} to Initiative (${formatBonus(member.initiativeBonus)} auto-detected)`
                                  : `Add ${member.characterName} to Initiative (no Init stat detected — uses +0; player can map one in Session Settings)`}
                              >
                                <button
                                  type="button"
                                  onClick={() => addToInitiative(member)}
                                  aria-label={`Add ${member.characterName} to Initiative`}
                                  className="flex h-6 items-center justify-center gap-0.5 rounded-button border border-theme-border bg-theme-paper px-1.5 text-[10px] font-bold tabular-nums text-theme-ink hover:bg-theme-accent hover:text-theme-paper"
                                >
                                  <Swords className="h-3 w-3 shrink-0" />
                                  {member.initiativeBonus !== undefined && (
                                    <span>{formatBonus(member.initiativeBonus)}</span>
                                  )}
                                </button>
                              </Tooltip>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Tracked party stats */}
                      {member && member.stats.length > 0 && (
                        <div className="mt-1.5 space-y-1">
                          {member.stats.filter((s) => s.kind === 'bar' && s.max !== undefined).map((stat) => {
                            const cur = stat.value ?? 0;
                            const max = stat.max ?? 0;
                            const pct = max > 0 ? Math.max(0, Math.min(100, (cur / max) * 100)) : 0;
                            return (
                              <div key={stat.slotId} className="space-y-0.5">
                                <div className="flex items-center justify-between text-[10px]">
                                  <span className="font-semibold text-theme-muted">{stat.name}</span>
                                  <span className="font-bold tabular-nums">
                                    {cur}/{max}{stat.temp ? ` (+${stat.temp})` : ''}
                                  </span>
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-theme-border/40">
                                  <div
                                    className="h-full rounded-full transition-[width]"
                                    style={{ width: `${pct}%`, backgroundColor: stat.color || getSemanticStatColor(stat.name, stat.kind) }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                          {member.stats.some((s) => s.kind !== 'bar' || s.max === undefined) && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {member.stats.filter((s) => s.kind !== 'bar' || s.max === undefined).map((stat) => (
                                <span
                                  key={stat.slotId}
                                  className="rounded-button border border-theme-border bg-theme-paper px-1.5 py-0.5 text-[10px] font-semibold tabular-nums"
                                >
                                  <span className="text-theme-muted">{stat.name} </span>
                                  <span>{stat.text ?? stat.value ?? '—'}</span>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {member && member.stats.length === 0 && statSlots.length > 0 && (
                        <div className="mt-1 text-[10px] text-theme-muted">
                          {isSelf ? (
                            <button
                              type="button"
                              onClick={openDialog}
                              className="underline decoration-dotted hover:text-theme-accent"
                            >
                              Map stats in Session Settings →
                            </button>
                          ) : (
                            <span>No matched stats</span>
                          )}
                        </div>
                      )}

                      {/* Active conditions */}
                      {member && member.conditions.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {member.conditions.map((cond) => (
                            <span
                              key={cond.name}
                              className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-white"
                              style={{ backgroundColor: cond.color || '#f97316' }}
                            >
                              {cond.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {role === 'host' && partyMembers.length === 0 && (
                <div className="rounded-button border border-dashed border-theme-border bg-theme-background/50 p-2 text-[11px] leading-snug text-theme-muted">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-theme-ink">Waiting for players…</span>
                    {inviteLink && (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(inviteLink).then(
                            () => flashNotice('Invite link copied!'),
                            () => openDialog(),
                          );
                        }}
                        className="rounded-button border border-theme-border bg-theme-paper px-1.5 py-0.5 text-[10px] font-semibold text-theme-ink hover:border-theme-accent hover:text-theme-accent"
                      >
                        Copy invite
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-expanded={tipsOpen}
                    onClick={() => setTipsOpen((open) => !open)}
                    className="mt-1 flex items-center gap-1 text-[10px] font-semibold text-theme-muted hover:text-theme-ink"
                  >
                    <span>{tipsOpen ? 'Hide GM tips' : 'GM tips'}</span>
                    {tipsOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  </button>
                  {tipsOpen && (
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      <li>Players bring their own sheets and auto-sync portrait, stats, conditions &amp; initiative.</li>
                      <li>Use the eye icon in the Sheet Switcher to hide GM-only sheets.</li>
                      <li>Once joined, use each player&apos;s card to inspect their sheet, drop a live token on the map, or add them to Initiative.</li>
                    </ul>
                  )}
                </div>
              )}
            </>
          ) : (
            <ul className="space-y-1">
              {participants.map((participant) => (
                <li key={participant.id} className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: participant.color }} aria-hidden="true" />
                  <span className="truncate">{participant.name}</span>
                  {participant.id === selfId && <span className="shrink-0 text-theme-muted">(you)</span>}
                  {participant.isHost && <span className="shrink-0 text-theme-muted">host</span>}
                  {!participant.isHost && participant.role === 'spectator' && (
                    <span className="shrink-0 text-[10px] text-sky-600 dark:text-sky-300">spectator</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </aside>
  );
}
