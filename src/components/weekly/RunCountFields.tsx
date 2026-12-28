'use client';

// "Count": a boss of the week on a run boss (Doom, Sol Heredit, Zuk, Jad) can score its waves instead
// of its kills (lib/runCount). Kills stay the default; the other two read the plugin's run reports.

import Checkbox from '@/components/Checkbox';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import { DEEPER_TOP, runCountCredit, runCountWords, type RunCount } from '@/lib/runCount';
import { RUN_DEPTH, type RunId } from '@/lib/tileConditions';

export interface RunCountValue {
  by: 'kc' | 'waves' | 'runs';
  from: number;
  /** waves only; null = no end. */
  upTo: number | null;
  /** waves only: a wave is worth its own number, not one. */
  deeper?: boolean;
}

export const DEFAULT_RUN_COUNT: RunCountValue = { by: 'kc', from: 1, upTo: null };

/** What the server is sent, or null for kills. */
export function runCountPayload(v: RunCountValue): RunCount | null {
  if (v.by === 'runs') return { by: 'runs', from: v.from };
  if (v.by === 'waves') return { by: 'waves', ...(v.from > 1 ? { from: v.from } : {}), ...(v.upTo != null ? { upTo: v.upTo } : {}), ...(v.deeper ? { deeper: true } : {}) };
  return null;
}

/** "Waves cleared (waves 1 to 8 count)", or null for kills. */
export function runCountSummary(run: RunId, v: RunCountValue): string | null {
  const rule = runCountPayload(v);
  return rule ? runCountWords(run, rule) : null;
}

export function RunCountFields({ run, value, onChange }: { run: RunId; value: RunCountValue; onChange: (v: RunCountValue) => void }) {
  const d = RUN_DEPTH[run];
  const example = Math.min(8, d.max);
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
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-sm">
          <span>{Unit}s</span>
          <NumberInput value={value.from} onChange={(n) => onChange({ ...value, from: n })} min={d.min} max={d.max} fallback={1} aria-label={`First ${d.word} that counts`} className="w-16" />
          <span>to</span>
          <NumberInput
            value={value.upTo ?? 0}
            onChange={(n) => onChange({ ...value, upTo: n > 0 ? n : null })}
            min={0}
            max={d.max}
            fallback={0}
            aria-label={`Last ${d.word} that counts (0 for no end)`}
            className="w-16"
          />
          <span className="text-text-muted">count (0 = no end)</span>
        </div>
      )}
      {value.by === 'waves' && (
        <div className="mt-3">
          <Checkbox
            checked={!!value.deeper}
            onChange={(deeper) => onChange({ ...value, deeper })}
            label={`Deeper ${d.word}s are worth more`}
            description={`${Unit} 1 is 1 point, ${d.word} 2 is 2${DEEPER_TOP[run] ? `, up to ${DEEPER_TOP[run]} from ${d.word} ${DEEPER_TOP[run]} on` : ' and so on'}. One run to ${d.word} ${example} is ${runCountCredit({ by: 'waves', deeper: true }, example, run)} points; ${example} runs that stop at ${d.word} 1 are ${example}.`}
          />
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
