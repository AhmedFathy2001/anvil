// The pre-trip check's setup from the loadout engine (lib/loadout), for a trip with a boss profile
// (the raids, Doom, Vorkath, Zulrah, the bosses in lib/loadout/profiles): the player's bank and a
// plan (Learner / Experienced / Max DPS) → a setup the check reads like a guide's: the worn loadout
// on the doll, the switches and supplies laid out as the 28-slot inventory, the rune pouch and
// spellbook. Trips without a profile keep the calc. PURE.
//
// The card's lines: the attack style for each part of the fight (worked out from the gear), each
// switch's job and what fills it (and the better item it stands in for), the spec order, what is
// missing and why a part of the fight uses another style.
//
// Static and pre-trip only: which kit a phase uses is said once, before the trip, never followed live.

import type { GearIndex } from './dps/summary';
import type { GearSetup, InvItem } from './guideTiers';
import { caChangeLine, caName, caRule } from './loadout/caRules';
import { SLAYER_HELM, buildLoadout } from './loadout/engine';
import { spotsOf } from './loadout/groups';
import { profileFor } from './loadout/profiles';
import { partsPrice } from './loadout/risk';
import { rolesFor, teamOf, variantOf } from './loadout/team';
import slayerMonsters from '@/data/slayerMonsters.json';
import type { Loadout, OwnedSupply, Preset } from './loadout/types';
import { RUNE, type TripCheck, type TripRow } from './tripCheck';
import type { TripState } from './tripState';

export const PLAN_PRESETS: readonly { key: Preset; label: string; blurb: string }[] = [
  { key: 'learner', label: 'Learner', blurb: 'One weapon per style, your armour stays on. Fewer clicks between hits, more food for mistakes.' },
  { key: 'experienced', label: 'Experienced', blurb: 'The weapons, the spec and the pieces that pay for their slot. The default for a clean kill.' },
  { key: 'max', label: 'Max DPS', blurb: 'Armour swaps for each style. The fastest kills if you can swap and dodge at once.' },
];
export const DEFAULT_PLAN: Preset = 'experienced';
export const cleanPlan = (v: unknown): Preset | null => (PLAN_PRESETS.some((p) => p.key === v) ? (v as Preset) : null);

/** A chooser on the card: what it is called, its options and the one in use. */
export interface FightChoice {
  label: string;
  options: { key: string; label: string }[];
  sel: string;
}

/** What the card shows about the plan: the chooser and a few static lines. */
export interface TripPlan {
  preset: Preset;
  presets: { key: Preset; label: string }[];
  blurb: string;
  /** Hard rules the loadout breaks (no ranged weapon for the Wardens…): failing rows. */
  unmet: string[];
  /** Static lines: the kit each part of the fight uses, switch and supply slots, warnings. */
  info: string[];
  /** A fight of many parts in one line a weapon; `info` is then the detail behind it. */
  brief?: string[];
}

export interface TripLoadoutInput {
  contentKey: string;
  preset: Preset | null;
  idx: GearIndex;
  worn: readonly InvItem[];
  inventory: readonly InvItem[];
  bank: readonly InvItem[];
  lootingBag?: readonly InvItem[];
  state: TripState | null;
  levels: Record<string, number> | null;
  raidLevel: number | null;
  nameOf: (id: number) => string;
  /** What holding an id counts as (its forms and upgrades). */
  holds: (id: number) => number[];
  /** A game id for a supply named but not held ("Saradomin brew(4)"), for its picture. */
  idOfName?: (name: string) => number | null;
  isRunePouch: (id: number) => boolean;
  /** A Combat Achievement picked on the card (lib/loadout/caRules): its limits applied. */
  ca?: number | null;
  /** The card's "Avoid Defence XP" (lib/tripRaidLevel): no style that trains Defence. Unset: on at Defence 1. */
  avoidDefenceXp?: boolean | null;
  /** The card's "On a Slayer task". Unset: on when the player owns a Slayer helm and it can be a task. */
  onTask?: boolean | null;
  /** The fight's version picked on the card (a Yama contract). */
  variant?: string | null;
  /** A raid's team size and the player's role in it, as picked on the card. */
  team?: number | null;
  role?: string | null;
  /** Where it is fought, by the place's name; unset, the best one. */
  spot?: string | null;
  /** An item's price in gp (lib/itemPrices); unset, a Wilderness trip can't tell what a death costs. */
  priceOf?: (id: number) => number | null;
  /** The card's "Low risk" in the Wilderness. Unset: on. */
  lowRisk?: boolean | null;
  /** The card's "Few supplies" in a raid that gives its own. Unset: off. */
  fewSupplies?: boolean | null;
  /** The card's "Bring the cannon". Unset: when it pays. */
  cannon?: boolean | null;
  /** "Rebuild around my picks": what the player fixed, by worn slot and packed item. */
  keep?: { worn: Record<string, number>; packed: number[] } | null;
}

