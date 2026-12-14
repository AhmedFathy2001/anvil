/**
 * Line Markers (Skretzo, hub "line-markers"): lines the player put along tile edges, each its own colour
 * and width, drawn on the ground (LineMarkerSceneOverlay, ABOVE_SCENE) when within 26 tiles of the player
 * on the player's plane. A line in an instance's template is drawn where each copy of its chunk lands
 * (WorldPoint.toLocalInstance), its edge unturned, as the plugin draws it. Its minimap and world map
 * lines aren't drawn.
 *
 * Reel records only the lines of the plugin's visible groups in the loaded regions, without their
 * groups' names: `linemarkers.markers` as [[x, y, plane, edge, width, colour]...]. Pure apart from `scene`.
 */
import { css, type Argb } from '../parse';
import { instancePoints } from '../radius';
import { meTile } from './cox';
import { project } from './ground';
import type { HubxPlugin } from './types';

export interface MarkedLine {
  x: number;
  y: number;
  plane: number;
  /** Edge: 0 west, 1 east, 2 south, 3 north. */
  edge: number;
  width: number;
  colour: Argb;
}

export interface LineMarkersSettings {
  lines: readonly MarkedLine[];
}

/** Edge's [x, y, dx, dy]: where the line starts on its tile and which way it runs. */
const EDGES: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 0, 1],
  [1, 0, 0, 1],
  [0, 0, 1, 0],
  [0, 1, 1, 0],
];
/** LineMarkerSceneOverlay.MAX_DISTANCE: Perspective.SCENE_SIZE / 4. */
const MAX_DISTANCE = 26;

/** The recorded lines (untrusted: well-formed rows only, at most 500). */
export function parseLines(json: string | undefined): MarkedLine[] {
  if (!json) return [];
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const out: MarkedLine[] = [];
  for (const r of v.slice(0, 500)) {
    if (!Array.isArray(r) || r.length < 6 || !r.every((n) => typeof n === 'number' && Number.isFinite(n))) continue;
    const [x, y, plane, edge, width, colour] = r as number[];
    if (!Number.isInteger(x) || !Number.isInteger(y) || plane < 0 || plane > 3 || !EDGES[edge] || !(width > 0)) continue;
    out.push({ x, y, plane, edge, width: Math.min(width, 20), colour: colour >>> 0 });
  }
  return out;
}

/** A line's two tile corners [x1, y1, x2, y2] (world tiles). */
export function lineEnds(l: Pick<MarkedLine, 'x' | 'y' | 'edge'>): [number, number, number, number] {
  const [ex, ey, dx, dy] = EDGES[l.edge];
  return [l.x + ex, l.y + ey, l.x + ex + dx, l.y + ey + dy];
}

export const lineMarkers: HubxPlugin<LineMarkersSettings, undefined> = {
  id: 'lineMarkers',
  label: 'Line Markers',
  hubName: 'line-markers',
  enableKey: 'linemarkerplugin',
  settings: (m) => ({ lines: parseLines(m.get('linemarkers.markers')) }),
  scene(x, s) {
    if (!s.lines.length) return;
    const me = meTile(x.frames[x.tick]);
    if (!me) return;
    const { c, cam, w, h, world, plane } = x;
    const corner = (tx: number, ty: number) => (world.inBounds(tx * 128, ty * 128) ? project(cam, world.worldToScene(tx * 128, ty * 128, plane), w, h) : null);
    c.save();
    c.lineCap = 'square';
    for (const l of s.lines) {
      // The line where it was put, and (in an instance) where each copy of its chunk lands.
      const at = x.frame.instance ? [[l.x, l.y, l.plane] as const, ...instancePoints(x.frame.instance, l.x, l.y, l.plane)] : [[l.x, l.y, l.plane] as const];
      for (const [lx, ly, lp] of at) {
        if (lp !== plane || Math.max(Math.abs(lx - me[0]), Math.abs(ly - me[1])) > MAX_DISTANCE) continue;
        const [x1, y1, x2, y2] = lineEnds({ x: lx, y: ly, edge: l.edge });
        const a = corner(x1, y1);
        const b = corner(x2, y2);
        if (!a || !b) continue;
        c.beginPath();
        c.moveTo(a[0], a[1]);
        c.lineTo(b[0], b[1]);
        c.strokeStyle = css(l.colour);
        c.lineWidth = l.width * x.scale;
        c.stroke();
      }
    }
    c.restore();
  },
};
