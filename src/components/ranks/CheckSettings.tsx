'use client';

import Select from '@/components/Select';
import type { Ladder } from '@/lib/rankLadders';

import { DAYS, FieldLabel, hourLabel } from './shared';

/** When a list is checked, and how patient it is with someone who stops meeting what their rank needs. */
export default function CheckSettings({ ladder, onSave }: { ladder: Ladder; onSave: (l: Ladder) => Promise<unknown> }) {
  return (
    <div className="flex flex-wrap gap-4">
      <div className="w-40">
        <FieldLabel>Check every</FieldLabel>
        <Select value={String(ladder.reviewDay)} onChange={(v) => void onSave({ ...ladder, reviewDay: Number(v) })} options={DAYS.map((d, i) => ({ value: String(i), label: d }))} ariaLabel="Day of the check" searchable={false} />
      </div>
      <div className="w-32">
        <FieldLabel>At (UTC)</FieldLabel>
        <Select value={String(ladder.reviewHour)} onChange={(v) => void onSave({ ...ladder, reviewHour: Number(v) })} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) }))} ariaLabel="Hour of the check" searchable={false} />
      </div>
      <div className="w-72 max-w-full">
        <FieldLabel>When someone stops keeping their rank up</FieldLabel>
        <Select
          value={String(ladder.dropAfter)}
          onChange={(v) => void onSave({ ...ladder, dropAfter: Number(v) })}
          options={[...new Set([1, 2, 3, 4, ladder.dropAfter])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: n === 1 ? 'Ask me at the first check' : `Ask me after ${n} checks in a row` }))}
          ariaLabel="When someone stops keeping their rank up"
        />
      </div>
    </div>
  );
}
