'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import ActionMenu, { type ActionItem } from '@/components/ActionMenu';
import ClanLink from '@/components/ClanLink';
import { useDialog } from '@/components/Confirm';
import PathChip from '@/components/PathChip';
import { clanFetch } from '@/lib/clanFetch';
import {
  BULK_MAX,
  DEFAULT_SORT,
  ROSTER_PAGE,
  SORTS,
  SOURCE_LABEL,
  STAFF_ROLES,
  altsOf,
  anySeen,
  batches,
  bulkActions,
  bulkResultText,
  filterInactive,
  filterRoster,
  inCleanup,
  inGuestSub,
  inView,
  mergeBulk,
  nextSort,
  rosterNote,
  rowActions,
  sortRoster,
  type BulkAction,
  type BulkResult,
  type GuestSub,
  type PendingRole,
  type RosterFilters as Filters,
  type RosterMember,
  type RosterSort,
  type RosterSortKey,
  type RosterView,
  type RowAction,
} from '@/lib/manageRoster';
import {
  INACTIVITY_LABEL,
  activityCsv,
  daysSince,
  discordText,
  inactivityCounts,
  joinedMs,
  memberActivity,
  namesText,
  parseInactivity,
  type InactivityKey,
  type MemberActivity,
} from '@/lib/rosterActivity';
import Select from '@/components/Select';

import { ADD_SOMEONE_EVENT } from './AddSomeoneButton';
import AnvilReportStatus from './AnvilReportStatus';
import MemberPanel from './MemberPanel';
import Pager from './Pager';
import { AccountBadge, PendingRoleBadge, SeenCell, StatusBadge } from './RosterBadges';
import { BulkBar, BulkOutcome } from './RosterBulkBar';
import { AddDialog, RenameDialog, RoleDialog } from './RosterDialogs';
import RosterFilters, { type ViewOption } from './RosterFilters';
import RosterTable from './RosterTable';

const NO_FILTERS: Filters = { view: 'active', guestSub: 'all', search: '', rank: 'any', role: 'any', use: 'any' };
const UNSEEN: MemberActivity = { lastPlayed: { at: null, rsn: null, source: null }, lastPlugin: { at: null, rsn: null, source: null } };
const GUEST_SUBS: [GuestSub, string][] = [
  ['all', 'All guests'],
  ['account', 'Has an Anvil account'],
  ['noaccount', 'No account'],
  ['alt', 'A member\u2019s alt'],
  ['notalt', 'Not an alt'],
];

/** The first few of who is about to change, so nobody confirms a number. */
function Names({ rows }: { rows: RosterMember[] }) {
  const shown = rows.slice(0, 8).map((m) => m.rsn);
  return (
    <p className="text-foreground">
      {shown.join(', ')}
      {rows.length > shown.length ? ` and ${rows.length - shown.length} more` : ''}
    </p>
  );
}

/**
 * The Roster tab of Manage members: one row per character. The rules (who is listed, the order, what a
 * row or a tick may do) are in lib/manageRoster; this holds the page's state and makes the requests.
 */
