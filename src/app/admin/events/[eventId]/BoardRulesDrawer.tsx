'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { useRevealTarget } from '@/components/HashReveal';
import SideDrawer from './tiles/SideDrawer';
import { SaveBarProvider } from './settings/SaveBar';

/**
 * Board & rules: everything about how this board plays, in one drawer on the Board's Edit and Manage
 * modes. Its sections are the ones Settings used to hold (the game mode, how tiles open, standings,
 * worlds, the rulebook, who runs the board), rendered by the page and kept mounted, so a link to one of
 * their settings (`?rules=1`, or a hash such as #reveal) opens the drawer on it.
 */
export default function BoardRulesDrawer({ children }: { children: ReactNode }) {
  const params = useSearchParams();
  const [open, setOpen] = useState(params.get('rules') === '1');
  const bodyRef = useRef<HTMLDivElement>(null);

  // A setting asked for by its anchor: open the drawer when it lives in here (HashReveal then scrolls to it).
  useRevealTarget((id) => {
    const el = document.getElementById(id);
    if (el && bodyRef.current?.contains(el)) setOpen(true);
  });

  // A link to ?rules=1 from this same page (the regions card): open.
  const asked = params.get('rules') === '1';
  const [wasAsked, setWasAsked] = useState(asked);
  if (asked !== wasAsked) {
    setWasAsked(asked);
    if (asked) setOpen(true);
  }

  // Closing drops ?rules=1, so a reload doesn't reopen it.
  useEffect(() => {
    if (open || params.get('rules') !== '1') return;
    const url = new URL(window.location.href);
    url.searchParams.delete('rules');
    window.history.replaceState(null, '', url.pathname + url.search);
  }, [open, params]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-9 items-center rounded-lg border border-card-border bg-card-bg px-3.5 text-sm font-semibold text-foreground transition-colors hover:border-gold/50"
      >
        Board &amp; rules
      </button>
      <SideDrawer
        open={open}
        onClose={() => setOpen(false)}
        wide
        title="Board & rules"
        subtitle="Everything about how this board plays, in one place. Players read the same rules on the Rules tab."
      >
        <div ref={bodyRef}>
          <SaveBarProvider>
            <div className="space-y-10">{children}</div>
          </SaveBarProvider>
        </div>
      </SideDrawer>
    </>
  );
}

/** One part of the drawer, with the heading Settings gave it. */
export function BoardRulesPart({ id, title, blurb, children }: { id: string; title: string; blurb: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-4 space-y-6">
      <header>
        <h3 className="flex items-center gap-2 text-base font-bold">
          <span className="h-4 w-1 rounded-full bg-gold" aria-hidden />
          {title}
        </h3>
        <p className="mt-1 text-[13px] text-text-muted">{blurb}</p>
      </header>
      {children}
    </section>
  );
}
