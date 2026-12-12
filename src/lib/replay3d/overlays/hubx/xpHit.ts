/**
 * Customizable XP Drops' predicted hit (its XpDropDamageCalculator, BSD-2-Clause, see
 * THIRD_PARTY_NOTICES.md): Hitpoints xp is 4/3 of the damage dealt times the target's xp modifier, so
 * the hit is round(xp * 3/4 / modifier / the player's own multiplier). The modifier is the NPC's xp
 * bonus (its table), worked out from the raid's scaling in Tombs of Amascut (the Koekepan formulae it
 * uses), or by a player's combat level. Pure.
 */
import { tableXpModifier } from './xpBonus';

/** What a Tombs of Amascut NPC's modifier depends on: the raid level, the party's size and the path level. */
export interface ToaState {
  raidLevel: number;
  partySize: number;
  pathLevel: number;
}

/** XpDropDamageCalculator.calculateHit (Java's Math.round: halves up). */
export function hitFromXp(hpXp: number, modifier: number, multiplier = 1): number {
  const m = Math.abs(multiplier) < 1e-6 ? 1e-6 : multiplier;
  if (modifier < 1e-6) return 0;
  return Math.floor((hpXp * 0.75) / modifier / m + 0.5);
}

/** A player target's modifier by its combat level. */
export function playerModifier(combat: number): number {
  return Math.min(1.125, 1 + Math.floor(combat / 20) / 40);
}

interface Stats {
  hp: number;
  att: number;
  str: number;
  def: number;
  offAtt: number;
  offStr: number;
  stab: number;
  slash: number;
  crush: number;
}

/** NPCStats.modifierFromStats: the wiki's xp bonus formula (hitpoints counted to 2000). */
export function modifierFromStats(s: Stats): number {
  const hp = Math.min(s.hp, 2000);
  const avgLevel = Math.floor((hp + s.att + s.str + s.def) / 4);
  const avgDef = Math.floor((s.stab + s.slash + s.crush) / 3);
  return 1 + 0.025 * Math.floor((39 * (avgLevel * (avgDef + s.offStr + s.offAtt))) / 200_000);
}

const TEAM = [1.0, 1.9, 2.8, 3.4, 4.0, 4.6, 5.2, 5.8];
const ROOM = [1.0, 1.08, 1.13, 1.18, 1.23, 1.28, 1.33];
const jround = (v: number) => Math.floor(v + 0.5);

/** How a ToA NPC's hitpoints scale: a core boss, a puzzle-room NPC, a scarab, or room-level free (x5, x10). */
type ToaKind = 'core' | 'puzzle' | 'scarab' | 'inv5' | 'inv10';
/** [kind, base hp, att, str, def, mage, range, offensive att, offensive str, stab, slash, crush]. */
type ToaRow = [ToaKind, number, number, number, number, number, number, number, number, number, number, number];
const AKKHA: ToaRow = ['core', 40, 100, 140, 80, 100, 100, 115, 30, 60, 120, 120];
const BABA: ToaRow = ['core', 38, 150, 160, 80, 100, 0, 0, 26, 80, 160, 240];
const KEPHRI: ToaRow = ['core', 15, 0, 0, 80, 125, 0, 0, 0, 60, 300, 100];
const ZEBAK: ToaRow = ['core', 58, 250, 140, 70, 100, 120, 160, 100, 160, 160, 260];
const SCARAB: ToaRow = ['scarab', 40, 75, 80, 80, 100, 95, 0, 55, 15, 250, 30];
const WARDEN_489: (offStr: number) => ToaRow = (offStr) => ['inv5', 28, 300, 150, 100, 190, 190, 0, offStr, 70, 70, 70];
const WARDEN_544: ToaRow = ['inv10', 88, 150, 150, 150, 150, 150, 0, 40, 40, 40, 20];
/** ToANPCs by NPC id. */
const TOA = new Map<number, ToaRow>([
  ...[11789, 11790, 11791, 11792, 11793, 11794, 11795, 11796].map((i) => [i, AKKHA] as const),
  ...[11778, 11779, 11780].map((i) => [i, BABA] as const),
  [11709, ['puzzle', 4, 40, 40, 12, 40, 40, 20, 0, 900, 900, 900]],
  [11712, ['puzzle', 6.9, 60, 60, 20, 60, 40, 25, 0, 900, 900, 900]],
  [11711, ['puzzle', 4, 40, 40, 12, 40, 40, 20, 0, 900, 900, 900]],
  [11714, ['puzzle', 6, 40, 40, 12, 40, 40, 20, 0, 900, 900, 900]],
  [11715, ['puzzle', 16, 60, 60, 20, 60, 60, 25, 0, 900, 900, 900]],
  [11717, ['puzzle', 10, 60, 60, 20, 60, 60, 25, 0, 900, 900, 900]],
  [11716, ['puzzle', 8, 60, 60, 20, 60, 60, 25, 0, 900, 900, 900]],
  ...[11719, 11720, 11721, 11722].map((i) => [i, KEPHRI] as const),
  [11726, SCARAB],
  [11724, ['scarab', 40, 75, 80, 80, 100, 95, 100, 55, 15, 250, 30]],
  [11725, ['scarab', 40, 1, 80, 80, 100, 95, 0, 55, 15, 250, 30]],
  ...[11730, 11732, 11733].map((i) => [i, ZEBAK] as const),
  ...[11756, 11757, 11758].map((i) => [i, WARDEN_489(25)] as const),
  ...[11753, 11754, 11755].map((i) => [i, WARDEN_489(10)] as const),
  ...[11762, 11764, 11761, 11763].map((i) => [i, WARDEN_544] as const),
  ...[11797, 11798, 11799].map((i) => [i, ['inv5', 14, 100, 140, 30, 100, 100, 115, 30, 60, 120, 120] as ToaRow] as const),
  ...[11750, 11751, 11752].map((i) => [i, ['inv10', 26, 200, 150, 100, 100, 100, 0, 0, 70, 70, 70] as ToaRow] as const),
]);

