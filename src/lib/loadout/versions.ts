// The versions of one monster a player can pick between: the quest's, the Awakened one, another combat
// level. Read off the gear data: versions with their own combat level are different fights, versions
// that share it are one fight's phases (the Alchemical Hydra's colours) or looks. PURE.

import type { Monster } from '../dps/engine';
import type { GearIndex } from '../dps/summary';

export interface MonsterVersion {
  /** The gear data's key, "Vardorvis#Awakened" (with @n when several rows share a label). */
  key: string;
  label: string;
  level: number;
  monster: Monster;
}

/** One fight whose forms have their own combat levels. */
const FORMS = /^(dusk|ocellus|elidinis' warden|tumeken's warden|great olm|kalphite queen \(echo\)|damis.*|verzik vitur|nylocas .*|vanstrom klause)$/i;
/** Worth more than a level as a name. */
const NAMED = /quest|solo|group|awakened|mode|delve|dragon slayer/i;
/** Not the everyday fight: listed, never the one picked first. */
const LATER = /awakened|^quest$|group|dragon slayer|hard mode/i;

/** Levels the data names by a phase, not by the version they are. */
const LABELS: Record<string, Record<number, string>> = { 'phantom muspah': { 741: 'Post-quest', 368: 'Quest' } };

/** Monsters of other worlds and events: not a trip from this bank. */
const ELSEWHERE = /\((deadman|echo|nightmare zone|historical)\)/i;
export const pickableMonster = (m: Monster): boolean => !m.hid && (m.cb ?? 0) > 0 && m.hp > 0 && !ELSEWHERE.test(m.n);

export const isLater = (v: MonsterVersion): boolean => LATER.test(v.label);

const byIndex = new WeakMap<object, Map<string, Monster[]>>();
function rowsOf(idx: Pick<GearIndex, 'monsters'>, name: string): Monster[] {
  let by = byIndex.get(idx);
  if (!by) {
    by = new Map();
    for (const m of idx.monsters) by.set(m.n.toLowerCase(), [...(by.get(m.n.toLowerCase()) ?? []), m]);
    byIndex.set(idx, by);
  }
  return by.get(name.toLowerCase()) ?? [];
}

/** A monster's versions, the everyday one first. One entry: nothing to pick. */
export function versionsOf(idx: Pick<GearIndex, 'monsters'>, name: string): MonsterVersion[] {
  const all = rowsOf(idx, name);
  const rows = all.filter(pickableMonster);
  if (!rows.length) return [];
  const byLevel = new Map<number, Monster[]>();
  for (const m of rows) byLevel.set(m.cb!, [...(byLevel.get(m.cb!) ?? []), m]);
  const groups = FORMS.test(name) ? [rows] : [...byLevel.values()];
  const out = groups.map((g): MonsterVersion => {
    // Of one level's rows, the whole fight: the most hitpoints (a shield or a clone has its own).
    const m = [...g].sort((a, b) => b.hp - a.hp)[0];
    const same = all.filter((x) => (x.v ?? '') === (m.v ?? ''));
    const key = `${m.n}${m.v ? `#${m.v}` : ''}${same.length > 1 ? `@${same.indexOf(m)}` : ''}`;
    return { key, label: LABELS[m.n.toLowerCase()]?.[m.cb!] ?? (m.v && NAMED.test(m.v)) ? (LABELS[m.n.toLowerCase()]?.[m.cb!] ?? m.v!) : `Level ${m.cb}`, level: m.cb!, monster: m };
  });
  // Two levels one name ("Quest" by its label only): the level tells them apart.
  const seen = new Map<string, number>();
  for (const v of out) seen.set(v.label, (seen.get(v.label) ?? 0) + 1);
  for (const v of out) if ((seen.get(v.label) ?? 0) > 1) v.label = `${v.label} (level ${v.level})`;
  return out.sort((a, b) => Number(isLater(a)) - Number(isLater(b)) || a.level - b.level);
}
