import { CSSProperties, useEffect, useState } from 'react';
import type { InventoryItem } from '../../types';
import { GameIconSet, getLoadedGameIcons, isHexColor, loadGameIcons } from '../../utils/gameIcons';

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
