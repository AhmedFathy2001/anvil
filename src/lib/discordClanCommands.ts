// The clan-wide slash commands: /sotw, /botw, /eff, /coffer, /clog, /luck.
//
// These sit alongside /bingo (lib/discordCommands) but answer about the CLAN rather than one board,
// so they don't resolve an event — they need the clan and, for the personal views, who is asking.
// lib/discordCommands owns the protocol envelope (ephemeral + Share button, the branded footer) and
// calls these through CLAN_COMMANDS; everything here just builds embeds from the same server-side
// functions the website and the plugin already use, so a number can never disagree across surfaces.
//
// One of these WRITES: /coffer add|remove records a manual coffer adjustment. It is the bot's only
// write, and it is gated on the member's SITE role in this clan (treasurer/admin/owner in
// clan_staff) — never a Discord role — mirroring verifyFeeCollector exactly, because it is the same
// job: this is the clan's money and rank alone has never conferred it.

import { and, desc, eq, isNull, ne } from 'drizzle-orm';

import { db } from '@/db';
import { normalizeRsn } from '@/lib/auth';
import { clanRoster, memberClog, memberClogItems, memberClogKc, memberPersonalBests, weeklyCompetitions } from '@/db/schema';

import {
  EMBED_COLOR,
  LIMIT,
  clamp,
  code,
  field,
  statField,
  type DiscordEmbed,
} from '@/lib/discordEmbeds';
import { fmt, type DiscordDict } from '@/lib/discordI18n';
import { rosterClanSeat } from '@/lib/seatScope';
import { anvilContext, levelGrid, ownCharacters, resolvePublicPlayer, untrackedStats, type PublicPlayer } from '@/lib/discordPublicStats';
import { resolveInvoker, resolveRosterPlayer, type ClanContext, type InvokerIdentity } from '@/lib/discordContext';
import { clanMarkUrl } from '@/lib/clanMarkUrl';

import { competitionIconUrl, itemIconUrl, bossIconUrl, wikiImageUrl } from '@/lib/tileIcons';
import { discordAssetUrl } from '@/lib/seo';
import { clogPageItems, clogPageIndex, clogPageNames } from '@/lib/clogDataset';
import { matchBestsToPages, titleCaseActivity } from '@/lib/clogProfile';
import { clogImageQuery } from '@/lib/clogImage';
import { killcountsForPage } from '@/lib/clogKillcounts';
import { resolveClogPage, searchClogPages } from '@/lib/clogPageSearch';
import { statSnapshotOf } from '@/lib/roster';
import { getEffectiveParticipants } from '@/lib/weekly';
import { competitionBoard } from '@/lib/itemHuntDb';
import { huntIconFor, huntScoresPoints } from '@/lib/itemHunt';
import { weeklyGain, weeklyMetricLabel } from '@/lib/weeklyLabels';
import { weeklyStatus, weeklyUnit } from '@/lib/weeklyStage';
import { listMembers, getAccountProfile } from '@/lib/memberProfile';
import { formatPersonalBest } from '@/lib/clogRead';
import {
  clanHasCoffer,
  getCofferBalance,
  listCofferEntries,
  recordAdjustment,
  recordDonations,
  topDonors,
} from '@/lib/coffer';
import { cofferLine } from '@/lib/cofferFeedText';
import { formatGp } from '@/lib/adminEventsFormat';
import { clanGrant, type ClanGrant } from '@/lib/clanGrants';
import { atLeast } from '@/lib/clanRoles';
import { getLuckBoards, getMemberLuck } from '@/lib/clogLuckBoard';
import { formatCount, formatNet, formatOdds } from '@/lib/clogLuck';
import { gameGuideCommand } from '@/lib/discordGameGuides';
import { guideCommand } from '@/lib/discordGuides';

const STATS_ICON = wikiImageUrl('Stats_icon.png');
const CLOG_ITEM_ID = 22711; // Collection log
const COINS_ITEM_ID = 995;

// ── Shared furniture ──────────────────────────────────────────────────────────────────────────────

/** Everything a clan command needs, resolved once by the dispatcher. */
export interface ClanCommandCtx {
  t: DiscordDict;
  clan: ClanContext;
  /** The invoker's identity in THIS clan. Null when Discord didn't give us a user (should not happen). */
  identity: InvokerIdentity | null;
  /** The asker's Discord id, for the commands that answer without a clan (/stats). */
  discordId?: string | null;
  /** The chosen subcommand, for the commands that have them (/coffer). Null otherwise. */
  sub: string | null;
  options: Record<string, string | number | boolean>;
  /** The invoker's display name, for prose. */
  who: string;
  /** The resolved locale code the answer is in — for commands that read another dictionary in the
   *  same language (e.g. /setup reads the guide i18n). Matches `t`. */
  locale: string;
  /**
   * True when the answer is being posted to the CHANNEL (the Share re-run), false/absent when it is
   * the private ephemeral reply. A private answer is a mirror and may say "you"; a shared one is read
   * by an audience for whom "you" is the wrong person, so the builders switch to naming instead.
   */
  shared?: boolean;
}

/**
 * What a clan command produces. `shareable` marks a read that may be posted to the channel with the
 * Share button; a write (or a bare sentence) is never shareable — re-running a coffer adjustment
 * from a button would move gp twice.
 */
export type ClanResult = { embeds: DiscordEmbed[]; shareable?: boolean } | { text: string };

export type ClanCommand = (ctx: ClanCommandCtx) => Promise<ClanResult>;

/** The clan's crest image, for the author line's icon. The SAME deterministic monogram the site
 *  draws in <ClanCrest> (initials + a name-derived hue), rendered to a raster by /api/og/crest —
 *  Discord will not display an SVG or a data: URI here, so it needs a real image URL. Absent when the
 *  clan has no public origin to serve it from. */
function crestUrl(clan: ClanContext): string | undefined {
  if (clan.anvil) return clan.origin ? `${clan.origin}/icon-192.png` : undefined;
  return clan.origin ? clanMarkUrl(clan.origin, clan.slug, clan.logoUrl) : undefined;
}

function authorOf(clan: ClanContext): DiscordEmbed['author'] {
  return { name: clamp(clan.name, LIMIT.author), url: clan.origin ?? undefined, icon_url: crestUrl(clan) };
}

/** The provenance subtext: which clan answered. The clan analogue of contextLine (no event here). */
function clanLine(clan: ClanContext, extra?: string): string {
  return `-# ${[clan.name, extra].filter(Boolean).join(' · ')}`;
}

/** Discord's own relative timestamp, so it ticks in every reader's timezone. */
function relativeTs(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return `<t:${Math.floor(ms / 1000)}:R>`;
}

/** "Synced 2h ago", as a clanLine fragment — the sweep/sync time behind the numbers, so nobody
 *  argues with a stale figure. Discord localises the relative part into every reader's language. */
function syncedFrag(t: DiscordDict, iso: string | null | undefined): string | undefined {
  const rel = relativeTs(iso ?? null);
  return rel ? fmt(t.common.synced, { when: rel }) : undefined;
}

/** Compact a large count — 248.4m, 1.2b — for a boxed field where the exact digit doesn't matter.
 *  (gp already compacts via formatGp; this is for XP and the like, which arrive as raw integers.) */
