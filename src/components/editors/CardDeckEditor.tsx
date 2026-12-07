import { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import type { CardTableBackDesign, CardTableBackPattern, CardTableCard } from '../../types';
import { getCardTableBackDesign, getCardTableCardGroupId, getCardTableCards, getCardTableDiscardedCards, normalizeCardTableAmount, normalizeCardTableOrigins } from '../../utils/cardTable';
import { limitCardSymbols, MAX_CARD_SYMBOLS, splitCardSymbols } from '../../utils/cardSymbols';
import { useStore } from '../../store/useStore';
import { ChevronsDownIcon, ChevronsUpIcon, ChevronDownIcon, ChevronUpIcon, LayoutGridIcon, ListOrderedIcon, PlusIcon, TrashIcon } from '../icons';
import { Tooltip } from '../Tooltip';
import CardDeckBulkAddDialog, { type BulkCardDraft } from './CardDeckBulkAddDialog';
import CardDeckBulkDeleteDialog from './CardDeckBulkDeleteDialog';
import CardDeckPositionDialog from './CardDeckPositionDialog';
import type { EditorProps } from './types';
import { CollapsibleSection } from './CollapsibleSection';
import { GameIconField } from './GameIconField';

const inputClass = 'w-full rounded-theme border border-theme-border bg-theme-paper px-2 py-1.5 text-sm text-theme-ink focus:border-theme-accent focus:outline-none';

function resizeCardTextArea(element: HTMLTextAreaElement) {
  element.style.height = 'auto';
  element.style.height = `${element.scrollHeight}px`;
}

const CARD_SYMBOLS = [
  '✦', '✧', '✶', '☀', '☾', '☽', '☄', '⟡',
  '✥', '✤', '☯', '☸', '♆', '⚚', '⚕', '⚜',
  '♠', '♥', '♦', '♣', '●', '▲', '■', '◆',
  '⚔', '🛡', '🏹', '🗝', '👁', '⚓', '☠', '🐉',
  '♜', '♞', '♛', '🌿', '🌙', '🔥', '💧', '🌍',
] as const;

interface SymbolInputProps {
  value: string;
  onChange: (value: string) => void;
  pickerOpen: boolean;
  onTogglePicker: () => void;
  onClosePicker: () => void;
  inputLabel: string;
  pickerLabel: string;
}

function SymbolInput({
  value,
  onChange,
  pickerOpen,
  onTogglePicker,
  onClosePicker,
  inputLabel,
  pickerLabel,
}: SymbolInputProps) {
  return (
    <div className="relative mt-1 flex h-10 gap-1">
      <input
        value={value}
        onChange={(event) => onChange(limitCardSymbols(event.target.value))}
        placeholder="Symbols"
        aria-label={inputLabel}
        title={`${splitCardSymbols(value).length}/${MAX_CARD_SYMBOLS} symbols`}
        className={`${inputClass} h-10 min-w-0 flex-1 text-left text-lg`}
      />
      <Tooltip content="Choose a symbol">
        <button
          type="button"
          onClick={onTogglePicker}
          aria-expanded={pickerOpen}
          aria-label={pickerLabel}
          className="widget-control h-10 w-10 flex-none p-0"
        >
          <LayoutGridIcon className="h-4 w-4" />
        </button>
      </Tooltip>
      {pickerOpen && (
        <div className="absolute right-0 top-full z-30 mt-1 grid w-48 grid-cols-6 gap-1 rounded-theme border border-theme-border bg-theme-paper p-1 shadow-theme" role="menu" aria-label="Symbol picker">
          {CARD_SYMBOLS.map((symbol) => (
            <button
              key={symbol}
              type="button"
              role="menuitem"
              onClick={() => {
                onChange(symbol);
                onClosePicker();
              }}
              aria-label={`Use ${symbol}`}
              className="widget-control flex aspect-square items-center justify-center p-0 text-base"
            >
              {symbol}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CardTableEditor({ widget, updateData }: EditorProps) {
  const { } = widget.data;
  const updateWidgetData = useStore((state) => state.updateWidgetData);
  const activeSheetWidgets = useStore((state) => {
    const character = state.characters.find((entry) => entry.id === state.activeCharacterId);
    return character?.sheets.find((sheet) => sheet.id === character.activeSheetId)?.widgets ?? [];
  });
  const localCards = getCardTableCards(widget.data);
  const discardedCards = getCardTableDiscardedCards(widget.data);
  const backDesign = getCardTableBackDesign(widget.data);
  const ownedCardEntries = activeSheetWidgets
    .filter((candidate) => candidate.type === 'DECK_OF_CARDS')
    .flatMap((candidate) => getCardTableCards(candidate.data).map((card) => ({ card, hostWidgetId: candidate.id })))
    .filter(({ card, hostWidgetId }) => card.originWidgetId === widget.id || (!card.originWidgetId && hostWidgetId === widget.id));
  const ownedDiscardedEntries = activeSheetWidgets
    .filter((candidate) => candidate.type === 'DECK_OF_CARDS')
    .flatMap((candidate) => getCardTableDiscardedCards(candidate.data).map((card) => ({ card, hostWidgetId: candidate.id })))
    .filter(({ card, hostWidgetId }) => card.originWidgetId === widget.id || (!card.originWidgetId && hostWidgetId === widget.id));
  const ownedCardLocations = [...ownedCardEntries, ...ownedDiscardedEntries];
  const sortedOwnedCards = [...ownedCardLocations]
    .sort((left, right) => {
      const leftLocalIndex = localCards.findIndex((card) => card.id === left.card.id);
      const rightLocalIndex = localCards.findIndex((card) => card.id === right.card.id);
      if (leftLocalIndex >= 0 || rightLocalIndex >= 0) {
        if (leftLocalIndex < 0) return 1;
        if (rightLocalIndex < 0) return -1;
        return leftLocalIndex - rightLocalIndex;
      }
      return (left.card.originOrder ?? Number.MAX_SAFE_INTEGER) - (right.card.originOrder ?? Number.MAX_SAFE_INTEGER);
    })
    .map((entry) => entry.card);
  const cards = Array.from(sortedOwnedCards.reduce((groups, card) => {
    const groupId = getCardTableCardGroupId(card);
    const group = groups.get(groupId) ?? [];
    group.push(card);
    groups.set(groupId, group);
    return groups;
  }, new Map<string, CardTableCard[]>()).values()).map((group) => ({
    ...group[0],
    amount: normalizeCardTableAmount(group[0].amount),
  }));
  const [symbolPickerCardId, setSymbolPickerCardId] = useState<string | null>(null);
  const [bulkAddOpen, setBulkAddOpen] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [positionCardId, setPositionCardId] = useState<string | null>(null);
  const textAreaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  useEffect(() => {
    cards.forEach((card) => {
      const element = textAreaRefs.current[card.id];
      if (element) resizeCardTextArea(element);
    });
  }, [cards]);

  const setLocalCards = (nextCards: CardTableCard[]) => updateData({
    cardTableCards: normalizeCardTableOrigins(nextCards, widget.id, backDesign),
  });

  const updateBackDesign = (update: Partial<CardTableBackDesign>) => {
    const nextDesign = { ...backDesign, ...update };
    const updateOwnedCardBack = (card: CardTableCard, index: number) => {
      const isLocallyOwned = !card.originWidgetId || card.originWidgetId === widget.id;
      return isLocallyOwned
        ? {
            ...card,
            originWidgetId: card.originWidgetId ?? widget.id,
            originOrder: card.originOrder ?? index,
            originBackColor: nextDesign.color,
            originBackTextColor: nextDesign.textColor,
            originBackSymbol: nextDesign.symbol,
            originBackText: nextDesign.text,
            originBackIcon: nextDesign.icon,
            originBackIconColor: nextDesign.iconColor,
            originBackPattern: nextDesign.pattern,
          }
        : card;
    };
    updateData({
      cardTableBackColor: nextDesign.color,
      cardTableBackTextColor: nextDesign.textColor,
      cardTableBackSymbol: nextDesign.symbol,
      cardTableBackText: nextDesign.text,
      cardTableBackIcon: nextDesign.icon,
      cardTableBackIconColor: nextDesign.iconColor,
      cardTableBackPattern: nextDesign.pattern,
      cardTableCards: localCards.map(updateOwnedCardBack),
      cardTableDiscardedCards: discardedCards.map(updateOwnedCardBack),
    });
  };

  const updateCard = (cardId: string, update: Partial<CardTableCard>) => {
    const selectedCard = cards.find((card) => card.id === cardId);
    if (!selectedCard) return;
    const groupId = getCardTableCardGroupId(selectedCard);
    const groupCardIds = new Set(
      ownedCardLocations
        .filter((entry) => getCardTableCardGroupId(entry.card) === groupId)
        .map((entry) => entry.card.id),
    );
    const hostWidgetIds = new Set(
      ownedCardLocations
        .filter((entry) => groupCardIds.has(entry.card.id))
        .map((entry) => entry.hostWidgetId),
    );
    hostWidgetIds.forEach((hostWidgetId) => {
      const hostWidget = activeSheetWidgets.find((candidate) => candidate.id === hostWidgetId);
      if (!hostWidget || hostWidget.type !== 'DECK_OF_CARDS') return;
      const nextCards = getCardTableCards(hostWidget.data).map((card) => (
        groupCardIds.has(card.id) ? { ...card, ...update } : card
      ));
      const nextDiscardedCards = getCardTableDiscardedCards(hostWidget.data).map((card) => (
        groupCardIds.has(card.id) ? { ...card, ...update } : card
      ));
      const nextData = {
        cardTableCards: normalizeCardTableOrigins(nextCards, hostWidget.id, getCardTableBackDesign(hostWidget.data)),
        cardTableDiscardedCards: normalizeCardTableOrigins(nextDiscardedCards, hostWidget.id, getCardTableBackDesign(hostWidget.data)),
      };
      if (hostWidget.id === widget.id) updateData(nextData);
      else updateWidgetData(hostWidget.id, nextData);
    });
  };

  const updateCardAmount = (cardId: string, value: string) => {
    const selectedCard = cards.find((card) => card.id === cardId);
    if (!selectedCard) return;
    const groupId = getCardTableCardGroupId(selectedCard);
    const groupEntries = ownedCardLocations.filter((entry) => getCardTableCardGroupId(entry.card) === groupId);
    if (groupEntries.length === 0) return;
    const amount = normalizeCardTableAmount(value);
    const retainedIds = new Set(groupEntries.slice(0, amount).map((entry) => entry.card.id));
    const groupIds = new Set(groupEntries.map((entry) => entry.card.id));
    const additions = amount > groupEntries.length
      ? Array.from({ length: amount - groupEntries.length }, (_, index) => ({
          ...groupEntries[0].card,
          id: uuidv4(),
          amount,
          cardGroupId: groupId,
          faceUp: false,
          originWidgetId: widget.id,
          originOrder: Math.max(-1, ...ownedCardLocations.map((entry) => entry.card.originOrder ?? -1)) + index + 1,
        }))
      : [];

    activeSheetWidgets
      .filter((candidate) => candidate.type === 'DECK_OF_CARDS')
      .forEach((hostWidget) => {
        const nextCards = getCardTableCards(hostWidget.data)
          .filter((card) => !groupIds.has(card.id) || retainedIds.has(card.id))
          .map((card) => groupIds.has(card.id) ? { ...card, amount } : card);
        const nextDiscardedCards = getCardTableDiscardedCards(hostWidget.data)
          .filter((card) => !groupIds.has(card.id) || retainedIds.has(card.id))
          .map((card) => groupIds.has(card.id) ? { ...card, amount } : card);
        const hasGroupCards = groupEntries.some((entry) => entry.hostWidgetId === hostWidget.id);
        if (!hasGroupCards && hostWidget.id !== widget.id) return;
        const nextData = {
          cardTableCards: normalizeCardTableOrigins(
            hostWidget.id === widget.id ? [...nextCards, ...additions] : nextCards,
            hostWidget.id,
            getCardTableBackDesign(hostWidget.data),
          ),
          cardTableDiscardedCards: normalizeCardTableOrigins(nextDiscardedCards, hostWidget.id, getCardTableBackDesign(hostWidget.data)),
        };
        if (hostWidget.id === widget.id) updateData(nextData);
        else updateWidgetData(hostWidget.id, nextData);
      });
  };

  const appendCards = (drafts: BulkCardDraft[], addToTop = false) => {
    const originOrderStart = addToTop
      ? Math.min(0, ...cards.map((card, index) => card.originOrder ?? index)) - drafts.length
      : Date.now();
    const nextCards = drafts.map((draft, index) => ({
      id: uuidv4(),
      cardGroupId: uuidv4(),
      ...draft,
      amount: 1,
      faceUp: false,
      originWidgetId: widget.id,
      originOrder: originOrderStart + index,
      originBackColor: backDesign.color,
      originBackTextColor: backDesign.textColor,
      originBackSymbol: backDesign.symbol,
      originBackText: backDesign.text,
      originBackIcon: backDesign.icon,
      originBackIconColor: backDesign.iconColor,
      originBackPattern: backDesign.pattern,
    }));
    setLocalCards(addToTop ? [...nextCards, ...localCards] : [...localCards, ...nextCards]);
  };

  const moveCard = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    const entry = ownedCardEntries.find((candidate) => candidate.card.id === cards[index]?.id);
    const target = ownedCardEntries.find((candidate) => candidate.card.id === cards[targetIndex]?.id);
    if (targetIndex < 0 || targetIndex >= cards.length || entry?.hostWidgetId !== widget.id || target?.hostWidgetId !== widget.id) return;
    const localIndex = localCards.findIndex((card) => card.id === entry.card.id);
    const localTargetIndex = localCards.findIndex((card) => card.id === target.card.id);
    if (localIndex < 0 || localTargetIndex < 0) return;
    const nextCards = [...localCards];
    const [card] = nextCards.splice(localIndex, 1);
    nextCards.splice(localTargetIndex, 0, card);
    setLocalCards(nextCards);
  };

  const moveCardToPosition = (cardId: string, targetPosition: number) => {
    const entry = ownedCardEntries.find((candidate) => candidate.card.id === cardId);
    if (!entry || entry.hostWidgetId !== widget.id) return;
    const localIndex = localCards.findIndex((card) => card.id === cardId);
    if (localIndex < 0 || !Number.isInteger(targetPosition) || targetPosition < 1 || targetPosition > localCards.length) return;
    const targetIndex = targetPosition - 1;
    if (localIndex === targetIndex) return;
    const nextCards = [...localCards];
    const [card] = nextCards.splice(localIndex, 1);
    nextCards.splice(targetIndex, 0, card);
    setLocalCards(nextCards);
  };

  const moveCardTo = (cardId: string, position: 'top' | 'bottom') => {
    moveCardToPosition(cardId, position === 'top' ? 1 : localCards.length);
  };

  const removeCards = (cardIds: Set<string>) => {
    const groupIds = new Set(
      cards.filter((card) => cardIds.has(card.id)).map((card) => getCardTableCardGroupId(card)),
    );
    const ownedCardIds = new Set(
      ownedCardLocations
        .filter((entry) => groupIds.has(getCardTableCardGroupId(entry.card)))
        .map((entry) => entry.card.id),
    );
    const hostWidgetIds = new Set(
      ownedCardLocations.filter((entry) => ownedCardIds.has(entry.card.id)).map((entry) => entry.hostWidgetId),
    );
    hostWidgetIds.forEach((hostWidgetId) => {
      const hostWidget = activeSheetWidgets.find((candidate) => candidate.id === hostWidgetId);
      if (!hostWidget || hostWidget.type !== 'DECK_OF_CARDS') return;
      const nextCards = getCardTableCards(hostWidget.data).filter((card) => !ownedCardIds.has(card.id));
      const nextDiscardedCards = getCardTableDiscardedCards(hostWidget.data).filter((card) => !ownedCardIds.has(card.id));
      const nextData = {
        cardTableCards: normalizeCardTableOrigins(nextCards, hostWidget.id, getCardTableBackDesign(hostWidget.data)),
        cardTableDiscardedCards: normalizeCardTableOrigins(nextDiscardedCards, hostWidget.id, getCardTableBackDesign(hostWidget.data)),
      };
      if (hostWidget.id === widget.id) updateData(nextData);
      else updateWidgetData(hostWidget.id, nextData);
    });
  };

  const positionCard = positionCardId ? cards.find((card) => card.id === positionCardId) : undefined;
  const positionCardIndex = positionCard ? localCards.findIndex((card) => card.id === positionCard.id) : -1;

  return (
    <div className="widget-editor widget-editor--card-deck space-y-4">

      <CollapsibleSection className="widget-editor__option-group">
        <h3 id={`card-deck-display-heading-${widget.id}`} className="widget-editor__section-title">Deck controls</h3>
        <div className="mt-2 space-y-2">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-theme-ink">
            <input
              type="checkbox"
              checked={widget.data.cardTableShowDiscard ?? true}
              onChange={(event) => updateData({ cardTableShowDiscard: event.target.checked })}
              className="h-4 w-4 flex-none accent-theme-accent"
            />
            Show discard pile
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-theme-ink">
            <input
              type="checkbox"
              checked={widget.data.cardTableShowGrabAll ?? true}
              onChange={(event) => updateData({ cardTableShowGrabAll: event.target.checked })}
              className="h-4 w-4 flex-none accent-theme-accent"
            />
            Show grab-all button
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-theme-ink">
            <input
              type="checkbox"
              checked={widget.data.cardTableShowActions ?? true}
              onChange={(event) => updateData({ cardTableShowActions: event.target.checked })}
              className="h-4 w-4 flex-none accent-theme-accent"
            />
            Show Shuffle, Inspect and Reset buttons
          </label>
          <p className="text-[11px] leading-4 text-theme-muted">
            Right-click (or press and hold on touch devices) the deck to use these from a menu.
          </p>
        </div>
      </CollapsibleSection>

      <CollapsibleSection>
        <div>
          <h3 id={`card-deck-back-heading-${widget.id}`} className="widget-editor__section-title">Card back</h3>
        </div>
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
            <label className="block text-xs font-semibold uppercase text-theme-muted">
              <span className="block">Color</span>
              <input
                type="color"
                value={backDesign.color || '#374151'}
                onChange={(event) => updateBackDesign({ color: event.target.value })}
                aria-label="Card back color"
                className="mt-1 h-10 w-10 cursor-pointer rounded-button border border-theme-border bg-theme-paper p-0"
              />
            </label>
            <button
              type="button"
              disabled={!backDesign.color}
              onClick={() => updateBackDesign({ color: undefined })}
              className="widget-control h-9 px-2 text-xs disabled:opacity-40"
            >
              Use theme color
            </button>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
            <label className="block text-xs font-semibold uppercase text-theme-muted">
              <span className="block">Text color</span>
              <input
                type="color"
                value={backDesign.textColor || '#f8f4e8'}
                onChange={(event) => updateBackDesign({ textColor: event.target.value })}
                aria-label="Card back text color"
                className="mt-1 h-10 w-10 cursor-pointer rounded-button border border-theme-border bg-theme-paper p-0"
              />
            </label>
            <button
              type="button"
              disabled={!backDesign.textColor}
              onClick={() => updateBackDesign({ textColor: undefined })}
              className="widget-control h-9 px-2 text-xs disabled:opacity-40"
            >
              Use theme color
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs font-semibold uppercase text-theme-muted">
              Pattern
              <select
                value={backDesign.pattern}
                onChange={(event) => updateBackDesign({ pattern: event.target.value as CardTableBackPattern })}
                className={`${inputClass} mt-1 h-9`}
              >
                <option value="none">None</option>
                <option value="crosshatch">Crosshatch</option>
                <option value="diamonds">Diamonds</option>
                <option value="stripes">Stripes</option>
                <option value="dots">Dots</option>
              </select>
            </label>
            <label className="text-xs font-semibold uppercase text-theme-muted">
              Symbol(s) <span className="font-normal text-theme-muted">Optional</span>
              <SymbolInput
                value={backDesign.symbol || ''}
                onChange={(symbol) => updateBackDesign({ symbol: symbol || undefined })}
                pickerOpen={symbolPickerCardId === 'back'}
                onTogglePicker={() => setSymbolPickerCardId((openCardId) => openCardId === 'back' ? null : 'back')}
                onClosePicker={() => setSymbolPickerCardId(null)}
                inputLabel={`Back symbols, maximum ${MAX_CARD_SYMBOLS} symbols`}
                pickerLabel="Choose a symbol for the card back"
              />
            </label>
          </div>
          <label className="block text-xs font-medium text-theme-ink">
            Text <span className="font-normal text-theme-muted">Optional</span>
            <input
              value={backDesign.text || ''}
              onChange={(event) => updateBackDesign({ text: event.target.value.slice(0, 80) || undefined })}
              placeholder="The Night Deck"
              maxLength={80}
              className={`${inputClass} mt-1 font-normal`}
            />
          </label>
          <GameIconField
            label="Back icon"
            icon={backDesign.icon}
            color={backDesign.iconColor}
            onIconChange={(icon) => updateBackDesign(icon ? { icon } : { icon: undefined, iconColor: undefined })}
            onColorChange={(iconColor) => updateBackDesign({ iconColor })}
          />
        </div>
      </CollapsibleSection>

      <CollapsibleSection>
        <div className="widget-editor__section-heading">
          <div>
            <h3 id={`card-deck-cards-heading-${widget.id}`} className="widget-editor__section-title">Cards</h3>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <span className="widget-editor__section-count">{cards.length}</span>
            <button
              type="button"
              onClick={() => appendCards([{ title: '', symbol: '', body: '' }], true)}
              className="widget-control flex items-center gap-1 px-2 py-1 text-[11px]"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              Add card
            </button>
            <button
              type="button"
              onClick={() => setBulkAddOpen(true)}
              className="widget-control flex items-center gap-1 px-2 py-1 text-[11px]"
            >
              <LayoutGridIcon className="h-3.5 w-3.5" />
              Add in bulk
            </button>
            <button
              type="button"
              disabled={cards.length === 0}
              onClick={() => setBulkDeleteOpen(true)}
              className="widget-control flex items-center gap-1 px-2 py-1 text-[11px] text-red-500 disabled:opacity-40"
            >
              <TrashIcon className="h-3.5 w-3.5" />
              Delete in bulk
            </button>
          </div>
        </div>

        <div className="mt-2 max-h-[min(60vh,36rem)] space-y-2 overflow-y-auto p-1">
          {cards.length === 0 && (
            <div className="rounded-theme border border-dashed border-theme-border px-3 py-5 text-center text-xs text-theme-muted">
              This deck is empty.
            </div>
          )}
          {cards.map((card, index) => (
            <div key={card.id} className="rounded-theme border border-theme-border bg-theme-paper p-2">
              <div className="mb-2 flex items-center gap-1.5">
                <span className="min-w-0 flex-1 truncate text-xs font-semibold text-theme-ink">
                  {localCards[0]?.id === card.id ? 'Top card' : `Card ${index + 1}`}
                </span>
                <Tooltip content="Move toward top">
                  <button
                    type="button"
                    disabled={index === 0 || ownedCardEntries.find((entry) => entry.card.id === card.id)?.hostWidgetId !== widget.id || ownedCardEntries.find((entry) => entry.card.id === cards[index - 1]?.id)?.hostWidgetId !== widget.id}
                    onClick={() => moveCard(index, -1)}
                    className="widget-control h-7 w-7 disabled:opacity-30"
                    aria-label={`Move ${card.title || 'card'} toward top`}
                  >
                    <ChevronUpIcon className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                <Tooltip content="Move toward bottom">
                  <button
                    type="button"
                    disabled={index === cards.length - 1 || ownedCardEntries.find((entry) => entry.card.id === card.id)?.hostWidgetId !== widget.id || ownedCardEntries.find((entry) => entry.card.id === cards[index + 1]?.id)?.hostWidgetId !== widget.id}
                    onClick={() => moveCard(index, 1)}
                    className="widget-control h-7 w-7 disabled:opacity-30"
                    aria-label={`Move ${card.title || 'card'} toward bottom`}
                  >
                    <ChevronDownIcon className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                <Tooltip content="Move to top">
                  <button
                    type="button"
                    disabled={ownedCardEntries.find((entry) => entry.card.id === card.id)?.hostWidgetId !== widget.id || localCards.findIndex((localCard) => localCard.id === card.id) <= 0}
                    onClick={() => moveCardTo(card.id, 'top')}
                    className="widget-control h-7 w-7 disabled:opacity-30"
                    aria-label={`Move ${card.title || 'card'} to top`}
                  >
                    <ChevronsUpIcon className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                <Tooltip content="Move to bottom">
                  <button
                    type="button"
                    disabled={ownedCardEntries.find((entry) => entry.card.id === card.id)?.hostWidgetId !== widget.id || localCards.findIndex((localCard) => localCard.id === card.id) < 0 || localCards.findIndex((localCard) => localCard.id === card.id) === localCards.length - 1}
                    onClick={() => moveCardTo(card.id, 'bottom')}
                    className="widget-control h-7 w-7 disabled:opacity-30"
                    aria-label={`Move ${card.title || 'card'} to bottom`}
                  >
                    <ChevronsDownIcon className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                <Tooltip content="Move to position">
                  <button
                    type="button"
                    disabled={ownedCardEntries.find((entry) => entry.card.id === card.id)?.hostWidgetId !== widget.id || localCards.findIndex((localCard) => localCard.id === card.id) < 0}
                    onClick={() => setPositionCardId(card.id)}
                    className="widget-control h-7 w-7 disabled:opacity-30"
                    aria-label={`Move ${card.title || 'card'} to position`}
                  >
                    <ListOrderedIcon className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                <Tooltip content="Remove card">
                  <button
                    type="button"
                    onClick={() => removeCards(new Set([card.id]))}
                    className="widget-control h-7 w-7 text-red-500"
                    aria-label={`Remove ${card.title || 'card'}`}
                  >
                    <TrashIcon className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_72px] gap-2">
                <label className="text-[11px] font-medium text-theme-muted">
                  NAME
                  <input
                    value={card.title}
                    onChange={(event) => updateCard(card.id, { title: event.target.value })}
                    placeholder="Enter the name of the card"
                    aria-label={`Title for ${card.title || 'card'}`}
                    className={`${inputClass} mt-1 h-9`}
                  />
                </label>
                <label className="text-[11px] font-medium text-theme-muted">
                  SYMBOL(S)
                  <SymbolInput
                    value={card.symbol}
                    onChange={(symbol) => updateCard(card.id, { symbol })}
                    pickerOpen={symbolPickerCardId === card.id}
                    onTogglePicker={() => setSymbolPickerCardId((openCardId) => openCardId === card.id ? null : card.id)}
                    onClosePicker={() => setSymbolPickerCardId(null)}
                    inputLabel={`Symbol for ${card.title || 'card'}, maximum ${MAX_CARD_SYMBOLS} symbols`}
                    pickerLabel={`Choose a symbol for ${card.title || 'card'}`}
                  />
                </label>
                <label className="text-[11px] font-medium text-theme-muted">
                  AMOUNT
                  <input
                    type="number"
                    min="1"
                    step="1"
                    inputMode="numeric"
                    value={card.amount ?? 1}
                    onChange={(event) => updateCardAmount(card.id, event.target.value)}
                    aria-label={`Amount for ${card.title || 'card'}`}
                    className={`${inputClass} mt-1 h-10 text-center`}
                  />
                </label>
              </div>
              <label className="mt-2 block text-[11px] font-medium text-theme-muted">
                TEXT
                <textarea
                  ref={(element) => {
                    textAreaRefs.current[card.id] = element;
                    if (element) resizeCardTextArea(element);
                  }}
                  value={card.body}
                  onChange={(event) => {
                    resizeCardTextArea(event.currentTarget);
                    updateCard(card.id, { body: event.currentTarget.value });
                  }}
                  placeholder="Multiline rules or story text"
                  aria-label={`Card text for ${card.title || 'card'}`}
                  rows={2}
                  className={`${inputClass} mt-0.5 resize-y`}
                />
              </label>
            </div>
          ))}
        </div>
      </CollapsibleSection>

      {bulkAddOpen && (
        <CardDeckBulkAddDialog
          onClose={() => setBulkAddOpen(false)}
          onAdd={(drafts) => {
            appendCards(drafts);
            setBulkAddOpen(false);
          }}
        />
      )}

      {bulkDeleteOpen && (
        <CardDeckBulkDeleteDialog
          cards={cards}
          onClose={() => setBulkDeleteOpen(false)}
          onDelete={(cardIds) => {
            removeCards(cardIds);
            setBulkDeleteOpen(false);
          }}
        />
      )}

      {positionCard && positionCardIndex >= 0 && (
        <CardDeckPositionDialog
          cardLabel={positionCard.title.trim() || 'Untitled card'}
          currentPosition={positionCardIndex + 1}
          deckSize={localCards.length}
          onMove={(position) => moveCardToPosition(positionCard.id, position)}
          onClose={() => setPositionCardId(null)}
        />
      )}
    </div>
  );
}