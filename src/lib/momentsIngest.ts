import { NextResponse } from 'next/server';
import { isCombat } from '@/lib/combatLevel';
import { foreignOr } from '@/lib/pluginForeign';
import { resolvePluginClan } from '@/lib/auth';
import { noClanForPlugin } from '@/lib/pluginNoClan';
import { pluginParticipantScope, resolvePluginMember } from '@/lib/auth';
import { rateLimitByKey, rateLimitHeaders } from '@/lib/rate-limit';
import { activeScopesFor, recordModeMoments, recordSeatMoments, settleUnnamedPets } from '@/lib/momentsStore';
import { unnamedPetFills, type PetSighting } from '@/lib/petName';
import { achievementDedupKey, BOARD_COPY_KINDS, caTierRank, DEFAULT_CLAN_SCOPE, diaryTier, type ClanScope, type Observation } from '@/lib/moments';
import { stripChatTags } from '@/lib/chatTags';
import { labQuarantine } from '@/lib/lab';
import { worldModeOf } from '@/lib/worldModeRequest';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts } from '@/db/schema';
import { emitMomentRows } from '@/lib/panelRows';
import { queueMomentHighlights } from '@/lib/highlights/store';
import { claimFeedItem, emitPersonalItem } from '@/lib/chatFeed';
import { feedItemFromMoment } from '@/lib/chatFeedRules';
import { resolvePluginCharacter } from '@/lib/pluginAccount';
import { settleDeathSource } from '@/lib/deathSource';
import { breakStreaksOnDeaths } from '@/lib/deathlessStreakDb';
import { momentPlace } from '@/lib/momentPlace';
import { FALLEN_MODE } from '@/lib/hardcoreFall';
import { recordH2hDrops, type ReportedDrop } from '@/lib/h2h';
import { recordHuntReports } from '@/lib/itemHuntDb';
import { log } from '@/lib/logger';
import { getDayAverages, steadyValue } from '@/lib/itemPrices';
import { getNotifyPrefs } from '@/lib/notifyPrefsStore';
import { clipBoardsOf, lootKeyClips, observedClipCandidates, pkCandidates, type ClipMoment } from '@/lib/clipRules';
import { clipsForPush, type ClipReply } from '@/lib/clipStore';
import { claimReports } from '@/lib/eventClaims';
import type { PluginClient } from '@/lib/pluginClient';
import { offerClipsToReel } from '@/lib/reelPush';

// Moments ingest (lib/momentsIngest, behind POST /api/plugin/moments and /api/plugin/event). Highlight ingest: the pets, uniques, big hauls, deaths and combat tasks that happen while a competition week or
// a bingo is running (lib/moments decides which of those it is — see that file for why the rules
// live here rather than in the plugin). A member's ACHIEVEMENTS — new log slots, diaries, quests, the
// clan's level milestones and combat-task tier — are kept for their clan whether or not anything runs.
//
// The client reports what it SAW and nothing more: it does not know which competition is running,
// what counts as a unique, or which pets belong to which skill. It sends everything it thinks might
// matter, cheaply, and most of it is discarded here.
//
// NEVER SCORING. A drop cannot be confirmed by any hiscores read, so nothing stored through this
// route awards a point, completes a tile, or moves a standing. It is the colour around the numbers.

