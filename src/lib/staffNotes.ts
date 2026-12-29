// Anvil staff's own notes on a clan or a person (staff_notes, drizzle/0413), for /staff only.
//
// NEVER clan_audit_log: a clan's own staff read that log, whatever the row's type.

import { desc, eq } from 'drizzle-orm';

import { db } from '@/db';
import { hosts, players, staffNotes, users } from '@/db/schema';

export const STAFF_NOTE_MAX = 2000;

export type NoteTarget = { clanId: number } | { playerId: number };

export interface StaffNote {
  id: number;
  body: string;
  authorUserId: number | null;
  author: string | null;
  /** Epoch ms. */
  at: number;
}

export async function listStaffNotes(target: NoteTarget, limit = 100): Promise<StaffNote[]> {
  // clan-scope: platform staff reading about the one clan or person they opened.
  const rows = await db
    .select({ id: staffNotes.id, body: staffNotes.body, authorUserId: staffNotes.authorUserId, author: users.displayName, at: staffNotes.createdAt })
    .from(staffNotes)
    .leftJoin(users, eq(users.id, staffNotes.authorUserId))
    .where('clanId' in target ? eq(staffNotes.clanId, target.clanId) : eq(staffNotes.playerId, target.playerId))
    .orderBy(desc(staffNotes.id))
    .limit(limit);
  return rows.map((r) => ({ ...r, at: r.at.getTime() }));
}

export async function addStaffNote(target: NoteTarget, authorUserId: number, text: string): Promise<{ ok: true; id: number } | { ok: false; error: string; status: number }> {
  const body = text.trim();
  if (!body) return { ok: false, error: 'Write something first.', status: 400 };
  if (body.length > STAFF_NOTE_MAX) return { ok: false, error: `Keep a note under ${STAFF_NOTE_MAX.toLocaleString('en-GB')} characters.`, status: 400 };
  const found =
    'clanId' in target
      ? await db.query.hosts.findFirst({ where: eq(hosts.id, target.clanId), columns: { id: true } })
      : await db.query.players.findFirst({ where: eq(players.id, target.playerId), columns: { id: true } });
  if (!found) return { ok: false, error: 'Not found', status: 404 };
  const [row] = await db.insert(staffNotes).values({ ...target, authorUserId, body }).returning({ id: staffNotes.id });
  return { ok: true, id: row.id };
}

/** Its writer may delete a note; platform root may delete anyone's. */
export async function deleteStaffNote(id: number, actor: { userId: number; root: boolean }): Promise<'ok' | 'missing' | 'not-yours'> {
  const note = await db.query.staffNotes.findFirst({ where: eq(staffNotes.id, id), columns: { authorUserId: true } });
  if (!note) return 'missing';
  if (!actor.root && note.authorUserId !== actor.userId) return 'not-yours';
  await db.delete(staffNotes).where(eq(staffNotes.id, id));
  return 'ok';
}
