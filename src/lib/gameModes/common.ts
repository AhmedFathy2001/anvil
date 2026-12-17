// What every game mode shares (lib/gameModes): who on a team may decide, the team's suggestions and
// choices ("the team suggests, the captain decides, a fallback kicks in"), the mode's own log, and its
// Discord posts.
//
// clan-scope: every read and write here is keyed by an event or team id the caller already scoped.

import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { gameModeChoices, gameModeLog, gameModeSuggestions } from '@/db/schema';
import { resolveTeamMembership, verifyAdmin, verifyCaptain, verifyUser } from '@/lib/auth';
import { teamManagerIds } from '@/lib/teamStaff';
import { sendEventBingoWebhook } from '@/lib/discord';
import { log } from '@/lib/logger';

export type SuggestionKind = 'target' | 'layout' | 'focus' | 'pick' | 'home';
export type ChoiceKind = 'call' | 'focus' | 'pick' | 'home';

/** The caller's say on one team: a member suggests and backs; a decider (captain, team staff, event staff) decides. */
export interface TeamVoice {
  userId: number | null;
  /** On the team (a player row, or its captain). May suggest and back. */
  member: boolean;
  /** Captain, a team staff seat, or event staff. May call, pick and place. */
  decider: boolean;
  /** Event staff: may see every team and undo. */
  staff: boolean;
}

/**
 * The caller's voice on a team. A team with no captain and no staff seat lets any member decide,
 * as race road picks do, so a team never waits on a seat nobody holds.
 */
export async function teamVoice(eventId: number, teamId: number): Promise<TeamVoice> {
  const user = await verifyUser();
  const staff = await verifyAdmin().catch(() => false);
  const captain = await verifyCaptain().catch(() => null);
  if (!user) return { userId: null, member: false, decider: staff, staff };
  const membership = await resolveTeamMembership(eventId, teamId).catch(() => null);
  const member = !!membership;
  const managers = await teamManagerIds(teamId);
  const decider = staff || (!!captain && captain.teamId === teamId) || managers.has(user.userId) || (managers.size === 0 && member);
  return { userId: user.userId, member: member || managers.has(user.userId), decider, staff };
}

const nowIso = () => new Date().toISOString();

/** One suggestion with its backers, most-backed first. */
export interface SuggestionTally {
  subject: string;
  backers: number;
  /** Did the caller back it. */
  mine: boolean;
  /** When the first backer suggested it (ties go to the earliest). */
  firstAt: string;
}

/** Back (or un-back) a suggestion for the team. Returns whether the caller now backs it. */
export async function toggleSuggestion(eventId: number, teamId: number, kind: SuggestionKind, subject: string, userId: number): Promise<boolean> {
  const removed = await db
    .delete(gameModeSuggestions)
    .where(and(eq(gameModeSuggestions.teamId, teamId), eq(gameModeSuggestions.kind, kind), eq(gameModeSuggestions.subject, subject), eq(gameModeSuggestions.userId, userId)))
    .returning({ id: gameModeSuggestions.id });
  if (removed.length) return false;
  await db.insert(gameModeSuggestions).values({ eventId, teamId, kind, subject, userId, createdAt: nowIso() }).onConflictDoNothing();
  return true;
}

/** Clear every backer of a subject (it was called, picked, or can no longer be chosen). */
export async function clearSuggestion(teamId: number, kind: SuggestionKind, subject: string): Promise<void> {
  await db.delete(gameModeSuggestions).where(and(eq(gameModeSuggestions.teamId, teamId), eq(gameModeSuggestions.kind, kind), eq(gameModeSuggestions.subject, subject)));
}

/** The team's suggestions of a kind, most-backed first, then earliest. */
export async function suggestionTallies(teamId: number, kind: SuggestionKind, viewerUserId: number | null): Promise<SuggestionTally[]> {
  const rows = await db
    .select({ subject: gameModeSuggestions.subject, userId: gameModeSuggestions.userId, createdAt: gameModeSuggestions.createdAt })
    .from(gameModeSuggestions)
    .where(and(eq(gameModeSuggestions.teamId, teamId), eq(gameModeSuggestions.kind, kind)));
  return tallySuggestions(rows, viewerUserId);
}

/** Pure: rows → tallies, most-backed first, then earliest. Exported for tests. */
export function tallySuggestions(rows: { subject: string; userId: number; createdAt: string }[], viewerUserId: number | null): SuggestionTally[] {
  const by = new Map<string, SuggestionTally>();
  for (const r of rows) {
    const t = by.get(r.subject) ?? { subject: r.subject, backers: 0, mine: false, firstAt: r.createdAt };
    t.backers += 1;
    if (viewerUserId != null && r.userId === viewerUserId) t.mine = true;
    if (r.createdAt < t.firstAt) t.firstAt = r.createdAt;
    by.set(r.subject, t);
  }
  return [...by.values()].sort((a, b) => b.backers - a.backers || a.firstAt.localeCompare(b.firstAt));
}

/** The team's open (unresolved) choices of a kind. */
export async function openChoices(teamId: number, kind: ChoiceKind) {
  return db
    .select()
    .from(gameModeChoices)
    .where(and(eq(gameModeChoices.teamId, teamId), eq(gameModeChoices.kind, kind), isNull(gameModeChoices.resolvedAt)));
}

/** Every open choice of a kind across an event's teams, for the tick. */
export async function openChoicesForEvent(eventId: number, kind: ChoiceKind) {
  return db
    .select()
    .from(gameModeChoices)
    .where(and(eq(gameModeChoices.eventId, eventId), eq(gameModeChoices.kind, kind), isNull(gameModeChoices.resolvedAt)));
}

