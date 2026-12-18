/**
 * Plugin Hub overlays redrawn from what a plugin does, not from its code: each module here reads the
 * plugin's settings from the recorded `rl` map (its defaults for any not stored), works out from the
 * tape what the plugin would have kept from tick to tick (a timer, a counter), and draws what it drew.
 *
 * A module stays pure up to `scene`/`panels`: settings and timelines take plain data and are tested
 * without a DOM. The playback calls the drawing halves (playback.ts paintPlugins / paintPanels).
 */
import type * as THREE from 'three';
import type { OverlaySnap, RuneLiteLook } from '../parse';
import type { OverlayActor, OverlayFrame, OverlayWorld } from '../paint';

/** A recorded frame as the tape has it: [ms, ..., actors at 2, ..., ui at 5]. */
export type TapeFrame = readonly unknown[];

/** What a module's drawing half is given on one drawn frame. */
export interface HubxScene {
  c: CanvasRenderingContext2D;
  cam: THREE.Camera;
  /** The game view's size on this layer (layer pixels). */
  w: number;
  h: number;
  /** Layer pixels per game pixel (draw at game pixel sizes times this, or scale the context). */
  scale: number;
  tick: number;
  /** Replay ms now (between ticks while playing). */
  ms: number;
  /** The client's game cycle now (20 ms each), for what flashes or animates by cycle. */
  cycle: number;
  plane: number;
  actors: readonly OverlayActor[];
  world: OverlayWorld;
  frame: OverlayFrame;
  look: RuneLiteLook;
  /** The recorded frames (the tape). */
  frames: readonly TapeFrame[];
}

/** A panel a module asks to have placed among RuneLite's others (OverlayRenderer's snap corners). */
export interface HubxPanel {
  /** The overlay's class name, where the player's moved place for it is stored (`runelite.<name>_preferredLocation`). */
  name: string;
  position: OverlaySnap;
  priority: number;
  /** Size in game pixels. */
  w: number;
  h: number;
  /** Draws it with its top-left at (x, y), game pixels, on a context already scaled to game pixels. */
  draw(c: CanvasRenderingContext2D, x: number, y: number): void;
}

/** One redrawn plugin. `S` its settings, `T` what it keeps on one tick. */
export interface HubxPlugin<S = unknown, T = unknown> {
  /** The id the viewer's Plugins menu and a studio segment's hidden list use. */
  id: string;
  /** As the plugin is named on the Plugin Hub. */
  label: string;
  /** The hub's internal name, as `runelite.externalPlugins` lists it; null for one of RuneLite's own. */
  hubName: string | null;
  /** `runelite.<enableKey>`: "false" when the player switched it off, "true" on; unset: `enabledByDefault`. */
  enableKey: string;
  /** Its state while never switched (hub plugins: on; RuneLite's own say per plugin). Default true. */
  enabledByDefault?: boolean;
  /**
   * Whether, on and with these settings, it draws anything at all (default: it does). One that doesn't is
   * left out as though off, so the Plugins menu doesn't offer it (RuneLite's own plugins with a part off by default).
   */
  drawn?(m: ReadonlyMap<string, string>): boolean;
  /** Its settings from the recorded map (its defaults for any key not stored). */
  settings(m: ReadonlyMap<string, string>): S;
  /** What it keeps per tick, worked out once over the whole tape. `settingsAt(i)` is null while it is off. */
  timeline?(frames: readonly TapeFrame[], settingsAt: (i: number) => S | null): readonly T[];
  /** Drawn in the scene, under the health bars and hitsplats (as RuneLite's dynamic overlays sit). */
  scene?(x: HubxScene, s: S, t: T | undefined): void;
  /** Panels placed with RuneLite's own (info boxes, Opponent Information), over the scene. */
  panels?(x: HubxScene, s: S, t: T | undefined): readonly HubxPanel[];
}

/** A hub plugin installed (listed in `runelite.externalPlugins`) and on; one of RuneLite's own, on. */
export function installedOn(m: ReadonlyMap<string, string>, p: Pick<HubxPlugin, 'hubName' | 'enableKey' | 'enabledByDefault'>): boolean {
  const v = m.get(`runelite.${p.enableKey}`);
  if (v === 'false') return false;
  if (v !== 'true' && p.enabledByDefault === false) return false;
  if (p.hubName == null) return true;
  const name = p.hubName;
  const listed = (m.get('runelite.externalPlugins') ?? '').split(',').map((s) => s.trim());
  if (listed.includes(name)) return true;
  // Reel lists only the hub plugins named in REEL_LISTED_HUB (its DRAWN_HUB): for any other, an unlisted
  // name says nothing, so its config group recorded as on (Reel records a hub plugin's group only while
  // its switch isn't off and it has settings saved) stands for installed. A newer Reel that lists more
  // names than these says what it lists, and then an unlisted one is not installed.
  if (REEL_LISTED_HUB.has(name) || listed.some((n) => n && !REEL_LISTED_HUB.has(n))) return false;
  const group = HUB_GROUPS[name];
  return group != null && m.get(group) === 'on';
}

/** The hub plugins Reel lists in `runelite.externalPlugins` (SceneTape.DRAWN_HUB) when they are installed. */
export const REEL_LISTED_HUB: ReadonlySet<string> = new Set(['world-hider', 'target-true-tile', 'better-npc-highlight', 'cox-additions', 'tile-packs', 'prayer-markers', 'custom-vital-bars', 'timers-ca', 'collection-log-luck']);

/** The config group each redrawn hub plugin keeps its settings in (Reel's GROUPS), for those Reel doesn't list. */
const HUB_GROUPS: Readonly<Record<string, string>> = {
  'unpotted-reminder': 'unpottedreminder',
  'customizable-xp-drops': 'CustomizableXPDrops',
  'chat-fade': 'chatfade',
  'tob-utilities': 'tobutilities',
  tobqol: 'tobqol',
  'tombs-of-amascut': 'tombsofamascut',
  'thrall-helper': 'thrallhelper',
  'vengeance-helper': 'vengeancehelper',
  'crab-solver': 'crabsolver',
  'cox-qol': 'CoxAdditions',
  attacktimer: 'attacktimermetronome',
};
