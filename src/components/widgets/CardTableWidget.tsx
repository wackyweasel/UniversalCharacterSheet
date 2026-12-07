import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { InlineFormulaText } from '../InlineFormulaText';
import { createPortal } from 'react-dom';
import type { CardTableCard, CardTableRestorePosition, Widget } from '../../types';
import { useStore } from '../../store/useStore';
import { addTimelineEvent } from '../../store/useTimelineStore';
import { emitWidgetAction } from '../../events/runtime';
import ActionContextMenu from '../ActionContextMenu';
import { getCardOriginBackDesign, getCardTableBackDesign, getCardTableCards, getCardTableContentLayout, getCardTableDiscardedCards } from '../../utils/cardTable';
import {
  getCardDeckRegistrations,
  registerCardDeck,
  startCardDeckDrag,
  startCardDeckGatherAnimation,
  startCardDeckShuffleAnimation,
} from '../card-table/cardDeckRegistry';
import CardDeckInspectDialog from '../card-table/CardDeckInspectDialog';
import CardDeckDiscardDialog from '../card-table/CardDeckDiscardDialog';
import { EyeIcon, HandIcon, LayersIcon, ResetIcon, ShuffleIcon } from '../icons';
import { Tooltip } from '../Tooltip';
import { GameIcon } from './ItemArt';

const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 10;

interface Props {
  widget: Widget;
  mode: 'play' | 'print';
  width: number;
  height: number;
  interactive?: boolean;
  render3D?: boolean;
  showControls?: boolean;
  previewOnly?: boolean;
}