function compactNum(n: number): string {
  const trim = (x: number) => x.toFixed(1).replace(/\.0$/, '');
  if (n >= 1e9) return `${trim(n / 1e9)}b`;
  if (n >= 1e6) return `${trim(n / 1e6)}m`;
  if (n >= 1e3) return `${trim(n / 1e3)}k`;
  return n.toLocaleString();
}

function placeMark(index: number): string {
  return ['🥇', '🥈', '🥉'][index] ?? `${index + 1}.`;
}

function thumb(url: string | null | undefined): Pick<DiscordEmbed, 'thumbnail'> {
  // Discord fetches it itself: our cached-art paths (/img/…) go out apex-absolute, a game sprite as
  // its 4× nearest-neighbour upscale (lib/seo discordAssetUrl) so it fills the thumbnail crisply.
  return url ? { thumbnail: { url: discordAssetUrl(url) } } : {};
}

/** The site URL for a section, when the clan has a public origin. */
function pathUrl(clan: ClanContext, path: string): string | undefined {
  return clan.origin ? `${clan.origin}${path}` : undefined;
}

/**
 * Resolve who a personal command is ABOUT: the invoker by default, or the member named in a `member`
 * option. A USER option arrives as a Discord user id, so it re-runs the same clan-scoped resolution.
 */
interface Target {
  accounts: { accountId: number; rsn: string }[];
  primaryAccountId: number | null;
  rsn: string | null;
  who: string;
}

async function resolveTarget(ctx: ClanCommandCtx): Promise<Target> {
  // `player` (an RSN from the type-ahead) names an ACCOUNT, so it is answered for that account even
  // when it isn't the person's primary. Blank = the asker. (`member` is no longer registered; it is
  // still honoured for Share buttons on answers sent before it was retired.)
  const player = typeof ctx.options.player === 'string' ? ctx.options.player.trim() : '';
  if (player) {
    const found = await resolveRosterPlayer(player, ctx.clan.clanId);
    return found
      ? { accounts: found.accounts, primaryAccountId: found.primaryAccountId, rsn: found.rsn, who: found.rsn ?? player }
      : { accounts: [], primaryAccountId: null, rsn: null, who: player };
  }
  const named = typeof ctx.options.member === 'string' ? ctx.options.member.trim() : '';
  if (named) {
    const other = await resolveInvoker(named, ctx.clan.clanId);
    return {
      accounts: other.accounts,
      primaryAccountId: other.primaryAccountId,
      rsn: other.rsn,
      who: other.rsn ?? other.displayName ?? 'That member',
    };
  }
  return {
    accounts: ctx.identity?.accounts ?? [],
    primaryAccountId: ctx.identity?.primaryAccountId ?? null,
    rsn: ctx.identity?.rsn ?? null,
    // Name the ACCOUNT (RSN), not the Discord handle — /clog and /luck are about a game account, and
    // "Drenvox mdps — collection log" reads truer than the asker's Discord name. Falls back to the
    // Discord name only when we don't know their RSN.
    who: ctx.identity?.rsn ?? ctx.who,
  };
}

/**
 * Which account a personal command is about: the one named in an `account:` option (matched by RSN
 * among the person's accounts), else their PRIMARY, else their first. Null accountId = not on the
 * roster at all.
 */
function chooseAccount(target: Target, accountOpt: unknown): { accountId: number | null; rsn: string } {
  const q = typeof accountOpt === 'string' ? accountOpt.trim().toLowerCase() : '';
  if (q) {
    const hit =
      target.accounts.find((a) => a.rsn.toLowerCase() === q) ??
      target.accounts.find((a) => a.rsn.toLowerCase().includes(q));
    if (hit) return { accountId: hit.accountId, rsn: hit.rsn };
  }
  const acc = target.accounts.find((a) => a.accountId === target.primaryAccountId) ?? target.accounts[0];
  return { accountId: acc?.accountId ?? null, rsn: acc?.rsn ?? target.who };
}

/**
 * Autocomplete for the `page` option. Searches bosses and their nicknames as well as page names
 * (lib/clogPageSearch) — "zuk" finds The Inferno — and says which boss matched.
 */
export function suggestClogPages(query: string): { name: string; value: string }[] {
  return searchClogPages(query, 25).map((m) => ({ name: m.via ? `${m.page} (${m.via})` : m.page, value: m.page }));
}

// ── /sotw + /botw (and /events' weekly cards) ───────────────────────────────────────────────────
//
// A clan can run a SOTW and a BOTW at once, and even more than one of a kind, so these list EVERY
// active competition of their type rather than picking one — one embed each, up to a sane cap.
// /events draws one competition at a time with the same card, whatever its kind (an efficiency race,
// an item hunt, a Boss Rush too).

