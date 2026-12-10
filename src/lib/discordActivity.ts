// The Discord Activity: Anvil inside a Discord call (app/activity).
//
// It is the site itself, served through Discord's proxy (the app's URL mapping points at the site),
// so a board, a live stream (app/live) or a member's rank page works there exactly as on the web.
// What lives here is the glue: which clan a server is, what that clan has running for the home
// screen, and the screen a launch button asked for.
//
// A launch button ("Watch live" under a bot post) can't pass anything to the Activity it opens, so
// the click leaves a two-minute note for that Discord user and the Activity reads it once on start.
// The note sits in the rate_limits table (lib/crossProcess does the same for its claims), keyed by
// the Discord id, so any process can answer.

import { and, eq, gt, like } from 'drizzle-orm';

import { db } from '@/db';
import { clans, rateLimits } from '@/db/schema';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { activeWeeklies } from '@/lib/discordClanCommands';
import { getClanContext, listLiveEvents } from '@/lib/discordContext';
import { BUTTON_STYLE, COMPONENT_TYPE, type ActionRow } from '@/lib/discordInteractions';
import { liveNow } from '@/lib/liveStream';
import { delayLabel } from '@/lib/liveStreamRules';

/** What a launch button can open: the home screen, a board, a weekly, or a live stream. */
export type ActivityScreen = { kind: 'home' } | { kind: 'event'; id: number } | { kind: 'weekly'; id: number } | { kind: 'live'; key: string };

const LAUNCH_PREFIX = 'act:';

export function launchButtonId(s: ActivityScreen): string {
  switch (s.kind) {
    case 'home':
      return `${LAUNCH_PREFIX}home`;
    case 'event':
      return `${LAUNCH_PREFIX}e:${s.id}`;
    case 'weekly':
      return `${LAUNCH_PREFIX}w:${s.id}`;
    case 'live':
      return `${LAUNCH_PREFIX}l:${s.key}`;
  }
}

export function parseScreen(raw: string): ActivityScreen | null {
  const v = raw.startsWith(LAUNCH_PREFIX) ? raw.slice(LAUNCH_PREFIX.length) : raw;
  if (v === 'home') return { kind: 'home' };
  const m = v.match(/^([ewl]):([A-Za-z0-9_-]{1,64})$/);
  if (!m) return null;
  if (m[1] === 'l') return { kind: 'live', key: m[2] };
  const id = Number(m[2]);
  if (!Number.isInteger(id) || id <= 0) return null;
  return m[1] === 'e' ? { kind: 'event', id } : { kind: 'weekly', id };
}

/**
 * Whether the app has its Activity set up (DISCORD_ACTIVITY=on, once the Developer Portal has
 * Activities enabled and the URL mapping pointing here). Off, no launch button is offered: Discord
 * refuses a launch for an app without one.
 */
export function activityOn(): boolean {
  return ['1', 'on', 'true', 'yes'].includes((process.env.DISCORD_ACTIVITY ?? '').trim().toLowerCase());
}

/** A row with one button that opens the Activity on `s` for whoever presses it. */
export function launchRow(s: ActivityScreen, label = 'Open in the call'): ActionRow {
  return { type: COMPONENT_TYPE.ACTION_ROW, components: [{ type: COMPONENT_TYPE.BUTTON, style: BUTTON_STYLE.SUCCESS, label, custom_id: launchButtonId(s) }] };
}

export function isLaunchButton(customId: string): boolean {
  return customId.startsWith(LAUNCH_PREFIX);
}

const NOTE_MS = 2 * 60_000;
const noteKey = (discordId: string, screen: string) => `activity-open:${discordId}:${screen}`;

/** A launch button was pressed: remember the screen for this Discord user for two minutes. */
export async function rememberScreen(discordId: string, screen: ActivityScreen, now = Date.now()): Promise<void> {
  if (!/^\d{5,25}$/.test(discordId)) return;
  const k = noteKey(discordId, launchButtonId(screen).slice(LAUNCH_PREFIX.length));
  const until = new Date(now + NOTE_MS).toISOString();
  // Older notes go first, so the newest press is the one read.
  await db.delete(rateLimits).where(like(rateLimits.key, `activity-open:${discordId}:%`));
  await db
    .insert(rateLimits)
    .values({ key: k, count: 1, expiresAt: until })
    .onConflictDoUpdate({ target: rateLimits.key, set: { expiresAt: until } });
}

