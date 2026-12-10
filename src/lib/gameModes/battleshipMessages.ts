// Battleship (rules.battleship): the words for a shot, as the clan's Discord and the in-game chat
// see them. Pure, so the tick (lib/gameModes/battleshipDb) and the tests share one phrasing.
//
// Discord, the event channel:
//   Hit on E5, Crimson Fleet is burning
//   Kaz got Tanzanite fang on the called square E5.
//   Crimson Fleet: hit. Ash Vipers: splash. Tidecallers: splash.
//   Iron Wolves now 9 points from hits and sinks, 2nd of 4.
//
//   Sunk! Iron Wolves' Frigate goes down
//   Mossy Pete (Ash Vipers) got Armadyl hilt on F5, the last plank of the Frigate.
//   Iron Wolves have 3 ships left afloat.
//
// In game (plain "[Anvil]" lines the plugin prints as sent; the plugin needs nothing new):
//   Your shot on E5 hit Crimson Fleet! Splash on Ash Vipers and Tidecallers.
//   E5 was a called square. 1 call left: pick it on the site.
//   Your Frigate was sunk by Ash Vipers at F5.
//   Repair open: complete Thermy 100 to patch your Sloop at F7.

import { cellName, shipName, type FiredVolley } from '@/lib/gameModes/battleship';

export interface ShotWords {
  n: number;
  teamName: (teamId: number) => string;
  tileLabel: (tileId: number) => string;
  /** The tile on a square (a strike's neighbours are other tiles than the one finished). */
  tileOfCell: (cell: number) => number | null;
  /** Who finished the tile for the team, when the site knows (a player's name). */
  finisher: (teamId: number, tileId: number) => string | null;
  /** 'every': no calls, so a square is never "called". */
  targeting: 'team' | 'captain' | 'every';
  callsAtOnce: number;
  /** Open calls each team still holds AFTER this tick. */
  openCalls: (teamId: number) => number;
  /** Points from hits and sinks per team AFTER this tick. */
  bonus: Record<number, number>;
  teamIds: number[];
  repairs: boolean;
  /** Has this team finished this tile (then it can't repair through it any more). */
  teamDone: (teamId: number, tileId: number) => boolean;
  /** Ships still afloat per team AFTER this tick. */
  afloat: (teamId: number) => number;
  /** The board hides its standings: a team isn't told who hit it. */
  curtain: boolean;
}

