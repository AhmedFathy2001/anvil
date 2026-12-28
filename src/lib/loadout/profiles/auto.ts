// The profile of any monster that has no reviewed one: one target, whichever style the player's own
// gear kills it fastest with, and what its wiki facts say to bring (an antifire, an anti-venom). PURE.
//
// Nothing here is written per boss. A fight with a mechanic the numbers can't see (a shield, a second
// target, a phase that wants another style) needs a reviewed profile beside this file.

import type { Monster } from '../../dps/engine';
import type { GearIndex } from '../../dps/summary';
import { pileAt, spotsOf } from '../groups';
import { isLater, versionsOf } from '../versions';
import { WAY_TEAMS, waysOf } from '../ways';
import type { BossProfile, Style, SupplyLine } from '../types';

/** What melee can't stand next to. Immunities are lib/dps/targets', flying is the engine's. */
const OUT_OF_REACH = /^(zulrah|kraken|cave kraken)$/i;

const PLAIN: Record<string, Style> = { melee: 'melee', stab: 'melee', slash: 'melee', crush: 'melee', ranged: 'ranged', magic: 'magic', magical: 'magic' };

/** Its everyday attacks: each style's biggest hit. Specials, dragonfire and one-offs are left out. */
function everyday(m: Monster): Map<Style, number> {
  const out = new Map<Style, number>();
  if (!m.atk) return out;
  const styles = [...new Set(m.atk.st.map((s) => PLAIN[s]).filter((s): s is Style => !!s))];
  for (const [hit, label] of m.atk.mh) {
    const kinds = label ? label.split(/[;,/]/).map((x) => PLAIN[x.trim()]) : styles;
    for (const k of kinds) if (k) out.set(k, Math.max(out.get(k) ?? 0, hit));
  }
  return out;
}

/** How often a hit lands past the player's armour, and what still gets through on the right prayer. */
const LANDS = 0.6;
const THROUGH_PRAYER = 0.1;

/**
 * ROUGH hitpoints lost a second: its attacks at half their max, the hardest style prayed against. Null
 * when the wiki doesn't say how it attacks. An estimate for how long the food lasts, never for damage dealt.
 */
export function incomingPerSecond(m: Monster): number | null {
  const hits = [...everyday(m).values()].sort((a, b) => b - a);
  if (!m.atk || !hits.length) return null;
  const mean = hits.reduce((n, h, i) => n + (h / 2) * LANDS * (i === 0 ? THROUGH_PRAYER : 1), 0) / hits.length;
  return mean / (m.atk.sp * 0.6);
}

/** The mean of a hit that gets past the prayer up (its second hardest style); 0 when prayer blocks all it does. */
export function hitPastPrayer(m: Monster): number {
  const hits = [...everyday(m).values()].sort((a, b) => b - a);
  return (hits[1] ?? 0) / 2;
}

export const monsterKey = (m: Pick<Monster, 'n' | 'v'>) => (m.v ? `${m.n}#${m.v}` : m.n);

export function autoProfile(m: Monster, key = monsterKey(m), idx?: Pick<GearIndex, 'monsters'>): BossProfile {
  const allowed: Style[] = OUT_OF_REACH.test(m.n) ? ['ranged', 'magic'] : ['melee', 'ranged', 'magic'];
  const fire = !!m.atk && (m.atk.st.includes('dragonfire') || m.atk.mh.some(([, l]) => l.startsWith('dragonfire')));
  // Boosts, prayer, food, the spec weapon and the spellbook are lib/loadout/upkeep's.
  const supplies: SupplyLine[] = [
    ...(fire ? [{ kind: 'antifire' as const, count: 1 }] : []),
    ...(m.psn === 'venom' ? [{ kind: 'antivenom' as const, count: 1 }] : m.psn === 'poison' ? [{ kind: 'antipoison' as const, count: 1 }] : []),
  ];
  const versions = idx ? versionsOf(idx, m.n) : [];
  // The version asked for first ("Vardorvis#Awakened"): the first is the default.
  const same = versions.find((v) => v.level === m.cb);
  // Nothing asked for: the level that stands about in the biggest pile, else the gear data's first.
  const pile = (v: (typeof versions)[number]) => Math.max(1, ...spotsOf(m.n, v.level).filter((s) => !s.wild).map(pileAt));
  const plain = versions.filter((v) => !isLater(v));
  const most = Math.max(1, ...plain.map(pile));
  const first = key.includes('#') ? same : most > 1 && !(same && pile(same) === most) ? plain.find((v) => pile(v) === most) : same && !isLater(same) ? same : undefined;
  const ordered = first ? [first, ...versions.filter((v) => v !== first)] : versions;
  const main = ordered[0]?.key ?? key;
  const ways = waysOf(m.n);
  return {
    key: `m:${key}`,
    name: m.n,
    sources: [`https://oldschool.runescape.wiki/w/${encodeURIComponent(m.n.replace(/ /g, '_'))}`],
    auto: true,
    phases: [{ key: 'main', name: m.n, monster: main, share: 1, allowed, use: ['main'] }],
    ...(ordered.length > 1 ? { variants: ordered.map((v) => ({ key: v.key, label: v.label, monsters: { main: v.key } })) } : {}),
    spots: spotsOf(m.n),
    main: allowed,
    ...(ways.length ? { ways, roles: ways, team: { default: 1, sizes: WAY_TEAMS, scale: 'none' as const } } : {}),
    jobs: [{ key: 'main', label: 'Main', style: 'main' }],
    rules: [
      ...(fire ? [{ kind: 'antifire' as const, level: 'any' as const, shield: 'optional' as const }] : []),
      ...(m.psn === 'venom' ? [{ kind: 'antivenom' as const, coveredBy: ['^serpentine helm', '^tanzanite helm', '^magma helm'] }] : []),
    ],
    boosts: { melee: 'super_combat', ranged: 'ranging', magic: 'magic' },
    presets: {
      learner: { switchBudget: 1, specs: 0, supplies },
      experienced: { switchBudget: 2, specs: 0, supplies },
      max: { switchBudget: 2, specs: 0, supplies },
    },
  };
}
