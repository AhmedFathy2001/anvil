'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

import SettingsCard from './settings/SettingsCard';
import { useSaveBar } from './settings/SaveBar';
import { Segmented, SettingRow } from './settings/controls';
import NumberInput from '@/components/NumberInput';
import { clanFetch } from '@/lib/clanFetch';
import { parseEventRules } from '@/lib/eventRules';
import { DEFAULT_ELIMINATION, type EliminationKnockedOut, type EliminationRules } from '@/lib/gameModes/rules';
import { ELIMINATION_MAX_ROUNDS, cutPlan, cutPlanForRounds, effectiveCuts, eliminationLengthHours, planSentence, roundChoices, teamsPerRound, tilesPerRoundCounts } from '@/lib/gameModes/elimination';
import type { Event } from '@/lib/types';

/**
 * Elimination (rules.elimination, lib/gameModes/elimination), the mockup's "Rounds" card. Up front:
 * how many rounds, how long each is, what happens to knocked-out players, and the cut plan round by
 * round. Under More: tiles per round, the cut plan (worked out from the team
 * count, editable per round), the draft window and the undo window. The defaults play well untouched.
 *
 * The round length, tiles per round and cut plan are fixed when the event starts (the schedule is
 * set then); what happens to knocked-out players and the two windows can change at any time.
 *
 * Saves only its own rules key; the API merges it over the rest and logs the change.
 */
