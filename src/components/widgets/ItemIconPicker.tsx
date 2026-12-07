import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { GAME_ICONS_ATTRIBUTION_URL, formatGameIconName, searchGameIconNames } from '../../utils/gameIcons';
import { SearchIcon, XIcon } from '../icons';
import { GameIcon, useGameIcons } from './ItemArt';

const PAGE_SIZE = 150;

const QUICK_SEARCHES = [
  'sword', 'axe', 'bow', 'dagger', 'spear', 'hammer', 'staff', 'wand', 'gun', 'shield', 'armor', 'helmet',
  'boots', 'ring', 'amulet', 'potion', 'scroll', 'book', 'fire', 'ice', 'lightning', 'heal', 'poison', 'skull',
  'key', 'gem', 'coin', 'bag',
];

interface ItemIconPickerProps {
  value?: string;
  onSelect: (icon: string) => void;
  /** When given, a "No icon" button removes the current icon. */
  onClear?: () => void;
  onClose: () => void;
}

export function ItemIconPicker({ value, onSelect, onClear, onClose }: ItemIconPickerProps) {
  const icons = useGameIcons();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const results = useMemo(() => (icons ? searchGameIconNames(icons.keys(), query) : []), [icons, query]);

  // Capture phase, so Escape closes only the picker and not the dialog or editor it was opened from.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  const search = (next: string) => {
    setQuery(next);
    setLimit(PAGE_SIZE);
  };

  return createPortal(
    <div
      data-touch-camera-ignore="true"
      className="fixed inset-0 z-[10001] flex items-center justify-center bg-black/55 p-2"
      onClick={(event) => {
        event.stopPropagation();
        onClose();
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="item-icon-picker-title"
        onClick={(event) => event.stopPropagation()}
        className="flex h-[min(36rem,90vh)] w-full max-w-xl flex-col overflow-hidden rounded-theme border-[length:var(--border-width)] border-theme-border bg-theme-paper text-theme-ink shadow-theme"
      >
        <div className="flex items-center justify-between border-b border-theme-border px-3 py-2">
          <h2 id="item-icon-picker-title" className="font-heading text-base font-bold">Choose an icon</h2>
          <div className="flex items-center gap-2">
            {onClear && value && (
              <button type="button" onClick={onClear} className="widget-control px-2.5 py-1 text-xs">No icon</button>
            )}
            <button type="button" onClick={onClose} aria-label="Close icon picker" className="widget-control h-7 w-7">
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="space-y-2 border-b border-theme-border p-3">
          <label className="relative block">
            <span className="sr-only">Search icons</span>
            <SearchIcon className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-theme-muted" />
            <input
              autoFocus
              value={query}
              onChange={(event) => search(event.target.value)}
              placeholder="Search icons (sword, shield, potion...)"
              className="h-8 w-full rounded-button border border-theme-border bg-theme-paper pl-7 pr-2 text-xs text-theme-ink focus:border-theme-accent focus:outline-none"
            />
          </label>
          <div className="flex flex-wrap gap-1">
            {QUICK_SEARCHES.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => search(term)}
                aria-pressed={query.trim().toLowerCase() === term}
                className="widget-control px-2 py-0.5 text-[11px]"
              >
                {term}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
          {!icons ? (
            <p role="status" className="py-8 text-center text-xs text-theme-muted">Loading icons…</p>
          ) : results.length === 0 ? (
            <p role="status" className="py-8 text-center text-xs text-theme-muted">No icons match “{query}”.</p>
          ) : (
            <>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1">
                {results.slice(0, limit).map((name) => (
                  <li key={name}>
                    <button
                      type="button"
                      title={formatGameIconName(name)}
                      aria-label={formatGameIconName(name)}
                      aria-pressed={name === value}
                      onClick={() => onSelect(name)}
                      className={`flex aspect-square w-full items-center justify-center rounded-button border p-1.5 transition-colors hover:border-theme-accent hover:bg-theme-accent/10 ${
                        name === value ? 'border-theme-accent bg-theme-accent/15' : 'border-theme-border-soft'
                      }`}
                    >
                      <GameIcon name={name} className="h-full w-full" />
                    </button>
                  </li>
                ))}
              </ul>
              {results.length > limit && (
                <button
                  type="button"
                  onClick={() => setLimit((current) => current + PAGE_SIZE)}
                  className="widget-control mx-auto mt-3 block px-3 py-1.5 text-xs"
                >
                  Show more ({results.length - limit} left)
                </button>
              )}
            </>
          )}
        </div>

        <p className="border-t border-theme-border px-3 py-1.5 text-[10px] text-theme-muted">
          Icons by Lorc, Delapouite and contributors from{' '}
          <a href={GAME_ICONS_ATTRIBUTION_URL} target="_blank" rel="noopener noreferrer" className="underline hover:text-theme-accent">game-icons.net</a>
          {' '}(CC BY 3.0).
        </p>
      </div>
    </div>,
    document.body,
  );
}
