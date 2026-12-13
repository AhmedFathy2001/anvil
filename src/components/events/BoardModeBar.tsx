'use client';

import type { ReactNode } from 'react';
import ClanLink from '@/components/ClanLink';
import type { BoardModes } from '@/lib/eventStaffTabs';

export type BoardMode = 'view' | 'manage' | 'edit';

const HINT: Record<BoardMode, string> = {
  view: 'The board exactly as a member sees it.',
  manage: 'Open a tile to mark it, check proofs and fix credits.',
  edit: 'Write the tiles. Click one to change it, or add more.',
};

/**
 * The Board tab's mode switch (lib/eventStaffTabs BoardModes): View as a member, Manage, Edit. It sits
 * under the tab bar on each of the three, with the page's own tools after it (`children`).
 *
 * A mode this person can't open is left out, except Edit on a race that hides its tiles from staff:
 * that one stays, locked, and says who can edit, so the board never loses a button without a reason.
 */
export default function BoardModeBar({ modes, active, children }: { modes: BoardModes; active: BoardMode; children?: ReactNode }) {
  const items: { key: BoardMode; label: string; href: string | null }[] = [
    { key: 'view', label: 'View as a member', href: modes.view },
    { key: 'manage', label: 'Manage', href: modes.manage },
    { key: 'edit', label: 'Edit', href: modes.edit },
  ];
  const seg = 'inline-flex min-h-9 items-center gap-1.5 rounded-md px-3.5 text-sm transition-colors';
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
      <div role="group" aria-label="Board mode" className="inline-flex items-stretch gap-1 rounded-lg border border-card-border bg-brown-dark p-1">
        {items.map((m) => {
          if (!m.href) return null;
          const on = m.key === active;
          if (m.key === 'edit' && modes.editLocked) {
            return (
              <span key={m.key} title={modes.editLocked} aria-disabled className={`${seg} cursor-not-allowed text-text-dim`}>
                <Lock />
                Edit
              </span>
            );
          }
          return on ? (
            <span key={m.key} aria-current="page" title={HINT[m.key]} className={`${seg} bg-gold font-semibold text-brown-dark`}>
              {m.label}
            </span>
          ) : (
            <ClanLink key={m.key} prefetch={false} href={m.href} title={HINT[m.key]} className={`${seg} font-medium text-text-muted hover:bg-white/[0.04] hover:text-foreground`}>
              {m.label}
            </ClanLink>
          );
        })}
      </div>
      {children}
    </div>
  );
}

function Lock() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className="h-3.5 w-3.5 fill-none stroke-current" strokeWidth={1.5}>
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}
