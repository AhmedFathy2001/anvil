// Clearing a tile's credits in one go: every credit on the tile (all teams, or one), or all but the
// ones picked to keep. The rules and words are lib/tileCreditClearRules; who may is the route's call.
//
// THE SAME RECOUNT AS ONE REMOVAL. After the rows go, each team's completion on the tile is worked out
// again by lib/submissions syncDropTileCompletion, exactly as lib/submissionRemoval does for a single
// credit: a completion its credits no longer hold is removed (and a bounty tile reopened, a combo
// re-checked), points and standings follow from the completions, and the database triggers tell the
// listening plugins. A manual or competitive tile's completion is left as it is, as there.
//
// NOTHING IS LOST. Submissions have no soft delete, so before anything is deleted the removed rows
// (submissions, their extra attachments, and the tile's completions as they stood) are written, as
// JSON, into the clan audit row that records the clear (event type 'tile_credits_cleared',
// old_value). The audit page never sends old_value to the browser (lib/auditView), so a big backup
// costs a read, not a page. Recovery is re-inserting those rows by hand.

import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, completions, eventParticipants, submissionAttachments, submissions, teams, tiles } from '@/db/schema';
import { track } from '@/lib/analytics';
import { markCompletionPostsRemoved } from '@/lib/discordPostActions';
import { removalNote } from '@/lib/discordPostEdit';
import { itemNames } from '@/lib/gearCheck';
import { log } from '@/lib/logger';
import { afterReply } from '@/lib/proofFinish';
import { syncDropTileCompletion } from '@/lib/submissions';
import { clearLine, partitionCredits, recountsCompletions, type ClearableCredit } from '@/lib/tileCreditClearRules';

type TileRow = typeof tiles.$inferSelect;

/** The tile and its combo parts (a combo's credits sit on its parts). Easier options are tiles of their own. */
async function tileIdsOf(tile: TileRow): Promise<number[]> {
  const parts = await db
    .select({ id: tiles.id })
    .from(tiles)
    .where(and(eq(tiles.parentTileId, tile.id), eq(tiles.eventId, tile.eventId), isNull(tiles.easeLevel)));
  return [tile.id, ...parts.map((p) => p.id)];
}

/** What the picker shows: the tile's credits (newest first), the event's teams, and the completions. */
export async function listTileCredits(tile: TileRow): Promise<{
  credits: ClearableCredit[];
  teams: { id: number; name: string; color: string | null }[];
  completions: { teamId: number; tileId: number }[];
  recounts: boolean;
}> {
  const ids = await tileIdsOf(tile);
  const [rows, teamRows, doneRows] = await Promise.all([
    db
      .select({
        id: submissions.id,
        teamId: submissions.teamId,
        playerId: submissions.creditPlayerId,
        uploaderId: submissions.playerId,
        amount: submissions.amount,
        itemId: submissions.itemId,
        createdAt: submissions.createdAt,
        imageUrl: submissions.imageUrl,
      })
      .from(submissions)
      .where(inArray(submissions.tileId, ids)),
    db.select({ id: teams.id, name: teams.name, color: teams.color }).from(teams).where(eq(teams.eventId, tile.eventId)),
    db.select({ teamId: completions.teamId, tileId: completions.tileId }).from(completions).where(eq(completions.tileId, tile.id)),
  ]);
  const people = [...new Set(rows.map((r) => r.playerId ?? r.uploaderId).filter((v): v is number => v != null))];
  const names = new Map<number, string>();
  for (let i = 0; i < people.length; i += 1000) {
    const chunk = people.slice(i, i + 1000);
    const got = await db
      .select({ id: eventParticipants.id, name: eventParticipants.name })
      .from(eventParticipants)
      .where(and(inArray(eventParticipants.id, chunk), eq(eventParticipants.eventId, tile.eventId)));
    for (const g of got) names.set(g.id, g.name);
  }
  const itemNameOf = await itemNameLookup(tile, ids, rows.some((r) => r.itemId != null));
  const credits = rows
    .map((r) => {
      const who = r.playerId ?? r.uploaderId;
      return {
        id: r.id,
        teamId: r.teamId,
        playerId: who,
        playerName: who != null ? names.get(who) ?? null : null,
        amount: r.amount,
        itemId: r.itemId,
        itemName: r.itemId != null ? itemNameOf(r.itemId) : null,
        createdAt: String(r.createdAt),
        imageUrl: r.imageUrl,
      };
    })
    .sort((a, b) => b.id - a.id);
  return { credits, teams: teamRows, completions: doneRows, recounts: recountsCompletions(tile) };
}

