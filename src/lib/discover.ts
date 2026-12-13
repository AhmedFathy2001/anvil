// Discover tips: the database half (the rules are lib/discoverRules).
//
// What the site knows about a person (has Reel, went live, has clips, set goals…) is a handful of
// EXISTS reads, cached a few minutes per person: the panel's home refreshes often and the answer
// barely moves. Their own choices (tips off, hidden tips, "Next tip", the last nudge) are one row in
// discover_prefs; staff's rewording of a tip is one row in discover_tips.

import { and, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { isRecordingTip, recordingOn } from '@/lib/recordingSwitch';
import {
  accounts,
  clanMemberships,
  clips,
  discoverPrefs,
  discoverTips,
  eventSignups,
  guideViews,
  moments,
  playerGoals,
  pluginLinks,
  replaySessions,
  replayStreams,
  replayVoicePrefs,
  users,
} from '@/db/schema';
import { parseStamp } from '@/lib/dbTime';
import {
  NO_PREFS,
  NUDGE_WINDOW_MS,
  mergeTips,
  pickTip,
  withHidden,
  type DiscoverPrefsState,
  type DiscoverSignals,
  type DiscoverTip,
} from '@/lib/discoverRules';

/** Reel counts as "had" when it recorded or streamed this recently, even with no live sign-in. */
const REEL_RECENT_MS = 30 * 24 * 60 * 60_000;
const SIGNALS_TTL_MS = 5 * 60_000;
const TIPS_TTL_MS = 60_000;
const CACHE_MAX = 5000;

const signalsCache = new Map<number, { at: number; s: Omit<DiscoverSignals, 'recentMoment'> }>();
let tipsCache: { at: number; tips: DiscoverTip[] } | null = null;

const exists = async (q: Promise<unknown[]>) => (await q).length > 0;

/** The slow-moving signals, cached per person. */
async function standingSignals(userId: number, now: number): Promise<Omit<DiscoverSignals, 'recentMoment'>> {
  const hit = signalsCache.get(userId);
  if (hit && now - hit.at < SIGNALS_TTL_MS) return hit.s;
  const since = new Date(now - REEL_RECENT_MS);
  const me = await db.select({ playerId: users.playerId }).from(users).where(eq(users.id, userId)).limit(1);
  const playerId = me[0]?.playerId ?? null;
  const [reelLink, recentStream, recentSession, anyStream, anyClip, voice, goals, signup, guide] = await Promise.all([
    exists(db.select({ x: pluginLinks.id }).from(pluginLinks).where(and(eq(pluginLinks.userId, userId), eq(pluginLinks.client, 'reel'), isNull(pluginLinks.revokedAt))).limit(1)),
    exists(db.select({ x: replayStreams.id }).from(replayStreams).where(and(eq(replayStreams.userId, userId), gt(replayStreams.startedAt, since))).limit(1)),
    exists(db.select({ x: replaySessions.id }).from(replaySessions).where(and(eq(replaySessions.userId, userId), gt(replaySessions.startedAt, since))).limit(1)),
    exists(db.select({ x: replayStreams.id }).from(replayStreams).where(eq(replayStreams.userId, userId)).limit(1)),
    exists(db.select({ x: clips.id }).from(clips).where(and(eq(clips.userId, userId), isNull(clips.removedAt))).limit(1)),
    exists(db.select({ x: replayVoicePrefs.userId }).from(replayVoicePrefs).where(eq(replayVoicePrefs.userId, userId)).limit(1)),
    playerId
      ? exists(db.select({ x: playerGoals.id }).from(playerGoals).innerJoin(accounts, eq(accounts.id, playerGoals.accountId)).where(eq(accounts.playerId, playerId)).limit(1))
      : Promise.resolve(false),
    exists(db.select({ x: eventSignups.id }).from(eventSignups).where(eq(eventSignups.userId, userId)).limit(1)),
    exists(db.select({ x: guideViews.guideId }).from(guideViews).where(eq(guideViews.userId, userId)).limit(1)),
  ]);
  const s = {
    hasReel: reelLink || recentStream || recentSession,
    wentLive: anyStream,
    hasClips: anyClip || recentSession,
    usedVoice: voice,
    hasGoals: goals,
    joinedEvent: signup,
    readGuides: guide,
  };
  if (signalsCache.size >= CACHE_MAX) signalsCache.clear();
  signalsCache.set(userId, { at: now, s });
  return s;
}

/** A pet or notable drop on one of their characters in the last half hour (the nudge's cue). */
async function hadRecentMoment(userId: number, now: number): Promise<boolean> {
  // clan-scope: global -- one person's own characters in every clan they play in (matched by users.playerId).
  const rows = await db
    .select({ at: sql<string | null>`max(${moments.occurredAt})` })
    .from(moments)
    .innerJoin(clanMemberships, eq(clanMemberships.id, moments.clanMemberId))
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .innerJoin(users, eq(users.playerId, accounts.playerId))
    .where(and(eq(users.id, userId), inArray(moments.kind, ['pet', 'unique'])));
  const at = parseStamp(rows[0]?.at ?? null);
  return at != null && now - at < NUDGE_WINDOW_MS;
}

export async function discoverSignals(userId: number, now: number, withMoment: boolean): Promise<DiscoverSignals> {
  const [s, recentMoment] = await Promise.all([standingSignals(userId, now), withMoment ? hadRecentMoment(userId, now).catch(() => false) : Promise.resolve(false)]);
  return { ...s, recentMoment };
}

/** What the site has seen of this person's Anvil Reel (the settings page's "Signed in" line). */
export async function reelSeen(userId: number): Promise<boolean> {
  return (await standingSignals(userId, Date.now())).hasReel;
}

/** The built-in tips with staff's edits on top. */
export async function discoverTipList(now = Date.now(), fresh = false): Promise<DiscoverTip[]> {
  if (!fresh && tipsCache && now - tipsCache.at < TIPS_TTL_MS) return tipsCache.tips;
  const edits = await db.select().from(discoverTips);
  const tips = mergeTips(edits);
  tipsCache = { at: now, tips };
  return tips;
}

export async function discoverPrefsFor(userId: number): Promise<DiscoverPrefsState> {
  const row = await db.query.discoverPrefs.findFirst({ where: eq(discoverPrefs.userId, userId) });
  if (!row) return NO_PREFS;
  return { off: row.off, hidden: Array.isArray(row.hidden) ? row.hidden.filter((k): k is string => typeof k === 'string') : [], shift: row.shift, lastNudgeAt: row.lastNudgeAt };
}

async function savePrefs(userId: number, patch: Partial<{ off: boolean; hidden: string[]; shift: number; lastNudgeAt: Date }>): Promise<void> {
  await db
    .insert(discoverPrefs)
    .values({ userId, ...patch, updatedAt: new Date() })
    .onConflictDoUpdate({ target: discoverPrefs.userId, set: { ...patch, updatedAt: new Date() } });
}

/** The panel's card: the tip to show (and stamp a fresh nudge), or null. Never throws. */
export async function discoverTipFor(userId: number, now = Date.now()): Promise<{ tip: DiscoverTip; of: number } | null> {
  try {
    const [prefs, all, recording] = await Promise.all([discoverPrefsFor(userId), discoverTipList(now), recordingOn(userId)]);
    if (prefs.off) return null;
    // Recording off for this person (lib/recordingSwitch): no tips about Reel, live or voice.
    const tips = recording ? all : all.filter((t) => !isRecordingTip(t.key));
    // The moment read only matters while the nudge is on.
    const nudgeOn = tips.some((t) => t.nudge && t.enabled && !prefs.hidden.includes(t.key));
    const signals = await discoverSignals(userId, now, nudgeOn);
    const pick = pickTip(tips, signals, prefs, userId, now);
    if (!pick) return null;
    if (pick.stampNudge) await savePrefs(userId, { lastNudgeAt: new Date(now) }).catch(() => {});
    return { tip: pick.tip, of: pick.of };
  } catch {
    return null;
  }
}

export async function hideDiscoverTip(userId: number, key: string): Promise<void> {
  const prefs = await discoverPrefsFor(userId);
  await savePrefs(userId, { hidden: withHidden(prefs.hidden, key) });
}

export async function nextDiscoverTip(userId: number): Promise<void> {
  // An upsert that adds one, so two quick presses both count.
  await db
    .insert(discoverPrefs)
    .values({ userId, shift: 1 })
    .onConflictDoUpdate({ target: discoverPrefs.userId, set: { shift: sql`${discoverPrefs.shift} + 1`, updatedAt: new Date() } });
}

/** The settings switch, and "show hidden tips again". */
export async function setDiscoverPrefs(userId: number, patch: { off?: boolean; resetHidden?: boolean }): Promise<DiscoverPrefsState> {
  const set: Partial<{ off: boolean; hidden: string[] }> = {};
  if (typeof patch.off === 'boolean') set.off = patch.off;
  if (patch.resetHidden) set.hidden = [];
  if (Object.keys(set).length) await savePrefs(userId, set);
  return discoverPrefsFor(userId);
}

/** Staff: save one tip's words and switch (lib/discoverRules tipEditFrom checked it). */
export async function saveDiscoverTip(edit: { key: string; title: string; body: string; how: string; enabled: boolean }, byUserId: number): Promise<void> {
  const row = { ...edit, updatedAt: new Date(), updatedByUserId: byUserId };
  await db.insert(discoverTips).values(row).onConflictDoUpdate({ target: discoverTips.key, set: row });
  tipsCache = null;
}

/** Staff: back to the words in code. */
export async function resetDiscoverTip(key: string): Promise<void> {
  await db.delete(discoverTips).where(eq(discoverTips.key, key));
  tipsCache = null;
}

/** Staff: how many people turned tips off, and how often each tip was hidden. */
export async function discoverStats(): Promise<{ off: number; people: number; hidden: Record<string, number> }> {
  const rows = await db.select({ off: discoverPrefs.off, hidden: discoverPrefs.hidden }).from(discoverPrefs).where(or(eq(discoverPrefs.off, true), sql`jsonb_array_length(${discoverPrefs.hidden}) > 0`));
  const hidden: Record<string, number> = {};
  for (const r of rows) for (const k of r.hidden ?? []) hidden[k] = (hidden[k] ?? 0) + 1;
  return { off: rows.filter((r) => r.off).length, people: rows.length, hidden };
}
