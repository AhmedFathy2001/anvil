'use client';

import { useEffect, useState } from 'react';

import type { Needs, Rank, Req } from '@/lib/rankLadders';
import { noNeeds } from '@/lib/rankList';

import { NeedsEditor, ReqList, unfinished } from './NeedsEditor';
import { Choice, people, RANKS_API, send, type LaddersView } from './shared';

export interface EarnDraft {
  needs: Needs;
  keep: Req[];
  keepOn: boolean;
}

const EMPTY: Needs = { all: [], any: [] };
/** Asks for nothing, yet isn't staff-given: everyone below it is listed as ready. Only older lists have these. */
const openToAll = (rank: Rank | null) => !!rank && !rank.staffOnly && noNeeds(rank.needs);

export function earnDraft(rank: Rank | null): EarnDraft {
  return { needs: !rank || rank.staffOnly ? EMPTY : rank.needs, keep: rank?.keep ?? [], keepOn: (rank?.keep.length ?? 0) > 0 };
}

/** The draft as it is stored: a rank that asks for nothing is one staff give. */
export function earnChange(rank: Rank | null, d: EarnDraft): Pick<Rank, 'needs' | 'keep' | 'staffOnly'> {
  return { needs: d.needs, keep: d.keepOn ? d.keep : [], staffOnly: noNeeds(d.needs) && !openToAll(rank) };
}

export function earnProblem(d: EarnDraft): string | null {
  if (d.needs.any.some((g) => g.of.length === 0)) return 'One of the choices is empty. Add something to it or remove it.';
  return unfinished([...d.needs.all, ...d.needs.any.flatMap((g) => g.of), ...(d.keepOn ? d.keep : [])]);
}

/** How to become this rank, how many people meet that today, and what it takes to stay. */
export default function EarnSide({ name, rank, lowest, draft, view, onChange }: { name: string; rank: Rank | null; lowest: boolean; draft: EarnDraft; view: LaddersView; onChange: (d: EarnDraft) => void }) {
  const meets = useMeets(draft);
  return (
    <div>
      <h3 className="mb-1.5 text-sm font-semibold">How to become {withArticle(name)}</h3>
      {noNeeds(draft.needs) && (
        <p className="text-[13px] text-text-muted">
          {lowest
            ? 'Everyone starts here.'
            : openToAll(rank)
              ? 'Nothing is needed, so everyone below this rank is listed as ready for it.'
              : 'Staff decide. Add something they need, and Anvil tells you who has earned it.'}
        </p>
      )}
      <NeedsEditor needs={draft.needs} view={view} onChange={(needs) => onChange({ ...draft, needs })} />
      {meets && <p className="mt-2 text-[13px] text-accent-green-light">{meets}</p>}
      <div className="mt-4">
        <Choice
          label={`To stay ${withArticle(name)}`}
          value={draft.keepOn ? 'keep' : 'free'}
          options={[
            { value: 'free', label: 'Nothing, it’s kept for good' },
            { value: 'keep', label: 'They have to keep something up' },
          ]}
          onChange={(v) => onChange({ ...draft, keepOn: v === 'keep' })}
        />
        {draft.keepOn && (
          <div className="mt-1.5">
            <ReqList reqs={draft.keep} view={view} onChange={(keep) => onChange({ ...draft, keep })} />
          </div>
        )}
      </div>
    </div>
  );
}

export const withArticle = (name: string) => `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;

/** Counts today's members against the needs as they are being edited. Nothing is saved. */
function useMeets(draft: EarnDraft): string | null {
  const ask = noNeeds(draft.needs) || earnProblem({ ...draft, keepOn: false }) ? '' : JSON.stringify(draft.needs);
  const [got, setGot] = useState<{ ask: string; text: string } | null>(null);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    const t = setTimeout(async () => {
      const ladder = { id: 'preview', name: 'Preview', kind: 'ingame', ranks: [{ id: 'r', name: 'Rank', needs: JSON.parse(ask) }] };
      const { data } = await send<{ counts: Record<string, { meet: number; staff: number; almost: number }> }>(`${RANKS_API}/preview`, 'POST', { ladder });
      const c = data?.counts.r;
      if (!live || !c) return;
      const parts = [c.meet === 0 ? 'Nobody meets all of this today' : `${people(c.meet)} ${c.meet === 1 ? 'meets' : 'meet'} all of this today`];
      if (c.staff) parts.push(`${c.staff} ${c.staff === 1 ? 'needs' : 'need'} your check`);
      if (c.almost) parts.push(`${c.almost} ${c.almost === 1 ? 'is' : 'are'} close`);
      setGot({ ask, text: `${parts.join(', ')}.` });
    }, 900);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [ask]);
  return got && got.ask === ask ? got.text : null;
}
