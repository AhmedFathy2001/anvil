// Nickname sync's two exceptions (lib/discord-roles syncRolesForClanMember):
//   - a member may keep a nickname of their own: sync then never touches it, unless the clan's
//     admins switched that choice off (or turned it off for them).
//   - a nickname that is only their character names, in any order (what Anvil itself writes), is
//     Anvil's to rewrite even when sync otherwise fills only blank nicknames. That is how a changed
//     primary or a new character reaches the nickname.
// Pure (no db).

export const NICK_KEEP_KEY = 'discord_nick_keep';
/** 'false' = this clan doesn't let members keep their own nickname. Anything else allows it. */
export const NICK_KEEP_ALLOWED_KEY = 'discord_nick_keep_allowed';

const SNOWFLAKE = /^\d{5,25}$/;

/** The Discord ids keeping their own nickname in this clan's server. */
export function parseNickKeep(raw: string | null | undefined): string[] {
  try {
    const v = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && SNOWFLAKE.test(x)))] : [];
  } catch {
    return [];
  }
}

export function nickKeepAllowed(raw: string | null | undefined): boolean {
  return raw !== 'false';
}

/**
 * Is this nickname just their character names (as Anvil writes them, "Main / Alt")? Every piece must
 * be one of their names; the last may be cut short by Discord's 32-character limit.
 */
export function isAnvilStyleNick(nick: string, rsns: string[]): boolean {
  const names = rsns.map((r) => r.trim().toLowerCase()).filter(Boolean);
  const pieces = nick.split(' / ').map((p) => p.trim().toLowerCase());
  if (names.length === 0 || pieces.length === 0 || pieces.some((p) => !p)) return false;
  return pieces.every((p, i) => names.includes(p) || (i === pieces.length - 1 && nick.length >= 30 && names.some((n) => n.startsWith(p))));
}

/** Whether sync should write `desired` over the member's current nickname. */
export function shouldWriteNick(opts: {
  current: string;
  desired: string | null;
  rsns: string[];
  overwrite: boolean;
  keeping: boolean;
  keepAllowed: boolean;
}): boolean {
  const { current, desired, rsns, overwrite, keeping, keepAllowed } = opts;
  if (!desired || desired === current) return false;
  if (keeping && keepAllowed) return false;
  return overwrite || !current || isAnvilStyleNick(current, rsns);
}