/** Make a choice. False when it already exists (open or resolved). Clears the subject's suggestions. */
export async function makeChoice(eventId: number, teamId: number, kind: ChoiceKind, subject: string, byUserId: number | null, auto = false): Promise<boolean> {
  const inserted = await db
    .insert(gameModeChoices)
    .values({ eventId, teamId, kind, subject, chosenByUserId: byUserId, auto, chosenAt: nowIso() })
    .onConflictDoNothing()
    .returning({ id: gameModeChoices.id });
  if (inserted.length && kind !== 'focus') await clearSuggestion(teamId, kind === 'call' ? 'target' : kind, subject);
  return inserted.length > 0;
}

/** Drop an open choice (a call not fired yet). False when there was none open. */
export async function dropChoice(teamId: number, kind: ChoiceKind, subject: string): Promise<boolean> {
  const removed = await db
    .delete(gameModeChoices)
    .where(and(eq(gameModeChoices.teamId, teamId), eq(gameModeChoices.kind, kind), eq(gameModeChoices.subject, subject), isNull(gameModeChoices.resolvedAt)))
    .returning({ id: gameModeChoices.id });
  return removed.length > 0;
}

/** Replace a single-valued choice (territory focus): the old one goes, the new one stands. */
export async function setSingleChoice(eventId: number, teamId: number, kind: ChoiceKind, subject: string | null, byUserId: number | null): Promise<void> {
  await db.delete(gameModeChoices).where(and(eq(gameModeChoices.teamId, teamId), eq(gameModeChoices.kind, kind)));
  if (subject != null) await db.insert(gameModeChoices).values({ eventId, teamId, kind, subject, chosenByUserId: byUserId, chosenAt: nowIso() });
}

/** Mark choices used up (calls fired, picks joined). */
export async function resolveChoices(ids: number[]): Promise<void> {
  if (!ids.length) return;
  await db.update(gameModeChoices).set({ resolvedAt: nowIso() }).where(and(inArray(gameModeChoices.id, ids), isNull(gameModeChoices.resolvedAt)));
}

export type GameModeLogKind =
  | 'shot' | 'hit' | 'sunk' | 'repair' | 'sonar' | 'fleet' | 'fleet-out' | 'call'
  | 'capture' | 'home' | 'area' | 'rotate'
  | 'cut' | 'cut-undone' | 'move' | 'round'
  | 'roll' | 'shortcut' | 'knocked' | 'saved' | 'ring' | 'finish' | 'swap' | 'staff'
  | 'remind'
  | 'region';

export interface GameModeLogEntry {
  kind: GameModeLogKind;
  teamId?: number | null;
  otherTeamId?: number | null;
  tileId?: number | null;
  subject?: string | null;
  text: string;
}

/** Write to the mode's log (the board's feed and the recap read it). */
export async function logGameMode(eventId: number, entries: GameModeLogEntry[], at = nowIso()): Promise<void> {
  if (!entries.length) return;
  await db.insert(gameModeLog).values(entries.map((e) => ({
    eventId,
    kind: e.kind,
    teamId: e.teamId ?? null,
    otherTeamId: e.otherTeamId ?? null,
    tileId: e.tileId ?? null,
    subject: e.subject ?? null,
    text: e.text,
    at,
  })));
}

/** The latest log lines for an event, newest first. */
export async function recentGameModeLog(eventId: number, limit = 30) {
  return db.select().from(gameModeLog).where(eq(gameModeLog.eventId, eventId)).orderBy(desc(gameModeLog.at), desc(gameModeLog.id)).limit(limit);
}

/** How many log lines of each kind an event has, per team (the recap's awards). */
export async function gameModeLogCounts(eventId: number): Promise<{ kind: string; teamId: number | null; n: number }[]> {
  return db
    .select({ kind: gameModeLog.kind, teamId: gameModeLog.teamId, n: sql<number>`count(*)::int` })
    .from(gameModeLog)
    .where(eq(gameModeLog.eventId, eventId))
    .groupBy(gameModeLog.kind, gameModeLog.teamId);
}

const MODE_COLOR = { battleship: 0x3f8fc4, territory: 0xc94f3d, elimination: 0xe0aa1e, snakes: 0x7be08a, regions: 0xe0aa1e } as const;

/**
 * A game mode post in the event's Discord channel (post type 'gameMode', so a clan can switch it off
 * like any other). Fire-and-forget: a failed post never holds up the tick.
 */
export function postGameMode(
  event: { id: number; clanId: number; name: string },
  mode: keyof typeof MODE_COLOR,
  post: { title: string; description?: string; teamId?: number | null; tileId?: number | null; url?: string | null; imageUrl?: string | null },
): void {
  void sendEventBingoWebhook(
    event.clanId,
    event.id,
    {
      embeds: [{
        author: { name: event.name },
        title: post.title.slice(0, 250),
        ...(post.description ? { description: post.description.slice(0, 3900) } : {}),
        ...(post.url ? { url: post.url } : {}),
        ...(post.imageUrl ? { image: { url: post.imageUrl } } : {}),
        color: MODE_COLOR[mode],
      }],
    },
    { post: 'gameMode', teamId: post.teamId ?? null, tileId: post.tileId ?? null },
  ).catch((err) => log.warn('game-modes.post-failed', { eventId: event.id, mode }, err));
}
