'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { isTopModal } from '@/hooks/useModalA11y';

/**
 * A right-hand drawer for the tile page's reference material (board balance, change history).
 *
 * Its content stays MOUNTED while closed (only hidden): the balance read keeps fetching as tiles
 * change so the header chip can say how many warnings there are without opening anything, and the
 * history keeps what it loaded. That is why this is not DialogFrame, whose hooks run on mount:
 * Escape, the focus move and the scroll hold are wired here to `open` instead.
 */
export default function SideDrawer({
  open,
  onClose,
  title,
  subtitle,
  wide = false,
  narrow = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  /** Room for settings cards (label column beside the controls). */
  wide?: boolean;
  /** A short form (the Coffer page's record / correct / settings). */
  narrow?: boolean;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const before = document.activeElement as HTMLElement | null;
    const overflowBefore = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel?.focus();
    function onKey(e: KeyboardEvent) {
      // A confirm opened from inside the drawer owns Escape while it is up.
      if (e.key === 'Escape' && isTopModal(panel ?? document.body)) closeRef.current();
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflowBefore;
      before?.focus?.();
    };
  }, [open]);

  return (
    // `hidden` as an attribute too: HashReveal waits out anything under [hidden] before it scrolls to it.
    <div hidden={!open} className={open ? 'fixed inset-0 z-50 flex justify-end bg-black/60' : 'hidden'} onClick={onClose} aria-hidden={!open}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`flex h-full w-full ${wide ? 'max-w-4xl' : narrow ? 'max-w-md' : 'max-w-2xl'} flex-col border-l border-card-border bg-card-bg shadow-2xl shadow-black/60 focus:outline-none`}
      >
        <div className="flex items-start gap-3 border-b border-card-border px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <span className="h-5 w-1 rounded-full bg-gold" />
              {title}
            </h2>
            {subtitle && <p className="mt-1 text-xs text-text-muted">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-card-border text-text-muted transition-colors hover:border-gold/50 hover:text-foreground"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
              <path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
