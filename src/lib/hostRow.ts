// A host together with its clan half (db/schema `hosts` and `clans`), for code that needs both: billing
// (the plan is the host's, the clan fund that may pay for it is the clan's), settings and verification.
// Code that only needs a name, an address or a plan reads `hosts` and leaves this alone.

import { eq, getTableColumns, type SQL } from 'drizzle-orm';

import { db } from '@/db';
import { clans, hosts } from '@/db/schema';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

type ClanHalf = Omit<typeof clans.$inferSelect, 'id'>;
export type HostRow = typeof hosts.$inferSelect & ClanHalf;
export type HostPatch = Partial<Omit<typeof hosts.$inferInsert, 'id'> & Omit<typeof clans.$inferInsert, 'id'>>;

/** What a host that is not a clan has in the clan half: nothing. */
const NOT_A_CLAN: ClanHalf = {
  inGameName: null,
  ingameNameVerifiedAt: null,
  ingameNameClaimedByAccountId: null,
  recruiting: false,
  openToChallenges: false,
  requirements: {},
  welcomeTypes: [],
  joinQuestions: [],
  fundPlan: null,
  fundFunded: false,
  fundShortSince: null,
  fundClosingAt: null,
  fundRef: null,
};

const HOST_KEYS = new Set(Object.keys(getTableColumns(hosts)).filter((k) => k !== 'id'));
const CLAN_KEYS = new Set(Object.keys(getTableColumns(clans)).filter((k) => k !== 'id'));

/** Every matching host with its clan half. `where` may name columns of either table. */
export async function findHosts(where: SQL | undefined, on: Executor = db, limit?: number): Promise<HostRow[]> {
  // clan-scope: global -- the caller's WHERE says which.
  const q = on.select({ host: hosts, clan: clans }).from(hosts).leftJoin(clans, eq(clans.id, hosts.id)).where(where);
  const rows = await (limit ? q.limit(limit) : q);
  return rows.map(({ host, clan }) => ({ ...NOT_A_CLAN, ...clan, ...host }));
}

export async function findHost(where: SQL | undefined, on: Executor = db): Promise<HostRow | undefined> {
  return (await findHosts(where, on, 1))[0];
}

/**
 * Write a host's columns and its clan half together, each to its own table, in one transaction. The
 * clan half of a host that is not a clan has nowhere to go and is dropped (billing clears the fund's
 * flags whoever is paying). A key neither table has throws: a silent miss here is a lost plan.
 */
export async function updateHost(id: number, patch: HostPatch, on: Executor = db): Promise<void> {
  const host: Record<string, unknown> = {};
  const clan: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (HOST_KEYS.has(k)) host[k] = v;
    else if (CLAN_KEYS.has(k)) clan[k] = v;
    else throw new Error(`updateHost: no such column ${k}`);
  }
  const write = async (tx: Executor) => {
    if (Object.keys(host).length) await tx.update(hosts).set(host).where(eq(hosts.id, id));
    if (Object.keys(clan).length) await tx.update(clans).set(clan).where(eq(clans.id, id));
  };
  if (on === db && Object.keys(host).length && Object.keys(clan).length) await db.transaction(write);
  else await write(on);
}
