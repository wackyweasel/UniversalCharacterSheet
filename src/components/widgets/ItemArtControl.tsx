import { useEffect, useRef, useState } from 'react';
import { cssColorToHex, ItemArtFields, withIconColor, withItemArt } from '../../utils/gameIcons';
import { readCompendiumItemImage } from '../../utils/gridMapTokens';
import { SearchIcon, TrashIcon, UploadIcon } from '../icons';
import { ItemArt } from './ItemArt';
import { ItemIconPicker } from './ItemIconPicker';

interface ItemArtControlProps {
  value: ItemArtFields;
  /** Called with the complete new picture fields, which replace the old ones. */
  onChange: (art: ItemArtFields) => void;
  /** What the picture belongs to, for labels: "item", "entry", "skill". */
  noun?: string;
  /** Hides the heading line, for use inside a denser layout. */
  hideHeading?: boolean;
}

/**
 * Chooses a Game Icons icon or uploads an image, and sets the icon's color (the theme's text color unless overridden).
 * An icon and an image are mutually exclusive.
 */
export function ItemArtControl({ value, onChange, noun = 'item', hideHeading = false }: ItemArtControlProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLSpanElement>(null);
  const [themeColor, setThemeColor] = useState('#000000');
  const hasArt = Boolean(value.icon || value.image?.startsWith('data:image/'));

  // The theme's text color, shown in the color picker while the icon follows the theme.
  useEffect(() => {
    if (!previewRef.current) return;
    setThemeColor(cssColorToHex(getComputedStyle(previewRef.current).color) ?? '#000000');
  }, [hasArt]);

  return (
    <div>
      {!hideHeading && (
        <span className="mb-1 block text-xs font-semibold">
          Icon or image <span className="font-normal text-theme-muted">(optional, uploads are auto-compressed)</span>
        </span>
      )}
      <div className="flex items-center gap-2.5">
        {hasArt && (
          <span ref={previewRef} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-button border border-theme-border bg-theme-paper p-1">
            <ItemArt item={value} className="h-full w-full" />
          </span>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setPickerOpen(true)} className="widget-control flex items-center gap-1.5 px-2.5 py-1.5 text-xs">
            <SearchIcon className="h-3.5 w-3.5" />
            {value.icon ? 'Change icon' : 'Choose icon'}
          </button>
          <button type="button" onClick={() => fileInputRef.current?.click()} className="widget-control flex items-center gap-1.5 px-2.5 py-1.5 text-xs">
            <UploadIcon className="h-3.5 w-3.5" />
            {value.image ? 'Replace image' : 'Upload image'}
          </button>
          {hasArt && (
            <button type="button" onClick={() => onChange(withItemArt(value, {}))} className="widget-control flex items-center gap-1 px-2.5 py-1.5 text-xs">
              <TrashIcon className="h-3.5 w-3.5" />
              Remove
            </button>
          )}
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          aria-label={`Upload ${noun} image`}
          className="hidden"
          tabIndex={-1}
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            try {
              onChange(withItemArt(value, { image: await readCompendiumItemImage(file) }));
              setError(null);
            } catch {
              setError('That image could not be loaded.');
            }
          }}
        />
      </div>
      {value.icon && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs">
            <span className="font-semibold">Icon color</span>
            <input
              type="color"
              aria-label="Icon color"
              value={value.iconColor ?? themeColor}
              onChange={(event) => onChange(withIconColor(value, event.target.value))}
              className="h-7 w-10 cursor-pointer rounded-button border border-theme-border bg-theme-paper p-0.5"
            />
          </label>
          {value.iconColor ? (
            <button type="button" onClick={() => onChange(withIconColor(value, undefined))} className="widget-control px-2.5 py-1.5 text-xs">
              Use theme color
            </button>
          ) : (
            <span className="text-[11px] text-theme-muted">Follows the theme. Pick a color to override it.</span>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-red-500">{error}</p>}
      {pickerOpen && (
        <ItemIconPicker
          value={value.icon}
          onClose={() => setPickerOpen(false)}
          onSelect={(icon) => {
            onChange(withItemArt(value, { icon }));
            setPickerOpen(false);
          }}
        />
      )}
    </div>
  );
}

