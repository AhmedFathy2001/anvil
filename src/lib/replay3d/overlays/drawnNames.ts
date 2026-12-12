/**
 * The other players whose names the recording had on screen at its newest tick: Player Indicators was on
 * (`pi` is only recorded then), its settings in force (`rl`) gave them a colour (a player without one is
 * not drawn), and it drew names over them or on the minimap. Nothing else names anyone: a player the
 * screen never named stays nameless (lib/liveViewerRules followChoices).
 */
import { parsePluginSettings } from './parse';
import { decorations, nameHeight, playersTimeline, sanitizeName } from './players';

export function drawnNames(frames: readonly (readonly unknown[])[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!frames.length) return out;
  // The settings in force at the newest tick: the last `rl` value sent (a reference the site never
  // filled in names nothing: it parses to no settings).
  let rl: unknown;
  for (const f of frames) {
    const ui = f[5];
    if (ui && typeof ui === 'object' && !Array.isArray(ui) && 'rl' in ui) rl = (ui as Record<string, unknown>).rl;
  }
  const cfg = rl === undefined ? null : parsePluginSettings(rl).players;
  if (!cfg || (nameHeight(cfg.names, 0) === null && !cfg.minimapNames)) return out;
  const tick = playersTimeline(frames)[frames.length - 1];
  if (!tick) return out;
  // Only those still in the scene at that tick.
  const last = frames[frames.length - 1][2];
  const here = new Set(Array.isArray(last) ? (last as unknown[]).map((a) => (Array.isArray(a) ? a[0] : null)) : []);
  const me = tick.players.get('me');
  for (const [key, p] of tick.players) {
    if (key === 'me' || !here.has(key)) continue;
    const name = sanitizeName(p.name).trim();
    if (name && decorations(cfg, false, p, me, tick.pvp)) out.set(key, name);
  }
  return out;
}