/** Item names for the list: the tile's own item lists first, then the game's item list (best effort). */
async function itemNameLookup(tile: TileRow, ids: number[], needed: boolean): Promise<(id: number) => string | null> {
  if (!needed) return () => null;
  const own = new Map<number, string>();
  const rows = await db.select({ reqs: tiles.itemRequirements }).from(tiles).where(inArray(tiles.id, ids));
  for (const r of [{ reqs: tile.itemRequirements }, ...rows]) {
    if (!r.reqs) continue;
    try {
      for (const it of JSON.parse(r.reqs) as { itemId?: number; name?: string }[]) if (it.itemId && it.name) own.set(it.itemId, it.name);
    } catch {
      /* not an item list */
    }
  }
  const game = await itemNames().catch(() => new Map<number, string>());
  return (id) => own.get(id) ?? game.get(id) ?? null;
}

/** How many credits a tile holds (the editor's guard asks only when there are some). */
export async function countTileCredits(tile: TileRow): Promise<number> {
  const ids = await tileIdsOf(tile);
  const rows = await db.select({ id: submissions.id }).from(submissions).where(inArray(submissions.tileId, ids));
  return rows.length;
}

export class ClearRefused extends Error {}

export interface ClearResult {
  removed: number;
  kept: number;
  completionsRemoved: number;
  auditId: number | null;
}

const CHUNK = 1000;

/**
 * Remove the tile's credits in scope except `keepIds`, then work each team's completion out again.
 * Throws ClearRefused when a kept id is not one of the credits in scope (nothing is touched then).
 */