/** A competition's ranked board, keeping the account id so we can find the invoker in it. */
async function rankWeekly(comp: Competition) {
  const parts = await getEffectiveParticipants(comp.id);
  // Every kind ranked its own way (lib/itemHuntDb competitionBoard): a hunt by its rule, the rest by the gain.
  const board = await competitionBoard(comp, parts);
  const accountOf = new Map(parts.map((p) => [p.rsn.toLowerCase(), p.accountId] as const));
  // A member holding two seats would otherwise appear twice; keep their best line only.
  const seen = new Set<string>();
  return board
    .map((e) => ({ rsn: e.rsn, accountId: accountOf.get(e.rsn.toLowerCase()) ?? null, gained: e.gained }))
    .filter((e) => {
      const key = e.rsn.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export type Competition = typeof weeklyCompetitions.$inferSelect;

const WEEKLY_ICON: Record<string, string> = { skill: '📈', boss: '⚔️', efficiency: '⚡', hunt: '🎯' };

/** One competition's card: its standings, where the asker stands, when it ends. */
export async function weeklyCard(ctx: Pick<ClanCommandCtx, 't' | 'clan' | 'identity' | 'shared'>, c: Competition): Promise<DiscordEmbed> {
  const { t, clan, identity } = ctx;
  const board = await rankWeekly(c);
  const points = c.type === 'hunt' && huntScoresPoints(c.hunt);
  const gain = (n: number) => (c.type === 'skill' || c.type === 'boss' ? `${n.toLocaleString()} ${weeklyUnit(c.type)}` : weeklyGain(c.type, n, points));
  const mine = new Set(identity?.accountIds ?? []);
  const body: string[] = [];
  const ends = relativeTs(c.endDate);
  if (ends) body.push(fmt(t.weekly.ends, { when: ends }));

  if (board.length === 0) {
    body.push('', t.weekly.noEntries);
  } else {
    const idx = board.findIndex((e) => e.accountId != null && mine.has(e.accountId));
    const N = 10;
    const row = (e: (typeof board)[number], i: number, own: boolean) =>
      `${placeMark(i)} **${clamp(e.rsn, 40)}** — ${code(gain(e.gained))}${own ? ' 🔸' : ''}`;
    body.push('', ...board.slice(0, N).map((e, i) => row(e, i, i === idx)));
    // The asker's own standing. Private (a mirror) says "you"; a shared post never does — the 🔸
    // row carries it, and a rank below the cut is appended so the sharer still appears.
    if (!ctx.shared) {
      body.push('', idx >= 0 ? fmt(t.weekly.you, { place: placeMark(idx), total: board.length }) : t.weekly.youNone);
    } else if (idx >= N) {
      body.push('', row(board[idx], idx, true));
    }
    if (board.length > N) {
      const url = pathUrl(clan, '/weekly');
      const more = fmt(t.common.moreOnSite, { n: board.length - N });
      body.push('', `-# ${url ? `[${more}](${url})` : more}`);
    }
  }
  body.push('', clanLine(clan));

  const title =
    c.type === 'skill' ? fmt(t.weekly.sotwTitle, { title: c.title })
    : c.type === 'boss' ? fmt(t.weekly.botwTitle, { title: c.title })
    : `${WEEKLY_ICON[c.type] ?? '🏆'} ${c.title}`;
  return {
    title: clamp(title, LIMIT.title),
    url: pathUrl(clan, '/weekly'),
    description: clamp(body.join('\n'), LIMIT.description),
    color: EMBED_COLOR.gold,
    author: authorOf(clan),
    ...thumb(c.type === 'hunt' ? huntIconFor(c.hunt) : competitionIconUrl(c.type, c.metric)),
    fields: [
      field(t.weekly.fieldMetric, weeklyMetricLabel(c.type, c.metric)),
      statField(t.weekly.fieldEntries, board.length),
    ],
  };
}

/** Every competition of any kind running in the clan right now, by its dates. */
export async function activeWeeklies(clanId: number, nowMs: number = Date.now()): Promise<Competition[]> {
  const rows = await db.query.weeklyCompetitions.findMany({
    where: and(eq(weeklyCompetitions.clanId, clanId), ne(weeklyCompetitions.status, 'completed')),
  });
  return rows.filter((c) => weeklyStatus(c, nowMs) === 'active');
}

async function weeklyResult(ctx: ClanCommandCtx, kind: 'skill' | 'boss'): Promise<ClanResult> {
  const { t, clan } = ctx;
  const comps = (await activeWeeklies(clan.clanId)).filter((c) => c.type === kind);
  if (comps.length === 0) {
    return { text: fmt(kind === 'skill' ? t.weekly.sotwEmpty : t.weekly.botwEmpty, { clan: clan.name }) };
  }
  const embeds: DiscordEmbed[] = [];
  for (const c of comps.slice(0, 4)) embeds.push(await weeklyCard(ctx, c));
  return { embeds, shareable: true };
}

// ── /eff ────────────────────────────────────────────────────────────────────────────────────────

async function effResult(ctx: ClanCommandCtx): Promise<ClanResult> {
  const { t, clan, identity } = ctx;
  const metric = ctx.options.metric === 'ehb' ? 'ehb' : 'ehp';
  const members = await listMembers(clan.clanId);
  const ranked = members
    .map((m) => ({ accountId: m.accountId, rsn: m.rsn, value: metric === 'ehb' ? m.ehb : m.ehp }))
    .filter((m): m is { accountId: number; rsn: string; value: number } => m.value != null && m.value > 0)
    .sort((a, b) => b.value - a.value);

  if (ranked.length === 0) return { text: t.eff.empty };

  const label = metric.toUpperCase();
  const mine = new Set(identity?.accountIds ?? []);
  const idx = ranked.findIndex((m) => mine.has(m.accountId));
  const N = 10;
  const row = (m: (typeof ranked)[number], i: number, own: boolean) =>
    `${placeMark(i)} **${clamp(m.rsn, 40)}** — ${code(`${m.value.toFixed(1)} ${label}`)}${own ? ' 🔸' : ''}`;
  const body: string[] = ranked.slice(0, N).map((m, i) => row(m, i, i === idx));
  if (!ctx.shared) {
    if (idx >= 0) body.push('', fmt(t.eff.you, { rank: idx + 1, total: ranked.length }));
  } else if (idx >= N) {
    body.push('', row(ranked[idx], idx, true));
  }
  if (ranked.length > N) {
    const url = pathUrl(clan, '/members');
    const more = fmt(t.common.moreOnSite, { n: ranked.length - N });
    body.push('', `-# ${url ? `[${more}](${url})` : more}`);
  }
  body.push('', clanLine(clan));

  return {
    embeds: [
      {
        title: clamp(fmt(t.eff.title, { metric: label }), LIMIT.title),
        url: pathUrl(clan, '/members'),
        description: clamp(body.join('\n'), LIMIT.description),
        color: EMBED_COLOR.blue,
        author: authorOf(clan),
        ...thumb(STATS_ICON),
        fields: [statField(t.eff.fieldRanked, ranked.length)],
      },
    ],
    shareable: true,
  };
}

// ── /coffer ───────────────────────────────────────────────────────────────────────────────────────

/** The exact rule verifyFeeCollector enforces on the web: treasurer or admin/owner, and NOT a
 *  board-scoped treasurer whose reach is one event. Rank alone (a moderator) is deliberately not it. */
export function canManageCoffer(grant: ClanGrant | null): boolean {
  if (!grant) return false;
  if (grant.role === 'treasurer' && grant.treasurerScope === 'assigned') return false;
  return grant.role === 'treasurer' || atLeast(grant.role, 'admin');
}

/** Parse a gp amount the friendly way: `5m`, `2.5b`, `500k`, or a plain number with commas. */
export function parseGpAmount(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.trunc(raw) : null;
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase().replace(/,/g, '').replace(/gp$/, '').trim();
  const m = s.match(/^(\d+(?:\.\d+)?)\s*([kmb])?$/);
  if (!m) return null;
  const mult = m[2] === 'b' ? 1e9 : m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : 1;
  const value = Number(m[1]) * mult;
  return Number.isFinite(value) ? Math.trunc(value) : null;
}

async function cofferBalanceResult(ctx: ClanCommandCtx): Promise<ClanResult> {
  const { t, clan } = ctx;
  if (!(await clanHasCoffer(clan.clanId))) {
    return { text: fmt(t.coffer.none, { clan: clan.name }) };
  }
  const [balance, donors, recent] = await Promise.all([
    getCofferBalance(clan.clanId),
    topDonors(clan.clanId, 5),
    listCofferEntries({ clanId: clan.clanId, limit: 5 }),
  ]);

  const body: string[] = [];
  if (donors.length) {
    body.push(
      t.coffer.donorsHeading,
      ...donors.map((d, i) => `${placeMark(i)} **${clamp(d.rsn, 40)}** — ${code(formatGp(d.total))}`),
    );
  }
  if (recent.length) {
    body.push('', t.coffer.recentHeading, ...recent.map((e) => `• ${clamp(cofferLine(e, null), 90)}`));
  }
  body.push('', clanLine(clan));

  return {
    embeds: [
      {
        title: clamp(fmt(t.coffer.title, { clan: clan.name }), LIMIT.title),
        // The PUBLIC coffer page (balance + movements + donors), not /admin/coffer — that 403s for
        // every member below treasurer, and this answer is member-visible.
        url: pathUrl(clan, '/coffer'),
        description: clamp(body.join('\n'), LIMIT.description),
        color: EMBED_COLOR.gold,
        author: authorOf(clan),
        ...thumb(itemIconUrl(COINS_ITEM_ID)),
        fields: [
          statField(t.coffer.available, formatGp(balance.available)),
          statField(t.coffer.reserved, formatGp(balance.reserved)),
          statField(t.coffer.pending, formatGp(balance.pending)),
        ],
      },
    ],
    shareable: true,
  };
}

async function cofferWriteResult(ctx: ClanCommandCtx, sign: 1 | -1): Promise<ClanResult> {
  const { t, clan, identity } = ctx;
  // The write is gated on a SITE role, which needs a site user. A roster-only member (never signed
  // in on the web) has no clan_staff row to check, so they cannot be authorised here.
  if (!identity?.userId) return { text: t.coffer.needAccount };
  const grant = await clanGrant(clan.clanId, identity.userId);
  if (!canManageCoffer(grant)) return { text: t.coffer.notStaff };

  const magnitude = parseGpAmount(ctx.options.amount);
  if (magnitude == null || magnitude <= 0) return { text: t.coffer.badAmount };
  if (magnitude > 100_000_000_000) return { text: t.coffer.outOfRange };
  const amount = magnitude * sign;

  const note = typeof ctx.options.note === 'string' ? ctx.options.note.slice(0, 500) : null;

  // Named donors (add only): each one's donation, credited on the top-donor list, rather than an
  // adjustment that thanks nobody. Every donor must be on THIS clan's roster, as on the coffer page.
  const named = sign > 0
    ? [...new Set(['donor', 'donor2', 'donor3']
        .map((k) => (typeof ctx.options[k] === 'string' ? (ctx.options[k] as string).trim() : ''))
        .filter(Boolean))]
    : [];
  if (named.length) {
    const seats: { id: number; rsn: string }[] = [];
    for (const rsn of named) {
      const [seat] = await db
        .select({ id: clanRoster.id, rsn: clanRoster.rsn })
        .from(clanRoster)
        // clan-scope: this clan -- clanRoster.clanId = clan.clanId below.
        .where(and(eq(clanRoster.clanId, clan.clanId), eq(clanRoster.rsnNormalized, normalizeRsn(rsn)), rosterClanSeat()))
        .limit(1);
      if (!seat) return { text: fmt(t.coffer.notOnRoster, { rsn: clamp(rsn, 40) }) };
      seats.push(seat);
    }
    // recordDonations announces each row to the coffer feed itself, like an adjustment does.
    await recordDonations({
      clanId: clan.clanId,
      donors: seats.map((s) => ({ clanMemberId: s.id, rsn: s.rsn, amount: magnitude })),
      userId: identity.userId,
      note,
    });
    const balance = await getCofferBalance(clan.clanId);
    return {
      text: fmt(t.coffer.addedFrom, {
        amount: formatGp(magnitude * seats.length),
        donors: seats.map((s) => s.rsn).join(', '),
        available: formatGp(balance.available),
      }),
    };
  }
  // recordAdjustment announces the movement to the coffer feed channel itself, so the runner gets a
  // private confirmation and the channel gets the standard post — no double announcement here.
  //
  // It can also REFUSE: the pot does not go below zero. Overriding that is a deliberate act with a
  // confirmation attached, which a slash command has nowhere to put, so this one sends them to the
  // page that does. Ignoring the result here would have reported a movement that never happened.
  const adjusted = await recordAdjustment({ clanId: clan.clanId, amount, userId: identity.userId, note });
  if (!adjusted.ok) {
    const balance = await getCofferBalance(clan.clanId);
    return {
      text: fmt(t.coffer.tooMuch, {
        available: formatGp(balance.available),
        amount: formatGp(magnitude),
      }),
    };
  }
  const balance = await getCofferBalance(clan.clanId);
  return {
    text: fmt(sign > 0 ? t.coffer.added : t.coffer.removed, {
      amount: formatGp(magnitude),
      available: formatGp(balance.available),
    }),
  };
}

async function cofferResult(ctx: ClanCommandCtx): Promise<ClanResult> {
  if (ctx.sub === 'add') return cofferWriteResult(ctx, 1);
  if (ctx.sub === 'remove') return cofferWriteResult(ctx, -1);
  return cofferBalanceResult(ctx);
}

// ── /clog ───────────────────────────────────────────────────────────────────────────────────────

/** The clan's synced collection logs, most slots first — the leaderboard and the rank source. */
async function topCollectors(clanId: number) {
  return db
    .select({
      accountId: memberClog.accountId,
      rsn: clanRoster.rsn,
      obtained: memberClog.obtained,
      total: memberClog.total,
      syncedAt: memberClog.syncedAt,
    })
    .from(memberClog)
    .innerJoin(clanRoster, eq(memberClog.accountId, clanRoster.accountId))
    // An event player's seat is not on the clan's board (and would list a guest twice).
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), rosterClanSeat()))
    .orderBy(desc(memberClog.obtained));
}