/** Every monster a Slayer task can ask for. */
const ASSIGNED = new Set((slayerMonsters as { categories: { monsters: { name: string }[] }[] }).categories.flatMap((c) => c.monsters.map((m) => m.name.toLowerCase())));
/** Combination runes as the pouch holds them. */
const COMBO_RUNE: Record<string, number> = { mist: 4695, dust: 4696, smoke: 4697, mud: 4698, lava: 4699, steam: 4694, aether: 30843 };

const BOOKS = { standard: 0, ancient: 1, lunar: 2, arceuus: 3 } as const;
const KIT_LABEL: Record<string, string> = { melee: 'Melee', ranged: 'Ranged', magic: 'Magic' };
/** A plain rune pouch, drawn when none is owned. */
const RUNE_POUCH = 12791;

/** Whether the engine works the trip out: a reviewed profile, or any monster picked by hand (one the gear data lacks falls back to the calc). */
export const hasProfile = (contentKey: string): boolean => contentKey.startsWith('m:') || !!profileFor(contentKey);

const ATTACK_TYPE: Record<string, string> = { stab: 'stab', slash: 'slash', crush: 'crush' };

/** The engine's loadout for the player's bank, as a setup the check reads; null without a profile. */
export function loadoutFor(inp: TripLoadoutInput): { setup: GearSetup; plan: TripPlan; loadout: Loadout; sourceLine: string; caLine: string | null; task: { on: boolean } | null; versions: FightChoice | null; places: FightChoice | null; teams: FightChoice | null; roles: FightChoice | null; cannon: { on: boolean } | null; risk: { on: boolean } | null; few: { on: boolean } | null } | null {
  const profile = profileFor(inp.contentKey, inp.idx);
  if (!profile) return null;
  const preset = inp.preset ?? DEFAULT_PLAN;
  const held = [...inp.worn, ...inp.inventory, ...inp.bank, ...(inp.lootingBag ?? [])];
  // Gear by the id the gear data knows it as (an uncharged Shadow is the Shadow; a kit counts as the piece).
  const known = (id: number) => (inp.idx.item(id) ? id : (inp.holds(id).find((x) => inp.idx.item(x)) ?? null));
  // The arrows in a Dizana's quiver are in no container: the plugin reads them (state.quiver). They are
  // the player's wherever the quiver is, so the loadout picks them like any ammo owned.
  const isQuiver = (id: number) => [inp.nameOf(id), ...inp.holds(id).map((x) => inp.idx.item(x)?.n ?? '')].some((n) => /dizana's quiver/i.test(n));
  const quiverAmmo = inp.state?.quiver && held.some((it) => isQuiver(it.id)) ? known(inp.state.quiver.id) : null;
  const owned = [...new Set([...held.map((it) => known(it.id)), quiverAmmo].filter((x): x is number => x != null))];
  const supplies = new Map<number, OwnedSupply>();
  for (const it of held) {
    if (inp.idx.item(it.id)) continue;
    const s = supplies.get(it.id);
    if (s) s.q += Math.max(1, it.q ?? 1);
    else supplies.set(it.id, { id: it.id, name: inp.nameOf(it.id), q: Math.max(1, it.q ?? 1) });
  }
  const lv = (k: string, d = 80) => (typeof inp.levels?.[k] === 'number' ? inp.levels[k] : d);
  const rule = caRule(profile.key, inp.ca);
  const levels = { attack: lv('attack'), strength: lv('strength'), defence: lv('defence'), ranged: lv('ranged'), magic: lv('magic'), prayer: lv('prayer'), hitpoints: lv('hitpoints', 99), agility: lv('agility', 70) };
  // On a task unless told otherwise, for those with the helm: most of these are only worth it on one.
  const names = [profile.name, ...(profile.monsters ?? [])].map((n) => n.toLowerCase());
  const task = names.some((n) => ASSIGNED.has(n)) && owned.some((id) => SLAYER_HELM.test(inp.idx.item(id)?.n ?? '')) ? { on: inp.onTask ?? true } : null;
  const variants = profile.variants ?? [];
  const picked = variants.find((v) => v.key === inp.variant)?.key;
  const avoidDefenceXp = inp.avoidDefenceXp ?? levels.defence <= 1;
  // A form without a price of its own (charged, a recolour) is worth what it is made of.
  const priceNamed = (name: string) => {
    const id = inp.idOfName?.(name);
    return id != null ? inp.priceOf!(id) : null;
  };
  const priceOf = (id: number): number | null => inp.priceOf!(id) ?? (Math.max(0, ...inp.holds(id).map((x) => inp.priceOf!(x) ?? 0)) || partsPrice(inp.idx.item(id)?.n ?? inp.nameOf(id), priceNamed));
  const run = (withCa: boolean) =>
    buildLoadout({
      profile,
      preset: withCa && rule?.preset ? rule.preset : preset,
      idx: inp.idx,
      player: {
        levels,
        avoidDefenceXp,
        onTask: !!task?.on,
        noCannon: inp.cannon === false,
        ...(inp.priceOf ? { priceOf } : {}),
        anyRisk: inp.lowRisk === false,
        fewSupplies: inp.fewSupplies === true,
        // The plugin reads Rigour and Augury; Piety is a quest's, so the level decides it.
        ...(inp.state?.pray ? { prayers: [...inp.state.pray, 'piety'] } : {}),
        owned,
        supplies: [...supplies.values()],
        ...(inp.keep ? { keep: { worn: Object.fromEntries(Object.entries(inp.keep.worn).map(([s, id]) => [s, known(id) ?? id])), packed: inp.keep.packed.map((id) => known(id) ?? id) } } : {}),
        ...(withCa && rule?.constraints ? { constraints: rule.constraints } : {}),
        mode: { ...(inp.raidLevel != null ? { raidLevel: inp.raidLevel } : {}), ...(withCa && rule?.variant ? { variant: rule.variant } : picked ? { variant: picked } : {}), ...(inp.spot ? { spot: inp.spot } : {}), ...(withCa && rule?.team ? { team: rule.team } : inp.team ? { team: inp.team } : {}), ...(inp.role ? { role: inp.role } : {}) },
      },
    });
  // With a CA picked, the loadout without it too: the card says in one line what the CA changed.
  const loadout = run(!!rule);
  const caLine = rule ? caChangeLine(caName(rule.id) ?? 'This task', run(false), loadout, inp.nameOf) : null;
  const pouchId = held.find((it) => inp.isRunePouch(it.id))?.id ?? RUNE_POUCH;
  // The engine's order (switches, spec, pouch, supplies), with the room kept for the raid's own
  // supplies left as empty slots at the end.
  const packed: InvItem[] = [];
  for (const s of loadout.inventory) {
    if (!s || s.kind === 'reserved') continue;
    const id = s.kind === 'pouch' ? pouchId : (s.id ?? inp.idOfName?.(s.name) ?? null);
    if (id != null) packed.push({ id });
  }
  const inventory: (InvItem | null)[] = Array.from({ length: 28 }, (_, i) => packed[i] ?? null);
  const gear: Record<string, number> = {};
  for (const [slot, id] of Object.entries(loadout.worn)) if (typeof id === 'number') gear[slot] = id;
  const runePouch: InvItem[] = (loadout.runePouch ?? []).map((r): number | undefined => ({ ...COMBO_RUNE, ...RUNE } as Record<string, number>)[r.rune.toLowerCase()]).filter((x): x is number => x != null).map((id) => ({ id }));
  const casts = [...new Set([...loadout.spells, ...(loadout.casts ?? [])])];
  const setup: GearSetup = {
    tier: 'advanced',
    name: `${PLAN_PRESETS.find((p) => p.key === preset)!.label} ${profile.name}`,
    style: 0,
    stats: { attack: lv('attack'), strength: lv('strength'), ranged: lv('ranged'), magic: lv('magic') },
    gear,
    inventory,
    ...(runePouch.length ? { runePouch } : {}),
    ...(casts.length ? { spells: casts, spellbook: BOOKS[loadout.spellbook] } : {}),
    ...(task?.on ? { onTask: true } : {}),
    ...(loadout.quiverAmmo != null ? { quiver: loadout.quiverAmmo } : {}),
  };
  const n = teamOf(profile, rule?.team ?? inp.team);
  const sel = variantOf(profile, rule?.variant ?? picked, n)?.key;
  const versions = sel != null && variants.length > 1 ? { label: profile.key === 'yama' ? 'Contract' : profile.key === 'tfa' ? 'Route' : ['tob', 'cox'].includes(profile.key) ? 'Mode' : 'Version', options: variants.map((v) => ({ key: v.key, label: v.label })), sel } : null;
  // Only where the place changes the setup: somewhere multi-combat, or with room for a cannon.
  const level = inp.idx.monster(variants.find((v) => v.key === sel)?.monsters.main ?? '')?.cb;
  const places = profile.spots?.length ? spotsOf(profile.name, level) : [];
  const spots = loadout.spot && places.length > 1 && places.some((s) => s.multi || s.cannon) ? { label: 'Where', options: places.map((s) => ({ key: s.key, label: s.multi ? `${s.key} (multi-combat)` : s.key })), sel: loadout.spot.key } : null;
  const teams = n != null ? { label: 'Team size', options: profile.team!.sizes.map((x) => ({ key: String(x), label: x === 1 ? 'Solo' : `${x} players` })), sel: String(n) } : null;
  const offered = rolesFor(profile, n, sel);
  // A boss's ways to fight it: worked out, or the player's own. A team's parts are nobody's to work out.
  const ways = profile.ways?.length ? offered : null;
  const parts = ways?.some((r) => r.key === 'tank');
  const any = parts ? [] : [{ key: 'any', label: ways ? 'Fastest with your gear' : 'A bit of everything' }];
  const roles = offered.length > (ways ? 1 : 0) ? { label: ways && !parts ? 'How you fight it' : 'Your role', options: [...any, ...offered.map((r) => ({ key: r.key, label: r.label }))], sel: offered.find((r) => r.key === inp.role)?.key ?? (parts ? offered[0].key : 'any') } : null;
  return { setup, plan: planOf(loadout, preset, inp.nameOf), loadout, caLine, task, versions, places: spots, teams, roles, cannon: loadout.cannon == null ? null : { on: loadout.cannon }, risk: loadout.lowRisk == null ? null : { on: loadout.lowRisk }, few: profile.raidSupplies && preset !== 'learner' && !rule?.constraints?.ownSupplies ? { on: inp.fewSupplies === true } : null, sourceLine: `Worked out from your bank for ${profile.name}: the ${PLAN_PRESETS.find((p) => p.key === loadout.preset)!.label} plan${rule ? ` with ${caName(rule.id)}` : ''}` };
}

/** Past this many parts the card shows a line a weapon and folds the rest. */
const MANY_PARTS = 4;

/** "Osmumten's fang: Ba-Ba, Kephri, Wardens P3": "(enraged)" and the like only where another weapon does the other half. */
function briefOf(byWeapon: Map<string, string[]>): string[] {
  const bare = (n: string) => n.replace(/\s*\([^)]*\)$/, '');
  const users = new Map<string, Set<string>>();
  for (const [w, names] of byWeapon) for (const n of names) users.set(bare(n), (users.get(bare(n)) ?? new Set()).add(w));
  return [...byWeapon].map(([w, names]) => `${w}: ${[...new Set(names.map((n) => (users.get(bare(n))!.size > 1 ? n : bare(n))))].join(', ')}`);
}