/** The screen a launch button asked for, read once. Null when there's none in the last two minutes. */
export async function takeScreen(discordId: string, now = Date.now()): Promise<ActivityScreen | null> {
  if (!/^\d{5,25}$/.test(discordId)) return null;
  const rows = await db
    .delete(rateLimits)
    .where(and(like(rateLimits.key, `activity-open:${discordId}:%`), gt(rateLimits.expiresAt, new Date(now).toISOString())))
    .returning({ key: rateLimits.key });
  const raw = rows[0]?.key.split(':').slice(2).join(':');
  return raw ? parseScreen(raw) : null;
}

export interface ActivityHome {
  clan: { name: string; home: string } | null;
  boards: { id: number; name: string; path: string }[];
  weeklies: { id: number; title: string; path: string }[];
  streams: { key: string; rsn: string; note: string; path: string }[];
}

function streamItem(s: Awaited<ReturnType<typeof liveNow>>[number]): ActivityHome['streams'][number] {
  const delay = delayLabel(Math.round(s.delayMs / 1000));
  return { key: s.key, rsn: s.rsn, note: s.visibility === 'clan' ? `Clan only, ${delay.toLowerCase()}` : delay, path: `/live/${s.key}` };
}

/** The clan this server is, and what it has running: the Activity's home screen. */
export async function activityHome(guildId: string | null, insider: (clanId: number) => Promise<boolean>): Promise<ActivityHome> {
  const ctx = await getClanContext(guildId);
  if (!ctx) return { clan: null, boards: [], weeklies: [], streams: [] };
  const [row] = await db.select({ slug: clans.slug, kind: clans.kind, name: clans.name, visibility: clans.visibility }).from(clans).where(eq(clans.id, ctx.clanId)).limit(1);
  if (!row) return { clan: null, boards: [], weeklies: [], streams: [] };
  const base = { slug: row.slug, kind: row.kind };
  const inside = await insider(ctx.clanId).catch(() => false);
  // A private clan's boards and weeklies are for its own people, as on the site; anyone in the call
  // still sees the streams they may watch (liveNow applies each stream's own visibility).
  // The guild id comes from the caller, so it proves nothing: a clan that isn't public (or a hidden
  // host, friends or goals) shows nothing of its own, not even its name, to someone outside it.
  const open = inside || (row.visibility === 'public' && (row.kind === 'clan' || row.kind === 'creator'));
  if (!open) {
    const streams = await liveNow({ clanId: ctx.clanId }, { clanId: ctx.clanId, insider: false }).catch(() => []);
    return { clan: null, boards: [], weeklies: [], streams: streams.map(streamItem) };
  }
  const [boards, weeklies, streams] = await Promise.all([
    listLiveEvents(ctx.clanId).catch(() => []),
    activeWeeklies(ctx.clanId).catch(() => []),
    liveNow({ clanId: ctx.clanId }, { clanId: ctx.clanId, insider: inside }).catch(() => []),
  ]);
  return {
    clan: { name: row.name, home: clanPathOf(base) },
    boards: boards.map((e) => ({ id: e.id, name: e.name, path: clanPathOf(base, `/events/${e.id}`) })),
    weeklies: weeklies.map((c) => ({ id: c.id, title: c.title, path: clanPathOf(base, `/weekly/${c.id}`) })),
    streams: streams.map(streamItem),
  };
}

/** Where a screen lives on the site, for this clan. */
export function screenPath(s: ActivityScreen, home: ActivityHome): string | null {
  if (!home.clan) return s.kind === 'live' ? `/live/${s.key}` : null;
  switch (s.kind) {
    case 'home':
      return null;
    case 'event':
      return home.boards.find((b) => b.id === s.id)?.path ?? `${home.clan.home}/events/${s.id}`;
    case 'weekly':
      return home.weeklies.find((w) => w.id === s.id)?.path ?? `${home.clan.home}/weekly/${s.id}`;
    case 'live':
      return `/live/${s.key}`;
  }
}

