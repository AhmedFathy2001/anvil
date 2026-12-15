/**
 * RuneLite's Entity Hider as the streamer's client applied it. Pure.
 *
 * Reel works out the plugin's verdicts on the player's PC (SceneTape.ehVerdict, a port of
 * EntityHiderPlugin.shouldDraw) and sends only them, never the friend, clan, party or ignore facts behind them:
 * `ehv` [me, other players, NPCs, flags, {key: verdict}], each verdict 1 the model hidden, 2 its 2D hidden (the
 * client's own overhead text, health bar, hitsplats and overhead icons); the three defaults cover every actor of
 * that kind not listed; flags 1 projectiles hidden, 2 dead NPCs hidden (the Nylocas death graphics go). `ehv` 0: the
 * plugin went off. Sent only on change. Old tapes have none: everything shows.
 *
 * RuneLite's plugin overlays (Player Indicators' names, NPC Indicators' outlines) and the minimap dots aren't asked by
 * the plugin, so they still draw for a hidden actor, in the client and here. Boats aren't drawn by the viewer.
 */
import { MAX_GAP_TICKS } from './actors';

/** The Nylocas death graphics "Hide dead NPCs" takes out (SpotanimID.TOB_NYLOCAS_DEATH_*). */
export const NYLOCAS_DEATH_GFX: ReadonlySet<number> = new Set([1562, 1563, 1564, 1565, 1566, 1567]);

export const EHV_MODEL = 1;
export const EHV_2D = 2;

/** One recorded `ehv`. */
export interface HiderVerdicts {
  me: number;
  players: number;
  npcs: number;
  flags: number;
  /** Actors whose verdict isn't their kind's. */
  only: ReadonlyMap<string, number>;
}

const verdict = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 3 ? v : 0);

/** One tick's `ehv`: the verdicts, null when the plugin went off, undefined when it isn't one. */
export function parseVerdicts(v: unknown): HiderVerdicts | null | undefined {
  if (v === 0) return null;
  if (!Array.isArray(v) || v.length < 5) return undefined;
  const only = new Map<string, number>();
  const m = v[4];
  if (m && typeof m === 'object' && !Array.isArray(m))
    for (const [k, x] of Object.entries(m as Record<string, unknown>)) {
      if (only.size >= 400) break;
      if (/^(me|p\d{1,6}|n\d{1,6})$/.test(k)) only.set(k, verdict(x));
    }
  return { me: verdict(v[0]), players: verdict(v[1]), npcs: verdict(v[2]), flags: verdict(v[3]), only };
}

/** An actor's verdict. */
export function verdictOf(h: HiderVerdicts, key: string): number {
  return h.only.get(key) ?? (key === 'me' ? h.me : key[0] === 'n' ? h.npcs : h.players);
}

/** One tick of what the plugin hid. */
export interface HiddenTick {
  /** Actors whose model isn't drawn. */
  model: ReadonlySet<string>;
  /** Actors whose overhead text, health bar, hitsplats and overhead icons aren't drawn. */
  ui: ReadonlySet<string>;
  /** Projectiles hidden. */
  projectiles: boolean;
  /** The Nylocas death graphics hidden. */
  deathGfx: boolean;
}

/**
 * Each tick's hidden actors (worked out once a tick, never a frame), null for a tick the plugin was off, or null
 * altogether for a replay that never had it on (old tapes, most streams). An actor the recorder left out for a
 * tick or two (a crowd; actors.ts bridges the gap) keeps the verdict it last had.
 */
export function entityHiddenByTick(frames: readonly (readonly unknown[])[]): (HiddenTick | null)[] | null {
  let h: HiderVerdicts | null = null;
  let any = false;
  const out: (HiddenTick | null)[] = new Array(frames.length).fill(null);
  // The latest verdict per actor: [tick seen, verdict].
  const seen = new Map<string, [number, number]>();
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const u = f[5];
    if (u && typeof u === 'object' && !Array.isArray(u) && 'ehv' in u) {
      const p = parseVerdicts((u as Record<string, unknown>).ehv);
      if (p !== undefined) h = p;
    }
    if (!h) {
      seen.clear();
      continue;
    }
    any = true;
    if (Array.isArray(f[2])) for (const r of f[2] as unknown[]) if (Array.isArray(r) && typeof r[0] === 'string') seen.set(r[0], [i, verdictOf(h, r[0])]);
    const model = new Set<string>();
    const ui = new Set<string>();
    for (const [k, [at, v]] of seen) {
      if (i - at > MAX_GAP_TICKS) {
        seen.delete(k);
        continue;
      }
      if (v & EHV_MODEL) model.add(k);
      if (v & EHV_2D) ui.add(k);
    }
    out[i] = { model, ui, projectiles: (h.flags & 1) !== 0, deathGfx: (h.flags & 2) !== 0 };
  }
  return any ? out : null;
}

/** Whether a projectile or tile graphic is hidden at a tick. */
export function shotHidden(h: HiddenTick | null | undefined, shot: { id: number; still?: boolean }): boolean {
  if (!h) return false;
  return shot.still ? h.deathGfx && NYLOCAS_DEATH_GFX.has(shot.id) : h.projectiles;
}