// ── /stats — the player hub ─────────────────────────────────────────────────────────────────────
//
// One command for everything about a player, plus the two clan leaderboards. Structured like /coffer
// (subcommands); each personal view resolves the member + account the same way and deep-links to the
// matching /p/<rsn> tab on the site.

/** The site's character page for an RSN — /p/<rsn>, encoded exactly the way every other link on the
 *  site builds it: encodeURIComponent of the raw RSN. The resolver (apexCharacter) lowercases and
 *  collapses spaces/underscores itself, but it leaves hyphens intact — so the old "spaces → hyphens"
 *  slug produced a page it could never match ("drenvox mdps" ≠ "drenvox-mdps"). */
function profileUrl(clan: ClanContext, rsn: string | null, tab?: string): string | null {
  if (!clan.origin || !rsn) return null;
  const slug = encodeURIComponent(rsn.trim());
  return `${clan.origin}/p/${slug}${tab ? `?tab=${tab}` : ''}`;
}

const titleCase = (s: string): string => s.replace(/\b\w/g, (c) => c.toUpperCase());

/** The same question, answered by Anvil about one public character: no clan's crest, rank or alts. */
function asPublic(ctx: ClanCommandCtx, who: PublicPlayer): { ctx: ClanCommandCtx; target: Target } {
  return {
    ctx: { ...ctx, clan: ctx.clan.anvil ? ctx.clan : anvilContext(), identity: null },
    // One account only. Naming the others would say two characters are one person.
    target: { accounts: [who], primaryAccountId: who.accountId, rsn: who.rsn, who: who.rsn },
  };
}

/**
 * Who /stats is about. This clan's roster first, so its people keep their clan rank; then anyone with
 * a public page; then, for a name Anvil doesn't show, whatever the official hiscores have.
 */
async function whoseStats(ctx: ClanCommandCtx): Promise<{ ctx: ClanCommandCtx; target: Target } | ClanResult> {
  const { t, clan } = ctx;
  if (!clan.anvil) {
    const target = await resolveTarget(ctx);
    if (target.accounts.length) return { ctx, target };
  }
  const player = typeof ctx.options.player === 'string' ? ctx.options.player.trim() : '';
  if (player) {
    const found = await resolvePublicPlayer(player);
    return found ? asPublic(ctx, found) : untrackedStats({ t, sub: ctx.sub, name: player, discordId: ctx.discordId ?? null });
  }
  // The retired `member` option on an old Share button: someone else, so never the asker's own stats.
  if (ctx.options.member) return { ctx, target: await resolveTarget(ctx) };
  const [own] = ctx.discordId ? await ownCharacters(ctx.discordId) : [];
  if (own) return asPublic(ctx, own);
  return { text: clan.origin ? fmt(t.stats.signIn, { url: clan.origin }) : t.stats.signInNoUrl };
}

