/**
 * ToA invocations, read by the party (lib/toaInvocations for the rule and the table).
 *
 * The game shows the active invocations only on the party's Invocations tab in the lobby. A member's
 * last look can be stale: the leader can swap invocations for others of the same total level after
 * it, and the level check (il === l0) alone would still pass. So a current plugin also says WHEN the
 * tab was last seen (`ia`, seconds before entering), WHEN the raid was entered (`e0`) and WHO was in
 * the raid instance (`pt`), and the site pools every member's read of the same raid:
 *
 *  - a read counts only when fresh: seen at most FRESH_READ_SECONDS before entering;
 *  - the pool is this player's own reads, plus reads from players named in this run's `pt` whose own
 *    `pt` names this player back, entered within SAME_RAID_SECONDS of this run, at the same level;
 *  - the player's own fresh, confirmed read decides; only when it is missing or stale does the
 *    newest fresh teammate read (smallest `ia`) decide, so a teammate can never turn a failing run
 *    into a pass;
 *  - teammates' reads count only from accounts on the same board team as the player (the facts route);
 *  - stored entry times must be near the server clock, and reads are pruned by when they arrived;
 *  - fresh reads that disagree on the set mean the invocations changed in the lobby: the run goes to
 *    staff review (the facts route flags the credit) rather than passing on its own;
 *  - no fresh read anywhere: not confirmed, refused unless the tile allows it.
 *
 * AN OLDER PLUGIN sends no `e0` (and no `ia`): its run is judged exactly as before, on its own read
 * and the level check only. Its reads never join a pool either: without `e0` they can't be placed.
 *
 * Pure: no database (the facts route loads and stores the pool, lib/toaPartyReadsDb).
 */
import { invocationConfirmation, invocationName, judgeInvocations, hasInvocationRule, type InvocationRead, type InvocationRule } from '@/lib/toaInvocations';

/** A read counts when the tab was seen at most this long before entering. */
export const FRESH_READ_SECONDS = 120;
/** Two members' runs are the same raid when they entered at most this far apart. */
export const SAME_RAID_SECONDS = 60;
/** Reads received longer ago than this are of no more use (lib/toaPartyReadsDb prunes them). */
export const KEEP_READS_SECONDS = 2 * 86_400;
/** The flag a credit carries when the party's fresh reads disagree (submissions.flaggedReason). */
export const TOA_READS_DISAGREE_FLAG = 'toa_reads_disagree';
export const READS_DISAGREE = 'the party\'s reads disagree: invocations changed in the lobby';
export const NO_FRESH_READ = "the tab wasn't seen in the 2 minutes before entering";
/** The flag a credit carries when its invocations weren't confirmed: it counts, staff check it (submissions.flaggedReason). */
export const TOA_UNCONFIRMED_FLAG = 'toa_unconfirmed';

/** A name as the site compares names (lib/auth normalizeRsn): case, spaces and underscores folded. */
export function rsnKey(name: string): string {
  return name.trim().toLowerCase().replace(/[\s_]+/g, ' ');
}

/** One member's read of one raid, as the pool holds it. */
export interface PartyRead {
  accountId: number;
  /** The member's name as shown, and folded (rsnKey). */
  rsn: string;
  key: string;
  e0: number;
  l0: number;
  il?: number | null;
  i?: string[] | null;
  ia?: number | null;
  /** The names seen in the raid instance, folded. */
  pt: string[];
}

/** The read the run is judged on, and what staff are told about it. */
export interface PartyVerdict {
  /** The read judged (newest fresh one), or null when no fresh read exists. */
  read: InvocationRead | null;
  /** Who made it, and how many seconds before entering. */
  by: string | null;
  age: number | null;
  /** Fresh reads in the pool name different sets. */
  disagree: boolean;
  /** Fresh reads looked at. */
  fresh: number;
  /** The read judged is the player's own. */
  own: boolean;
}

/** A stored read's entry time must be this close to the server's clock (it is the client's word). */
export const ENTRY_PAST_SECONDS = 6 * 3_600;
export const ENTRY_FUTURE_SECONDS = 5 * 60;
/** At most this many raid entries stored per request: one raid, a couple of retries at most. */
export const MAX_READS_PER_REQUEST = 4;

