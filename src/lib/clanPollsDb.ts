// Clan polls, stored and run (rules in lib/clanPolls).
//
// One step, pollTick, runs on the weekly cron every 15 minutes:
//   1. winner's pick: a competition in the chain finished, so its winner gets to pick the options;
//   2. picking rounds whose time is up (or everyone picked) open as a vote, or go straight to a
//      competition when there was only one option;
//   3. open polls bring Discord up to date (native ones read their votes), and those past their close are
//      decided;
//   4. a decided poll set to "auto" sets up its competitions. A tie, or nobody voting, waits for staff.
//
// Discord: Anvil's own message with a vote button per option (or dropdowns, for a
// long poll), so a vote made in either place shows in both. A clan on
// its own bot keeps Discord's native poll, whose clicks and counts only Discord can change.
// Every status change is a conditional update, so two overlapping ticks never do the same thing twice.

import { and, desc, eq, gt, inArray, isNotNull, isNull, like, lte, notExists, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanPolls, clanPollVotes, clanRoster, hosts, settings, players, users, weeklyCompetitions } from '@/db/schema';
import {
  castVote,
  cleanOptions,
  cleanPollSetup,
  decide,
  discordPollBody,
  MAX_NATIVE_OPTIONS,
  MAX_OPTIONS,
  MAX_POOL,
  menuOptions,
  nextHour,
  optionDetail,
  optionKey,
  optionLabel,
  parseOptions,
  parsePollSetup,
  parseWinnersPick,
  pickPool,
  parsePickPress,
  parsePollButton,
  pickMessage,
  pickReply,
  parsePollCheck,
  parsePollMenu,
  parsePollRemove,
  pickersFromStandings,
  pollMessage,
  pollMessageEdit,
  poolSignature,
  randomFrom,
  lengthWords,
  MAX_ANSWER,
  scheduleWindows,
  tally,
  voterCount,
  voteReply,
  winnersPickQuestion,
  WINNERS_PICK_KEY,
  type PollMessageInput,
  type PollOption,
  type PollSetup,
  type PollStatus,
  type Vote,
  type WinnersPickConfig,
  cyclePlace,
  isWeeklyKind,
  kindOf,
  roundKind,
  withoutMoney,
  nextStart,
  nextOf,
  moneyOf,
  type WeeklyKind,
  cleanOptionName,
} from '@/lib/clanPolls';
import { checkCountsOn, HCW_COFFER_SETTING_KEY, parsePrizeCurrency, prizeCurrencyFor } from '@/lib/competitionGame';
import { parseCompetitionMode } from '@/lib/competitionTeams';
import { setWeeklyPool } from '@/lib/coffer';
import { discordRest, getBotCredentials, getBotTokenSource } from '@/lib/discord-roles';
import { normalizeRsn } from '@/lib/auth';
import { CALLBACK_TYPE, invokerId, invokerNames, MESSAGE_FLAGS, type ActionRow, type Interaction, type InteractionResponse } from '@/lib/discordInteractions';
import { clanPageUrl } from '@/lib/eventLinks';
import { appEmojis, emojiName, type AppEmoji, type EmojiWanted } from '@/lib/discordAppEmojis';
import { eventTypeRefusal } from '@/lib/eventTypeRollout';
import { formatKeyForWeekly } from '@/lib/eventTypeRolloutRules';
import { defaultHuntTitle, huntBountyTotal, huntFromInput, huntIconFor, huntLine, huntTargetsLabel, isRush, parseHunt, serializeHunt, type HuntConfig } from '@/lib/itemHunt';
import { log } from '@/lib/logger';
import { metricGroupOf } from '@/lib/metricGroups';
import { getSetting, setSetting } from '@/lib/settings';
import { bossMetricPicks, weeklyMetricLabel } from '@/lib/constants';
import { isAssetPath, scaledSpritePath } from '@/lib/assetUrls';
import { competitionIconUrl, competitionImageUrl } from '@/lib/tileIcons';
import { autoBalanceTeams, createTeam } from '@/lib/competitionTeamsDb';
import { enrollAllPlayers } from '@/lib/weekly';
import { finalStandings } from '@/lib/weeklyFinish';
import { parseWeeklyPrizes, serializeWeeklyPrizes, totalPrizeGp } from '@/lib/weeklyPrizes';
import { runWeeklyAgain } from '@/lib/weeklyRepeat';
import { defaultWeeklyTitle } from '@/lib/weeklyRepeatPlan';

export type PollRow = typeof clanPolls.$inferSelect;

/** Where ties and "nobody voted" are posted for staff. */
export const POLLS_STAFF_CHANNEL_KEY = 'polls_staff_channel';

export interface PollResult {
  chosen?: string[];
  tied?: string[];
  settled?: string[];
  counts?: Record<string, number>;
  voters?: number;
  made?: number[];
  by?: 'vote' | 'staff' | 'pick' | 'pool';
  /** A winner's pick: the kind its round is for; null is anything on the list. Missing on rounds from before that. */
  kind?: WeeklyKind | null;
}

export function parseResult(raw: string | null | undefined): PollResult {
  try {
    return raw ? (JSON.parse(raw) as PollResult) : {};
  } catch {
    return {};
  }
}

export function parsePickers(raw: string | null | undefined): number[] {
  try {
    const v = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n)) : [];
  } catch {
    return [];
  }
}

const isoNow = (now: number) => new Date(now).toISOString();

// ── Who voted ───────────────────────────────────────────────────────────────────────────────────

/** Discord ids to voter keys: the player behind a linked account, else the Discord id itself. */
async function keysForDiscordIds(ids: string[]): Promise<Map<string, string>> {
  const out = new Map(ids.map((id) => [id, `d:${id}`]));
  if (ids.length === 0) return out;
  // clan-scope: global -- people by their own Discord login, not clan data.
  const rows = await db.select({ discordId: users.discordId, playerId: users.playerId }).from(users).where(inArray(users.discordId, ids));
  for (const r of rows) if (r.discordId && r.playerId) out.set(r.discordId, `p:${r.playerId}`);
  return out;
}

/** The voter keys among `keys` that hold a seat in the clan now. */
async function rosterKeys(clanId: number, keys: string[]): Promise<Set<string>> {
  const players = [...new Set(keys.filter((k) => k.startsWith('p:')).map((k) => Number(k.slice(2))).filter(Number.isInteger))];
  if (players.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ playerId: clanRoster.playerId })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), inArray(clanRoster.playerId, players), isNull(clanRoster.leftAt)));
  return new Set(rows.map((r) => `p:${r.playerId}`));
}

/** Nobody signs in as this roster row's player: only then may a Discord name speak for the character. */
const noLogin = () => notExists(db.select({ one: sql`1` }).from(users).where(eq(users.playerId, clanRoster.playerId)));

/** The clan character one of these Discord names spells, if nobody has signed in for it. */
async function characterNamed(clanId: number, names: string[]): Promise<{ playerId: number; rsn: string } | null> {
  const wanted = [...new Set(names.map(normalizeRsn).filter(Boolean))];
  if (wanted.length === 0) return null;
  const rows = await db
    .select({ playerId: clanRoster.playerId, rsn: clanRoster.rsn, name: clanRoster.rsnNormalized })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), inArray(clanRoster.rsnNormalized, wanted), isNull(clanRoster.leftAt), noLogin()));
  const hit = wanted.map((w) => rows.find((r) => r.name === w)).find((r) => r?.playerId != null);
  return hit ? { playerId: hit.playerId!, rsn: hit.rsn } : null;
}

/**
 * Who each vote on a members-only poll counts for: voter key to player. A linked voter with a seat, or an
 * unlinked Discord login whose name matched a character nobody has signed in for. One vote per player.
 */
async function countedVoters(clanId: number, votes: Pick<Vote, 'voterKey' | 'matchedPlayerId'>[]): Promise<Map<string, number>> {
  const linked = await rosterKeys(clanId, votes.map((v) => v.voterKey));
  const out = new Map([...linked].map((k) => [k, Number(k.slice(2))]));
  const loose = votes.filter((v) => v.matchedPlayerId != null && !linked.has(v.voterKey));
  if (loose.length === 0) return out;
  const rows = await db
    .selectDistinct({ playerId: clanRoster.playerId })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), inArray(clanRoster.playerId, loose.map((v) => v.matchedPlayerId!)), isNull(clanRoster.leftAt), noLogin()));
  const free = new Set(rows.map((r) => r.playerId));
  for (const v of loose) {
    if (out.has(v.voterKey) || !free.has(v.matchedPlayerId!)) continue;
    free.delete(v.matchedPlayerId!);
    out.set(v.voterKey, v.matchedPlayerId!);
  }
  return out;
}

/** Match the unlinked Discord logins on a poll to clan characters by the names Discord has for them. */
async function matchLooseVotes(poll: PollRow): Promise<void> {
  if (!poll.rosterOnly) return;
  // clan-scope: global -- one poll's votes; the caller has the poll.
  const rows = await db
    .selectDistinct({ key: clanPollVotes.voterKey })
    .from(clanPollVotes)
    .where(and(eq(clanPollVotes.pollId, poll.id), like(clanPollVotes.voterKey, 'd:%'), isNull(clanPollVotes.matchedPlayerId)));
  for (const [id, names] of await discordNames(poll.clanId, rows.map((r) => r.key.slice(2)))) {
    const c = await characterNamed(poll.clanId, names);
    // clan-scope: global -- the same poll's votes.
    if (c) await db.update(clanPollVotes).set({ matchedPlayerId: c.playerId }).where(and(eq(clanPollVotes.pollId, poll.id), eq(clanPollVotes.voterKey, `d:${id}`)));
  }
}

export async function isClanMemberPlayer(clanId: number, playerId: number): Promise<boolean> {
  return (await rosterKeys(clanId, [`p:${playerId}`])).size > 0;
}

export async function pollVotes(pollId: number): Promise<Vote[]> {
  // clan-scope: global -- the votes of one poll, whose clan the caller has already checked.
  const rows = await db
    .select({ voterKey: clanPollVotes.voterKey, optionId: clanPollVotes.optionId, source: clanPollVotes.source, matchedPlayerId: clanPollVotes.matchedPlayerId })
    .from(clanPollVotes)
    .where(and(eq(clanPollVotes.pollId, pollId), inArray(clanPollVotes.source, ['site', 'discord'])))
    .orderBy(clanPollVotes.id);
  return rows as Vote[];
}

export async function pollTally(poll: PollRow): Promise<{ counts: Map<string, number>; voters: number }> {
  const votes = await pollVotes(poll.id);
  const counted = poll.rosterOnly ? new Set((await countedVoters(poll.clanId, votes)).keys()) : null;
  return { counts: tally(votes, parseOptions(poll.options), counted), voters: voterCount(votes, counted) };
}

// ── Discord ─────────────────────────────────────────────────────────────────────────────────────

async function clanLink(clanId: number, path = '/#polls'): Promise<string | null> {
  const [c] = await db.select({ slug: hosts.slug, kind: hosts.kind }).from(hosts).where(eq(hosts.id, clanId)).limit(1);
  return clanPageUrl(c, path);
}

async function botPost(clanId: number, channelId: string, body: unknown): Promise<string | null> {
  const creds = await getBotCredentials(clanId);
  if (!creds) return null;
  const res = await discordRest(creds.botToken, `/channels/${channelId}/messages`, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) {
    log.warn('polls.discord-post-failed', { clanId, channelId, status: res.status });
    return null;
  }
  return ((await res.json()) as { id?: string }).id ?? null;
}

