'use client';

import { useMemo, useState } from 'react';

import Select, { type SelectOption } from '@/components/Select';
import type { Rank } from '@/lib/rankLadders';
import type { RankRow } from '@/lib/rankList';
import type { RankRule, StaffSuggestion } from '@/lib/rankRules';

import EarnSide, { earnChange, earnDraft, earnProblem, withArticle, type EarnDraft } from './EarnSide';
import { Btn, Choice, FieldLabel, LinkBtn, newId, STAFF_LABEL, type LaddersView, type RulesView } from './shared';

const blankRule = (rank: string): RankRule => ({ id: `r${newId()}`, rank, mode: 'up', roleId: null, keep: false, staff: 'none', staffAuto: false, rankNum: null, autoBy: null });
const hex = (n: number) => (n ? `#${n.toString(16).padStart(6, '0')}` : undefined);

/** One in-game rank, opened: what it gets on the left, how to earn it on the right, one Save. */
export default function RankEditor({
  row,
  lowest,
  rules,
  view,
  onSave,
  onClose,
  onMove,
  onTakeOff,
}: {
  row: RankRow;
  lowest: boolean;
  rules: RulesView;
  view: LaddersView;
  /** What changed; resolves to the reason when it didn't save. */
  onSave: (change: { rules?: RankRule[]; rank?: Pick<Rank, 'needs' | 'keep' | 'staffOnly'> }) => Promise<string | null>;
  onClose: () => void;
  /** Only for a rank the game hasn't placed. */
  onMove?: (dir: -1 | 1) => void;
  /** Only for a rank the clan no longer has. */
  onTakeOff?: () => void;
}) {
  const [start] = useState(() => ({ gives: row.rules.length > 0 ? row.rules : [blankRule(row.key)], earn: earnDraft(row.rank) }));
  const [gives, setGives] = useState<RankRule[]>(start.gives);
  const [earn, setEarn] = useState<EarnDraft>(start.earn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const roleOptions: SelectOption[] = useMemo(() => [{ value: '', label: 'No Discord role' }, ...rules.roles.map((r) => ({ value: r.id, label: `@${r.name}`, dot: hex(r.color) }))], [rules.roles]);

  const givesChanged = JSON.stringify(gives) !== JSON.stringify(start.gives);
  const earnChanged = JSON.stringify(earn) !== JSON.stringify(start.earn);
  const patch = (id: string, p: Partial<RankRule>) => {
    setError(null);
    setGives(gives.map((g) => (g.id === id ? { ...g, ...p } : g)));
  };

  async function save() {
    const problem = earnChanged ? earnProblem(earn) : null;
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    const failed = await onSave({
      ...(givesChanged ? { rules: gives.filter((g) => g.roleId || g.staff !== 'none') } : {}),
      ...(earnChanged ? { rank: earnChange(row.rank, earn) } : {}),
    });
    setBusy(false);
    if (failed) setError(failed);
    else onClose();
  }

  return (
    <div>
      {row.gone && (
        <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-gold">
          Your clan has no rank called {row.name} in game any more. If you renamed it, set the new rank up and take this one off the list.
          {onTakeOff && <Btn onClick={onTakeOff}>Take it off the list</Btn>}
        </p>
      )}
      <div className="grid gap-x-7 gap-y-6 lg:grid-cols-2">
        {!row.gone && (
          <div>
            <h3 className="mb-1.5 text-sm font-semibold">What {withArticle(row.name)} gets</h3>
            <div className="space-y-5">
              {gives.map((g, i) => (
                <div key={g.id} className={`space-y-3 ${i > 0 ? 'border-t border-card-border-soft pt-4' : ''}`}>
                  <div>
                    <FieldLabel>Role in Discord</FieldLabel>
                    <Select value={g.roleId ?? ''} options={roleOptions} onChange={(v) => patch(g.id, { roleId: v || null })} ariaLabel="Role in Discord" searchable disabled={busy} />
                  </div>
                  <div>
                    <FieldLabel>Role on Anvil</FieldLabel>
                    <Select
                      value={g.staff}
                      options={(Object.keys(STAFF_LABEL) as StaffSuggestion[]).map((k) => ({ value: k, label: k === 'none' ? 'No role on Anvil' : STAFF_LABEL[k] }))}
                      onChange={(v) => patch(g.id, { staff: v as StaffSuggestion })}
                      ariaLabel="Role on Anvil"
                      disabled={busy}
                    />
                  </div>
                  {g.staff !== 'none' && (
                    <div>
                      <Choice
                        label="The Anvil role, when they reach this rank"
                        value={g.staffAuto ? 'auto' : 'ask'}
                        options={[
                          { value: 'ask', label: 'Ask me first' },
                          { value: 'auto', label: 'Give it automatically' },
                        ]}
                        onChange={(v) => patch(g.id, { staffAuto: v === 'auto' })}
                        disabled={busy}
                      />
                      {g.staffAuto && (
                        <p className="mt-1.5 text-[12.5px] text-text-muted">
                          They go back to what they had when their rank drops or they leave. Roles you give by hand are never changed, and nobody is made owner.
                        </p>
                      )}
                    </div>
                  )}
                  {(g.roleId || g.staff !== 'none') && (
                    <Choice
                      label="Given to"
                      value={g.mode}
                      options={[
                        { value: 'up', label: `${row.name} and above` },
                        { value: 'eq', label: `${row.name} only` },
                      ]}
                      onChange={(mode) => patch(g.id, { mode })}
                      disabled={busy}
                    />
                  )}
                  {g.roleId &&
                    (rules.remove ? (
                      <Choice
                        label="If they are demoted"
                        value={g.keep ? 'keep' : 'take'}
                        options={[
                          { value: 'take', label: 'Take the Discord role back' },
                          { value: 'keep', label: 'Let them keep it' },
                        ]}
                        onChange={(v) => patch(g.id, { keep: v === 'keep' })}
                        disabled={busy}
                      />
                    ) : (
                      <p className="text-[12.5px] text-text-muted">If they are demoted they keep the Discord role. You can change that for every rank under More settings.</p>
                    ))}
                </div>
              ))}
              {(gives.length > 1 || gives[0]?.roleId) && (
                <div className="flex flex-wrap gap-x-4">
                  <LinkBtn onClick={() => setGives([...gives, blankRule(row.key)])} disabled={busy}>
                    + Add another role
                  </LinkBtn>
                  {gives.length > 1 && (
                    <LinkBtn onClick={() => setGives(gives.slice(0, -1))} disabled={busy}>
                      Remove the last one
                    </LinkBtn>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
        <EarnSide name={row.name} rank={row.rank} lowest={lowest} draft={earn} view={view} onChange={(d) => { setError(null); setEarn(d); }} />
      </div>
      {onMove && (
        <div className="mt-5 flex flex-wrap items-center gap-2 text-[13px] text-text-muted">
          The game hasn’t told Anvil where this rank goes yet.
          <Btn onClick={() => onMove(-1)} disabled={busy}>Move up</Btn>
          <Btn onClick={() => onMove(1)} disabled={busy}>Move down</Btn>
        </div>
      )}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Btn tone="gold" onClick={() => void save()} disabled={busy || (!givesChanged && !earnChanged)}>
          {busy ? 'Saving…' : `Save ${row.name}`}
        </Btn>
        <Btn onClick={onClose} disabled={busy}>Cancel</Btn>
        {error && <p role="alert" className="text-[13px] text-accent-red">{error}</p>}
      </div>
    </div>
  );
}
