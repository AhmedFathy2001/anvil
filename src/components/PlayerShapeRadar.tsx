import type { PlayerShape } from '@/lib/playerShape';
import { SectionHead } from '@/components/character/arcade/parts';

/**
 * A player's shape, as a hexagon.
 *
 * Six percentiles, each measured against the clan rather than the game — "ahead of 80% of us at
 * bossing" lands instantly where 42,000,000 XP doesn't. The point is the SILHOUETTE: a spike toward
 * bossing with a flat skilling edge says what kind of account this is in one glance, which is the
 * question a captain has and a rank never answers.
 *
 * An axis with nothing behind it is drawn at the centre and greyed in the legend rather than filled
 * with a zero — never having done a clue is not the same as being bad at clues.
 */

const SIZE = 220;
const CENTER = SIZE / 2;
const RADIUS = SIZE / 2 - 34;
const RINGS = [25, 50, 75, 100];

/** Axis i's point at `pct` of the way out, starting at 12 o'clock and going clockwise. */
function point(index: number, total: number, pct: number): { x: number; y: number } {
  const angle = (Math.PI * 2 * index) / total - Math.PI / 2;
  const r = (RADIUS * Math.max(0, Math.min(100, pct))) / 100;
  return { x: CENTER + r * Math.cos(angle), y: CENTER + r * Math.sin(angle) };
}

const polygon = (pts: { x: number; y: number }[]) => pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

export default function PlayerShapeRadar({ shape, rsn }: { shape: PlayerShape; rsn: string }) {
  if (shape.empty) return null;

  const axes = shape.axes;
  const total = axes.length;
  const filled = axes.map((a, i) => point(i, total, a.pct ?? 0));
  const outline = axes.map((_, i) => point(i, total, 100));

  return (
    // The profile's own section: its heading over one tile (arcade/parts SectionHead, WeekTile's wash).
    <section>
      <SectionHead title="Player shape" aside="against the clan, not the game" />
      <div
        className="arc-rise relative overflow-hidden rounded-2xl border border-card-border bg-card-bg p-4 sm:p-5"
        style={{ background: 'linear-gradient(160deg, #e0aa1e1c, var(--card-bg) 55%)' }}
      >
      <p className="mb-3 text-[12px] text-text-muted">
        Each edge is where {rsn} sits among the {shape.tracked} members we hold numbers for. It says what
        kind of account this is, not how good it is.
      </p>

      <div className="flex flex-wrap items-center gap-5">
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className="h-[220px] w-[220px] shrink-0"
          role="img"
          aria-label={`${rsn}'s shape across ${axes.map((a) => a.label).join(', ')}`}
        >
          {RINGS.map((ring) => (
            <polygon
              key={ring}
              points={polygon(axes.map((_, i) => point(i, total, ring)))}
              className="fill-none stroke-card-border"
              strokeWidth={1}
            />
          ))}
          {outline.map((p, i) => (
            <line key={i} x1={CENTER} y1={CENTER} x2={p.x} y2={p.y} className="stroke-card-border" strokeWidth={1} />
          ))}
          <polygon points={polygon(filled)} className="arc-rise fill-gold/25 stroke-gold" strokeWidth={2} />
          {filled.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r={2.5} className="fill-gold" />
          ))}
          {axes.map((axis, i) => {
            const p = point(i, total, 118);
            return (
              <text
                key={axis.key}
                x={p.x}
                y={p.y}
                textAnchor={p.x > CENTER + 4 ? 'start' : p.x < CENTER - 4 ? 'end' : 'middle'}
                dominantBaseline="middle"
                className="fill-current text-[9px] text-text-muted"
              >
                {axis.label}
              </text>
            );
          })}
        </svg>

        <ul className="grid min-w-[13rem] flex-1 gap-2 text-sm">
          {axes.map((axis) => (
            <li key={axis.key} className="flex items-center gap-2.5">
              <span className="w-20 shrink-0 text-[10px] font-bold uppercase tracking-[0.12em] text-text-muted">{axis.label}</span>
              <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-black/40 ring-1 ring-white/5">
                <span className="arc-fill block h-full rounded-full" style={{ width: `${axis.pct ?? 0}%`, background: 'linear-gradient(90deg, #7a5f18, #e0aa1e 60%, #ffd35c)' }} />
              </span>
              <span className="w-24 shrink-0 text-right text-xs font-bold tabular-nums">
                {axis.pct == null ? (
                  <span className="text-text-muted">not tracked</span>
                ) : axis.standing ? (
                  <span className="text-text-muted">
                    #{axis.standing.position} of {axis.standing.of}
                  </span>
                ) : (
                  <span className="font-black text-gold">top {Math.max(1, 100 - axis.pct)}%</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </div>
      </div>
    </section>
  );
}
