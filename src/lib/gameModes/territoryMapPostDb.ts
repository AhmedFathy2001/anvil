// Territory war's map picture: the post (once a day while the war runs, once at the end) and the data
// the image route draws. The rules of when are pure (lib/gameModes/territoryMapPost); the picture is
// lib/territoryMapImage.
//
// THE CURTAIN (lib/standingsVisibility). The picture is nothing but who holds what, so while the
// standings are hidden it does not post at all, and the image route draws no holders and no strip if
// it is fetched while they are hidden. The post goes out as a 'gameMode' post (lib/discordPostPolicy,
// "Game mode moves"), so a clan that turned those off gets no map either.
//
// ONCE A DAY. The day last posted is kept in the clan's settings and claimed with one conditional
// upsert, so two ticks (two processes, a retried minute) never both post a day.
//
// clan-scope: every read and write is keyed by an event the caller (the cron) already holds.

import { sql } from 'drizzle-orm';

import { db } from '@/db';
import { settings, type events } from '@/db/schema';
import { log } from '@/lib/logger';
import { eventPageUrl, siteBaseUrl } from '@/lib/eventLinks';
import { standingsHidden } from '@/lib/standingsVisibility';
import type { TerritoryRules } from '@/lib/gameModes/rules';
import { postGameMode } from '@/lib/gameModes/common';
import { regionTiles, territoryPoints } from '@/lib/gameModes/territory';
import { REGION_KEYS } from '@/lib/gameModes/territoryMap';
import { boardTiles, eventEndMs, eventTeams, loadHolds, tsMs } from '@/lib/gameModes/territoryDb';
import { MAP_POST_DAY_MS, dueMapDay, holdingsAt, mapPostText, mapStandings, type HoldSpan } from '@/lib/gameModes/territoryMapPost';
import { territoryMapImageQuery, type TerritoryMapImageData } from '@/lib/territoryMapImage';

type EventRow = typeof events.$inferSelect;

/**
 * What the picture shows of this event as it stood at `atMs` (before the base map is added). `hidden`
 * = the standings curtain is down: no holders, no strip.
 */
export async function territoryMapData(event: EventRow, rules: TerritoryRules, atMs: number, hidden: boolean, day: number | null): Promise<Omit<TerritoryMapImageData, 'base'>> {
  const [teamRows, holds, tileRows] = await Promise.all([eventTeams(event.id), loadHolds(event.id), boardTiles(event.id)]);
  const startMs = tsMs(event.startDate);
  const endMs = eventEndMs(event);
  const at = endMs != null ? Math.min(atMs, endMs) : atMs;
  const spans: HoldSpan[] = holds.map((h) => ({ regionKey: h.regionKey, teamId: h.teamId, fromMs: tsMs(h.fromAt) ?? startMs ?? 0, toMs: tsMs(h.toAt) }));
  // At the very end the last holds are still open, or were closed at the end: either way, as they stood.
  const holdings = holdingsAt(spans, endMs != null && at >= endMs ? endMs - 1 : at);
  const byRegion = regionTiles(rules, tileRows);
  const points = startMs != null
    ? territoryPoints(spans.map((s) => ({ region: s.regionKey, teamId: s.teamId, fromMs: s.fromMs, toMs: s.toMs })), { startMs, endMs }, at, rules)
    : new Map<number, { points: number }>();
  const teams = teamRows.map((t) => ({ id: t.id, name: t.name, color: t.color }));
  return {
    eventName: event.name,
    day,
    teams,
    regions: REGION_KEYS.map((key) => ({ key, holderTeamId: hidden ? null : holdings[key] ?? null, inPlay: byRegion[key] != null })),
    standings: hidden ? null : mapStandings(teams, holdings, points),
  };
}

/**
 * Post the picture as it stands at `atMs` (the end when absent). `day` null = the final picture. False
 * when nothing went out.
 */
export async function postTerritoryMap(event: EventRow, rules: TerritoryRules, day: number | null, atMs?: number, nowMs = Date.now()): Promise<boolean> {
  if (standingsHidden(event, nowMs)) return false;
  const at = atMs ?? eventEndMs(event) ?? nowMs;
  const base = siteBaseUrl();
  if (!base) return false;
  const data = await territoryMapData(event, rules, at, false, day);
  if (!data.standings?.length) return false;
  const { title, description } = mapPostText(day, data.standings);
  postGameMode(event, 'territory', {
    title,
    description,
    url: eventPageUrl(event.id),
    imageUrl: `${base}/api/og/territory?${territoryMapImageQuery(event.id, at)}`,
  });
  return true;
}

/** Claim a day's picture for this event: true for the one caller that moves the marker forward. */
async function claimMapDay(event: EventRow, day: number): Promise<boolean> {
  const key = `territory_map_day:${event.id}`;
  const claimed = await db
    .insert(settings)
    .values({ clanId: event.clanId, key, value: String(day) })
    .onConflictDoUpdate({
      target: [settings.clanId, settings.key],
      set: { value: String(day) },
      setWhere: sql`coalesce(nullif(${settings.value}, ''), '0')::int < ${day}`,
    })
    .returning({ key: settings.key });
  return claimed.length > 0;
}

/** From the tick while the war runs: the day's picture when one is due. Never throws. */
export async function maybePostDailyTerritoryMap(event: EventRow, rules: TerritoryRules, nowMs: number): Promise<void> {
  try {
    const startMs = tsMs(event.startDate);
    if (startMs == null) return;
    const day = dueMapDay(nowMs, startMs, eventEndMs(event));
    if (day == null) return;
    // Hidden standings: no picture, and the day is not claimed. A curtain that lifts later in the
    // day lets that day's picture go out then; the days it covered are never posted after the fact.
    if (standingsHidden(event, nowMs)) return;
    if (!(await claimMapDay(event, day))) return;
    // The picture shows the day's boundary, so it says the same thing whenever it is fetched.
    await postTerritoryMap(event, rules, day, startMs + day * MAP_POST_DAY_MS, nowMs);
  } catch (err) {
    log.warn('territory.map-post-failed', { eventId: event.id }, err);
  }
}