/** The icon an option shows in Discord: what it counts, the first of several. */
function emojiFor(o: Omit<PollOption, 'id'>): EmojiWanted | null {
  const hunt = o.type === 'hunt' ? huntOf(o as PollOption) : null;
  const metric = o.type === 'boss' || o.type === 'skill' ? o.metric : hunt?.killsOf;
  const key = metric ? (o.type === 'skill' ? metric.split('+')[0] : bossMetricPicks(metric)[0]) : null;
  const url = key ? competitionIconUrl(o.type === 'skill' ? 'skill' : 'boss', key, 4) : o.type === 'efficiency' ? competitionIconUrl('efficiency', '', 4) : o.icon ? scaledSpritePath(o.icon, 4) : null;
  if (!url || !isAssetPath(url)) return null;
  const file = decodeURIComponent(url.split('?')[0].split('/').pop() ?? '').replace(/\.\w+$/, '');
  return { name: emojiName(key ?? (o.type === 'efficiency' ? 'efficiency' : /^\d+$/.test(file) ? `item_${file}` : file)), url };
}

/** How long a message waits for icons it has never used before; it goes without them after that and gets them with its next update. */
const EMOJI_PATIENCE_MS = 6_000;

async function emojisFor<T extends Omit<PollOption, 'id'>>(token: string | undefined, options: T[], idOf: (o: T) => string, patience = EMOJI_PATIENCE_MS): Promise<Map<string, AppEmoji>> {
  const wanted = options.map((o) => ({ o, w: emojiFor(o) })).filter((x): x is { o: T; w: EmojiWanted } => !!x.w);
  if (!token || !wanted.length) return new Map();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const got = await Promise.race([appEmojis(token, wanted.map((x) => x.w)), new Promise<Map<string, AppEmoji>>((r) => { timer = setTimeout(() => r(new Map()), patience); })]);
  clearTimeout(timer);
  return new Map(wanted.flatMap(({ o, w }) => (got.has(w.name) ? [[idOf(o), got.get(w.name)!] as const] : [])));
}

/** What the poll's own message says, as it stands. */
async function messageOf(poll: PollRow): Promise<PollMessageInput> {
  const result = parseResult(poll.result);
  const options = parseOptions(poll.options);
  const [{ counts, voters }, link, creds] = await Promise.all([pollTally(poll), clanLink(poll.clanId), getBotCredentials(poll.clanId)]);
  return {
    id: poll.id,
    status: poll.status as PollStatus,
    question: poll.question,
    options,
    emojis: await emojisFor(creds?.botToken, options, (o) => o.id),
    counts,
    voters,
    multi: poll.multi,
    closesAt: poll.closesAt,
    chosen: result.chosen,
    tied: result.tied,
    link,
  };
}

/** Bring a button poll's Discord message in line with the votes and status stored now. Never throws. */
export async function refreshPollMessage(pollId: number): Promise<void> {
  try {
    // clan-scope: global -- one poll by its own id; the message goes to that poll's own clan.
    const poll = await db.query.clanPolls.findFirst({ where: eq(clanPolls.id, pollId) });
    if (!poll?.discordButtons || !poll.channelId || !poll.messageId) return;
    // Still the winner's to pick: its message isn't a vote yet (postPickMessage).
    if (parseOptions(poll.options).length === 0) return poll.status === 'cancelled' ? endPickMessage(poll, 'This winner’s pick was cancelled.') : undefined;
    const creds = await getBotCredentials(poll.clanId);
    if (!creds) return;
    const res = await discordRest(creds.botToken, `/channels/${poll.channelId}/messages/${poll.messageId}`, { method: 'PATCH', body: JSON.stringify(pollMessageEdit(await messageOf(poll))) });
    if (!res.ok) log.warn('polls.discord-edit-failed', { pollId, status: res.status });
  } catch (err) {
    log.warn('polls.discord-edit-failed', { pollId }, err);
  }
}

/** Votes landing together become one edit: the first waits this long, and edits are at least this far apart. */
const EDIT_GAP_MS = 2_500;
const editing = new Map<number, { again: boolean }>();

/** Update the poll's Discord message shortly. The tick corrects one lost to a restart. */
export function queuePollMessage(poll: Pick<PollRow, 'id' | 'discordButtons' | 'messageId'>): void {
  if (!poll.discordButtons || !poll.messageId) return;
  const running = editing.get(poll.id);
  if (running) {
    running.again = true;
    return;
  }
  const state = { again: false };
  editing.set(poll.id, state);
  const run = async () => {
    state.again = false;
    await refreshPollMessage(poll.id);
    if (state.again) setTimeout(run, EDIT_GAP_MS).unref?.();
    else editing.delete(poll.id);
  };
  setTimeout(run, EDIT_GAP_MS).unref?.();
}

/** Votes landing together reach open pages and panels as one: the first soon, then at most this often. */
const MOVED_SOON_MS = 250;
const MOVED_GAP_MS = 2_000;
const moving = new Map<number, { again: boolean }>();

/**
 * A clan's poll changed (a vote from anywhere, opened, closed, cancelled): its members' open website tabs
 * and plugin panels show it now (lib/push/hub tellPoll). A hint only: without it they catch up on their own.
 */
export function pollMoved(clanId: number): void {
  const running = moving.get(clanId);
  if (running) {
    running.again = true;
    return;
  }
  const state = { again: false };
  moving.set(clanId, state);
  const run = async () => {
    state.again = false;
    await tellPollMoved(clanId).catch((err) => log.warn('polls.moved-failed', { clanId }, err));
    setTimeout(() => (state.again ? void run() : moving.delete(clanId)), MOVED_GAP_MS).unref?.();
  };
  setTimeout(run, MOVED_SOON_MS).unref?.();
}

export async function tellPollMoved(clanId: number): Promise<void> {
  const rows = await db
    .selectDistinct({ id: users.id })
    .from(clanRoster)
    .innerJoin(users, eq(users.playerId, clanRoster.playerId))
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt)));
  // pg_notify carries at most ~8 KB: a big clan goes in slices.
  for (let i = 0; i < rows.length; i += 500) {
    await db.execute(sql`select pg_notify('anvil_push', ${JSON.stringify({ k: 'poll', p: rows.slice(i, i + 500).map((r) => r.id) })})`);
  }
}

/** The most options a poll posted here can have: a clan on its own bot posts Discord's native poll, which takes fewer. */
export async function maxOptionsFor(clanId: number, channelId: string | null): Promise<number> {
  return channelId && (await getBotTokenSource(clanId)) === 'byo' ? MAX_NATIVE_OPTIONS : MAX_OPTIONS;
}

/** Tell the channel, and the winner by name, that there is a pick to make. A clan on its own bot gets a link: its buttons don't reach us. */
async function postPickMessage(poll: PollRow, comp: string): Promise<void> {
  if (!poll.channelId) return;
  const pickers = parsePickers(poll.pickers);
  // clan-scope: global -- the pickers' own logins and names.
  const [people, named, link, source] = await Promise.all([
    db.select({ discordId: users.discordId }).from(users).where(inArray(users.playerId, pickers)),
    db.select({ name: players.displayName }).from(players).where(inArray(players.id, pickers)),
    clanLink(poll.clanId),
    getBotTokenSource(poll.clanId),
  ]);
  const button = source !== 'byo';
  const id = await botPost(poll.clanId, poll.channelId, pickMessage({ id: poll.id, title: `${comp} is over`, who: named.map((x) => x.name).join(', ') || 'Winner', discordIds: people.flatMap((x) => (x.discordId ? [x.discordId] : [])), maxPicks: poll.maxPicks, pickBy: poll.pickBy, link, button, kind: parseResult(poll.result).kind }));
  if (id && button) await db.update(clanPolls).set({ messageId: id, discordButtons: true }).where(and(eq(clanPolls.id, poll.id), eq(clanPolls.clanId, poll.clanId), eq(clanPolls.status, 'picking')));
}

/** The pick is made: its message says so and loses its button. The vote, if there is one, is a message of its own. */
async function endPickMessage(poll: Pick<PollRow, 'id' | 'clanId' | 'channelId' | 'messageId' | 'discordButtons' | 'maxPicks'>, outcome: string): Promise<void> {
  if (!poll.discordButtons || !poll.channelId || !poll.messageId) return;
  const creds = await getBotCredentials(poll.clanId);
  if (!creds) return;
  const res = await discordRest(creds.botToken, `/channels/${poll.channelId}/messages/${poll.messageId}`, { method: 'PATCH', body: JSON.stringify(pickMessage({ id: poll.id, title: '', who: '', discordIds: [], maxPicks: poll.maxPicks, pickBy: null, link: null, button: false, outcome })) }).catch(() => null);
  if (!res?.ok) log.warn('polls.discord-edit-failed', { pollId: poll.id, status: res?.status });
}

/** Post the poll: with vote buttons, or as a native Discord poll for a clan on its own bot. */
async function postDiscordPoll(poll: PollRow, now: number): Promise<void> {
  if (!poll.channelId || poll.messageId || !poll.closesAt) return;
  if ((await getBotTokenSource(poll.clanId)) !== 'byo') {
    const id = await botPost(poll.clanId, poll.channelId, pollMessage(await messageOf(poll)));
    if (id) await db.update(clanPolls).set({ messageId: id, discordButtons: true }).where(and(eq(clanPolls.id, poll.id), eq(clanPolls.clanId, poll.clanId)));
    return;
  }
  const hours = Math.max(1, Math.round((Date.parse(poll.closesAt) - now) / 3_600_000));
  const link = await clanLink(poll.clanId);
  const body: Record<string, unknown> = { poll: discordPollBody(poll.question, parseOptions(poll.options), hours, poll.multi), allowed_mentions: { parse: [] } };
  if (link) body.components = [{ type: 1, components: [{ type: 2, style: 5, label: 'Vote on the site', url: link }] }];
  const id = await botPost(poll.clanId, poll.channelId, body);
  if (id) await db.update(clanPolls).set({ messageId: id }).where(and(eq(clanPolls.id, poll.id), eq(clanPolls.clanId, poll.clanId)));
}

/** Re-read everyone's votes on a native Discord poll (Discord answer ids are 1..n in option order). */
async function syncDiscordVotes(poll: PollRow): Promise<void> {
  if (!poll.channelId || !poll.messageId || poll.discordButtons) return;
  const creds = await getBotCredentials(poll.clanId);
  if (!creds) return;
  const options = parseOptions(poll.options);
  const byOption = new Map<string, string[]>();
  for (const o of options) {
    const ids: string[] = [];
    let after = '';
    for (let page = 0; page < 20; page++) {
      const res = await discordRest(creds.botToken, `/channels/${poll.channelId}/polls/${poll.messageId}/answers/${o.id}?limit=100${after ? `&after=${after}` : ''}`);
      if (!res.ok) {
        log.warn('polls.discord-voters-failed', { pollId: poll.id, status: res.status });
        return; // keep what we had rather than wipe it on a bad read
      }
      const users = ((await res.json()) as { users?: { id: string }[] }).users ?? [];
      ids.push(...users.map((u) => u.id));
      if (users.length < 100) break;
      after = users[users.length - 1].id;
    }
    byOption.set(o.id, ids);
  }
  const keys = await keysForDiscordIds([...new Set([...byOption.values()].flat())]);
  const rows = [...byOption].flatMap(([optionId, ids]) => ids.map((id) => ({ pollId: poll.id, voterKey: keys.get(id) ?? `d:${id}`, optionId, source: 'discord' })));
  await db.transaction(async (tx) => {
    const gone = await tx.delete(clanPollVotes).where(and(eq(clanPollVotes.pollId, poll.id), eq(clanPollVotes.source, 'discord'))).returning({ key: clanPollVotes.voterKey, matched: clanPollVotes.matchedPlayerId });
    const matched = new Map(gone.map((g) => [g.key, g.matched]));
    if (rows.length) await tx.insert(clanPollVotes).values(rows.map((r) => ({ ...r, matchedPlayerId: matched.get(r.voterKey) ?? null }))).onConflictDoNothing();
  });
  await matchLooseVotes(poll);
}