/**
 * NPCs whose modifier scales with what the tape doesn't hold (Chambers of Xeric, Theatre of Blood and
 * Fortis Colosseum party sizes, the Doom of Mokhaiotl's delve level): the plugin works these out from
 * varbits Reel doesn't record, so no hit is guessed for them.
 */
const UNKNOWN = new Set<number>([
  7527, 7528, 7529, 7530, 7531, 7532, 7533, 7541, 7542, 7543, 7544, 7548, 7549, 7550, 7551, 7552, 7553, 7554, 7559, 7560, 7562, 7563, 7566,
  7567, 7568, 7569, 7570, 7571, 7572, 7573, 7574, 7584, 7585, 7604, 7605, 7606, 8355, 8356, 8357, 8359, 8370, 8371, 8372, 8373, 8374, 8375,
  8388, 10787, 10788, 10789, 10808, 10809, 10810, 10812, 10813, 10831, 10832, 10833, 10834, 10835, 10836, 10848, 10849, 10850, 10851, 10852,
  10853, 10865, 10868, 14707, 14708, 14709, 16640, 16641, 16643, 16644, 16645, 16646, 16647, 16648, 16652, 16665, 16667, 16675, 16676,
  16684, 16687,
]);

/** ToANPC.calculateModifier. */
export function toaModifier(row: ToaRow, s: ToaState): number {
  const [kind, base, att, str, def, , , offAtt, offStr, stab, slash, crush] = row;
  const party = Math.max(0, Math.min(TEAM.length - 1, s.partySize - 1));
  const path = Math.max(0, Math.min(ROOM.length - 1, s.pathLevel));
  const rl = 1 + s.raidLevel * 0.004;
  const hp =
    kind === 'core' ? Math.trunc(jround(base * rl * ROOM[path] * TEAM[party]) * 10)
    : kind === 'puzzle' ? Math.floor(base * rl * TEAM[party])
    : kind === 'scarab' ? Math.floor(base * rl * ROOM[path] * TEAM[party])
    : Math.trunc(jround(base * rl * TEAM[party]) * (kind === 'inv5' ? 5 : 10));
  return Math.max(1, modifierFromStats({ hp, att, str, def, offAtt, offStr, stab, slash, crush }));
}

/** The xp modifier the plugin uses for NPC `id` (null where it depends on what the tape lacks). */
export function npcModifier(id: number, toa: ToaState, user?: ReadonlyMap<number, number>): number | null {
  if (UNKNOWN.has(id)) return null;
  const row = TOA.get(id);
  if (row) return toaModifier(row, toa);
  const own = user?.get(id);
  if (own != null) return own;
  return tableXpModifier(id) ?? 1;
}

/** The plugin's "Predicted hit xp modifiers" setting: "id:modifier" per line. */
export function parseUserModifiers(v: string): Map<number, number> {
  const out = new Map<number, number>();
  for (const line of v.split(/\r\n|\r|\n/)) {
    const [k, m] = line.split(':');
    if (m == null) continue;
    const id = Number.parseInt(k, 10);
    const mod = Number.parseFloat(m);
    if (Number.isFinite(id) && Number.isFinite(mod) && /^\s*-?\d+/.test(k)) out.set(id, mod);
  }
  return out;
}

/**
 * The ToA hud (interface 481) as recorded: "Level: N" the raid level, the number beside the path icon
 * (sprite 8777) the path level, one 34 x 34 name box per party member. Null fields where it doesn't say.
 */
export function toaHud(parts: unknown): Partial<ToaState> {
  if (!Array.isArray(parts)) return {};
  const out: Partial<ToaState> = {};
  let party = 0;
  let icon: [number, number] | null = null;
  const numbers: [number, number, number][] = [];
  for (const p of parts) {
    if (!Array.isArray(p)) continue;
    if (p[0] === 0 && p[5] === 8777) icon = [p[1] as number, p[2] as number];
    if (p[0] !== 1) continue;
    const t = p.find((v) => typeof v === 'string') as string | undefined;
    if (t == null) continue;
    const lvl = /^Level: (\d{1,3})$/.exec(t);
    if (lvl) out.raidLevel = Number(lvl[1]);
    else if (p[3] === 34 && p[4] === 34 && t.trim()) party++;
    else if (/^\d{1,2}$/.test(t)) numbers.push([p[1] as number, p[2] as number, Number(t)]);
  }
  if (party) out.partySize = party;
  if (icon) {
    const n = numbers.find(([x, y]) => Math.abs(y - icon![1]) <= 3 && x > icon![0] && x - icon![0] <= 30);
    if (n) out.pathLevel = n[2];
  }
  return out;
}
