import type { Leader, PlayerComparison } from '@/lib/compare';
import { pbSeconds } from '@/lib/compareSearch';
import type { PlayerCard } from '@/lib/playerCardShape';

// Pure: /compare told as a match. Four rounds (skills, bosses, log, best times) each go to whoever
// leads more of it; the round count is the score. Then what's close enough to chase ("2 kc to pass
// them at Nex"), and a few titles each side earned from the numbers. Nothing here is made up: every
// line is a difference the two cards already show.

export type Side = 'a' | 'b';
export type RoundKey = 'skills' | 'bosses' | 'log' | 'times';

export interface Round {
  key: RoundKey;
  label: string;
  a: number;
  b: number;
  winner: Leader | null;
}

export interface MatchResult {
  rounds: Round[];
  a: number;
  b: number;
  winner: Leader | null;
}

/** A head-to-head race the target can start (lib/h2h): the other side still has to accept it. */
export type TargetChallenge = { kind: 'kc' | 'xp'; stat: string } | { kind: 'drop'; item: { id: number; name: string } };

export interface Target {
  /** Who is chasing. */
  side: Side;
  round: RoundKey;
  /** "2 kc to pass Yakatak at Nex". The chaser's name is drawn beside it. */
  text: string;
  /** "35 vs 37" */
  detail: string;
  /** How close, 0 (far) to 1 (level): orders the list. */
  close: number;
  challenge: TargetChallenge | null;
}

export interface Badge {
  side: Side;
  key: string;
  title: string;
  /** What earned it, in a few words. */
  why: string;
}

export interface Unlock {
  itemId: number;
  name: string;
  page: string;
  kc: number | null;
}

const fmt = (n: number) => n.toLocaleString('en-US');
const other = (s: Side): Side => (s === 'a' ? 'b' : 'a');

function winnerOf(a: number, b: number): Leader | null {
  if (a === 0 && b === 0) return null;
  return a > b ? 'a' : b > a ? 'b' : 'tie';
}

/** The best times both have, and who is faster at each. */
function sharedTimes(a: PlayerCard, b: PlayerCard) {
  const tb = new Map(b.times.map((t) => [t.name, t]));
  return a.times.flatMap((ta) => {
    const t = tb.get(ta.name);
    const sa = pbSeconds(ta.best);
    const sb = pbSeconds(t?.best);
    return t && sa && sb ? [{ name: ta.name, a: ta.best, b: t.best, sa, sb }] : [];
  });
}

export function matchResult(cmp: PlayerComparison, a: PlayerCard, b: PlayerCard): MatchResult {
  const count = (rows: { leader: Leader | null }[], s: Side) => rows.filter((r) => r.leader === s).length;
  const times = sharedTimes(a, b);
  const timesA = times.filter((t) => t.sa < t.sb).length;
  const timesB = times.filter((t) => t.sb < t.sa).length;
  const rounds: Round[] = [
    { key: 'skills', label: 'Skills', a: cmp.skillsAhead.a, b: cmp.skillsAhead.b, winner: winnerOf(cmp.skillsAhead.a, cmp.skillsAhead.b) },
    { key: 'bosses', label: 'Bosses', a: count(cmp.bosses, 'a'), b: count(cmp.bosses, 'b'), winner: winnerOf(count(cmp.bosses, 'a'), count(cmp.bosses, 'b')) },
    { key: 'log', label: 'Collection log', a: count(cmp.logPages, 'a'), b: count(cmp.logPages, 'b'), winner: winnerOf(count(cmp.logPages, 'a'), count(cmp.logPages, 'b')) },
    { key: 'times', label: 'Best times', a: timesA, b: timesB, winner: winnerOf(timesA, timesB) },
  ];
  const ra = rounds.filter((r) => r.winner === 'a').length;
  const rb = rounds.filter((r) => r.winner === 'b').length;
  return { rounds, a: ra, b: rb, winner: winnerOf(ra, rb) };
}