/** The entry time is plausible against the server clock: within 6 hours before, 5 minutes after. */
export function entryInWindow(e0: number, nowSec: number): boolean {
  return e0 >= nowSec - ENTRY_PAST_SECONDS && e0 <= nowSec + ENTRY_FUTURE_SECONDS;
}

/** A plugin read as the pool holds it, or null when it can't be placed (an older plugin: no e0, or no l0). */
export function toPartyRead(who: { accountId: number; rsn: string }, inv: InvocationRead | null | undefined): PartyRead | null {
  if (!inv || inv.e0 == null || inv.l0 == null) return null;
  return {
    accountId: who.accountId,
    rsn: who.rsn,
    key: rsnKey(who.rsn),
    e0: inv.e0,
    l0: inv.l0,
    il: inv.il ?? null,
    // The exact in-game spelling when known, so two members' sets compare alike.
    i: inv.i ? inv.i.map((n) => invocationName(n) ?? n) : null,
    // `ia` only means something with a set seen.
    ia: inv.i && inv.ia != null ? inv.ia : null,
    pt: [...new Set((inv.pt ?? []).map(rsnKey).filter(Boolean))],
  };
}

/** The reads worth storing: placed, entered near the server clock, the latest few entries only. */
export function storableReads(who: { accountId: number; rsn: string }, reads: InvocationRead[], nowSec: number): PartyRead[] {
  const byEntry = new Map<number, PartyRead>();
  for (const inv of reads) {
    const r = toPartyRead(who, inv);
    if (!r || !entryInWindow(r.e0, nowSec)) continue;
    // The richest read of each entry wins within a batch: a fresher look over none.
    const had = byEntry.get(r.e0);
    if (!had || (r.i && (!had.i || (r.ia ?? Infinity) < (had.ia ?? Infinity)))) byEntry.set(r.e0, r);
  }
  return [...byEntry.values()].sort((a, b) => b.e0 - a.e0).slice(0, MAX_READS_PER_REQUEST);
}

/** A fresh read: a set seen, at most FRESH_READ_SECONDS before entering. */
export function isFreshRead(r: Pick<PartyRead, 'ia' | 'i'>): boolean {
  return r.ia != null && r.ia >= 0 && r.ia <= FRESH_READ_SECONDS && Array.isArray(r.i);
}

/** `other` is a read of the same raid as `mine`: own, or a party member who saw this player too. */
export function sameRaid(mine: Pick<PartyRead, 'accountId' | 'key' | 'e0' | 'l0' | 'pt'>, other: PartyRead): boolean {
  if (Math.abs(mine.e0 - other.e0) > SAME_RAID_SECONDS || mine.l0 !== other.l0) return false;
  if (other.accountId === mine.accountId) return true;
  return other.key !== mine.key && mine.pt.includes(other.key) && other.pt.includes(mine.key);
}

function setKey(names: string[]): string {
  return [...new Set(names.map((n) => n.trim().toLowerCase()))].sort().join('|');
}

/** The read adds up: the tab's level is the level entered, and the names seen add up to it. */
function confirmed(r: PartyRead): boolean {
  return invocationConfirmation({ i: r.i ?? undefined, il: r.il ?? undefined, l0: r.l0 }).ok;
}

/**
 * The read to judge `mine` on, from `mine` itself and the stored pool (anything; only same-raid
 * fresh reads are looked at).
 *
 * TRUST. The player's own fresh, confirmed read always decides their run: a teammate's read never
 * overrides it, so it can never turn a run the player's own read fails into a pass (a teammate's
 * read that disagrees only adds the disagreement: a refusal stays a refusal, a pass is held for
 * staff). A teammate's read decides only when the player's own is missing, stale or doesn't add
 * up; then the newest fresh one wins (confirmed before unconfirmed, then the smallest `ia`).
 */
