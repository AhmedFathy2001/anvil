import { resolvePluginClan } from '@/lib/auth';
import { NextResponse } from 'next/server';

import { configFor as configRoute } from '@/app/api/plugin/config/route';
import { GET as weeklyRoute } from '@/app/api/plugin/weekly-leaderboard/route';
import { type BriefFacts, type BriefLine, composeBrief, pollBriefLine } from '@/lib/chatBrief';
import { getChatFeedPrefs } from '@/lib/chatFeed';
import { effectiveBrief, effectiveLook } from '@/lib/chatLook';
import { listClanEvents } from '@/lib/clanEvents';
import { openPollsFor } from '@/lib/clanPollsDb';
import { goalsWithProgress } from '@/lib/goals';
import { streakForAccount } from '@/lib/activityStreaks';
import { streakBriefLine } from '@/lib/activityStreak';
import { playedCharacter, resolvePluginCharacter } from '@/lib/pluginAccount';
import { pluginRoster } from '@/lib/pluginRoster';
import { briefNoticeLine } from '@/lib/notices';
import { unseenReleaseLine } from '@/lib/releases';
import type { BoardSummary } from '@/lib/pluginBoards';
import type { HomeConfig } from '@/lib/pluginUi/homeUi';
import { viewerPlayerId } from '@/lib/pluginUi/load';
import { rateLimitByKey } from '@/lib/rate-limit';
import { supporterForUser } from '@/lib/supporter';

export const dynamic = 'force-dynamic';

// GET /api/plugin/brief — what the plugin prints once per login (lib/chatBrief), and the palette it
// colours every Anvil chat line with (lib/chatLook) until the next one. Built from the same answers
// the Clan tab is (the config and weekly routes, for this caller), so the two never disagree.

const nearlyDone = (t: { complete: boolean; current: number; goal: number }) =>
  !t.complete && t.goal > 1 && t.current < t.goal && t.current / t.goal >= 0.75;

/** A vote open in the clan this character is playing for, that they can make and haven't. */
async function pollLine(request: Request, userId: number, now: number): Promise<BriefLine | null> {
  const [clan, playerId] = await Promise.all([resolvePluginClan(request, userId), viewerPlayerId(request)]);
  if (!clan || playerId == null) return null;
  const { polls, canVote } = await openPollsFor(clan.id, playerId);
  return canVote ? pollBriefLine(polls, now) : null;
}