/** End a native Discord poll. A button poll loses its buttons when its message is next refreshed. */
export async function expireDiscordPoll(poll: PollRow): Promise<void> {
  if (!poll.channelId || !poll.messageId || poll.discordButtons) return;
  const creds = await getBotCredentials(poll.clanId);
  if (!creds) return;
  // Already ended on its own is fine: this only matters when staff close it early.
  await discordRest(creds.botToken, `/channels/${poll.channelId}/polls/${poll.messageId}/expire`, { method: 'POST' }).catch(() => null);
}

async function tellStaff(clanId: number, text: string): Promise<void> {
  const channel = await getSetting(clanId, POLLS_STAFF_CHANNEL_KEY);
  if (!channel) return;
  const link = await clanLink(clanId, '/admin/polls');
  await botPost(clanId, channel, { content: link ? `${text}\n${link}` : text, allowed_mentions: { parse: [] } }).catch(() => null);
}

// ── What can be voted on ────────────────────────────────────────────────────────────────────────

type Comp = typeof weeklyCompetitions.$inferSelect;

/** May a poll's result run this competition again? Not a race against other clans: that invites them afresh, which is an admin's call. */
async function canRunAgain(comp: Comp): Promise<boolean> {
  if (parseCompetitionMode(comp.mode) === 'clans') return false;
  return !(await eventTypeRefusal(formatKeyForWeekly(comp.type, parseHunt(comp.hunt)?.rule), comp.clanId));
}

export interface RunChoice {
  id: number;
  title: string;
  kind: string;
  weekly: WeeklyKind | null;
  /** A Boss Rush's or item hunt's rules, to start a new one from. */
  hunt?: HuntConfig;
}

/**
 * The clan's competitions that a skill or a boss alone can't describe, newest first and one per name: Boss
 * Rushes, item hunts and boss weeks counted in waves. Voted for, each runs again with its own settings.
 */
export async function runChoices(clanId: number): Promise<RunChoice[]> {
  const rows = await db
    .select()
    .from(weeklyCompetitions)
    .where(and(eq(weeklyCompetitions.clanId, clanId), or(eq(weeklyCompetitions.type, 'hunt'), isNotNull(weeklyCompetitions.runCount))))
    .orderBy(desc(weeklyCompetitions.id))
    .limit(60);
  const out: RunChoice[] = [];
  const named = new Set<string>();
  for (const c of rows) {
    const name = c.title.trim().toLowerCase();
    if (named.has(name) || !(await canRunAgain(c))) continue;
    named.add(name);
    const hunt = c.type === 'hunt' ? parseHunt(c.hunt) : null;
    out.push({ id: c.id, title: c.title, kind: c.type !== 'hunt' ? 'boss, by waves' : isRush(hunt) ? 'Boss Rush' : 'item hunt', weekly: kindOfComp(c), ...(hunt ? { hunt } : {}) });
  }
  return out;
}

/** Which kind of weekly a competition is. */
export const kindOfComp = (c: Pick<Comp, 'type' | 'hunt'>): WeeklyKind | null => (c.type === 'hunt' ? (isRush(parseHunt(c.hunt)) ? 'rush' : 'hunt') : isWeeklyKind(c.type) ? c.type : null);

/** A hunt's item or pet, else the first boss it counts. */
function iconOf(c: Comp): string | null {
  const bosses = c.type === 'hunt' ? parseHunt(c.hunt)?.killsOf : null;
  return huntIconFor(c.hunt) ?? (bosses ? competitionIconUrl('boss', bosses) : competitionIconUrl(c.type, c.metric));
}

/** The types an option may set up here (rollout and the clan's Features), 'run' aside: canRunAgain asks per competition. A Boss Rush is 'rush'. */
export async function openPollTypes(clanId: number): Promise<Set<string>> {
  const types = ['skill', 'boss', 'efficiency', 'rush', 'hunt'];
  const refused = await Promise.all(types.map((t) => eventTypeRefusal(t === 'rush' ? formatKeyForWeekly('hunt', 'rush') : formatKeyForWeekly(t), clanId)));
  return new Set(types.filter((_, i) => !refused[i]));
}

const huntOf = (o: PollOption) => (o.type === 'hunt' && o.hunt ? parseHunt(JSON.stringify(o.hunt)) : null);
const typeKey = (o: PollOption) => (o.type === 'hunt' && isRush(huntOf(o)) ? 'rush' : o.type);

/**
 * What is wrong with the Boss Rushes and item hunts a form sent, in the words the event form uses; the
 * good ones come back as they are stored. `money`: may this person promise prizes and bounties?
 */
export function checkHuntOptions(raw: unknown, money: boolean, max = MAX_POOL): { ok: true; options: unknown[] } | { ok: false; error: string } {
  const options: unknown[] = [];
  for (const o of cleanOptions(raw, max)) {
    if (!money && o.setup?.prizes) return { ok: false, error: 'Only a treasurer or admin can set prizes. Take them off, or ask one of them to start the poll.' };
    if (o.type !== 'hunt') {
      options.push(o);
      continue;
    }
    const checked = huntFromInput(o.hunt);
    if (!checked.ok) return { ok: false, error: `${o.name ?? 'Boss Rush or item hunt'}: ${checked.error}` };
    if (!money && huntBountyTotal(checked.config) > 0) return { ok: false, error: 'Only a treasurer or admin can set a bounty. Take it off, or ask one of them to start the poll.' };
    options.push({ ...o, hunt: checked.config });
  }
  return { ok: true, options };
}

const withoutBounties = (h: HuntConfig): HuntConfig => ({ ...h, items: h.items.map(({ bounty: _bounty, ...item }) => item) });

/** A hunt option as stored: its rules checked, its name, words and picture written here. Without `money`, no prizes or bounties. */
function resolvePlain(o: PollOption, money: boolean): PollOption | null {
  const { money: _money, setup, ...rest } = o;
  const kept = setup && !money ? { ...setup, prizes: undefined } : setup;
  const base = { ...rest, ...(kept ? { setup: kept } : {}), ...(money ? { money: true } : {}) };
  if (o.type !== 'hunt') return base;
  const read = huntOf(o);
  if (!read) return null;
  const hunt = money ? read : withoutBounties(read);
  return { ...base, hunt, label: defaultHuntTitle(hunt).slice(0, MAX_ANSWER), about: huntLine(hunt, huntTargetsLabel(hunt)).slice(0, 200), icon: huntIconFor(serializeHunt(hunt)) };
}

/**
 * Options as asked for, checked against this clan: a type it can't create is dropped, an earlier
 * competition gets its own name and picture, and one that isn't the clan's is dropped.
 * `money`: which earlier competitions a treasurer or admin approved with their prizes and fee.
 */
export async function resolveOptions(clanId: number, raw: unknown, max?: number, money: (o: PollOption) => boolean = () => false): Promise<PollOption[]> {
  const open = await openPollTypes(clanId);
  const options = cleanOptions(raw, max)
    .filter((o) => o.type === 'run' || open.has(typeKey(o)))
    .flatMap((o) => (o.type === 'run' ? [o] : (resolvePlain(o, money(o)) ?? [])));
  const ids = options.filter((o) => o.type === 'run').map((o) => Number(o.metric));
  if (ids.length === 0) return cleanOptions(options, max, true);
  const rows = await db.select().from(weeklyCompetitions).where(and(eq(weeklyCompetitions.clanId, clanId), inArray(weeklyCompetitions.id, ids)));
  const known = new Map<string, Comp>();
  for (const c of rows) if (await canRunAgain(c)) known.set(String(c.id), c);
  return cleanOptions(
    options.flatMap((o) => {
      if (o.type !== 'run') return [o];
      const c = known.get(o.metric);
      return c ? [{ ...o, label: c.title, icon: iconOf(c), kind: kindOfComp(c) ?? undefined, ...(money(o) ? { money: true } : {}) }] : [];
    }),
    max,
    true,
  );
}

// ── Making the competitions ─────────────────────────────────────────────────────────────────────

/** The competition whose settings a result copies: the poll's own pick, else the clan's latest of that kind. */
async function templateFor(poll: PollRow, type: string) {
  if (poll.templateCompetitionId) {
    const t = await db.query.weeklyCompetitions.findFirst({ where: and(eq(weeklyCompetitions.id, poll.templateCompetitionId), eq(weeklyCompetitions.clanId, poll.clanId)) });
    if (t) return t;
  }
  return db.query.weeklyCompetitions.findFirst({
    where: and(eq(weeklyCompetitions.clanId, poll.clanId), eq(weeklyCompetitions.type, type)),
    orderBy: desc(weeklyCompetitions.id),
  });
}

/** "BOTW: DT2 bosses": the name voted for, when it has one of its own. */
function titleOf(o: PollOption): string {
  const plain = defaultWeeklyTitle(o.type, o.metric);
  if (o.type === 'hunt') return (o.name ?? o.label ?? 'Item hunt').slice(0, 100);
  return (o.name || metricGroupOf(o.type, o.metric)) && optionLabel(o) !== weeklyMetricLabel(o.type, o.metric) ? `${plain.slice(0, plain.indexOf(':'))}: ${optionLabel(o)}` : plain;
}

/** What an option counts, as a competition holds it. */
function whatOf(o: PollOption) {
  const hunt = huntOf(o);
  if (hunt) return { type: 'hunt', metric: huntTargetsLabel(hunt), hunt: serializeHunt(o.money ? hunt : withoutBounties(hunt)) };
  return { type: o.type, metric: o.metric, runCount: o.setup?.runCount ? JSON.stringify(o.setup.runCount) : null };
}

const ladder = (places: number[]) => (places.length ? serializeWeeklyPrizes(parseWeeklyPrizes(JSON.stringify({ places: places.map((gp) => ({ gp })), payZeroGain: false }))) : null);

/** The poll's own settings as a competition's columns. Its money was checked when the poll was started (api/admin/polls). */
function settingsOf(s: PollSetup, o: PollOption, hcwCoffer: boolean) {
  // A game with no hiscores can score a hunt but not a boss: that option then counts the main game.
  const counts = checkCountsOn(s.countsOn, o.type);
  const countsOn = counts.ok ? counts.value : 'main';
  return {
    includeGuests: s.includeGuests ? 1 : 0,
    prizes: ladder(s.prizes),
    countsOn,
    prizeCurrency: prizeCurrencyFor(s.prizeCurrency, countsOn, hcwCoffer),
    selfSignup: s.signup,
    hostEntrants: s.signup ? 'selected' : 'all',
    entryFee: s.entryFee,
    feesToPrizes: !!s.entryFee && s.feesToPrizes,
    feeGatesPrize: s.feeGatesPrize,
    pingRoleId: s.pingRoleId,
    pingOnStart: s.pingOnStart,
    pingOnEnd: s.pingOnEnd,
    postOnStart: s.postOnStart,
    postOnEnd: s.postOnEnd,
    // A Boss Rush or item hunt is everyone for themselves.
    mode: teamsFor(s, o).length ? 'teams' : 'solo',
  };
}