export function pickPartyRead(mine: PartyRead, pool: PartyRead[]): PartyVerdict {
  const seen = new Set<string>();
  const fresh: PartyRead[] = [];
  for (const r of [mine, ...pool]) {
    if (!isFreshRead(r) || !sameRaid(mine, r)) continue;
    const id = `${r.accountId}:${r.e0}`;
    if (seen.has(id)) continue;
    seen.add(id);
    fresh.push(r);
  }
  if (!fresh.length) return { read: null, by: null, age: null, disagree: false, fresh: 0, own: false };
  const ownDecides = isFreshRead(mine) && confirmed(mine);
  const best = ownDecides
    ? mine
    : [...fresh].sort((a, b) => Number(confirmed(b)) - Number(confirmed(a)) || a.ia! - b.ia! || Number(b.accountId === mine.accountId) - Number(a.accountId === mine.accountId) || b.e0 - a.e0)[0];
  const sets = new Set(fresh.map((r) => setKey(r.i!)));
  return {
    read: { i: best.i!, ...(best.il != null ? { il: best.il } : {}), l0: mine.l0 },
    by: best.rsn,
    age: best.ia!,
    disagree: sets.size > 1,
    fresh: fresh.length,
    own: best.accountId === mine.accountId,
  };
}

/** "Read by Bob 40s before entering" (or "2m 5s"). */
export function readLine(by: string, age: number): string {
  const t = age < 60 ? `${age}s` : `${Math.floor(age / 60)}m${age % 60 ? ` ${age % 60}s` : ''}`;
  return `Read by ${by} ${t} before entering`;
}

/** The staff-facing note for a judged run: the set, whose read, its age, any disagreement. */
export function partyNote(v: PartyVerdict): string | null {
  if (!v.read?.i || v.by == null || v.age == null) return null;
  const set = v.read.i.length ? v.read.i.join(', ') : 'none';
  return `Invocations: ${set}. ${readLine(v.by, v.age)}.${v.disagree ? ` ${READS_DISAGREE[0].toUpperCase()}${READS_DISAGREE.slice(1)}.` : ''}`;
}

export type ToaJudgement =
  | { ok: true; flag?: typeof TOA_READS_DISAGREE_FLAG | typeof TOA_UNCONFIRMED_FLAG; note?: string }
  | { ok: false; why: string };

/**
 * A ToA run against a tile's invocation rule. `own` is the fact's own read (its `enc`); `party` the
 * pooled verdict the facts route worked out for it, absent when there was none to work out.
 *  - no `e0` on the run (an older plugin): judged as before, on its own read (lib/toaInvocations);
 *  - a fresh read: judged on it (level checks unchanged), flagged for review when the pool disagrees;
 *  - none, or one that doesn't add up to the level entered: not confirmed. Best effort: it counts, held
 *    for staff with the last set seen and what it says about the rule (the tile can allow it outright,
 *    then nothing is held). Staff check the run against the party's uploaded screenshots.
 */
export function judgeToaRun(rule: InvocationRule | null | undefined, own: InvocationRead | null | undefined, party: PartyVerdict | null | undefined, lvl: number | null | undefined): ToaJudgement {
  if (!hasInvocationRule(rule)) return { ok: true };
  // Older plugin: no entry time, so no freshness to judge and no pool to place it in.
  if (own?.e0 == null) return judgeInvocations(rule, own, lvl);
  const conf = party?.read ? invocationConfirmation(party.read) : ({ ok: false, why: NO_FRESH_READ } as const);
  if (!party?.read || !conf.ok) {
    const last = party?.read ?? own;
    if (rule.unconfirmed === 'allow') return judgeInvocations(rule, last, lvl);
    const v = judgeInvocations({ ...rule, unconfirmed: 'allow' }, last, lvl);
    const seen = last?.i ? `Last set seen: ${last.i.length ? last.i.join(', ') : 'none'}` : 'No set was seen';
    const says = !last?.i ? '' : v.ok ? ', which meets the rule' : `, by which ${v.why}`;
    const why = conf.ok ? NO_FRESH_READ : conf.why;
    return { ok: true, flag: TOA_UNCONFIRMED_FLAG, note: `Invocations not confirmed: ${why}. ${seen}${says}.` };
  }
  const v = judgeInvocations(rule, party.read, lvl);
  if (!v.ok) return party.disagree ? { ok: false, why: `${v.why} (${READS_DISAGREE})` } : v;
  const note = partyNote(party) ?? undefined;
  return party.disagree ? { ok: true, flag: TOA_READS_DISAGREE_FLAG, note } : { ok: true, note };
}
