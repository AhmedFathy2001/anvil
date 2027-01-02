// The Tombs of Amascut raid level a character's pre-trip check assumes (lib/tripCheck scales the
// bosses by it), and the loadout plan picked per trip (lib/tripLoadout: Learner / Experienced / Max
// DPS). OWNER-ONLY like the items: kept on the character's own item-snapshot rows (container
// 'trip-prefs', no items), read and written for the account's own person only (callers check).

import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/db';
import { playerItemSnapshots } from '@/db/schema';

/** The container key (never one of CONTAINER_KINDS, 'state' or 'target'). */
export const TRIP_PREFS_ROW = 'trip-prefs';

/** What the check assumes until the player picks: an Expert raid. */
export const DEFAULT_RAID_LEVEL = 300;
/** The levels the card offers: Entry, Normal, Expert and up, in fives as the game counts them. */
export const RAID_LEVELS = [0, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600] as const;

/** A raid level from a request or a stored row, or null: a whole number 0–600 in steps of 5. */
export function cleanRaidLevel(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 600 && n % 5 === 0 ? n : null;
}

async function prefsOf(accountId: number): Promise<Record<string, unknown>> {
  // clan-scope: global -- a character's own trip prefs, read for its own person (callers check).
  const [row] = await db
    .select({ state: playerItemSnapshots.state })
    .from(playerItemSnapshots)
    .where(and(eq(playerItemSnapshots.accountId, accountId), eq(playerItemSnapshots.container, TRIP_PREFS_ROW)))
    .limit(1);
  return (row?.state as Record<string, unknown> | null) ?? {};
}

/** Merges `patch` into the prefs row (the raid level and each trip's plan live side by side). */
async function savePrefs(accountId: number, patch: Record<string, unknown>): Promise<void> {
  const at = new Date().toISOString();
  await db
    .insert(playerItemSnapshots)
    .values({ accountId, container: TRIP_PREFS_ROW, items: [], state: patch, readAt: at, updatedAt: at })
    .onConflictDoUpdate({
      target: [playerItemSnapshots.accountId, playerItemSnapshots.container],
      set: { state: sql`coalesce(${playerItemSnapshots.state}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`, readAt: at, updatedAt: at },
    });
}

export async function raidLevelFor(accountId: number): Promise<number> {
  return cleanRaidLevel((await prefsOf(accountId)).raidLevel) ?? DEFAULT_RAID_LEVEL;
}

export async function saveRaidLevel(accountId: number, raidLevel: number): Promise<void> {
  await savePrefs(accountId, { raidLevel });
}

/** A trip key as a prefs field: "plan:toa". */
const planKey = (contentKey: string) => `plan:${contentKey.slice(0, 40)}`;

/** The plan picked for this trip (unchecked: lib/tripLoadout cleanPlan reads it), or null. */
export async function tripPlanFor(accountId: number, contentKey: string): Promise<unknown> {
  return (await prefsOf(accountId))[planKey(contentKey)] ?? null;
}

export async function saveTripPlan(accountId: number, contentKey: string, plan: string): Promise<void> {
  await savePrefs(accountId, { [planKey(contentKey)]: plan });
}

/** A trip key as the prefs field of the setup picked in the panel's Setup dropdown: "setup:toa". */
const setupKey = (contentKey: string) => `setup:${contentKey.slice(0, 90)}`;

/** A clanmate's shared setup picked in the dropdown: "c:<setup id>" (checked against the clan on every read). */
export type ClanPick = `c:${number}`;
export type SetupPick = number | 'anvil' | ClanPick;
export const isClanPick = (v: unknown): v is ClanPick => typeof v === 'string' && /^c:[1-9]\d{0,9}$/.test(v);
export const clanPickId = (v: ClanPick): number => Number(v.slice(2));

