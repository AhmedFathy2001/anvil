// What an event server already has that an event can use instead of getting its own: roles for its teams,
// a category, a text and a voice channel. Pure, so the rules can be tested without Discord.

export interface ApiRole { id: string; name: string; permissions?: string; position?: number; managed?: boolean }
export interface ApiOverwrite { id: string; type: number; allow?: string; deny?: string }
export interface ApiChannel { id: string; name: string; type: number; parent_id?: string | null; position?: number; permission_overwrites?: ApiOverwrite[] }

export interface ExistingChannel { id: string; name: string; /** Everyone in the server can see it. */ open: boolean }
export interface ExistingRole { id: string; name: string; /** Null when Discord didn't say. */ members: number | null; /** Private channels it already opens. */ opens: number }

/** A piece of the setup: one that is there already (its id), or 'new'. Left out: as it is now. */
export type Pick = string;
export interface ExistingPicks { category?: Pick; text?: Pick; voice?: Pick; roles?: Record<string, Pick> }
export const NEW: Pick = 'new';

export interface ExistingOptions {
  categories: ExistingChannel[];
  texts: ExistingChannel[];
  voices: ExistingChannel[];
  roles: ExistingRole[];
  /** What the event uses now. `made`: Anvil made it for this event, and deletes it when it is swapped. */
  current: { category: Current; text: Current; voice: Current; roles: Record<string, Current> };
  /** What this server was last used for, or a role named like the team. */
  suggested: { category: string | null; text: string | null; voice: string | null; roles: Record<string, string | null> };
}
export type Current = { id: string; made: boolean } | null;

const bit = (n: number) => BigInt(1) << BigInt(n);
const VIEW = bit(10);
/** Anything a member of staff would have. A team role goes to every player, so it may hold none of these. */
const STAFF = [1, 2, 3, 4, 5, 7, 17, 22, 23, 24, 27, 28, 29, 30, 33, 34, 40].reduce((a, n) => a | bit(n), BigInt(0));

/** Can this role be a team's: one the bot can hand out, and that gives nobody any power. */
export function usableTeamRole(role: ApiRole, guildId: string, botTop: number): boolean {
  if (role.id === guildId || role.managed) return false;
  if ((BigInt(role.permissions ?? '0') & STAFF) !== BigInt(0)) return false;
  return (role.position ?? 0) < botTop;
}

/** Hidden from @everyone, by its own setting. */
export const isPrivate = (c: ApiChannel, guildId: string) =>
  (c.permission_overwrites ?? []).some((o) => o.id === guildId && (BigInt(o.deny ?? '0') & VIEW) !== BigInt(0));

/** How many private channels a role already gets its holders into. */
export const opensPrivate = (roleId: string, channels: readonly ApiChannel[], guildId: string) =>
  channels.filter((c) => isPrivate(c, guildId) && (c.permission_overwrites ?? []).some((o) => o.id === roleId && (BigInt(o.allow ?? '0') & VIEW) !== BigInt(0))).length;

const words = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w) => w && w !== 'the' && w !== 'team');

/** The one role named like this team ("LFL" and "DK LFL" are the same clan). Null when it could be two. */
export function roleNamedLike(team: string, roles: readonly { id: string; name: string }[]): string | null {
  const want = words(team);
  if (!want.length) return null;
  const exact = roles.filter((r) => words(r.name).join(' ') === want.join(' '));
  if (exact.length) return exact.length === 1 ? exact[0].id : null;
  const near = roles.filter((r) => {
    const has = words(r.name);
    return has.length > 0 && (want.every((w) => has.includes(w)) || has.every((w) => want.includes(w)));
  });
  return near.length === 1 ? near[0].id : null;
}

/** A stored list of ids; anything unreadable is an empty one. */
export function parseKept(raw: string | null | undefined): Set<string> {
  try {
    const v: unknown = JSON.parse(raw || '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** The body of a request, or null when it isn't one. */
export function parsePicks(raw: unknown): ExistingPicks | null {
  if (!raw || typeof raw !== 'object') return null;
  const ok = (v: unknown): v is string => v === NEW || (typeof v === 'string' && /^[\w-]{1,32}$/.test(v));
  const r = raw as Record<string, unknown>;
  const out: ExistingPicks = {};
  for (const k of ['category', 'text', 'voice'] as const) {
    if (r[k] == null) continue;
    if (!ok(r[k])) return null;
    out[k] = r[k];
  }
  if (r.roles != null) {
    if (typeof r.roles !== 'object') return null;
    out.roles = {};
    for (const [team, v] of Object.entries(r.roles)) {
      if (!/^\d+$/.test(team) || !ok(v)) return null;
      out.roles[team] = v;
    }
  }
  return out;
}
