'use client';

// Small pieces the three generator tabs share.

import { useCallback, useState, type ReactNode } from 'react';
import { LEVELS, type ContentLevel } from '@/lib/contentLevels';
import type { PoolTask } from '@/lib/boardGen/types';
import { cn } from '@/lib/utils';

export function Pic({ src, size = 32 }: { src: string | null; size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center" style={{ width: size, height: size }} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src && <img src={src} alt="" loading="lazy" className="max-h-full max-w-full object-contain" />}
    </span>
  );
}

const LEVEL_TINT: Record<ContentLevel, string> = {
  1: 'bg-[#33402c] text-[#c6dfb4]',
  2: 'bg-[#29404a] text-[#b3dbe8]',
  3: 'bg-[#4a3b1c] text-[#f0d28a]',
  4: 'bg-[#56301f] text-[#f6bd9c]',
  5: 'bg-[#582429] text-[#f7b3b3]',
  6: 'bg-[#432a57] text-[#dcc0f5]',
};

export function LevelTag({ level }: { level: ContentLevel }) {
  return (
    <span className={cn('inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold', LEVEL_TINT[level])}>
      {LEVELS[level - 1].name}
    </span>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-xs text-text-muted">{label}</p>
      {children}
    </div>
  );
}

export function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full flex-wrap gap-1 rounded-lg border border-card-border bg-brown-dark p-1">
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === value}
          onClick={() => onChange(v)}
          className={cn('min-h-10 rounded-md px-3 text-sm transition-colors', v === value ? 'bg-gold font-semibold text-brown-dark' : 'text-foreground/80 hover:bg-gold/10 hover:text-foreground')}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export const btn = 'min-h-11 rounded-lg border border-card-border px-3.5 text-sm text-foreground/90 transition-colors hover:border-gold/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45';
export const btnGold = 'min-h-11 rounded-lg bg-gold px-4 text-sm font-bold text-brown-dark transition-colors hover:bg-gold-light disabled:cursor-not-allowed disabled:opacity-45';
export const link = 'min-h-9 text-sm text-gold underline-offset-2 hover:underline';

export function Facts({ title, rows }: { title: string; rows: [string, ReactNode][] }) {
  return (
    <section>
      <h3 className="mb-1 font-bold">{title}</h3>
      <dl className="text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4 border-t border-card-border-soft py-2 first:border-0">
            <dt className="text-text-muted">{k}</dt>
            <dd className="text-right font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Tap to put it back. */
export function LeftOut({ items, onBack }: { items: { key: string; name: string }[]; onBack: (key: string) => void }) {
  if (!items.length) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-3 text-sm text-text-muted">
      Left out:
      {items.map((x) => (
        <button key={x.key} type="button" onClick={() => onBack(x.key)} className={link}>
          {x.name}, put back
        </button>
      ))}
    </p>
  );
}

/** What sits in each tier, straight from the pool being dealt. */
export function LevelGuide({ pool }: { pool: readonly PoolTask[] }) {
  return (
    <div className="space-y-3 rounded-xl border border-card-border bg-brown-dark p-4">
      <p className="max-w-[70ch] text-sm text-text-muted">
        Hours say how long something takes. The tier says how few people can do it, so Hard Mode Theatre and an awakened boss sit above the normal ones. Points use both, and a fight that takes a lot of learning pays for that on top, however quickly it is over. A long grind pays more than a short one, but not in step with the hours: ten hours pay about four times one hour.
      </p>
      {[...LEVELS].reverse().map((l) => {
        const names = [...new Set(pool.filter((t) => t.level === l.level && t.star && (t.kind === 'count' || t.kind === 'feat')).map((t) => t.groupName))].sort();
        return (
          <div key={l.level} className="border-t border-card-border-soft pt-3 text-sm sm:grid sm:grid-cols-[190px_minmax(0,1fr)] sm:gap-4">
            <p>
              <LevelTag level={l.level} />
              <span className="mt-1 block text-xs text-text-muted">The same time pays {l.multiplier}x, never under {l.minPoints} points</span>
            </p>
            <p className="mt-2 leading-6 sm:mt-0">{names.join(', ')}{l.level === 1 ? ', every skill' : ''}</p>
          </div>
        );
      })}
    </div>
  );
}

/** State with a way back. */
export function useUndo<T>(initial: () => T): { state: T; set: (next: T) => void; undo: () => void; steps: number } {
  const [h, setH] = useState<{ now: T; past: T[] }>(() => ({ now: initial(), past: [] }));
  const set = useCallback((next: T) => setH((s) => ({ now: next, past: [...s.past.slice(-29), s.now] })), []);
  const undo = useCallback(() => setH((s) => (s.past.length ? { now: s.past[s.past.length - 1], past: s.past.slice(0, -1) } : s)), []);
  return { state: h.now, set, undo, steps: h.past.length };
}
