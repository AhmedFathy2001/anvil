'use client';

import { useState, useEffect, useMemo } from 'react';
import Select from '@/components/Select';
import PathChip from '@/components/PathChip';
import type { JoinPath } from '@/lib/characterState';
import Input from '@/components/Input';
import ActionMenu, { type ActionItem } from '@/components/ActionMenu';
import { clanFetch } from '@/lib/clanFetch';
import ClanLink from '@/components/ClanLink';
import Checkbox from '@/components/Checkbox';
import { useDialog } from '@/components/Confirm';
import { useGuardedClose } from '@/components/UnsavedChanges';
import GuideLink from '@/components/GuideLink';
import { ROLE_BLURB } from '@/lib/clanRoles';
import type { ClanReportView } from '@/lib/characterReports';
import {
  ACTIVE_DAYS,
  INACTIVITY_KEYS,
  INACTIVITY_LABEL,
  activityCsv,
  agoLabel,
  daysSince,
  inactivityCounts,
  joinedMs,
  matchesInactivity,
  memberActivity,
  namesText,
  discordText,
  parseInactivity,
  seenSortKey,
  type InactivityKey,
  type MemberActivity,
  type Seen,
} from '@/lib/rosterActivity';

import AnvilReportStatus from './AnvilReportStatus';
import MemberPanel from './MemberPanel';

/**
 * A way to actually reach this person.
 *
 * `effectiveDiscordId` has been on every roster row since the column was added and was rendered
 * nowhere — so the one screen listing everybody in the clan could tell you their rank, their status
 * and when they last played, and gave you no way to say anything to them. The id is the durable
 * handle (a username can change; a snowflake cannot), and discord.com/users/<id> opens a profile you
 * can message.
 */
