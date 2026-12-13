/**
 * The tape the layer reads, as a watch page hands it over (LivePlayer's `layer.attach`). PURE.
 *
 * A source is read lazily (the page keeps its own state; the layer asks every few hundred ms) so the
 * page re-renders nothing for the layer's sake. `headMs` is the game time on the PICTURE; the layer's
 * own playhead is that or, with an embedded video, the earlier of it and the video's (lib/liveLayer/sync
 * layerHeadMs). Readers only ever count frames at or before the layer's playhead.
 */

export interface LiveTapeSource {
  /** The ticks the page holds (the live ring, ~2 minutes), oldest first: [ms, plane, actors, hits, shots, ui?]. */
  frames(): readonly (readonly unknown[])[];
  /** Player looks by key (for other players' drawn gear). */
  looks(): Record<string, unknown> | undefined;
  /** The game time on screen (epoch ms), null before the picture starts. */
  headMs(): number | null;
  /** Move the picture to this game time (inside what is held). */
  seek(ms: number): void;
  /** An NPC's name from the game cache the picture loaded, when it has it. */
  npcName(id: number): string | null;
}

type Listener = () => void;

/**
 * Where the page attaches its source and the layer finds it. One per watch page. `version` changes on
 * every attach/detach, for useSyncExternalStore.
 */
export class LiveTapeStore {
  private source: LiveTapeSource | null = null;
  private listeners = new Set<Listener>();
  version = 0;

  attach(source: LiveTapeSource): () => void {
    this.source = source;
    this.bump();
    return () => {
      if (this.source === source) {
        this.source = null;
        this.bump();
      }
    };
  }

  get(): LiveTapeSource | null {
    return this.source;
  }

  subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getVersion = (): number => this.version;

  private bump(): void {
    this.version++;
    for (const l of this.listeners) l();
  }
}

/** The first and newest game time held (null when nothing). */
export function heldSpan(frames: readonly (readonly unknown[])[]): { firstMs: number | null; newestMs: number | null } {
  const first = frames[0]?.[0];
  const last = frames[frames.length - 1]?.[0];
  return { firstMs: typeof first === 'number' ? first : null, newestMs: typeof last === 'number' ? last : null };
}