export default function EliminationSettingsPanel({ event, tiles }: { event: Event; tiles: { id: number; label: string; position: number; icon?: string | null }[] }) {
  const router = useRouter();
  const stored = parseEventRules(event.rules).elimination ?? DEFAULT_ELIMINATION;
  const [rules, setRules] = useState<EliminationRules>(stored);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [teamCount, setTeamCount] = useState<number>(event.teamCount ?? 0);

  // The plan is worked out from the teams there are now; read them (the form's count is a fallback).
  useEffect(() => {
    let live = true;
    clanFetch(`/api/events/${event.id}/teams`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: unknown) => {
        if (live && Array.isArray(d) && d.length) setTeamCount(d.length);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [event.id]);

  const started = !!event.startDate && Date.parse(event.startDate) <= Date.now();
  const dirty = JSON.stringify(rules) !== JSON.stringify(stored);
  const inBar = useSaveBar('elimination', 'Elimination', dirty, () => save(), () => setRules(stored));
  const set = (patch: Partial<EliminationRules>) => {
    setRules((r) => ({ ...r, ...patch }));
    setMsg(null);
  };

  const cuts = effectiveCuts(teamCount, rules);
  const per = teamsPerRound(teamCount, cuts);
  const rounds = cuts.length + 1;
  const counts = tilesPerRoundCounts(tiles.length, rounds, rules.tilesPerRound);
  const used = counts.reduce((a, b) => a + b, 0);
  const custom = rules.cuts.length > 0;

  async function save(): Promise<boolean> {
    setSaving(true);
    setMsg(null);
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules: { elimination: rules } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: 'error', text: data.error || 'Could not save the elimination settings.' });
        return false;
      }
      setMsg({ type: 'success', text: started ? 'Saved. Round times and the cut plan were fixed at the start; the rest applies now.' : 'Saved.' });
      router.refresh();
      return true;
    } catch {
      setMsg({ type: 'error', text: 'Could not save the elimination settings.' });
      return false;
    } finally {
      setSaving(false);
    }
  }

  const autoRounds = cutPlan(teamCount).length + 1;
  const pickRounds = (n: number) => set({ cuts: n === autoRounds ? [] : cutPlanForRounds(teamCount, n) });

  const hourOptions = [6, 8, 12].includes(rules.roundHours) ? [6, 8, 12] : [6, 8, 12, rules.roundHours].sort((a, b) => a - b);

  return (
    <SettingsCard
      id="elimination"
      title="Rounds"
      description={
        <>
          Rounds of a few tiles each. At every cut the bottom teams go out; the last round is the final. The cut plan is worked
          out from the team count. Change any round by hand under More.
        </>
      }
      flush
    >
      {teamCount > 3 && (
        <SettingRow title="Rounds" hint={rules.cuts.length ? 'Your own plan.' : `${autoRounds} suits ${teamCount} teams.`}>
          <Segmented
            label="Rounds"
            value={String(rounds)}
            options={(roundChoices(teamCount).includes(rounds) ? roundChoices(teamCount) : [...roundChoices(teamCount), rounds].sort((a, b) => a - b)).map((n) => ({ value: String(n), label: String(n) }))}
            onChange={(v) => pickRounds(Number(v))}
            disabled={started}
            showHint={false}
          />
        </SettingRow>
      )}
      <SettingRow title="Round length" hint={teamCount >= 2 ? `About ${eliminationLengthHours(teamCount, rules)} hours start to finish.` : undefined}>
        <Segmented
          label="Round length"
          value={String(rules.roundHours)}
          options={hourOptions.map((h) => ({ value: String(h), label: `${h}h` }))}
          onChange={(v) => set({ roundHours: Number(v) })}
          disabled={started}
          showHint={false}
        />
      </SettingRow>
      <SettingRow title="Knocked-out players" stack>
        <Segmented<EliminationKnockedOut>
          label="Knocked-out players"
          value={rules.knockedOut}
          options={[
            { value: 'join-lowest', label: 'Join the lowest teams', hint: 'They move to the lowest surviving teams straight after the cut, so nobody stops playing and the field evens out.' },
            { value: 'draft', label: 'Captains draft them', hint: `Teammates back players, captains pick, lowest teams get the most picks. Anyone unpicked after ${rules.draftMinutes} minutes joins the lowest teams.` },
            { value: 'sit-out', label: 'They sit out', hint: 'Their team is out and they stay on it. Their placing still counts.' },
          ]}
          onChange={(v) => set({ knockedOut: v })}
        />
      </SettingRow>

      <div className="border-t border-card-border/70 px-5 py-3">
        <p className="text-[13px] text-foreground/85">{teamCount >= 2 ? `Cut plan for ${planSentence(teamCount, cuts)}` : 'The cut plan appears once the event has at least 2 teams.'}</p>
        {teamCount >= 2 && (
          <ol aria-label="Cut plan" className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
            {per.map((n, i) => {
              const last = i === per.length - 1;
              return (
                <li key={i} className={`min-w-[4.5rem] flex-1 rounded-md border px-2 py-1.5 text-center text-[11px] leading-snug ${last ? 'border-gold/50 bg-gold/10' : 'border-card-border bg-brown-dark'}`}>
                  <div className="font-extrabold text-foreground">{last ? 'Final' : `R${i + 1}`}</div>
                  <div className="text-foreground/85">{n} teams</div>
                  <div className={last ? 'text-gold' : 'text-[#ff9a85]'}>{last ? 'Winner' : `${cuts[i]} out`}</div>
                </li>
              );
            })}
          </ol>
        )}
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore((m) => !m)}
          className="mt-2 min-h-11 text-sm font-medium text-gold hover:underline"
        >
          {more ? 'Less' : 'More'}
        </button>
      </div>

      {more && (
        <>
          <SettingRow
            title="Tiles per round"
            hint={`${rounds} rounds use ${used} of your ${tiles.length} tiles${tiles.length > used ? '; the easiest ones are left out' : tiles.length < rounds * rules.tilesPerRound ? ', spread as evenly as they go' : ''}. The hardest open first.`}
          >
            <NumberInput value={rules.tilesPerRound} min={1} max={20} onChange={(n) => set({ tilesPerRound: n })} disabled={started} className="w-24" aria-label="Tiles per round" />
          </SettingRow>
          <SettingRow
            title="Change a round by hand"
            hint={custom ? 'Your own plan. Teams out after each round; the last round is the final.' : 'Worked out from the team count: about a quarter go out each round, down to a final of 2.'}
            stack
          >
            {teamCount < 2 ? (
              <p className="text-[12.5px] text-text-muted">Add teams to see the plan.</p>
            ) : (
              <div className="space-y-2">
                <ol className="flex flex-wrap gap-2">
                  {cuts.map((c, i) => (
                    <li key={i} className="flex items-center gap-2 rounded-lg border border-card-border bg-brown-dark px-3 py-1.5">
                      <span className="text-xs text-text-muted">R{i + 1}, {per[i]} teams,</span>
                      <NumberInput
                        value={c}
                        min={0}
                        max={Math.max(0, per[i] - 2)}
                        disabled={started}
                        onChange={(n) => {
                          const next = [...cuts];
                          next[i] = Math.max(0, Math.round(n));
                          set({ cuts: next });
                        }}
                        className="w-16"
                        aria-label={`Teams out after round ${i + 1}`}
                      />
                      <span className="text-xs text-text-muted">out</span>
                    </li>
                  ))}
                  <li className="flex items-center rounded-lg border border-gold/40 bg-gold/10 px-3 py-1.5 text-xs text-gold">Final, {per[per.length - 1]} teams</li>
                </ol>
                {!started && (
                  <div className="flex flex-wrap gap-2">
                    {cuts.length < ELIMINATION_MAX_ROUNDS - 1 && per[per.length - 1] > 2 && (
                      <button type="button" onClick={() => set({ cuts: [...cuts, 1] })} className="min-h-11 rounded-lg border border-card-border px-3 text-xs text-foreground hover:border-gold/50">
                        Add a round
                      </button>
                    )}
                    {cuts.length > 1 && (
                      <button type="button" onClick={() => set({ cuts: cuts.slice(0, -1) })} className="min-h-11 rounded-lg border border-card-border px-3 text-xs text-foreground hover:border-gold/50">
                        Remove the last round
                      </button>
                    )}
                    {custom && (
                      <button type="button" onClick={() => set({ cuts: [] })} className="min-h-11 rounded-lg border border-gold/40 px-3 text-xs text-gold hover:bg-gold/10">
                        Use the automatic plan ({cutPlan(teamCount).join(', ') || 'no cuts'})
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </SettingRow>
          {rules.knockedOut === 'draft' && (
            <SettingRow title="Draft window" hint="Minutes captains have to pick knocked-out players.">
              <NumberInput value={rules.draftMinutes} min={5} max={240} onChange={(n) => set({ draftMinutes: n })} className="w-24" aria-label="Draft window in minutes" />
            </SettingRow>
          )}
          <SettingRow title="Undo window" hint="Minutes after a cut that staff can still undo it. 0 = no undo.">
            <NumberInput value={rules.undoMinutes} min={0} max={120} onChange={(n) => set({ undoMinutes: n })} className="w-24" aria-label="Undo window in minutes" />
          </SettingRow>
        </>
      )}

      {started && (
        <p className="border-t border-card-border/70 px-5 py-3 text-[12.5px] text-text-muted">
          The event has started: the round length, tiles per round and cut plan were fixed at the start.
        </p>
      )}

      {(!inBar || msg) && (
        <div className="flex flex-wrap items-center gap-3 border-t border-card-border/70 px-5 py-4">
          {!inBar && (
            <button
              type="button"
              onClick={save}
              disabled={saving || !dirty}
              className="min-h-11 rounded-lg border border-gold/30 bg-gold/10 px-4 text-sm font-medium text-gold transition-colors hover:bg-gold/20 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          )}
          {msg && <span className={`text-xs ${msg.type === 'error' ? 'text-red-400' : 'text-accent-green-light'}`}>{msg.text}</span>}
        </div>
      )}
    </SettingsCard>
  );
}