export default function ClanRosterClient({ isAdmin, canGrantAdmin = false, rankOrder = [] }: { isAdmin: boolean; canGrantAdmin?: boolean; rankOrder?: string[] }) {
  // One reading of the clock for the page's lifetime, so "6 days ago" and the last played filter can
  // never disagree with each other across a re-render.
  const [now] = useState(() => Date.now());
  const [members, setMembers] = useState<RosterMember[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [inactive, setInactive] = useState<InactivityKey>('any');
  // Null = nobody picked one: by name.
  const [sort, setSort] = useState<RosterSort | null>(null);
  // By id, so ticks survive a refetch, a page and a change of filter.
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ text: string; skipped: BulkResult['skipped'] } | null>(null);
  // The person whose panel is open, by seat id, so a refetch shows their fresh row.
  const [openId, setOpenId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<RosterMember | null>(null);
  const [roleFor, setRoleFor] = useState<{ rows: RosterMember[]; bulk: boolean } | null>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const { confirm, ask, notify } = useDialog();

  async function fetchAll() {
    const res = await clanFetch('/api/admin/clan').catch(() => null);
    if (res?.ok) {
      setMembers(await res.json());
      setState('ready');
    } else {
      // A refetch that fails leaves the rows already drawn; only a first load has nothing to show.
      setState((s) => (s === 'ready' ? s : 'failed'));
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot mount fetch
    void fetchAll();
    // Read after mount, not during render, so the server and client draw the same first frame.
    const fromUrl = parseInactivity(new URLSearchParams(window.location.search).get('inactive'));
    if (fromUrl !== 'any') {
      setInactive(fromUrl);
      if (fromUrl !== 'active') setSort((s) => s ?? { key: 'played', dir: 1 });
    }
    const add = () => setAdding(true);
    window.addEventListener(ADD_SOMEONE_EVENT, add);
    return () => window.removeEventListener(ADD_SOMEONE_EVENT, add);
  }, []);

  function pickInactive(k: InactivityKey) {
    setInactive(k);
    // A quiet option is a cleanup: longest quiet first, unless a sort was already picked.
    if (k !== 'any' && k !== 'active') setSort((s) => s ?? { key: 'played', dir: 1 });
    try {
      const url = new URL(window.location.href);
      if (k === 'any') url.searchParams.delete('inactive');
      else url.searchParams.set('inactive', k);
      window.history.replaceState(window.history.state, '', url);
    } catch {
      // The URL is a convenience; the filter still applies.
    }
  }

  // ── Who is listed ─────────────────────────────────────────────────────────────────────────────

  // Last played and last on plugin per row: the newest across the person's characters on this roster.
  const activity = useMemo(() => memberActivity(members), [members]);
  const alts = useMemo(() => altsOf(members), [members]);
  const inThisView = useMemo(() => members.filter((m) => inView(m, filters.view, alts)), [members, filters.view, alts]);
  const base = useMemo(() => filterRoster(members, filters, alts, now), [members, filters, alts, now]);
  const inactiveCounts = useMemo(
    () => ({ ...inactivityCounts(base.filter(inCleanup).map((m) => daysSince(activity.get(m.id)?.lastPlayed.at ?? null, now))), any: base.length }),
    [base, activity, now],
  );
  const order = sort ?? DEFAULT_SORT;
  const filtered = useMemo(() => sortRoster(filterInactive(base, inactive, activity, now), order, activity, rankOrder), [base, inactive, activity, now, order, rankOrder]);
  const note = useMemo(() => rosterNote(inThisView, filters.view, activity, now), [inThisView, filters.view, activity, now]);
  const showPlayed = useMemo(() => anySeen(inThisView, activity), [inThisView, activity]);

  // The page belongs to one list: another search, filter or sort starts at its first page.
  const listKey = JSON.stringify([filters, inactive, sort]);
  const [paging, setPaging] = useState({ list: listKey, page: 1 });
  const pages = Math.max(1, Math.ceil(filtered.length / ROSTER_PAGE));
  const page = Math.min(paging.list === listKey ? paging.page : 1, pages);
  const from = (page - 1) * ROSTER_PAGE;
  const rows = useMemo(() => filtered.slice(from, from + ROSTER_PAGE), [filtered, from]);
  function goTo(p: number, scroll = false) {
    setPaging({ list: listKey, page: p });
    if (scroll) topRef.current?.scrollIntoView({ block: 'start' });
  }

  const views = useMemo<ViewOption[]>(() => {
    const n = (v: RosterView) => members.filter((m) => inView(m, v, alts)).length;
    const vouch = n('vouch');
    return [
      { key: 'active', label: 'Members', count: n('active') },
      // Only while somebody waits: people who asked your staff to vouch. Their mark opens Joining.
      ...(vouch > 0 ? [{ key: 'vouch' as const, label: 'Awaiting vouch', count: vouch, attn: true }] : []),
      { key: 'guests', label: 'Guests', count: n('guests') },
      { key: 'alts', label: 'Alts', count: n('alts') },
      { key: 'unlinked', label: 'No Anvil account', count: n('unlinked') },
      { key: 'left', label: 'Left', count: n('left') },
      { key: 'all', label: 'All', count: members.length },
    ];
  }, [members, alts]);

  // Ranks are free text pushed by the plugin, so the options are the ones on the roster, most senior first.
  const rankOptions = useMemo(() => {
    const counts = new Map<string, { label: string; n: number }>();
    let unranked = 0;
    for (const m of members) {
      const rank = (m.rank ?? '').trim();
      if (!rank) {
        unranked++;
        continue;
      }
      const key = rank.toLowerCase();
      const c = counts.get(key);
      if (c) c.n++;
      else counts.set(key, { label: rank, n: 1 });
    }
    const place = (k: string) => {
      const i = rankOrder.indexOf(k);
      return i < 0 ? rankOrder.length : i;
    };
    return [
      { value: 'any', label: 'Any rank' },
      ...[...counts].sort((a, b) => place(a[0]) - place(b[0]) || a[0].localeCompare(b[0])).map(([key, c]) => ({ value: key, label: `${c.label} (${c.n})` })),
      ...(unranked ? [{ value: 'none', label: `No rank (${unranked})` }] : []),
    ];
  }, [members, rankOrder]);

  const guestOptions = useMemo(() => {
    const guests = members.filter((m) => m.isGuest && !m.leftAt);
    return GUEST_SUBS.map(([value, label]) => ({ value, label: `${label} (${guests.filter((m) => inGuestSub(m, value)).length})` }));
  }, [members]);

  // ── Export: every row the filters match, not just this page ───────────────────────────────────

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
      activity: activity.get(m.id) ?? UNSEEN,
    }));
  const exportName = (ext: string) => `roster-last-active-${new Date(now).toISOString().slice(0, 10)}${inactive === 'any' ? '' : `-${inactive}`}.${ext}`;
  function save(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }
  function downloadCsv() {
    save(new Blob([`\uFEFF${activityCsv(exportRows(), now)}`], { type: 'text/csv;charset=utf-8' }), exportName('csv'));
  }
  async function downloadXlsx() {
    try {
      const { rosterXlsx } = await import('./rosterXlsx');
      save(await rosterXlsx(exportRows(), now), exportName('xlsx'));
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
    const parts = discordText(title, exportRows(), now);
    const i = discordPart.list === filtered && discordPart.next < parts.length ? discordPart.next : 0;
    try {
      await navigator.clipboard.writeText(parts[i]);
      setDiscordPart({ list: filtered, next: i + 1 < parts.length ? i + 1 : 0 });
      notify(parts.length > 1 ? `Copied message ${i + 1} of ${parts.length}. Choose it again for the next.` : 'Copied for Discord.');
    } catch {
      notify('Your browser blocked the clipboard. Download the CSV instead.', 'error');
    }
  }

  // ── One row ───────────────────────────────────────────────────────────────────────────────────

  /** One request about one row. A refusal is said; it used to look like nothing had happened. */
  async function send(url: string, init: { method: string; body?: unknown }, failed: string) {
    const res = await clanFetch(url, {
      method: init.method,
      ...(init.body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body) }),
    }).catch(() => null);
    if (res?.ok) return fetchAll();
    notify((await res?.json().catch(() => null))?.error || failed, 'error');
  }
  const setGuest = (m: RosterMember, isGuest: boolean) => send(`/api/admin/clan/${m.id}`, { method: 'PATCH', body: { isGuest } }, `Could not change ${m.rsn}. Try again.`);
  const rejoinMember = (m: RosterMember) => send(`/api/admin/clan/${m.id}`, { method: 'PATCH', body: { rejoin: true } }, `Could not re-add ${m.rsn}. Try again.`);
  async function removeMember(m: RosterMember) {
    const ok = await confirm({
      title: m.isGuest ? `Remove ${m.rsn} as a guest?` : `Mark ${m.rsn} as left the clan?`,
      body: m.isGuest
        ? 'Their drops stop posting in your Discord, and playing with the plugin does not bring them back. Their history and results stay. This is one character: remove their others too if they have any here.'
        : 'They come off the active roster. Their history and results stay, and the next roster sync can add them back if they are still in the clan in game.',
      confirmLabel: m.isGuest ? 'Remove guest' : 'Mark as left',
    });
    if (ok) await send(`/api/admin/clan/${m.id}`, { method: 'DELETE' }, `Could not remove ${m.rsn}. Try again.`);
  }

  // "Report to Anvil" — the one thing a clan can do about a CHARACTER a player owns (wrong owner, a
  // rename, a duplicate). Who owns a character is the platform's call: it is that player's in every
  // clan they play in (lib/characterReports). From the clan OWNER the change is made at once and
  // Anvil double-checks it (lib/characterReportActions); the server says which happened.
  async function reportToAnvil(member: RosterMember, kind: 'wrong_owner' | 'rename' | 'merge' | 'other') {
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

  // Ban/unban the member's linked SITE account — they lose all authenticated access immediately
  // (and are refused on next Discord login). Only meaningful for members with a linked userId.
  async function banUser(member: RosterMember) {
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
        body: 'The ban is lifted. They are not added back to the roster by themselves: they rejoin in game, or you add them.',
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

  function actionsFor(m: RosterMember): ActionItem[] {
    const item: Record<RowAction, ActionItem> = {
      rename: { label: 'Rename', onClick: () => setRenaming(m) },
      role: { label: 'Set role', onClick: () => setRoleFor({ rows: [m], bulk: false }), variant: 'gold' },
      promote: { label: 'Promote to member', onClick: () => void setGuest(m, false) },
      demote: { label: 'Demote to guest', onClick: () => void setGuest(m, true) },
      remove: { label: 'Remove from roster', onClick: () => void removeMember(m), variant: 'danger' },
      rejoin: { label: 'Re-add to roster', onClick: () => void rejoinMember(m) },
      'report-owner': { label: 'Report: wrong owner', onClick: () => void reportToAnvil(m, 'wrong_owner'), title: 'Linked to the wrong person: the character is taken off them' },
      'report-rename': { label: 'Report: renamed in game', onClick: () => void reportToAnvil(m, 'rename'), title: 'The character changed its name: history carries over to the new one' },
      'report-merge': { label: 'Report: duplicate', onClick: () => void reportToAnvil(m, 'merge'), title: 'Two roster entries are the same character: Anvil joins them' },
      'report-other': { label: 'Report something else', onClick: () => void reportToAnvil(m, 'other'), title: 'Anything else about the character itself: Anvil staff look at it' },
      ban: { label: 'Ban from this clan', onClick: () => void banUser(m), variant: 'danger', title: 'Remove them and block them from rejoining this clan. Affects this clan only.' },
      unban: { label: 'Unban from this clan', onClick: () => void banUser(m), title: 'Barred from this clan. They keep their account and any other clan they\u2019re in.' },
    };
    const keys = rowActions(m, isAdmin);
    // A line before the reports and before the ban, so a long menu reads as groups.
    const firstReport = keys.find((k) => k.startsWith('report-'));
    return keys.map((k) => ({ ...item[k], separatorBefore: k === firstReport || k === 'ban' || k === 'unban' }));
  }

  async function saveRole(m: RosterMember, role: PendingRole | null): Promise<string | null> {
    const res = await clanFetch(`/api/admin/clan/${m.id}/pending-role`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => null)) ?? {};
    if (!res?.ok) return data.error || 'Could not save the role. Try again.';
    setRoleFor(null);
    notify(
      data.appliedNow
        ? `${m.rsn} has the role now.`
        : role === null
          ? `Saved role cleared for ${m.rsn}.`
          : `Role saved for ${m.rsn}. They get it once they sign in with Discord and are checked.`,
    );
    void fetchAll();
    return null;
  }

  // ── Everyone ticked ───────────────────────────────────────────────────────────────────────────

  const chosen = useMemo(() => members.filter((m) => selected.has(m.id)), [members, selected]);
  const chosenHere = useMemo(() => filtered.reduce((n, m) => n + (selected.has(m.id) ? 1 : 0), 0), [filtered, selected]);

  function tick(ids: number[], on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
    setOutcome(null);
  }

  /**
   * One endpoint for every bulk action (POST /api/admin/clan/bulk): it applies each row's own guards
   * again and answers with the rows it refused, so one refusal never stops the rest.
   */
  async function sendBulk(rowsToSend: RosterMember[], action: BulkAction, extra: { role?: PendingRole | null; reason?: string } = {}) {
    setBusy(true);
    setOutcome(null);
    const sent: Parameters<typeof mergeBulk>[0] = [];
    for (const part of batches(rowsToSend, BULK_MAX)) {
      const res = await clanFetch('/api/admin/clan/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: part.map((m) => m.id), action, ...extra }),
      }).catch(() => null);
      const data = await res?.json().catch(() => null);
      sent.push({ rows: part, answer: res?.ok && data ? data : data?.error || 'the request failed, try again' });
    }
    const result = mergeBulk(sent);
    setBusy(false);
    setOutcome({ text: bulkResultText(action, result, rowsToSend.length, extra.role ?? null), skipped: result.skipped });
    setSelected(new Set());
    void fetchAll();
  }

  async function runBulk(action: BulkAction) {
    const list = chosen;
    const n = list.length;
    if (n === 0 || busy) return;
    if (action === 'set-role') return setRoleFor({ rows: list, bulk: true });
    if (action === 'ban') {
      const reason = await ask({
        title: `Ban ${n} from this clan?`,
        body: 'They are removed and cannot rejoin until you lift it. They keep their account and any other clan they are in. The reason is written into this clan\u2019s history.',
        details: <Names rows={list} />,
        label: 'Reason (optional)',
        placeholder: 'Repeated no-shows after being drafted.',
        multiline: true,
        confirmLabel: 'Ban them',
        tone: 'danger',
      });
      if (reason === null) return; // cancelled
      return sendBulk(list, action, { reason: reason.trim() || undefined });
    }
    const asked: Partial<Record<BulkAction, { title: string; body: string; confirmLabel: string; tone?: 'gold' }>> = {
      remove: {
        title: `Mark ${n} as left the clan?`,
        body: 'They come off the active roster. Their history and results stay, and a roster sync can add them back.',
        confirmLabel: 'Mark as left',
      },
      demote: {
        title: `Demote ${n} to guest?`,
        body: 'They stay reachable and can still be entered into events, but they stop counting towards the roster.',
        confirmLabel: 'Demote',
      },
      unban: {
        title: `Let ${n} rejoin this clan?`,
        body: 'The bans are lifted. They are not added back to the roster by themselves: they rejoin in game, or you add them.',
        confirmLabel: 'Lift the bans',
        tone: 'gold',
      },
    };
    const q = asked[action];
    if (q && !(await confirm({ ...q, details: <Names rows={list} /> }))) return;
    await sendBulk(list, action);
  }

  // ── The page ──────────────────────────────────────────────────────────────────────────────────

  const opened = openId != null ? members.find((m) => m.id === openId) ?? null : null;
  const openedActivity = (opened && activity.get(opened.id)) || UNSEEN;
  const openedJoined = opened ? joinedMs(opened.joinedAt, opened.ingameJoinedOn) : null;

  if (state !== 'ready') {
    return (
      <div className="rounded-xl border border-card-border bg-card-bg px-4 py-12 text-center text-text-muted">
        {state === 'loading' ? (
          'Loading the roster…'
        ) : (
          <>
            <p>The roster did not load.</p>
            <button
              type="button"
              onClick={() => {
                setState('loading');
                void fetchAll();
              }}
              className="mt-3 min-h-11 rounded-lg border border-card-border px-4 text-sm text-foreground hover:border-gold/40"
            >
              Try again
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <div>
      {/* A new clan's roster is empty, and nothing else here says how members get onto it. */}
      {members.length <= 1 && (
        <div className="mb-4 rounded-xl border border-gold/30 bg-gold/10 p-4 text-sm">
          <div className="font-semibold">Load your member list</div>
          <p className="mt-1 text-text-muted">
            Members can&apos;t sign up for events until they&apos;re on it. Install the Anvil plugin in RuneLite, open your clan window in game and press
            the <b className="text-foreground">Anvil</b> button in its title bar. Everyone arrives with their rank.{' '}
            {/* For an admin, the wizard's in-game part: it lists the three things to do and watches for the
                list arriving. A moderator cannot open the wizard. */}
            <ClanLink href={isAdmin ? '/admin/setup?step=game' : '/guide/admin#roster'} className="text-gold hover:underline">
              {isAdmin ? 'Show me the steps' : 'Show me how'}
            </ClanLink>
          </p>
        </div>
      )}

      <RosterFilters
        views={views}
        filters={filters}
        onChange={(patch) => setFilters((f) => ({ ...f, ...patch }))}
        onClear={() => {
          setFilters((f) => ({ ...NO_FILTERS, view: f.view }));
          pickInactive('any');
        }}
        rankOptions={rankOptions}
        guestOptions={guestOptions}
        inactive={inactive}
        inactiveCounts={inactiveCounts}
        onInactive={pickInactive}
        exportMenu={
          <ActionMenu
            label={copied ? 'Copied' : `Export ${filtered.length}`}
            triggerClassName="inline-flex min-h-[38px] w-full items-center justify-center rounded border border-card-border px-4 text-sm font-medium transition-colors hover:border-gold/40 max-md:min-h-11 max-md:px-2"
            wrapperClassName="block"
            items={[
              { label: 'Copy names', title: 'One name per line', onClick: copyNames, disabled: filtered.length === 0 },
              { label: 'Copy as a Discord message', title: 'A list with rank and days, ready to paste in a staff channel', onClick: copyDiscord, disabled: filtered.length === 0 },
              { label: 'Download CSV', separatorBefore: true, title: 'Last played, last on plugin and join dates', onClick: downloadCsv, disabled: filtered.length === 0 },
              { label: 'Download Excel (.xlsx)', title: 'The same columns, sortable and filterable', onClick: () => void downloadXlsx(), disabled: filtered.length === 0 },
            ]}
          />
        }
      />

      {chosen.length > 0 && (
        <BulkBar
          count={chosen.length}
          hidden={chosen.length - chosenHere}
          matching={filtered.length}
          actions={bulkActions(chosen, isAdmin)}
          busy={busy}
          onAction={(a) => void runBulk(a)}
          onAll={() => tick(filtered.map((m) => m.id), true)}
          onClear={() => setSelected(new Set())}
        />
      )}
      {outcome && <BulkOutcome text={outcome.text} skipped={outcome.skipped} onClose={() => setOutcome(null)} />}

      <div ref={topRef} className="mb-2.5 flex scroll-mt-20 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="min-w-0 flex-1 basis-80 text-sm leading-relaxed text-text-muted">
          <b className="text-foreground">{filtered.length === 0 ? 'Nobody matches.' : `${from + 1} to ${from + rows.length} of ${filtered.length}.`}</b> {note.join(' ')}{' '}
          <ClanLink href="/guide/moderator#roster" className="text-gold hover:text-gold-light">
            How the roster stays in sync
          </ClanLink>
        </p>
        <div className="flex items-center gap-2 max-md:w-full">
          <Select
            className="w-48 max-md:w-auto max-md:flex-1 max-md:[&>button]:min-h-11"
            value={order.key}
            onChange={(v) => {
              const key = v as RosterSortKey;
              setSort({ key, dir: SORTS[key].first });
            }}
            ariaLabel="Sort by"
            options={(Object.keys(SORTS) as RosterSortKey[]).filter((k) => k !== 'left' || filters.view === 'left' || filters.view === 'all').map((k) => ({ value: k, label: `Sort: ${SORTS[k].label.toLowerCase()}` }))}
          />
          <button
            type="button"
            onClick={() => setSort({ key: order.key, dir: order.dir === 1 ? -1 : 1 })}
            title="Turn the order round"
            className="min-h-[38px] whitespace-nowrap rounded border border-card-border px-3 text-sm transition-colors hover:border-gold/40 max-md:min-h-11"
          >
            {order.dir === 1 ? SORTS[order.key].up : SORTS[order.key].down}
          </button>
        </div>
      </div>
      {inactive === 'never' && filtered.length > 0 && (
        <p className="mb-3 text-sm text-yellow-400/90">
          Nothing is known about these members yet. An unranked or banned account, or a name change, can cause this, so check with them before removing
          anyone.
        </p>
      )}

      <RosterTable
        rows={rows}
        view={filters.view}
        activity={activity}
        alts={alts}
        now={now}
        showPlayed={showPlayed}
        selected={selected}
        onToggle={(id) => tick([id], !selected.has(id))}
        onTogglePage={() => tick(rows.map((m) => m.id), !rows.every((m) => selected.has(m.id)))}
        sort={order}
        onSort={(k) => setSort((s) => nextSort(s, k))}
        onOpen={setOpenId}
        actionsFor={actionsFor}
        empty="No members match this filter."
      />
      <Pager page={page} pages={pages} onPage={(p) => goTo(p, true)} className="mt-4 justify-center" />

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
            ...(alts.has(opened.id) ? [{ label: 'Alt of', value: alts.get(opened.id) }] : []),
            ...(opened.userRole && STAFF_ROLES.has(opened.userRole)
              ? [{ label: 'Site role', value: opened.userRole === 'editor' ? 'Board builder' : opened.userRole[0].toUpperCase() + opened.userRole.slice(1) }]
              : []),
            { label: 'Last played', value: <SeenCell seen={openedActivity.lastPlayed} rsn={opened.rsn} now={now} kind="played" /> },
            { label: 'Last on plugin', value: <SeenCell seen={openedActivity.lastPlugin} rsn={opened.rsn} now={now} kind="plugin" /> },
            ...(openedJoined != null ? [{ label: 'Joined', value: new Date(openedJoined).toLocaleDateString() }] : []),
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
          actions={actionsFor(opened)}
        />
      )}

      {adding && (
        <AddDialog
          isAdmin={isAdmin}
          onClose={() => setAdding(false)}
          onDone={(rsn) => {
            setAdding(false);
            notify(`${rsn} is on the roster.`);
            void fetchAll();
          }}
        />
      )}
      {renaming && (
        <RenameDialog
          member={renaming}
          others={members}
          onClose={() => setRenaming(null)}
          onDone={() => {
            setRenaming(null);
            void fetchAll();
          }}
        />
      )}
      {roleFor && (
        <RoleDialog
          members={roleFor.rows}
          canGrantAdmin={canGrantAdmin}
          onClose={() => setRoleFor(null)}
          onSave={async (role) => {
            if (!roleFor.bulk) return saveRole(roleFor.rows[0], role);
            setRoleFor(null);
            await sendBulk(roleFor.rows, 'set-role', { role });
            return null;
          }}
        />
      )}
    </div>
  );
}