/** A push covers one session's backlog, not a history. */
const MAX_OBSERVATIONS = 25;
const MAX_NAME = 80;
const MAX_QUANTITY = 100_000_000;
/** Loot values are GE prices; a haul beyond this is a broken client, not a lucky day. */
const MAX_VALUE_GP = 1_000_000_000_000;
const MAX_KC = 1_000_000;
/** A moment more than a day old is a replayed queue we no longer have the scopes to place. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const KINDS = ['pet', 'drop', 'death', 'ca', 'level', 'clog', 'diary', 'quest'] as const;

// Every name on this route came off a chat line, so it can still carry the game's own styling from
// a client that predates the plugin's strip (lib/chatTags). A CA task name is the one that matters:
// the feed looks the task up in our own dataset by name to find its tier and boss, and "@ach_comp@"
// on the front of it means no match, no boss, and a task that can never read as on-topic.
function str(v: unknown, max = MAX_NAME): string | null {
  if (typeof v !== 'string') return null;
  const clean = stripChatTags(v).trim();
  return clean ? clean.slice(0, max) : null;
}

/**
 * A combat-task tier, or null.
 *
 * There is no such thing as a task without one. The completion line names it, and the plugin drops
 * the line outright when the word isn't a tier it recognises — so anything arriving here with a
 * `ca` kind and an unrankable tier is a malformed request, not a task we happen to know less about.
 * Rejecting it here is what keeps that out of the rules, where every branch reading a null tier
 * would be describing a case the game cannot produce.
 */
function caTier(v: unknown): string | null {
  const name = str(v, 16);
  return name && caTierRank(name) >= 0 ? name : null;
}

function int(v: unknown, max: number): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) return null;
  return Math.floor(v);
}

/**
 * Clamp a client timestamp into something the feed can order by.
 *
 * The client's clock is its own. A moment claiming to be from next week would pin itself to the top
 * of every feed forever, and one claiming to be from last year would sink out of a competition it
 * genuinely happened during — so anything outside the window becomes "now", which is when we
 * actually learned about it.
 */
/** How old a report may be and still go to other players' chat. */
const FEED_MAX_AGE_MS = 10 * 60_000;

function occurredAt(v: unknown, now: number): string {
  const parsed = typeof v === 'string' ? Date.parse(v) : NaN;
  if (!Number.isFinite(parsed) || parsed > now || now - parsed > MAX_AGE_MS) {
    return new Date(now).toISOString();
  }
  return new Date(parsed).toISOString();
}

/** A character this token owns outright, with no seat: heard for the chat feed only. */
async function seatlessCharacter(request: Request): Promise<{ userId: number; accountId: number; rsn: string } | null> {
  const who = await resolvePluginCharacter(request);
  if (!who) return null;
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, who.accountId), columns: { rsn: true } });
  return account ? { ...who, rsn: account.rsn } : null;
}

async function feedFrom(character: { userId: number; accountId: number; rsn: string }, raws: unknown[]): Promise<void> {
  const now = Date.now();
  for (const raw of raws) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const key = str(r.key, 64);
    const item = feedItemFromMoment(r, character.rsn);
    if (!key || !item) continue;
    // Other people's chat is live: a replayed or long-queued report is not news, so it is not relayed.
    const at = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
    if (!Number.isFinite(at) || at > now + 60_000 || now - at > FEED_MAX_AGE_MS) continue;
    if (!(await claimFeedItem(character.accountId, `${item.kind}:${key}`))) continue;
    // What one character may put in other people's chat, whatever it claims to have done. Real play is
    // a handful an hour; this only stops a modified client flooding everyone it can reach.
    const cap = await rateLimitByKey('chatfeed', String(character.accountId), { limit: 12, windowMs: 10 * 60_000 });
    if (!cap.ok) return;
    await emitPersonalItem(character, item);
  }
}

/** A raw report as lib/petName reads it, to name a pet the plugin sent unnamed. */
function rawSighting(raw: unknown, now: number): PetSighting {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const at = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
  return {
    kind: str(r.kind, 12) ?? '',
    itemName: str(r.itemName),
    source: str(r.source),
    sourceKind: str(r.sourceKind, 16),
    kc: int(r.kc, MAX_KC),
    at: Number.isFinite(at) ? at : now,
  };
}

