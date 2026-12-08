'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** One tick: [ms, plane, actors, hits, projectiles] (lib/clipReplay has the field order). */
type Actor = [string, number, number, number, number, number, number, number, number, number];
type Hit = [string, number, number];
type Shot = [number, string | null, string | null, number, number, number, number, number];
type Frame = [number, number, Actor[], Hit[], Shot[]];
interface Replay {
  v: number;
  frames: Frame[];
}

const TICK_MS = 600;
/** Tiles shown across the canvas: the plugin keeps actors within 15 tiles of the player. */
const VIEW_TILES = 34;
const COLOURS = { me: '#d4a849', player: '#6fa8dc', npc: '#d9534f', grid: 'rgba(255,255,255,0.05)', hit: '#c0392b', zero: '#3d6fb6' };

/**
 * Top-down player for a scene replay: a tile grid centred on the player, actors gliding between
 * ticks, facing ticks, health bars, hitsplats and projectile arcs. The first cut of the viewer; the
 * scene's own map and models come later.
 */
export default function ReplayPlayer({ id }: { id: number }) {
  const [replay, setReplay] = useState<Replay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch(`/api/replays/${id}`, { cache: 'no-store' })
      .then(async (r) => (r.ok ? setReplay((await r.json()) as Replay) : setError(r.status === 404 ? 'This replay isn’t there, or isn’t yours to see.' : `Couldn’t load the replay (${r.status}).`)))
      .catch(() => setError('Couldn’t load the replay.'));
  }, [id]);

  const length = replay ? (replay.frames.length - 1) * TICK_MS : 0;

  useEffect(() => {
    if (!playing || !replay) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      setT((v) => {
        const next = v + (now - last);
        return next >= length ? 0 : next;
      });
      last = now;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, replay, length]);

  useEffect(() => {
    const c = canvas.current;
    if (c && replay) draw(c, replay, t);
  }, [replay, t]);

  const seek = useCallback(
    (clientX: number) => {
      const r = bar.current?.getBoundingClientRect();
      if (!r) return;
      setT(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * length);
    },
    [length],
  );

  if (error) return <p className="text-sm text-white/60">{error}</p>;
  if (!replay) return <p className="text-sm text-white/60">Loading the replay…</p>;

  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-4">
      <canvas ref={canvas} width={720} height={720} className="mx-auto block aspect-square w-full max-w-[720px] rounded-lg bg-black/40" />
      <div className="mt-4 flex items-center gap-3">
        <button type="button" onClick={() => setPlaying((p) => !p)} className="rounded-md border border-card-border px-3 py-1 text-sm hover:border-gold">
          {playing ? 'Pause' : 'Play'}
        </button>
        <div
          ref={bar}
          role="slider"
          aria-label="Position"
          aria-valuemin={0}
          aria-valuemax={Math.round(length / 1000)}
          aria-valuenow={Math.round(t / 1000)}
          tabIndex={0}
          className="relative h-2 flex-1 cursor-pointer rounded-full bg-white/10"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setPlaying(false);
            seek(e.clientX);
          }}
          onPointerMove={(e) => e.buttons === 1 && seek(e.clientX)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') setT((v) => Math.min(length, v + TICK_MS));
            if (e.key === 'ArrowLeft') setT((v) => Math.max(0, v - TICK_MS));
          }}
        >
          <div className="absolute inset-y-0 left-0 rounded-full bg-gold" style={{ width: `${length ? (t / length) * 100 : 0}%` }} />
        </div>
        <span className="w-20 text-right text-xs tabular-nums text-white/60">
          {(t / 1000).toFixed(1)}s / {(length / 1000).toFixed(1)}s
        </span>
      </div>
    </div>
  );
}

/** Where an actor stands at a time between two ticks, in 1/128 tiles. */
function at(a: Actor, next: Actor | undefined, f: number): [number, number] {
  return next ? [a[2] + (next[2] - a[2]) * f, a[3] + (next[3] - a[3]) * f] : [a[2], a[3]];
}

