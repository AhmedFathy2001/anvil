'use client';

import { useState } from 'react';

import Input from '@/components/Input';
import type { Pick, Run } from '@/components/PollOptionPicker';
import Select from '@/components/Select';
import HuntFields, { DEFAULT_HUNT, huntPayload, huntUnchosen, type HuntFormValue } from '@/components/weekly/HuntFields';
import { cleanOptionName, MAX_ANSWER } from '@/lib/clanPolls';
import { huntFormFromConfig, huntFormName } from '@/lib/huntForm';
import { defaultHuntTitle, huntFromInput, huntLine, huntTargetsLabel, isRush, type HuntConfig } from '@/lib/itemHunt';

const blank = (kind: 'rush' | 'hunt'): HuntFormValue => (kind === 'rush' ? { ...DEFAULT_HUNT, rule: 'rush' } : DEFAULT_HUNT);

/** A hunt option's form: as it was filled in here, or read back from the rules the server keeps. */
export const huntFormOf = (p: Pick): HuntFormValue => p.form ?? huntFormFromConfig(p.hunt as HuntConfig);
export const huntKindOf = (p: Pick): 'rush' | 'hunt' => (huntFormOf(p).rule === 'rush' ? 'rush' : 'hunt');

/**
 * A Boss Rush or an item hunt as one option of a poll: the event form's own fields, the same rules checked
 * the same way. `editing` changes one that is already in the poll.
 */
export default function PollHuntBuilder({ kind, runs, editing, onDone, onCancel }: { kind: 'rush' | 'hunt'; runs: Run[]; editing?: Pick; onDone: (p: Pick) => void; onCancel?: () => void }) {
  const [value, setValue] = useState<HuntFormValue>(() => (editing ? huntFormOf(editing) : blank(kind)));
  const [name, setName] = useState(editing?.name ?? '');
  const [from, setFrom] = useState('');
  const [error, setError] = useState<string | null>(null);
  const word = kind === 'rush' ? 'Boss Rush' : 'item hunt';
  const earlier = runs.filter((r) => r.hunt && isRush(r.hunt) === (kind === 'rush'));

  function done() {
    const missing = huntUnchosen(value);
    if (kind === 'hunt' && missing) return setError(`Choose where ${missing.name} counts from.`);
    const hunt = huntPayload(value);
    const checked = huntFromInput(hunt);
    if (!checked.ok) return setError(checked.error);
    onDone({
      type: 'hunt',
      metric: editing?.metric ?? `h${Math.random().toString(36).slice(2, 10)}`,
      name: cleanOptionName(name) ?? undefined,
      label: defaultHuntTitle(checked.config).slice(0, MAX_ANSWER),
      about: huntLine(checked.config, huntTargetsLabel(checked.config)),
      hunt,
      form: value,
      setup: editing?.setup,
    });
  }

  return (
    <div className="space-y-4">
      {!editing && earlier.length > 0 && (
        <label className="block max-w-sm">
          <span className="mb-1 block text-xs text-text-muted">Start from</span>
          <Select
            value={from}
            onChange={(v) => {
              setFrom(v);
              const run = earlier.find((r) => String(r.id) === v);
              setValue(run?.hunt ? huntFormFromConfig(run.hunt) : blank(kind));
              setError(null);
            }}
            options={[{ value: '', label: `A new ${word}` }, ...earlier.map((r) => ({ value: String(r.id), label: r.title }))]}
          />
        </label>
      )}
      <HuntFields
        value={value}
        onChange={(v) => {
          setValue(v);
          setError(null);
        }}
        kind={kind}
      />
      <div className="flex flex-wrap items-end gap-3 border-t border-card-border pt-4">
        <label className="min-w-52 flex-1">
          <span className="mb-1 block text-xs text-text-muted">What the poll calls it</span>
          <Input value={name} maxLength={MAX_ANSWER} placeholder={huntFormName(value).slice(0, MAX_ANSWER)} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="button" onClick={done} className="min-h-11 rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark">
          {editing ? 'Save changes' : 'Add to the poll'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="min-h-11 px-2 text-sm text-text-muted hover:text-gold">
            Cancel
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </div>
  );
}
