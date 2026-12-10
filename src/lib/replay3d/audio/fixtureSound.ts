/**
 * Synthetic sound for the 3D viewer's built-in sample replay (/replay/0/3d?fixture=1, development
 * only), in the shape the plugin records it (cues.ts): no real recording carries `snd`/`mus` yet.
 * The ids are picked to be audible, not to match what the game plays for this fight.
 */
type Frames = readonly (readonly unknown[])[];

const SOUND: Record<number, { snd?: unknown[][]; mus?: unknown[] }> = {
  // Row 2777 of the music table is Harmony (track 76); music at 60% of 255, master 100.
  0: { mus: [2777, 153, 127, 127, 100] },
  // The cast, at the player (an interface/own sound), then the impact by the goblin (an area sound).
  1: { snd: [[220, 0, 1, -1, -1, 0]] },
  2: { snd: [[2393, 5, 1, -1, -1, 0]] },
  3: { snd: [[221, 0, 1, 3226 * 128 + 64, 3219 * 128 + 64, 10]] },
  6: { snd: [[2500, 0, 1, 3223 * 128 + 64, 3218 * 128 + 64, 10]] },
  8: { snd: [[2500, 0, 2, 3223 * 128 + 64, 3218 * 128 + 64, 10]] },
  10: { snd: [[1000, 0, 1, -1, -1, 0]], mus: [2777, 77, 127, 127, 100] },
};

/** A copy of `frames` with the sample sound added to their interface maps (the input is left alone). */
export function withFixtureSound<F extends Frames>(frames: F): F {
  return frames.map((f, i) => {
    const add = SOUND[i];
    if (!add) return f;
    const g = [...f];
    while (g.length < 6) g.push(null);
    const ui = g[5] && typeof g[5] === 'object' && !Array.isArray(g[5]) ? (g[5] as Record<string, unknown>) : {};
    g[5] = { ...ui, ...add };
    return g;
  }) as unknown as F;
}