async function statsResult(ctx: ClanCommandCtx): Promise<ClanResult> {
  const sub = ctx.sub;
  // Clan leaderboards — no person involved.
  if ((sub === 'collectors' || sub === 'luckboard') && ctx.clan.anvil) return { text: ctx.t.stats.needsClan };
  if (sub === 'collectors') return clanCollectorsResult(ctx);
  if (sub === 'luckboard') return clanLuckResult(ctx);
  // Asking about themselves, with a Discord id stored for them here that nothing proves
  // (lib/discordContext InvokerIdentity.unconfirmedLink): they are not answered as that member.
  // Say how to link instead. Naming a `player:` still works; that is a public roster read.
  const namesSomeone = ['player', 'member'].some((k) => typeof ctx.options[k] === 'string' && (ctx.options[k] as string).trim());
  if (!namesSomeone && ctx.identity?.unconfirmedLink) {
    const { t, clan } = ctx;
    return { text: clan.origin ? fmt(t.apply.noAccountUrl, { url: clan.origin }) : t.apply.noAccountNoUrl };
  }
  const who = await whoseStats(ctx);
  if (!('target' in who)) return who;
  const { target } = who;
  ctx = who.ctx;
  const picked = chooseAccount(target, ctx.options.account);
  switch (sub) {
    case 'levels':
      return statLevelsResult(ctx, picked);
    case 'luck':
      return memberLuckResult(ctx, picked);
    case 'efficiency':
      return statEfficiencyResult(ctx, picked);
    case 'clog': {
      const page = typeof ctx.options.page === 'string' ? ctx.options.page.trim() : '';
      return page ? clogPageResult(ctx, target, picked, page) : clogOverviewResult(ctx, target, picked);
    }
    case 'pbs':
      return pbsResult(ctx, picked);
    case 'profile':
    default:
      return statProfileResult(ctx, picked);
  }
}

/** On Anvil but not read yet: the hiscores can already answer, so a new member isn't told less than a stranger. */
async function notReadYet(ctx: ClanCommandCtx, rsn: string): Promise<ClanResult> {
  const live = await untrackedStats({ t: ctx.t, sub: ctx.sub, name: rsn, discordId: ctx.discordId ?? null });
  return 'embeds' in live ? live : { text: fmt(ctx.t.stats.noStats, { who: rsn }) };
}

/** The one account's headline card: combat/total level, EHP/EHB, collection-log count, PB count. */
async function statProfileResult(ctx: ClanCommandCtx, picked: { accountId: number | null; rsn: string }): Promise<ClanResult> {
  const { t, clan } = ctx;
  if (picked.accountId == null) return { text: fmt(t.stats.noAccount, { who: picked.rsn }) };
  const profile = await getAccountProfile(picked.accountId);
  // Stats, not `statsAt`: that is null for someone read off the hiscores who never used the plugin.
  if (!profile?.skills.length) return notReadYet(ctx, picked.rsn);

  const [clogHeader, pbRows, board] = await Promise.all([
    db.query.memberClog.findFirst({ where: eq(memberClog.accountId, picked.accountId) }),
    db.select({ id: memberPersonalBests.id }).from(memberPersonalBests).where(eq(memberPersonalBests.accountId, picked.accountId)),
    clan.anvil ? [] : topCollectors(clan.clanId),
  ]);
  const totalXp = profile.skills.find((s) => s.key === 'overall')?.xp ?? profile.skills.reduce((n, s) => n + s.xp, 0);

  const url = profileUrl(clan, profile.rsn);
  // Their standing in the clan (by collection log — the one board everyone's on). The one thing the
  // field grid can't say, and the reason to replace the old "🔗 Full profile" line: the title is
  // already that link, so the line was pure duplication.
  const rank = board.findIndex((b) => b.accountId === picked.accountId) + 1;
  const body: string[] = [];
  if (rank > 0) body.push(fmt(t.stats.rank, { rank, total: board.length, clan: clan.name }), '');
  body.push(clanLine(clan, syncedFrag(t, profile.statsAt)));

  return {
    embeds: [
      {
        title: clamp(fmt(t.stats.profileTitle, { who: profile.rsn }), LIMIT.title),
        url: url ?? undefined,
        description: clamp(body.join('\n'), LIMIT.description),
        color: EMBED_COLOR.gold,
        author: authorOf(clan),
        ...thumb(STATS_ICON),
        fields: [
          statField(t.stats.combat, profile.combatLevel ?? '—'),
          statField(t.stats.total, profile.totalLevel),
          statField('XP', compactNum(totalXp)),
          ...(profile.efficiency ? [statField('Hours played', profile.efficiency.ehp.toFixed(1)), statField('Hours bossed', profile.efficiency.ehb.toFixed(1))] : []),
          ...(clogHeader ? [statField(t.stats.clogField, `${clogHeader.obtained}/${clogHeader.total}`)] : []),
          ...(pbRows.length ? [statField(t.stats.pbsField, pbRows.length)] : []),
        ],
      },
    ],
    shareable: true,
  };
}

/** Every skill's level, plus combat and total level. */
async function statLevelsResult(ctx: ClanCommandCtx, picked: { accountId: number | null; rsn: string }): Promise<ClanResult> {
  const { t, clan } = ctx;
  if (picked.accountId == null) return { text: fmt(t.stats.noAccount, { who: picked.rsn }) };
  const profile = await getAccountProfile(picked.accountId);
  if (!profile?.skills.length) return notReadYet(ctx, picked.rsn);

  const skills = profile.skills.filter((s) => s.key !== 'overall');
  const url = profileUrl(clan, profile.rsn, 'skills');
  // An aligned grid in a code block instead of a 23-skill run-on line: Discord renders monospace, so
  // the columns line up and the skill you want is where your eye expects it. (Title still links to
  // the skills tab, so no separate "full profile" line.)
  const body = ['```', ...levelGrid(skills), '```', '', clanLine(clan, syncedFrag(t, profile.statsAt))];
  return {
    embeds: [
      {
        title: clamp(fmt(t.stats.levelsTitle, { who: profile.rsn }), LIMIT.title),
        url: url ?? undefined,
        description: clamp(body.join('\n'), LIMIT.description),
        color: EMBED_COLOR.blue,
        author: authorOf(clan),
        ...thumb(STATS_ICON),
        fields: [statField(t.stats.combat, profile.combatLevel ?? '—'), statField(t.stats.total, profile.totalLevel)],
      },
    ],
    shareable: true,
  };
}

