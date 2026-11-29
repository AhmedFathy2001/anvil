import type { ReactNode } from 'react';

import ClanLink from '@/components/ClanLink';
import { formatCompareValue, type CompareRow, type Leader } from '@/lib/compare';
import type { Badge, Highlight, Round, Side, Target, TargetChallenge } from '@/lib/compareMatch';
import { SIDE } from './CompareParts';

// The match's server-drawn pieces: the scoreline, the titles each side earned, and what's within reach.

/** The titles one side earned, as small plaques under their name. */
export function BadgeRow({ badges, side, align }: { badges: Badge[]; side: Side; align: 'left' | 'right' }) {
  const mine = badges.filter((b) => b.side === side);
  if (mine.length === 0) return null;
  return (
    <div className={`mt-2 flex flex-wrap gap-1.5 ${align === 'right' ? 'justify-end' : ''}`}>
      {mine.map((b) => (
        <span
          key={b.key}
          title={b.why}
          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${
            side === 'a' ? 'border-gold/40 bg-gold/10 text-gold' : 'border-[#8fb4d4]/40 bg-[#8fb4d4]/10 text-[#8fb4d4]'
          }`}
        >
          {b.title}
        </span>
      ))}
    </div>
  );
}

function challengeHref(rsn: string, c: TargetChallenge): string {
  const q = new URLSearchParams({ rsn, kind: c.kind });
  if (c.kind === 'drop') {
    q.set('item', String(c.item.id));
    q.set('itemName', c.item.name);
  } else q.set('stat', c.stat);
  // clan-prefix: platform -- head-to-head lives on the apex
  return `/challenges?${q.toString()}`;
}

/**
 * What each side could take back soon, side by side. A target the viewer can chase themselves (it is
 * their character) offers a head-to-head on it: the other player still has to accept.
 */
export function WithinReach({
  targets,
  names,
  canChallenge,
}: {
  targets: Target[];
  names: { a: string; b: string };
  canChallenge: { a: boolean; b: boolean };
}) {
  if (targets.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-center gap-2.5 text-lg font-semibold">
        <span className="h-5 w-1 rounded-full bg-gold" />
        Within reach
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {(['a', 'b'] as const).map((s) => {
          const mine = targets.filter((t) => t.side === s);
          return (
            <div key={s} className="flex flex-col gap-2">
              <div className={`text-xs font-semibold ${SIDE[s].text}`}>{names[s]} can</div>
              {mine.length === 0 ? (
                <p className="rounded-xl border border-dashed border-card-border px-4 py-3 text-xs text-text-dim">Nothing close: every gap is a long one.</p>
              ) : (
                mine.map((t) => (
                  <div key={t.text} className="flex items-center gap-3 rounded-xl border border-card-border bg-card-bg px-4 py-2.5">
                    <div className="flex h-9 w-1 shrink-0 flex-col justify-end overflow-hidden rounded-full bg-brown-light/60" aria-hidden>
                      <div className={`w-full ${SIDE[s].bg}`} style={{ height: `${Math.round(Math.min(1, Math.max(0.1, t.close)) * 100)}%`}} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm">{t.text}</div>
                      <div className="font-mono text-xs text-text-dim">{t.detail}</div>
                    </div>
                    {t.challenge && canChallenge[s] && (
                      <ClanLink
                        href={challengeHref(names[s === 'a' ? 'b' : 'a'], t.challenge)}
                        className="shrink-0 rounded-lg border border-gold/40 px-2.5 py-1 text-xs text-gold hover:bg-gold/10"
                      >
                        Challenge
                      </ClanLink>
                    )}
                  </div>
                ))
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const RGB = { a: '224,170,30', b: '143,180,212' } as const;

/** The headline numbers as a fight poster's tale of the tape: small, both sides, the bigger one lit. */
export function TaleOfTheTape({ rows }: { rows: CompareRow[] }) {
  return (
    <div className="grid grid-cols-2 gap-px sm:grid-cols-3">
      {rows.map((r) => (
        <div key={r.label} className="px-4 py-2.5 text-center">
          <div className="text-[10px] uppercase tracking-[0.2em] text-text-dim">{r.label}</div>
          <div className="mt-0.5 flex items-baseline justify-center gap-2 font-mono text-sm tabular-nums">
            <span className={r.leader === 'a' ? `${SIDE.a.text} font-bold` : 'text-text-muted'}>{formatCompareValue(r.a, r.format)}</span>
            <span className="text-[10px] text-text-dim">:</span>
            <span className={r.leader === 'b' ? `${SIDE.b.text} font-bold` : 'text-text-muted'}>{formatCompareValue(r.b, r.format)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * A round's headline: who took it and by how much, then each side's knockout, the place they won by
 * the most, drawn big.
 */
export function RoundRecap({
  round,
  names,
  highlights,
  icon,
}: {
  round: Round;
  names: { a: string; b: string };
  highlights: Highlight[];
  icon: (h: Highlight) => string | null;
}) {
  const w = round.winner;
  const line =
    w === 'a' || w === 'b'
      ? `${names[w]} takes ${round.label.toLowerCase()}, ${round[w]} to ${round[w === 'a' ? 'b' : 'a']}`
      : w === 'tie'
        ? `${round.label} is a draw, ${round.a} each`
        : `No ${round.label.toLowerCase()} to fight over yet`;
  const mine = highlights.filter((h) => h.round === round.key);
  return (
    <div className="mb-4">
      <h2 className={`display text-xl font-semibold ${w === 'a' ? SIDE.a.text : w === 'b' ? SIDE.b.text : ''}`}>{line}</h2>
      {mine.length > 0 && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {(['a', 'b'] as const).map((s) => {
            const h = mine.find((x) => x.side === s);
            if (!h) return <div key={s} className="hidden sm:block" />;
            const src = icon(h);
            return (
              <div
                key={s}
                className={`arena-rise relative flex items-center gap-4 overflow-hidden rounded-xl border px-4 py-3 ${s === 'a' ? 'border-gold/40' : 'border-[#8fb4d4]/40'} ${s === 'b' ? 'sm:flex-row-reverse sm:text-right' : ''}`}
                style={{ background: `linear-gradient(${s === 'a' ? '90deg' : '270deg'}, rgba(${RGB[s]},0.18), rgba(${RGB[s]},0.02))`, animationDelay: s === 'b' ? '120ms' : '0ms' }}
              >
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-brown-dark/60">
                  {src ? (
                    // eslint-disable-next-line @next/next/no-img-element -- remote game sprites, tiny and cached
                    <img src={src} alt="" className="max-h-10 max-w-10 object-contain [image-rendering:pixelated]" />
                  ) : null}
                </div>
                <div className="min-w-0">
                  <div className={`text-[10px] font-semibold uppercase tracking-[0.25em] ${SIDE[s].text}`}>{names[s]}&apos;s knockout</div>
                  <div className="truncate text-sm font-semibold">{h.label}</div>
                  <div className="font-mono text-lg font-bold tabular-nums">{h.score}</div>
                  <div className="text-xs text-text-dim">{h.margin}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * One square of a round's board: the sprite, both numbers, and the tile washed in the leader's
 * colour, stronger the wider the margin. `edge` is 0 (level) to 1 (a shutout).
 */
export function BoardTile({
  src,
  label,
  a,
  b,
  leader,
  edge,
  title,
}: {
  src: string | null;
  label: ReactNode;
  a: ReactNode;
  b: ReactNode;
  leader: Leader | null;
  edge: number;
  title?: string;
}) {
  const side = leader === 'a' || leader === 'b' ? leader : null;
  const alpha = side ? 0.08 + Math.min(1, Math.max(0, edge)) * 0.32 : 0;
  return (
    <div
      title={title}
      className={`flex h-full flex-col items-center gap-1 rounded-lg border px-1.5 pb-1.5 pt-2 text-center ${
        side === 'a' ? 'border-gold/40' : side === 'b' ? 'border-[#8fb4d4]/40' : 'border-card-border bg-card-bg'
      }`}
      style={side ? { background: `rgba(${RGB[side]},${alpha.toFixed(2)})` } : undefined}
    >
      <span className="flex h-8 items-center">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- remote game sprites, tiny and cached
          <img src={src} alt="" loading="lazy" className="max-h-8 max-w-8 object-contain [image-rendering:pixelated]" />
        ) : null}
      </span>
      <span className="w-full truncate text-[11px] text-text-muted">{label}</span>
      <span className="flex items-baseline gap-1 font-mono text-xs tabular-nums">
        <span className={leader === 'a' ? `${SIDE.a.text} font-bold` : 'text-text-muted'}>{a}</span>
        <span className="text-[9px] text-text-dim">:</span>
        <span className={leader === 'b' ? `${SIDE.b.text} font-bold` : 'text-text-muted'}>{b}</span>
      </span>
    </div>
  );
}

/** How decisive a win is, 0 (level) to 1 (the other side has none). */
export function edgeOf(a: number | null | undefined, b: number | null | undefined): number {
  const x = Math.max(0, a ?? 0);
  const y = Math.max(0, b ?? 0);
  const hi = Math.max(x, y);
  return hi > 0 ? Math.abs(x - y) / hi : 0;
}
