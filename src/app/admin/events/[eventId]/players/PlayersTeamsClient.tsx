'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import ClanLink from '@/components/ClanLink';
import ClanMemberPicker from '@/components/ClanMemberPicker';
import DialogFrame from '@/components/DialogFrame';
import BalancePanel from '@/components/BalancePanel';
import DraftControlPanel from '@/components/DraftControlPanel';
import { useTeamStrengths } from '@/hooks/useTeamStrengths';
import type { SurveyQuestionView } from '@/lib/survey';
import TeamEditor from '@/components/TeamEditor';
import PlayerEditor from '@/components/PlayerEditor';
import PlayerBaselineEditor from '@/components/PlayerBaselineEditor';
import PlayerDrawer, { type DrawerSignup } from './PlayerDrawer';
import { useDialog } from '@/components/Confirm';
import { clanFetch, clanUrl } from '@/lib/clanFetch';
import { useTabBadge } from '@/lib/tabBadges';
import { joinCounts, joinSteps, PAID } from '@/lib/joinFlow';
import { draftTurnOrder } from '@/lib/draft';
import { nextTeamColour, type TeamPlacement } from '@/lib/teamPlacement';
import CrowdList from '@/components/eventFrame/CrowdList';
import { joinNames } from '@/lib/gameModes/elimination';
import { STANDINGS_PAGE_SIZE } from '@/lib/standingsWindow';
import { formatGp } from '@/lib/adminEventsFormat';

export interface PTEvent {
  id: number;
  name: string;
  signupsEnabled: boolean;
  signupsAutoApprove: boolean;
  autoEnroll: string | null;
  signupFee: number | null;
  guestSignupFee: number | null;
  teamPlacement: TeamPlacement;
  teamFormation: string;
  startDate: string | null;
  rules: string | null;
  draftStatus: string;
  draftOrder: number[];
  started: boolean;
}
export interface PTTeam {
  id: number;
  name: string;
  color: string;
  captainUserId: number | null;
  /** Elimination (lib/gameModes): the round this team was knocked out in. Its players moved on. */
  outRound?: number | null;
}
export interface PTPlayer {
  id: number;
  name: string;
  teamId: number | null;
  pickNumber: number | null;
  clanMemberId: number | null;
  accountId: number | null;
  /** Their login, when the character is claimed: what makes them able to captain. */
  userId: number | null;
  benched: boolean;
  discord: string | null;
  timezone: string | null;
}

/** One row of GET /api/admin/events/[id]/signups, the parts this page reads. */
interface SignupRow extends DrawerSignup {
  /** The character (`account.id` is its seat in the clan). What a player on the board is matched by. */
  accountId: number | null;
  user: { id: number; displayName: string | null } | null;
  team: { id: number; name: string; color: string } | null;
}

type Filter = 'all' | 'waiting' | 'unpaid' | 'noteam';
const DRAFTING = new Set(['active', 'paused']);

