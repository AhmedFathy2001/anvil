// Getting into a clan, the pure half (lib/joining reads and writes): the clan's own rules for it, and
// which step of the path somebody is on.
//
// THE PATH: Asked, Trial (when the clan runs them), Get them in, In the clan. Only the in-game member
// list ends it: being accepted or passing never makes anyone a member.

export const JOINING_RULES_KEY = 'joining_rules';
export const PATH_STEPS = ['Asked', 'Trial', 'Get them in', 'In the clan'] as const;
export const DAY_MS = 86_400_000;
/** A yes or a pass older than this stops showing under "Get them in". */
export const GET_IN_DAYS = 30;
export const RETRY_DAYS = 14;

export interface JoiningRules {
  /** When the clan's Discord invite goes out. Without trials an accept is the only moment there is. */
  invite: 'accept' | 'pass';
  /** After "not this time": again right away, after two weeks, or when staff say so. */
  retry: 'now' | '2w' | 'staff';
  /** A trial nobody touched closes after this many days; 0: never. */
  closeAfter: 0 | 7 | 14 | 30;
}

/** What clans had before these could be chosen. */
export const DEFAULT_JOINING_RULES: JoiningRules = { invite: 'accept', retry: 'now', closeAfter: 0 };

export function cleanJoiningRules(raw: unknown): JoiningRules {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_JOINING_RULES;
  return {
    invite: o.invite === 'accept' || o.invite === 'pass' ? o.invite : d.invite,
    retry: o.retry === 'now' || o.retry === '2w' || o.retry === 'staff' ? o.retry : d.retry,
    closeAfter: o.closeAfter === 0 || o.closeAfter === 7 || o.closeAfter === 14 || o.closeAfter === 30 ? o.closeAfter : d.closeAfter,
  };
}

export function parseJoiningRules(raw: string | null | undefined): JoiningRules {
  try {
    return cleanJoiningRules(JSON.parse(raw ?? ''));
  } catch {
    return DEFAULT_JOINING_RULES;
  }
}

/** Whether they may start a trial again after `failedAt`, and when, if waiting is all it takes. */
export function retryState(rules: JoiningRules, failedAt: number, retryOk: boolean, now: number): { ok: true } | { ok: false; until: number | null } {
  if (retryOk || rules.retry === 'now') return { ok: true };
  if (rules.retry === 'staff') return { ok: false, until: null };
  const until = failedAt + RETRY_DAYS * DAY_MS;
  return now >= until ? { ok: true } : { ok: false, until };
}

/** When a trial nobody has touched closes by itself, or null when it never does. */
export function closesAt(rules: JoiningRules, lastTouched: number): number | null {
  return rules.closeAfter === 0 ? null : lastTouched + rules.closeAfter * DAY_MS;
}

/** One character's trials and asks with a clan, newest first, as the path reads them. */
export interface PathInput {
  /** Decided or live trials: status and when it was decided (or started, while live). */
  trials: { status: string; at: number }[];
  /** The newest accepted ask, by when staff said yes. */
  acceptedAt: number | null;
  closedAt: number | null;
}

/**
 * Are they through, waiting only for an in-game invite? A pass, or a yes with no trial after it. A
 * live trial, a fail after the yes, or staff stopping it since all mean no.
 */
export function needsGettingIn(p: PathInput, now: number): { since: number; passed: boolean } | null {
  const latest = p.trials[0] ?? null;
  if (latest && (latest.status === 'draft' || latest.status === 'submitted')) return null;
  const fresh = (at: number) => now - at < GET_IN_DAYS * DAY_MS && !(p.closedAt != null && p.closedAt >= at);
  if (latest?.status === 'passed' && fresh(latest.at)) return { since: latest.at, passed: true };
  if (p.acceptedAt != null && fresh(p.acceptedAt) && !(latest && latest.at >= p.acceptedAt)) return { since: p.acceptedAt, passed: false };
  return null;
}
