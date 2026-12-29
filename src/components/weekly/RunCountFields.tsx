'use client';

// "Count": a boss of the week on a run boss (Doom, Sol Heredit, Zuk, Jad) can score its waves instead
// of its kills (lib/runCount). Kills stay the default; the other two read the plugin's run reports.

import Checkbox from '@/components/Checkbox';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import { MAX_BONUS, runCountCredit, runCountWords, type RunBonus, type RunCount } from '@/lib/runCount';
import { RUN_DEPTH, type RunId } from '@/lib/tileConditions';

export interface RunCountValue {
  by: 'kc' | 'waves' | 'runs';
  from: number;
  /** waves only; null = no end. */
  upTo: number | null;
  /** waves only: a run that reaches this wave counts whole, one that stops before it adds nothing. Used instead of `from`. */
  min?: number;
  /** waves only: extra for every so many in one run. */
  bonus?: RunBonus;
}

export const DEFAULT_RUN_COUNT: RunCountValue = { by: 'kc', from: 1, upTo: null };

/** What the server is sent, or null for kills. */
export function runCountPayload(v: RunCountValue): RunCount | null {
  if (v.by === 'runs') return { by: 'runs', from: v.from };
  if (v.by === 'waves') return { by: 'waves', ...(v.from > 1 ? { from: v.from } : {}), ...(v.upTo != null ? { upTo: v.upTo } : {}), ...(v.min != null ? { min: v.min } : {}), ...(v.bonus ? { bonus: v.bonus } : {}) };
  return null;
}

/** "Waves cleared (waves 1 to 8 count)", or null for kills. */
export function runCountSummary(run: RunId, v: RunCountValue): string | null {
  const rule = runCountPayload(v);
  return rule ? runCountWords(run, rule) : null;
}

export function RunCountFields({ run, value, onChange }: { run: RunId; value: RunCountValue; onChange: (v: RunCountValue) => void }) {
  const d = RUN_DEPTH[run];
  const rule = runCountPayload(value);
  // One number to start at; `min` holds it when reaching it counts the whole run, `from` when only the rest does.
  const whole = value.min != null;
  const start = value.min ?? value.from;
  // What the settings do, worked out by the rule itself: just short of the start, at it, a little past it, and the first two bonuses.
  const last = Math.min(d.max, value.upTo ?? d.max);
  const shown = [...(start > 1 ? [start - 1, start, start + 2] : []), ...(value.bonus ? [1, 2].map((n) => value.from - 1 + value.bonus!.every * n) : [])].filter((w) => w >= start - 1 && w <= last);
  const examples = rule ? [...new Set(shown)].sort((a, b) => a - b).map((w) => `A run to ${d.word} ${w} counts ${runCountCredit(rule, w)}.`).join(' ') : '';
  const Unit = `${d.word[0].toUpperCase()}${d.word.slice(1)}`;
  return (
    <div>
      <label className="block text-sm font-medium text-foreground/70 mb-1.5">Count</label>
      <Select
        value={value.by}
        onChange={(v) => {
          const by = v === 'waves' || v === 'runs' ? v : 'kc';
          // A run reaching a wave starts at the deep end a clan usually means (delve 8, wave 6); a range starts at 1.
          onChange({ by, from: by === 'runs' ? Math.min(d.max, run === 'doom' ? 8 : 6) : 1, upTo: null });
        }}
        ariaLabel="What the competition counts"
        options={[
          { value: 'kc', label: 'Kills (kill count)' },
          { value: 'waves', label: `${Unit}s cleared` },
          { value: 'runs', label: `Runs reaching a ${d.word}` },
        ]}
      />
      {value.by === 'waves' && (
        <div className="mt-3 space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="flex items-center gap-1.5">
              Start at {d.word}
              <NumberInput value={start} onChange={(n) => onChange(whole ? { ...value, min: n } : { ...value, from: n })} min={d.min} max={d.max} fallback={1} aria-label={`${Unit} to start at`} className="w-16" />
            </span>
            <span className="flex items-center gap-1.5">
              Stop after
              <NumberInput value={value.upTo ?? 0} onChange={(n) => onChange({ ...value, upTo: n > 0 ? n : null })} min={0} max={d.max} fallback={0} aria-label={`Last ${d.word} that counts (0 for no end)`} className="w-16" />
              <span className="text-text-muted">0 = no end</span>
            </span>
          </div>
          {start > 1 && (
            <Select
              ariaLabel="What a run counts"
              value={whole ? 'whole' : 'from'}
              onChange={(v) => onChange(v === 'whole' ? { ...value, from: 1, min: start } : { ...value, from: start, min: undefined })}
              options={[
                { value: 'from', label: `Count only the ${d.word}s from ${start} on` },
                { value: 'whole', label: `Count the whole run once it reaches ${d.word} ${start}` },
              ]}
            />
          )}
          <Checkbox
            checked={!!value.bonus}
            onChange={(on) => onChange({ ...value, bonus: on ? { every: Math.min(8, d.max), add: 1 } : undefined })}
            label="Bonus for going deep in one run"
            description={`So one long run beats starting over at ${d.word} 1.`}
          />
          {value.bonus && (
            <div className="mt-2 space-y-1.5 text-sm">
              <div className="flex flex-wrap items-center gap-1.5">
                <span>Every</span>
                <NumberInput value={value.bonus.every} onChange={(every) => onChange({ ...value, bonus: { ...value.bonus!, every } })} min={2} max={d.max} fallback={Math.min(8, d.max)} aria-label={`${Unit}s in one run for a bonus`} className="w-16" />
                <span>{d.word}s in one run add</span>
                <NumberInput value={value.bonus.add} onChange={(add) => onChange({ ...value, bonus: { ...value.bonus!, add } })} min={1} max={MAX_BONUS} fallback={1} aria-label={`Extra ${d.word}s a bonus adds`} className="w-16" />
                <span>extra</span>
              </div>
            </div>
          )}
          {examples && <p className="mt-2 text-[13px] text-text-muted">{examples}</p>}
        </div>
      )}
      {value.by === 'runs' && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-sm">
          <span>A run that reaches {d.word}</span>
          <NumberInput value={value.from} onChange={(n) => onChange({ ...value, from: n })} min={d.min} max={d.max} fallback={d.min} aria-label={`${Unit} a run must reach`} className="w-16" />
          <span className="text-text-muted">or deeper counts one</span>
        </div>
      )}
      <p className="mt-1.5 text-xs text-text-muted">
        {value.by === 'kc'
          ? `Kills off the hiscores, like any boss. Or count ${d.word}s instead, read from the Anvil plugin.`
          : `Read from the Anvil plugin as each run ends, a run that ends in a death included: players without the plugin score nothing. The hiscores only count finished runs, so they aren't used.`}
      </p>
    </div>
  );
}
