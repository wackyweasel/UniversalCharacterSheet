import type { CSSProperties } from 'react';
import { ACTION_ICON_PATHS, isActionIconKey } from '../../utils/actions';

interface ActionIconProps {
  icon?: string;
  color?: string;
  size: number;
  /** A spent action is drawn as a faded outline. */
  used?: boolean;
  className?: string;
}

export function ActionIcon({ icon, color, size, used = false, className }: ActionIconProps) {
  const tint = color || 'var(--color-accent)';
  const key = isActionIconKey(icon) ? icon : icon?.trim() ? null : 'circle';

  if (key) {
    return (
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        className={className}
        aria-hidden="true"
        style={{ color: tint, transition: 'opacity 150ms ease, filter 150ms ease', filter: used ? undefined : 'drop-shadow(0 1px 1px rgba(0,0,0,0.25))' } as CSSProperties}
      >
        <path
          d={ACTION_ICON_PATHS[key]}
          fill="currentColor"
          fillOpacity={used ? 0.1 : 1}
          stroke="currentColor"
          strokeOpacity={used ? 0.55 : 0.9}
          strokeWidth={used ? 1.4 : 1}
          strokeLinejoin="round"
          strokeDasharray={used ? '2.5 2' : undefined}
        />
      </svg>
    );
  }

  // Any other value is shown as typed, usually an emoji.
  return (
    <span
      className={className}
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        fontSize: Math.round(size * 0.78),
        lineHeight: 1,
        opacity: used ? 0.28 : 1,
        filter: used ? 'grayscale(1)' : undefined,
        transition: 'opacity 150ms ease, filter 150ms ease',
      }}
    >
      {icon!.trim().slice(0, 4)}
    </span>
  );
}