/**
 * The plan's static lines: the attack style per part of the fight, each switch's job, the specs, what
 * is missing, the slots, the engine's warnings. Plain sentences, no dot separators.
 */
export function planOf(l: Loadout, preset: Preset, nameOf: (id: number) => string = (id) => `Item ${id}`): TripPlan {
  const pick = (j: { id: number; name: string }) => nameOf(j.id) || j.name;
  // The gear data's name → the name of the item the player holds ("Osmumten's fang (or)").
  const held = new Map<string, string>();
  for (const j of l.jobs ?? []) if (j.pick) held.set(j.pick.name, pick(j.pick));
  // "Tekton: Scythe of vitur on crush (Jab)": phases with one weapon and stance share a line.
  const byStance = new Map<string, string[]>();
  const phaseWhy: string[] = [];
  const byWeapon = new Map<string, string[]>();
  for (const p of l.phases) {
    if (!p.kit) continue;
    let how: string;
    if (p.stance) {
      const w = held.get(p.stance.weapon) ?? p.stance.weapon;
      how = ATTACK_TYPE[p.stance.type] ? `${w} on ${p.stance.type} (${p.stance.name})` : `${w} (${p.stance.name})`;
    } else how = p.kit.startsWith('cast:') ? p.kit.slice(5) : (KIT_LABEL[p.kit] ?? p.kit);
    if (p.kit.startsWith('cast:')) how = `${how}, ${p.kit.slice(5)}`;
    if (p.pile) how = `${how}, hitting about ${Math.round(p.pile)} at once`;
    const arm = p.stance ? (held.get(p.stance.weapon) ?? p.stance.weapon) : how;
    byWeapon.set(arm, [...(byWeapon.get(arm) ?? []), p.name]);
    byStance.set(how, [...(byStance.get(how) ?? []), p.name]);
    if (p.why) phaseWhy.push(`${p.name}: ${p.why}`);
  }
  const stances = [...byStance].map(([how, names]) => `${names.join(', ')}: ${how}`);
  // Each switch by its job: what fills it, and the better item it stands in for.
  const jobs: string[] = [];
  const usedJobs = new Set(l.phases.map((p) => p.job));
  for (const j of l.jobs ?? []) {
    if (j.key === 'main' || !j.pick || j.byWorn) continue;
    // A job no part of the fight ended up using (the Shadow when the bow is faster) says nothing,
    // unless it packs something (a piece swap, a punish weapon used by hand).
    if (!usedJobs.has(j.key) && !l.switches.some((s) => s.job === j.key)) continue;
    // The same weapon doing a second job (the Shadow on the Mystics too): the stance lines say it.
    if (!j.pieces.length && !j.stepDown && (l.jobs ?? []).some((o) => o !== j && o.pick?.id === j.pick!.id && (l.jobs ?? []).indexOf(o) < (l.jobs ?? []).indexOf(j))) continue;
    const pieces = j.pieces.length ? ` and ${j.pieces.length} piece${j.pieces.length === 1 ? '' : 's'}` : '';
    jobs.push(`${j.label}: ${pick(j.pick)}${pieces}${j.stepDown ? ` (best is ${j.stepDown})` : ''}`);
  }
  const main = (l.jobs ?? []).find((j) => j.key === 'main');
  if (main?.stepDown && main.pick) jobs.unshift(`${main.label}: ${pick(main.pick)} (best is ${main.stepDown})`);
  const blocked = (l.jobs ?? []).filter((j) => j.blocked).map((j) => j.blocked!);
  const specs = l.specs.length ? [`Spec: ${l.specs.map((s) => `${nameOf(s.id) || s.name}${s.stepDown ? ` (best is ${s.stepDown})` : ''}`).join(', then ')}`] : [];
  const switches = l.inventory.filter((s) => s?.kind === 'switch' || s?.kind === 'spec').length;
  const supplies = l.inventory.filter((s) => s?.kind === 'supply').length;
  const reserved = l.inventory.filter((s) => s?.kind === 'reserved').length;
  return {
    preset,
    presets: PLAN_PRESETS.map((p) => ({ key: p.key, label: p.label })),
    blurb: PLAN_PRESETS.find((p) => p.key === preset)!.blurb,
    unmet: l.requirementsUnmet.map((u) => u.message),
    ...(l.phases.length > MANY_PARTS ? { brief: briefOf(byWeapon) } : {}),
    info: [
      ...(l.spot && (l.cannon || l.phases.some((p) => p.pile)) ? [`Where: ${l.spot.key}${l.cannon ? ', with your cannon' : ''}`] : []),
      ...stances,
      ...phaseWhy,
      ...jobs,
      ...specs,
      ...blocked,
      // Past a trip's worth of kills the food isn't what ends it, and the number says nothing.
      ...(l.killsPerTrip && l.killsPerTrip <= 20 ? [`Estimate: supplies for about ${l.killsPerTrip} kill${l.killsPerTrip === 1 ? '' : 's'}`] : []),
      // A missing gate is a failing row already.
      ...(l.notes ?? []).filter((n) => !l.requirementsUnmet.some((u) => u.message === n)),
      `${switches} switch slot${switches === 1 ? '' : 's'}, ${supplies} for supplies${reserved ? `, ${reserved} free for the raid's supplies` : ''}`,
      // "assumed" only matters when the bank is unknown, which a check never is.
      ...l.warnings.filter((w) => !/^Supplies not known/.test(w)),
    ],
  };
}

/** The check with the plan's broken rules as failing rows and its lines as info. */
export function withPlan(check: TripCheck, plan: TripPlan): TripCheck {
  const rows: TripRow[] = plan.unmet.map((line) => ({ group: 'gear', ok: false, line }));
  // The check's own "N switch slots packed, M free" counts what is packed now: the plan's line says it.
  return { ...check, rows: [...check.rows, ...rows], info: [...(plan.brief ?? plan.info), ...check.info.filter((l) => !/^\d+ switch slots? packed/.test(l))], ...(plan.brief ? { more: plan.info } : {}) };
}
