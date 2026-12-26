'use client';

// "Give me a tile": ideas for one square, by name, kind or length. Skips anything already on the board.

import { useState } from 'react';
import Input from '@/components/Input';
import { BANDS, candidates } from '@/lib/boardGen/board';
import { hoursText, nextSeed, pointsOf, rowOf, seeded, shuffled, titleOf, TRACK_TEXT } from '@/lib/boardGen/deal';
import { MIX_NAMES, MIXES, type DealtTile, type GeneratorData, type Mix } from '@/lib/boardGen/types';
import type { TileCsvRow } from '@/lib/csvTiles';
import { btn, btnGold, Field, LevelTag, Pic, Seg } from '@/components/boardGen/parts';

const TIMES = ['Under 2 h', '2 to 6 h', '6 to 16 h', 'Over 16 h'];
const keyOf = (t: DealtTile) => `${t.task.id}:${t.n}`;

export default function OneTileTab({ data, noun, seed: first, busy, onAdd }: { data: GeneratorData; noun: string; seed: number; busy: boolean; onAdd: (rows: TileCsvRow[], label: string) => Promise<boolean> }) {
  const [kind, setKind] = useState<'any' | Mix>('any');
  const [time, setTime] = useState(1);
  const [query, setQuery] = useState('');
  const [seed, setSeed] = useState(first);
  // What was added here stays on screen, marked, though the board now covers it.
  const [added, setAdded] = useState<string[]>([]);
  const [taken] = useState(() => new Set([...data.alsoTaken, ...data.squares.flatMap((s) => s.families)]));

  const q = query.trim().toLowerCase();
  const rand = seeded(seed);
  const bandOf = (h: number) => BANDS.findIndex((b, i) => h < b[1] || i === BANDS.length - 1);
  const matches = candidates(data.pool, data.habits?.pace).filter((c) =>
    q
      ? `${titleOf(c)} ${c.task.groupName}`.toLowerCase().includes(q) && (c.task.kind === 'drop' || c.task.kind === 'feat' || c.hours <= 75)
      : c.task.star && (kind === 'any' || c.task.mix === kind) && c.hours >= BANDS[time][0] && (c.hours < BANDS[time][1]) && !taken.has(c.task.family),
  );
  // One idea per boss or skill; a search shows one per length too.
  const seen = new Set<string>();
  const ideas = shuffled(matches, rand).filter((c) => {
    const k = q ? `${c.task.id}:${bandOf(c.hours)}` : c.task.family;
    return !seen.has(k) && seen.add(k);
  });
  const shown = q ? [...ideas].sort((a, b) => a.hours - b.hours).slice(0, 24) : ideas.slice(0, 6);
  const left = data.room;

  return (
    <div className="space-y-5">
      <p className="text-sm text-text-muted">For one {noun}, or a few. It skips anything already on your board. {data.grid ? `${left} blank ${left === 1 ? 'square' : 'squares'} left.` : ''}</p>
      <div className="flex flex-wrap gap-x-6 gap-y-4">
        <div className="w-full sm:w-72">
          <Field label="Something you have in mind">
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Zulrah, Slayer, Tombs of Amascut" aria-label="Something you have in mind" />
          </Field>
        </div>
        {!q && (
          <>
            <Field label="Or a kind"><Seg<'any' | Mix> label="Kind" value={kind} options={[['any', 'Anything'], ...MIXES.map((m) => [m, MIX_NAMES[m]] as const)]} onChange={setKind} /></Field>
            <Field label="How long it takes"><Seg label="How long it takes" value={time} options={TIMES.map((t, i) => [i, t] as const)} onChange={setTime} /></Field>
          </>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((t) => {
          const done = added.includes(keyOf(t));
          return (
            <article key={keyOf(t)} className="flex flex-col gap-3 rounded-xl border border-card-border bg-brown-dark p-4">
              <div className="flex items-start gap-3">
                <Pic src={t.task.icon} size={40} />
                <div className="min-w-0">
                  <h3 className="font-bold leading-snug">{titleOf(t)}</h3>
                  <p className="text-sm text-text-muted">{data.pointsMode ? `${pointsOf(t)} points, about` : 'About'} {hoursText(t.hours)}. {TRACK_TEXT[t.task.track]}.</p>
                  {!done && taken.has(t.task.family) && <p className="text-sm text-amber-300">Your board already has one like this.</p>}
                </div>
              </div>
              <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
                <LevelTag level={t.task.level} />
                <button
                  type="button"
                  disabled={busy || done || left < 1}
                  onClick={async () => {
                    if (await onAdd([rowOf(t, data.pointsMode ? pointsOf(t) : null)], titleOf(t))) setAdded((a) => [...a, keyOf(t)]);
                  }}
                  className={done ? btn : btnGold}
                >
                  {done ? 'On the board' : `Add ${noun}`}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      {!shown.length && <p className="text-sm text-text-muted">{q ? `Nothing here matches "${query.trim()}". You can still make it by hand from the board.` : 'Nothing left of that kind and length. Try another.'}</p>}
      {!q && shown.length > 0 && <button type="button" onClick={() => setSeed(nextSeed(seed))} className={btn}>Show others</button>}
    </div>
  );
}