export async function GET(request: Request) {
  const who = await resolvePluginCharacter(request);
  if (!who) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const limit = await rateLimitByKey('brief', String(who.accountId), { limit: 10, windowMs: 10 * 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many' }, { status: 429 });

  const [prefs, supporter] = await Promise.all([getChatFeedPrefs(who.userId), supporterForUser(who.userId).catch(() => null)]);
  const tier = supporter?.tier.id ?? null;
  const look = effectiveLook(prefs, tier);
  if (!prefs.login) return NextResponse.json({ lines: [], look });

  const items = effectiveBrief(prefs, tier);
  const facts: BriefFacts = { bingo: null, weeklies: [], clanEvents: [], goal: null };
  const now = Date.now();
  const me = playedCharacter(request);

  // Ask for every live board (X-Anvil-Boards), so the brief can name them all, not just the active one.
  const headers = new Headers(request.headers);
  headers.set('x-anvil-boards', '1');
  const res = await configRoute(new Request(request.url, { headers }));
  const cfg = res.ok ? ((await res.json()) as HomeConfig & { boards?: BoardSummary[]; event?: { startDate: string | null; endDate: string | null; forceEndedAt?: string | null } | null }) : null;

  const ev = cfg?.event;
  const at = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);
  const live = !!ev && !ev.forceEndedAt && !(at(ev.startDate) > now) && !(at(ev.endDate) <= now);
  if (live && ev && (items.includes('bingo') || items.includes('tiles'))) {
    const roster = await pluginRoster(request, ev.id, { query: '', team: null, page: 1, pageSize: 50 }).catch(() => null);
    const teams = roster && roster.mode === 'teams' ? roster.teams : [];
    // A players board (solo, or one-person teams): your best line among however many entrants.
    const playersBoard = roster && roster.mode === 'players' ? roster : null;
    const mine = playersBoard ? { rank: playersBoard.you?.rank ?? null } : teams.find((t) => t.yours) ?? null;
    const flat = (cfg?.panel?.tiles ?? []).flatMap((t) => [t, ...(t.parts ?? [])]);
    facts.bingo = {
      name: ev.name,
      rank: mine?.rank ?? null,
      teams: playersBoard ? playersBoard.total : teams.length,
      solo: !!playersBoard,
      nearly: flat.filter(nearlyDone).map((t) => t.label),
    };
  }

  if (items.includes('bingo') && cfg?.boards) {
    const activeId = live && ev ? ev.id : null;
    const others = cfg.boards.filter((b) => b.eventId !== activeId);
    if (others.length) facts.others = others.map((b) => ({ name: b.name, rank: b.rank ?? null, of: b.of ?? 0, done: b.tilesComplete, total: b.tilesTotal, points: b.pointsScored }));
  }

  if (items.includes('weekly')) {
    const liveWeeklies = (cfg?.panel?.weeklies ?? []).filter((w) => w.status === 'active').slice(0, 2);
    // Only competitions this character is entered in: a guest or a member who opted out would
    // otherwise hear "not on the board yet" about a week they cannot be on.
    const rows = await Promise.all(
      liveWeeklies.map(async (w) => {
        const url = new URL(request.url);
        url.pathname = '/api/plugin/weekly-leaderboard';
        url.search = `?id=${w.id}${me ? `&rsn=${encodeURIComponent(me.rsn)}` : ''}`;
        const r = await weeklyRoute(new Request(url, { headers: request.headers }));
        type Row = { rank: number; gained: number };
        const b = r.ok ? ((await r.json()) as { entries?: Row[]; you?: Row | null; entry?: { optedOut: boolean } | null }) : null;
        if (!b?.entry || b.entry.optedOut) return null;
        const you = b?.you ?? null;
        const ahead = you && you.rank > 1 ? (b?.entries ?? []).find((e) => e.rank === you.rank - 1)?.gained ?? null : null;
        const kind = w.type === 'skill' ? 'SOTW' : w.type === 'efficiency' ? 'EOTW' : w.type === 'hunt' ? 'Item hunt' : 'BOTW';
        return {
          label: `${kind} ${w.metricLabel}`,
          unit: w.type === 'skill' ? ('XP' as const) : w.type === 'efficiency' ? ('h' as const) : w.type === 'hunt' ? (w.rushRules?.length ? ('points' as const) : ('drops' as const)) : ('KC' as const),
          rank: you?.rank ?? null,
          gained: you?.gained ?? 0,
          ahead,
        };
      }),
    );
    facts.weeklies = rows.filter((w) => w != null);
  }

  if (items.includes('clanEvents') && cfg?.activeClan?.slug) {
    // The tenant /config just answered for, resolved the same way from the same request and token —
    // not re-guessed from the slug, which a clan and a creator space may share (and /config reports a
    // friends host as 'creator', so its display kind is no namespace either).
    const resolved = await resolvePluginClan(request, who.userId);
    const clan = resolved && resolved.slug === cfg.activeClan.slug ? resolved : null;
    if (clan) {
      const list = await listClanEvents(clan.id, { userId: who.userId, now, withinDays: 1 });
      facts.clanEvents = list.map((e) => ({ title: e.title, startsInMin: Math.round((Date.parse(e.occurrence.start) - now) / 60_000) }));
    }
  }

  if (items.includes('goals') && me) {
    const goals = await goalsWithProgress(who.accountId, me.rsn).catch(() => []);
    const best = goals
      .filter((g) => !g.done && g.current != null && g.of > 0)
      .map((g) => ({ text: g.label, pct: ((g.current as number) / g.of) * 100 }))
      .sort((a, b) => b.pct - a.pct)[0];
    facts.goal = best ?? null;
  }

  if (items.includes('streak')) {
    facts.streak = await streakForAccount(who.accountId)
      .then(streakBriefLine)
      .catch(() => null);
  }

  // A release this login hasn't seen goes first, once (lib/releases).
  const whatsNew = await unseenReleaseLine(who.userId).catch(() => null);
  // Then a notice from Anvil marked for the brief, once each (lib/notices). Text only, no link.
  const notice = await briefNoticeLine(who.userId).catch(() => null);
  const vote = await pollLine(request, who.userId, now).catch(() => null);
  const lines = composeBrief(items, facts);
  const lead = [
    ...(notice ? [{ tone: 'warn' as const, text: notice }] : []),
    ...(vote ? [vote] : []),
    ...(whatsNew ? [{ tone: 'info' as const, text: whatsNew }] : []),
  ];
  return NextResponse.json({ lines: [...lead, ...lines], look });
}
