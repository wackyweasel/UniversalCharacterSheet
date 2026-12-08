import { useState } from 'react';
import { isHexColor } from '../../utils/gameIcons';
import { SearchIcon } from '../icons';
import { GameIcon } from '../widgets/ItemArt';
import { ItemIconPicker } from '../widgets/ItemIconPicker';
import { fieldClass } from './EventPartFields';

interface ParamProps {
  label: string;
  help?: string;
  value: string;
  onChange: (value: string) => void;
}

/** Picks a game-icons.net icon; the value is the icon's name. */
export function GameIconParamField({ label, help, value, onChange }: ParamProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="block min-w-0 event-inspector__wide">
      <span className="mb-1 block text-xs font-bold text-theme-ink">{label}</span>
      <div className="flex items-center gap-2">
        {value && (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-button border bg-theme-paper p-1">
            <GameIcon name={value} className="h-full w-full" />
          </span>
        )}
        <button type="button" onClick={() => setOpen(true)} className={`${fieldClass} flex !w-auto items-center gap-1.5`}>
          <SearchIcon className="h-3.5 w-3.5" />
          {value ? 'Change icon' : 'Choose icon'}
        </button>
        {value && (
          <button type="button" onClick={() => onChange('')} className="h-9 shrink-0 rounded-button border px-2.5 text-xs font-bold text-theme-muted hover:text-theme-ink">
            Clear
          </button>
        )}
      </div>
      {help && <span className="mt-1 block text-[11px] leading-snug text-theme-muted">{help}</span>}
      {open && (
        <ItemIconPicker
          value={value}
          onClose={() => setOpen(false)}
          onSelect={(icon) => {
            onChange(icon);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

/** Picks a color; an empty value means the theme's color. */
export function ColorParamField({ label, help, value, onChange }: ParamProps) {
  return (
    <div className="block min-w-0 event-inspector__wide">
      <span className="mb-1 block text-xs font-bold text-theme-ink">{label}</span>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={label}
          value={isHexColor(value) ? value : '#000000'}
          onChange={(event) => onChange(event.target.value)}
          className="h-9 w-12 cursor-pointer rounded-button border border-theme-border bg-theme-paper p-0.5"
        />
        {isHexColor(value) ? (
          <button type="button" onClick={() => onChange('')} className="h-9 shrink-0 rounded-button border px-2.5 text-xs font-bold text-theme-muted hover:text-theme-ink">
            Use theme color
          </button>
        ) : (
          <span className="text-[11px] text-theme-muted">Follows the theme. Pick a color to override it.</span>
        )}
      </div>
      {help && <span className="mt-1 block text-[11px] leading-snug text-theme-muted">{help}</span>}
    </div>
  );
}