/** The drops (by id) and live log unlocks (by name) in a push, for head-to-head races. */
function h2hDropsFrom(raws: unknown[], now: number): ReportedDrop[] {
  const out: ReportedDrop[] = [];
  for (const raw of raws) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    if (r.kind === 'drop') {
      const itemId = int(r.itemId, 100_000_000);
      if (itemId != null) out.push({ itemId, itemName: null, occurredAt: occurredAt(r.at, now) });
    } else if (r.kind === 'clog') {
      const itemName = str(r.itemName);
      if (itemName) out.push({ itemId: null, itemName, occurredAt: occurredAt(r.at, now) });
    }
  }
  return out;
}

/** The death's nearby monsters as sent: names only, a few, short. */
function nearNames(v: unknown[]): string[] {
  const out = new Set<string>();
  for (const n of v) if (typeof n === 'string' && n.trim() && n.length <= 64 && out.size < 12) out.add(n.trim());
  return [...out];
}

/** What the report says it was worth, with an odd latest trade taken out (lib/itemPrices steadyPrice). */
function steadyGp(raw: Record<string, unknown>, days: ReadonlyMap<number, number>): number | null {
  const value = int(raw?.valueGp, MAX_VALUE_GP);
  const itemId = int(raw?.itemId, 100_000_000);
  return value == null || itemId == null ? value : steadyValue(value, int(raw?.quantity, MAX_QUANTITY) ?? 1, days.get(itemId));
}

/** The push's reports a feed can store, validated, and each one's plugin key and time by its observation key. */
function observationsOf(pushed: unknown[], now: number, fallen: boolean, days: ReadonlyMap<number, number>): { observations: Observation[]; sent: Map<string, { key: string; at: number }> } {
  const observations: Observation[] = [];
  // Observation key → the plugin's own key and time, so a stored moment can be clipped (lib/clipRules).
  const sent = new Map<string, { key: string; at: number }>();
  for (const raw of pushed as Record<string, unknown>[]) {
    const kind = str(raw?.kind, 12);
    if (!kind || !(KINDS as readonly string[]).includes(kind)) continue;
    // Without a key we can't tell a retry from a second drop, and the same pet would pile up a row
    // per chat line. A client that doesn't send one is too old to trust with a feed.
    const clientKey = str(raw?.key, 64);
    if (!clientKey) continue;
    // A combat task is a name AND a tier; without both there is nothing to judge it by and nothing
    // worth a feed line. The plugin always sends both, so this only ever catches a hand-rolled call.
    if (kind === 'ca' && (!str(raw?.taskName, 80) || !caTier(raw?.tier))) continue;
    // The game words a combat level-up like a skill's, and the plugin takes its 99 for one. 126 comes from
    // the site's own readings (lib/statHistory).
    if (kind === 'level' && isCombat(raw?.itemName)) continue;
    // A log slot or quest is its name; a diary its area and tier. Nothing to show without them.
    if ((kind === 'clog' || kind === 'quest') && !str(raw?.itemName)) continue;
    if (kind === 'diary' && (!str(raw?.itemName) || !diaryTier(str(raw?.tier, 16)))) continue;
    // One achievement, one key, whatever the client called it (lib/moments achievementDedupKey).
    const dedupKey =
      achievementDedupKey(kind, { itemName: str(raw?.itemName), taskName: str(raw?.taskName, 80), tier: str(raw?.tier, 16) }) ?? clientKey;
    sent.set(dedupKey, { key: clientKey, at: typeof raw?.at === 'string' ? Date.parse(raw.at) : NaN });
    observations.push({
      kind: kind as Observation['kind'],
      itemId: int(raw?.itemId, 100_000_000),
      itemName: str(raw?.itemName),
      quantity: int(raw?.quantity, MAX_QUANTITY) ?? 1,
      valueGp: steadyGp(raw, days),
      source: str(raw?.source),
      sourceKind: str(raw?.sourceKind, 16),
      // Set by settleDeathSource above, never by the client: the name it was read from is the client's.
      ...(kind === 'death' && typeof raw?.raid === 'string' ? { raid: raw.raid } : {}),
      // Where it happened, for analytics only (lib/momentPlace): region, and raid mode/level/party.
      place: raw && typeof raw === 'object' ? momentPlace(raw as Record<string, unknown>) : null,
      // Monsters the plugin saw close by as it died: a Boss Rush counts a minion's or mechanic's death at its boss.
      ...(kind === 'death' && Array.isArray(raw?.near) ? { near: nearNames(raw.near) } : {}),
      kc: int(raw?.kc, MAX_KC),
      // Combat tasks: the task as the completion line named it, and the tier that line claimed.
      // Both are only ever read for kind 'ca' — the tier is the fallback for a task our own dataset
      // doesn't carry yet, which is the one thing the client knows and we don't.
      // Same markup the notify hook strips — cleaned here too, so the highlight feed shows a clean
      // name AND lib/moments' caByName lookup (which resolves the boss/tier) matches.
      taskName: stripChatTags(str(raw?.taskName, 80)),
      // A death has no tier, except a Hardcore Worlds one, marked fallen (lib/hardcoreFall).
      tier: kind === 'diary' ? diaryTier(str(raw?.tier, 16)) : kind === 'death' ? (fallen ? FALLEN_MODE : null) : caTier(raw?.tier),
      occurredAt: occurredAt(raw?.at, now),
      dedupKey,
    });
  }
  return { observations, sent };
}

