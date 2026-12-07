import { CSSProperties, useEffect, useState } from 'react';
import type { InventoryItem } from '../../types';
import { GameIconSet, getLoadedGameIcons, isHexColor, loadGameIcons, normalizeIconOpacity } from '../../utils/gameIcons';
import { hasIconFace, splitFaceParts } from '../../utils/diceFaces';

export function useGameIcons(enabled = true): GameIconSet | null {
  const [icons, setIcons] = useState<GameIconSet | null>(getLoadedGameIcons);
  useEffect(() => {
    if (!enabled || icons) return;
    let cancelled = false;
    loadGameIcons().then((loaded) => {
      if (!cancelled) setIcons(loaded);
    }).catch((error) => console.error('Could not load the icon library', error));
    return () => { cancelled = true; };
  }, [enabled, icons]);
  return icons;
}

export function GameIcon({ name, className = 'h-5 w-5', color }: { name: string; className?: string; color?: string }) {
  const icons = useGameIcons();
  const body = icons?.get(name);
  // Without a color the icon takes the surrounding text color, which follows the theme.
  const style = isHexColor(color) ? { color } : undefined;
  // The markup comes from the bundled icon set and is only looked up by name, never taken from user data.
  return <svg viewBox="0 0 512 512" aria-hidden="true" className={`shrink-0 ${className}`} style={style} dangerouslySetInnerHTML={body ? { __html: body } : undefined} />;
}

/**
 * A large icon faintly drawn behind a widget's content, in the surrounding text color unless `color` is set.
 * The parent must be `relative isolate` (and clip its own corners): the icon sits behind everything else in it.
 */
export function BackgroundIcon({ icon, color, opacity, large = false }: { icon?: string; color?: string; opacity?: number; large?: boolean }) {
  if (!icon) return null;
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 -z-10 flex items-center justify-center ${large ? 'overflow-hidden' : 'p-[6%]'}`}
      style={{ opacity: normalizeIconOpacity(opacity) }}
    >
      {/* Large icons are bigger than the box and cropped by it, so they stay big on wide, short buttons. */}
      <GameIcon name={icon} color={color} className={large ? 'aspect-square h-[170%]' : 'h-full w-full'} />
    </span>
  );
}

/** Text that may contain icon faces (`icon:sword`), with the icons drawn inline and sized to the text. */
export function FaceContent({ text, iconClassName = 'inline-block h-[1.1em] w-[1.1em] align-[-0.2em]' }: { text: string; iconClassName?: string }) {
  if (!hasIconFace(text)) return <>{text}</>;
  return (
    <>
      {splitFaceParts(text).map((part, index) => (
        part.type === 'icon'
          ? <GameIcon key={index} name={part.name} className={iconClassName} />
          : <span key={index}>{part.value}</span>
      ))}
    </>
  );
}

/** The item's uploaded image or library icon, or nothing when it has neither. `fit` sets how an image fills its box. */
export function ItemArt({ item, className = 'h-5 w-5', fit = 'cover' }: {
  item: Pick<InventoryItem, 'image' | 'icon' | 'iconColor'>;
  className?: string;
  fit?: 'cover' | 'contain';
}) {
  if (item.image && item.image.startsWith('data:image/')) {
    return <img src={item.image} alt="" className={`shrink-0 rounded-button border border-theme-border ${fit === 'contain' ? 'object-contain' : 'object-cover'} ${className}`} />;
  }
  if (item.icon) return <GameIcon name={item.icon} className={className} color={item.iconColor} />;
  return null;
}

/**
 * One square's slice of an item's picture. The picture covers the whole `width` × `height` box of the item's shape,
 * so every square of the shape shows its own part of it and holes simply stay empty. Items without a picture
 * show their name instead. Must be placed in a positioned, overflow-hidden square.
 */
export function ShapeSliceArt({ item, cell, width, height, fontSize }: {
  item: Pick<InventoryItem, 'image' | 'icon' | 'iconColor' | 'name'>;
  cell: { x: number; y: number };
  width: number;
  height: number;
  fontSize: string;
}) {
  const box: CSSProperties = {
    position: 'absolute',
    width: `${width * 100}%`,
    height: `${height * 100}%`,
    left: `${-cell.x * 100}%`,
    top: `${-cell.y * 100}%`,
  };
  if (item.image?.startsWith('data:image/')) {
    return <img src={item.image} alt="" draggable={false} className="max-w-none select-none object-cover" style={box} />;
  }
  if (item.icon) {
    return (
      <div className="box-border" style={{ ...box, padding: '9%' }}>
        <GameIcon name={item.icon} className="h-full w-full" color={item.iconColor} />
      </div>
    );
  }
  return (
    <div
      className="box-border flex items-center justify-center p-[5%] text-center font-heading font-bold leading-[1.05] [overflow-wrap:anywhere]"
      style={{ ...box, fontSize }}
    >
      {item.name}
    </div>
  );
}