function draw(c: HTMLCanvasElement, r: Replay, t: number) {
  const g = c.getContext('2d');
  if (!g) return;
  const i = Math.min(r.frames.length - 1, Math.floor(t / TICK_MS));
  const f = (t - i * TICK_MS) / TICK_MS;
  const frame = r.frames[i];
  const next = r.frames[i + 1];
  const nextBy = new Map((next?.[2] ?? []).map((a) => [a[0], a]));
  const me = frame[2].find((a) => a[0] === 'me');
  const centre = me ? at(me, nextBy.get('me'), f) : [frame[2][0]?.[2] ?? 0, frame[2][0]?.[3] ?? 0];
  const px = c.width / VIEW_TILES;
  const toScreen = (x: number, y: number): [number, number] => [c.width / 2 + ((x - centre[0]) / 128) * px, c.height / 2 - ((y - centre[1]) / 128) * px];

  g.clearRect(0, 0, c.width, c.height);
  g.strokeStyle = COLOURS.grid;
  g.lineWidth = 1;
  const ox = (((centre[0] / 128) % 1) + 1) % 1;
  const oy = (((centre[1] / 128) % 1) + 1) % 1;
  for (let k = -1; k <= VIEW_TILES + 1; k++) {
    const x = c.width / 2 + (k - VIEW_TILES / 2 - ox + 0.5) * px;
    const y = c.height / 2 + (k - VIEW_TILES / 2 + oy - 0.5) * px;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, c.height);
    g.moveTo(0, y);
    g.lineTo(c.width, y);
    g.stroke();
  }

  const where = new Map<string, [number, number]>();
  for (const a of frame[2]) where.set(a[0], toScreen(...at(a, nextBy.get(a[0]), f)));

  // Projectiles fired this tick fly over its 600 ms, from the shooter to the target.
  for (const s of frame[4]) {
    const from = (s[1] && where.get(s[1])) || toScreen(s[3] * 128 + 64, s[4] * 128 + 64);
    const to = (s[2] && where.get(s[2])) || toScreen(s[5] * 128 + 64, s[6] * 128 + 64);
    const p = Math.min(1, f * 1.2);
    g.fillStyle = '#f5d76e';
    g.beginPath();
    g.arc(from[0] + (to[0] - from[0]) * p, from[1] + (to[1] - from[1]) * p - Math.sin(p * Math.PI) * px, px * 0.15, 0, Math.PI * 2);
    g.fill();
  }

  for (const a of frame[2]) {
    const [x, y] = where.get(a[0])!;
    const npc = a[1] >= 0;
    g.fillStyle = a[0] === 'me' ? COLOURS.me : npc ? COLOURS.npc : COLOURS.player;
    g.beginPath();
    g.arc(x, y, px * 0.38, 0, Math.PI * 2);
    g.fill();
    // Facing: 0 is south, a quarter turn (512) west, in the game's 2048 to a turn.
    const ang = (a[4] / 2048) * Math.PI * 2;
    g.strokeStyle = 'rgba(0,0,0,0.7)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x - Math.sin(ang) * px * 0.38, y + Math.cos(ang) * px * 0.38);
    g.stroke();
    if (a[9] > 0 && a[8] >= 0) {
      const w = px * 0.9;
      g.fillStyle = '#a00';
      g.fillRect(x - w / 2, y - px * 0.75, w, 4);
      g.fillStyle = '#0c0';
      g.fillRect(x - w / 2, y - px * 0.75, (w * a[8]) / a[9], 4);
    }
    if (npc) {
      g.fillStyle = 'rgba(255,255,255,0.6)';
      g.font = '10px sans-serif';
      g.textAlign = 'center';
      g.fillText(String(a[1]), x, y + px * 0.75);
    }
  }

  // Hitsplats land at the start of their tick and fade over it.
  g.textAlign = 'center';
  g.font = 'bold 12px sans-serif';
  for (const h of frame[3]) {
    const p = where.get(h[0]);
    if (!p) continue;
    g.globalAlpha = 1 - f * 0.6;
    g.fillStyle = h[1] > 0 ? COLOURS.hit : COLOURS.zero;
    g.beginPath();
    g.arc(p[0], p[1] - px * 0.2, px * 0.3, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.fillText(String(h[1]), p[0], p[1] - px * 0.2 + 4);
    g.globalAlpha = 1;
  }
}