const NO_CLIPS: ClipReply = { clips: [], replays: [], clipSkips: [] };

/**
 * OBS clips (lib/clipRules) for one push: the member's ticked kinds from what the plugin saw (drops
 * judged by `scope`), plus kills and hotkey presses, folded and held to their allowance. Never fails
 * the push: a clip is a nice-to-have on top of the feed.
 */
async function clipReply(opts: {
  who: { userId: number; accountId: number; rsn: string };
  clanId: number | null;
  scope: ClanScope | null;
  observations: Observation[];
  sent: Map<string, { key: string; at: number }>;
  kills: ClipMoment[];
  boards?: Map<string, number>;
  now: number;
}): Promise<ClipReply> {
  const { who, clanId, observations, sent, kills, now } = opts;
  if (observations.length === 0 && kills.length === 0) return NO_CLIPS;
  try {
    const notify = await getNotifyPrefs(who.userId);
    const prefs = notify.clips;
    if (!prefs.on) return NO_CLIPS;
    const observed = observations.flatMap((obs) => {
      const from = sent.get(obs.dedupKey);
      return from ? [{ obs, key: from.key, at: from.at }] : [];
    });
    // A loot key clips at or over the person's loot key value; its value never rides on the stored clip.
    const candidates = [...observedClipCandidates(observed, opts.scope, opts.boards), ...kills.filter((m) => lootKeyClips(m, notify.keyMin)).map((m) => ({ ...m, valueGp: undefined }))].map((m) => ({ ...m, who: who.rsn }));
    return await clipsForPush({ userId: who.userId, accountId: who.accountId, clanId, prefs, candidates, now });
  } catch (err) {
    log.warn('moments.clips-failed', { clanId }, err);
    return NO_CLIPS;
  }
}

/** How one plugin's push is read: its reports, plus any clip-only moments of its own kinds. */
export interface IngestOpts {
  /** The plugin sending it (lib/pluginClient), for pairing its reports with the other plugin's. */
  client: PluginClient;
  /** Its own rate-limit bucket. */
  bucket: string;
  /** The parsed body → its reports (as /api/plugin/moments names them) and its own clip-only moments, or why it's refused. */
  read: (body: unknown) => { pushed: unknown[]; clipOnly?: (pushed: unknown[]) => ClipMoment[] } | { error: string };
  /**
   * Anvil Reel's backlog: moments it clipped while signed out, sent once the player signs in, for their
   * clips only. Never other players' chat (it's old news) and never a claim against the other plugin's
   * live reports (it happened before either could pair it).
   */
  backlog?: boolean;
}

