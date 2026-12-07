/**
 * Game Icons (https://game-icons.net) by Lorc, Delapouite and contributors, licensed CC BY 3.0.
 * The whole set is a large lazy-loaded chunk, so it is only fetched when an icon is shown or picked.
 */

export const GAME_ICONS_ATTRIBUTION_URL = 'https://game-icons.net';

/** The picture fields shared by everything that can show an icon or an uploaded image. */
export interface ItemArtFields {
  image?: string;
  icon?: string;
  iconColor?: string;
}

/** Icon name -> SVG markup (a single path filled with currentColor) for a 512x512 viewBox. */
export type GameIconSet = ReadonlyMap<string, string>;

interface GameIconsJson {
  icons: Record<string, { body: string }>;
}

const ICON_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

let iconSetPromise: Promise<GameIconSet> | null = null;
let loadedIconSet: GameIconSet | null = null;

export function isGameIconName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && ICON_NAME_PATTERN.test(value);
}

/** The icon set if it has already been loaded, so icons can render without a flash. */
export function getLoadedGameIcons(): GameIconSet | null {
  return loadedIconSet;
}

export function loadGameIcons(): Promise<GameIconSet> {
  if (!iconSetPromise) {
    iconSetPromise = import('@iconify-json/game-icons/icons.json')
      .then((module) => {
        const { icons } = module.default as GameIconsJson;
        loadedIconSet = new Map(Object.entries(icons).map(([name, icon]) => [name, icon.body]));
        return loadedIconSet;
      })
      .catch((error) => {
        iconSetPromise = null;
        throw error;
      });
  }
  return iconSetPromise;
}

export function formatGameIconName(name: string): string {
  return name.replace(/-/g, ' ');
}

/** Icon names containing every word of the query, with names starting with a query word first. */
export function searchGameIconNames(names: Iterable<string>, query: string): string[] {
  const words = query.toLowerCase().split(/[\s-]+/).filter(Boolean);
  const all = Array.from(names);
  if (words.length === 0) return all;
  const matches = all.filter((name) => words.every((word) => name.includes(word)));
  const rank = (name: string) => (words.some((word) => name.startsWith(word) || name.includes(`-${word}`)) ? 0 : 1);
  return matches
    .map((name, index) => ({ name, index, rank: rank(name) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.name);
}

/**
 * Switches an item to a new icon or image, dropping the other kind so only one is ever shown.
 * A chosen icon color stays when the icon is swapped for another icon, and goes away otherwise.
 */
export function withItemArt<T extends ItemArtFields>(item: T, art: { icon?: string; image?: string }): T {
  const { icon: _icon, image: _image, iconColor, ...rest } = item;
  return {
    ...rest,
    ...(art.icon ? { icon: art.icon } : {}),
    ...(art.icon && iconColor ? { iconColor } : {}),
    ...(art.image ? { image: art.image } : {}),
  } as T;
}

const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_PATTERN.test(value);
}

export const DEFAULT_ICON_OPACITY = 0.25;

/** An icon opacity between 5% and 100%, or the default for anything else. */
export function normalizeIconOpacity(value: unknown, fallback = DEFAULT_ICON_OPACITY): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0.05, value)) : fallback;
}

/** Sets the icon color, or goes back to the theme's color when none is given. */
export function withIconColor<T extends ItemArtFields>(item: T, color: string | undefined): T {
  const { iconColor: _iconColor, ...rest } = item;
  return (isHexColor(color) ? { ...rest, iconColor: color.toLowerCase() } : rest) as T;
}

/** Replaces the picture fields of something with exactly the given ones, leaving everything else as it is. */
export function applyItemArt<T extends ItemArtFields>(target: T, art: ItemArtFields): T {
  const { icon: _icon, image: _image, iconColor: _iconColor, ...rest } = target;
  return {
    ...rest,
    ...(art.icon ? { icon: art.icon } : {}),
    ...(art.icon && art.iconColor ? { iconColor: art.iconColor } : {}),
    ...(art.image ? { image: art.image } : {}),
  } as T;
}

/** An icon as a standalone SVG image (for canvases), or undefined while the icon set has not loaded or the icon is unknown. */
export function gameIconToImageDataUrl(icon: string | undefined, color = '#ffffff', padding = 0): string | undefined {
  const body = icon ? loadedIconSet?.get(icon) : undefined;
  if (!body) return undefined;
  const fill = isHexColor(color) ? color : '#ffffff';
  const viewBox = padding > 0 ? `${-padding} ${-padding} ${512 + padding * 2} ${512 + padding * 2}` : '0 0 512 512';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="512" height="512" color="${fill}" fill="${fill}">${body}</svg>`;
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}

/** Converts a computed CSS color such as "rgb(12, 34, 56)" to #rrggbb, for pre-filling a color input. */
export function cssColorToHex(color: string): string | null {
  const match = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/.exec(color.trim());
  if (!match) return isHexColor(color) ? color.toLowerCase() : null;
  return `#${match.slice(1, 4).map((part) => Math.min(255, Number(part)).toString(16).padStart(2, '0')).join('')}`;
}
