'use client';

// A run tile's fields (lib/runKinds): which kind (a delve level or a wave reached), the delve / wave to
// reach in one run, and an optional time at that depth. Stored as a raid tile, never shown as one.

import { AddChip, Chip, ClockInput, ConditionRow, NumberInput } from '@/components/tile-creator/ConditionFields';
import { RUN_KINDS, newRunPick, runKind, runTimeNote } from '@/lib/runKinds';
import type { RunId, TileConditions } from '@/lib/tileConditions';

export default function RunFields({ conditions, onChange, disabled }: { conditions: TileConditions; onChange: (c: TileConditions) => void; disabled?: boolean }) {
  const pick = conditions.raids?.[0] ?? newRunPick();
  const k = runKind(pick.raid as RunId);
  const setPick = (patch: Partial<typeof pick>) => {
    const next = { ...pick, ...patch };
    for (const key of Object.keys(patch) as (keyof typeof pick)[]) if (next[key] == null) delete next[key];
    onChange({ ...conditions, raids: [next] });
  };
  const choose = (id: RunId) => {
    if (id === pick.raid) return;
    // A new run keeps the time; its depth starts at that run's own default.
    onChange({ ...conditions, raids: [{ ...newRunPick(id), ...(pick.under != null ? { under: pick.under } : {}) }] });
  };
  const groups = [...new Set(RUN_KINDS.map((r) => r.label))];

  return (
    <fieldset disabled={disabled} className="flex flex-col gap-3 disabled:opacity-60">
      {groups.map((g) => (
        <div key={g} className="flex flex-col gap-1.5">
          <span className="text-xs text-text-muted">{g}</span>
          <div role="group" aria-label={g} className="flex flex-wrap gap-1.5">
            {RUN_KINDS.filter((r) => r.label === g).map((r) => (
              <Chip key={r.id} pressed={pick.raid === r.id} onClick={() => choose(r.id)}>
                {r.place}
              </Chip>
            ))}
          </div>
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        <span>Reach {k.depth}</span>
        <NumberInput
          value={pick.depth ?? k.depthStart}
          onChange={(n) => setPick({ depth: n ?? k.depthMin })}
          label={`${k.depth} to reach`}
          min={k.depthMin}
          max={k.depthMax}
          className="w-14"
        />
        <span className="text-text-muted">or deeper, in one run ({k.depthMin} to {k.depthMax})</span>
      </div>

      {pick.under == null ? (
        <div>
          <AddChip onClick={() => setPick({ under: 20 * 60 })}>+ Time limit</AddChip>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <ConditionRow onRemove={() => setPick({ under: null })} removeLabel="Remove the time limit">
            <span>
              {k.depth === 'delve' ? 'Delve' : 'Wave'} {pick.depth ?? k.depthStart} cleared in
            </span>
            <ClockInput seconds={pick.under} onChange={(s) => setPick({ under: s ?? pick.under })} label={`Time to ${k.depth} ${pick.depth ?? k.depthStart}`} />
            <span className="text-text-muted">or less</span>
          </ConditionRow>
          <p className="text-xs text-text-muted">{runTimeNote(k.id)}</p>
        </div>
      )}
      <p className="text-xs text-text-muted">
        A run counts at the {k.depth} this tile asks for: dying or leaving later on doesn’t undo it, and one deep run can count on several tiles at different depths. The plugin reports the run when it ends.
      </p>
    </fieldset>
  );
}
