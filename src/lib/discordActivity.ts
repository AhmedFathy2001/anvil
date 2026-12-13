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
import { liveNowList } from '@/lib/replayHome';
import { clansOfPerson } from '@/lib/myClans';
import { delayLabel } from '@/lib/liveStreamRules';
import { livePath } from '@/lib/liveViewerRules';
import { recordingOn } from '@/lib/recordingSwitch';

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

/** One clan's running things: boards and weeklies, with where each lives on the site. */
export interface ActivityClan {
  id: number;
  name: string;
  home: string;
  boards: { id: number; name: string; path: string }[];
  weeklies: { id: number; title: string; path: string }[];
}

export interface ActivityHome {
  /** The clan this server is, when it is one and the viewer may see it. */
  here: ActivityClan | null;
  /** The viewer's own clans (not `here`) with something running. Signed in only. */
  mine: ActivityClan[];
  /** Everyone live on Anvil the viewer may watch: public streams, and their own clans' clan-only ones. */
  live: { key: string; rsn: string; clan: string | null; note: string; path: string }[];
}

type ClanRow = { id: number; slug: string; kind: string; name: string; visibility: string };

async function clanBlock(row: ClanRow): Promise<ActivityClan> {
  const base = { slug: row.slug, kind: row.kind };
  const [boards, weeklies] = await Promise.all([listLiveEvents(row.id).catch(() => []), activeWeeklies(row.id).catch(() => [])]);
  return {
    id: row.id,
    name: row.name,
    home: clanPathOf(base),
    boards: boards.map((e) => ({ id: e.id, name: e.name, path: clanPathOf(base, `/events/${e.id}`) })),
    weeklies: weeklies.map((c) => ({ id: c.id, title: c.title, path: clanPathOf(base, `/weekly/${c.id}`) })),
  };
}

const MAX_MINE = 6;

/**
 * The Activity's home screen. It works in any server: a clan's own server leads with that clan, and
 * anywhere (a private server too) the viewer sees their own clans' running things and everyone live
 * they may watch. A public stream can be watched by anyone, so a server needn't be a clan for that.
 */
export async function activityHome(
  guildId: string | null,
  viewer: { userId: number; playerId: number | null } | null,
  insider: (clanId: number) => Promise<boolean>,
): Promise<ActivityHome> {
  const ctx = await getClanContext(guildId).catch(() => null);
  let here: ActivityClan | null = null;
  if (ctx) {
    const [row] = await db.select({ id: clans.id, slug: clans.slug, kind: clans.kind, name: clans.name, visibility: clans.visibility }).from(clans).where(eq(clans.id, ctx.clanId)).limit(1);
    // The guild id comes from the caller, so it proves nothing: a clan that isn't public (or a hidden
    // host, friends or goals) shows nothing of its own, not even its name, to someone outside it.
    const open = row && ((await insider(row.id).catch(() => false)) || (row.visibility === 'public' && (row.kind === 'clan' || row.kind === 'creator')));
    if (row && open) here = await clanBlock(row);
  }
  const mineRows = viewer ? (await clansOfPerson(viewer.playerId, viewer.userId).catch(() => [])).filter((c) => c.id !== here?.id) : [];
  const mine = (
    await Promise.all(
      mineRows.slice(0, MAX_MINE * 2).map((c) => clanBlock({ id: c.id, slug: c.slug, kind: c.clanKind, name: c.name, visibility: 'member' })),
    )
  )
    .filter((c) => c.boards.length > 0 || c.weeklies.length > 0)
    .slice(0, MAX_MINE);
  // Streams only while the recording module is open to them (lib/recordingSwitch).
  const rows = (await recordingOn(viewer?.userId ?? null).catch(() => false)) ? await liveNowList(viewer?.userId ?? null, insider).catch(() => []) : [];
  // This server's clan's streams first, then everyone else's as the live list orders them.
  const live = rows
    .map((r) => ({ r, first: here != null && r.clan?.slug != null && here.home.endsWith(`/${r.clan.slug}`) }))
    .sort((a, b) => Number(b.first) - Number(a.first))
    .map(({ r }) => {
      const delay = delayLabel(Math.round(r.delayMs / 1000));
      return { key: r.key, rsn: r.rsn, clan: r.clan?.name ?? null, note: r.visibility === 'clan' ? `Clan only, ${delay.toLowerCase()}` : delay, path: livePath(r) };
    });
  return { here, mine, live };
}

/** Where a screen lives on the site. A board or weekly is looked for in this server's clan, then the viewer's. */
export function screenPath(s: ActivityScreen, home: ActivityHome): string | null {
  if (s.kind === 'live') return `/live/${s.key}`;
  if (s.kind === 'home') return null;
  const all = [...(home.here ? [home.here] : []), ...home.mine];
  for (const c of all) {
    const hit = s.kind === 'event' ? c.boards.find((b) => b.id === s.id) : c.weeklies.find((w) => w.id === s.id);
    if (hit) return hit.path;
  }
  if (!home.here) return null;
  return s.kind === 'event' ? `${home.here.home}/events/${s.id}` : `${home.here.home}/weekly/${s.id}`;
}