/** The Setup dropdown's pick for this trip: a saved setup's id, 'anvil' (Anvil's loadout), a clan setup, or null (the default). */
export async function tripSetupPickFor(accountId: number, contentKey: string): Promise<SetupPick | null> {
  const v = (await prefsOf(accountId))[setupKey(contentKey)];
  return v === 'anvil' ? 'anvil' : isClanPick(v) ? v : typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
}

/** Remembers the dropdown's pick for the trip; null goes back to the trip's default setup. */
export async function saveTripSetupPick(accountId: number, contentKey: string, pick: SetupPick | null): Promise<void> {
  await savePrefs(accountId, { [setupKey(contentKey)]: pick });
}

/** A trip key as the prefs field of the Combat Achievement picked on the card: "ca:zulrah". */
const caKey = (contentKey: string) => `ca:${contentKey.slice(0, 40)}`;

/** The CA task id picked for this trip ("Going for a CA?"), or null (none). Checked against the rules by the caller. */
export async function tripCaFor(accountId: number, contentKey: string): Promise<number | null> {
  const v = (await prefsOf(accountId))[caKey(contentKey)];
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 100_000 ? v : null;
}

/** Remembers the CA picked for the trip; null goes back to none. */
export async function saveTripCa(accountId: number, contentKey: string, ca: number | null): Promise<void> {
  await savePrefs(accountId, { [caKey(contentKey)]: ca });
}

/**
 * "Avoid Defence XP": the loadout never uses a style that trains Defence (controlled or defensive
 * melee, longrange, defensive autocast). Per character, every trip: on by default at Defence 1
 * (a pure keeps its Defence), off otherwise.
 */
export const defaultAvoidDefXp = (defence: number | null | undefined): boolean => defence === 1;

/** The player's pick, or the default for their Defence level when they haven't picked. */
export async function avoidDefXpFor(accountId: number, defence: number | null | undefined): Promise<boolean> {
  const v = (await prefsOf(accountId)).avoidDefXp;
  return typeof v === 'boolean' ? v : defaultAvoidDefXp(defence);
}

export async function saveAvoidDefXp(accountId: number, on: boolean): Promise<void> {
  await savePrefs(accountId, { avoidDefXp: on });
}

/** What the card's own switches say about one fight: on a Slayer task or not, its version (a Yama contract, the Awakened one), where, and with a cannon or not. Null: not picked. */
export interface FightPick {
  onTask: boolean | null;
  variant: string | null;
  spot: string | null;
  cannon: boolean | null;
  /** A raid's team size, and the player's role in it. */
  team: number | null;
  role: string | null;
  /** Cheap gear in the Wilderness past what a death leaves you. */
  lowRisk: boolean | null;
  /** Living off the raid's own supplies: a few potions packed, the rest gear. */
  fewSupplies: boolean | null;
}
export const NO_FIGHT_PICK: FightPick = { onTask: null, variant: null, spot: null, cannon: null, team: null, role: null, lowRisk: null, fewSupplies: null };

export async function fightPickFor(accountId: number, contentKey: string): Promise<FightPick> {
  const v = (await prefsOf(accountId))[`fight:${contentKey.slice(0, 80)}`] as Partial<FightPick> | undefined;
  return { onTask: typeof v?.onTask === 'boolean' ? v.onTask : null, variant: typeof v?.variant === 'string' ? v.variant : null, spot: typeof v?.spot === 'string' ? v.spot : null, cannon: typeof v?.cannon === 'boolean' ? v.cannon : null, team: typeof v?.team === 'number' && Number.isInteger(v.team) ? v.team : null, role: typeof v?.role === 'string' ? v.role : null, lowRisk: typeof v?.lowRisk === 'boolean' ? v.lowRisk : null, fewSupplies: typeof v?.fewSupplies === 'boolean' ? v.fewSupplies : null };
}

export async function saveFightPick(accountId: number, contentKey: string, patch: Partial<FightPick>): Promise<void> {
  await savePrefs(accountId, { [`fight:${contentKey.slice(0, 80)}`]: { ...(await fightPickFor(accountId, contentKey)), ...patch } });
}
