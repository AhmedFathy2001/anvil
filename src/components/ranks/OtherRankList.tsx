'use client';

import { useState } from 'react';

import Checkbox from '@/components/Checkbox';
import Input from '@/components/Input';
import Select, { type SelectOption } from '@/components/Select';
import type { Ladder, Rank } from '@/lib/rankLadders';
import { needWords, noNeeds } from '@/lib/rankList';

import CheckSettings from './CheckSettings';
import EarnSide, { earnChange, earnDraft, earnProblem, type EarnDraft } from './EarnSide';
import { Dim, RankLine, RankTableHead, sentence } from './RankTable';
import { Btn, Card, FieldLabel, Fold, newId, type LaddersView } from './shared';

type SaveLadder = (next: Ladder | null) => Promise<string | null>;

/**
 * Ranks that exist only as Discord roles (or a second in-game list an older setup made): the same list
 * as the in-game ranks, but the clan names and orders these itself.
 */
export default function OtherRankList({ ladder, view, onSave }: { ladder: Ladder; view: LaddersView; onSave: SaveLadder }) {
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<Rank | null>(null);
  const [error, setError] = useState<string | null>(null);
  const discord = ladder.kind === 'discord';
  const labels = labelsOf(view);
  const shown = [...ladder.ranks].reverse();
  const lowest = ladder.ranks[0]?.id;

  const store = async (l: Ladder | null) => {
    const failed = await onSave(l);
    setError(failed);
    return failed;
  };
  const move = (id: string, d: 1 | -1) => {
    const i = ladder.ranks.findIndex((r) => r.id === id);
    const j = i + d;
    if (j < 0 || j >= ladder.ranks.length) return;
    const ranks = [...ladder.ranks];
    [ranks[i], ranks[j]] = [ranks[j], ranks[i]];
    void store({ ...ladder, ranks });
  };
  const roleName = (id: string | null) => (id ? `@${view.roles.find((r) => r.id === id)?.name ?? 'a role'}` : null);

  return (
    <Card title={ladder.name} side={discord ? 'These exist only in Discord. Anvil gives the role.' : 'Another list for your in-game ranks.'}>
      <RankTableHead who={false} />
      <ul>
        {adding && (
          <li className="border-t border-card-border-soft py-3">
            <OtherRankEditor rank={adding} ladder={ladder} view={view} lowest={ladder.ranks.length === 0} onSave={(r) => store({ ...ladder, ranks: [...ladder.ranks, r] })} onClose={() => setAdding(null)} />
          </li>
        )}
        {shown.map((r) => (
          <RankLine
            key={r.id}
            name={r.name}
            who=""
            gets={roleName(r.roleId) ? <span className="text-gold">{roleName(r.roleId)}</span> : <Dim>Nothing</Dim>}
            earn={r.staffOnly ? <Dim>Staff decide</Dim> : noNeeds(r.needs) ? <Dim>{r.id === lowest ? 'Everyone starts here' : 'Nothing needed'}</Dim> : sentence(needWords(r.needs, labels))}
            open={open === r.id}
            onToggle={() => setOpen(open === r.id ? null : r.id)}
          >
            <OtherRankEditor
              rank={r}
              ladder={ladder}
              view={view}
              lowest={r.id === lowest}
              onSave={(next) => store({ ...ladder, ranks: ladder.ranks.map((x) => (x.id === r.id ? next : x)) })}
              onClose={() => setOpen(null)}
              onMove={(d) => move(r.id, d)}
              onRemove={() => void store({ ...ladder, ranks: ladder.ranks.filter((x) => x.id !== r.id) })}
            />
          </RankLine>
        ))}
      </ul>
      {ladder.ranks.length === 0 && !adding && <p className="py-2 text-sm text-text-muted">No ranks here yet. Add the lowest one first.</p>}
      {error && <p role="alert" className="mt-2 text-[13px] text-accent-red">{error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {!adding && <Btn onClick={() => setAdding({ id: newId(), name: '', roleId: null, staffOnly: true, needs: { all: [], any: [] }, keep: [] })}>+ Add a rank</Btn>}
      </div>
      <div className="mt-2">
        <Fold title="More settings">
          <ListSettings ladder={ladder} onSave={store} />
        </Fold>
      </div>
    </Card>
  );
}

export const labelsOf = (view: LaddersView) => ({
  skill: (k: string) => view.metrics.skills.find((s) => s.key === k)?.label ?? k,
  boss: (k: string) => view.metrics.bosses.find((s) => s.key === k)?.label ?? k,
});

function ListSettings({ ladder, onSave }: { ladder: Ladder; onSave: SaveLadder }) {
  const [name, setName] = useState(ladder.name);
  const [sure, setSure] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="block w-64 max-w-full">
          <FieldLabel>Name of this list</FieldLabel>
          <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        {name.trim() && name.trim() !== ladder.name && <Btn onClick={() => void onSave({ ...ladder, name: name.trim() })}>Save name</Btn>}
      </div>
      <CheckSettings ladder={ladder} onSave={onSave} />
      {ladder.kind === 'discord' && <Checkbox checked={ladder.auto} onChange={(auto) => void onSave({ ...ladder, auto })} label="Give the role on the day of the check, without asking staff" />}
      <Btn tone="red" onClick={() => (sure ? void onSave(null) : setSure(true))}>
        {sure ? 'Press again to remove it for good' : 'Remove this list'}
      </Btn>
    </div>
  );
}

function OtherRankEditor({ rank, ladder, view, lowest, onSave, onClose, onMove, onRemove }: { rank: Rank; ladder: Ladder; view: LaddersView; lowest: boolean; onSave: (r: Rank) => Promise<string | null>; onClose: () => void; onMove?: (d: 1 | -1) => void; onRemove?: () => void }) {
  const [name, setName] = useState(rank.name);
  const [roleId, setRoleId] = useState(rank.roleId);
  const [start] = useState(() => earnDraft(rank));
  const [earn, setEarn] = useState<EarnDraft>(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const roleOptions: SelectOption[] = [{ value: '', label: 'No Discord role' }, ...view.roles.map((r) => ({ value: r.id, label: `@${r.name}` }))];

  async function save() {
    const clean = name.trim();
    const taken = ladder.ranks.some((r) => r.id !== rank.id && r.name.toLowerCase() === clean.toLowerCase());
    const problem = !clean ? 'Give the rank a name.' : taken ? 'There is already a rank with that name.' : earnProblem(earn);
    if (problem) return setError(problem);
    setBusy(true);
    const changed = JSON.stringify(earn) !== JSON.stringify(start);
    const failed = await onSave({ ...rank, name: clean, roleId, ...(changed ? earnChange(rank, earn) : {}) });
    setBusy(false);
    if (failed) setError(failed);
    else onClose();
  }

  return (
    <div>
      <div className="grid gap-x-7 gap-y-6 lg:grid-cols-2">
        <div className="space-y-3">
          <label className="block">
            <FieldLabel>Name</FieldLabel>
            <Input value={name} maxLength={40} placeholder="e.g. Bronze" onChange={(e) => setName(e.target.value)} />
          </label>
          {ladder.kind === 'discord' && (
            <div>
              <FieldLabel>Role in Discord</FieldLabel>
              <Select value={roleId ?? ''} onChange={(v) => setRoleId(v || null)} options={roleOptions} searchable ariaLabel="Role in Discord" />
              <p className="mt-1.5 text-[12.5px] text-text-muted">Someone holds the role of their highest rank here, not the ones below it.</p>
            </div>
          )}
        </div>
        <EarnSide name={name.trim() || 'new rank'} rank={rank} lowest={lowest} draft={earn} view={view} onChange={(d) => { setError(null); setEarn(d); }} />
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Btn tone="gold" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : `Save ${name.trim() || 'rank'}`}
        </Btn>
        <Btn onClick={onClose} disabled={busy}>Cancel</Btn>
        {onMove && (
          <>
            <Btn onClick={() => onMove(1)} disabled={busy}>Move up</Btn>
            <Btn onClick={() => onMove(-1)} disabled={busy}>Move down</Btn>
          </>
        )}
        {onRemove && (
          <Btn tone="red" onClick={() => (sure ? onRemove() : setSure(true))} disabled={busy}>
            {sure ? 'Press again to remove' : 'Remove'}
          </Btn>
        )}
        {error && <p role="alert" className="text-[13px] text-accent-red">{error}</p>}
      </div>
    </div>
  );
}
