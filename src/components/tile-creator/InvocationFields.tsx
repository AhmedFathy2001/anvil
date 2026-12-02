'use client';

/**
 * ToA invocation rules for a tile (lib/toaInvocations): each invocation, grouped as the game's
 * Invocations tab groups them, is a chip that cycles Either, Must have, Must avoid. Plus the choice
 * for a run whose read isn't confirmed.
 */
import Checkbox from '@/components/Checkbox';
import { cn } from '@/lib/utils';
import {
  INVOCATION_GROUPS,
  INVOCATIONS_BEST_EFFORT,
  TIMER_INVOCATIONS,
  invocationRuleError,
  invocationRuleSentence,
  type InvocationRule,
} from '@/lib/toaInvocations';

type State = '' | 'need' | 'avoid';
const NEXT: Record<State, State> = { '': 'need', need: 'avoid', avoid: '' };
const WORD: Record<State, string> = { '': 'either', need: 'must have', avoid: 'must avoid' };

export default function InvocationFields({ rule, onChange, disabled }: { rule: InvocationRule; onChange: (r: InvocationRule) => void; disabled?: boolean }) {
  const state = (n: string): State => (rule.need?.includes(n) ? 'need' : rule.avoid?.includes(n) ? 'avoid' : '');
  const set = (n: string, v: State) => {
    const need = (rule.need ?? []).filter((x) => x !== n);
    const avoid = (rule.avoid ?? []).filter((x) => x !== n);
    if (v === 'need') need.push(n);
    if (v === 'avoid') avoid.push(n);
    onChange({ ...(need.length ? { need } : {}), ...(avoid.length ? { avoid } : {}), ...(rule.unconfirmed ? { unconfirmed: rule.unconfirmed } : {}) });
  };
  const err = invocationRuleError(rule);
  const sentence = invocationRuleSentence(rule);
  const timer = (rule.need ?? []).some((n) => TIMER_INVOCATIONS.includes(n));
  return (
    <div className="space-y-3">
      <p className="text-xs text-text-muted">{INVOCATIONS_BEST_EFFORT}</p>
      <p className="text-xs text-text-muted">Tap an invocation to cycle it: must have, must avoid, then either again.</p>
      {INVOCATION_GROUPS.map((g) => (
        <div key={g.name} className="space-y-1">
          <p className="text-xs font-medium text-foreground/85">
            {g.name}
            {g.one && <span className="font-normal text-text-muted"> (only one can be on)</span>}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {g.items.map(([name]) => {
              const s = state(name);
              return (
                <button
                  key={name}
                  type="button"
                  disabled={disabled}
                  onClick={() => set(name, NEXT[s])}
                  aria-label={`${name}: ${WORD[s]}`}
                  title={`${name}: ${WORD[s]}`}
                  className={cn(
                    'min-h-9 rounded-full border px-3 py-1 text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
                    s === 'need' && 'border-accent-green/60 bg-accent-green/15 text-foreground',
                    s === 'avoid' && 'border-red-400/60 bg-red-400/10 text-foreground line-through decoration-red-400/70',
                    s === '' && 'border-card-border bg-brown-dark text-text-muted hover:text-foreground',
                  )}
                >
                  {s === 'need' ? 'Must have: ' : s === 'avoid' ? 'Must avoid: ' : ''}
                  {name}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {timer && <p className="text-xs text-text-muted">A timer invocation counts only when it was met: a missed timer lowers the raid level, so a raid ending below the level it started at is refused.</p>}
      <Checkbox
        checked={rule.unconfirmed === 'allow'}
        onChange={(on: boolean) => onChange({ ...rule, unconfirmed: on ? 'allow' : undefined })}
        disabled={disabled}
        label="Count a run whose invocations aren't confirmed"
        description="Off: a run is refused when the last set seen doesn't add up to the level the raid started at, and the note says why. On: the last set seen is trusted."
        className="text-xs"
      />
      {sentence && !err && <p className="text-xs text-foreground/85"><span className="text-text-muted">Reads as: </span>{sentence}.</p>}
      {err && <p className="text-xs text-red-400">{err}</p>}
    </div>
  );
}