function DiscordLink({ id, rsn }: { id: string | null | undefined; rsn: string }) {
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

interface ClanMember {
  id: number;
  rsn: string;
  rsnNormalized: string;
  discordId: string | null;
  rank: string | null;
  isGuest: number;
  source: 'roster' | 'admin' | 'application';
  joinedAt: string;
  leftAt: string | null;
  lastSeenInClan: string | null;
  // Only ever written by the plugin's stat push, which happens while the member is in game — so
  // unlike lastSeenInClan this really does mean "played". Null for anyone without the plugin.
  liveStatsAt: string | null;
  notes: string | null;
  userId: number | null;
  // 1 = this account is the person's primary (main). Only meaningful when userId is set (a person
  // with one or more linked accounts).
  isPrimary: number;
  userBanned?: boolean;
  // Live site role of the linked account ('admin' | 'treasurer' | 'moderator' | 'editor' |
  // 'member'), null when the RSN has no site login yet. Drives the role filter.
  userRole?: string | null;
  // Authoritative Discord id for the member (users.discordId beats the legacy column).
  effectiveDiscordId?: string | null;
  provisional: number;
  pendingRole: PendingRole | null;
  /** The newest report this clan sent Anvil about the character, and where it stands. */
  anvilReport?: ClanReportView | null;
  /** How the character came in: plugin, XP check, awaiting a staff vouch, or vouched (PathChip). */
  path?: JoinPath | null;
  /** When the hiscores sweep last saw their stats move — play the plugin may not have seen. */
  statsChangedAt?: string | null;
  /** When the sweep last saw gains the plugin had not pushed: mobile, another client, plugin off. */
  unseenPlayAt?: string | null;
  /** A guest whose owner also has a member account here: somebody's alt. */
  memberAlt?: boolean;
  /** The person who owns the character; their other characters here share one last-played time. */
  playerId?: number | null;
  /** When they joined the clan in game ('YYYY-MM-DD'), from the roster sync. */
  ingameJoinedOn?: string | null;
}

/** The later of two timestamps (either may be missing), as ms. */
const latestMs = (...at: (string | null | undefined)[]) => Math.max(...at.map((a) => (a ? Date.parse(a) : NaN)).filter(Number.isFinite), -Infinity);

/** How they've been playing lately (14 days): with the plugin, without it, or both. Null = no evidence. */
type PluginUse = 'plugin' | 'both' | 'without' | 'stopped' | null;
const RECENT_MS = 14 * 86_400_000;
function pluginUse(m: Pick<ClanMember, 'liveStatsAt' | 'statsChangedAt' | 'unseenPlayAt'>, now: number): PluginUse {
  const push = m.liveStatsAt ? Date.parse(m.liveStatsAt) : NaN;
  const away = latestMs(m.unseenPlayAt, m.liveStatsAt ? null : m.statsChangedAt);
  const pushedLately = Number.isFinite(push) && now - push < RECENT_MS;
  const awayLately = Number.isFinite(away) && now - away < RECENT_MS;
  if (pushedLately) return awayLately ? 'both' : 'plugin';
  if (awayLately) return Number.isFinite(push) ? 'stopped' : 'without';
  return null;
}
const PLUGIN_USE_LABEL: Record<Exclude<PluginUse, null>, string> = {
  plugin: 'Plays with the plugin',
  both: 'Plugin + elsewhere (mobile?)',
  without: 'Plays, never had the plugin',
  stopped: 'Stopped using the plugin',
};

// Staff roles that can be pre-assigned to a roster member (applied when they verify). Mirrors the
// Users page staff roles so both "Set role" surfaces offer the same tiers. 'none' clears it.
type PendingRole = 'admin' | 'moderator' | 'editor' | 'treasurer';
type PendingRoleValue = PendingRole | 'none';

type FilterMode = 'active' | 'review' | 'vouch' | 'guests' | 'left' | 'linked' | 'unlinked' | 'all';

// Site roles a member can hold (or be queued for). 'staff' is the catch-all — anything above a
// plain member — because "show me everyone with power" is the question staff actually ask.
const ROLE_FILTERS = [
  { value: 'staff', label: 'Any staff' },
  { value: 'admin', label: 'Admin' },
  { value: 'treasurer', label: 'Treasurer' },
  { value: 'moderator', label: 'Moderator' },
  { value: 'editor', label: 'Editor' },
  { value: 'member', label: 'Member (no staff role)' },
  { value: 'none', label: 'No site account' },
] as const;
type RoleFilter = (typeof ROLE_FILTERS)[number]['value'] | 'any';

// Owner included: the set once stopped at admin, so the clan's owner fell out of the Staff filter and
// the staff count, and landed under Members instead.
const STAFF_ROLES = new Set(['owner', 'admin', 'treasurer', 'moderator', 'editor']);

// A member matches a role filter on either their LIVE role or a queued (pending) one — a pre-assigned
// admin is who you're looking for when you filter by admin, even before they've claimed their RSN.
function matchesRole(m: ClanMember, filter: RoleFilter): boolean {
  if (filter === 'any') return true;
  const live = m.userRole ?? null;
  const pending = m.pendingRole ?? null;
  if (filter === 'none') return !m.userId;
  if (filter === 'staff') return STAFF_ROLES.has(live || '') || STAFF_ROLES.has(pending || '');
  if (filter === 'member') return !!m.userId && !STAFF_ROLES.has(live || '') && !pending;
  return live === filter || pending === filter;
}

// How a member landed on the roster — friendlier than the raw source keys.
const SOURCE_LABEL: Record<string, string> = {
  admin: 'Added manually',
  application: 'Applied or self-reported',
  roster: 'Clan sync',
};

// Shared badges — used by BOTH the desktop table and the mobile card list so the two
// stay in lockstep. Kept at module scope (pure, member-only) to avoid remount churn.
/**
 * Who is on the roster, as one bar.
 *
 * "135 members · 45 guests · 69 departed" was three numbers with no relationship to each other.
 * The same figures as proportions of one bar show the shape of the clan at a glance — and every
 * segment is the filter for itself.
 */
function Composition({
  counts,
  onPick,
}: {
  counts: {
    active: number;
    guests: number;
    left: number;
    linked: number;
    unlinked: number;
    review: number;
    quiet: number;
    staff: number;
    noPluginData: number;
    total: number;
  };
  onPick: (f: FilterMode) => void;
}) {
  const segments: { key: FilterMode; label: string; count: number; bar: string; dot: string }[] = [
    { key: 'active', label: 'Members', count: counts.active, bar: 'bg-accent-green', dot: 'bg-accent-green' },
    { key: 'guests', label: 'Guests', count: counts.guests, bar: 'bg-blue-500', dot: 'bg-blue-500' },
    { key: 'left', label: 'Departed', count: counts.left, bar: 'bg-card-border', dot: 'bg-card-border' },
  ];
  const total = segments.reduce((n, s) => n + s.count, 0);

  return (
    <div className="border border-card-border rounded-xl bg-card-bg px-4 py-3 mb-4 grid gap-4 sm:grid-cols-[1fr_auto] sm:items-center">
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-[0.18em] text-text-muted/70">
          Who is on the roster
        </div>
        <div className="flex gap-0.5 h-2.5 rounded-full overflow-hidden mt-2 bg-brown-dark">
          {total === 0 ? (
            <span className="flex-1 bg-brown-light" />
          ) : (
            segments
              .filter((s) => s.count > 0)
              .map((s) => (
                <button
                  key={s.key}
                  onClick={() => onPick(s.key)}
                  title={`${s.label}: ${s.count}`}
                  aria-label={`Show ${s.label}`}
                  style={{ width: `${(s.count / total) * 100}%` }}
                  className={`${s.bar} hover:brightness-125 transition-[filter]`}
                />
              ))
          )}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[11px] text-text-muted">
          {segments.map((s) => (
            <button
              key={s.key}
              onClick={() => onPick(s.key)}
              className="inline-flex items-center gap-1.5 hover:text-foreground transition-colors"
            >
              <span className={`w-2 h-2 rounded-sm ${s.dot}`} />
              {s.label}
              <span className="tabular-nums text-foreground font-semibold">{s.count}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col items-start sm:items-end gap-1.5">
        {counts.review > 0 && (
          /* Points at the QUEUE rather than filtering this table: the decisions live there. */
          <ClanLink
            href="/admin/people/joining"
            className="text-xs px-2.5 py-1 rounded-full bg-yellow-500/15 text-yellow-400 border border-yellow-500/30 hover:bg-yellow-500/25 transition-colors whitespace-nowrap"
          >
            {counts.review} {counts.review === 1 ? 'newcomer' : 'newcomers'} to review
          </ClanLink>
        )}
        <span className="text-[11px] text-text-muted tabular-nums">
          {counts.linked} linked, {counts.quiet} quiet {ACTIVE_DAYS}+ days, {counts.noPluginData} never seen
        </span>
      </div>
    </div>
  );
}

function AccountBadge({ m }: { m: ClanMember }) {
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

function StatusBadge({ m }: { m: ClanMember }) {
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
function SeenCell({ seen, rsn, now, kind }: { seen: Seen; rsn: string; now: number; kind: 'played' | 'plugin' }) {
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

/** "joined 3 days ago", in gold while they are newer than the shortest quiet chip. */
function JoinedLine({ at, now }: { at: number | null; now: number }) {
  const days = daysSince(at, now);
  if (days === null) return null;
  return (
    <div className={`text-[10px] ${days < ACTIVE_DAYS * 2 ? 'text-gold' : 'text-text-muted/60'}`} title={new Date(at!).toLocaleDateString()}>
      joined {agoLabel(days)}
    </div>
  );
}

/** A column head that sorts the table: click for ascending (last played: newest first), again to flip, a third time to reset. */
function SortHead<K extends string>({ label, k, sort, onSort }: { label: string; k: K; sort: { key: string; dir: 1 | -1 } | null; onSort: (k: K) => void }) {
  const on = sort?.key === k;
  return (
    <th className="px-4 py-3 font-medium" aria-sort={on ? (sort!.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => onSort(k)} className={`inline-flex items-center gap-1 hover:text-foreground ${on ? 'text-gold' : ''}`}>
        {label}
        <span aria-hidden className="text-[10px]">{on ? (sort!.dir === 1 ? '▲' : '▼') : '↕'}</span>
      </button>
    </th>
  );
}

function PendingRoleBadge({ m }: { m: ClanMember }) {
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

/** Roster rows drawn at a time. */
const ROSTER_CHUNK = 50;

// Guests (and members who already left) aren't on the clan list, so a cleanup never lists them:
// every Last played option but "Anyone" counts and shows members only.
const inCleanup = (m: ClanMember) => !m.isGuest && !m.leftAt;

export default function ClanRosterClient({ isAdmin, canGrantAdmin = false }: { isAdmin: boolean; canGrantAdmin?: boolean }) {
  // One reading of the clock for the page's lifetime, so "6d ago" and the Idle view can never
  // disagree with each other across a re-render.
  const [nowMs] = useState(() => Date.now());
  const [members, setMembers] = useState<ClanMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterMode>('active');
  // Secondary filters, applied on top of the status chips: in-game rank + site role.
  const [rankFilter, setRankFilter] = useState<string>('any');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('any');
  // Inside Guests: who has an Anvil account, and who is a member's alt (kept when the rest go).
  const [guestSub, setGuestSub] = useState<'all' | 'account' | 'noaccount' | 'alt' | 'notalt'>('all');
  const [useFilter, setUseFilter] = useState<'any' | Exclude<PluginUse, null> | 'none'>('any');
  // Click a column head to sort by it; again to flip. Null = the roster's own order (newest first).
  // The two time columns sort oldest first on the first click: that is the cleanup view.
  const [sort, setSort] = useState<{ key: 'rsn' | 'rank' | 'status' | 'source' | 'played' | 'plugin'; dir: 1 | -1 } | null>(null);
  const sortBy = (key: NonNullable<typeof sort>['key']) =>
    setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }));
  // How long since they last played (plugin or hiscores), as chips. `?inactive=30` opens on one.
  const [inactive, setInactive] = useState<InactivityKey>('any');
  const pickInactive = (k: InactivityKey) => {
    setInactive(k);
    // A quiet chip is a cleanup: longest quiet first, unless a sort was already picked.
    if (k !== 'any' && k !== 'active') setSort((s) => s ?? { key: 'played', dir: 1 });
    try {
      const url = new URL(window.location.href);
      if (k === 'any') url.searchParams.delete('inactive');
      else url.searchParams.set('inactive', k);
      window.history.replaceState(window.history.state, '', url);
    } catch {
      // The URL is a convenience; the chip still applies.
    }
  };

  // Bulk selection — ids only, so a refetch keeps whatever is still on screen selected.
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkAction, setBulkAction] = useState<string>('');
  const [bulkRole, setBulkRole] = useState<PendingRoleValue>('moderator');
  const [bulkBusy, setBulkBusy] = useState(false);
  const { confirm, ask, notify } = useDialog();
  const [bulkNotice, setBulkNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // The person whose panel is open, by seat id, so a refetch shows their fresh row.
  const [openId, setOpenId] = useState<number | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [addRsn, setAddRsn] = useState('');
  const [addDiscord, setAddDiscord] = useState('');
  const [addRank, setAddRank] = useState('');
  const [addIsGuest, setAddIsGuest] = useState(false);
  const [addError, setAddError] = useState('');
  const [adding, setAdding] = useState(false);

  const [roleTarget, setRoleTarget] = useState<ClanMember | null>(null);
  const [roleValue, setRoleValue] = useState<PendingRoleValue>('none');
  const [roleSaving, setRoleSaving] = useState(false);
  const [roleError, setRoleError] = useState('');
  const [roleNotice, setRoleNotice] = useState<string | null>(null);

  // Whether anyone has proved this clan is the in-game clan it names. An unverified clan cannot sync
  // its roster, and finding that out from a 403 in the plugin is a poor way to learn it.

  const [renameTarget, setRenameTarget] = useState<ClanMember | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const closeRename = useGuardedClose(
    renameTarget !== null && renameValue.trim() !== '' && renameValue.trim() !== renameTarget.rsn.trim(),
    () => setRenameTarget(null),
  );
  const [renameSaving, setRenameSaving] = useState(false);
  const [renameError, setRenameError] = useState('');

  async function fetchAll() {
    setLoading(true);
    const [mRes] = await Promise.all([
      clanFetch('/api/admin/clan'),
    ]);
    if (mRes.ok) setMembers(await mRes.json());
    setLoading(false);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot mount fetch
    fetchAll();
    // Read after mount, not during render, so the server and client draw the same first frame.
    const fromUrl = parseInactivity(new URLSearchParams(window.location.search).get('inactive'));
    if (fromUrl !== 'any') {
      setInactive(fromUrl);
      if (fromUrl !== 'active') setSort((s) => s ?? { key: 'played', dir: 1 });
    }
  }, []);

  // Last played and last on plugin per row: the newest across the person's characters on this roster.
  const activity = useMemo(() => memberActivity(members), [members]);
  const opened = openId != null ? members.find((m) => m.id === openId) ?? null : null;
  const activityOf = (m: ClanMember): MemberActivity => activity.get(m.id) ?? { lastPlayed: { at: null, rsn: null, source: null }, lastPlugin: { at: null, rsn: null, source: null } };

  // Everything but the last-played chips, so each chip can count what it would show.
  const base = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      if (filter === 'active' && (m.leftAt || m.isGuest)) return false;
      // Everyone the plugin reported but no mod has confirmed yet — the queue this page exists
      // to clear, previously only reachable from another route entirely.
      if (filter === 'review' && (m.leftAt || !m.provisional)) return false;
      if (filter === 'vouch' && (m.leftAt || m.path !== 'manual')) return false;
      if (filter === 'guests' && (!m.isGuest || m.leftAt)) return false;
      if (filter === 'left' && !m.leftAt) return false;
      // linked/unlinked cut across the current roster (exclude left members) by whether the RSN
      // has a site account (userId).
      if (filter === 'linked' && (m.leftAt || !m.userId)) return false;
      if (filter === 'unlinked' && (m.leftAt || m.userId)) return false;
      if (q && !m.rsn.toLowerCase().includes(q) && !(m.rank || '').toLowerCase().includes(q)) {
        return false;
      }
      if (rankFilter !== 'any') {
        const rank = (m.rank || '').trim();
        if (rankFilter === 'none' ? !!rank : rank.toLowerCase() !== rankFilter.toLowerCase()) return false;
      }
      if (!matchesRole(m, roleFilter)) return false;
      if (filter === 'guests' && guestSub !== 'all') {
        if (guestSub === 'account' && !m.userId) return false;
        if (guestSub === 'noaccount' && m.userId) return false;
        if (guestSub === 'alt' && !m.memberAlt) return false;
        if (guestSub === 'notalt' && m.memberAlt) return false;
      }
      if (useFilter !== 'any') {
        const use = pluginUse(m, nowMs);
        if (useFilter === 'none' ? use !== null : use !== useFilter) return false;
      }
      return true;
    });
  }, [members, search, filter, rankFilter, roleFilter, nowMs, guestSub, useFilter]);

  const inactiveCounts = useMemo(
    () => ({ ...inactivityCounts(base.filter(inCleanup).map((m) => daysSince(activity.get(m.id)?.lastPlayed.at ?? null, nowMs))), any: base.length }),
    [base, activity, nowMs],
  );

  const filtered = useMemo(() => {
    // "Never seen" is its own chip, never one of the quiet ones: no evidence is not inactivity.
    const list = base.filter((m) => (inactive === 'any' || inCleanup(m)) && matchesInactivity(daysSince(activity.get(m.id)?.lastPlayed.at ?? null, nowMs), inactive));
    if (!sort) return list;
    const statusOf = (m: ClanMember) => (m.leftAt ? 3 : m.provisional ? 1 : m.isGuest ? 2 : 0);
    const val = (m: ClanMember): string | number =>
      sort.key === 'rsn' ? m.rsn.toLowerCase()
      : sort.key === 'rank' ? (m.rank || '\uffff').toLowerCase()
      : sort.key === 'status' ? statusOf(m)
      : sort.key === 'source' ? (SOURCE_LABEL[m.source] ?? m.source)
      : seenSortKey((sort.key === 'plugin' ? activity.get(m.id)?.lastPlugin : activity.get(m.id)?.lastPlayed)?.at ?? null);
    return [...list].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || a.rsn.localeCompare(b.rsn);
    });
  }, [base, activity, inactive, nowMs, sort]);

  // Export what the filters show: every matching row, not just the drawn chunk.
  const [copied, setCopied] = useState(false);
  async function copyNames() {
    try {
      await navigator.clipboard.writeText(namesText(filtered));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify('Your browser blocked the clipboard. Download the CSV instead.', 'error');
    }
  }
  const exportRows = () =>
    filtered.map((m) => ({
      rsn: m.rsn,
      rank: m.rank,
      role: m.userRole ?? null,
      joined: joinedMs(m.joinedAt, m.ingameJoinedOn),
      activity: activityOf(m),
    }));
  const exportName = (ext: string) => `roster-last-active-${new Date(nowMs).toISOString().slice(0, 10)}${inactive === 'any' ? '' : `-${inactive}`}.${ext}`;
  function save(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }
  function downloadCsv() {
    save(new Blob([`\uFEFF${activityCsv(exportRows(), nowMs)}`], { type: 'text/csv;charset=utf-8' }), exportName('csv'));
  }
  async function downloadXlsx() {
    try {
      const { rosterXlsx } = await import('./rosterXlsx');
      save(await rosterXlsx(exportRows(), nowMs), exportName('xlsx'));
    } catch {
      notify('Could not build the Excel file. Download the CSV instead.', 'error');
    }
  }
  // Discord takes 2,000 characters a message: a long list is copied one message at a time.
  // Which message is next, for the list it was counted on: a different list starts again at its first.
  const [discordPart, setDiscordPart] = useState<{ list: unknown; next: number }>({ list: null, next: 0 });
  async function copyDiscord() {
    const title =
      inactive === 'any' ? 'Roster' : inactive === 'active' ? 'Active this week' : inactive === 'never' ? 'Never seen' : `Not played in ${INACTIVITY_LABEL[inactive]}`;
    const parts = discordText(title, exportRows(), nowMs);
    const i = discordPart.list === filtered && discordPart.next < parts.length ? discordPart.next : 0;
    try {
      await navigator.clipboard.writeText(parts[i]);
      setDiscordPart({ list: filtered, next: i + 1 < parts.length ? i + 1 : 0 });
      notify(parts.length > 1 ? `Copied message ${i + 1} of ${parts.length}. Choose it again for the next.` : 'Copied for Discord.');
    } catch {
      notify('Your browser blocked the clipboard. Download the CSV instead.', 'error');
    }
  }

  // Rows are drawn in chunks (173 rows was ten thousand elements, the table and the phone cards both).
  // Search and filters above still run over every member; "Show more" draws the next chunk.
  const [limit, setLimit] = useState(ROSTER_CHUNK);
  const rowsShown = useMemo(() => filtered.slice(0, limit), [filtered, limit]);
  const showMore =
    filtered.length > limit ? (
      <button
        type="button"
        onClick={() => setLimit((l) => l + ROSTER_CHUNK)}
        className="w-full rounded-lg border border-card-border px-3 py-2 text-sm text-text-muted transition-colors hover:border-gold/50 hover:text-foreground"
      >
        Show {Math.min(ROSTER_CHUNK, filtered.length - limit)} more{filtered.length - limit > ROSTER_CHUNK ? ` (${filtered.length - limit} left)` : ''}
      </button>
    ) : null;

  // Rank options come from the roster itself — in-game ranks are free text pushed by the plugin,
  // so there's no fixed list to hardcode. Counted over the status-filtered set the chips describe.
  const rankOptions = useMemo(() => {
    const counts = new Map<string, number>();
    let unranked = 0;
    for (const m of members) {
      const rank = (m.rank || '').trim();
      if (!rank) {
        unranked++;
        continue;
      }
      counts.set(rank, (counts.get(rank) ?? 0) + 1);
    }
    const opts = [...counts.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], undefined, { sensitivity: 'base' }))
      .map(([rank, n]) => ({ value: rank, label: `${rank} (${n})` }));
    return [
      { value: 'any', label: 'Any rank' },
      ...opts,
      ...(unranked ? [{ value: 'none', label: `No rank (${unranked})` }] : []),
    ];
  }, [members]);

  const counts = useMemo(() => {
    let active = 0, guests = 0, left = 0, linked = 0, unlinked = 0, review = 0, quiet = 0, staff = 0, noPluginData = 0, vouch = 0;
    for (const m of members) {
      if (m.leftAt) left++;
      else if (m.isGuest) guests++;
      else active++;
      if (!m.leftAt) {
        if (m.userId) linked++;
        else unlinked++;
        if (m.provisional) review++;
        if (m.path === 'manual') vouch++;
        if (STAFF_ROLES.has(m.userRole ?? '')) staff++;
        if (!m.isGuest) {
          const days = daysSince(activity.get(m.id)?.lastPlayed.at ?? null, nowMs);
          if (days === null) noPluginData++;
          else if (days >= ACTIVE_DAYS) quiet++;
        }
      }
    }
    return { active, guests, left, linked, unlinked, review, quiet, staff, noPluginData, vouch, total: members.length };
  }, [members, activity, nowMs]);

  // ── Bulk selection ────────────────────────────────────────────────────────
  // Selection is by id and survives filter changes, so you can stage a few names from one filter,
  // switch to another, add more, then apply once.
  const selectedCount = selected.size;
  const visibleIds = useMemo(() => rowsShown.map((m) => m.id), [rowsShown]);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));

  function toggleOne(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setBulkNotice(null);
  }

  function toggleAllVisible() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleIds.forEach((id) => next.delete(id));
      else visibleIds.forEach((id) => next.add(id));
      return next;
    });
    setBulkNotice(null);
  }

  // Every bulk action goes through one endpoint (POST /api/admin/clan/bulk), which re-applies the
  // same guards the per-row routes do and reports per-member skips instead of failing the batch.
  async function runBulk() {
    if (!bulkAction || selectedCount === 0) return;
    const ids = [...selected];
    const n = ids.length;
    const role = bulkRole === 'none' ? null : bulkRole;

    const asked: Record<string, { title: string; body: string; confirmLabel: string }> = {
      remove: {
        title: `Mark ${n} member${n === 1 ? '' : 's'} as left the clan?`,
        body: 'They come off the active roster. Their history and results stay, and a roster sync can add them back.',
        confirmLabel: 'Mark as left',
      },
      ban: {
        title: `Ban ${n} member${n === 1 ? '' : 's'} from this clan?`,
        body: 'They are removed and cannot rejoin until you lift it. They keep their account and any other clan they are in.',
        confirmLabel: 'Ban them',
      },
      demote: {
        title: `Demote ${n} member${n === 1 ? '' : 's'} to guest?`,
        body: 'They stay reachable and can still be entered into events, but they stop counting towards the roster.',
        confirmLabel: 'Demote',
      },
    };
    if (asked[bulkAction] && !(await confirm(asked[bulkAction]))) return;

    let reason: string | undefined;
    if (bulkAction === 'ban') {
      const input = await ask({
        title: `Why are these ${n} being banned?`,
        body: 'Optional, and written into the clan\u2019s history where your own staff will read it.',
        label: 'Reason',
        placeholder: 'Repeated no-shows after being drafted.',
        multiline: true,
        confirmLabel: 'Ban them',
        tone: 'danger',
      });
      if (input === null) return; // cancelled
      reason = input.trim() || undefined;
    }

    setBulkBusy(true);
    setBulkNotice(null);
    const res = await clanFetch('/api/admin/clan/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, action: bulkAction, role, reason }),
    });
    const data = await res.json().catch(() => ({}));
    setBulkBusy(false);
    if (!res.ok) {
      setBulkNotice({ type: 'err', text: data.error || 'Bulk action failed' });
      return;
    }

    const parts = [`${data.applied} member${data.applied === 1 ? '' : 's'} updated`];
    if (bulkAction === 'set-role' && role) {
      parts.push(
        data.appliedNow
          ? `${data.appliedNow} promoted immediately, the rest apply on verification`
          : 'applies when they verify via Discord',
      );
    }
    const skipped: { rsn: string; reason: string }[] = data.skipped ?? [];
    if (skipped.length) {
      const shown = skipped.slice(0, 3).map((sk) => `${sk.rsn} (${sk.reason})`).join(', ');
      parts.push(`${skipped.length} skipped: ${shown}${skipped.length > 3 ? '…' : ''}`);
    }
    setBulkNotice({ type: 'ok', text: `${parts.join(' · ')}.` });
    setSelected(new Set());
    fetchAll();
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setAddError('');
    setAdding(true);
    const res = await clanFetch('/api/admin/clan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rsn: addRsn,
        // Admins and the owner only: the server ignores it from anyone else.
        discordId: isAdmin ? addDiscord || undefined : undefined,
        rank: addRank || undefined,
        isGuest: addIsGuest,
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setAddError(data.error || 'Failed to add');
      setAdding(false);
      return;
    }
    setAddRsn('');
    setAddDiscord('');
    setAddRank('');
    setAddIsGuest(false);
    setShowAdd(false);
    setAdding(false);
    fetchAll();
  }

  async function togglePromote(member: ClanMember) {
    const res = await clanFetch(`/api/admin/clan/${member.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isGuest: !member.isGuest }),
    });
    if (res.ok) fetchAll();
  }

  async function rejoinMember(member: ClanMember) {
    const res = await clanFetch(`/api/admin/clan/${member.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rejoin: true }),
    });
    if (res.ok) fetchAll();
  }

  // "Report to Anvil" — the one thing a clan can do about a CHARACTER a player owns (wrong owner, a
  // rename, a duplicate). Who owns a character is the platform's call: it is that player's in every
  // clan they play in (lib/characterReports). From the clan OWNER the change is made at once and
  // Anvil double-checks it (lib/characterReportActions); the server says which happened.
  async function reportToAnvil(member: ClanMember, kind: 'wrong_owner' | 'rename' | 'merge' | 'other') {
    let requestedRsn: string | undefined;
    let text: string | null;
    if (kind === 'rename') {
      const name = await ask({
        title: `${member.rsn} was renamed in game`,
        body: 'Their history, events and roster entry carry over to the new name.',
        label: 'The new name',
        required: true,
        confirmLabel: 'Send',
      });
      if (!name) return;
      requestedRsn = name.trim();
      text = `Renamed in game to ${requestedRsn}.`;
    } else {
      text = await ask({
        title:
          kind === 'wrong_owner'
            ? `${member.rsn} is linked to the wrong person`
            : kind === 'merge'
              ? `${member.rsn} is a duplicate`
              : `Report ${member.rsn} to Anvil`,
        body:
          kind === 'wrong_owner'
            ? 'The character is taken off them. Whoever really plays it can then link it.'
            : undefined,
        label:
          kind === 'merge'
            ? 'Which other entry is the same character?'
            : kind === 'wrong_owner'
              ? 'Why is it not theirs?'
              : 'What is wrong?',
        required: true,
        multiline: true,
        confirmLabel: 'Send',
      });
      if (!text) return;
    }
    const res = await clanFetch('/api/admin/character-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seatId: member.id, kind, body: text, requestedRsn }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify(data.error || 'Could not send the report', 'error');
      return;
    }
    if (data.applied) notify(`Done. Anvil will double-check ${member.rsn} and can undo it if something is wrong.`);
    else notify(`Sent to Anvil.${data.why ? ` ${data.why}` : ` Staff will look at ${member.rsn}.`}`);
    fetchAll();
  }

  async function removeMember(member: ClanMember) {
    const ok = await confirm({
      title: `Mark ${member.rsn} as left the clan?`,
      body: 'They come off the active roster. Their history and results stay, and the next roster sync can add them back.',
      confirmLabel: 'Mark as left',
    });
    if (!ok) return;
    const res = await clanFetch(`/api/admin/clan/${member.id}`, { method: 'DELETE' });
    if (res.ok) fetchAll();
  }

  // Ban/unban the member's linked SITE account — they lose all authenticated access immediately
  // (and are refused on next Discord login). Only meaningful for members with a linked userId.
  async function banUser(member: ClanMember) {
    if (!member.userId) return;
    const banning = !member.userBanned;
    let reason: string | undefined;
    if (banning) {
      const input = await ask({
        title: `Ban ${member.rsn} from this clan?`,
        body:
          'They are removed and cannot rejoin until you lift it. They keep their account and any other clan they are in. The reason is written into this clan\u2019s history.',
        label: 'Reason (optional)',
        placeholder: 'Repeated no-shows after being drafted.',
        multiline: true,
        confirmLabel: 'Ban them',
        tone: 'danger',
      });
      if (input === null) return; // cancelled
      reason = input.trim() || undefined;
    } else if (
      !(await confirm({
        title: `Let ${member.rsn} rejoin this clan?`,
        body: 'The ban is lifted. They are not added back to the roster automatically — they rejoin in game, or you add them.',
        confirmLabel: 'Lift the ban',
        tone: 'gold',
      }))
    ) {
      return;
    }
    const res = await clanFetch(`/api/admin/users/${member.userId}/ban`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ banned: banning, reason }),
    });
    if (res.ok) fetchAll();
    else notify((await res.json().catch(() => ({}))).error || 'Could not update ban', 'error');
  }

  function openRename(member: ClanMember) {
    setRenameTarget(member);
    setRenameValue(member.rsn);
    setRenameError('');
  }

  async function submitRename(e: React.FormEvent) {
    e.preventDefault();
    if (!renameTarget) return;
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenameError('Enter a new RSN.');
      return;
    }
    setRenameSaving(true);
    setRenameError('');
    const res = await clanFetch(`/api/admin/clan/${renameTarget.id}/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newRsn: trimmed }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.error === 'mergeRequired') {
        const counts = data.conflictCounts as { players: number; weeklyParticipants: number } | undefined;
        const parts: string[] = [];
        if (counts?.players) parts.push(`${counts.players} player${counts.players === 1 ? '' : 's'}`);
        if (counts?.weeklyParticipants) parts.push(`${counts.weeklyParticipants} weekly entr${counts.weeklyParticipants === 1 ? 'y' : 'ies'}`);
        setRenameError(
          `That RSN already exists with activity (${parts.join(', ') || 'linked history'}). Remove the other member manually first, then rename.`,
        );
      } else {
        setRenameError(data.error || data.message || 'Failed to rename');
      }
      setRenameSaving(false);
      return;
    }
    setRenameTarget(null);
    setRenameValue('');
    setRenameSaving(false);
    fetchAll();
  }

  function openRole(member: ClanMember) {
    setRoleTarget(member);
    setRoleValue(member.pendingRole ?? 'none');
    setRoleError('');
  }

  async function submitRole(e: React.FormEvent) {
    e.preventDefault();
    if (!roleTarget) return;
    setRoleSaving(true);
    setRoleError('');
    const res = await clanFetch(`/api/admin/clan/${roleTarget.id}/pending-role`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: roleValue === 'none' ? null : roleValue }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setRoleError(data.error || 'Failed to update role');
      setRoleSaving(false);
      return;
    }
    const data = await res.json().catch(() => ({}));
    const rsn = roleTarget.rsn;
    setRoleTarget(null);
    setRoleSaving(false);
    if (data.appliedNow) {
      setRoleNotice(`Promoted ${rsn} to ${data.user?.role ?? roleValue} immediately (already verified).`);
    } else if (roleValue === 'none') {
      setRoleNotice(`Cleared pending role for ${rsn}.`);
    } else {
      setRoleNotice(`Queued ${roleValue} role for ${rsn}. Will apply when they verify via Discord + plugin/mod approval.`);
    }
    setTimeout(() => setRoleNotice(null), 6000);
    fetchAll();
  }

  // The per-row actions for an active member, collapsed into one dropdown instead of a button row.
  function buildRowActions(m: ClanMember): ActionItem[] {
    // A character a player has claimed is theirs, in every clan: renaming it is Anvil's, not ours. An
    // entry nobody has claimed yet is this clan's roster data and stays editable.
    const items: ActionItem[] = m.userId ? [] : [{ label: 'Rename', onClick: () => openRename(m) }];
    if (isAdmin) items.push({ label: 'Set role', onClick: () => openRole(m), variant: 'gold' });
    items.push({
      label: m.isGuest ? 'Promote to member' : 'Demote to guest',
      onClick: () => togglePromote(m),
    });
    items.push({ label: 'Remove from roster', onClick: () => removeMember(m), variant: 'danger' });
    // Only a character someone has linked can have a wrong owner, and only a linked one needs Anvil
    // to rename it (an unlinked entry is renamed with Rename above).
    if (m.userId) {
      items.push({
        label: 'Report: wrong owner',
        onClick: () => reportToAnvil(m, 'wrong_owner'),
        title: 'Linked to the wrong person — the character is taken off them',
      });
      items.push({
        label: 'Report: renamed in game',
        onClick: () => reportToAnvil(m, 'rename'),
        title: 'The character changed its name — history carries over to the new one',
      });
    }
    items.push({
      label: 'Report: duplicate',
      onClick: () => reportToAnvil(m, 'merge'),
      title: 'Two roster entries are the same character — Anvil joins them',
    });
    items.push({
      label: 'Report something else',
      onClick: () => reportToAnvil(m, 'other'),
      title: 'Anything else about the character itself — Anvil staff look at it',
    });
    if (isAdmin && m.userId) {
      items.push({
        // "from this clan", said out loud. The button used to ban someone off the whole platform
        // while calling itself a site-account ban; the wording mattered because nobody pressing it
        // could have known that is what it did.
        label: m.userBanned ? 'Unban from this clan' : 'Ban from this clan',
        onClick: () => banUser(m),
        variant: m.userBanned ? 'default' : 'danger',
        title: m.userBanned
          ? 'Barred from this clan. They keep their account and any other clan they’re in.'
          : 'Remove them and block them from rejoining this clan. Affects this clan only.',
      });
    }
    return items;
  }

  // Ordered by how often staff actually need them, with the queue that wants a decision first.
  // TWO CHIPS ARE GONE, because each was a worse copy of a tab beside it.
  //
  //   "Needs review" filtered the table to provisional rows — the same people the Needs review TAB
  //   lists, except the tab is a queue with approve and decline on it. Showing the rows without the
  //   decisions is the half that does not help, and two things with one name on one page is a
  //   question the reader has to answer before they can start.
  //
  //   "Has account" answered "who has a site account" one SEAT at a time, while the Staff tab
  //   answers it one PERSON at a time — the unit the question is actually about, with their
  //   characters gathered under them. It also read (0) here while Staff counted 54, which is what a
  //   seat-shaped answer to a person-shaped question looks like.
  const filterDefs: { key: FilterMode; label: string; count: number; attn?: boolean }[] = [
    { key: 'active', label: 'Active', count: counts.active },
    // Only while somebody is waiting: the people who asked your staff to vouch and are held until
    // someone does. The rows carry the chip, which opens Needs review where the vouch is one click.
    ...(counts.vouch > 0 ? [{ key: 'vouch' as const, label: 'Awaiting vouch', count: counts.vouch, attn: true }] : []),
    { key: 'guests', label: 'Guests', count: counts.guests },
    { key: 'unlinked', label: 'Roster only', count: counts.unlinked },
    { key: 'left', label: 'Departed', count: counts.left },
    { key: 'all', label: 'All', count: counts.total },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        {/* No second <h1>: the hub layout already titles the page "Clan" and the tab above says
            "Members". "Clan / Clan Roster" was the same word twice before you reached a member.
            Identity is a line, not a form — the names change about once a year; the roster is read
            every day, and the settings card used to sit on top of it regardless. */}
        {/* The clan's NAME used to sit here, with an "Edit clan settings" toggle above the member
            table — clan-entity configuration filed under the people in it, and two values that
            change once a year on top of the list read every day. Both moved to Clan → Profile. */}
        <div className="min-w-0">
          <GuideLink href="/guide/moderator#roster">How the roster stays in sync</GuideLink>
        </div>
        <div className="flex gap-2">
          <ClanLink
            href="/admin/dashboard"
            className="px-3 py-1.5 text-sm border border-card-border rounded-lg hover:border-gold/40 transition-colors"
          >
            Back
          </ClanLink>
          <button
            onClick={() => setShowAdd(true)}
            className="px-4 py-1.5 text-sm font-semibold bg-gold hover:bg-yellow-500 text-brown-dark rounded-lg transition-colors"
          >
            + Add Manually
          </button>
        </div>
      </div>

      {/* A new clan's roster is empty, and nothing here said how members get onto it. */}
      {!loading && members.length <= 1 && (
        <div className="mb-4 rounded-xl border border-gold/30 bg-gold/10 p-4 text-sm">
          <div className="font-semibold">Load your member list</div>
          <p className="text-text-muted mt-1">
            Members can&apos;t sign up for events until they&apos;re on it. Install the Anvil plugin in RuneLite, open
            your clan window in game and press the <b className="text-foreground">Anvil</b> button in its title bar —
            everyone arrives with their rank.{' '}
            {/* For an admin, the wizard's in-game part rather than the written guide: it lists the three
                things to do and watches for the list arriving. A moderator cannot open the wizard. */}
            <ClanLink href={isAdmin ? '/admin/setup?step=game' : '/guide/admin#roster'} className="text-gold hover:underline">
              {isAdmin ? 'Show me the steps' : 'Show me how'}
            </ClanLink>
          </p>
        </div>
      )}
      {/* Who is on the roster — the shape of it, before the 249 rows of it. */}
      <Composition counts={counts} onPick={setFilter} />
      {/* Inside Guests: the ones with an Anvil account, and members' alts (the guests a clan keeps). */}
      {filter === 'guests' && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {([
            ['all', 'All guests'],
            ['account', 'Has an Anvil account'],
            ['noaccount', 'No account'],
            ['alt', 'A member\u2019s alt'],
            ['notalt', 'Not an alt'],
          ] as const).map(([k, label]) => {
            const n = members.filter((m) => m.isGuest && !m.leftAt && (k === 'all' || (k === 'account' ? !!m.userId : k === 'noaccount' ? !m.userId : k === 'alt' ? !!m.memberAlt : !m.memberAlt))).length;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setGuestSub(k)}
                aria-pressed={guestSub === k}
                className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${guestSub === k ? 'border-gold/50 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:text-foreground'}`}
              >
                {label} <span className="opacity-70">({n})</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Clan settings — folded away by default; see the header disclosure. */}

      {/* Filters — a compact dropdown on phones, the full chip row from sm: up. */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 mb-4">
        {/* Mobile: combo box */}
        <div className="sm:hidden">
          <Select
            value={filter}
            onChange={(v) => setFilter(v as FilterMode)}
            ariaLabel="Filter roster"
            options={filterDefs.map((f) => ({ value: f.key, label: `${f.label} (${f.count})` }))}
          />
        </div>
        {/* Desktop: chip group */}
        <div className="hidden sm:flex gap-1 border border-card-border rounded-lg p-1 bg-card-bg flex-wrap">
          {filterDefs.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`px-3 py-1 text-xs rounded transition-colors ${
                filter === f.key ? 'bg-gold text-brown-dark font-semibold' : 'text-text-muted hover:text-foreground'
              }`}
            >
              {f.label}
              <span className="ml-1.5 opacity-70">({f.count})</span>
            </button>
          ))}
        </div>
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center w-full sm:w-auto">
          <Select
            value={rankFilter}
            onChange={setRankFilter}
            ariaLabel="Filter by in-game rank"
            options={rankOptions}
          />
          <Select
            value={roleFilter}
            onChange={(v) => setRoleFilter(v as RoleFilter)}
            ariaLabel="Filter by site role"
            options={[
              { value: 'any', label: 'Any role' },
              ...ROLE_FILTERS.map((r) => ({ value: r.value, label: r.label })),
            ]}
          />
          <Select
            value={useFilter}
            onChange={(v) => setUseFilter(v as typeof useFilter)}
            ariaLabel="Filter by how they play"
            options={[
              { value: 'any', label: 'Any plugin use' },
              ...(Object.keys(PLUGIN_USE_LABEL) as Exclude<PluginUse, null>[]).map((k) => ({ value: k, label: PLUGIN_USE_LABEL[k] })),
              { value: 'none', label: 'No play seen in 14 days' },
            ]}
          />
          {(rankFilter !== 'any' || roleFilter !== 'any' || useFilter !== 'any') && (
            <button
              onClick={() => {
                setRankFilter('any');
                setRoleFilter('any');
                setUseFilter('any');
              }}
              className="px-2 py-1.5 text-xs text-text-muted hover:text-foreground underline decoration-dotted self-start sm:self-auto"
            >
              Clear
            </button>
          )}
        </div>
        <Input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search RSN or rank..."
          className="w-full sm:flex-1 sm:max-w-xs px-3 py-1.5 bg-brown-dark border border-card-border rounded text-sm"
        />
      </div>

      {/* Last played: for clan cleanups. Filters on the general signal (plugin or hiscores), counted
          over the rows the filters above leave. */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 mb-4">
        <span className="text-xs text-text-muted">Last played</span>
        <Select
          value={inactive}
          onChange={(v) => pickInactive(v as InactivityKey)}
          ariaLabel="Filter by last played"
          options={INACTIVITY_KEYS.map((k) => ({ value: k, label: `${INACTIVITY_LABEL[k]} (${inactiveCounts[k]})` }))}
        />
        <div className="flex gap-2 sm:ml-auto">
          <ActionMenu
            label={copied ? 'Copied' : `Export (${filtered.length})`}
            items={[
              { label: 'Copy names', title: 'One name per line', onClick: copyNames, disabled: filtered.length === 0 },
              { label: 'Copy as a Discord message', title: 'A list with rank and days, ready to paste in a staff channel', onClick: copyDiscord, disabled: filtered.length === 0 },
              { label: 'Download CSV', separatorBefore: true, title: 'Last played, last on plugin and join dates', onClick: downloadCsv, disabled: filtered.length === 0 },
              { label: 'Download Excel (.xlsx)', title: 'The same columns, sortable and filterable', onClick: () => void downloadXlsx(), disabled: filtered.length === 0 },
            ]}
          />
        </div>
      </div>
      {inactive === 'never' && filtered.length > 0 && (
        <p className="mb-4 text-xs text-yellow-400/80">
          Nothing is known about these members yet. An unranked or banned account, or a name change, can cause this, so check with them before removing anyone.
        </p>
      )}

      {/* Bulk actions — admin-only (the endpoint is too). Appears as soon as anything is ticked. */}
      {isAdmin && (selectedCount > 0 || bulkNotice) && (
        // Sticks under the site header while anything is ticked, so the action is still in reach
        // after scrolling down a long roster to tick more rows (same bar as the tile list's).
        <div className={`border border-gold/30 rounded-xl px-4 py-3 mb-4 ${selectedCount > 0 ? 'sticky top-[4.5rem] z-20 bg-[#221c15] shadow-[0_8px_20px_rgba(0,0,0,.35)]' : 'bg-gold/5'}`}>
          {selectedCount > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-gold">
                {selectedCount} selected
              </span>
              <button
                onClick={() => setSelected(new Set())}
                className="text-xs text-text-muted hover:text-foreground underline decoration-dotted"
              >
                Clear
              </button>
              <span className="mx-1 h-4 w-px bg-card-border" aria-hidden />
              <Select
                value={bulkAction}
                onChange={(v) => {
                  setBulkAction(v);
                  setBulkNotice(null);
                }}
                ariaLabel="Bulk action"
                options={[
                  { value: '', label: 'Choose an action…' },
                  { value: 'set-role', label: 'Set staff role' },
                  { value: 'promote', label: 'Promote to member' },
                  { value: 'demote', label: 'Demote to guest' },
                  { value: 'rejoin', label: 'Re-add to roster' },
                  { value: 'remove', label: 'Remove from roster' },
                  { value: 'ban', label: 'Ban from this clan' },
                  { value: 'unban', label: 'Unban from this clan' },
                ]}
              />
              {bulkAction === 'set-role' && (
                <Select
                  value={bulkRole}
                  onChange={(v) => setBulkRole(v as PendingRoleValue)}
                  ariaLabel="Role to assign"
                  options={[
                    { value: 'moderator', label: 'Moderator' },
                    { value: 'treasurer', label: 'Treasurer' },
                    { value: 'editor', label: 'Board builder' },
                    ...(canGrantAdmin ? [{ value: 'admin', label: 'Admin' }] : []),
                    { value: 'none', label: 'Clear pending role' },
                  ]}
                />
              )}
              <button
                onClick={runBulk}
                disabled={!bulkAction || bulkBusy}
                className="px-4 py-1.5 text-sm font-semibold bg-gold hover:bg-yellow-500 text-brown-dark rounded-lg transition-colors disabled:opacity-50"
              >
                {bulkBusy ? 'Applying…' : 'Apply'}
              </button>
            </div>
          )}
          {bulkNotice && (
            <p
              className={`text-xs ${selectedCount > 0 ? 'mt-2' : ''} ${
                bulkNotice.type === 'ok' ? 'text-accent-green-light' : 'text-red-400'
              }`}
            >
              {bulkNotice.text}
            </p>
          )}
        </div>
      )}

      {/* Add form */}
      {showAdd && (
        <div className="border border-card-border rounded-xl bg-card-bg p-5 mb-6">
          <h2 className="text-lg font-bold mb-4">Add Clan Member</h2>
          <form onSubmit={handleAdd} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-text-muted mb-1">RSN</label>
                <Input
                  type="text"
                  value={addRsn}
                  onChange={(e) => setAddRsn(e.target.value)}
                  required
                  className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm"
                  placeholder="In-game name"
                />
              </div>
              <div>
                <label className="block text-xs text-text-muted mb-1">Discord ID (optional)</label>
                <Input
                  type="text"
                  value={isAdmin ? addDiscord : ''}
                  onChange={(e) => setAddDiscord(e.target.value)}
                  disabled={!isAdmin}
                  className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm disabled:opacity-50"
                  placeholder={isAdmin ? 'e.g. 1234567890' : 'Admins only'}
                />
                {!isAdmin && (
                  <p className="mt-1 text-xs text-text-muted">Only an admin or the owner can set a member&apos;s Discord ID.</p>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-text-muted mb-1">Rank (optional)</label>
                <Input
                  type="text"
                  value={addRank}
                  onChange={(e) => setAddRank(e.target.value)}
                  className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm"
                  placeholder="member, general, captain..."
                />
              </div>
              <div className="flex items-end">
                <Checkbox checked={addIsGuest} onChange={setAddIsGuest} label="Add as guest" className="text-sm" />
              </div>
            </div>
            {addError && <p className="text-red-400 text-sm">{addError}</p>}
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-4 py-2 text-sm border border-card-border rounded-lg hover:border-gold/40 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={adding}
                className="px-4 py-2 text-sm font-semibold bg-gold hover:bg-yellow-500 text-brown-dark rounded-lg transition-colors disabled:opacity-50"
              >
                {adding ? 'Adding...' : 'Add'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Roster table */}
      {loading ? (
        <div className="text-center py-12 text-text-muted">Loading roster...</div>
      ) : (
        <>
        {/* Desktop: full table from sm: up. */}
        <div className="hidden sm:block border border-card-border rounded-xl bg-card-bg overflow-x-auto overflow-y-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-card-border text-left text-text-muted">
                {isAdmin && (
                  <th className="pl-4 pr-0 py-3 w-8">
                    {/* toggleAllVisible reads the current state itself and ignores what it is
                        handed, so it works unchanged against Checkbox's boolean. */}
                    <Checkbox
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                      ariaLabel="Select all shown members"
                      title="Select everything matching the current filters"
                    />
                  </th>
                )}
                <SortHead label="RSN" k="rsn" sort={sort} onSort={sortBy} />
                <SortHead label="Rank" k="rank" sort={sort} onSort={sortBy} />
                <SortHead label="Status" k="status" sort={sort} onSort={sortBy} />
                <SortHead label="Source" k="source" sort={sort} onSort={sortBy} />
                <SortHead label="Last played" k="played" sort={sort} onSort={sortBy} />
                <SortHead label="Last on plugin" k="plugin" sort={sort} onSort={sortBy} />
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rowsShown.map((m) => (
                <tr
                  key={m.id}
                  className={`border-b border-card-border/50 hover:bg-card-bg-hover transition-colors ${m.leftAt ? 'opacity-60' : ''}`}
                >
                  {isAdmin && (
                    <td className="pl-4 pr-0 py-3">
                      <Checkbox
                        checked={selected.has(m.id)}
                        onChange={() => toggleOne(m.id)}
                        ariaLabel={`Select ${m.rsn}`}
                      />
                    </td>
                  )}
                  <td className="px-4 py-3 font-medium">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button type="button" onClick={() => setOpenId(m.id)} className="text-left hover:text-gold hover:underline underline-offset-2">
                        {m.rsn}
                      </button>
                      <DiscordLink id={m.effectiveDiscordId ?? m.discordId} rsn={m.rsn} />
                      <AccountBadge m={m} />
                      {!m.leftAt && <PathChip path={m.path} />}
                    </div>
                    {m.pendingRole && (
                      <div className="mt-1">
                        <PendingRoleBadge m={m} />
                      </div>
                    )}
                    {m.anvilReport && (
                      <div className="mt-1">
                        <AnvilReportStatus report={m.anvilReport} showKind />
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-text-muted">{m.rank || '—'}</td>
                  <td className="px-4 py-3"><StatusBadge m={m} /></td>
                  <td className="px-4 py-3 text-text-muted text-xs">{SOURCE_LABEL[m.source] ?? m.source}</td>
                  <td className="px-4 py-3 text-xs">
                    <SeenCell seen={activityOf(m).lastPlayed} rsn={m.rsn} now={nowMs} kind="played" />
                    <JoinedLine at={joinedMs(m.joinedAt, m.ingameJoinedOn)} now={nowMs} />
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <SeenCell seen={activityOf(m).lastPlugin} rsn={m.rsn} now={nowMs} kind="plugin" />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex gap-2 justify-end">
                      {m.leftAt ? (
                        <button
                          onClick={() => rejoinMember(m)}
                          className="px-2 py-1 text-xs border border-card-border rounded hover:border-gold/40 transition-colors"
                        >
                          Rejoin
                        </button>
                      ) : (
                        <ActionMenu items={buildRowActions(m)} />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 8 : 7} className="px-4 py-8 text-center text-text-muted">
                    No members match this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {showMore && <div className="hidden sm:block mt-3">{showMore}</div>}

        {/* Mobile: one card per member (no sideways scroll). */}
        <div className="sm:hidden space-y-2">
          {rowsShown.map((m) => (
            <div
              key={m.id}
              className={`border border-card-border rounded-xl bg-card-bg px-4 py-3 ${m.leftAt ? 'opacity-60' : ''}`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap font-medium">
                    {isAdmin && (
                      <Checkbox
                        checked={selected.has(m.id)}
                        onChange={() => toggleOne(m.id)}
                        ariaLabel={`Select ${m.rsn}`}
                      />
                    )}
                    <button type="button" onClick={() => setOpenId(m.id)} className="min-h-8 break-all text-left underline decoration-card-border underline-offset-4 hover:text-gold">
                      {m.rsn}
                    </button>
                    <DiscordLink id={m.effectiveDiscordId ?? m.discordId} rsn={m.rsn} />
                    <AccountBadge m={m} />
                    {!m.leftAt && <PathChip path={m.path} />}
                  </div>
                  {m.pendingRole && (
                    <div className="mt-1">
                      <PendingRoleBadge m={m} />
                    </div>
                  )}
                  {m.anvilReport && (
                    <div className="mt-1">
                      <AnvilReportStatus report={m.anvilReport} showKind />
                    </div>
                  )}
                </div>
                <div className="shrink-0">
                  {m.leftAt ? (
                    <button
                      onClick={() => rejoinMember(m)}
                      className="px-2 py-1 text-xs border border-card-border rounded hover:border-gold/40 transition-colors"
                    >
                      Rejoin
                    </button>
                  ) : (
                    <ActionMenu items={buildRowActions(m)} />
                  )}
                </div>
              </div>
              {/* One line of facts, not a labelled 2x2 grid: a 60-member roster was eleven screens long. */}
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
                <StatusBadge m={m} />
                {m.rank && <span className="text-foreground/90">{m.rank}</span>}
                <span>{SOURCE_LABEL[m.source] ?? m.source}</span>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <div className="text-[10px] text-text-muted/70">Last played</div>
                  <SeenCell seen={activityOf(m).lastPlayed} rsn={m.rsn} now={nowMs} kind="played" />
                  <JoinedLine at={joinedMs(m.joinedAt, m.ingameJoinedOn)} now={nowMs} />
                </div>
                <div>
                  <div className="text-[10px] text-text-muted/70">Last on plugin</div>
                  <SeenCell seen={activityOf(m).lastPlugin} rsn={m.rsn} now={nowMs} kind="plugin" />
                </div>
              </div>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className="border border-card-border rounded-xl bg-card-bg px-4 py-8 text-center text-text-muted">
              No members match this filter.
            </div>
          )}
        </div>
        {showMore && <div className="sm:hidden mt-3">{showMore}</div>}
        </>
      )}

      {opened && (
        <MemberPanel
          open
          onClose={() => setOpenId(null)}
          rsn={opened.rsn}
          badges={
            <>
              <StatusBadge m={opened} />
              <AccountBadge m={opened} />
              {!opened.leftAt && <PathChip path={opened.path} />}
              <PendingRoleBadge m={opened} />
              {opened.anvilReport && <AnvilReportStatus report={opened.anvilReport} showKind />}
            </>
          }
          facts={[
            { label: 'Rank in game', value: opened.rank || 'Not known' },
            ...(opened.userRole && STAFF_ROLES.has(opened.userRole) ? [{ label: 'Site role', value: opened.userRole === 'editor' ? 'Board builder' : opened.userRole[0].toUpperCase() + opened.userRole.slice(1) }] : []),
            { label: 'Last played', value: <SeenCell seen={activityOf(opened).lastPlayed} rsn={opened.rsn} now={nowMs} kind="played" /> },
            { label: 'Last on plugin', value: <SeenCell seen={activityOf(opened).lastPlugin} rsn={opened.rsn} now={nowMs} kind="plugin" /> },
            ...(joinedMs(opened.joinedAt, opened.ingameJoinedOn) != null
              ? [{ label: 'Joined', value: new Date(joinedMs(opened.joinedAt, opened.ingameJoinedOn)!).toLocaleDateString() }]
              : []),
            ...(opened.leftAt ? [{ label: 'Left', value: new Date(opened.leftAt).toLocaleDateString() }] : []),
            { label: 'How they got here', value: SOURCE_LABEL[opened.source] ?? opened.source },
          ]}
          notes={opened.notes}
          others={
            opened.playerId == null
              ? []
              : members
                  .filter((o) => o.id !== opened.id && o.playerId === opened.playerId)
                  .map((o) => ({ id: o.id, rsn: o.rsn, note: o.leftAt ? 'Left' : o.isGuest ? 'Guest' : 'Member' }))
          }
          onOpenOther={setOpenId}
          profileHref={opened.leftAt ? null : `/members/${encodeURIComponent(opened.rsn)}`}
          discordId={opened.effectiveDiscordId ?? opened.discordId}
          actions={opened.leftAt ? [{ label: 'Bring back to the roster', onClick: () => rejoinMember(opened) }] : buildRowActions(opened)}
        />
      )}

      {/* Role-assignment notice */}
      {roleNotice && (
        <div className="fixed bottom-6 right-4 left-4 sm:left-auto sm:right-6 z-40 sm:max-w-sm border border-gold/30 bg-card-bg rounded-lg shadow-lg px-4 py-3 text-sm">
          {roleNotice}
        </div>
      )}

      {/* Set-role modal */}
      {roleTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/70"
            onClick={() => !roleSaving && setRoleTarget(null)}
          />
          <form
            onSubmit={submitRole}
            className="relative bg-card-bg border border-card-border rounded-xl w-full max-w-md p-5 shadow-2xl"
          >
            <h2 className="text-lg font-bold text-gold mb-1">Pre-assign staff role</h2>
            <p className="text-text-muted text-sm mb-4">
              {roleTarget.userId
                ? roleTarget.provisional
                  ? `${roleTarget.rsn} has linked this character but hasn't been checked yet. The role applies once a moderator approves them on Joining.`
                  : `${roleTarget.rsn} is already linked and checked — the role applies as soon as you save.`
                : `Saves a role for ${roleTarget.rsn}. They get it automatically the first time they sign in and link this character.`}
            </p>
            <div className="mb-4">
              <label className="block text-xs text-text-muted mb-1">Role</label>
              <Select
                value={roleValue}
                onChange={(v) => setRoleValue(v as PendingRoleValue)}
                ariaLabel="Role"
                options={[
                  { value: 'none', label: 'None (clear)' },
                  { value: 'moderator', label: ROLE_BLURB.moderator },
                  { value: 'editor', label: ROLE_BLURB.editor },
                  { value: 'treasurer', label: ROLE_BLURB.treasurer },
                  ...(canGrantAdmin ? [{ value: 'admin', label: ROLE_BLURB.admin }] : []),
                ]}
              />
            </div>
            {roleError && <p className="text-red-400 text-sm mb-3">{roleError}</p>}
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                disabled={roleSaving}
                onClick={() => setRoleTarget(null)}
                className="px-4 py-2 text-sm border border-card-border rounded-lg hover:border-gold/40 transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={roleSaving}
                className="px-4 py-2 text-sm font-semibold bg-gold hover:bg-yellow-500 text-brown-dark rounded-lg transition-colors disabled:opacity-50"
              >
                {roleSaving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename modal */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/70"
            onClick={() => !renameSaving && closeRename()}
          />
          <form
            onSubmit={submitRename}
            className="relative bg-card-bg border border-card-border rounded-xl w-full max-w-md p-5 shadow-2xl"
          >
            <h2 className="text-lg font-bold text-gold mb-1">Rename clan member</h2>
            <p className="text-text-muted text-sm mb-4">
              Updates the RSN everywhere it&apos;s used — active event enrollments, weekly participants,
              and any linked admin plugin token. Submissions and completed events aren&apos;t affected.
            </p>
            <div className="mb-3">
              <label className="block text-xs text-text-muted mb-1">Current RSN</label>
              <div className="px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-text-muted">
                {renameTarget.rsn}
              </div>
            </div>
            <div className="mb-3">
              <label className="block text-xs text-text-muted mb-1">New RSN</label>
              <Input
                type="text"
                value={renameValue}
                onChange={(e) => { setRenameValue(e.target.value); setRenameError(''); }}
                autoFocus
                maxLength={32}
                className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm"
                placeholder="New in-game name"
              />
            </div>
            {renameError && <p className="text-red-400 text-sm mb-3">{renameError}</p>}
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                disabled={renameSaving}
                onClick={closeRename}
                className="px-4 py-2 text-sm border border-card-border rounded-lg hover:border-gold/40 transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={renameSaving || renameValue.trim() === renameTarget.rsn.trim() || !renameValue.trim()}
                className="px-4 py-2 text-sm font-semibold bg-gold hover:bg-yellow-500 text-brown-dark rounded-lg transition-colors disabled:opacity-50"
              >
                {renameSaving ? 'Renaming...' : 'Rename'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