/** When the competition a round follows ends: taking turns, the one still running; else the one whose winner picked. */
async function lastEnd(poll: PollRow, cfg: WinnersPickConfig): Promise<number | null> {
  const id = poll.sourceCompetitionId ?? poll.templateCompetitionId;
  const last = ownTurns(cfg)
    ? (await turnComps(poll.clanId, cfg)).all.at(-1)
    : id
      ? await db.query.weeklyCompetitions.findFirst({ where: and(eq(weeklyCompetitions.id, id), eq(weeklyCompetitions.clanId, poll.clanId)) })
      : null;
  return last ? Date.parse(last.endDate) : null;
}

const teamsFor = (s: PollSetup | null, o: PollOption) => (s && o.type !== 'hunt' ? s.teams : []);

/**
 * Set up the competitions for `chosen` (option ids, in order) and mark the poll done. Only one
 * caller wins the poll (closed / tied / picking → done); the rest get null.
 */
export async function makeFromPoll(pollId: number, clanId: number, chosen: string[], by: PollResult['by'], now = Date.now()): Promise<number[] | null> {
  const [poll] = await db
    .update(clanPolls)
    .set({ status: 'done', decidedAt: isoNow(now) })
    .where(and(eq(clanPolls.id, pollId), eq(clanPolls.clanId, clanId), inArray(clanPolls.status, ['picking', 'open', 'closed', 'tied'])))
    .returning();
  if (!poll) return null;
  const options = parseOptions(poll.options);
  const picks = chosen.map((id) => options.find((o) => o.id === id)).filter((o): o is PollOption => !!o);
  const result = parseResult(poll.result);
  const made: number[] = [];
  try {
    const startAt = poll.startAt ? Date.parse(poll.startAt) : NaN;
    let base = Number.isFinite(startAt) && startAt > now ? startAt : nextHour(now + poll.startDelayHours * 3_600_000);
    if (poll.kind === 'winners_pick' && !poll.startAt) {
      const cfg = parseWinnersPick(await getSetting(poll.clanId, WINNERS_PICK_KEY));
      base = nextStart(cfg, now, await lastEnd(poll, cfg));
    }
    const windows = scheduleWindows(base, picks.map((o) => o.setup?.hours ?? parsePollSetup(poll.setup, o)?.hours ?? poll.lengthDays * 24));
    const hcwCoffer = poll.setup ? (await getSetting(poll.clanId, HCW_COFFER_SETTING_KEY)) === '1' : false;
    const open = await openPollTypes(poll.clanId);
    for (const [i, opt] of picks.entries()) {
      if (opt.type === 'run') {
        const prev = await db.query.weeklyCompetitions.findFirst({ where: and(eq(weeklyCompetitions.id, Number(opt.metric)), eq(weeklyCompetitions.clanId, poll.clanId)) });
        if (!prev) throw new Error(`competition ${opt.metric} is gone`);
        if (!(await canRunAgain(prev))) throw new Error(`competition ${opt.metric} can't run again here`);
        // Its prizes only when this very competition was approved with them, not just the poll.
        await runWeeklyAgain(prev, { userId: poll.createdById, window: windows[i], money: poll.copyMoney && opt.money === true, onMade: (id) => made.push(id) });
        continue;
      }
      if (!open.has(typeKey(opt))) throw new Error(`${opt.type} competitions are off for this clan`);
      const setup = parsePollSetup(poll.setup, opt);
      const t = setup ? null : await templateFor(poll, opt.type);
      // Money only from the competition the poll named when it was approved, never the fallback
      // "latest of that kind", which may be a later one with a bigger pot.
      const money = poll.copyMoney && !!poll.templateCompetitionId && t?.id === poll.templateCompetitionId;
      const [comp] = await db
        .insert(weeklyCompetitions)
        .values({
          clanId: poll.clanId,
          ...whatOf(opt),
          title: titleOf(opt),
          startDate: windows[i].startDate,
          endDate: windows[i].endDate,
          createdById: poll.createdById ?? t?.createdById ?? null,
          status: 'upcoming',
          includeGuests: t?.includeGuests ?? 1,
          // Prizes and fees spend the coffer: copied only when a treasurer or admin set the poll up,
          // the same line creating a competition by hand draws.
          prizes: money ? (t?.prizes ?? null) : null,
          countsOn: t?.countsOn,
          prizeCurrency: t?.prizeCurrency,
          selfSignup: t?.selfSignup,
          // People enter a sign-up competition themselves, so nobody is swept in.
          hostEntrants: t?.selfSignup ? 'selected' : undefined,
          entryFee: money ? t?.entryFee : undefined,
          feesToPrizes: money ? t?.feesToPrizes : undefined,
          feeGatesPrize: money ? t?.feeGatesPrize : undefined,
          pingRoleId: t?.pingRoleId ?? null,
          pingOnStart: t?.pingOnStart,
          pingOnEnd: t?.pingOnEnd,
          postOnStart: t?.postOnStart,
          postOnEnd: t?.postOnEnd,
          ...(setup ? settingsOf(setup, opt, hcwCoffer) : {}),
          // An option's own prizes, approved as it was written.
          ...(opt.money && opt.setup?.prizes ? { prizes: ladder(opt.setup.prizes) } : {}),
        })
        .returning();
      made.push(comp.id);
      const total = comp.prizes ? totalPrizeGp(parseWeeklyPrizes(comp.prizes)) : 0;
      if (total > 0) {
        const currency = parsePrizeCurrency(comp.prizeCurrency);
        const held = await setWeeklyPool({ clanId: comp.clanId, competitionId: comp.id, amount: total, hold: true, userId: null, currency });
        if (!held.ok) await setWeeklyPool({ clanId: comp.clanId, competitionId: comp.id, amount: total, hold: false, userId: null, currency });
      }
      // Teams first, so everyone lands on one; then split evenly, as the event form does.
      const teams = teamsFor(setup, opt);
      for (const name of teams) await createTeam(comp.id, name);
      await enrollAllPlayers(comp.id);
      if (teams.length) await autoBalanceTeams(comp);
    }
  } catch (err) {
    log.warn('polls.make-failed', { pollId, made }, err);
    // Nothing made: hand it back to staff to try again rather than leave it marked set up.
    if (made.length === 0) {
      await db
        .update(clanPolls)
        .set({ status: 'closed', result: JSON.stringify({ ...result, chosen: picks.map((p) => p.id) }) })
        .where(and(eq(clanPolls.id, poll.id), eq(clanPolls.clanId, clanId)));
      await refreshPollMessage(poll.id);
      return null;
    }
  }
  await db
    .update(clanPolls)
    .set({ result: JSON.stringify({ ...result, chosen: picks.map((p) => p.id), made, by }) })
    .where(and(eq(clanPolls.id, poll.id), eq(clanPolls.clanId, clanId)));
  // The chain waits on the last one made.
  if (poll.kind === 'winners_pick' && made.length) {
    const cfg = parseWinnersPick(await getSetting(clanId, WINNERS_PICK_KEY));
    await setSetting(clanId, WINNERS_PICK_KEY, JSON.stringify({ ...cfg, tip: made[made.length - 1] }));
  }
  await refreshPollMessage(poll.id);
  log.info('polls.made', { pollId, clanId, made });
  return made;
}

// ── Opening and closing ─────────────────────────────────────────────────────────────────────────

export interface NewPoll {
  clanId: number;
  question: string;
  options: PollOption[];
  multi: boolean;
  hours: number;
  channelId: string | null;
  resultMode: 'winner' | 'series';
  topN: number;
  make: 'auto' | 'ask';
  startAt: string | null;
  startDelayHours?: number;
  lengthDays: number;
  templateCompetitionId: number | null;
  rosterOnly: boolean;
  copyMoney: boolean;
  /** How what wins is set up. Without it, copied from an earlier competition. */
  setup?: PollSetup | null;
  createdById: number | null;
}

/** An earlier competition's settings as a poll's own, to start from. */
export function setupFrom(c: Comp): PollSetup {
  const planned = c.type === 'hunt' ? parseHunt(c.hunt)?.plannedEnd : null;
  return cleanPollSetup({
    hours: Math.round((Date.parse(planned ?? c.endDate) - Date.parse(c.startDate)) / 3_600_000),
    prizes: parseWeeklyPrizes(c.prizes).places.map((p) => p.gp),
    includeGuests: !!c.includeGuests,
    signup: c.selfSignup,
    entryFee: c.entryFee,
    feesToPrizes: c.entryFee ? c.feesToPrizes : true,
    feeGatesPrize: c.feeGatesPrize,
    countsOn: c.countsOn,
    prizeCurrency: c.prizeCurrency,
    pingRoleId: c.pingRoleId,
    pingOnStart: c.pingOnStart,
    pingOnEnd: c.pingOnEnd,
    postOnStart: c.postOnStart,
    postOnEnd: c.postOnEnd,
  });
}

export async function createPoll(p: NewPoll, now = Date.now()): Promise<PollRow> {
  const [poll] = await db
    .insert(clanPolls)
    .values({
      clanId: p.clanId,
      kind: 'staff',
      status: 'open',
      question: p.question,
      options: JSON.stringify(p.options),
      multi: p.multi,
      closesAt: isoNow(now + Math.round(p.hours) * 3_600_000),
      channelId: p.channelId,
      resultMode: p.resultMode,
      topN: p.resultMode === 'series' ? p.topN : 1,
      make: p.make,
      startAt: p.startAt,
      startDelayHours: p.startDelayHours ?? 0,
      lengthDays: p.lengthDays,
      templateCompetitionId: p.templateCompetitionId,
      rosterOnly: p.rosterOnly,
      copyMoney: p.copyMoney,
      setup: p.setup ? JSON.stringify(p.setup) : null,
      createdById: p.createdById,
    })
    .returning();
  await postDiscordPoll(poll, now).catch((err) => log.warn('polls.post-failed', { pollId: poll.id }, err));
  pollMoved(poll.clanId);
  return poll;
}

/** Close an open poll now (its time is up, or staff closed it) and decide it. */
export async function closePoll(pollId: number, clanId: number, now = Date.now()): Promise<PollRow | null> {
  const current = await db.query.clanPolls.findFirst({ where: and(eq(clanPolls.id, pollId), eq(clanPolls.clanId, clanId)) });
  if (!current || current.status !== 'open') return null;
  await settleLinkedVotes(current);
  await expireDiscordPoll(current);
  await syncDiscordVotes(current).catch((err) => log.warn('polls.final-sync-failed', { pollId }, err));
  const { counts, voters } = await pollTally(current);
  const options = parseOptions(current.options);
  const d = decide(counts, options, current.resultMode === 'series' ? current.topN : 1);
  const base: PollResult = { counts: Object.fromEntries(counts), voters };
  const status = d.kind === 'chosen' ? 'closed' : 'tied';
  const result: PollResult = d.kind === 'chosen' ? { ...base, chosen: d.ids, by: 'vote' } : d.kind === 'tie' ? { ...base, tied: d.ids, settled: d.settled } : { ...base, tied: options.map((o) => o.id), settled: [] };
  const [closed] = await db
    .update(clanPolls)
    .set({ status, result: JSON.stringify(result), decidedAt: isoNow(now), closesAt: current.closesAt && Date.parse(current.closesAt) < now ? current.closesAt : isoNow(now) })
    .where(and(eq(clanPolls.id, pollId), eq(clanPolls.clanId, clanId), eq(clanPolls.status, 'open')))
    .returning();
  if (!closed) return null;
  pollMoved(clanId);
  // Set up at once below, its message is brought up to date there.
  if (!(d.kind === 'chosen' && closed.make === 'auto')) await refreshPollMessage(closed.id);
  if (d.kind === 'chosen' && closed.make === 'auto') {
    await makeFromPoll(closed.id, clanId, d.ids, 'vote', now);
  } else if (d.kind === 'chosen') {
    await tellStaff(clanId, `Poll "${closed.question}" closed: ${d.ids.map((id) => optionLabel(options.find((o) => o.id === id)!)).join(', ')} won. Set it up on the site.`);
  } else {
    const names = (result.tied ?? []).map((id) => optionLabel(options.find((o) => o.id === id)!)).join(', ');
    await tellStaff(clanId, d.kind === 'tie' ? `Poll "${closed.question}" is tied between ${names}. Pick one on the site.` : `Nobody voted in "${closed.question}". Pick one on the site.`);
  }
  return db.query.clanPolls.findFirst({ where: and(eq(clanPolls.id, pollId), eq(clanPolls.clanId, clanId)) }).then((r) => r ?? null);
}

