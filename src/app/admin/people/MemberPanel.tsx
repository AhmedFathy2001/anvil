'use client';

import type { ReactNode } from 'react';

import SideDrawer from '@/app/admin/events/[eventId]/tiles/SideDrawer';
import type { ActionItem } from '@/components/ActionMenu';
import ClanLink from '@/components/ClanLink';

/**
 * One person from the roster, opened from their name: the facts the table cuts short, their other
 * characters here, and the row's own actions as buttons. The same data and the same actions as the row
 * (ClanRosterClient), so nothing here can disagree with it.
 */
export default function MemberPanel({
  open,
  onClose,
  rsn,
  badges,
  facts,
  notes,
  others,
  onOpenOther,
  profileHref,
  discordId,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  rsn: string;
  badges: ReactNode;
  facts: { label: string; value: ReactNode }[];
  notes: string | null;
  /** Their other characters in this clan. */
  others: { id: number; rsn: string; note: string }[];
  onOpenOther: (id: number) => void;
  /** Their page in this clan, or null once they have left. */
  profileHref: string | null;
  discordId: string | null;
  actions: ActionItem[];
}) {
  const link = 'inline-flex min-h-10 items-center rounded-lg border border-card-border px-3 text-sm hover:border-gold/40 hover:text-gold';
  return (
    <SideDrawer open={open} onClose={onClose} title={rsn} narrow>
      <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">{badges}</div>
        {(profileHref || discordId) && (
          <div className="flex flex-wrap gap-2">
            {profileHref && (
              <ClanLink href={profileHref} className={link}>
                Open their page
              </ClanLink>
            )}
            {discordId && (
              <a href={`https://discord.com/users/${discordId}`} target="_blank" rel="noreferrer" className={link}>
                Message on Discord
              </a>
            )}
          </div>
        )}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          {facts.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-text-muted">{f.label}</dt>
              <dd className="min-w-0 break-words">{f.value}</dd>
            </div>
          ))}
        </dl>
        {notes && (
          <div className="text-sm">
            <p className="mb-1 text-text-muted">Staff note</p>
            <p className="whitespace-pre-wrap break-words">{notes}</p>
          </div>
        )}
        {others.length > 0 && (
          <div>
            <p className="mb-1.5 text-sm text-text-muted">Their other characters here</p>
            <ul className="divide-y divide-card-border/50 rounded-lg border border-card-border">
              {others.map((o) => (
                <li key={o.id}>
                  <button type="button" onClick={() => onOpenOther(o.id)} className="flex min-h-10 w-full items-center justify-between gap-3 px-3 text-left text-sm hover:text-gold">
                    <span className="min-w-0 truncate">{o.rsn}</span>
                    <span className="shrink-0 text-xs text-text-muted">{o.note}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {actions.length > 0 && (
          <div className="flex flex-col gap-1.5 border-t border-card-border pt-4">
            {actions.map((a) => (
              <button
                key={a.label}
                type="button"
                disabled={a.disabled}
                onClick={() => {
                  onClose();
                  a.onClick();
                }}
                className={`min-h-10 rounded-lg border px-3 py-1.5 text-left text-sm disabled:opacity-50 ${
                  a.variant === 'danger' ? 'border-red-500/30 text-red-400 hover:bg-red-500/10' : 'border-card-border hover:border-gold/40 hover:text-gold'
                }`}
              >
                {a.label}
                {(a.disabledReason ?? a.title) && <span className="block text-xs text-text-muted">{a.disabledReason ?? a.title}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    </SideDrawer>
  );
}
