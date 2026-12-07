import { useEffect, useRef, useState } from 'react';
import { cssColorToHex, normalizeIconOpacity } from '../../utils/gameIcons';
import { SearchIcon, TrashIcon } from '../icons';
import { GameIcon } from '../widgets/ItemArt';
import { ItemIconPicker } from '../widgets/ItemIconPicker';

interface GameIconFieldProps {
  label: string;
  icon?: string;
  color?: string;
  opacity?: number;
  /** Shows an opacity slider, for icons drawn behind other content. */
  showOpacity?: boolean;
  /** Shows a color picker; without one the icon follows the theme's text color. */
  showColor?: boolean;
  onIconChange: (icon: string | undefined) => void;
  onColorChange?: (color: string | undefined) => void;
  onOpacityChange?: (opacity: number) => void;
}

/** Chooses a Game Icons icon and, optionally, its color and opacity. */
export function GameIconField({
  label,
  icon,
  color,
  opacity,
  showOpacity = false,
  showColor = true,
  onIconChange,
  onColorChange,
  onOpacityChange,
}: GameIconFieldProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const previewRef = useRef<HTMLSpanElement>(null);
  const [themeColor, setThemeColor] = useState('#000000');
  const opacityPercent = Math.round(normalizeIconOpacity(opacity) * 100);

  // The theme's text color, shown in the color picker while the icon follows the theme.
  useEffect(() => {
    if (!previewRef.current) return;
    setThemeColor(cssColorToHex(getComputedStyle(previewRef.current).color) ?? '#000000');
  }, [icon]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-theme-ink">{label}</span>
        {icon && (
          <span ref={previewRef} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-button border border-theme-border bg-theme-paper p-1 text-theme-ink">
            <GameIcon name={icon} color={color} className="h-full w-full" />
          </span>
        )}
        <button type="button" onClick={() => setPickerOpen(true)} className="widget-control flex items-center gap-1.5 px-2.5 py-1.5 text-xs">
          <SearchIcon className="h-3.5 w-3.5" />
          {icon ? 'Change icon' : 'Choose icon'}
        </button>
        {icon && (
          <button type="button" onClick={() => onIconChange(undefined)} className="widget-control flex items-center gap-1 px-2.5 py-1.5 text-xs">
            <TrashIcon className="h-3.5 w-3.5" />
            Remove
          </button>
        )}
      </div>
      {icon && showColor && onColorChange && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs">
            <span className="font-semibold">Color</span>
            <input
              type="color"
              aria-label={`${label} color`}
              value={color ?? themeColor}
              onChange={(event) => onColorChange(event.target.value)}
              className="h-7 w-10 cursor-pointer rounded-button border border-theme-border bg-theme-paper p-0.5"
            />
          </label>
          {color ? (
            <button type="button" onClick={() => onColorChange(undefined)} className="widget-control px-2.5 py-1.5 text-xs">Use theme color</button>
          ) : (
            <span className="text-[11px] text-theme-muted">Follows the theme. Pick a color to override it.</span>
          )}
        </div>
      )}
      {icon && showOpacity && onOpacityChange && (
        <label className="flex items-center gap-2 text-xs">
          <span className="font-semibold">Opacity</span>
          <input
            type="range"
            min={5}
            max={100}
            step={5}
            value={opacityPercent}
            aria-label={`${label} opacity`}
            onChange={(event) => onOpacityChange(Number(event.target.value) / 100)}
            className="min-w-0 flex-1 accent-theme-accent"
          />
          <output className="w-9 text-right tabular-nums">{opacityPercent}%</output>
        </label>
      )}
      {pickerOpen && (
        <ItemIconPicker
          value={icon}
          onClose={() => setPickerOpen(false)}
          onClear={() => {
            onIconChange(undefined);
            setPickerOpen(false);
          }}
          onSelect={(next) => {
            onIconChange(next);
            setPickerOpen(false);
          }}
        />
      )}
    </div>
  );
}
