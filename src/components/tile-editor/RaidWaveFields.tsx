'use client';

// "Raids and waves", Clears: one picker for CoX, ToB, ToA and TFA and the wave and delve runs (Doom,
// the Colosseum, Inferno, Fight Caves). Each pick gets its own card with only its own settings: a
// raid's modes, party, scale and time (and CoX's rooms, TFA's bosses, ToA's invocations); a run's
// depth and time to it. Stored as before: a raid tile's `conditions.raids`, or a run tile (a raid tile
// whose picks are all runs, with `depth`). A tile holds raids or runs, never both (the server's rule),
// so picking from the other group switches the tile over, clean, with undo.

import { useId } from 'react';

import Input from '@/components/Input';
import InvocationFields from '@/components/tile-creator/InvocationFields';
import { RoomRules } from '@/components/tile-creator/CompeteFields';
import { AddChip, ClockInput, ConditionRow, NumberInput, RaidCard, TileRules } from '@/components/tile-creator/ConditionFields';
import { ROOMS, type GearRules } from '@/lib/gearRules';
import { runKind, runTimeNote } from '@/lib/runKinds';
import { RAID_WAVE_PICKS, kindForPick, togglePick } from '@/lib/tileEditorTypes';
import { isRunId, type RaidPick, type RunId, type TileConditions } from '@/lib/tileConditions';
import type { InvocationRule } from '@/lib/toaInvocations';
import type { RaidId } from '@/lib/tileCreatorConfig';
import { ComingSoonChip, FOCUS, TogglePill } from './parts';

export interface RaidWaveFieldsProps {
  kind: 'raid' | 'run';
  conditions: TileConditions;
  onConditions: (c: TileConditions) => void;
  gear: GearRules;
  onGear: (g: GearRules) => void;
  toaInvos: InvocationRule;
  onToaInvos: (r: InvocationRule) => void;
  amount: string;
  onAmount: (v: string) => void;
  /** Picking from the other group: switch the tile's kind (clean, with undo) and start with this pick. */
  onSwitch: (kind: 'raid' | 'run', id: RaidId) => void;
  teamPlay: boolean;
  disabled?: boolean;
  /** The released plugin can't count these yet (lib/pluginFeatureGate). */
  runsComingSoon: boolean;
  invosComingSoon: boolean;
  /** Room rules are gear rules: judged on the fight's encounter. */
  limitsComingSoon: boolean;
}