export async function clearTileCredits(opts: {
  event: { id: number; clanId: number; name: string };
  tile: TileRow;
  teamId: number | null;
  keepIds: number[];
  actorUserId: number | null;
  /** How the actor is named in the trail ("Ahmed", "Ahmed (Anvil staff)"). */
  actorName: string;
}): Promise<ClearResult> {
  const { event, tile, teamId } = opts;
  if (tile.eventId !== event.id) throw new ClearRefused('That tile is not on this board');
  const ids = await tileIdsOf(tile);
  const scope = and(inArray(submissions.tileId, ids), ...(teamId != null ? [eq(submissions.teamId, teamId)] : []));
  const rows = await db.select().from(submissions).where(scope);
  const split = partitionCredits(rows.map((r) => r.id), opts.keepIds);
  if (split.foreign.length > 0) throw new ClearRefused('Some credits to keep are not on this tile');
  if (split.remove.length === 0) return { removed: 0, kept: split.keep.length, completionsRemoved: 0, auditId: null };

  const removeSet = new Set(split.remove);
  const removing = rows.filter((r) => removeSet.has(r.id));
  const affectedTeams = [...new Set(removing.map((r) => r.teamId))];
  // The completions as they stand, on the tile and its parts, for the teams losing credits.
  const doneBefore = await db
    .select()
    .from(completions)
    .where(and(inArray(completions.tileId, ids), inArray(completions.teamId, affectedTeams)));
  const attachments: (typeof submissionAttachments.$inferSelect)[] = [];
  for (let i = 0; i < split.remove.length; i += CHUNK) {
    attachments.push(...(await db.select().from(submissionAttachments).where(inArray(submissionAttachments.submissionId, split.remove.slice(i, i + CHUNK)))));
  }
  const team = teamId != null ? await db.query.teams.findFirst({ where: and(eq(teams.id, teamId), eq(teams.eventId, event.id)), columns: { name: true } }) : null;
  const teamName = teamId != null ? team?.name ?? `team ${teamId}` : null;

  // The backup and the delete together: a clear that could not write its backup does not happen.
  const auditId = await db.transaction(async (tx) => {
    const [audit] = await tx
      .insert(clanAuditLog)
      .values({
        clanId: event.clanId,
        eventType: 'tile_credits_cleared',
        actorUserId: opts.actorUserId,
        oldValue: JSON.stringify({ submissions: removing, attachments, completions: doneBefore }),
        newValue: JSON.stringify({ subject: event.name, eventId: event.id, tileId: tile.id, tileLabel: tile.label, teamId, teamName, removed: split.remove.length, kept: split.keep.length, keptIds: split.keep, by: opts.actorName }),
        notes: `${opts.actorName}: ${clearLine({ tileLabel: tile.label, teamName, removed: split.remove.length, kept: split.keep.length, completionsRemoved: 0 })}`.slice(0, 1000),
      })
      .returning({ id: clanAuditLog.id });
    for (let i = 0; i < split.remove.length; i += CHUNK) {
      await tx.delete(submissions).where(and(inArray(submissions.id, split.remove.slice(i, i + CHUNK)), inArray(submissions.tileId, ids)));
    }
    return audit.id;
  });

  // The recount, one team and tile at a time, through the single-removal path. Silent: a clear never
  // announces a completion (one a kept credit still holds is left as it was).
  const pairs = new Map<string, { tileId: number; teamId: number }>();
  for (const r of removing) pairs.set(`${r.tileId}:${r.teamId}`, { tileId: r.tileId, teamId: r.teamId });
  for (const p of pairs.values()) {
    try {
      await syncDropTileCompletion(p.tileId, p.teamId, { silent: true });
    } catch (err) {
      log.error('tile-credit-clear.recount-failed', { eventId: event.id, tileId: p.tileId, teamId: p.teamId }, err);
    }
  }
  // A combo's own completion follows its parts (lib/comboCompletion, run by the recount above).
  const doneAfter = await db
    .select({ id: completions.id })
    .from(completions)
    .where(and(inArray(completions.tileId, ids), inArray(completions.teamId, affectedTeams)));
  const still = new Set(doneAfter.map((d) => d.id));
  const gone = doneBefore.filter((d) => !still.has(d.id));

  await db
    .update(clanAuditLog)
    .set({
      notes: `${opts.actorName}: ${clearLine({ tileLabel: tile.label, teamName, removed: split.remove.length, kept: split.keep.length, completionsRemoved: gone.length })}`.slice(0, 1000),
      newValue: JSON.stringify({ subject: event.name, eventId: event.id, tileId: tile.id, tileLabel: tile.label, teamId, teamName, removed: split.remove.length, kept: split.keep.length, keptIds: split.keep, completionsRemoved: gone.map((g) => ({ id: g.id, teamId: g.teamId, tileId: g.tileId })), by: opts.actorName }),
    })
    .where(eq(clanAuditLog.id, auditId))
    .catch((err: unknown) => log.error('tile-credit-clear.audit-update-failed', { auditId }, err));

  // The board tile's completion posts that no longer hold are marked removed in the clan's Discord.
  // The credits' own posts are left: a clear can be hundreds of them, and the audit row holds them all.
  const undoneTeams = [...new Set(gone.filter((g) => g.tileId === tile.id).map((g) => g.teamId))];
  if (undoneTeams.length > 0) {
    const note = removalNote('removed', 'tile credits cleared');
    afterReply(async () => {
      for (const t of undoneTeams) await markCompletionPostsRemoved({ eventId: event.id, teamId: t, tileIds: [tile.id], action: 'edit', note });
    });
  }

  track('submission.removed', { clanId: event.clanId, props: { by: 'tile clear', removed: split.remove.length, kept: split.keep.length } });
  return { removed: split.remove.length, kept: split.keep.length, completionsRemoved: gone.length, auditId };
}

/** Used by the route to say a kept/cleared team belongs to this event. */
export async function teamInEvent(eventId: number, teamId: number): Promise<boolean> {
  const row = await db.query.teams.findFirst({ where: and(eq(teams.id, teamId), eq(teams.eventId, eventId)), columns: { id: true } });
  return !!row;
}
