import type { EventStatsData, SeriesKey } from '@/lib/eventStats';
import { CROWD_MIN } from '@/lib/standingsWindow';

/** Lines on a chart when there are more teams than anyone could tell apart. */
export const CHART_TEAMS = 8;
/** Finished tiles listed under the stats; the count still says how many there were. */
export const TILES_LISTED = 200;

/**
 * The stats page for a crowd (a solo event, a streamer's): the charts keep the leaders and the
 * viewer's own teams, and the tile feed its latest rows. A curve per entrant is megabytes nobody can
 * read. Totals, the teams and the players table are untouched. `sides` arrives best first.
 */
export function crowdStats(data: EventStatsData, viewerIds: readonly number[]): EventStatsData {
  const tiles = data.tiles.length > TILES_LISTED ? data.tiles.slice(0, TILES_LISTED) : data.tiles;
  const base = { ...data, tiles, tilesTotal: data.tiles.length };
  if (data.sides.length <= CROWD_MIN) return base;
  const viewer = new Set(viewerIds);
  const charted = new Set(data.sides.slice(0, CHART_TEAMS).map((s) => s.teamId));
  for (const m of data.members) if (m.teamId != null && viewer.has(m.id)) charted.add(m.teamId);
  const series = Object.fromEntries(
    (Object.keys(data.hourly.series) as SeriesKey[]).map((key) => [
      key,
      Object.fromEntries(Object.entries(data.hourly.series[key]).filter(([teamId]) => charted.has(Number(teamId)))),
    ]),
  ) as EventStatsData['hourly']['series'];
  return {
    ...base,
    chartTeams: [...charted],
    hourly: { ...data.hourly, series },
    pointsTimeline: { ...data.pointsTimeline, teams: data.pointsTimeline.teams.filter((t) => charted.has(t.teamId)) },
  };
}
