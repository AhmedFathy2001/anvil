// The seeded boss profiles, by trip content key (lib/tripContent). A boss picked by hand on the
// trip card ("m:<monster key>") finds its profile by the monster's name (`monsters`).
import type { GearIndex } from '../../dps/summary';
import type { BossProfile } from '../types';
import { autoProfile } from './auto';
import { ARAXXOR, DUKE, LEVIATHAN, NEX, WHISPERER, YAMA } from './bosses';
import { COX } from './cox';
import { DOOM } from './doom';
import { MAGGOT_KING } from './maggotKing';
import { BARROWS, DKS } from './several';
import { TFA } from './tfa';
import { TOA } from './toa';
import { TOB } from './tob';
import { VORKATH } from './vorkath';
import { ZULRAH } from './zulrah';

export const PROFILES: Record<string, BossProfile> = {
  vorkath: VORKATH,
  zulrah: ZULRAH,
  toa: TOA,
  tob: TOB,
  cox: COX,
  tfa: TFA,
  doom: DOOM,
  nex: NEX,
  barrows: BARROWS,
  dks: DKS,
  araxxor: ARAXXOR,
  yama: YAMA,
  duke: DUKE,
  leviathan: LEVIATHAN,
  whisperer: WHISPERER,
  'maggot king': MAGGOT_KING,
};

/** "m:<monster key>" → the monster's name, lowercased. */
const monsterName = (key: string) => key.slice(2).split('#')[0].trim().toLowerCase();

/** The versions of a fight the card offers: a boss's contracts, a raid's modes, the quest or Awakened one, a mob's levels. */
export const fightVariants = (key: string, idx?: GearIndex): { key: string; label: string }[] => (profileFor(key, idx)?.variants ?? []).map(({ key: k, label }) => ({ key: k, label }));

/** The reviewed profile for a trip, else (with the gear data) one worked out for any monster picked by hand. */
export const profileFor = (key: string, idx?: Pick<GearIndex, 'monster' | 'monsters'>): BossProfile | null => {
  if (PROFILES[key]) return PROFILES[key];
  if (!key.startsWith('m:')) return null;
  const name = monsterName(key);
  const reviewed = PROFILES[name] ?? Object.values(PROFILES).find((p) => (p.monsters ?? []).some((m) => m.toLowerCase() === name));
  if (reviewed) return reviewed;
  const m = idx?.monster(key.slice(2));
  return m ? autoProfile(m, key.slice(2), idx) : null;
};
export { ARAXXOR, BARROWS, COX, DKS, DOOM, DUKE, LEVIATHAN, MAGGOT_KING, NEX, TFA, TOA, TOB, VORKATH, WHISPERER, YAMA, ZULRAH };
