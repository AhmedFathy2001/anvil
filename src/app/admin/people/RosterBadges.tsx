'use client';

import { WIKI_ASSET_PREFIX } from '@/lib/assetUrls';
import { rankIconFile } from '@/lib/liveChatLook';
import type { RosterMember } from '@/lib/manageRoster';
import { ACTIVE_DAYS, agoLabel, daysSince, type Seen } from '@/lib/rosterActivity';

// The small pieces a roster row and the details panel share.

/**
 * A way to actually reach this person.
 *
 * `effectiveDiscordId` has been on every roster row since the column was added and was rendered
 * nowhere — so the one screen listing everybody in the clan could tell you their rank, their status
 * and when they last played, and gave you no way to say anything to them. The id is the durable
 * handle (a username can change; a snowflake cannot), and discord.com/users/<id> opens a profile you
 * can message.
 */
export function DiscordLink({ id, rsn }: { id: string | null | undefined; rsn: string }) {
  if (!id) return null;
  return (
    <a
      href={`https://discord.com/users/${id}`}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
      title={`Message ${rsn} on Discord`}
      aria-label={`Message ${rsn} on Discord`}
      className="text-text-dim transition-colors hover:text-gold"
    >
      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d="M20.317 4.369a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.249a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.036A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.009c.12.099.246.198.373.292a.077.077 0 0 1-.006.127c-.598.349-1.22.645-1.873.891a.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.056c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.029ZM8.02 15.331c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.418 2.157-2.418 1.21 0 2.176 1.095 2.157 2.418 0 1.334-.956 2.419-2.157 2.419Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.418 2.157-2.418 1.21 0 2.176 1.095 2.157 2.418 0 1.334-.946 2.419-2.157 2.419Z" />
      </svg>
    </a>
  );
}

export function AccountBadge({ m }: { m: RosterMember }) {
  return m.userId ? (
    <span
      className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-accent-green/15 text-accent-green-light"
      title="Has a site account — this person has signed in with Discord."
    >
      Account
    </span>
  ) : (
    <span
      className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-brown-light text-text-muted"
      title="Roster entry only — no site login yet (synced from the clan or added by hand)."
    >
      Roster only
    </span>
  );
}

export function StatusBadge({ m }: { m: RosterMember }) {
  if (m.leftAt) {
    return (
      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-text-muted/15 text-text-muted">
        Left
      </span>
    );
  }
  if (m.isGuest) {
    return (
      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-400">
        Guest
      </span>
    );
  }
  return (
    <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-accent-green/15 text-accent-green-light">
      Member
    </span>
  );
}

const NEVER_SEEN_HINT =
  'No plugin push and no hiscores change seen from any of their characters here. An unranked or banned account, or a name change, can cause this, so check before removing them.';

/**
 * How long ago, as exact days, with the date on hover. `played` is the general signal (plugin or
 * hiscores) and says which; the plugin time says only when the plugin last pushed. Either names the
 * character it came from when that is another of the person's characters.
 */
export function SeenCell({ seen, rsn, now, kind }: { seen: Seen; rsn: string; now: number; kind: 'played' | 'plugin' }) {
  const days = daysSince(seen.at, now);
  if (days === null) {
    return kind === 'played' ? (
      <span className="text-yellow-400/80 underline decoration-dotted" title={NEVER_SEEN_HINT}>
        Never seen
      </span>
    ) : (
      <span className="text-text-muted/50" title="No plugin push from any of their characters here.">
        Never
      </span>
    );
  }
  const tone = days >= 30 ? 'bg-accent-red' : days >= ACTIVE_DAYS ? 'bg-yellow-500' : 'bg-accent-green';
  const other = seen.rsn && seen.rsn !== rsn ? seen.rsn : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-text-muted tabular-nums" title={new Date(seen.at!).toLocaleString()}>
      <span className={`w-1.5 h-1.5 rounded-full ${tone}`} />
      <span className="text-foreground/90">{agoLabel(days)}</span>
      {kind === 'played' && seen.source && <span className="text-[10px] text-text-muted/60">{seen.source}</span>}
      {other && <span className="text-[10px] text-text-muted/60">on {other}</span>}
    </span>
  );
}

export function PendingRoleBadge({ m }: { m: RosterMember }) {
  if (!m.pendingRole) return null;
  return (
    <span
      className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
        m.pendingRole === 'admin' ? 'bg-gold/15 text-gold' : 'bg-blue-500/15 text-blue-400'
      }`}
      title={
        m.userId
          ? m.provisional
            ? `Will be granted ${m.pendingRole} once a mod approves their verification`
            : `Pending — will apply on next role sync`
          : `Will be granted ${m.pendingRole} when this RSN is claimed via Discord + verified`
      }
    >
      → {m.pendingRole}
      {!m.userId ? ' (awaiting claim)' : m.provisional ? ' (awaiting mod approval)' : ' (pending)'}
    </span>
  );
}

/** A rank as the game shows it: its icon, where it is one of the game's own titles, and its name. */
export function RankChip({ rank }: { rank: string | null }) {
  if (!rank) return null;
  const icon = rankIconFile(rank);
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-card-border px-2 py-0.5 text-[13px]">
      {/* eslint-disable-next-line @next/next/no-img-element -- a 13px game sprite, served by the wiki proxy */}
      {icon && <img src={`${WIKI_ASSET_PREFIX}${icon}`} alt="" width={13} height={13} loading="lazy" className="shrink-0 object-contain" />}
      <span className="truncate capitalize">{rank}</span>
    </span>
  );
}