export default function PlayersTeamsClient({
  event,
  teams,
  players,
  locked,
  questions,
  viewer,
}: {
  event: PTEvent;
  teams: PTTeam[];
  players: PTPlayer[];
  locked: boolean;
  /** The board's own sign-up questions, for reading a player's answers. */
  questions: SurveyQuestionView[];
  viewer: { role: string; id: number; confirmationsRequired: number };
}) {
  const router = useRouter();
  const { confirm, ask, notify } = useDialog();
  const [signups, setSignups] = useState<SignupRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'teams' | 'list'>('teams');
  const [filter, setFilter] = useState<Filter>('all');
  const [onClock, setOnClock] = useState<number | null>(null);
  // The person whose panel is open: a player on the board, or a sign-up still waiting for an OK.
  const [open, setOpen] = useState<{ player: number | null; signup: number | null } | null>(null);
  const [adding, setAdding] = useState(false);
  // The repairs the old Teams page held: a team's name and colour, a player's name, their starting stats.
  const [editingTeam, setEditingTeam] = useState<PTTeam | null>(null);
  const [fixing, setFixing] = useState<{ kind: 'name' | 'stats'; player: PTPlayer } | null>(null);

  const perClan = event.teamFormation === 'per_clan';
  const solo = event.teamPlacement === 'solo';
  const hasBoard = !solo;
  const drafting = DRAFTING.has(event.draftStatus);
  const editable = !locked && !event.started;

  const loadSignups = useCallback(async () => {
    const res = await clanFetch(`/api/admin/events/${event.id}/signups`);
    if (res.ok) setSignups(((await res.json()) as { signups: SignupRow[] }).signups);
  }, [event.id]);
  useEffect(() => {
    void loadSignups();
  }, [loadSignups]);
  useEffect(() => {
    if (!drafting) return;
    void clanFetch(`/api/events/${event.id}/draft`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { currentTeamId?: number | null } | null) => setOnClock(d?.currentTeamId ?? null));
  }, [drafting, event.id, players]);

  /** Run one change, then reload everything the page shows. */
  async function run(label: string, url: string, init: { method: string; body?: unknown }, ok?: string) {
    if (busy) return false;
    setBusy(true);
    try {
      const res = await clanFetch(url, {
        method: init.method,
        headers: { 'Content-Type': 'application/json' },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        notify(data.error || `Could not ${label}.`, 'error');
        return false;
      }
      if (ok) notify(ok);
      await loadSignups();
      router.refresh();
      return true;
    } finally {
      setBusy(false);
    }
  }

  const steps = useMemo(() => joinSteps(event), [event]);
  const counts = useMemo(() => joinCounts(event, signups ?? [], players), [event, signups, players]);
  useTabBadge(`/admin/events/${event.id}/players`, signups === null ? null : counts.waiting > 0 ? `${counts.waiting} new` : counts.signedUp);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const pool = players.filter((p) => p.teamId == null);
  const waiting = (signups ?? []).filter((s) => s.status === 'pending');
  const captainOf = (p: PTPlayer) => (p.userId != null ? teams.find((t) => t.captainUserId === p.userId) ?? null : null);

  // What still needs doing, as chips that show who: the only counts worth a click.
  const todo: { filter: Filter; n: number; label: string }[] = [
    { filter: 'waiting' as Filter, n: counts.waiting, label: 'waiting for an OK' },
    { filter: 'unpaid' as Filter, n: counts.notPaid, label: 'not paid' },
    { filter: 'noteam' as Filter, n: counts.noTeam, label: 'without a team' },
  ].filter((t) => t.n > 0);
  const signupOf = (p: PTPlayer) => (signups ?? []).find((s) => s.accountId != null && s.accountId === p.accountId && (s.status === 'approved' || s.status === 'pending')) ?? null;

  /* ---------- people ---------- */
  async function approve(s: SignupRow) {
    await run('let them in', `/api/admin/events/${event.id}/signups/${s.id}`, { method: 'PATCH', body: { action: 'approve' } }, `${s.account.rsn} is in`);
  }
  async function reject(s: SignupRow) {
    const ok = await confirm({ title: `Say no to ${s.account.rsn}?`, body: 'They are told the sign-up was not accepted.', confirmLabel: 'Say no', tone: 'danger' });
    if (ok) await run('say no', `/api/admin/events/${event.id}/signups/${s.id}`, { method: 'PATCH', body: { action: 'reject' } }, `Said no to ${s.account.rsn}`);
  }
  /** An approved sign-up with no player behind it: put them on the board, or close the sign-up. */
  async function removeSignup(s: SignupRow) {
    const ok = await confirm({ title: `Remove ${s.account.rsn} from the event?`, body: 'Their sign-up closes. They can sign up or be added again.', confirmLabel: 'Remove', tone: 'danger' });
    if (ok && (await run('remove them', `/api/admin/events/${event.id}/signups/${s.id}`, { method: 'PATCH', body: { action: 'withdraw' } }, `${s.account.rsn} removed`))) setOpen(null);
  }
  async function approveAll() {
    const ok = await confirm({ title: `Let all ${waiting.length} in?`, body: landsLine(), confirmLabel: `Let ${waiting.length} in`, tone: 'gold' });
    if (!ok) return;
    for (const s of waiting) {
      const done = await run('let them in', `/api/admin/events/${event.id}/signups/${s.id}`, { method: 'PATCH', body: { action: 'approve' } });
      if (!done) return;
    }
    notify(`Let ${waiting.length} in`);
  }
  /* ---------- the draft, set up and started here ---------- */
  // The saved order, healed the way the draft start heals it: gone teams dropped, new ones appended.
  const draftOrder = useMemo(
    () => draftTurnOrder(JSON.stringify(event.draftOrder), teams.map((t) => t.id), event.draftStatus),
    [event.draftOrder, event.draftStatus, teams],
  );
  const moveInOrder = (i: number, by: -1 | 1) => {
    const next = [...draftOrder];
    const j = i + by;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    void run('change the order', `/api/events/${event.id}/draft`, { method: 'POST', body: { action: 'set-order', teamOrder: next } });
  };
  const shuffleOrder = () => {
    const next = [...draftOrder];
    for (let i = next.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [next[i], next[j]] = [next[j], next[i]];
    }
    void run('shuffle the order', `/api/events/${event.id}/draft`, { method: 'POST', body: { action: 'set-order', teamOrder: next } }, 'Order shuffled');
  };
  async function startDraft() {
    const missing = teams.filter((t) => t.captainUserId == null);
    const ok = await confirm({
      title: 'Start the draft?',
      body:
        (missing.length
          ? `${joinNames(missing.map((t) => t.name))} ${missing.length === 1 ? 'has' : 'have'} no captain, so staff pick for ${missing.length === 1 ? 'it' : 'them'}. `
          : 'Captains pick from their own page, in this order, snaking back each round. ') +
        'Nobody can be moved by hand until it ends.',
      confirmLabel: 'Start the draft',
      tone: 'gold',
    });
    if (!ok) return;
    await run('start the draft', `/api/events/${event.id}/draft`, { method: 'POST', body: { action: 'set-order', teamOrder: draftOrder } });
    await run('start the draft', `/api/events/${event.id}/draft`, { method: 'POST', body: { action: 'start' } }, 'The draft is on');
  }

  function landsLine(): string {
    if (perClan) return 'Each goes onto their clan’s team.';
    if (solo) return 'Each plays for themselves.';
    return {
      auto: 'Each goes onto the team with the fewest players.',
      pick: 'Each goes onto the team they picked.',
      draft: 'They wait in the draft pool until captains pick them, or you place them.',
      solo: '',
    }[event.teamPlacement];
  }
  const move = (p: PTPlayer, teamId: number | null, msg: string) => run('move them', `/api/events/${event.id}/players`, { method: 'PATCH', body: { playerId: p.id, teamId } }, msg);
  // One way to set a captain, the same as the team page's (it seats them on the team and lets a
  // moderator do it); the board's team PATCH, which this used, was admin-only and couldn't clear one.
  const makeCaptain = (p: PTPlayer, t: PTTeam) => run('make them captain', `/api/admin/teams/${t.id}/captain`, { method: 'PUT', body: { userId: p.userId } }, `${p.name} is captain of ${t.name}`);
  const stopCaptain = (p: PTPlayer, t: PTTeam) => run('change the captain', `/api/admin/teams/${t.id}/captain`, { method: 'PUT', body: { userId: null } }, `${t.name} has no captain now`);
  const rereadStats = (p: PTPlayer) => run('re-read their stats', `/api/events/${event.id}/players/${p.id}/snapshot`, { method: 'PATCH', body: { resetAll: true } }, `${p.name} counts from their stats now`);
  const pick = (p: PTPlayer) => run('pick them', `/api/events/${event.id}/draft/pick`, { method: 'POST', body: { playerId: p.id } }, `${p.name} picked`);

  const draftAction = (action: 'pause' | 'resume' | 'undo-pick', ok: string) => run('change the draft', `/api/events/${event.id}/draft`, { method: 'POST', body: { action } }, ok);
  const bench = (p: PTPlayer, frozen: boolean) => run('change that', `/api/events/${event.id}/players`, { method: 'PATCH', body: { playerId: p.id, frozen } }, frozen ? `${p.name} is benched` : `${p.name} is back in`);
  async function resetPlayer(p: PTPlayer, how: 'reset' | 'sub-clear' | 'pool' | 'drop') {
    // Before the start nobody has points: removing is just removing.
    if (how === 'drop' && !event.started) {
      if (!(await confirm({ title: `Remove ${p.name} from the event?`, body: 'They come off the board and their sign-up closes. They can sign up or be added again.', confirmLabel: 'Remove', tone: 'danger' }))) return;
      if (await run('remove them', `/api/events/${event.id}/players?playerId=${p.id}`, { method: 'DELETE' }, `${p.name} removed`)) setOpen(null);
      return;
    }
    const what = { reset: 'Start them from zero', 'sub-clear': 'Bench and clear their points', pool: 'Take them off the team', drop: 'Remove them from the event' }[how];
    const ok = await confirm({
      title: `${what}?`,
      body: `${p.name}'s tiles reopen and their proofs stop counting. Tiles the team finished stay finished. This cannot be undone.`,
      confirmLabel: what,
      tone: 'danger',
    });
    if (!ok) return;
    const body = { playerId: p.id, remove: how === 'pool', subOut: how === 'sub-clear', drop: how === 'drop' };
    if (await run('do that', `/api/events/${event.id}/players/reset`, { method: 'POST', body }, `${what}: done`) && how === 'drop') setOpen(null);
  }
  const postTeams = () => run('post the teams', `/api/events/${event.id}/draft`, { method: 'POST', body: { action: 'resend-roster' } }, 'Teams posted to Discord');

  async function addTeam() {
    const name = await ask({ title: 'Add a team', label: 'Team name', placeholder: `Team ${teams.length + 1}`, required: true, confirmLabel: 'Add team' });
    if (!name) return;
    await run('add the team', `/api/events/${event.id}/teams`, { method: 'POST', body: { name: name.trim(), color: nextTeamColour(teams.map((t) => t.color)) } }, `${name.trim()} added`);
  }

  /* ---------- render ---------- */
  const showPool = hasBoard && (pool.length > 0 || (event.teamPlacement === 'draft' && !perClan) || event.teamPlacement === 'pick');
  const teamsWithoutCaptain = teams.filter((t) => t.captainUserId == null);
  const clockTeam = onClock != null ? teamById.get(onClock) ?? null : null;
  // With pages of teams, the one picking comes first; a search finds a team by anyone on it.
  const teamCards = clockTeam && teams.length > STANDINGS_PAGE_SIZE ? [clockTeam, ...teams.filter((t) => t.id !== clockTeam.id)] : teams;
  const namesByTeam = new Map<number, string[]>();
  for (const p of players) if (p.teamId != null) namesByTeam.set(p.teamId, [...(namesByTeam.get(p.teamId) ?? []), p.name]);
  const isDraftBoard = event.teamPlacement === 'draft' && hasBoard && !perClan;
  const strengths = useTeamStrengths({ eventId: event.id, signature: players.map((p) => `${p.id}:${p.teamId ?? ''}`).join(','), enabled: isDraftBoard && !event.started });
  const openPlayer = open?.player != null ? players.find((p) => p.id === open.player) ?? null : null;
  const openSignup = open?.signup != null ? (signups ?? []).find((s) => s.id === open.signup) ?? null : openPlayer ? signupOf(openPlayer) : null;
  const openChip = (p: PTPlayer) => setOpen({ player: p.id, signup: null });
  // Once it has started, how people get in is history: say who is playing.
  const onTeams = players.filter((p) => p.teamId != null).length;
  // "Anvil puts them…" keeps its capital mid-sentence; "Players sign up" does not.
  const lower = (t: string) => (t.startsWith('Anvil') ? t : t.charAt(0).toLowerCase() + t.slice(1));
  const summary = event.started
    ? `${players.length} ${players.length === 1 ? 'player' : 'players'}${hasBoard ? ` on ${teams.length} ${teams.length === 1 ? 'team' : 'teams'}` : ''}.`
    : `${Math.max(players.length, counts.signedUp)} in so far. ${steps
        .filter((st) => st.key !== 'play')
        .map((st, i) => (i === 0 ? st.staff : lower(st.staff)))
        .join(', then ')}.`;

  // NOBODY IS IN YET. An empty board, an empty team box and three links to other pages said nothing
  // about how to start. Until someone is in, the page is the two ways in, and how it goes from there.
  const empty = !event.started && signups !== null && signups.length === 0 && players.length === 0;
  if (empty) {
    const howSentence = steps
      .filter((st) => st.key !== 'play')
      .map((st, i) => (i === 0 ? st.staff : lower(st.staff)))
      .join(', then ');
    const copyLink = async () => {
      const url = `${window.location.origin}${clanUrl(`/events/${event.id}`)}`;
      try {
        await navigator.clipboard.writeText(url);
        notify('Sign-up link copied');
      } catch {
        notify(url);
      }
    };
    const card = 'flex flex-col gap-2 rounded-xl border border-card-border bg-brown-dark/40 p-4';
    const btn = 'rounded-lg border border-card-border px-3 py-1.5 text-sm hover:border-gold/40 hover:text-gold';
    return (
      <div className="space-y-5">
        <section className="rounded-xl border border-gold/30 bg-card-bg p-5">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <span className="h-5 w-1 rounded-full bg-gold" aria-hidden />
            Nobody is in yet
          </h2>
          <p className="mt-1 text-sm text-text-muted">
            How it goes on this board: {howSentence}.{' '}
            <ClanLink href={`/admin/events/${event.id}/settings#tab-signups`} className="text-gold hover:underline underline-offset-2">
              Sign-up dates and form
            </ClanLink>
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {event.signupsEnabled ? (
              <div className={card}>
                <h3 className="text-sm font-semibold">Players sign up themselves</h3>
                <p className="text-sm text-text-muted">
                  The sign-up form is on the event page. Share its link in your clan&rsquo;s Discord and people show up here as they sign up.
                </p>
                <div className="mt-auto flex flex-wrap gap-2 pt-1">
                  <button type="button" onClick={() => void copyLink()} className="rounded-lg bg-gold px-3 py-1.5 text-sm font-semibold text-brown-dark hover:bg-gold-light">
                    Copy sign-up link
                  </button>
                  <ClanLink href={`/events/${event.id}`} className={btn}>
                    Open the event page
                  </ClanLink>
                </div>
              </div>
            ) : (
              <div className={card}>
                <h3 className="text-sm font-semibold">Sign-ups are off</h3>
                <p className="text-sm text-text-muted">On this board only staff put people in. Turn the sign-up form on to let players join themselves.</p>
                <div className="mt-auto pt-1">
                  <ClanLink href={`/admin/events/${event.id}/settings#who-gets-added`} className={btn}>
                    Turn sign-ups on
                  </ClanLink>
                </div>
              </div>
            )}
            <div className={card}>
              <h3 className="text-sm font-semibold">Add players yourself</h3>
              <p className="text-sm text-text-muted">Pick people from the clan roster, or search a name that isn&rsquo;t on it to add them as a guest.</p>
              <div className="mt-auto flex flex-wrap gap-2 pt-1">
                {!locked && (
                  <button type="button" onClick={() => setAdding(true)} className={event.signupsEnabled ? btn : 'rounded-lg bg-gold px-3 py-1.5 text-sm font-semibold text-brown-dark hover:bg-gold-light'}>
                    + Add players
                  </button>
                )}
              </div>
            </div>
          </div>
          {hasBoard && editable && event.teamPlacement !== 'auto' && (
            <p className="mt-4 flex flex-wrap items-center gap-2 text-sm text-text-muted">
              {teams.length === 0 ? 'No teams yet.' : `${teams.length} ${teams.length === 1 ? 'team' : 'teams'} so far.`} You can set them up now or once people are in.
              <button type="button" disabled={busy} onClick={() => void addTeam()} className={`${btn} text-xs`}>
                + Add a team
              </button>
            </p>
          )}
        </section>
        {adding && (
          <AddPlayersDialog
            eventId={event.id}
            teams={teams}
            signature=""
            onClose={() => setAdding(false)}
            onAdded={(msg) => {
              setAdding(false);
              notify(msg);
              void loadSignups();
              router.refresh();
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* How people get in, said once. Changing it is a setting; doing it is this page. */}
      <section className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-card-border bg-card-bg px-4 py-3">
        <p className="min-w-0 flex-1 text-sm text-text-muted">
          {summary}
          {event.started && hasBoard && onTeams < players.length ? ` ${players.length - onTeams} without a team.` : ''}
        </p>
        {todo.map((t) => (
          <button
            key={t.filter}
            type="button"
            onClick={() => {
              setFilter(t.filter);
              setView('list');
            }}
            className="rounded-full border border-gold/40 bg-gold/10 px-2.5 py-0.5 text-xs text-gold hover:bg-gold/20"
          >
            {t.n} {t.label}
          </button>
        ))}
      </section>

      {/* The other pages about the same people, in plain sight (they were a grey line at the foot). */}
      <nav aria-label="More about players" className="-mt-2 flex flex-wrap gap-2">
        {[
          { href: `/admin/events/${event.id}/settings#tab-signups`, label: 'Sign-up dates and form', hint: 'When sign-ups open and close, the form, and the entry fee' },
          { href: `/admin/events/${event.id}/signups`, label: 'Sign-up answers & fees paid', hint: 'Every answer and fee, settle and close them' },
          { href: `/admin/events/${event.id}/settings#prizes`, label: 'Prizes', hint: 'What each place wins' },
          { href: `/admin/events/${event.id}/discord`, label: 'Team channels', hint: 'Discord channels and roles for each team' },
        ].map((l) => (
          <ClanLink
            key={l.href}
            href={l.href}
            title={l.hint}
            className="rounded-lg border border-card-border bg-card-bg px-3 py-1.5 text-sm text-foreground transition-colors hover:border-gold/40 hover:text-gold"
          >
            {l.label} <span className="text-text-muted" aria-hidden>→</span>
          </ClanLink>
        ))}
      </nav>

      {/* Waiting on you: comes before anything else on the page. */}
      {waiting.length > 0 && (
        <section className="rounded-xl border border-gold/40 bg-card-bg">
          <div className="flex flex-wrap items-center gap-3 border-b border-card-border px-4 py-3">
            <span className="h-5 w-1 rounded-full bg-gold" />
            <h2 className="text-sm font-semibold">Waiting for an OK</h2>
            <span className="text-xs text-text-muted">
              {waiting.length} {waiting.length === 1 ? 'person' : 'people'}. {landsLine()}
            </span>
            {waiting.length > 1 && !locked && (
              <button type="button" disabled={busy} onClick={() => void approveAll()} className="ml-auto rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-600 disabled:opacity-50">
                Let all {waiting.length} in
              </button>
            )}
          </div>
          <ul>
            {waiting.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 border-b border-card-border/60 px-4 py-2.5 last:border-0">
                <button type="button" onClick={() => setOpen({ player: null, signup: s.id })} className="flex min-w-0 flex-1 flex-col text-left hover:text-gold">
                  <span className="truncate text-sm">{s.account.rsn}</span>
                  <span className="text-xs text-text-muted">
                    {s.guest ? 'Guest. ' : ''}
                    {s.requestedTeam ? `Wants ${s.requestedTeam.name}. ` : ''}
                    {s.fee ? (PAID.has(s.fee.status) ? 'Paid. ' : `Owes ${formatGp(s.fee.amount)}. `) : ''}
                    See their answers
                  </span>
                </button>
                {!locked && (
                  <>
                    <button type="button" disabled={busy} onClick={() => void approve(s)} className="rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-600 disabled:opacity-50">
                      Let in
                    </button>
                    <button type="button" disabled={busy} onClick={() => void reject(s)} className="rounded-lg border border-card-border px-3 py-1.5 text-xs hover:border-red-400/50 hover:text-red-300 disabled:opacity-50">
                      No
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {hasBoard && (
          <div role="tablist" aria-label="Show as" className="flex gap-1">
            {(['teams', 'list'] as const).map((v) => (
              <button
                key={v}
                role="tab"
                aria-selected={view === v}
                type="button"
                onClick={() => {
                  setView(v);
                  setFilter('all');
                }}
                className={`rounded-full border px-3 py-1 text-xs ${view === v ? 'border-gold/40 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:text-foreground'}`}
              >
                {v === 'teams' ? 'Teams' : 'Everyone'}
              </button>
            ))}
          </div>
        )}
        <span className="text-xs text-text-dim max-sm:hidden">Click anyone to see their answers and fee, or to move them.</span>
        <span className="ml-auto flex flex-wrap gap-2 text-xs">
          {!locked && !drafting && (
            <button type="button" disabled={busy} onClick={() => setAdding(true)} className="rounded-lg border border-card-border px-3 py-1.5 hover:border-gold/40 hover:text-gold disabled:opacity-50">
              + Add players
            </button>
          )}
          {hasBoard && editable && !drafting && (
            <button type="button" disabled={busy} onClick={() => void addTeam()} className="rounded-lg border border-card-border px-3 py-1.5 hover:border-gold/40 hover:text-gold disabled:opacity-50">
              + Add a team
            </button>
          )}
          {hasBoard && teams.length > 0 && players.some((p) => p.teamId != null) && !drafting && (
            <button type="button" disabled={busy} onClick={() => void postTeams()} title="Posts every team and who is on it to the clan's Discord. Use it again after changing a team." className="rounded-lg border border-card-border px-3 py-1.5 hover:border-gold/40 hover:text-gold disabled:opacity-50">
              Post teams to Discord
            </button>
          )}
        </span>
      </div>

      {hasBoard && view === 'teams' ? (
        <>
          {drafting && (
            <section className="flex flex-wrap items-center gap-3 rounded-xl border border-gold/40 bg-card-bg px-4 py-3">
              {clockTeam && <span className="h-3 w-3 rounded-full" style={{ background: clockTeam.color }} />}
              <span className="flex flex-1 flex-col">
                <b className="text-sm">{event.draftStatus === 'paused' ? 'The draft is paused' : clockTeam ? `${clockTeam.name} are picking` : 'The draft is on'}</b>
                <span className="text-xs text-text-muted">Pick for any team from the pool here. Captains pick from their own page.</span>
              </span>
              {!locked && (
                <span className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={() => void draftAction('undo-pick', 'Last pick undone')} className="rounded-lg border border-card-border px-3 py-1.5 text-xs hover:border-gold/40 hover:text-gold disabled:opacity-50">
                    Undo last pick
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void (event.draftStatus === 'paused' ? draftAction('resume', 'The draft is on again') : draftAction('pause', 'The draft is paused'))}
                    className="rounded-lg border border-card-border px-3 py-1.5 text-xs hover:border-gold/40 hover:text-gold disabled:opacity-50"
                  >
                    {event.draftStatus === 'paused' ? 'Resume' : 'Pause'}
                  </button>
                </span>
              )}
              <ClanLink href={`/events/${event.id}/draft`} className="rounded-lg border border-card-border px-3 py-1.5 text-xs hover:border-gold/40 hover:text-gold">
                Draft room
              </ClanLink>
            </section>
          )}
          {drafting && !locked && <DraftControlPanel eventId={event.id} onChanged={() => router.refresh()} />}
          {isDraftBoard && !drafting && editable && !locked && teams.length >= 2 && (
            <section aria-label="Draft order" className="rounded-xl border border-card-border bg-card-bg">
              <div className="flex flex-wrap items-center gap-3 border-b border-card-border px-4 py-3">
                <span className="h-5 w-1 rounded-full bg-gold" />
                <h2 className="text-sm font-semibold">Draft order</h2>
                <span className="text-xs text-text-muted">First pick first. It snakes back each round.</span>
                <span className="ml-auto flex gap-2">
                  <button type="button" disabled={busy} onClick={shuffleOrder} className="rounded-lg border border-card-border px-3 py-1.5 text-xs hover:border-gold/40 hover:text-gold disabled:opacity-50">
                    Shuffle
                  </button>
                  <button
                    type="button"
                    disabled={busy || pool.length === 0}
                    title={pool.length === 0 ? 'Nobody is in the pool to pick' : undefined}
                    onClick={() => void startDraft()}
                    className="rounded-lg bg-gold px-3 py-1.5 text-xs font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50"
                  >
                    Start the draft
                  </button>
                </span>
              </div>
              <ol className="flex flex-wrap gap-2 px-4 py-3">
                {draftOrder.map((id, i) => {
                  const t = teamById.get(id);
                  if (!t) return null;
                  return (
                    <li key={id} className="flex items-center gap-1.5 rounded-lg border border-card-border bg-brown-dark/40 py-1 pl-2.5 pr-1 text-sm">
                      <span className="font-mono text-xs text-text-dim">{i + 1}</span>
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.color }} />
                      <span>{t.name}</span>
                      {t.captainUserId == null && <span className="text-xs text-gold/80">no captain</span>}
                      <span className="ml-1 flex">
                        <button type="button" aria-label={`Move ${t.name} earlier`} disabled={busy || i === 0} onClick={() => moveInOrder(i, -1)} className="rounded px-1.5 text-text-muted hover:text-gold disabled:opacity-30">
                          ‹
                        </button>
                        <button type="button" aria-label={`Move ${t.name} later`} disabled={busy || i === draftOrder.length - 1} onClick={() => moveInOrder(i, 1)} className="rounded px-1.5 text-text-muted hover:text-gold disabled:opacity-30">
                          ›
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          {isDraftBoard && !drafting && editable && teams.length >= 2 && (
            <BalancePanel
              eventId={event.id}
              rules={event.rules}
              teams={teams.map((t) => ({ id: t.id, name: t.name, color: t.color }))}
              strengths={strengths}
              draftStatus={event.draftStatus}
              editLocked={locked}
              onChanged={() => router.refresh()}
            />
          )}
          {isDraftBoard && !drafting && editable && teams.length > 0 && teamsWithoutCaptain.length > 0 && (
            <p className="rounded-lg border border-gold/30 bg-gold/5 px-4 py-2.5 text-sm text-gold">
              {teamsWithoutCaptain.length === teams.length ? 'No team has a captain yet.' : `${joinNames(teamsWithoutCaptain.map((t) => t.name))} ${teamsWithoutCaptain.length === 1 ? 'has' : 'have'} no captain yet.`}{' '}
              <span className="text-text-muted">Click a name in the pool to make them captain, or you pick for those teams in the draft.</span>
            </p>
          )}
          <div className={showPool ? 'grid items-start gap-3 lg:grid-cols-[260px_minmax(0,1fr)]' : ''}>
            {showPool && (
              <section className="flex flex-col gap-2 rounded-xl border border-dashed border-card-border pb-3">
                <div className="flex items-center gap-2 border-b border-card-border px-3 py-2.5">
                  <b className="flex-1 text-sm">{event.teamPlacement === 'draft' ? 'Draft pool' : 'No team yet'}</b>
                  <span className="text-xs text-text-muted">{pool.length}</span>
                </div>
                <p className="px-3 text-xs text-text-muted">
                  {pool.length === 0
                    ? event.teamPlacement === 'draft'
                      ? 'Nobody is waiting to be picked.'
                      : 'Everyone is on a team.'
                    : drafting
                      ? `${clockTeam ? clockTeam.name + ' pick' : 'Pick'} from here.`
                      : 'Click a name to put them on a team.'}
                </p>
                {!locked && !drafting && pool.length > 0 && event.teamPlacement === 'auto' && (
                  <div className="px-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void run('place them', `/api/admin/events/${event.id}/place-pool`, { method: 'POST', body: { placement: 'as-set' } }, 'Placed on the smallest teams')}
                      className="rounded-lg border border-gold/40 px-3 py-1.5 text-xs text-gold hover:bg-gold/10 disabled:opacity-50"
                    >
                      Put them on the smallest teams
                    </button>
                  </div>
                )}
                <CrowdList rows={pool} browse inCard noun="players" namesOf={(p) => p.name} render={(list) => (
                <div className="flex flex-col gap-1.5 px-2">
                  {list.map((p) => (
                    <div key={p.id} className="flex items-center gap-1.5">
                      <PlayerChip p={p} onOpen={() => openChip(p)} captainOf={captainOf(p)} />
                      {drafting && event.draftStatus === 'active' && !locked && (
                        <button type="button" disabled={busy} onClick={() => void pick(p)} className="rounded-lg border border-gold/40 px-2.5 py-1 text-xs text-gold hover:bg-gold/10 disabled:opacity-50">
                          Pick
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                )} />
              </section>
            )}
            <div>
            <CrowdList rows={teamCards} browse noun="teams" namesOf={(t) => [t.name, ...(namesByTeam.get(t.id) ?? [])]} render={(list) => (
            <div className="grid items-start gap-3 [grid-template-columns:repeat(auto-fill,minmax(210px,1fr))]">
              {list.map((t) => {
                const members = players.filter((p) => p.teamId === t.id).sort((a, b) => Number(captainOf(b)?.id === t.id) - Number(captainOf(a)?.id === t.id));
                return (
                  <section key={t.id} className={`flex flex-col gap-2 rounded-xl border bg-card-bg pb-3 ${onClock === t.id ? 'border-gold' : 'border-card-border'} ${t.outRound ? 'opacity-60' : ''}`}>
                    <div className="flex items-center gap-2 border-b border-card-border px-3 py-2.5">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.color }} />
                      <ClanLink href={`/admin/events/${event.id}/teams/${t.id}`} title="This team's page: its captain, its board, its proofs" className="flex-1 truncate text-sm font-semibold hover:text-gold">
                        {t.name}
                      </ClanLink>
                      {t.outRound && <span className="shrink-0 rounded-full bg-accent-red/15 px-1.5 text-[10.5px] text-accent-red">Out in round {t.outRound}</span>}
                      <span className="text-xs text-text-muted">{members.length}</span>
                      {editable && (
                        <button type="button" onClick={() => setEditingTeam(t)} title="Name, colour and captain" className="rounded px-1.5 text-xs text-text-muted hover:text-gold">
                          Edit
                        </button>
                      )}
                    </div>
                    <div className="flex flex-col gap-1.5 px-2">
                      {members.length ? (
                        members.map((p) => <PlayerChip key={p.id} p={p} onOpen={() => openChip(p)} captainOf={captainOf(p)} />)
                      ) : (
                        <span className="px-1 py-1 text-xs text-text-muted">{event.teamPlacement === 'draft' && !perClan && !event.started ? 'Needs a captain' : 'Nobody yet'}</span>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
            )} />
              {teams.length === 0 && (
                <p className="rounded-xl border border-card-border bg-card-bg p-4 text-sm text-text-muted">
                  {event.teamPlacement === 'auto' ? 'No teams yet. Anvil makes them as people get in.' : 'No teams yet. Add one to start.'}
                </p>
              )}
            </div>
          </div>
        </>
      ) : (
        <PeopleList
          signups={signups}
          filter={filter}
          onClear={() => setFilter('all')}
          players={players}
          teamById={teamById}
          onOpen={(o) => setOpen(o)}
        />
      )}


      {open && (openPlayer || openSignup) && (
        <PlayerDrawer
          player={openPlayer}
          signup={openSignup}
          teams={teams}
          captainOf={openPlayer ? captainOf(openPlayer) : null}
          questions={questions}
          started={event.started}
          drafting={drafting}
          locked={locked}
          busy={busy}
          viewer={viewer}
          onClose={() => setOpen(null)}
          actions={{
            move: (teamId) => openPlayer && void move(openPlayer, teamId, teamId == null ? `${openPlayer.name} has no team now` : `${openPlayer.name} moved to ${teamById.get(teamId)?.name ?? 'the team'}`),
            makeCaptain: (t) => openPlayer && void makeCaptain(openPlayer, t),
            stopCaptain: (t) => openPlayer && void stopCaptain(openPlayer, t),
            editName: () => openPlayer && setFixing({ kind: 'name', player: openPlayer }),
            editStartingStats: () => openPlayer && setFixing({ kind: 'stats', player: openPlayer }),
            rereadStats: () => openPlayer && void rereadStats(openPlayer),
            bench: (on) => openPlayer && void bench(openPlayer, on),
            reset: (how) => openPlayer && void resetPlayer(openPlayer, how),
            approve: () => openSignup && void approve(openSignup).then(() => setOpen(null)),
            putOnBoard: () => openSignup && void approve(openSignup),
            removeSignup: () => openSignup && void removeSignup(openSignup),
            reject: () => openSignup && void reject(openSignup).then(() => setOpen(null)),
            reloadSignups: () => void loadSignups(),
          }}
        />
      )}

      {editingTeam && (
        <TeamEditor
          eventId={event.id}
          team={editingTeam}
          eventTeams={teams}
          onClose={() => setEditingTeam(null)}
          onSaved={() => {
            setEditingTeam(null);
            router.refresh();
          }}
        />
      )}
      {fixing?.kind === 'name' && (
        <PlayerEditor
          eventId={event.id}
          player={{ id: fixing.player.id, name: fixing.player.name, discord: fixing.player.discord, timezone: fixing.player.timezone }}
          onClose={() => setFixing(null)}
          onSaved={() => {
            setFixing(null);
            router.refresh();
          }}
        />
      )}
      {fixing?.kind === 'stats' && (
        <PlayerBaselineEditor
          eventId={event.id}
          playerId={fixing.player.id}
          playerName={fixing.player.name}
          onClose={() => setFixing(null)}
          onSaved={() => router.refresh()}
        />
      )}
      {adding && (
        <AddPlayersDialog
          eventId={event.id}
          teams={teams}
          signature={players.map((p) => `${p.id}:${p.teamId ?? ''}`).join(',')}
          onClose={() => setAdding(false)}
          onAdded={(msg) => {
            setAdding(false);
            notify(msg);
            void loadSignups();
            router.refresh();
          }}
        />
      )}
    </div>
  );
}


function PlayerChip({ p, onOpen, captainOf }: { p: PTPlayer; onOpen: () => void; captainOf: PTTeam | null }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-card-border/70 bg-background/40 px-2.5 py-1.5 text-left text-sm transition-colors hover:border-gold/40"
    >
      <span className="truncate">{p.name}</span>
      {captainOf && <span className="rounded-full border border-gold/40 px-1.5 text-[11px] text-gold">Captain</span>}
      {p.benched && <span className="text-[11px] text-text-muted">Benched</span>}
    </button>
  );
}

/** Add people to the board: clan members from the roster, or anyone by name. Onto a team or none. */
function AddPlayersDialog({
  eventId,
  teams,
  signature,
  onClose,
  onAdded,
}: {
  eventId: number;
  teams: PTTeam[];
  signature: string;
  onClose: () => void;
  onAdded: (msg: string) => void;
}) {
  const [ids, setIds] = useState<number[]>([]);
  const [picked, setPicked] = useState<{ id: number; rsn: string }[]>([]);
  /** People who are not on the roster, added by name. */
  const [names, setNames] = useState<string[]>([]);
  const [teamId, setTeamId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function add() {
    const rows = [...ids.map((clanMemberId) => ({ clanMemberId })), ...names.map((name) => ({ name }))];
    if (!rows.length) return;
    setBusy(true);
    setError('');
    const res = await clanFetch(`/api/events/${eventId}/players${teamId != null ? `?teamId=${teamId}` : ''}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rows),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setError(((await res?.json().catch(() => ({}))) as { error?: string })?.error || 'Could not add them.');
      return;
    }
    onAdded(rows.length === 1 ? `Added ${picked[0]?.rsn ?? names[0] ?? 'them'}` : `Added ${rows.length}`);
  }
  const total = ids.length + names.length;
  const chip = 'flex items-center gap-1.5 rounded-full border border-gold/40 bg-gold/10 px-2.5 py-1 text-xs text-gold hover:border-red-400/50 hover:text-red-300';
  return (
    <DialogFrame
      dirty={total > 0}
      onClose={onClose}
      ariaLabel="Add players"
      overlayClassName="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/60 p-4 pt-[8vh]"
      panelClassName="w-full max-w-lg rounded-xl border border-card-border bg-card-bg p-5 shadow-2xl"
    >
      {(close) => (
        <div className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">Add players</h2>
          <ClanMemberPicker mode="multi" eventId={eventId} refreshKey={signature} value={ids} onChange={(v, m) => {
            setIds(v);
            setPicked(m);
          }} preferLinked disableEnrolled onAddName={(n) => setNames((was) => (was.some((w) => w.toLowerCase() === n.toLowerCase()) ? was : [...was, n]))} />
          {total > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-text-muted">Adding</span>
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                {picked.map((m) => (
                  <button key={m.id} type="button" aria-label={`Don't add ${m.rsn}`} onClick={() => {
                    setIds((v) => v.filter((id) => id !== m.id));
                    setPicked((v) => v.filter((x) => x.id !== m.id));
                  }} className={chip}>
                    {m.rsn} <span aria-hidden>✕</span>
                  </button>
                ))}
                {names.map((n) => (
                  <button key={n} type="button" aria-label={`Don't add ${n}`} onClick={() => setNames((v) => v.filter((x) => x !== n))} className={chip}>
                    {n} <span className="text-text-muted">new guest</span> <span aria-hidden>✕</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {teams.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-text-muted">Onto</span>
              <div className="flex flex-wrap gap-1.5">
                {[{ id: null as number | null, name: 'No team yet', color: '' }, ...teams.filter((t) => !t.outRound)].map((t) => (
                  <button
                    key={t.id ?? 'none'}
                    type="button"
                    onClick={() => setTeamId(t.id)}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${teamId === t.id ? 'border-gold/50 bg-gold/10 text-gold' : 'border-card-border hover:border-gold/40'}`}
                  >
                    {t.color && <span className="h-2 w-2 rounded-full" style={{ background: t.color }} />}
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {error && <p className="text-sm text-accent-red">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={close} className="rounded-lg border border-card-border px-3 py-1.5 text-sm">
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || total === 0}
              onClick={() => void add()}
              className="rounded-lg bg-gold px-3 py-1.5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50"
            >
              {busy ? 'Adding…' : `Add${total > 1 ? ` ${total}` : ''}`}
            </button>
          </div>
        </div>
      )}
    </DialogFrame>
  );
}

function PeopleList({
  signups,
  filter,
  onClear,
  players,
  teamById,
  onOpen,
}: {
  signups: SignupRow[] | null;
  filter: Filter;
  onClear: () => void;
  players: PTPlayer[];
  teamById: Map<number, PTTeam>;
  onOpen: (o: { player: number | null; signup: number | null }) => void;
}) {
  if (signups == null) return <p className="text-sm text-text-muted">Loading…</p>;
  const live = signups.filter((s) => s.status === 'pending' || s.status === 'approved');
  // Players added by staff have no sign-up; they still belong on the list.
  const signedAccounts = new Set(live.map((s) => s.accountId));
  const added = players.filter((p) => p.accountId == null || !signedAccounts.has(p.accountId));
  const playerOfAccount = new Map(players.filter((p) => p.accountId != null).map((p) => [p.accountId!, p.id]));
  type Row = { key: string; open: { player: number | null; signup: number | null }; name: string; status: string; team: { name: string; color: string } | null; fee: string; waiting: boolean; unpaid: boolean; noTeam: boolean };
  const rows: Row[] = [
    ...live.map((s) => ({
      key: `s${s.id}`,
      open: { player: (s.accountId != null ? playerOfAccount.get(s.accountId) : null) ?? null, signup: s.id },
      name: s.account.rsn,
      status: s.status === 'pending' ? 'Waiting for an OK' : 'In',
      team: s.team,
      fee: !s.fee ? 'Free' : PAID.has(s.fee.status) ? 'Paid' : s.fee.status === 'reported' ? 'Says they paid' : s.fee.status === 'collected' ? 'Collected, needs an OK' : `Owes ${formatGp(s.fee.amount)}`,
      waiting: s.status === 'pending',
      unpaid: s.status === 'approved' && !!s.fee && !PAID.has(s.fee.status),
      noTeam: s.status === 'approved' && !s.team,
    })),
    ...added.map((p) => {
      const t = p.teamId != null ? teamById.get(p.teamId) ?? null : null;
      return { key: `p${p.id}`, open: { player: p.id, signup: null }, name: p.name, status: 'Added by staff', team: t, fee: '', waiting: false, unpaid: false, noTeam: !t };
    }),
  ].filter((r) => (filter === 'waiting' ? r.waiting : filter === 'unpaid' ? r.unpaid : filter === 'noteam' ? r.noTeam : true));
  const label = { all: '', waiting: 'people waiting for an OK', unpaid: 'people who have not paid', noteam: 'people with no team yet' }[filter];
  return (
    <section className="overflow-hidden rounded-xl border border-card-border bg-card-bg">
      {filter !== 'all' && (
        <div className="flex items-center gap-3 border-b border-card-border px-4 py-2.5 text-sm">
          <span className="text-text-muted">Showing {label}.</span>
          <button type="button" onClick={onClear} className="text-gold hover:underline">
            Show everyone
          </button>
        </div>
      )}
      {rows.length === 0 && <p className="px-4 py-6 text-center text-sm text-text-muted">Nobody here.</p>}
      <CrowdList rows={rows} browse inCard noun="people" namesOf={(r) => [r.name, r.team?.name ?? '']} render={(list) => <>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,1fr)] gap-3 border-b border-card-border px-4 py-2 text-xs text-text-dim max-sm:hidden">
        <span>Player</span>
        <span>Where they are</span>
        <span>Team</span>
        <span>Entry fee</span>
      </div>
      {list.map((r) => (
        <button
          type="button"
          key={r.key}
          onClick={() => onOpen(r.open)}
          className="grid w-full grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,1fr)] items-center gap-3 border-b border-card-border/60 px-4 py-2.5 text-left text-sm last:border-0 hover:bg-brown-light/40 max-sm:grid-cols-2"
        >
          <span className="truncate">{r.name}</span>
          <span className={r.waiting ? 'text-gold' : 'text-text-muted'}>{r.status}</span>
          <span className="flex items-center gap-1.5 truncate">
            {r.team ? (
              <>
                <span className="h-2 w-2 rounded-full" style={{ background: r.team.color }} />
                {r.team.name}
              </>
            ) : (
              <span className="text-text-muted">No team yet</span>
            )}
          </span>
          <span className={r.unpaid ? 'text-gold' : 'text-text-muted'}>{r.fee}</span>
        </button>
      ))}
      </>} />
    </section>
  );
}