/**
 * What each side could take back soon: a boss they trail by a little, a skill a few xp behind, a log
 * page a slot or two short, a time a few seconds off. At most `per` each, closest first.
 */
export function overtakeTargets(
  cmp: PlayerComparison,
  a: PlayerCard,
  b: PlayerCard,
  owned: { a: Set<number>; b: Set<number> },
  pageItems: (page: string) => { id: number; name: string }[],
  skillLabel: (key: string) => string,
  per = 3,
): Target[] {
  const name = { a: a.rsn, b: b.rsn };
  const out: Target[] = [];

  for (const x of cmp.bosses) {
    if (x.kcA == null || x.kcB == null || x.leader === 'tie' || x.leader == null) continue;
    const s = other(x.leader);
    const mine = s === 'a' ? x.kcA : x.kcB;
    const theirs = s === 'a' ? x.kcB : x.kcA;
    const gap = theirs - mine + 1;
    if (mine <= 0 || gap > Math.max(10, theirs * 0.15)) continue;
    out.push({
      side: s, round: 'bosses', text: `${fmt(gap)} kc to pass ${name[x.leader]} at ${x.label}`, detail: `${fmt(mine)} vs ${fmt(theirs)}`,
      close: mine / (theirs + 1), challenge: { kind: 'kc', stat: x.key },
    });
  }

  for (const x of cmp.skills) {
    if (x.xpA == null || x.xpB == null || x.leader === 'tie' || x.leader == null) continue;
    const s = other(x.leader);
    const mine = s === 'a' ? x.xpA : x.xpB;
    const theirs = s === 'a' ? x.xpB : x.xpA;
    const gap = theirs - mine + 1;
    if (mine <= 0 || gap > theirs * 0.05) continue;
    out.push({
      side: s, round: 'skills', text: `${fmt(gap)} xp to pass ${name[x.leader]} in ${skillLabel(x.key)}`,
      detail: `${fmt(mine)} vs ${fmt(theirs)} xp`, close: mine / theirs, challenge: { kind: 'xp', stat: x.key },
    });
  }

  for (const p of cmp.logPages) {
    const s = other(p.leader === 'tie' ? 'a' : p.leader);
    if (p.leader === 'tie') continue;
    const mine = s === 'a' ? p.a : p.b;
    const theirs = s === 'a' ? p.b : p.a;
    const gap = theirs - mine;
    if (gap > 2 || mine === 0) continue;
    // The race: a slot the leader has and the chaser doesn't — getting it closes the gap.
    const want = pageItems(p.name).find((i) => owned[p.leader as Side].has(i.id) && !owned[s].has(i.id));
    out.push({
      side: s, round: 'log', text: `${gap === 1 ? '1 slot' : `${gap} slots`} to tie ${name[p.leader]} on ${p.name}`,
      detail: `${mine}/${p.total} vs ${theirs}/${p.total}`, close: 1 - gap / Math.max(3, p.total),
      challenge: want ? { kind: 'drop', item: want } : null,
    });
  }

  for (const t of sharedTimes(a, b)) {
    if (t.sa === t.sb) continue;
    const s: Side = t.sa > t.sb ? 'a' : 'b';
    const mine = s === 'a' ? t.sa : t.sb;
    const theirs = s === 'a' ? t.sb : t.sa;
    if (mine - theirs > theirs * 0.08) continue;
    const off = mine - theirs;
    out.push({
      side: s, round: 'times', text: `${off < 10 ? off.toFixed(1) : Math.round(off)}s off ${name[other(s)]}'s ${t.name} time`,
      detail: `${s === 'a' ? t.a : t.b} vs ${s === 'a' ? t.b : t.a}`, close: theirs / mine, challenge: null,
    });
  }

  const pick = (s: Side) => out.filter((t) => t.side === s).sort((x, y) => y.close - x.close).slice(0, per);
  return [...pick('a'), ...pick('b')];
}

