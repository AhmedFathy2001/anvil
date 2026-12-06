import { GET as configRoute } from '@/app/api/plugin/config/route';
import { recentConfig } from '@/lib/pluginConfigRecent';
import type { FactBoard, Tracked } from '@/lib/pluginFacts/match';
import type { RulesConfigIn } from '@/lib/pluginFacts/rules';

/** The parts of the plugin config the rules and the facts endpoint read. */
export type TrackedConfig = Tracked &
  RulesConfigIn & {
    event?: { id: number } | null;
    team?: { id: number } | null;
    player?: { id: number } | null;
  };

/**
 * This caller's config, exactly as the plugin would receive it (multi-board folding included), by
 * calling the config route in-process with the caller's own auth headers, or (rules) reusing the one
 * it built for this caller seconds ago. Never conditional: an
 * If-None-Match from the caller must not turn this into an empty 304.
 */
export async function loadTrackedConfig(
  request: Request,
  opts: { reuseRecent?: boolean } = {},
): Promise<{ ok: true; cfg: TrackedConfig } | { ok: false; status: number }> {
  // `reuseRecent` (rules only): the config this player was sent seconds ago, when there is one
  // (lib/pluginConfigRecent). Facts credit against a config built for the call itself.
  const recent = opts.reuseRecent ? recentConfig(request) : null;
  if (recent) return { ok: true, cfg: JSON.parse(recent) as TrackedConfig };
  const headers = new Headers(request.headers);
  headers.delete('if-none-match');
  headers.delete('x-anvil-inm');
  const url = new URL('/api/plugin/config', request.url);
  const res = await configRoute(new Request(url, { method: 'GET', headers }));
  if (!res.ok) return { ok: false, status: res.status };
  return { ok: true, cfg: (await res.json()) as TrackedConfig };
}

/** The board a credit lands on: its own tag, else the config's active event/team/player. */
export function boardFor(cfg: TrackedConfig, board: FactBoard | null | undefined): FactBoard | null {
  if (board) return board;
  if (!cfg.event || !cfg.team || !cfg.player) return null;
  return { eventId: cfg.event.id, teamId: cfg.team.id, playerId: cfg.player.id };
}
