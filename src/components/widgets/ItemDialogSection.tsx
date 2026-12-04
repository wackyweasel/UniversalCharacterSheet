import { useId, type ReactNode } from 'react';
import { ChevronDownIcon } from '../icons';

interface ItemDialogSectionProps {
  title: ReactNode;
  /** One line explaining what the section is for. Shown while it is closed, so it can be discovered without opening it. */
  description?: string;
  /** A short value shown next to the title, such as a count. */
  badge?: ReactNode;
  badgeTone?: 'default' | 'warning';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * "disclosure" shows or hides content that always exists, so it stays mounted while closed.
   * "switch" turns an optional part of the item on or off; its content only exists while it is on.
   */
  mode?: 'disclosure' | 'switch';
  switchLabel?: string;
  children: ReactNode;
}

const headerClass = 'flex w-full items-center gap-2 px-3 py-2 text-left';

/** A titled card in the item dialog that opens to reveal its content. */
export function ItemDialogSection({
  title,
  description,
  badge,
  badgeTone = 'default',
  open,
  onOpenChange,
  mode = 'disclosure',
  switchLabel,
  children,
}: ItemDialogSectionProps) {
  const contentId = useId();
  const heading = (
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-2 font-heading text-xs font-bold">
        {title}
        {badge !== undefined && badge !== null && (
          <span className={`rounded-full border px-1.5 text-[10px] font-semibold leading-4 ${badgeTone === 'warning' ? 'border-red-500/60 text-red-500' : 'border-theme-border text-theme-muted'}`}>
            {badge}
          </span>
        )}
      </span>
      {description && !open && (
        <span className="mt-0.5 block text-[11px] font-normal leading-4 text-theme-muted">{description}</span>
      )}
    </span>
  );

  return (
    <section className="rounded-theme border border-theme-border bg-[color-mix(in_srgb,var(--color-paper)_72%,var(--color-background))]">
      {mode === 'switch' ? (
        <label className={`${headerClass} cursor-pointer`}>
          {heading}
          <input
            type="checkbox"
            checked={open}
            aria-label={switchLabel}
            onChange={(event) => onOpenChange(event.target.checked)}
            className="h-4 w-4 shrink-0 accent-theme-accent"
          />
        </label>
      ) : (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => onOpenChange(!open)}
          className={`${headerClass} hover:bg-[color-mix(in_srgb,var(--color-accent)_12%,transparent)]`}
        >
          {heading}
          <ChevronDownIcon className={`h-4 w-4 shrink-0 text-theme-muted transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      )}
      {mode === 'switch' ? (
        open && <div id={contentId} className="space-y-2.5         border-t border-theme-border-soft px-3 py-2.5">{children}</div>
      ) : (
                <div id={contentId} hidden={!open} className="space-y-2.5 border-t border-theme-border-soft px-3 py-2.5">{children}</div>
      )}
    </section>
  );
}
