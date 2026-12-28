// Raids in a team: how each raid's hitpoints grow with the players in it, the share of the work that
// leaves each of them, and the Theatre's roles. Facts from the OSRS Wiki (each raid's page and its
// scaling), our own wording. PURE.

import type { Monster } from '../dps/engine';
import type { BossProfile, PresetPlan, ProfileRole, TeamScale } from './types';

const TOB_ENTRY = [0.25, 0.475, 0.675, 0.85, 1];
const OLM = /^great olm/i;

/** The monster as a team of `n` meets it. */
export function teamScaled(m: Monster, scale: TeamScale, n: number, variant?: string | null): Monster {
  const hp = (by: number): Monster => ({ ...m, hp: Math.max(1, Math.round(m.hp * by)) });
  // The gear data has the Theatre's numbers for five; three or fewer face the same.
  if (scale === 'tob') return hp(variant === 'entry' ? TOB_ENTRY[Math.min(5, Math.max(1, n)) - 1] : (Math.min(5, Math.max(3, n)) + 3) / 8);
  // The gear data has the Archive's numbers for one or two.
  if (scale === 'tfa') return hp(1 + 0.4363 * Math.max(0, n - 2));
  if (n <= 1 || scale === 'none') return m;
  // Two more at 90% of the solo hitpoints each, then 60%.
  if (scale === 'toa') return hp(1 + 0.9 * Math.min(2, n - 1) + 0.6 * Math.max(0, n - 3));
  const defence = Math.floor((m.lv[0] * (100 + Math.floor(Math.sqrt(n - 1)) + Math.floor(((n - 1) * 7) / 10))) / 100);
  return { ...hp(OLM.test(m.n) ? (n + 1) / 2 : 1 + Math.floor(n / 2)), lv: [defence, ...m.lv.slice(1)] as Monster['lv'] };
}

/** The team size used: the one picked when the raid offers it, else its usual one. Null: not a team fight. */
export const teamOf = (p: BossProfile, picked?: number | null): number | null => (p.team ? (p.team.sizes.includes(picked ?? 0) ? picked! : p.team.default) : null);

/** The roles a team of `n` has. */
export const rolesFor = (p: BossProfile, n: number | null, variant?: string | null): ProfileRole[] => (n == null ? [] : (p.roles ?? []).filter((r) => r.teams.includes(n) && (!r.variants || !variant || r.variants.includes(variant))));

/** The version fought: the one picked, else the usual one for a team of `n`. */
export const variantOf = (p: BossProfile, picked: string | null | undefined, n: number | null) => p.variants?.find((v) => v.key === picked) ?? (n === 1 ? p.variants?.find((v) => v.key === p.soloVariant) : undefined) ?? p.variants?.[0] ?? null;

/** The raid as one player of the team meets it: each phase's share of the work, and what their role adds. */
export function forTeam(p: BossProfile, n: number | null, roleKey?: string | null, variant?: string | null): BossProfile {
  if (n == null || (n === 1 && !roleKey)) return p;
  const role = rolesFor(p, n, variant).find((r) => r.key === roleKey) ?? null;
  const phases = p.phases.flatMap((ph) => {
    if (ph.role) return ph.role === role?.key ? [ph] : [];
    const doers = role?.split[ph.key];
    if (doers === undefined) return [{ ...ph, share: ph.share / n }];
    const with_ = doers[n] ?? 0;
    return with_ ? [{ ...ph, share: ph.share / with_, entries: 1 }] : [];
  });
  if (!role) return { ...p, phases };
  const plan = (x: PresetPlan): PresetPlan => ({ ...x, kitPieces: { ...x.kitPieces, ...role.kitPieces }, supplies: [...(role.supplies ?? []), ...x.supplies] });
  return {
    ...p,
    phases,
    ...(role.thralls != null ? { thralls: role.thralls } : {}),
    ...(role.cast ? { cast: role.cast } : {}),
    ...(role.magicAttack ? { magicAttack: role.magicAttack } : {}),
    presets: { learner: plan(p.presets.learner), experienced: plan(p.presets.experienced), max: plan(p.presets.max) },
    notes: [...(p.notes ?? []), ...(role.notes ?? [])],
  };
}