/** EHP and EHB, with the skills and bosses they mostly come from. */
async function statEfficiencyResult(ctx: ClanCommandCtx, picked: { accountId: number | null; rsn: string }): Promise<ClanResult> {
  const { t, clan } = ctx;
  if (picked.accountId == null) return { text: fmt(t.stats.noAccount, { who: picked.rsn }) };
  const profile = await getAccountProfile(picked.accountId);
  if (!profile?.efficiency) return notReadYet(ctx, picked.rsn);

  const top = (rec: Record<string, number>) =>
    Object.entries(rec)
      .filter(([, h]) => h > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k, h]) => `${titleCase(k)} ${h.toFixed(1)}h`)
      .join(' · ');

  const url = profileUrl(clan, profile.rsn);
  const body = [
    fmt(t.stats.ehpLine, { hours: profile.efficiency.ehp.toFixed(1) }),
    top(profile.efficiency.ehpBySkill) || '—',
    '',
    fmt(t.stats.ehbLine, { hours: profile.efficiency.ehb.toFixed(1) }),
    top(profile.efficiency.ehbByBoss) || '—',
    '',
    clanLine(clan, syncedFrag(t, profile.statsAt)),
  ];
  return {
    embeds: [
      {
        title: clamp(fmt(t.stats.efficiencyTitle, { who: profile.rsn }), LIMIT.title),
        url: url ?? undefined,
        description: clamp(body.join('\n'), LIMIT.description),
        color: EMBED_COLOR.blue,
        author: authorOf(clan),
        ...thumb(STATS_ICON),
      },
    ],
    shareable: true,
  };
}

/** Personal bests — all of them, or one activity when a page is named. */
async function pbsResult(ctx: ClanCommandCtx, picked: { accountId: number | null; rsn: string }): Promise<ClanResult> {
  const { t, clan } = ctx;
  if (picked.accountId == null) return { text: fmt(t.stats.noAccount, { who: picked.rsn }) };
  const rows = await db
    .select({ activity: memberPersonalBests.activity, teamSize: memberPersonalBests.teamSize, centis: memberPersonalBests.centis })
    .from(memberPersonalBests)
    .where(eq(memberPersonalBests.accountId, picked.accountId));
  if (rows.length === 0) return { text: fmt(t.stats.noPbs, { who: picked.rsn }) };

  const pageQuery = typeof ctx.options.page === 'string' ? ctx.options.page.trim().toLowerCase() : '';
  // One spelling per run. The live capture stores the game's chat-line name ("tombs of amascut:
  // expert mode") and the profile import RuneLite's key ("tombs of amascut expert mode"), so the
  // same best arrived twice. Punctuation-blind key, fastest wins.
  const merged = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const key = `${r.activity.replace(/[^a-z0-9]+/gi, ' ').trim().toLowerCase()}\u0000${r.teamSize}`;
    const prior = merged.get(key);
    if (!prior || r.centis < prior.centis) merged.set(key, r);
  }
  const all = [...merged.values()];
  const shown = pageQuery
    ? all.filter((r) => r.activity.replace(/[^a-z0-9]+/gi, ' ').includes(pageQuery.replace(/[^a-z0-9]+/gi, ' ').trim()))
    : all;
  if (pageQuery && shown.length === 0) return { text: fmt(t.stats.noPbActivity, { q: clamp(pageQuery, 60) }) };

  // mode / size narrow a raid's twenty-odd bests to the run being asked about. Read off the run's own
  // name, so it works for whatever the game calls a mode — "hard" is ToA Expert, ToB Hard Mode and
  // CoX Challenge Mode alike.
  const modeWanted = typeof ctx.options.mode === 'string' ? ctx.options.mode : '';
  const sizeWanted = typeof ctx.options.size === 'number' ? ctx.options.size : null;
  const keepRun = (name: string): boolean => {
    const n = name.toLowerCase();
    if (modeWanted) {
      const mode = /\b(expert|hard mode|challenge)\b/.test(n) ? 'hard' : /\bentry\b/.test(n) ? 'entry' : 'normal';
      if (mode !== modeWanted) return false;
    }
    if (sizeWanted != null) {
      const size = /\bsolo\b/.test(n) ? 1 : Number(/\b(\d+)(?:-\d+)? players?\b/.exec(n)?.[1] ?? NaN);
      if (size !== sizeWanted) return false;
    }
    return true;
  };

  // Grouped the way the profile shows them: one heading per log page ("Tombs of Amascut"), the run
  // underneath by what qualifies it ("Expert mode 4 players"). Repeating the raid name on every
  // line is what made a ToA player's list read as eighteen different activities.
  const grouped = matchBestsToPages(
    shown.map((r) => ({ activity: r.activity, teamSize: r.teamSize, time: formatPersonalBest(r.centis) })),
    clogPageNames(),
  );
  const placed = new Set([...grouped.values()].flat().map((b) => b.activity));
  for (const [page, list] of grouped) {
    const kept = list.filter((b) => keepRun(b.activity));
    if (kept.length) grouped.set(page, kept);
    else grouped.delete(page);
  }
  const lines: string[] = [];
  for (const page of [...grouped.keys()].sort((a, b) => a.localeCompare(b))) {
    lines.push(`**${page}**`);
    // Mode first, then party size — all the normal runs, then all the Expert ones, rather than the
    // profile's party-size-first order, which interleaves them in a list this long.
    const mode = (label: string) => label.replace(/\b(solo|\d+(-\d+)? players?)\b/gi, '').replace(/^best overall$/i, '').trim().toLowerCase();
    const runs = [...grouped.get(page)!].sort((a, b) => mode(a.label).localeCompare(mode(b.label)) || a.partySize - b.partySize);
    for (const b of runs) lines.push(`• ${b.label} — ${code(b.time)}`);
  }
  // Anything no log page claims still shows, under its own name.
  for (const r of shown.filter((r) => !placed.has(r.activity) && keepRun(r.activity)).sort((a, b) => a.activity.localeCompare(b.activity))) {
    lines.push(`• **${titleCaseActivity(r.activity)}**${r.teamSize > 0 ? ` (${r.teamSize})` : ''} — ${code(formatPersonalBest(r.centis))}`);
  }
  if (lines.length === 0) return { text: fmt(t.stats.noPbActivity, { q: clamp([pageQuery, modeWanted, sizeWanted ?? ''].filter(Boolean).join(' · '), 60) }) };
  const MAX_LINES = 30;
  const url = profileUrl(clan, picked.rsn, 'pbs');
  const body = [t.stats.pbsHeading, ...lines.slice(0, MAX_LINES)];
  if (lines.length > MAX_LINES) body.push(`-# ${fmt(t.common.more, { n: lines.length - MAX_LINES })}`);
  body.push('', clanLine(clan)); // title already links to the PBs tab

  return {
    embeds: [
      {
        title: clamp(fmt(t.stats.pbsTitle, { who: picked.rsn }), LIMIT.title),
        url: url ?? undefined,
        description: clamp(body.join('\n'), LIMIT.description),
        color: EMBED_COLOR.gold,
        author: authorOf(clan),
        // The page heading names the boss ("Tombs of Amascut"); a run's own name ("…expert mode solo")
        // doesn't match a picture, and a mode filter can leave only runs like that.
        ...thumb(pageQuery ? (bossIconUrl([...grouped.keys()][0] ?? shown[0].activity) ?? bossIconUrl(shown[0].activity) ?? itemIconUrl(CLOG_ITEM_ID)) : STATS_ICON),
      },
    ],
    shareable: true,
  };
}