export default function RaidWaveFields(props: RaidWaveFieldsProps) {
  const { kind, conditions, onConditions, gear, onGear, toaInvos, onToaInvos, amount, onAmount, onSwitch, teamPlay, disabled, runsComingSoon, invosComingSoon, limitsComingSoon } = props;
  const picks = conditions.raids ?? [];
  const amountId = useId();
  const has = (id: RaidId) => picks.some((p) => p.raid === id);
  const toggle = (id: RaidId) => {
    if (kindForPick(id) !== kind) return onSwitch(kindForPick(id), id);
    const next = togglePick(conditions, gear, id);
    onConditions(next.conditions);
    if (next.gear !== gear) onGear(next.gear);
  };
  const setPick = (i: number, p: RaidPick | null) => {
    if (!p) return toggle(picks[i].raid);
    onConditions({ ...conditions, raids: picks.map((x, j) => (j === i ? p : x)) });
  };
  const raids = RAID_WAVE_PICKS.filter((p) => !p.run);
  const runs = RAID_WAVE_PICKS.filter((p) => p.run);

  return (
    <fieldset disabled={disabled} className="space-y-3 disabled:opacity-60">
      <legend className="sr-only">Raids and waves</legend>
      <div className="space-y-2">
        <div role="group" aria-label="Raids" className="flex flex-wrap gap-2">
          {raids.map((r) => (
            <TogglePill key={r.id} on={has(r.id)} onClick={() => toggle(r.id)}>
              {r.label}
            </TogglePill>
          ))}
        </div>
        <div role="group" aria-label="Waves and delves" className="flex flex-wrap gap-2">
          {runs.map((r) => (
            <TogglePill key={r.id} on={has(r.id)} onClick={() => toggle(r.id)} label={`${r.label} (${r.unit})${runsComingSoon ? ', coming soon' : ''}`}>
              {r.label} <span className="text-text-muted">({r.unit})</span>
              {runsComingSoon && <ComingSoonChip />}
            </TogglePill>
          ))}
        </div>
        <p className="text-xs text-text-muted">
          A tile holds raids or waves and delves, not both. Picking from the other row starts the tile over, with undo.
        </p>
      </div>

      {picks.length === 0 ? (
        <p className="text-sm text-text-muted">Pick something above.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
          {picks.map((p, i) =>
            isRunId(p.raid) ? (
              <RunCard key={`${p.raid}-${i}`} pick={p} onChange={(next) => setPick(i, next)} comingSoon={runsComingSoon} />
            ) : (
              <RaidCard key={`${p.raid}-${i}`} raid={p.raid} pick={p} onChange={(next) => setPick(i, next)}>
                {(p.raid === 'cox' || p.raid === 'tfa') && (
                  <details className="group rounded-lg border border-card-border/60 p-2" open={hasRooms(gear, p.raid)}>
                    <summary className={`${FOCUS} cursor-pointer list-none text-xs text-text-muted hover:text-foreground flex items-center gap-1.5 min-h-9`}>
                      <span aria-hidden="true" className="transition-transform group-open:rotate-90">▸</span>
                      {p.raid === 'cox' ? 'Rooms: need or avoid' : 'Bosses: need or avoid'}
                      {limitsComingSoon && <ComingSoonChip />}
                    </summary>
                    <div className="mt-2">
                      <RoomRules gear={gear} onGear={onGear} disabled={disabled} raids={[p.raid]} />
                    </div>
                  </details>
                )}
                {p.raid === 'toa' && (
                  <details className="group rounded-lg border border-card-border/60 p-2" open={!!(toaInvos.need?.length || toaInvos.avoid?.length)}>
                    <summary className={`${FOCUS} cursor-pointer list-none text-xs text-text-muted hover:text-foreground flex items-center gap-1.5 min-h-9`}>
                      <span aria-hidden="true" className="transition-transform group-open:rotate-90">▸</span>
                      Invocations: need or avoid
                      {invosComingSoon && <ComingSoonChip />}
                    </summary>
                    <div className="mt-2">
                      <InvocationFields rule={toaInvos} onChange={onToaInvos} disabled={disabled} />
                    </div>
                  </details>
                )}
              </RaidCard>
            ),
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={amountId} className="text-sm text-text-muted">
          {kind === 'run' ? 'Runs needed' : 'Clears needed'}
        </label>
        <Input
          id={amountId}
          type="number"
          value={amount}
          onChange={(e) => onAmount(e.target.value)}
          placeholder="1"
          min="1"
          className="w-24 min-h-11 sm:min-h-9 px-3 bg-brown-dark border border-card-border rounded text-sm text-foreground"
        />
      </div>

      {kind === 'raid' && picks.length > 0 && <TileRules conditions={conditions} onChange={onConditions} teamPlay={teamPlay} />}
    </fieldset>
  );
}

function hasRooms(gear: GearRules, raid: 'cox' | 'tfa'): boolean {
  const mine = new Set(ROOMS.filter((r) => r.raid === raid).map((r) => r.key));
  const keys = [...(gear.rooms?.need ?? []), ...(gear.rooms?.avoid ?? [])];
  return keys.some((k) => mine.has(k)) || (raid === 'cox' && !!gear.unsure);
}

/** One wave or delve run: the depth to reach in one go, and an optional time to it. */
function RunCard({ pick, onChange, comingSoon }: { pick: RaidPick; onChange: (p: RaidPick | null) => void; comingSoon: boolean }) {
  const k = runKind(pick.raid as RunId);
  const set = (patch: Partial<RaidPick>) => {
    const next = { ...pick, ...patch };
    for (const key of Object.keys(patch) as (keyof RaidPick)[]) if (next[key] == null) delete next[key];
    onChange(next);
  };
  const depth = pick.depth ?? k.depthStart;
  return (
    <div className="rounded-xl border border-gold/50 bg-gold/[0.04] p-2.5 flex flex-col gap-2 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold flex flex-wrap items-center gap-1.5">
          {k.place}
          <span className="font-normal text-xs text-text-muted">counts at the {k.depth}</span>
          {comingSoon && <ComingSoonChip />}
        </span>
        <button type="button" onClick={() => onChange(null)} aria-label={`Remove ${k.place}`} className={`${FOCUS} w-11 h-11 sm:w-9 sm:h-9 -m-1 grid place-items-center text-text-muted hover:text-foreground`}>
          <span aria-hidden="true">&times;</span>
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        <span>Reach {k.depth}</span>
        <NumberInput value={depth} onChange={(n) => set({ depth: n ?? k.depthMin })} label={`${k.place}: ${k.depth} to reach`} min={k.depthMin} max={k.depthMax} className="w-14" />
        <span className="text-text-muted">
          or deeper, in one run ({k.depthMin} to {k.depthMax})
        </span>
      </div>
      {pick.under == null ? (
        <div>
          <AddChip onClick={() => set({ under: 20 * 60 })}>+ Time to it</AddChip>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <ConditionRow onRemove={() => set({ under: null })} removeLabel={`Remove the ${k.place} time`}>
            <span>
              {k.depth === 'delve' ? 'Delve' : 'Wave'} {depth} cleared in
            </span>
            <ClockInput seconds={pick.under} onChange={(s) => set({ under: s ?? pick.under })} label={`${k.place}: time to ${k.depth} ${depth}`} />
            <span className="text-text-muted">or less</span>
          </ConditionRow>
          <p className="text-xs text-text-muted">{runTimeNote(k.id)}</p>
        </div>
      )}
    </div>
  );
}