export default function CardTableWidget({ widget, mode, interactive = true, render3D = true, showControls, previewOnly = false }: Props) {
  const toggleCardTableCard = useStore((state) => state.toggleCardTableCard);
  const setCardTableCardsFaceUp = useStore((state) => state.setCardTableCardsFaceUp);
  const moveCardTableCard = useStore((state) => state.moveCardTableCard);
  const moveAllCardTableCards = useStore((state) => state.moveAllCardTableCards);
  const discardCardTableCard = useStore((state) => state.discardCardTableCard);
  const discardAllCardTableCards = useStore((state) => state.discardAllCardTableCards);
  const restoreCardTableCards = useStore((state) => state.restoreCardTableCards);
  const resetCardTableCards = useStore((state) => state.resetCardTableCards);
  const updateWidgetData = useStore((state) => state.updateWidgetData);
  const activeCharacterId = useStore((state) => state.activeCharacterId);
  const characters = useStore((state) => state.characters);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const discardRef = useRef<HTMLButtonElement>(null);
  const [cardDeckControlsLayer, setCardDeckControlsLayer] = useState<HTMLElement | null>(null);
  const [inspectOpen, setInspectOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
  const longPress = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
  const { label } = widget.data;
  const cards = getCardTableCards(widget.data);
  const discardedCards = getCardTableDiscardedCards(widget.data);
  const showDiscardPile = widget.data.cardTableShowDiscard ?? true;
  const showGrabAll = widget.data.cardTableShowGrabAll ?? true;
  const showActions = widget.data.cardTableShowActions ?? true;
  const showCardCount = widget.data.hideCardCount !== true && widget.data.showCardCount !== false;
  const backDesign = getCardTableBackDesign(widget.data);
  const topCard = cards[0];
  const topCardContentLayout = topCard ? getCardTableContentLayout(topCard) : 'empty';
  const topCardBackDesign = topCard?.originWidgetId === widget.id || !topCard?.originWidgetId
    ? backDesign
    : topCard ? getCardOriginBackDesign(topCard) : backDesign;
  const canInteract = interactive && mode !== 'print';
  const controlsVisible = mode !== 'print' && (showControls ?? (render3D && canInteract));

  useLayoutEffect(() => {
    setCardDeckControlsLayer(document.querySelector<HTMLElement>('.card-deck-controls-layer'));
  }, []);

  const closeInspector = useCallback(() => setInspectOpen(false), []);
  const closeDiscard = useCallback(() => setDiscardOpen(false), []);
  const activeCharacter = characters.find((character) => character.id === activeCharacterId);
  const activeSheet = activeCharacter?.sheets.find((sheet) => sheet.id === activeCharacter.activeSheetId);
  const unhostedOwnedCards = (activeSheet?.cardTableUnhostedCards ?? [])
    .filter((card) => card.originWidgetId === widget.id);
  const returningCards = (activeSheet?.widgets ?? []).flatMap((candidate) => {
    if (candidate.type !== 'DECK_OF_CARDS') return [];
    const activeCards = candidate.id === widget.id
      ? []
      : getCardTableCards(candidate.data).filter((card) => card.originWidgetId === widget.id);
    const ownedDiscardedCards = getCardTableDiscardedCards(candidate.data)
      .filter((card) => card.originWidgetId === widget.id);
    return [...activeCards, ...ownedDiscardedCards]
      .map((card) => ({ card, sourceWidgetId: candidate.id }));
  });
  const returningCardCount = returningCards.length + unhostedOwnedCards.length;

  const updateCards = (nextCards: typeof cards) => {
    updateWidgetData(widget.id, { cardTableCards: nextCards });
  };

  const flipInspectedCard = (cardId: string) => {
    const card = cards.find((entry) => entry.id === cardId);
    toggleCardTableCard(widget.id, cardId);
    if (card) addTimelineEvent(label || 'Deck of Cards', 'DECK_OF_CARDS', `${card.faceUp ? 'Hid' : 'Revealed'} “${card.title || 'Untitled card'}”`, '🂠');
  };

  const setAllCardsFaceUp = (faceUp: boolean) => {
    if (!cards.some((card) => card.faceUp !== faceUp)) return;
    setCardTableCardsFaceUp(widget.id, faceUp);
    addTimelineEvent(label || 'Deck of Cards', 'DECK_OF_CARDS', faceUp ? 'Revealed all cards' : 'Hid all cards', '🂠');
  };

  const shuffleCards = () => {
    if (cards.length < 2) return;
    startCardDeckShuffleAnimation(widget.id);
    const shuffled = cards.map((card) => ({ ...card }));
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
    }
    if (shuffled.every((card, index) => card.id === cards[index].id)) {
      shuffled.push(shuffled.shift()!);
    }
    updateCards(shuffled);
    addTimelineEvent(label || 'Deck of Cards', 'DECK_OF_CARDS', `Shuffled ${cards.length} cards`, '🂠');
    emitWidgetAction({ widgetId: widget.id, kind: 'shuffle', text: `Shuffled ${cards.length} cards` });
  };

  const resetCards = () => {
    const animationEntries = returningCards.map(({ card, sourceWidgetId }) => ({
      card: { ...card } as CardTableCard,
      sourceWidgetId,
      backDesign,
    }));
    startCardDeckGatherAnimation(widget.id, animationEntries);
    resetCardTableCards(widget.id);
    addTimelineEvent(
      label || 'Deck of Cards',
      'DECK_OF_CARDS',
      returningCardCount > 0
        ? `Reset deck, gathered ${returningCardCount} card${returningCardCount === 1 ? '' : 's'} in original order, and set all cards face down`
        : 'Reset deck to original order and set all cards face down',
      '🂠',
    );
  };

  useLayoutEffect(() => {
    const element = surfaceRef.current;
    if (!element || !render3D || mode === 'print') return;
    return registerCardDeck({
      widgetId: widget.id,
      element,
      discardElement: showDiscardPile ? discardRef.current : null,
      label: label || 'Deck of Cards',
      cards,
      backDesign,
      interactive: canInteract,
      onFlip: (cardId) => {
        const card = cards.find((entry) => entry.id === cardId);
        toggleCardTableCard(widget.id, cardId);
        if (card) addTimelineEvent(label || 'Deck of Cards', 'DECK_OF_CARDS', `${card.faceUp ? 'Hid' : 'Revealed'} “${card.title || 'Untitled card'}”`, '🂠');
      },
      onMove: (cardId, targetWidgetId) => {
        const card = cards.find((entry) => entry.id === cardId);
        const target = getCardDeckRegistrations().find((entry) => entry.widgetId === targetWidgetId);
        moveCardTableCard({ sourceWidgetId: widget.id, targetWidgetId, cardId });
        if (card) addTimelineEvent(label || 'Deck of Cards', 'DECK_OF_CARDS', `Moved “${card.title || 'Untitled card'}” to ${target?.label || 'another deck'}`, '🂠');
      },
      onDiscard: (cardId, targetWidgetId) => {
        const card = cards.find((entry) => entry.id === cardId);
        const target = getCardDeckRegistrations().find((entry) => entry.widgetId === targetWidgetId);
        discardCardTableCard({ sourceWidgetId: widget.id, targetWidgetId, cardId });
        if (card) addTimelineEvent(label || 'Deck of Cards', 'DECK_OF_CARDS', `Discarded “${card.title || 'Untitled card'}”${targetWidgetId === widget.id ? '' : ` into ${target?.label || 'another deck'}`}`, '🂠');
      },
      onMoveAll: (targetWidgetId) => {
        const target = getCardDeckRegistrations().find((entry) => entry.widgetId === targetWidgetId);
        moveAllCardTableCards({ sourceWidgetId: widget.id, targetWidgetId });
        addTimelineEvent(label || 'Deck of Cards', 'DECK_OF_CARDS', `Moved all ${cards.length} cards to ${target?.label || 'another deck'}`, '🂠');
      },
      onDiscardAll: (targetWidgetId) => {
        const target = getCardDeckRegistrations().find((entry) => entry.widgetId === targetWidgetId);
        discardAllCardTableCards({ sourceWidgetId: widget.id, targetWidgetId });
        addTimelineEvent(label || 'Deck of Cards', 'DECK_OF_CARDS', `Discarded all ${cards.length} cards${targetWidgetId === widget.id ? '' : ` into ${target?.label || 'another deck'}`}`, '🂠');
      },
    });
  }, [backDesign, canInteract, cards, discardAllCardTableCards, discardCardTableCard, label, mode, moveAllCardTableCards, moveCardTableCard, render3D, showDiscardPile, toggleCardTableCard, widget.id]);

  const portalGrabAll = render3D && canInteract && cardDeckControlsLayer !== null;
  const menuEnabled = canInteract && !previewOnly;

  // Only the deck itself opens the deck menu; elsewhere the usual widget menu applies.
  const isDeckEvent = (event: React.SyntheticEvent) => (
    surfaceRef.current?.contains(event.target as Node) === true && event.currentTarget.contains(event.target as Node)
  );

  const cancelLongPress = () => {
    if (longPress.current) window.clearTimeout(longPress.current.timer);
  };

  const handleContextMenu = (event: React.MouseEvent) => {
    if (!menuEnabled || !isDeckEvent(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setMenuPoint({ x: event.clientX, y: event.clientY });
  };

  const handleTouchStart = (event: React.TouchEvent) => {
    if (!menuEnabled || !isDeckEvent(event) || event.touches.length !== 1) return;
    cancelLongPress();
    const { clientX: x, clientY: y } = event.touches[0];
    const press = { timer: 0, x, y, fired: false };
    press.timer = window.setTimeout(() => {
      press.fired = true;
      navigator.vibrate?.(10);
      setMenuPoint({ x, y });
    }, LONG_PRESS_MS);
    longPress.current = press;
  };

  const handleTouchMove = (event: React.TouchEvent) => {
    const press = longPress.current;
    const touch = event.touches[0];
    if (!press || press.fired || !touch) return;
    if (Math.hypot(touch.clientX - press.x, touch.clientY - press.y) > LONG_PRESS_SLOP) cancelLongPress();
  };

  const handleTouchEnd = (event: React.TouchEvent) => {
    cancelLongPress();
    // Keep the finger lift from clicking the button under the menu.
    if (longPress.current?.fired && event.cancelable) event.preventDefault();
    longPress.current = null;
  };

  const menuItems = [
    { label: 'Shuffle', onSelect: shuffleCards, disabled: cards.length < 2 },
    { label: 'Inspect', onSelect: () => setInspectOpen(true) },
    { label: 'Reset', onSelect: resetCards },
  ];
  const grabAllButton = (
    <button
      type="button"
      disabled={!canInteract || cards.length === 0}
      className={`card-deck-grab-all widget-control${portalGrabAll ? ' card-deck-grab-all--overlay' : ''}`}
      data-card-deck-grab-all-widget-id={widget.id}
      data-touch-camera-ignore="true"
      aria-label={`Grab all ${cards.length} cards from ${label || 'Deck of Cards'}`}
      onPointerDown={(event) => startCardDeckDrag(widget.id, event.nativeEvent, event.currentTarget, true)}
    >
      <HandIcon className="h-3.5 w-3.5" />
    </button>
  );

  return (
    <div
      className="card-table-widget flex h-full w-full flex-col gap-1.5"
      onContextMenu={handleContextMenu}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {label && (
        <div className="widget-header flex-shrink-0">
          <div className="widget-header-title min-w-0 flex-1 truncate"><InlineFormulaText text={label} /></div>
          {showCardCount && <span className="card-deck-count">{cards.length}</span>}
        </div>
      )}
      <div className={`card-deck-play-area${controlsVisible && showDiscardPile ? '' : ' card-deck-play-area--single'}`}>
        <div
          ref={surfaceRef}
          className={`card-deck-surface${topCard ? '' : ' card-deck-surface--empty'}${render3D ? '' : ' card-deck-surface--fallback-only'}`}
          data-card-deck-widget-id={widget.id}
          data-long-press-menu={menuEnabled ? 'true' : undefined}
        >
          <div
            className={`card-deck-fallback${topCard?.faceUp ? ` card-deck-fallback--face-up card-deck-fallback--${topCardContentLayout}` : ` card-deck-back--${topCardBackDesign.pattern}`}`}
            style={!topCard?.faceUp && (topCardBackDesign.color || topCardBackDesign.textColor) ? {
              ...(topCardBackDesign.color ? { backgroundColor: topCardBackDesign.color } : {}),
              ...(topCardBackDesign.textColor ? { color: topCardBackDesign.textColor } : {}),
            } : undefined}
            aria-hidden="true"
          >
            {topCard?.faceUp ? (
              <>
                {topCard.title.trim() && <span className="card-deck-fallback__title"><InlineFormulaText text={topCard.title} /></span>}
                {topCard.symbol.trim() && <span className="card-deck-fallback__symbol">{topCard.symbol}</span>}
                {topCard.body.trim() && <span className="card-deck-fallback__body"><InlineFormulaText text={topCard.body} /></span>}
              </>
            ) : (
              <>
                {topCardBackDesign.text && <span className="card-deck-fallback__back-text">{topCardBackDesign.text}</span>}
                {topCardBackDesign.icon && <GameIcon name={topCardBackDesign.icon} color={topCardBackDesign.iconColor} className="h-9 w-9" />}
                {topCardBackDesign.symbol ? <span className="card-deck-fallback__back-symbol">{topCardBackDesign.symbol}</span> : !topCardBackDesign.icon && <LayersIcon className="h-7 w-7" />}
              </>
            )}
          </div>
          {topCard && canInteract && render3D && (
            <button
              type="button"
              className="card-deck-hit-target"
              data-touch-camera-ignore="true"
              aria-label={topCard.faceUp ? `Top card: ${topCard.title || 'Untitled card'}` : 'Top card, face down'}
              onPointerDown={(event) => startCardDeckDrag(widget.id, event.nativeEvent, event.currentTarget)}
            />
          )}
          {controlsVisible && showGrabAll && (
            portalGrabAll && cardDeckControlsLayer
              ? createPortal(
                  <Tooltip content={`Drag all ${cards.length} cards`}>
                    {grabAllButton}
                  </Tooltip>,
                  cardDeckControlsLayer,
                )
              : (
                <Tooltip content={canInteract ? `Drag all ${cards.length} cards` : 'Switch to Play to move the whole deck'}>
                  {grabAllButton}
                </Tooltip>
              )
          )}
        </div>
        {controlsVisible && showDiscardPile && (
          <button
            ref={discardRef}
            type="button"
            disabled={previewOnly}
            onClick={() => setDiscardOpen(true)}
            className="card-deck-discard"
            aria-label={`Consult discard pile, ${discardedCards.length} card${discardedCards.length === 1 ? '' : 's'}`}
          >
            <LayersIcon className="h-4 w-4" />
            <span className="card-deck-discard__count">{discardedCards.length}</span>
            <span className="card-deck-discard__label">Discard</span>
          </button>
        )}
      </div>
      {controlsVisible && showActions && (
        <div className="card-deck-actions">
          <Tooltip content={cards.length < 2 ? 'Add at least two cards to shuffle' : 'Shuffle deck'}>
            <button type="button" onClick={shuffleCards} disabled={previewOnly || cards.length < 2} aria-label="Shuffle deck" className="widget-control card-deck-action">
              <ShuffleIcon className="h-3.5 w-3.5" />
              <span>Shuffle</span>
            </button>
          </Tooltip>
          <Tooltip content="Inspect and reorder cards">
            <button type="button" disabled={previewOnly} onClick={() => setInspectOpen(true)} aria-label="Inspect and reorder cards" className="widget-control card-deck-action">
              <EyeIcon className="h-3.5 w-3.5" />
              <span>Inspect</span>
            </button>
          </Tooltip>
          <Tooltip content="Gather cards, set all face down, and restore original order">
            <button
              type="button"
              disabled={previewOnly}
              onClick={resetCards}
              aria-label="Reset deck"
              className="widget-control card-deck-action"
            >
              <ResetIcon className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>
          </Tooltip>
        </div>
      )}
      {inspectOpen && (
        <CardDeckInspectDialog
          deckName={label || 'Deck of Cards'}
          cards={cards}
          onFlipCard={flipInspectedCard}
          onSetAllFaceUp={() => setAllCardsFaceUp(true)}
          onSetAllFaceDown={() => setAllCardsFaceUp(false)}
          onReorder={(nextCards) => {
            updateCards(nextCards);
            addTimelineEvent(label || 'Deck of Cards', 'DECK_OF_CARDS', 'Reordered deck', '🂠');
          }}
          onClose={closeInspector}
        />
      )}
      {menuPoint && menuEnabled && (
        <ActionContextMenu x={menuPoint.x} y={menuPoint.y} items={menuItems} onClose={() => setMenuPoint(null)} />
      )}
      {discardOpen && (
        <CardDeckDiscardDialog
          deckName={label || 'Deck of Cards'}
          cards={discardedCards}
          onRestore={(cardIds, position: CardTableRestorePosition) => {
            restoreCardTableCards(widget.id, cardIds, position);
            const destination = position === 'random' ? 'randomly in the deck' : `to the ${position}`;
            addTimelineEvent(label || 'Deck of Cards', 'DECK_OF_CARDS', `Returned ${cardIds.length} discarded card${cardIds.length === 1 ? '' : 's'} ${destination}`, '🂠');
          }}
          onClose={closeDiscard}
        />
      )}
    </div>
  );
}