/** A winner's pick between kinds, each with settings of its own: there is no one setup to change. */
export const mixedKinds = (poll: PollRow) => poll.kind === 'winners_pick' && new Set(parseOptions(poll.options).map((o) => kindOf(o))).size > 1;

/** What a poll's result is set up with now: its own setup, or for one from before that, what it would copy. */
export async function currentSetup(poll: PollRow): Promise<PollSetup> {
  const options = parseOptions(poll.options);
  const own = parsePollSetup(poll.setup) ?? (options[0] ? parsePollSetup(poll.setup, options[0]) : null);
  if (own) return own;
  const t = await templateFor(poll, options[0]?.type ?? 'skill');
  const setup = { ...(t ? setupFrom(t) : cleanPollSetup({})), hours: poll.lengthDays * 24 };
  return poll.copyMoney && !!poll.templateCompetitionId && t?.id === poll.templateCompetitionId ? setup : withoutMoney(setup);
}

/** One staff may still change: nothing has been set up from it yet. */
export const EDITABLE = ['open', 'closed', 'tied'];

/**
 * Change how what wins is set up, while the vote runs or before the result is made. What each option
 * counts, and its place, stay: people voted for them. Its name (not on Discord's own poll, which can't be
 * edited), kills or waves, length and prizes may change. Without `money`, nothing that spends any.
 */
export async function editPoll(
  poll: PollRow,
  input: { options?: unknown; setup?: unknown; startAt?: unknown; make?: unknown },
  money: boolean,
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  if (!EDITABLE.includes(poll.status)) return { ok: false, error: 'It’s already finished.', status: 409 };
  const refused = { ok: false as const, error: 'Only a treasurer or admin can change prizes or an entry fee. Leave them as they are, or ask one of them.', status: 403 };
  const before = await currentSetup(poll);
  const mixed = mixedKinds(poll);
  const setup = mixed || input.setup === undefined ? before : cleanPollSetup(input.setup);
  if (!money && moneyOf(setup) !== moneyOf(before)) return refused;
  const native = !!poll.messageId && !poll.discordButtons;
  const asked = new Map((Array.isArray(input.options) ? input.options : []).filter((o) => o && typeof o === 'object').map((o: { id?: unknown }) => [String(o.id), o as { name?: unknown; setup?: unknown }]));
  const next: PollOption[] = [];
  for (const o of parseOptions(poll.options)) {
    const a = asked.get(o.id);
    if (!a) {
      next.push(o);
      continue;
    }
    const { name: _name, setup: _setup, ...kept } = o;
    const name = native ? o.name : cleanOptionName(a.name);
    const [clean] = cleanOptions([{ ...kept, ...(name ? { name } : {}), setup: a.setup }], 1, true);
    if (!money && JSON.stringify(clean.setup?.prizes ?? []) !== JSON.stringify(o.setup?.prizes ?? [])) return refused;
    next.push({ ...clean, id: o.id, ...(money && o.type !== 'run' ? { money: true } : {}) });
  }
  const startAt = input.startAt === undefined ? poll.startAt : typeof input.startAt === 'string' && Number.isFinite(Date.parse(input.startAt)) ? new Date(input.startAt).toISOString() : null;
  const [saved] = await db
    .update(clanPolls)
    .set({ options: JSON.stringify(next), startAt, ...(mixed ? {} : { setup: JSON.stringify(setup), lengthDays: Math.max(1, Math.ceil(setup.hours / 24)) }), ...(input.make === 'auto' || input.make === 'ask' ? { make: input.make } : {}) })
    // Not one that closed and was made, or that someone else changed, while this was open.
    .where(and(eq(clanPolls.id, poll.id), eq(clanPolls.clanId, poll.clanId), eq(clanPolls.status, poll.status), eq(clanPolls.options, poll.options)))
    .returning();
  if (!saved) return { ok: false, error: 'The poll changed while you were editing. Open it again.', status: 409 };
  await refreshPollMessage(poll.id);
  pollMoved(poll.clanId);
  return { ok: true };
}

export async function cancelPoll(pollId: number, clanId: number): Promise<boolean> {
  const [p] = await db
    .update(clanPolls)
    .set({ status: 'cancelled' })
    .where(and(eq(clanPolls.id, pollId), eq(clanPolls.clanId, clanId), inArray(clanPolls.status, ['picking', 'open', 'closed', 'tied'])))
    .returning();
  if (p) {
    pollMoved(clanId);
    await expireDiscordPoll(p);
    await refreshPollMessage(p.id);
  }
  return !!p;
}

// ── Votes and picks from the site ───────────────────────────────────────────────────────────────

/** Every key one person's votes may sit under: their player, and each Discord login of theirs. */
export async function voterKeysOf(who: { playerId: number } | { discordId: string }): Promise<string[]> {
  if ('discordId' in who) {
    const own = `d:${who.discordId}`;
    const key = (await keysForDiscordIds([who.discordId])).get(who.discordId) ?? own;
    return key === own ? [own] : voterKeysOf({ playerId: Number(key.slice(2)) });
  }
  // clan-scope: global -- one person's own logins.
  const rows = await db.select({ discordId: users.discordId }).from(users).where(eq(users.playerId, who.playerId));
  return [`p:${who.playerId}`, ...rows.flatMap((r) => (r.discordId ? [`d:${r.discordId}`] : []))];
}

/** What a person is voting for now, as the poll page shows it: on a native poll, only their site vote. */
export async function votesOf(poll: PollRow, keys: string[]): Promise<string[]> {
  const rows = await db
    .select({ optionId: clanPollVotes.optionId })
    .from(clanPollVotes)
    .where(and(eq(clanPollVotes.pollId, poll.id), inArray(clanPollVotes.voterKey, keys), inArray(clanPollVotes.source, poll.discordButtons ? ['site', 'discord'] : ['site'])));
  return [...new Set(rows.map((r) => r.optionId))];
}

/**
 * Replace a person's vote on a button poll, wherever they made the last one. `pick` gets what they are
 * voting for now. Holds the poll's row, so two quick presses can't leave two votes and none lands after
 * the close. Null when the poll isn't taking votes.
 */
async function replaceVote(pollId: number, keys: string[], source: 'site' | 'discord', pick: (mine: string[]) => string[], matchedPlayerId: number | null = null): Promise<string[] | null> {
  return db.transaction(async (tx) => {
    // clan-scope: global -- one poll by id, whose clan the caller has already checked.
    const [poll] = await tx.select().from(clanPolls).where(eq(clanPolls.id, pollId)).for('update');
    if (!poll || poll.status !== 'open' || (poll.closesAt && Date.parse(poll.closesAt) <= Date.now())) return null;
    const valid = new Set(parseOptions(poll.options).map((o) => o.id));
    const theirs = and(eq(clanPollVotes.pollId, pollId), inArray(clanPollVotes.voterKey, keys), inArray(clanPollVotes.source, ['site', 'discord']));
    const had = await tx.select({ optionId: clanPollVotes.optionId }).from(clanPollVotes).where(theirs);
    const next = [...new Set(pick([...new Set(had.map((r) => r.optionId))]).filter((id) => valid.has(id)))].slice(0, poll.multi ? valid.size : 1);
    await tx.delete(clanPollVotes).where(theirs);
    if (next.length) await tx.insert(clanPollVotes).values(next.map((optionId) => ({ pollId, voterKey: keys[0], optionId, source, matchedPlayerId })));
    return next;
  });
}

/**
 * Votes pressed in Discord before that login was linked move to the player, so a person who then votes
 * on the site isn't counted twice. A vote the player already has stands.
 */
async function settleLinkedVotes(poll: PollRow): Promise<void> {
  if (!poll.discordButtons) return;
  const loose = [...new Set((await pollVotes(poll.id)).map((v) => v.voterKey).filter((k) => k.startsWith('d:')))];
  const linked = [...(await keysForDiscordIds(loose.map((k) => k.slice(2))))].filter(([, key]) => key.startsWith('p:'));
  for (const [discordId, key] of linked) {
    const keys = [key, `d:${discordId}`];
    const settled = await votesOf(poll, [key]);
    await replaceVote(poll.id, keys, 'discord', (mine) => (settled.length ? settled : mine));
  }
  await matchLooseVotes(poll).catch((err) => log.warn('polls.match-failed', { pollId: poll.id }, err));
}

/** A member's vote from the site. False when the poll closed meanwhile. */
export async function setSiteVote(poll: PollRow, playerId: number, optionIds: string[]): Promise<boolean> {
  if (poll.discordButtons) {
    const saved = await replaceVote(poll.id, await voterKeysOf({ playerId }), 'site', () => optionIds);
    if (saved) {
      queuePollMessage(poll);
      pollMoved(poll.clanId);
    }
    return saved !== null;
  }
  const valid = new Set(parseOptions(poll.options).map((o) => o.id));
  const picked = [...new Set(optionIds.filter((id) => valid.has(id)))].slice(0, poll.multi ? valid.size : 1);
  const voterKey = `p:${playerId}`;
  await db.transaction(async (tx) => {
    await tx.delete(clanPollVotes).where(and(eq(clanPollVotes.pollId, poll.id), eq(clanPollVotes.voterKey, voterKey), eq(clanPollVotes.source, 'site')));
    if (picked.length) await tx.insert(clanPollVotes).values(picked.map((optionId) => ({ pollId: poll.id, voterKey, optionId, source: 'site' }))).onConflictDoNothing();
  });
  pollMoved(poll.clanId);
  return true;
}

/**
 * A press on a poll in Discord: a vote, "Check my vote", or taking one back. Null when the button isn't a
 * poll's. Always answers privately; taking back rewrites the private reply its button is on.
 */
