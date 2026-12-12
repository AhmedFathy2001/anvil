// A goals board's own Discord webhook (rules: lib/goalBoardHookRules). Goals boards run on a hidden
// host that never posts to a clan's channels (lib/friendEventsSql isHiddenHost); this is the board's
// one way out to Discord, and it posts only to the webhook its owner or a helper saved, only what
// they switched on.
//
// The minutely tick (cron flush-notifications, right after lib/goalViewers settles the calls) reads
// each hooked board's goals and posts what is new. Every post is claimed once by key before it is
// sent; saving a hook claims what the board has already earned, so the channel hears from now on.
// A failed send is logged and never retried, and nothing here ever holds up a goal being credited.

import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { goalBoardHookPosts, goalBoardHooks } from '@/db/schema';
import { sendPersonalWebhook } from '@/lib/discord';
import type { DiscordEmbed } from '@/lib/discordEmbeds';
import { EMBED_COLOR } from '@/lib/discordEmbeds';
import { goalBoardPath } from '@/lib/goalBoardRules';
import { goalBoardPage, type GoalBoardPage } from '@/lib/goalBoardView';
import { calledRightByTile } from '@/lib/goalViewers';
import {
  DEFAULT_GOAL_HOOK_KINDS,
  earnedPosts,
  newestOnly,
  parseGoalHookKinds,
  type GoalHookKind,
  type HookGoal,
  type HookPost,
} from '@/lib/goalBoardHookRules';
import { log } from '@/lib/logger';
import { maskedWebhookId } from '@/lib/webhookPool';
import { absoluteUrl, discordAssetUrl } from '@/lib/seo';

/** Posts one board sends in one tick at most; the rest wait for the next minute. */
const MAX_POSTS_PER_TICK = 5;

export interface GoalHookStatus {
  set: boolean;
  /** The end of the webhook's id, never its token. */
  masked: string | null;
  kinds: GoalHookKind[];
}

export async function goalHookStatus(eventId: number): Promise<GoalHookStatus> {
  // clan-scope: global -- one goals board, already resolved by the caller.
  const [row] = await db.select().from(goalBoardHooks).where(eq(goalBoardHooks.eventId, eventId)).limit(1);
  if (!row) return { set: false, masked: null, kinds: [...DEFAULT_GOAL_HOOK_KINDS] };
  return { set: true, masked: `webhook ${maskedWebhookId(row.url)}`, kinds: parseGoalHookKinds(row.kinds) };
}

/** Claim a post's key; true when this caller is the one to send it. */
async function claim(eventId: number, key: string): Promise<boolean> {
  const got = await db.insert(goalBoardHookPosts).values({ eventId, key }).onConflictDoNothing().returning({ key: goalBoardHookPosts.key });
  return got.length > 0;
}

/** The keys a board's current state has earned, of the kinds switched on (call keys ride on done goals). */
function wanted(posts: HookPost[], kinds: readonly GoalHookKind[], calls: Record<number, number>): { post: HookPost | { kind: 'call'; key: string; goal: HookGoal; n: number }; key: string }[] {
  const out: { post: HookPost | { kind: 'call'; key: string; goal: HookGoal; n: number }; key: string }[] = [];
  for (const p of posts) {
    if (p.kind === 'done' && !kinds.includes('done') && kinds.includes('call') && (calls[p.goal.tileId] ?? 0) > 0) {
      out.push({ post: { kind: 'call', key: `call:${p.goal.tileId}`, goal: p.goal, n: calls[p.goal.tileId] }, key: `call:${p.goal.tileId}` });
      continue;
    }
    if (kinds.includes(p.kind)) out.push({ post: p, key: p.key });
  }
  return out;
}

/** Claim, without posting, everything the board has already earned: what a new hook should not replay. */
async function claimEarned(eventId: number): Promise<void> {
  const page = await goalBoardPage(eventId);
  if (!page) return;
  for (const p of earnedPosts(page.goals)) {
    await claim(eventId, p.key);
    if (p.kind === 'done') await claim(eventId, `call:${p.goal.tileId}`);
  }
}

export async function saveGoalHook(eventId: number, userId: number, input: { url?: string; kinds?: GoalHookKind[] }): Promise<void> {
  const current = await goalHookStatus(eventId);
  if (!current.set && !input.url) throw new Error('Paste a webhook URL first.');
  const kinds = JSON.stringify(input.kinds ?? current.kinds);
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  if (input.url) {
    await db
      .insert(goalBoardHooks)
      .values({ eventId, url: input.url, kinds, setByUserId: userId })
      .onConflictDoUpdate({ target: goalBoardHooks.eventId, set: { url: input.url, kinds, setByUserId: userId, updatedAt: now } });
  } else {
    await db.update(goalBoardHooks).set({ kinds, setByUserId: userId, updatedAt: now }).where(eq(goalBoardHooks.eventId, eventId));
  }
  // From now on: a hook (or a switch) turned on mid-way does not post the board's past.
  await claimEarned(eventId).catch((e: unknown) => log.warn('goal-hook.seed-failed', { eventId, error: (e as Error).message }));
}