/**
 * Titles each side earned from the comparison. Spooned and Dry read the kill count each log slot
 * landed at, so they only appear where both logs were synced while we watched.
 */
export function duelBadges(
  match: MatchResult,
  a: PlayerCard,
  b: PlayerCard,
  unlocks: { a: Unlock[]; b: Unlock[] },
): Badge[] {
  const out: Badge[] = [];
  const name = { a: a.rsn, b: b.rsn };
  const round = (k: RoundKey) => match.rounds.find((r) => r.key === k)!;
  const take = (k: RoundKey, key: string, title: string, why: (r: Round, s: Side) => string, min = 1) => {
    const r = round(k);
    if (r.winner === 'a' || r.winner === 'b') {
      const s = r.winner;
      if (r[s] - r[other(s)] >= min) out.push({ side: s, key, title, why: why(r, s) });
    }
  };
  take('times', 'speedrunner', 'Speedrunner', (r, s) => `faster at ${r[s]} of ${r.a + r.b} shared times`, 2);
  take('bosses', 'boss-hunter', 'Boss hunter', (r, s) => `more kills at ${r[s]} bosses`, 3);
  take('skills', 'skiller', 'Skiller', (r, s) => `ahead in ${r[s]} skills`, 3);

  const full = (c: PlayerCard) => c.clogPages.filter((p) => p.total > 0 && p.obtained >= p.total).length;
  const fa = full(a);
  const fb = full(b);
  if (fa !== fb && Math.max(fa, fb) > 0) {
    const s: Side = fa > fb ? 'a' : 'b';
    out.push({ side: s, key: 'completionist', title: 'Completionist', why: `${Math.max(fa, fb)} full log pages to ${Math.min(fa, fb)}` });
  }

  // Spooned: the same slot, at a fraction of the other's kill count. The biggest ratio wins the title.
  const byItem = new Map(unlocks.b.map((u) => [u.itemId, u]));
  let spoon: { s: Side; u: Unlock; vs: number; ratio: number } | null = null;
  for (const ua of unlocks.a) {
    const ub = byItem.get(ua.itemId);
    if (!ub || ua.kc == null || ub.kc == null || ua.kc <= 0 || ub.kc <= 0) continue;
    const [s, lo, hi] = ua.kc < ub.kc ? (['a', ua, ub.kc] as const) : (['b', ub, ua.kc] as const);
    const ratio = hi / lo.kc!;
    if (ratio >= 3 && (!spoon || ratio > spoon.ratio)) spoon = { s, u: lo, vs: hi, ratio };
  }
  if (spoon) out.push({ side: spoon.s, key: 'spooned', title: 'Spooned', why: `${spoon.u.name} at ${fmt(spoon.u.kc!)} kc (${name[other(spoon.s)]}: ${fmt(spoon.vs)})` });

  // Dry: the other side got it at N kc; this side is well past N on that page's boss and still hasn't.
  const kcOnPage = (c: PlayerCard, page: string) => c.bosses.filter((x) => x.clogPage === page).reduce((t, x) => t + x.kc, 0);
  let dry: { s: Side; u: Unlock; mine: number; ratio: number } | null = null;
  for (const s of ['a', 'b'] as const) {
    const mineOwned = new Set(unlocks[s].map((u) => u.itemId));
    const me = s === 'a' ? a : b;
    for (const u of unlocks[other(s)]) {
      if (u.kc == null || u.kc <= 0 || mineOwned.has(u.itemId)) continue;
      const mine = kcOnPage(me, u.page);
      const ratio = mine / u.kc;
      if (ratio >= 2 && mine >= 20 && (!dry || ratio > dry.ratio)) dry = { s, u, mine, ratio };
    }
  }
  if (dry) out.push({ side: dry.s, key: 'dry', title: 'Bone dry', why: `${fmt(dry.mine)} kc, no ${dry.u.name} (${name[other(dry.s)]}: ${fmt(dry.u.kc!)})` });

  return out;
}