export async function handlePollButton(interaction: Interaction): Promise<InteractionResponse | null> {
  const id = interaction.data?.custom_id ?? '';
  if (id.startsWith('wp')) return handlePickPress(interaction);
  const press = parsePollButton(id);
  const menu = parsePollMenu(id);
  const remove = parsePollRemove(id);
  const check = parsePollCheck(id);
  const pollId = press?.pollId ?? menu?.pollId ?? remove?.pollId ?? check;
  if (pollId == null) return null;
  const say = (content: string, components: ActionRow[] = []): InteractionResponse =>
    remove
      ? { type: CALLBACK_TYPE.UPDATE_MESSAGE, data: { content, components, allowed_mentions: { parse: [] } } }
      : { type: CALLBACK_TYPE.CHANNEL_MESSAGE, data: { content, flags: MESSAGE_FLAGS.EPHEMERAL, components, allowed_mentions: { parse: [] } } };
  const discordId = invokerId(interaction);
  if (!discordId || !interaction.guild_id) return say('Vote from the server the poll is in.');
  // clan-scope: global -- a press carries only the poll's id; its clan's own server is checked next.
  const poll = await db.query.clanPolls.findFirst({ where: eq(clanPolls.id, pollId) });
  const creds = poll?.discordButtons ? await getBotCredentials(poll.clanId) : null;
  if (!poll || creds?.guildId !== interaction.guild_id) return say('This poll is gone.');

  const keys = await voterKeysOf({ discordId });
  // Nobody has linked this login: its name in the server may still be a character of the clan.
  const named = poll.rosterOnly && (await rosterKeys(poll.clanId, keys)).size === 0 ? await characterNamed(poll.clanId, invokerNames(interaction)) : null;
  const options = parseOptions(poll.options);
  let before: string[] | null = null;
  let now: string[] | null;
  if (check != null) now = await votesOf(poll, keys);
  else {
    now = await replaceVote(poll.id, keys, 'discord', (mine) => {
      before = mine;
      if (remove) return remove.optionId === 'all' ? [] : mine.filter((o) => o !== remove.optionId);
      const offered = (menu ? menuOptions(options, menu.menu) : options).map((o) => o.id);
      return castVote(mine, offered, press ? [press.optionId] : (interaction.data?.values ?? []), poll.multi);
    }, named?.playerId ?? null);
    if (!now) return say('This poll has closed.');
    queuePollMessage(poll);
    pollMoved(poll.clanId);
  }
  const { content, components } = voteReply({ pollId: poll.id, options, multi: poll.multi, before, now });
  if (!now.length || !poll.rosterOnly) return say(content, components);
  const counts = await countedVoters(poll.clanId, await pollVotes(poll.id));
  if (keys.some((k) => counts.has(k))) return say(named ? `${content}\nCounted as **${named.rsn}**, going by your Discord name.` : content, components);
  const link = await clanLink(poll.clanId, '/');
  return say(`${content}\nOnly clan members count in this poll, and Anvil can’t match this Discord account to one yet. Set your name in this server to your character’s, or sign in${link ? ` at ${link}` : ' on Anvil'} and link it, and your vote counts.`, components);
}

/** The kind a round is for: kept with it, or worked out for one that started before that. */
function kindOfRound(poll: PollRow, cfg: WinnersPickConfig, source: Comp | null | undefined): WeeklyKind | null {
  const { kind } = parseResult(poll.result);
  return kind !== undefined ? kind : cfg.pool.length ? null : roundKind({ ...cfg, order: 'same' }, source ? kindOfComp(source) : null);
}

/** What a round is picked from, as its competition and the clan's settings stand now. */
async function poolOf(poll: PollRow) {
  const cfg = parseWinnersPick(await getSetting(poll.clanId, WINNERS_PICK_KEY));
  const source = poll.sourceCompetitionId
    ? await db.query.weeklyCompetitions.findFirst({ where: and(eq(weeklyCompetitions.id, poll.sourceCompetitionId), eq(weeklyCompetitions.clanId, poll.clanId)) })
    : null;
  return { cfg, source, pool: pickPool(cfg, kindOfRound(poll, cfg, source)) };
}

/** A press on a winner's pick in Discord. Only the pickers get anywhere, and only they see it. */
async function handlePickPress(interaction: Interaction): Promise<InteractionResponse | null> {
  const press = parsePickPress(interaction.data?.custom_id ?? '');
  if (!press) return null;
  const say = (content: string, components: unknown[] = []): InteractionResponse => ({
    // The channel's own button opens a private reply; everything on that reply rewrites it.
    type: press.act === 'open' ? CALLBACK_TYPE.CHANNEL_MESSAGE : CALLBACK_TYPE.UPDATE_MESSAGE,
    data: { content, components: components as ActionRow[], allowed_mentions: { parse: [] }, ...(press.act === 'open' ? { flags: MESSAGE_FLAGS.EPHEMERAL } : {}) },
  });
  const discordId = invokerId(interaction);
  if (!discordId || !interaction.guild_id) return say('Pick from the server it was posted in.');
  // clan-scope: global -- a press carries only the poll's id; its clan's own server is checked next.
  const poll = await db.query.clanPolls.findFirst({ where: eq(clanPolls.id, press.pollId) });
  const creds = poll ? await getBotCredentials(poll.clanId) : null;
  if (!poll || creds?.guildId !== interaction.guild_id) return say('This pick is gone.');
  if (poll.status !== 'picking') return say('This pick has been made already.');
  const own = (await voterKeysOf({ discordId })).find((k) => k.startsWith('p:'));
  const playerId = own ? Number(own.slice(2)) : null;
  if (playerId == null || !parsePickers(poll.pickers).includes(playerId)) {
    return say(playerId == null ? 'Only the winner picks. If that’s you, sign in on Anvil with this Discord account first.' : 'Only the winner picks this one.');
  }
  if (!(await isClanMemberPlayer(poll.clanId, playerId))) return say('Only people in the clan can pick.');
  const { pool } = await poolOf(poll);
  const emojis = await emojisFor(creds.botToken, pool, optionKey, 800);
  const reply = (draft: number[], note?: string) => {
    const r = pickReply({ pollId: poll.id, pool, maxPicks: poll.maxPicks, draft, emojis, note });
    return say(r.content, r.components);
  };
  if (press.act === 'open') {
    const mine = new Set((await picksOf(poll.id, playerId)).map((x) => `${x.type}:${x.metric}`));
    return reply(pool.flatMap((o, i) => (mine.has(optionKey(o)) ? [i] : [])).slice(0, poll.maxPicks));
  }
  if (press.act === 'surprise') return reply(randomFrom(pool.map((_, i) => i), poll.maxPicks), 'How about these?');
  if (press.sig !== poolSignature(pool)) return reply([], 'Staff changed the list since, so choose again.');
  const draft = [...new Set([...press.draft, ...(press.act === 'menu' ? (interaction.data?.values ?? []).map(Number) : [])])].filter((i) => Number.isInteger(i) && i >= 0 && i < pool.length).slice(0, poll.maxPicks);
  if (press.act === 'clear') return reply([]);
  if (press.act === 'menu') return reply(draft);
  const saved = await savePicks(poll, playerId, draft.map((i) => pool[i]));
  if (!saved.ok) return say(saved.error ?? 'That didn’t save. Try again.');
  // Setting up what comes next takes longer than Discord waits for an answer. If it's lost, the tick does it at the deadline.
  if (saved.last) void finishPicking(poll.id, poll.clanId).catch((err) => log.warn('polls.finish-picking-failed', { pollId: poll.id }, err));
  const names = draft.map((i) => `**${optionLabel(pool[i])}**`).join(', ');
  return say(saved.last ? `Done: ${names}. ${draft.length > 1 || parsePickers(poll.pickers).length > 1 ? 'The clan decides from here.' : 'That’s the next one.'}` : `Saved: ${names}. The others are still picking; press the button again to change yours until then.`);
}

/**
 * A picker's choices on a winner's pick, stored as option keys ("skill:agility") under source
 * 'pick'. When every picker has picked, the round moves on at once.
 */
export async function setPicks(poll: PollRow, playerId: number, picks: { type: string; metric: string }[], now = Date.now()): Promise<{ ok: boolean; error?: string }> {
  const { last, ...saved } = await savePicks(poll, playerId, picks);
  if (last) await finishPicking(poll.id, poll.clanId, now);
  return saved;
}

/** `last`: everyone has picked now. */
async function savePicks(poll: PollRow, playerId: number, picks: { type: string; metric: string }[]): Promise<{ ok: boolean; error?: string; last?: boolean }> {
  if (poll.status !== 'picking') return { ok: false, error: 'Picking has finished.' };
  if (!parsePickers(poll.pickers).includes(playerId)) return { ok: false, error: 'Only the winners pick.' };
  // The site already asks this before its pick card shows; a Discord press comes straight here.
  if (!(await isClanMemberPlayer(poll.clanId, playerId))) return { ok: false, error: 'Only people in the clan can pick.' };
  const pool = new Set((await poolOf(poll)).pool.map(optionKey));
  const clean = cleanOptions(picks).filter((o) => pool.has(optionKey(o))).slice(0, poll.maxPicks);
  if (clean.length === 0) return { ok: false, error: 'Pick at least one from the list.' };
  const voterKey = `p:${playerId}`;
  await db.transaction(async (tx) => {
    await tx.delete(clanPollVotes).where(and(eq(clanPollVotes.pollId, poll.id), eq(clanPollVotes.voterKey, voterKey), eq(clanPollVotes.source, 'pick')));
    await tx.insert(clanPollVotes).values(clean.map((o) => ({ pollId: poll.id, voterKey, optionId: optionKey(o), source: 'pick' })));
  });
  const pickedBy = await db.selectDistinct({ k: clanPollVotes.voterKey }).from(clanPollVotes).where(and(eq(clanPollVotes.pollId, poll.id), eq(clanPollVotes.source, 'pick')));
  return { ok: true, last: pickedBy.length >= parsePickers(poll.pickers).length };
}

export async function picksOf(pollId: number, playerId: number): Promise<{ type: string; metric: string }[]> {
  // clan-scope: global -- one poll's picks by one person; the caller checked the poll's clan.
  const rows = await db
    .select({ optionId: clanPollVotes.optionId })
    .from(clanPollVotes)
    .where(and(eq(clanPollVotes.pollId, pollId), eq(clanPollVotes.voterKey, `p:${playerId}`), eq(clanPollVotes.source, 'pick')));
  return rows.map((r) => {
    const [type, metric] = r.optionId.split(':');
    return { type, metric };
  });
}

/**
 * Picking is over: everyone's picks become the options. One option is the next competition outright;
 * more open a vote. Nobody picked: the pool picks for them. `staffMoney`: staff's own options may carry
 * prizes and bounties, because a treasurer or admin wrote them.
 */