/** The clan's top collection logs — the board that was /clog's default. */
async function clanCollectorsResult(ctx: ClanCommandCtx): Promise<ClanResult> {
  const { t, clan } = ctx;
  const board = await topCollectors(clan.clanId);
  if (board.length === 0) return { text: t.stats.noCollectors };
  const mine = new Set(ctx.identity?.accountIds ?? []);
  const idx = board.findIndex((b) => b.accountId != null && mine.has(b.accountId));
  const N = 15;
  const row = (b: (typeof board)[number], i: number, own: boolean) =>
    `${placeMark(i)} **${clamp(b.rsn, 40)}** — ${code(`${b.obtained}/${b.total}`)}${own ? ' 🔸' : ''}`;
  const body = board.slice(0, N).map((b, i) => row(b, i, i === idx));
  if (idx >= N) body.push('', row(board[idx], idx, true)); // you're below the cut — appended so you still show
  if (board.length > N) {
    const url = pathUrl(clan, '/members');
    const more = fmt(t.common.moreOnSite, { n: board.length - N });
    body.push('', `-# ${url ? `[${more}](${url})` : more}`);
  }
  body.push('', clanLine(clan));
  return {
    embeds: [
      {
        title: clamp(fmt(t.stats.collectorsTitle, { clan: clan.name }), LIMIT.title),
        url: pathUrl(clan, '/members'),
        description: clamp(body.join('\n'), LIMIT.description),
        color: EMBED_COLOR.gold,
        author: authorOf(clan),
        ...thumb(itemIconUrl(CLOG_ITEM_ID)),
        fields: [statField(t.clog.collectors, board.length)],
      },
    ],
    shareable: true,
  };
}

/** Where a log answer links: the person's own page when no clan is behind it, else the clan's members. */
function logUrl(clan: ClanContext, rsn: string): string | undefined {
  return clan.anvil ? (profileUrl(clan, rsn, 'collection') ?? undefined) : pathUrl(clan, '/members');
}

/** The whole-log summary with no clan to rank it in: just the count. */
async function publicClogResult(ctx: ClanCommandCtx, picked: { accountId: number | null; rsn: string }): Promise<ClanResult> {
  const { t, clan } = ctx;
  const log = picked.accountId != null ? await db.query.memberClog.findFirst({ where: eq(memberClog.accountId, picked.accountId) }) : undefined;
  if (!log) return { text: fmt(t.clog.notSynced, { who: picked.rsn }) };
  return {
    embeds: [
      {
        title: clamp(fmt(t.clog.title, { who: picked.rsn }), LIMIT.title),
        url: logUrl(clan, picked.rsn),
        description: clanLine(clan, syncedFrag(t, log.syncedAt)),
        color: EMBED_COLOR.gold,
        author: authorOf(clan),
        ...thumb(itemIconUrl(CLOG_ITEM_ID)),
        fields: [statField(t.clog.slots, `${log.obtained}/${log.total}`)],
      },
    ],
    shareable: true,
  };
}

/** The whole-log summary: the chosen account's count + rank, and the clan's top collectors. */
async function clogOverviewResult(
  ctx: ClanCommandCtx,
  target: Target,
  picked: { accountId: number | null; rsn: string },
): Promise<ClanResult> {
  const { t, clan } = ctx;
  if (clan.anvil) return publicClogResult(ctx, picked);
  const board = await topCollectors(clan.clanId);
  const header = picked.accountId != null ? board.find((b) => b.accountId === picked.accountId) : undefined;

  const body: string[] = [];
  if (!header) {
    body.push(fmt(t.clog.notSynced, { who: picked.rsn }));
    // If another of their accounts HAS synced, point at it rather than leaving a dead end.
    const otherSynced = target.accounts
      .filter((a) => a.accountId !== picked.accountId && board.some((b) => b.accountId === a.accountId))
      .map((a) => a.rsn);
    if (otherSynced.length) body.push(fmt(t.clog.tryAccount, { names: otherSynced.join(', ') }));
  } else {
    const rank = board.findIndex((b) => b.accountId === picked.accountId) + 1;
    body.push(fmt(t.clog.rankLine, { rank, total: board.length, clan: clan.name }));
    const others = target.accounts.filter((a) => a.accountId !== picked.accountId).map((a) => a.rsn);
    if (others.length) body.push(fmt(t.clog.otherAccounts, { names: others.join(', ') }));
  }
  if (board.length) {
    body.push(
      '',
      t.clog.topHeading,
      ...board.slice(0, 5).map((b, i) => `${placeMark(i)} **${clamp(b.rsn, 40)}** — ${code(`${b.obtained}/${b.total}`)}`),
    );
  }
  body.push('', clanLine(clan, syncedFrag(t, header?.syncedAt)));

  return {
    embeds: [
      {
        title: clamp(fmt(t.clog.title, { who: picked.rsn }), LIMIT.title),
        url: pathUrl(clan, '/members'),
        description: clamp(body.join('\n'), LIMIT.description),
        color: EMBED_COLOR.gold,
        author: authorOf(clan),
        ...thumb(itemIconUrl(CLOG_ITEM_ID)),
        fields: header
          ? [statField(t.clog.slots, `${header.obtained}/${header.total}`), statField(t.clog.collectors, board.length)]
          : [statField(t.clog.collectors, board.length)],
      },
    ],
    shareable: true,
  };
}

