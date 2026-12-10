'use client';

import { useState } from 'react';

import { Segmented, Switch } from './settings/controls';
import { SNAKES_JUMP_KINDS, type SnakesJumpKind, type SnakesRules } from '@/lib/gameModes/rules';
import { JUMP_KINDS, clearJumpOn, landingFor, ownRoad, placeJumpOn, toggleRingOn, type RoadEdit } from '@/lib/gameModes/snakes';

type What = 'plain' | 'up' | 'down';

const KINDS_UP = SNAKES_JUMP_KINDS.filter((k) => JUMP_KINDS[k].up);
const KINDS_DOWN = SNAKES_JUMP_KINDS.filter((k) => !JUMP_KINDS[k].up);

/**
 * The road, step by step: pick a step to put a shortcut, a skull or a Ring of life on it, and
 * where a jump lands. The first edit copies the road placed for you in, so nothing moves that the
 * host didn't touch. Read-only once the event starts (the API refuses a change then too).
 */
export default function SnakesRoadEditor({
  rules,
  n,
  seed,
  labels,
  locked,
  onChange,
}: {
  rules: SnakesRules;
  n: number;
  seed: number;
  /** Step → its tile's name (index 0 is step 1). */
  labels: string[];
  locked: boolean;
  onChange: (patch: Pick<SnakesRules, 'jumps' | 'ringSteps'>) => void;
}) {
  const [sel, setSel] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const road = ownRoad(rules, n, seed);
  const jumpAt = new Map(road.jumps.map((j) => [j.from, j]));
  const landsAt = new Map(road.jumps.map((j) => [j.to, j]));
  const rings = rules.ring === 'tiles' ? new Set(road.ringSteps) : new Set<number>();
  const label = (s: number) => labels[s - 1] ?? `Step ${s}`;

  const apply = (edit: RoadEdit) => {
    if (!edit.ok) return setErr(edit.error);
    setErr(null);
    onChange({ jumps: edit.jumps, ringSteps: rules.ring === 'tiles' ? edit.ringSteps : rules.ringSteps });
  };

  const here = sel != null ? jumpAt.get(sel) ?? null : null;
  const what: What = here ? (JUMP_KINDS[here.kind].up ? 'up' : 'down') : 'plain';

  const setWhat = (w: What) => {
    if (sel == null || w === what) return;
    if (w === 'plain') return apply(clearJumpOn(rules, n, seed, sel));
    const kind: SnakesJumpKind = w === 'up' ? KINDS_UP[0] : KINDS_DOWN[0];
    const reach = Math.max(3, Math.min(15, Math.round(n / 8)));
    const to = landingFor(rules, n, seed, sel, kind, w === 'up' ? Math.min(n, sel + reach) : Math.max(1, sel - reach));
    if (to == null) return setErr(w === 'up' ? 'There is nowhere further along for a shortcut from here to land.' : 'There is nowhere earlier for a skull from here to knock back to.');
    apply(placeJumpOn(rules, n, seed, { from: sel, to, kind }));
  };
  const step = (dir: -1 | 1) => (here ? landingFor(rules, n, seed, here.from, here.kind, here.to, dir) : null);

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="text-[13px] font-medium">The road</div>
        <p className="text-[12px] text-text-muted">
          {locked ? 'Fixed now the event has started.' : 'Pick a step to put a shortcut, a skull or a ring on it.'}
        </p>
      </div>
      <ol className="mt-2 flex flex-wrap gap-1.5" aria-label="Steps on the road">
        {Array.from({ length: n }, (_, i) => i + 1).map((s) => {
          const j = jumpAt.get(s);
          const land = landsAt.get(s);
          const up = j ? JUMP_KINDS[j.kind].up : null;
          const tone =
            up === true ? 'border-accent-green/70 bg-accent-green/15 text-accent-green-light'
            : up === false ? 'border-red-500/70 bg-red-500/15 text-red-300'
            : land ? `border-dashed ${JUMP_KINDS[land.kind].up ? 'border-accent-green/60' : 'border-red-500/60'} text-foreground/85`
            : 'border-card-border text-text-muted';
          const desc = j ? `${JUMP_KINDS[j.kind].short}, ${up ? 'up' : 'back'} to ${j.to}` : land ? `${JUMP_KINDS[land.kind].short} from ${land.from} lands here` : null;
          return (
            <li key={s}>
              <button
                type="button"
                disabled={locked}
                onClick={() => { setSel(sel === s ? null : s); setErr(null); }}
                aria-pressed={sel === s}
                aria-label={`Step ${s}: ${label(s)}${desc ? `. ${desc}` : ''}${rings.has(s) ? '. Ring of life' : ''}`}
                title={`${s}: ${label(s)}${desc ? `\n${desc}` : ''}${rings.has(s) ? '\nRing of life' : ''}`}
                className={`relative flex h-10 min-w-10 items-center justify-center rounded-lg border px-1 text-[12px] tabular-nums transition-colors enabled:hover:border-gold/60 disabled:cursor-default ${tone} ${sel === s ? 'outline outline-2 outline-offset-1 outline-gold' : ''}`}
              >
                {j ? `${s}${up ? '↑' : '↓'}` : s}
                {rings.has(s) && <span aria-hidden className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-brown-dark bg-gold" />}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-text-muted">
        <span><span className="text-accent-green-light">12↑</span> shortcut</span>
        <span><span className="text-red-300">30↓</span> skull</span>
        <span>dashed: where one lands</span>
        {rules.ring === 'tiles' && <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-gold" />Ring of life</span>}
      </div>

      {sel != null && !locked && (
        <div className="mt-3 space-y-3 rounded-xl border border-card-border bg-brown-dark/60 p-3">
          <div className="text-[13px]">
            <span className="font-medium">Step {sel}</span> <span className="text-text-muted">{label(sel)}</span>
          </div>
          {sel === 1 ? (
            <p className="text-[12.5px] text-text-muted">Step 1 stays a plain tile: every team starts by playing it.</p>
          ) : (
            <Segmented<What>
              label={`What is on step ${sel}`}
              value={what}
              options={[{ value: 'plain', label: 'Plain tile' }, { value: 'up', label: 'Shortcut' }, { value: 'down', label: 'Skull' }]}
              onChange={setWhat}
              showHint={false}
            />
          )}
          {here && (
            <>
              <Segmented<SnakesJumpKind>
                label={what === 'up' ? 'Which shortcut' : 'Which skull'}
                value={here.kind}
                options={(what === 'up' ? KINDS_UP : KINDS_DOWN).map((k) => ({ value: k, label: JUMP_KINDS[k].short }))}
                onChange={(kind) => apply(placeJumpOn(rules, n, seed, { ...here, kind }))}
                showHint={false}
              />
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <span className="text-text-muted">{what === 'up' ? 'Up to' : 'Back to'}</span>
                <div className="inline-flex items-center rounded-xl border border-card-border bg-brown-dark p-1">
                  <button
                    type="button"
                    aria-label="An earlier step"
                    disabled={step(-1) == null}
                    onClick={() => { const to = step(-1); if (to != null) apply(placeJumpOn(rules, n, seed, { ...here, to })); }}
                    className="min-h-9 min-w-9 rounded-lg text-foreground hover:bg-card-bg-hover disabled:opacity-30"
                  >
                    ‹
                  </button>
                  <span className="min-w-10 text-center font-medium tabular-nums text-gold" aria-live="polite">{here.to}</span>
                  <button
                    type="button"
                    aria-label="A later step"
                    disabled={step(1) == null}
                    onClick={() => { const to = step(1); if (to != null) apply(placeJumpOn(rules, n, seed, { ...here, to })); }}
                    className="min-h-9 min-w-9 rounded-lg text-foreground hover:bg-card-bg-hover disabled:opacity-30"
                  >
                    ›
                  </button>
                </div>
                <span className="text-text-muted">{label(here.to)}</span>
              </div>
            </>
          )}
          {!here && rules.ring === 'tiles' && (
            <div className="flex items-center justify-between gap-3 text-[13px]">
              <span>Hands out a Ring of life</span>
              <Switch on={rings.has(sel)} onChange={() => apply(toggleRingOn(rules, n, seed, sel))} label={`Ring of life on step ${sel}`} />
            </div>
          )}
          {err && <p role="alert" className="text-[12.5px] text-red-300">{err}</p>}
        </div>
      )}
    </div>
  );
}