export async function finishPicking(pollId: number, clanId: number, now = Date.now(), staffPicks?: { type: string; metric: string }[], staffMoney = false): Promise<void> {
  const poll = await db.query.clanPolls.findFirst({ where: and(eq(clanPolls.id, pollId), eq(clanPolls.clanId, clanId)) });
  if (!poll || poll.status !== 'picking') return;
  // clan-scope: global -- one poll's picks; the poll was loaded by its clan above.
  const picks = await db
    .select({ optionId: clanPollVotes.optionId })
    .from(clanPollVotes)
    .where(and(eq(clanPollVotes.pollId, poll.id), eq(clanPollVotes.source, 'pick')))
    .orderBy(clanPollVotes.id);
  let raw = picks.map((p) => {
    const [type, metric] = p.optionId.split(':');
    return { type, metric };
  });
  let by: PollResult['by'] = 'pick';
  const cfg = parseWinnersPick(await getSetting(clanId, WINNERS_PICK_KEY));
  if (staffPicks) {
    raw = staffPicks;
    by = 'staff';
  } else if (raw.length === 0) {
    raw = randomFrom((await poolOf(poll)).pool, poll.maxPicks);
    by = 'pool';
  }
  // Prizes follow only a competition on the list a treasurer or admin saved last, whoever picked it: a
  // moderator's own pick, or their later edit of the list, never inherits an earlier approval.
  const approved = new Set(poll.copyMoney && cfg.copyMoney ? cfg.pool.map(optionKey) : []);
  // A pick is stored as what it counts: its name, and a Boss Rush's or hunt's rules, come from the list.
  const listed = new Map<string, object>(cfg.pool.map((o) => [optionKey(o), o]));
  // Rules or settings staff wrote themselves are not the ones on the list, whatever id they came under:
  // they stand as written and lose the list's approval.
  const rewritten = new Set((staffPicks as { type: string; metric: string; hunt?: unknown; setup?: unknown }[] | undefined)?.filter((o) => o.hunt || o.setup).map((o) => `${o.type}:${o.metric}`));
  raw = raw.map((o) => (rewritten.has(`${o.type}:${o.metric}`) ? o : { ...listed.get(`${o.type}:${o.metric}`), ...o }));
  let options = await resolveOptions(clanId, raw, await maxOptionsFor(clanId, poll.channelId), (o) => (by === 'staff' && staffMoney) || (approved.has(optionKey(o)) && !rewritten.has(optionKey(o))));
  if (options.length === 0) {
    if (staffPicks) return;
    // Everything picked has been deleted since: any boss or skill, rather than a round that never ends.
    options = cleanOptions(randomFrom(pickPool({ pool: [] }, parseResult(poll.result).kind ?? 'skill'), poll.maxPicks));
    by = 'pool';
  }
  const kinds = new Set(options.map((o) => kindOf(o)));
  const question = winnersPickQuestion(kinds.size === 1 ? [...kinds][0] : null);
  const names = options.map((o) => optionLabel(o)).join(', ');
  const picked = by === 'pool' ? `Nobody picked in time, so Anvil chose from the list: ${names}.` : by === 'staff' ? `Staff picked: ${names}.` : `Picked: ${names}.`;
  // The pick's own message is done with; a vote gets a new one, at the bottom of the channel where people see it.
  const ownMessage = { messageId: null, discordButtons: false };
  const sayPicked = () => endPickMessage(poll, `${picked} ${options.length === 1 ? 'It’s what comes next.' : 'The vote is open.'}`).catch(() => null);
  if (options.length === 1) {
    const [p] = await db
      .update(clanPolls)
      .set({ ...ownMessage, options: JSON.stringify(options), question, result: JSON.stringify({ by }) })
      .where(and(eq(clanPolls.id, poll.id), eq(clanPolls.clanId, clanId), eq(clanPolls.status, 'picking')))
      .returning();
    if (!p) return;
    await sayPicked();
    if (p.make === 'auto') await makeFromPoll(p.id, clanId, ['1'], by, now);
    else {
      await db.update(clanPolls).set({ status: 'closed', result: JSON.stringify({ chosen: ['1'], by }) }).where(and(eq(clanPolls.id, p.id), eq(clanPolls.clanId, clanId), eq(clanPolls.status, 'picking')));
      await tellStaff(clanId, `The winner picked ${optionLabel(options[0])} for the next competition. Set it up on the site.`);
    }
    return;
  }
  const [opened] = await db
    .update(clanPolls)
    .set({ ...ownMessage, status: 'open', options: JSON.stringify(options), question, closesAt: isoNow(now + poll.pollHours * 3_600_000), result: JSON.stringify({ by }) })
    .where(and(eq(clanPolls.id, poll.id), eq(clanPolls.clanId, clanId), eq(clanPolls.status, 'picking')))
    .returning();
  if (!opened) return;
  await sayPicked();
  await postDiscordPoll(opened, now).catch((err) => log.warn('polls.post-failed', { pollId: opened.id }, err));
}

// ── Winner's pick rounds ────────────────────────────────────────────────────────────────────────

async function playersForRsns(clanId: number, rsns: string[]): Promise<number[]> {
  const norm = rsns.map((r) => r.replace(/\s+/g, ' ').trim().toLowerCase());
  if (norm.length === 0) return [];
  const rows = await db
    .selectDistinct({ playerId: clanRoster.playerId })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), inArray(clanRoster.rsnNormalized, norm), isNull(clanRoster.leftAt)));
  return rows.map((r) => r.playerId).filter((p): p is number => p != null);
}

/** The finished competition a clan's chain is waiting on, when its round should start now. */
async function chainTrigger(clanId: number, cfg: WinnersPickConfig) {
  if (cfg.tip) {
    const tip = await db.query.weeklyCompetitions.findFirst({ where: and(eq(weeklyCompetitions.id, cfg.tip), eq(weeklyCompetitions.clanId, clanId)) });
    return tip && tip.status === 'completed' && tip.resultsPostedAt ? tip : null;
  }
  // Not started yet: the first competition to finish after it was turned on, that isn't on repeat.
  const since = cfg.since ?? '';
  const done = await db
    .select()
    .from(weeklyCompetitions)
    .where(and(eq(weeklyCompetitions.clanId, clanId), eq(weeklyCompetitions.status, 'completed')))
    .orderBy(desc(weeklyCompetitions.endDate))
    .limit(5);
  for (const c of done) {
    if (!c.resultsPostedAt || c.endDate < since) continue;
    if (await getSetting(clanId, `weekly_repeat:${c.id}`)) continue;
    return c;
  }
  return null;
}

interface Round {
  /** Whose winner picks. */
  comp: Comp | null;
  kind: WeeklyKind | null;
  /** The place in the cycle after this round. */
  at: number | null;
  /** Its winner had a round before, which staff cancelled. */
  again?: boolean;
}

/** One competition after another: whoever just won picks the next. */
async function afterLast(clanId: number, cfg: WinnersPickConfig): Promise<Round | null> {
  const comp = await chainTrigger(clanId, cfg);
  if (!comp) return null;
  if (await db.query.clanPolls.findFirst({ where: and(eq(clanPolls.clanId, clanId), eq(clanPolls.sourceCompetitionId, comp.id)) })) return null;
  const ended = kindOfComp(comp);
  return { comp, kind: roundKind(cfg, ended), at: cfg.order === 'cycle' ? (cyclePlace(cfg, ended) + 1) % cfg.cycle.length : null };
}

/** Each kind has its own winner: the last skill's picks the next skill, the last boss's the next boss. */
const ownTurns = (cfg: WinnersPickConfig) => cfg.order === 'cycle' && cfg.turn === 'own';

/** The clan's recent competitions of the kinds that take turns, in the order they end. One set to repeat by itself is not part of it. */
async function turnComps(clanId: number, cfg: WinnersPickConfig): Promise<{ all: Comp[]; waiting: Comp[] }> {
  const rows = await db.select().from(weeklyCompetitions).where(eq(weeklyCompetitions.clanId, clanId)).orderBy(desc(weeklyCompetitions.endDate), desc(weeklyCompetitions.id)).limit(40);
  const mine = rows.filter((c) => cfg.cycle.includes(kindOfComp(c) as WeeklyKind));
  const repeats = new Set((mine.length ? await db.select({ key: settings.key }).from(settings).where(and(eq(settings.clanId, clanId), inArray(settings.key, mine.map((c) => `weekly_repeat:${c.id}`)))) : []).map((r) => r.key));
  const all = mine.filter((c) => !repeats.has(`weekly_repeat:${c.id}`)).reverse();
  return { all, waiting: all.filter((c) => c.status !== 'completed') };
}

/**
 * Taking turns: one competition runs and the one after it is being picked, by whoever won the last of
 * its kind, so there is no gap between them. A round at a time, and none while two are already set up.
 */
async function ownTurn(clanId: number, cfg: WinnersPickConfig, now: number): Promise<Round | null> {
  // A clan vote on the next one counts as setting it up; one of staff's own that is over does not hold this back.
  const busy = await db
    .select({ id: clanPolls.id })
    .from(clanPolls)
    .where(and(eq(clanPolls.clanId, clanId), or(eq(clanPolls.status, 'open'), and(eq(clanPolls.kind, 'winners_pick'), inArray(clanPolls.status, ['picking', 'closed', 'tied'])))))
    .limit(1);
  if (busy.length) return null;
  const { all, waiting } = await turnComps(clanId, cfg);
  if (waiting.length >= 2) return null;
  const place = cyclePlace(cfg, all.length ? kindOfComp(all[all.length - 1]) : null);
  const kind = cfg.cycle[place];
  const ended = all.filter((c) => c.status === 'completed').at(-1);
  // Nothing for two weeks: not a cycle in motion. The next competition to end starts it.
  if (!waiting.length && !(ended && Date.parse(ended.endDate) > now - 14 * 86_400_000)) return null;
  // The first of its kind has no winner before it: whoever won last picks.
  const comp = all.findLast((c) => kindOfComp(c) === kind) ?? ended ?? null;
  // Still running, or its results aren't final: its winner isn't known yet.
  if (!comp || comp.status !== 'completed' || !comp.resultsPostedAt) return null;
  const rounds = await db
    .select({ status: clanPolls.status, createdAt: clanPolls.createdAt, source: clanPolls.sourceCompetitionId })
    .from(clanPolls)
    .where(and(eq(clanPolls.clanId, clanId), eq(clanPolls.kind, 'winners_pick')))
    .orderBy(desc(clanPolls.id))
    .limit(40);
  // Staff cancelled the last round: theirs to fill, until another competition has ended.
  if (rounds[0]?.status === 'cancelled' && !(ended && Date.parse(ended.endDate) > Date.parse(`${rounds[0].createdAt.replace(' ', 'T')}Z`))) return null;
  return { comp, kind, at: (place + 1) % cfg.cycle.length, again: rounds.some((r) => r.source === comp.id) };
}

async function startPickRounds(now: number): Promise<void> {
  // clan-scope: global -- the cron step looks at every clan that turned the winner's pick on.
  const rows = await db.select({ clanId: settings.clanId, value: settings.value }).from(settings).where(eq(settings.key, WINNERS_PICK_KEY));
  for (const row of rows) {
    const cfg = parseWinnersPick(row.value);
    if (!cfg.on || cfg.paused) continue;
    try {
      const next = ownTurns(cfg) ? await ownTurn(row.clanId, cfg, now) : await afterLast(row.clanId, cfg);
      if (!next) continue;
      const { comp, kind, at } = next;
      const pickers = comp ? await playersForRsns(row.clanId, pickersFromStandings(await finalStandings(comp), cfg.pickers)) : [];
      const [poll] = await db
        .insert(clanPolls)
        .values({
          clanId: row.clanId,
          kind: 'winners_pick',
          status: 'picking',
          question: winnersPickQuestion(kind),
          options: '[]',
          multi: cfg.multi,
          channelId: cfg.channelId,
          resultMode: 'winner',
          topN: 1,
          make: cfg.make,
          startDelayHours: cfg.startDelayHours,
          lengthDays: cfg.lengthDays,
          templateCompetitionId: comp?.id ?? null,
          // Its money was a treasurer's or admin's to set (api/admin/polls/winners-pick), so it stands as saved.
          setup: Object.keys(cfg.setups).length ? JSON.stringify({ byKind: cfg.setups }) : null,
          result: JSON.stringify({ kind }),
          rosterOnly: cfg.rosterOnly,
          copyMoney: cfg.copyMoney,
          sourceCompetitionId: next.again ? null : (comp?.id ?? null),
          pickers: JSON.stringify(pickers),
          pickBy: isoNow(now + cfg.pickHours * 3_600_000),
          maxPicks: cfg.maxPicks,
          pollHours: cfg.pollHours,
          createdAt: isoNow(now).slice(0, 19).replace('T', ' '),
        })
        .onConflictDoNothing()
        .returning();
      if (!poll) continue;
      await setSetting(row.clanId, WINNERS_PICK_KEY, JSON.stringify({ ...cfg, tip: comp?.id ?? cfg.tip, at }));
      log.info('polls.pick-round', { clanId: row.clanId, from: comp?.id ?? null, kind, pickers: pickers.length });
      // Nobody Anvil can find won (no gains, or a name it can't place): the pool picks now.
      if (pickers.length === 0) await finishPicking(poll.id, row.clanId, now);
      else await postPickMessage(poll, comp?.title ?? 'The competition').catch((err) => log.warn('polls.post-failed', { pollId: poll.id }, err));
    } catch (err) {
      log.warn('polls.pick-round-failed', { clanId: row.clanId }, err);
    }
  }
}

