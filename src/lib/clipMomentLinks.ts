// Which Lately rows have a clip of the same moment. Clips keep their anchor moments (kind, the feed
// sentence, the plugin's time) but no moment id, and a moment's own row is filed separately, so the two
// are matched here: the same kind of thing, the same item named, within a few minutes. Pure
// (tests/clip-moment-links).

export interface LinkableMoment {
  id: number;
  kind: string;
  itemName: string | null;
  source: string | null;
  occurredAt: string;
}

export interface ClipAnchor {
  kind: string;
  text: string;
  /** Epoch ms. */
  at: number;
}

/** How far apart a moment and its clip's anchor can be: the plugin's time and the feed's differ a little. */
const NEAR_MS = 3 * 60_000;

/** The moment kinds each clip kind can be a clip of. */
const MATCHES: Record<string, readonly string[]> = {
  drop: ['unique', 'loot'],
  chest: ['unique', 'loot'],
  pet: ['pet'],
  ca: ['ca'],
  clog: ['clog'],
  level: ['level'],
  death: ['death'],
  diary: ['diary'],
  quest: ['quest'],
  // A PK clip's anchor is the kill; the loot off that player is what the feed kept.
  pk: ['unique', 'loot'],
};

/** Moment id → the id of the clip that shows it (the closest in time when more than one could). */
export function linkClipsToMoments(moments: LinkableMoment[], clips: { id: number; anchors: ClipAnchor[] }[]): Record<number, number> {
  const out: Record<number, number> = {};
  for (const m of moments) {
    const at = Date.parse(m.occurredAt);
    if (!Number.isFinite(at)) continue;
    let best: { id: number; gap: number } | null = null;
    for (const c of clips) {
      for (const a of c.anchors) {
        if (!MATCHES[a.kind]?.includes(m.kind)) continue;
        const gap = Math.abs(a.at - at);
        if (gap > NEAR_MS) continue;
        const text = a.text.toLowerCase();
        // A named thing must be the one the clip names; a PK clip names the player the loot came off.
        const named = a.kind === 'pk' ? m.source : m.itemName;
        if (named && !text.includes(named.toLowerCase())) continue;
        if (!best || gap < best.gap) best = { id: c.id, gap };
      }
    }
    if (best) out[m.id] = best.id;
  }
  return out;
}
