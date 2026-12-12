// A goals board's own Discord webhook: the rules, with no database (tests run them as they are).
//
// Goals boards run on a hidden host (lib/goalBoards) that never posts to a clan's channels. The owner
// or a helper can point the board at one Discord channel of their own instead; it posts only what they
// tick. Each post has a KEY, claimed once (goal_board_hook_posts) before it is sent, so a rerun, a
// second box or a refresh never posts the same thing twice. Saving a hook claims every key the board
// has already earned, so turning it on mid-way does not replay the past into the channel.

import { normalizeDiscordWebhookUrl } from './discordWebhookUrl.ts';

export const GOAL_HOOK_KINDS = ['done', 'drop', 'milestone', 'call', 'finished'] as const;
export type GoalHookKind = (typeof GOAL_HOOK_KINDS)[number];

/** What each switch is called on the board. */
export const GOAL_HOOK_LABELS: Record<GoalHookKind, string> = {
  done: 'A goal is reached',
  drop: 'An item counts toward a goal',
  milestone: 'A goal passes halfway and 80%',
  call: 'Chat called it right',
  finished: 'The whole board is done',
};

/** A new hook's switches: the moments, not every step. */
export const DEFAULT_GOAL_HOOK_KINDS: readonly GoalHookKind[] = ['done', 'call', 'finished'];

/** The percentages a milestone post marks. */
export const GOAL_MILESTONES = [50, 80] as const;

export function parseGoalHookKinds(raw: unknown): GoalHookKind[] {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(v)) return [];
  return GOAL_HOOK_KINDS.filter((k) => v.includes(k));
}

/** A pasted webhook URL, stored normalized; anything that is not a Discord webhook is refused. */
export function checkGoalHookUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  const url = typeof raw === 'string' ? normalizeDiscordWebhookUrl(raw.trim()) : null;
  if (!url) return { ok: false, error: 'That is not a Discord webhook URL (https://discord.com/api/webhooks/…).' };
  return { ok: true, url };
}

/** The bits of a goal line (lib/goalBoardView GoalLine) the posts read. */
export interface HookGoal {
  tileId: number;
  label: string;
  icon: string | null;
  percent: number;
  text: string;
  done: boolean;
  manual: boolean;
  items: unknown[] | null;
  itemCount: number | null;
}

export type HookPost =
  | { kind: 'done'; key: string; goal: HookGoal }
  | { kind: 'drop'; key: string; goal: HookGoal }
  | { kind: 'milestone'; key: string; goal: HookGoal; at: number }
  | { kind: 'finished'; key: string };

/** An item goal that wants more than one: each item that counts moves it, and is worth a post. */
function countedItemGoal(g: HookGoal): boolean {
  return g.items != null && (g.itemCount ?? 1) > 1;
}

/**
 * Every post a board's current state has earned, by key. `done` and `finished` keys are what the tick
 * claims when a goal or the board completes; `drop` keys carry the goal's progress text, so each new
 * count is a new key; `milestone` keys the percentage. Manual goals move by hand: only their finish.
 */
export function earnedPosts(goals: HookGoal[]): HookPost[] {
  const out: HookPost[] = [];
  for (const g of goals) {
    if (g.done) {
      out.push({ kind: 'done', key: `done:${g.tileId}`, goal: g });
      continue;
    }
    if (g.manual) continue;
    if (countedItemGoal(g)) {
      if (g.percent > 0) out.push({ kind: 'drop', key: `drop:${g.tileId}:${g.text}`, goal: g });
      continue;
    }
    for (const at of GOAL_MILESTONES) {
      if (g.percent >= at) out.push({ kind: 'milestone', key: `ms:${g.tileId}:${at}`, goal: g, at });
    }
  }
  if (goals.length > 0 && goals.every((g) => g.done)) out.push({ kind: 'finished', key: 'finished' });
  return out;
}

/** Only the newest milestone per goal is worth a post when several are new at once. */
export function newestOnly(posts: HookPost[]): HookPost[] {
  const best = new Map<number, number>();
  for (const p of posts) if (p.kind === 'milestone') best.set(p.goal.tileId, Math.max(best.get(p.goal.tileId) ?? 0, p.at));
  return posts.filter((p) => p.kind !== 'milestone' || best.get(p.goal.tileId) === p.at);
}
