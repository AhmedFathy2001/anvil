'use client';

import type { ReactNode } from 'react';

import { clanFetch } from '@/lib/clanFetch';
import { clanRankIcon } from '@/lib/clanRankIcons';
import type { GearSpec, Ladder, ReviewEntry } from '@/lib/rankLadders';
import type { RankRule, StaffSuggestion } from '@/lib/rankRules';

/** GET /api/admin/ranks: what ranks need, and who has earned one. */
export interface LaddersView {
  ladders: Ladder[];
  reviews: { id: number; ladderId: string; reviewAt: string; entries: ReviewEntry[] }[];
  roles: { id: string; name: string }[];
  botReady: boolean;
  channels: { id: string; name: string; parentName: string | null }[];
  staffChannel: string | null;
  /** Lowest first, in the game's order. */
  rosterRanks: { name: string; count: number }[];
  members: { id: number; rsn: string; rank: string | null }[];
  metrics: { skills: { key: string; label: string }[]; bosses: { key: string; label: string }[] };
  gearPresets: { key: string; label: string; gear: GearSpec }[];
  gearNames: Record<number, string>;
  points: { on: boolean; windowDays: number };
}

/** GET /api/admin/discord/rank-rules: what ranks get. */
export interface RulesView {
  rules: RankRule[];
  order: string[];
  /** Ranks whose place comes from the game; the rest can be moved by hand. */
  fromGame: string[];
  /** The game sent every rank the clan has, so one that isn't in fromGame is gone. */
  complete: boolean;
  remove: boolean;
  rosterRanks: Record<string, number>;
  roles: { id: string; name: string; color: number }[];
  suggestions: { userId: number; name: string; rank: string; current: StaffSuggestion; suggested: StaffSuggestion }[];
}

export const RANKS_API = '/api/admin/ranks';
export const RULES_API = '/api/admin/discord/rank-rules';
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const STAFF_LABEL: Record<StaffSuggestion, string> = { none: 'None', editor: 'Tile editor', moderator: 'Moderator', treasurer: 'Treasurer', admin: 'Admin' };
export const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
export const newId = () => Math.random().toString(36).slice(2, 10);
export const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** Send JSON to a clan API: what came back, or the reason it didn't work. */
export async function send<T>(url: string, method: string, body: unknown): Promise<{ data: T; error?: undefined } | { data?: undefined; error: string }> {
  const res = await clanFetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  const out = (await res?.json().catch(() => null)) as (T & { error?: string }) | null;
  if (res?.ok && out) return { data: out };
  return { error: out?.error ?? 'That didn’t save. Try again.' };
}

export function Btn({ children, onClick, disabled, tone = 'plain' }: { children: ReactNode; onClick: () => void; disabled?: boolean; tone?: 'plain' | 'gold' | 'red' }) {
  const cls =
    tone === 'gold'
      ? 'bg-gold font-semibold text-brown-dark'
      : tone === 'red'
        ? 'border border-card-border text-accent-red hover:border-accent-red/50'
        : 'border border-card-border hover:border-gold/50';
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`rounded-lg px-3 py-1.5 text-[13px] disabled:opacity-50 max-sm:min-h-10 ${cls}`}>
      {children}
    </button>
  );
}

/** A plain text button in gold. */
export function LinkBtn({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="text-[13px] text-gold hover:text-gold-light disabled:opacity-50 max-sm:min-h-10">
      {children}
    </button>
  );
}

/** One of a few, shown as buttons side by side. */
export function Choice<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label}>
      <FieldLabel>{label}</FieldLabel>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            disabled={disabled}
            onClick={() => value !== o.value && onChange(o.value)}
            className={`rounded-lg border px-3 py-1.5 text-[13px] disabled:opacity-50 max-sm:min-h-10 ${value === o.value ? 'border-gold text-gold' : 'border-card-border text-text-muted hover:text-foreground'}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function FieldLabel({ children }: { children: ReactNode }) {
  return <span className="mb-1.5 block text-[12.5px] text-text-muted">{children}</span>;
}

export function Card({ title, side, gold, children, id }: { title: string; side?: ReactNode; gold?: boolean; children: ReactNode; id?: string }) {
  return (
    <section id={id} className={`scroll-mt-24 rounded-xl border bg-card-bg p-5 ${gold ? 'border-gold/50' : 'border-card-border'}`}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="text-base font-semibold">{title}</h2>
        {side && <div className="text-[13px] text-text-muted">{side}</div>}
      </div>
      {children}
    </section>
  );
}

/** A quiet fold: one line until it is opened. */
export function Fold({ title, children, id }: { title: ReactNode; children: ReactNode; id?: string }) {
  return (
    <details id={id} className="group scroll-mt-24">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1 text-[13px] text-text-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="transition-transform group-open:rotate-90">›</span>
        {title}
      </summary>
      <div className="pb-1 pt-2">{children}</div>
    </details>
  );
}

/** The rank's icon as in game; an empty box for a title the game has no drawing for, so names line up. */
export function RankIcon({ rank }: { rank: string }) {
  const src = clanRankIcon(rank);
  if (!src) return <span className="h-[13px] w-[13px] shrink-0" />;
  // eslint-disable-next-line @next/next/no-img-element -- a 13px game sprite, served by the wiki proxy
  return <img src={src} alt="" width={13} height={13} loading="lazy" className="shrink-0 object-contain [image-rendering:pixelated]" />;
}