/** One collection-log page for one account: its items, which are collected, and the page's KC. */
async function clogPageResult(
  ctx: ClanCommandCtx,
  target: Target,
  picked: { accountId: number | null; rsn: string },
  pageQuery: string,
): Promise<ClanResult> {
  const { t, clan } = ctx;
  if (picked.accountId == null) return { text: fmt(t.clog.notSynced, { who: target.who }) };

  const page = resolveClogPage(pageQuery);
  if (!page) return { text: fmt(t.clog.pageNotFound, { q: clamp(pageQuery, 60) }) };

  const synced = await db.query.memberClog.findFirst({ where: eq(memberClog.accountId, picked.accountId) });
  if (!synced) return { text: fmt(t.clog.pageNotSynced, { who: picked.rsn, page }) };

  // Per-page count intersects the account's obtained ids with the catalogue — a shared item (a pet)
  // is filed under one page but counts on every page it belongs to. See lib/clogDataset.
  const catalogue = clogPageItems(page); // ordered [{ id, name }]
  const pageIds = clogPageIndex().get(page) ?? new Set<number>();
  const owned = await db
    .select({ itemId: memberClogItems.itemId, quantity: memberClogItems.quantity })
    .from(memberClogItems)
    .where(eq(memberClogItems.accountId, picked.accountId));
  const qty = new Map<number, number>();
  for (const r of owned) if (pageIds.has(r.itemId)) qty.set(r.itemId, Math.max(qty.get(r.itemId) ?? 0, r.quantity));
  const got = catalogue.filter((it) => qty.has(it.id));

  const kcRows = await db
    .select({ label: memberClogKc.label, count: memberClogKc.count })
    .from(memberClogKc)
    .where(and(eq(memberClogKc.accountId, picked.accountId), eq(memberClogKc.pageName, page)));
  // The game's own counter lines exist only for pages the player OPENED in-game; otherwise fall back
  // to the hiscores killcount for the page's boss(es), the way the profile does.
  let bossKills: Record<string, number> = {};
  if (kcRows.length === 0) {
    try {
      const snap = JSON.parse((await statSnapshotOf(picked.accountId)) ?? 'null') as { bosses?: Record<string, { score?: number }> } | null;
      for (const [key, entry] of Object.entries(snap?.bosses ?? {})) {
        if (typeof entry?.score === 'number' && entry.score > 0) bossKills[key] = entry.score;
      }
    } catch {
      bossKills = {};
    }
  }
  const kcs = killcountsForPage(page, kcRows, bossKills);

  const body: string[] = [fmt(t.clog.pageProgress, { obtained: got.length, total: catalogue.length })];
  if (kcs.length) {
    body.push(fmt(t.clog.pageKc, { kc: kcs.map((k) => `${k.label} ${k.count.toLocaleString()}`).join(' · ') }));
  }
  if (got.length) {
    // ×N when the log has more than one — the count the game shows in the slot's corner.
    body.push(
      '',
      t.clog.pageHave,
      ...got.slice(0, 24).map((it) => {
        const n = qty.get(it.id) ?? 1;
        return `• ${clamp(it.name, 60)}${n > 1 ? ` ×${n.toLocaleString()}` : ''}`;
      }),
    );
    if (got.length > 24) body.push(`-# ${fmt(t.common.more, { n: got.length - 24 })}`);
  } else {
    body.push('', t.clog.pageNone);
  }
  body.push('', clanLine(clan, syncedFrag(t, synced.syncedAt))); // title already links to the log on the site

  return {
    embeds: [
      {
        title: clamp(fmt(t.clog.pageTitle, { who: picked.rsn, page }), LIMIT.title),
        url: logUrl(clan, picked.rsn),
        description: clamp(body.join('\n'), LIMIT.description),
        color: EMBED_COLOR.gold,
        author: authorOf(clan),
        // The boss's own picture (falls back to its signature drop, then the log book).
        ...thumb(bossIconUrl(page) ?? itemIconUrl(CLOG_ITEM_ID)),
        // The page as the game draws it — icons, counts, gaps dimmed. Signed, versioned by the sync
        // so Discord's image cache can't show yesterday's log. See lib/clogImage.
        ...(clan.origin
          ? { image: { url: `${clan.origin}/api/og/clog?${clogImageQuery(picked.accountId, page, String(synced.syncedAt ?? ''))}` } }
          : {}),
      },
    ],
    shareable: true,
  };
}

// ── /luck ───────────────────────────────────────────────────────────────────────────────────────

function luckItemLine(itemName: string, obtained: number, expected: number, tail: number, expectedLow = expected): string {
  const odds = formatOdds(tail);
  const count = formatCount(obtained, expected, expectedLow);
  return `• **${clamp(itemName, 40)}** — ${count}${odds ? ` (${odds})` : ''}`;
}

async function memberLuckResult(ctx: ClanCommandCtx, picked: { accountId: number | null; rsn: string }): Promise<ClanResult> {
  const { t, clan } = ctx;
  if (picked.accountId == null) return { text: fmt(t.luck.notSynced, { who: picked.rsn }) };

  const luck = await getMemberLuck(picked.accountId, clan.anvil ? null : clan.clanId, 5);
  if (!luck) return { text: fmt(t.luck.notSynced, { who: picked.rsn }) };
  // Luck is read off the same collection-log sync, so its freshness is that sync's timestamp.
  const clogRow = await db.query.memberClog.findFirst({ where: eq(memberClog.accountId, picked.accountId) });

  const body: string[] = [
    fmt(t.luck.totalLine, { net: formatNet(luck.total.net), items: luck.total.items }),
  ];
  if (luck.dry.length) {
    body.push(
      '',
      t.luck.dryHeading,
      ...luck.dry.map((d) => luckItemLine(d.itemName, d.obtained, d.expected, d.assessment.tail, d.expectedLow)),
    );
  }
  if (luck.spooned.length) {
    body.push(
      '',
      t.luck.spoonedHeading,
      ...luck.spooned.map((d) => luckItemLine(d.itemName, d.obtained, d.expected, d.assessment.tail, d.expectedLow)),
    );
  }
  body.push('', clanLine(clan, syncedFrag(t, clogRow?.syncedAt)));

  const face = luck.dry[0]?.itemId ?? luck.spooned[0]?.itemId ?? null;
  return {
    embeds: [
      {
        title: clamp(fmt(t.luck.memberTitle, { who: picked.rsn }), LIMIT.title),
        url: logUrl(clan, picked.rsn),
        description: clamp(body.join('\n'), LIMIT.description),
        color: luck.total.net < 0 ? EMBED_COLOR.blue : EMBED_COLOR.green,
        author: authorOf(clan),
        ...thumb(face != null ? itemIconUrl(face) : null),
      },
    ],
    shareable: true,
  };
}

async function clanLuckResult(ctx: ClanCommandCtx): Promise<ClanResult> {
  const { t, clan } = ctx;
  const boards = await getLuckBoards(clan.clanId, 5);
  if (boards.dry.length === 0 && boards.spooned.length === 0) return { text: t.luck.emptyBoards };

  const body: string[] = [];
  if (boards.dry.length) {
    body.push(
      t.luck.dryHeading,
      ...boards.dry.map(
        (e) => `• **${clamp(e.rsn, 32)}** — ${clamp(e.itemName, 32)} ${formatCount(e.assessment.obtained, e.assessment.expected, e.assessment.expectedLow)}`,
      ),
    );
  }
  if (boards.spooned.length) {
    body.push(
      '',
      t.luck.spoonedHeading,
      ...boards.spooned.map(
        (e) => `• **${clamp(e.rsn, 32)}** — ${clamp(e.itemName, 32)} ${formatCount(e.assessment.obtained, e.assessment.expected, e.assessment.expectedLow)}`,
      ),
    );
  }
  body.push('', `-# ${fmt(t.luck.fromLogs, { n: boards.membersConsidered })}`, clanLine(clan));

  const face = boards.dry[0]?.itemId ?? boards.spooned[0]?.itemId ?? null;
  return {
    embeds: [
      {
        title: clamp(fmt(t.luck.boardsTitle, { clan: clan.name }), LIMIT.title),
        url: pathUrl(clan, '/members'),
        description: clamp(body.join('\n'), LIMIT.description),
        color: EMBED_COLOR.gold,
        author: authorOf(clan),
        ...thumb(face != null ? itemIconUrl(face) : null),
      },
    ],
    shareable: true,
  };
}

// ── Registry ────────────────────────────────────────────────────────────────────────────────────

export const CLAN_COMMANDS: Record<string, ClanCommand> = {
  sotw: (ctx) => weeklyResult(ctx, 'skill'),
  botw: (ctx) => weeklyResult(ctx, 'boss'),
  eff: effResult,
  coffer: cofferResult,
  stats: statsResult,
  setup: guideCommand,
  guide: gameGuideCommand,
};

/** Subcommands that WRITE — never re-run from a Share button, and never advertised as shareable. */
export const CLAN_WRITE_SUBS: Record<string, Set<string>> = {
  coffer: new Set(['add', 'remove']),
};

export const CLAN_COMMAND_NAMES = Object.keys(CLAN_COMMANDS);