// ── The tick ────────────────────────────────────────────────────────────────────────────────────

export async function pollTick(now = Date.now()): Promise<void> {
  await startPickRounds(now).catch((err) => log.warn('polls.rounds-failed', {}, err));

  // clan-scope: global -- the cron step runs every clan's picking rounds whose time is up.
  const pickingDue = await db
    .select({ id: clanPolls.id, clanId: clanPolls.clanId })
    .from(clanPolls)
    .where(and(eq(clanPolls.status, 'picking'), lte(clanPolls.pickBy, isoNow(now))));
  for (const p of pickingDue) await finishPicking(p.id, p.clanId, now).catch((err) => log.warn('polls.finish-picking-failed', { pollId: p.id }, err));

  // clan-scope: global -- every clan's open polls: read Discord votes, close the ones due.
  const open = await db.select().from(clanPolls).where(eq(clanPolls.status, 'open'));
  for (const poll of open) {
    try {
      if (poll.channelId && !poll.messageId) await postDiscordPoll(poll, now);
      if (poll.closesAt && Date.parse(poll.closesAt) <= now) await closePoll(poll.id, poll.clanId, now);
      else if (poll.discordButtons) {
        await settleLinkedVotes(poll);
        await refreshPollMessage(poll.id);
      } else await syncDiscordVotes(poll);
    } catch (err) {
      log.warn('polls.tick-failed', { pollId: poll.id }, err);
    }
  }
}

// ── Reading for pages ───────────────────────────────────────────────────────────────────────────

export interface PollView {
  id: number;
  kind: string;
  status: string;
  question: string;
  options: {
    id: string;
    type: string;
    metric: string;
    label: string;
    /** What it counts, when the name doesn't say. */
    detail: string | null;
    icon: string | null;
    /** Pictures of what it counts, a few at most; empty where there is only the icon. */
    art: string[];
    votes: number;
  }[];
  multi: boolean;
  closesAt: string | null;
  pickBy: string | null;
  maxPicks: number;
  voters: number;
  mine: string[];
  result: PollResult;
  onDiscord: boolean;
  /** Votes made in Discord and here are one and the same: the latest counts. */
  oneVote: boolean;
  createdAt: string;
  /** How long what wins runs: "7 days". */
  runs: string;
}

/** The bosses an option counts, as pictures: one per boss or raid, four at most. */
function artOf(o: PollOption): string[] {
  // A rush or hunt shows the hiscores bosses it counts; one over items alone has its icon.
  const metric = o.type === 'boss' ? o.metric : huntOf(o)?.killsOf;
  if (!metric) return [];
  const urls = bossMetricPicks(metric).map((k) => competitionImageUrl('boss', k));
  return [...new Set(urls.filter((u): u is string => !!u))].slice(0, 4);
}

export async function pollView(poll: PollRow, playerId: number | null): Promise<PollView> {
  const options = parseOptions(poll.options);
  const { counts, voters } = poll.status === 'picking' ? { counts: new Map<string, number>(), voters: 0 } : await pollTally(poll);
  let mine: string[] = [];
  if (playerId != null && poll.status !== 'picking') {
    mine = await votesOf(poll, await voterKeysOf({ playerId }));
  }
  return {
    id: poll.id,
    kind: poll.kind,
    status: poll.status,
    question: poll.question,
    options: options.map((o) => ({ id: o.id, type: o.type, metric: o.metric, label: optionLabel(o), detail: optionDetail(o), art: artOf(o), icon: o.type === 'run' || o.type === 'hunt' ? (o.icon ?? null) : competitionIconUrl(o.type, o.metric), votes: counts.get(o.id) ?? 0 })),
    multi: poll.multi,
    closesAt: poll.closesAt,
    pickBy: poll.pickBy,
    maxPicks: poll.maxPicks,
    voters,
    mine,
    result: parseResult(poll.result),
    onDiscord: !!poll.messageId,
    oneVote: poll.discordButtons,
    createdAt: poll.createdAt,
    runs: lengthWords((parsePollSetup(poll.setup) ?? (options.length ? parsePollSetup(poll.setup, options[0]) : null))?.hours ?? poll.lengthDays * 24),
  };
}

/** Polls members see: open ones, and ones decided in the last 3 days. */
export async function memberPolls(clanId: number): Promise<PollRow[]> {
  const rows = await db
    .select()
    .from(clanPolls)
    .where(and(eq(clanPolls.clanId, clanId), inArray(clanPolls.status, ['open', 'done', 'closed', 'tied', 'picking'])))
    .orderBy(desc(clanPolls.id))
    .limit(10);
  const cutoff = new Date(Date.now() - 3 * 86_400_000).toISOString();
  return rows.filter((r) => r.status === 'open' || r.status === 'picking' || (r.decidedAt ?? '') >= cutoff);
}

/** The clan's open polls for the game client's panel, the soonest to close first, with the caller's own vote. */
export async function openPollsFor(clanId: number, playerId: number | null): Promise<{ polls: PollView[]; canVote: boolean }> {
  const rows = await db
    .select()
    .from(clanPolls)
    .where(and(eq(clanPolls.clanId, clanId), eq(clanPolls.status, 'open'), gt(clanPolls.closesAt, isoNow(Date.now()))))
    .orderBy(clanPolls.closesAt)
    .limit(2);
  if (rows.length === 0) return { polls: [], canVote: false };
  const canVote = playerId != null && (await isClanMemberPlayer(clanId, playerId));
  return { polls: await Promise.all(rows.map((r) => pollView(r, canVote ? playerId : null))), canVote };
}

/** What a member sees of the clan's polls: open and just decided ones with their own vote, and a winner's pick of theirs. */
export async function pollsForMember(clanId: number, playerId: number | null) {
  const rows = await memberPolls(clanId);
  const canVote = rows.length > 0 && playerId != null && (await isClanMemberPlayer(clanId, playerId));
  const polls = await Promise.all(rows.filter((r) => r.status !== 'picking').map((r) => pollView(r, canVote ? playerId : null)));
  const picks = [];
  if (playerId != null && rows.some((r) => r.status === 'picking')) {
    const cfg = parseWinnersPick(await getSetting(clanId, WINNERS_PICK_KEY));
    for (const r of rows) {
      if (r.status !== 'picking' || !parsePickers(r.pickers).includes(playerId)) continue;
      const source = r.sourceCompetitionId
        ? await db.query.weeklyCompetitions.findFirst({ where: and(eq(weeklyCompetitions.id, r.sourceCompetitionId), eq(weeklyCompetitions.clanId, clanId)) })
        : null;
      picks.push({
        pollId: r.id,
        competition: source?.title ?? null,
        pickBy: r.pickBy,
        maxPicks: r.maxPicks,
        choosing: nextOf(kindOfRound(r, cfg, source)),
        pool: pickPool(cfg, kindOfRound(r, cfg, source)).map((o) => ({ type: o.type, metric: o.metric, label: optionLabel(o), icon: o.type === 'run' || o.type === 'hunt' ? (o.icon ?? null) : competitionIconUrl(o.type, o.metric) })),
        mine: await picksOf(r.id, playerId),
      });
    }
  }
  // Someone else's pick in progress: members see that it's coming, not what's being picked.
  return { polls, picks, canVote, pickingCount: rows.filter((r) => r.status === 'picking').length };
}
export type MemberPolls = Awaited<ReturnType<typeof pollsForMember>>;
/** For a page whose polls didn't load: the rest of it still shows. */
export const NO_POLLS: MemberPolls = { polls: [], picks: [], canVote: false, pickingCount: 0 };

export interface PollVoter {
  key: string;
  name: string;
  /** Where they made the vote that stands. */
  via: 'site' | 'discord';
  at: string;
  /** False: on a members-only poll, somebody Anvil can't match to the roster. */
  counts: boolean;
  /** Matched to the character by their Discord name; nobody has linked it. */
  byName: boolean;
  options: string[];
}

/** Names Discord itself has for logins nobody has linked: a few at a time, and none is fine. */
async function discordNames(clanId: number, ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const creds = ids.length ? await getBotCredentials(clanId) : null;
  if (!creds) return out;
  await Promise.all(
    ids.slice(0, 20).map(async (id) => {
      const res = await discordRest(creds.botToken, `/guilds/${creds.guildId}/members/${id}`).catch(() => null);
      if (!res?.ok) return;
      const m = (await res.json().catch(() => null)) as { nick?: string | null; user?: { global_name?: string | null; username?: string } } | null;
      const names = [m?.nick, m?.user?.global_name, m?.user?.username].filter((x): x is string => !!x);
      if (names.length) out.set(id, names);
    }),
  );
  return out;
}

/** Who voted for what, newest first, and how many members could have. For staff. */
export async function pollVoters(poll: PollRow): Promise<{ voters: PollVoter[]; members: number }> {
  const [rows, roster] = await Promise.all([
    db
      .select({ voterKey: clanPollVotes.voterKey, optionId: clanPollVotes.optionId, source: clanPollVotes.source, at: clanPollVotes.createdAt, matchedPlayerId: clanPollVotes.matchedPlayerId })
      .from(clanPollVotes)
      .where(and(eq(clanPollVotes.pollId, poll.id), inArray(clanPollVotes.source, ['site', 'discord'])))
      .orderBy(desc(clanPollVotes.id)),
    db.select({ playerId: clanRoster.playerId, rsn: clanRoster.rsn }).from(clanRoster).where(and(eq(clanRoster.clanId, poll.clanId), isNull(clanRoster.leftAt))).orderBy(clanRoster.id),
  ]);
  const rsn = new Map<string, string>();
  for (const r of roster) if (r.playerId != null && !rsn.has(`p:${r.playerId}`)) rsn.set(`p:${r.playerId}`, r.rsn);
  const byKey = new Map<string, typeof rows>();
  for (const r of rows) byKey.set(r.voterKey, [...(byKey.get(r.voterKey) ?? []), r]);
  // Oldest first, as the tally reads them, so both give a name voted from twice to the same login.
  const counted = await countedVoters(poll.clanId, [...rows].reverse());
  const nameOf = (key: string) => rsn.get(`p:${counted.get(key)}`);
  const strangers = [...byKey.keys()].filter((k) => !rsn.has(k) && !nameOf(k));
  const playerIds = strangers.filter((k) => k.startsWith('p:')).map((k) => Number(k.slice(2)));
  const [people, handles] = await Promise.all([
    // clan-scope: global -- names of people who voted in this clan's own poll.
    playerIds.length ? db.select({ id: players.id, name: players.displayName }).from(players).where(inArray(players.id, playerIds)) : [],
    discordNames(poll.clanId, strangers.filter((k) => k.startsWith('d:')).map((k) => k.slice(2))),
  ]);
  const names = new Map(people.map((p) => [`p:${p.id}`, p.name]));
  const voters = [...byKey].map(([key, all]): PollVoter => {
    // Voted in both places on a native poll: the site vote is the one that counts (lib/clanPolls tally).
    const site = all.filter((v) => v.source === 'site');
    const stands = site.length ? site : all;
    return {
      key,
      name: rsn.get(key) ?? nameOf(key) ?? names.get(key) ?? handles.get(key.slice(2))?.[0] ?? 'Discord account, not linked',
      via: site.length ? 'site' : 'discord',
      at: stands[0].at,
      counts: !poll.rosterOnly || counted.has(key),
      byName: !rsn.has(key) && counted.has(key),
      options: stands.map((v) => v.optionId),
    };
  });
  return { voters, members: rsn.size };
}