/**
 * One push of moments from a plugin (POST /api/plugin/moments from the Anvil plugin, POST
 * /api/plugin/event from Anvil Reel): the feed, the chat feed, hunts, streaks and clips. A report the
 * other plugin already made for this character is dropped first (lib/eventClaims), so one occurrence
 * is one feed row, one chat line and one clip. Clips ordered off the Anvil plugin's push also go to the
 * character's Anvil Reel over its push socket (lib/reelPush): Reel holds OBS and the recorder.
 */
export async function ingestMoments(request: Request, opts: IngestOpts): Promise<NextResponse> {
  // A separate save never becomes main-game progression. Its notable moments are retained only for
  // the opt-in Modes timeline; a Hardcore death is additionally marked Fallen there.
  const mode = worldModeOf(request);
  const fallen = mode?.key === FALLEN_MODE;
  const member = await resolvePluginMember(request);
  // A character with no seat anywhere still has a chat-feed audience (a clan it guests in), so it is
  // heard for the feed; nothing is stored for it.
  const character = member
    ? { userId: member.userId, accountId: member.accountId, rsn: member.rsn }
    : await seatlessCharacter(request);
  if (!character) {
    // Somebody else's character (or one this login let go of) says so (lib/pluginForeign).
    return foreignOr(
      request,
      NextResponse.json({ error: 'Unauthorized. Provide Authorization: Bearer <accountToken> + X-RSN' }, { status: 401 }),
    );
  }

  // Well above real play — a busy raid night is a handful of these an hour — and low enough that a
  // looping client can't fill the table. Retryable: the plugin keeps its queue and tries later.
  const limit = await rateLimitByKey(opts.bucket, member ? String(member.clanMemberId) : `account:${character.accountId}`, { limit: 20, windowMs: 60_000 });
  if (!limit.ok) {
    return NextResponse.json({ error: 'Too many moments' }, { status: 429, headers: rateLimitHeaders(limit) });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  // A character in a tile-lab session: the push is logged to the session, whose Feed reads it from
  // there (lib/labFeed). A replayed scenario stops here; real play goes on as usual (lib/lab).
  const quarantined = await labQuarantine(request, character.accountId, 'moments', body);
  if (quarantined) return quarantined;
  const read = opts.read(body);
  if ('error' in read) return NextResponse.json({ error: read.error }, { status: 400 });
  if (read.pushed.length > MAX_OBSERVATIONS) {
    return NextResponse.json({ error: `At most ${MAX_OBSERVATIONS} moments per push` }, { status: 400 });
  }
  // The other plugin reported some of these already (Anvil and Anvil Reel on one character): each is
  // dropped here, before the feed, the chat feed or a clip sees it (lib/eventClaims).
  const dups = opts.backlog ? [] : await claimReports(character.accountId, opts.client, read.pushed);
  const dupAt = new Set(dups.map((d) => d.index));
  const pushed: unknown[] = dupAt.size ? read.pushed.filter((_, i) => !dupAt.has(i)) : read.pushed;
  const duplicates = dups.flatMap((d) => {
    const r = read.pushed[d.index] as Record<string, unknown>;
    return typeof r?.key === 'string' ? [r.key] : [];
  });
  // Anvil Reel's events never grant competition credit (v1): no head-to-head, hunt, streak, tile or
  // clan-seat row, and no stream highlight. They make clips, add to the player's own replay session and
  // other players' chat feed (deduped against Anvil's above), and nothing else (docs/PLUGIN_WIRE.md).
  const credits = opts.client === 'anvil';
  // A killer the plugin only inferred from the fight is kept when it's a boss, else dropped (lib/deathSource).
  for (const raw of read.pushed) if (raw && typeof raw === 'object') settleDeathSource(raw as Record<string, unknown>);

  // Head-to-head drop races (lib/h2h) read every drop and live log unlock first, seat or no seat:
  // a race is the character's, not a clan's. Never scoring anything else.
  // Credit reads every report Anvil sent, the ones Reel claimed first included: the dedupe is the fan-out's
  // (feed, clips), never credit's, so a Reel report can't take an Anvil report's credit away.
  if (!mode && credits) await recordH2hDrops(character.accountId, h2hDropsFrom(read.pushed as unknown[], Date.now())).catch(() => 0);

  // Other players' in-game chat reads every report first (lib/chatFeed) — the board, the clan and the
  // competition rules below decide only what is STORED. Off the request's path: nobody waits on it.
  // An unnamed pet (the duplicate line names none) takes its name from the kill's loot in the same
  // push (lib/petName), so other players' chat says "got a pet: Skotos" rather than nothing.
  if (!mode && !opts.backlog) {
    const fills = unnamedPetFills(pushed.map((r) => rawSighting(r, Date.now())));
    void feedFrom(character, fills.size ? pushed.map((r, i) => (fills.has(i) ? { ...(r as object), ...fills.get(i) } : r)) : (pushed as unknown[]));
  }
  const now = Date.now();
  // `observations`: every report, for credit (Anvil only). `fan`: less the duplicates, for clips.
  const days = await getDayAverages();
  const { observations, sent } = observationsOf(read.pushed, now, fallen, days);
  const fan = dupAt.size ? observationsOf(pushed, now, fallen, days) : { observations, sent };
  // A death breaks the player's kills-in-a-row streaks on a running board (lib/deathlessStreak), seat
  // or no seat. Main game only. Never fails the push.
  if (!mode && credits && observations.some((o) => o.kind === 'death')) {
    await breakStreaksOnDeaths(character.accountId, observations.filter((o) => o.kind === 'death'), now);
  }
  // Player kills and hotkey presses are clip-only (lib/clipRules pkCandidates): main game, never stored as moments.
  const kills = mode ? [] : [...pkCandidates(pushed), ...(read.clipOnly?.(pushed) ?? [])];
  // No seat anywhere: nothing is stored, but the player's own clips still are, judged by the site's
  // defaults and posted only to their own webhooks (no clan). Main game only.
  if (!member) {
    if (!mode && fan.observations.some((o) => o.kind === 'pet')) {
      const fills = unnamedPetFills(fan.observations.map((o) => ({ ...o, at: Date.parse(o.occurredAt) })));
      for (const [i, fill] of fills) Object.assign(fan.observations[i], fill);
    }
    const clipped = mode ? NO_CLIPS : await clipReply({ who: character, clanId: null, scope: DEFAULT_CLAN_SCOPE, observations: fan.observations, sent: fan.sent, kills, now });
    if (opts.client === 'anvil') await offerClipsToReel(character.accountId, clipped);
    return NextResponse.json({ ok: true, stored: 0, matched: 0, scoped: false, duplicates, ...clipped });
  }

  if (observations.length === 0 && kills.length === 0) {
    return NextResponse.json({ ok: true, stored: 0, matched: 0, duplicates, ...NO_CLIPS });
  }

  // See lib/pluginNoClan: a moment with no clan to tell has nobody to tell.
  const clan = await resolvePluginClan(request);
  if (!clan) return noClanForPlugin();
  // Anvil Reel: the clips only, judged by the clan's clip rules (its clips channel), nothing stored or credited.
  if (!credits) {
    const scopeOnly = await activeScopesFor(member.clanMemberId, clan.id, new Date(now), await pluginParticipantScope(member, { lab: false, practice: false }));
    const clipped = mode ? NO_CLIPS : await clipReply({ who: member, clanId: clan.id, scope: scopeOnly.clan ?? DEFAULT_CLAN_SCOPE, observations: fan.observations, sent: fan.sent, kills, now });
    return NextResponse.json({ ok: true, stored: 0, matched: 0, scoped: false, duplicates, ...clipped });
  }
  // Item hunts (lib/itemHuntDb) read every drop, log line and pet first: a hunt counts its own
  // targets whatever the feed's floors below would keep. From the main game, or from the mode a hunt
  // counts (lib/competitionGame); a character in a hunt is the only one it does anything for. Never
  // fails the push.
  const hunted = await recordHuntReports({ ...member, accountHash: request.headers.get('X-Account-Hash')?.trim() || null }, clan.id, observations, new Date(now), mode?.key ?? null).catch((err) => {
    log.warn('hunt.record-failed', { clanId: clan.id }, err);
    return null;
  });
  // Each new hunt drop's screenshot key, by item: a current plugin uploads the shot it took of the drop
  // under it (POST /api/plugin/facts/proof). An older one ignores it; the drop counts either way.
  // A Boss Rush death that cost points: its screenshot goes up under this key the same way.
  const huntProofs = {
    ...(hunted?.proofs.length ? { huntProofs: hunted.proofs } : {}),
    ...(hunted?.deathProofs.length ? { deathProofs: hunted.deathProofs } : {}),
  };
  // A pet the plugin sent unnamed is named off the kill's loot, in this push or a stored one, and this
  // push's loot names a pet stored unnamed a moment ago (lib/petName). After the hunts on purpose: a
  // name worked out here is feed colour, never a hunt's credit. Never fails the push.
  if (observations.some((o) => o.kind === 'pet' || o.kind === 'drop')) {
    const fills = unnamedPetFills(observations.map((o) => ({ ...o, at: Date.parse(o.occurredAt) })));
    for (const [i, fill] of fills) Object.assign(observations[i], fill);
    await settleUnnamedPets(member.clanMemberId, observations).catch((err) => {
      log.warn('moments.pet-name-failed', { clanId: clan.id }, err);
      return 0;
    });
  }
  // Lab boards left out: one would win the pick and stamp a real moment with the lab board, in the real
  // clan's feed. The lab board's Feed reads its moments from the lab log instead (lib/lab).
  const found = await activeScopesFor(member.clanMemberId, clan.id, new Date(now), await pluginParticipantScope(member, { lab: false, practice: false }));
  // A fallen character's death is the clan's news, never a death on a main-game board or week.
  const scopes = fallen ? { ...found, weeklies: [], event: null, boards: [] } : found;
  // Nothing running still keeps the clan's achievements (momentsStore recordSeatMoments); `scoped:
  // false` tells a client's log that was the case.
  const { inserted, seatKind, idle, ...result } = mode
    ? await recordModeMoments(member, observations, found.clan, mode)
    : await recordSeatMoments(member, observations, scopes);
  // The panel's live Feed lists (lib/panelRows). Not awaited past a failure: the reply is the plugin's.
  // A log slot, diary or quest copy filed on a board goes to that board's list only: 'guest' skips the
  // clan push, which has the clan's own copy.
  const boardCopy = (m: (typeof inserted)[number]) => m.eventId != null && BOARD_COPY_KINDS.has(m.kind);
  if (inserted.length) {
    await emitMomentRows(clan.id, seatKind, inserted.filter((m) => !boardCopy(m)));
    await emitMomentRows(clan.id, 'guest', inserted.filter(boardCopy));
  }
  // Stream highlights (lib/highlights): a big drop or pet on a STREAMED board is clipped on a live
  // channel that wants it. Queued, never awaited: Twitch is nobody's reason to hold this reply.
  if (!mode && inserted.length) queueMomentHighlights(member.clanMemberId, inserted);
  // OBS clips (lib/clipRules): from what the member's plugin saw, not what the clan feed kept, so a
  // ticked kind clips whatever the clan's floors and an idle clan still clips. Main game only.
  const clipped = mode
    ? NO_CLIPS
    : await clipReply({ who: member, clanId: clan.id, scope: found.clan ?? DEFAULT_CLAN_SCOPE, observations: fan.observations, sent: fan.sent, kills, boards: clipBoardsOf(inserted, sent), now });
  if (opts.client === 'anvil') await offerClipsToReel(member.accountId, clipped);
  return NextResponse.json({ ok: true, ...result, scoped: !idle, duplicates, ...huntProofs, ...clipped });
}
