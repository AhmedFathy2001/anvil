// Hosts for a test, clan half included. `hosts` and `clans` are two tables (src/lib/hostRow); a test that
// wants "a clan with this in-game name" writes both here in one go.
//
// Imports are lazy: src/db reads DATABASE_URL when it loads, and useTestDatabase must have set it first.
import type { HostPatch, HostRow } from '../../src/lib/hostRow.ts';

type HostValues = HostPatch & { slug: string; name: string };

/** Make hosts (clans, unless `kind` says otherwise) and return each with its clan half. */
export async function addHosts(values: HostValues | HostValues[]): Promise<HostRow[]> {
  const { db } = await import('../../src/db/index.ts');
  const { hosts } = await import('../../src/db/schema.ts');
  const { getTableColumns, eq } = await import('drizzle-orm');
  const { findHost, updateHost } = await import('../../src/lib/hostRow.ts');
  const shared = new Set(Object.keys(getTableColumns(hosts)));
  const out: HostRow[] = [];
  for (const v of Array.isArray(values) ? values : [values]) {
    const pick = (mine: boolean) => Object.fromEntries(Object.entries(v).filter(([k]) => shared.has(k) === mine));
    const [row] = await db.insert(hosts).values(pick(true) as typeof hosts.$inferInsert).returning({ id: hosts.id });
    await updateHost(row.id, pick(false));
    out.push((await findHost(eq(hosts.id, row.id)))!);
  }
  return out;
}

/** The host with its clan half. */
export async function hostRow(id: number): Promise<HostRow> {
  const { hosts } = await import('../../src/db/schema.ts');
  const { eq } = await import('drizzle-orm');
  const { findHost } = await import('../../src/lib/hostRow.ts');
  const row = await findHost(eq(hosts.id, id));
  if (!row) throw new Error(`no host ${id}`);
  return row;
}

/** Change a host, clan half included. */
export async function setHost(id: number, patch: HostPatch): Promise<void> {
  const { updateHost } = await import('../../src/lib/hostRow.ts');
  await updateHost(id, patch);
}