export async function clearGoalHook(eventId: number): Promise<void> {
  // clan-scope: global -- one goals board, resolved by the caller.
  await db.delete(goalBoardHooks).where(eq(goalBoardHooks.eventId, eventId));
}

function boardLink(eventId: number): string {
  return absoluteUrl(goalBoardPath(eventId));
}

function goalThumb(goal: HookGoal): Pick<DiscordEmbed, 'thumbnail'> {
  const url = goal.icon ? discordAssetUrl(goal.icon) : null;
  return url ? { thumbnail: { url } } : {};
}

/** One post's embed. Every one names the board and links it; the footer is Anvil's own (lib/discord jsonInit). */
export function goalHookEmbed(page: Pick<GoalBoardPage, 'eventId' | 'name' | 'rsn' | 'goals' | 'doneCount'>, post: HookPost | { kind: 'call'; goal: HookGoal; n: number }, calls: Record<number, number> = {}): DiscordEmbed {
  const url = boardLink(page.eventId);
  const open = `[Open ${page.name}](${url})`;
  const viewers = (n: number) => (n === 1 ? 'One viewer' : `${n} viewers`);
  switch (post.kind) {
    case 'done': {
      const n = calls[post.goal.tileId] ?? 0;
      return {
        title: `✅ ${page.rsn} reached ${post.goal.label}`,
        url,
        description: [`${page.doneCount} of ${page.goals.length} goals done.`, n > 0 ? `${viewers(n)} called it.` : null, open].filter(Boolean).join('\n'),
        color: EMBED_COLOR.green,
        ...goalThumb(post.goal),
      };
    }
    case 'call':
      return {
        title: `🔮 Chat called it: ${post.goal.label}`,
        url,
        description: `${viewers(post.n)} called ${page.rsn}'s next goal right.\n${open}`,
        color: EMBED_COLOR.green,
        ...goalThumb(post.goal),
      };
    case 'drop':
      return {
        title: `${post.goal.label}: ${post.goal.text}`,
        url,
        description: `${page.rsn} got one closer.\n${open}`,
        color: EMBED_COLOR.gold,
        ...goalThumb(post.goal),
      };
    case 'milestone':
      return {
        title: `${post.goal.label} is ${post.at}% there`,
        url,
        description: `${page.rsn} is at ${post.goal.text}.\n${open}`,
        color: EMBED_COLOR.gold,
        ...goalThumb(post.goal),
      };
    case 'finished':
      return {
        title: `🏆 ${page.rsn} finished ${page.name}`,
        url,
        description: `Every goal on the board is done.\n${open}`,
        color: EMBED_COLOR.gold,
      };
  }
}

/** The test button: one post saying the channel is wired up, to the saved hook. */
export async function sendGoalHookTest(eventId: number): Promise<boolean> {
  // clan-scope: global -- one goals board, resolved by the caller.
  const [row] = await db.select().from(goalBoardHooks).where(eq(goalBoardHooks.eventId, eventId)).limit(1);
  if (!row) return false;
  const page = await goalBoardPage(eventId);
  const url = boardLink(eventId);
  return sendPersonalWebhook(row.url, {
    embeds: [{
      title: '✅ Connected',
      url,
      description: `${page ? `${page.rsn}'s ${page.name}` : 'This goals board'} will post here.\n[Open the board](${url})`,
      color: EMBED_COLOR.green,
    }],
  });
}

/** One board's new posts. Returns how many went out. */
async function tickBoard(eventId: number, hookUrl: string, kinds: GoalHookKind[]): Promise<number> {
  if (kinds.length === 0) return 0;
  const page = await goalBoardPage(eventId);
  if (!page) return 0;
  const calls = kinds.includes('call') ? await calledRightByTile(eventId) : {};
  const all = wanted(earnedPosts(page.goals), kinds, calls);
  // Several milestones new at once: claim them all, post only the newest.
  const send = new Set(newestOnly(all.map((w) => w.post).filter((p): p is HookPost => p.kind !== 'call')).map((p) => p.key));
  let sent = 0;
  for (const w of all) {
    if (sent >= MAX_POSTS_PER_TICK) break;
    if (!(await claim(eventId, w.key))) continue;
    if (w.post.kind !== 'call' && !send.has(w.key)) continue;
    const ok = await sendPersonalWebhook(hookUrl, { embeds: [goalHookEmbed(page, w.post, kinds.includes('call') ? calls : {})] });
    if (!ok) log.warn('goal-hook.send-failed', { eventId, kind: w.post.kind });
    sent++;
  }
  return sent;
}

/** The minutely tick: every hooked board's new posts. */
export async function goalHookTick(): Promise<number> {
  // clan-scope: global -- every board that saved a hook; each posts only to its own.
  const hooks = await db.select().from(goalBoardHooks);
  let sent = 0;
  for (const h of hooks) {
    try {
      sent += await tickBoard(h.eventId, h.url, parseGoalHookKinds(h.kinds));
    } catch (e) {
      log.warn('goal-hook.tick-failed', { eventId: h.eventId, error: (e as Error).message });
    }
  }
  return sent;
}
