import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const VIEWPORT_PADDING = 8;
const MENU_WIDTH = 200;

export interface ActionContextMenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
}

interface ActionContextMenuProps {
  x: number;
  y: number;
  items: ActionContextMenuItem[];
  onClose: () => void;
}

export default function ActionContextMenu({ x, y, items, onClose }: ActionContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const rect = menuRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({
      left: Math.max(VIEWPORT_PADDING, Math.min(x, window.innerWidth - rect.width - VIEWPORT_PADDING)),
      top: Math.max(VIEWPORT_PADDING, Math.min(y, window.innerHeight - rect.height - VIEWPORT_PADDING)),
    });
  }, [x, y]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      data-touch-camera-ignore="true"
      className="fixed z-[10003] rounded-theme border-[length:var(--border-width)] border-theme-border bg-theme-paper p-1 shadow-theme font-body"
      style={{
        left: position?.left ?? x,
        top: position?.top ?? y,
        width: MENU_WIDTH,
        visibility: position ? 'visible' : 'hidden',
      }}
      onContextMenu={(event) => event.preventDefault()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          className="block w-full truncate rounded-button px-2.5 py-1.5 text-left text-sm text-theme-ink transition-colors hover:bg-theme-accent hover:text-theme-paper disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-theme-ink"
          onClick={() => {
            onClose();
            item.onSelect();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