export function listNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function ordinal(n: number): string {
  const s = n % 100;
  if (s >= 11 && s <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;
}

/** A team's place by points from hits and sinks (ties share the better place). */
export function bonusPlace(teamId: number, bonus: Record<number, number>, teamIds: number[]): number {
  const mine = bonus[teamId] ?? 0;
  return 1 + teamIds.filter((t) => t !== teamId && (bonus[t] ?? 0) > mine).length;
}

const WORD = { hit: 'hit', sunk: 'sunk', miss: 'splash' } as const;

/**
 * The Discord post for a volley that hit something and sank nothing (a sinking volley gets the sink
 * post instead, so one shot is never two posts). Null for a clean miss: the tile's own completion
 * post already says it was done.
 */
export function hitPost(v: FiredVolley, w: ShotWords): { title: string; description: string } | null {
  const hit = v.results.filter((r) => r.result === 'hit');
  if (!hit.length || v.results.some((r) => r.result === 'sunk')) return null;
  const where = cellName(v.cell, w.n);
  const burning = hit.map((r) => w.teamName(r.targetTeamId));
  const title = `${v.via === 'strike' ? 'Strike around' : 'Hit on'} ${where}, ${listNames(burning)} ${burning.length === 1 ? 'is' : 'are'} burning`;
  const who = w.finisher(v.shooterTeamId, v.tileId);
  const square = v.via === 'strike' ? `the strike square ${where}` : w.targeting === 'every' ? where : `the called square ${where}`;
  const first = `${who ?? w.teamName(v.shooterTeamId)} got **${w.tileLabel(v.tileId)}** on ${square}.`;
  const per = v.results.map((r) => `${w.teamName(r.targetTeamId)}: ${r.result === 'miss' ? 'splash' : `**${WORD[r.result]}**`}`).join('. ');
  const pts = w.bonus[v.shooterTeamId] ?? 0;
  const place = bonusPlace(v.shooterTeamId, w.bonus, w.teamIds);
  const standing = `${w.teamName(v.shooterTeamId)} now ${pts} ${pts === 1 ? 'point' : 'points'} from hits and sinks, ${ordinal(place)} of ${w.teamIds.length}.`;
  return { title, description: `${first}\n${per}.\n${standing}` };
}

/** One Discord post per ship a volley sank. */
export function sunkPosts(v: FiredVolley, w: ShotWords): { title: string; description: string; targetTeamId: number }[] {
  return v.hits
    .filter((h) => h.result === 'sunk')
    .map((h) => {
      const ship = shipName(h.shipLen);
      const target = w.teamName(h.targetTeamId);
      const who = w.finisher(v.shooterTeamId, v.tileId);
      const by = who ? `${who} (${w.teamName(v.shooterTeamId)})` : w.teamName(v.shooterTeamId);
      const left = w.afloat(h.targetTeamId);
      return {
        targetTeamId: h.targetTeamId,
        title: `Sunk! ${target}'s ${ship} goes down`,
        description: `${by} got **${w.tileLabel(v.tileId)}** on ${cellName(h.cell, w.n)}, the last plank of the ${ship}.\n${target} have ${left} ${left === 1 ? 'ship' : 'ships'} left afloat.`,
      };
    });
}

/** The in-game lines a volley sends, each to one team's players. */
export function teamLines(v: FiredVolley, w: ShotWords): { teamId: number; text: string }[] {
  const out: { teamId: number; text: string }[] = [];
  const where = cellName(v.cell, w.n);
  const shooter = v.shooterTeamId;
  const sunk = v.results.filter((r) => r.result === 'sunk').map((r) => w.teamName(r.targetTeamId));
  const hit = v.results.filter((r) => r.result === 'hit').map((r) => w.teamName(r.targetTeamId));
  const miss = v.results.filter((r) => r.result === 'miss').map((r) => w.teamName(r.targetTeamId));
  const what = v.via === 'strike' ? `Your strike around ${where}` : `Your shot on ${where}`;
  if (v.results.length) {
    const lead = sunk.length ? `${what} sank a ship of ${listNames(sunk)}${hit.length ? ` and hit ${listNames(hit)}` : ''}!` : hit.length ? `${what} hit ${listNames(hit)}!` : `${what} splashed: no ships there.`;
    const tail = (sunk.length || hit.length) && miss.length ? ` Splash on ${listNames(miss)}.` : '';
    out.push({ teamId: shooter, text: lead + tail });
  }
  if (v.via === 'shot' && v.calledId != null && w.targeting !== 'every') {
    const free = Math.max(0, w.callsAtOnce - w.openCalls(shooter));
    out.push({
      teamId: shooter,
      text: free > 0 ? `${where} was a called square. ${free} ${free === 1 ? 'call' : 'calls'} left: pick ${free === 1 ? 'it' : 'them'} on the site.` : `${where} was a called square.`,
    });
  }
  // The fleet on the other end: sinks always, and a hit while it can still be patched.
  for (const h of v.hits) {
    const ship = shipName(h.shipLen);
    const at = cellName(h.cell, w.n);
    if (h.result === 'sunk') {
      out.push({ teamId: h.targetTeamId, text: w.curtain ? `Your ${ship} was sunk at ${at}.` : `Your ${ship} was sunk by ${w.teamName(shooter)} at ${at}.` });
    } else if (w.repairs) {
      // The tile to finish is the one under the hit square. Already finished: it can't patch any more.
      const tile = tileAtCell(v, h.cell, w);
      if (tile != null && w.teamDone(h.targetTeamId, tile)) continue;
      out.push({ teamId: h.targetTeamId, text: `Repair open: complete ${repairLabel(v, h.cell, w)} to patch your ${ship} at ${at}.` });
    }
  }
  return out;
}

function tileAtCell(v: FiredVolley, cell: number, w: ShotWords): number | null {
  return cell === v.cell ? v.tileId : w.tileOfCell(cell);
}

function repairLabel(v: FiredVolley, cell: number, w: ShotWords): string {
  const id = tileAtCell(v, cell, w);
  return id != null ? w.tileLabel(id) : `the tile on ${cellName(cell, w.n)}`;
}
