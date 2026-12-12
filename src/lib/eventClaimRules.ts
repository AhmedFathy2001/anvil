// One occurrence, reported by two plugins. Pure: no database (the store is lib/eventClaims).
//
// The Anvil plugin and Anvil Reel can both run on one character, and both notice a pet, a drop, a
// death, a log slot, a combat task or a level from the game. Each reports it with its own key, so the
// site pairs them up: the same character, the same kind, the same thing (an item, a boss, a skill, a
// task), within SAME_OCCURRENCE_MS of each other, from the OTHER plugin. The first report is the
// occurrence; the second is marked a duplicate of it and goes nowhere (no second feed row, chat line,
// Discord post or clip). Pairing is one to one: two whips in a minute from Anvil and two from Reel are
// two occurrences, not one.
//
// Never across one plugin: two identical lines from one plugin are two occurrences (two of the same
// drop off one kill). A plugin resending its own key (a retried push) is the same report again.

export const SAME_OCCURRENCE_MS = 30_000;
/** Reports kept this long, which is far longer than any pairing needs. */
export const CLAIM_KEEP_MS = 24 * 60 * 60_000;

/** The kinds two plugins can both report. Everything else (Reel's raid rooms, a hotkey clip) is one plugin's alone. */
const SHARED_KINDS = new Set(['pet', 'drop', 'death', 'clog', 'ca', 'level', 'diary', 'quest', 'pk', 'ally']);

const norm = (v: unknown) =>
  typeof v === 'string'
    ? v
        .replace(/<[^>]*>/g, '')
        .replace(/ /g, ' ')
        .trim()
        .toLowerCase()
    : '';

/**
 * The kind and subject a raw report is paired on, or null when it is never paired. A pet and a death
 * are one per moment whatever either plugin read off them (a pet can be unnamed, a killer guessed), so
 * their subject is empty. A drop pairs by name (Reel reads it off the game's "Valuable drop" line, which
 * names no id), else by id.
 */
export function claimSubject(raw: Record<string, unknown>): { kind: string; subject: string } | null {
  const kind = typeof raw.kind === 'string' ? raw.kind : '';
  if (!SHARED_KINDS.has(kind)) return null;
  switch (kind) {
    case 'pet':
    case 'death':
    case 'ally':
      return { kind, subject: '' };
    case 'drop': {
      const name = norm(raw.itemName);
      if (name) return { kind, subject: name };
      return Number.isInteger(raw.itemId) ? { kind, subject: `#${raw.itemId}` } : null;
    }
    case 'ca':
      return norm(raw.taskName) ? { kind, subject: norm(raw.taskName) } : null;
    case 'level':
      // A level rides as the skill's name and the level reached (lib/moments, the plugin's Moment.level).
      return { kind, subject: `${norm(raw.itemName) || norm(raw.skill) || 'total'}:${Number(raw.quantity ?? raw.level) || 0}` };
    case 'diary':
      return norm(raw.itemName) ? { kind, subject: `${norm(raw.itemName)}:${norm(raw.tier)}` } : null;
    case 'pk':
      return { kind, subject: norm(raw.source) };
    default:
      return norm(raw.itemName) ? { kind, subject: norm(raw.itemName) } : null;
  }
}

/** A report already kept for the character. */
export interface ClaimRow {
  id: number;
  client: string;
  kind: string;
  subject: string;
  clientKey: string;
  at: number;
  matched: boolean;
  dupOf: number | null;
}

export interface IncomingClaim {
  client: string;
  kind: string;
  subject: string;
  clientKey: string;
  at: number;
}

/**
 * What one incoming report is, against the character's kept ones:
 *   - `retry`: this plugin sent this key before; it is what it was then (a duplicate stays one)
 *   - `dupOf`: the other plugin reported it first (that row); this one is the duplicate
 *   - `fresh`: the first report of it
 */
export type ClaimVerdict = { type: 'retry'; row: ClaimRow } | { type: 'dupOf'; row: ClaimRow } | { type: 'fresh' };

export function judgeClaim(kept: readonly ClaimRow[], inc: IncomingClaim): ClaimVerdict {
  const again = kept.find((r) => r.client === inc.client && r.clientKey === inc.clientKey && r.kind === inc.kind);
  if (again) return { type: 'retry', row: again };
  let best: ClaimRow | null = null;
  for (const r of kept) {
    // Only the other plugin's first reports, not yet paired, and not themselves duplicates.
    if (r.client === inc.client || r.kind !== inc.kind || r.subject !== inc.subject || r.matched || r.dupOf != null) continue;
    const gap = Math.abs(r.at - inc.at);
    if (gap > SAME_OCCURRENCE_MS) continue;
    if (!best || gap < Math.abs(best.at - inc.at)) best = r;
  }
  return best ? { type: 'dupOf', row: best } : { type: 'fresh' };
}
