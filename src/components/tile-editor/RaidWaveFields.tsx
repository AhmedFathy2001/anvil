'use client';

// "Raids and waves", Clears: one picker for CoX, ToB, ToA and TFA and the wave and delve runs (Doom,
// the Colosseum, Inferno, Fight Caves). Each pick gets its own card with only its own settings: a
// raid's modes, party, scale and time (and CoX's rooms, TFA's bosses, ToA's invocations); a run's
// depth and time to it. "+ Another ToA setup" adds a second card for the same raid with its own party,
// level and time (the shape the spreadsheet's conditions cell writes); any one setup counts. Choices the
// released plugin can't count yet (lib/pluginFeatureGate) aren't offered, but stay shown when set. Stored as a raid tile's `conditions.raids`: raid picks and run picks (with
// `depth`) side by side, each judged its own way (lib/tileConditions judgeRaidRun). A tile of runs only
// still reads as a run tile.

import { useId, type ReactNode } from 'react';

import Input from '@/components/Input';
import InvocationFields from '@/components/tile-creator/InvocationFields';
import { RoomRules } from '@/components/tile-creator/CompeteFields';
import { AddChip, ClockInput, ConditionRow, NumberInput, RaidCard, TileRules } from '@/components/tile-creator/ConditionFields';
import { ROOMS, type GearRules } from '@/lib/gearRules';
import { runKind, runTimeNote } from '@/lib/runKinds';
import { RAID_WAVE_PICKS, anotherSetup, dropPickAt, togglePick } from '@/lib/tileEditorTypes';
import { isRunId, type RaidPick, type RunId, type TileConditions } from '@/lib/tileConditions';
import type { InvocationRule } from '@/lib/toaInvocations';
import type { RaidId } from '@/lib/tileCreatorConfig';
import { ComingSoonChip, FOCUS, TAP, TogglePill } from './parts';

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
  teamPlay: boolean;
  disabled?: boolean;
  /** The released plugin can't count these yet (lib/pluginFeatureGate). */
  runsComingSoon: boolean;
  invosComingSoon: boolean;
  /** Room rules are gear rules: judged on the fight's encounter. */
  limitsComingSoon: boolean;
  /** A narrow column (the docked side panel): one card per row, whatever the screen width. */
  narrow?: boolean;
}

export default function RaidWaveFields(props: RaidWaveFieldsProps) {
  const { kind, conditions, onConditions, gear, onGear, toaInvos, onToaInvos, amount, onAmount, teamPlay, disabled, runsComingSoon, invosComingSoon, limitsComingSoon, narrow = false } = props;
  const picks = conditions.raids ?? [];
  const amountId = useId();
  const has = (id: RaidId) => picks.some((p) => p.raid === id);
  const toggle = (id: RaidId) => {
    const next = togglePick(conditions, gear, id);
    onConditions(next.conditions);
    if (next.gear !== gear) onGear(next.gear);
  };
  const setPick = (i: number, p: RaidPick | null) => {
    if (!p) {
      // × on one setup drops that setup only; the raid's other setups stay.
      const next = dropPickAt(conditions, gear, i);
      onConditions(next.conditions);
      if (next.gear !== gear) onGear(next.gear);
      return;
    }
    onConditions({ ...conditions, raids: picks.map((x, j) => (j === i ? p : x)) });
  };
  const raids = RAID_WAVE_PICKS.filter((p) => !p.run);
  // Waves and delves need the next plugin: not offered until it is out, but one already on the tile
  // (an import, an older tile) still shows, so it can be seen and removed.
  const runs = RAID_WAVE_PICKS.filter((p) => p.run && (!runsComingSoon || has(p.id)));
  // Several setups of one raid ("solo under 19:00 or 4-man under 17:00"): each card is numbered, and
  // "+ Another … setup" sits on the raid's last card.
  const countOf = (id: RaidId) => picks.filter((x) => x.raid === id).length;
  const setupNo = (i: number) => picks.slice(0, i + 1).filter((x) => x.raid === picks[i].raid).length;
  const isLastOf = (i: number) => !picks.slice(i + 1).some((x) => x.raid === picks[i].raid);
  const short = (id: RaidId) => RAID_WAVE_PICKS.find((r) => r.id === id)?.label ?? id;
  const another = (i: number) => (
    <button
      type="button"
      onClick={() => onConditions(anotherSetup(conditions, picks[i].raid))}
      className={`${TAP} ${FOCUS} w-full rounded-lg border border-dashed border-card-border px-3 text-xs text-foreground/80 hover:border-gold/50 hover:text-foreground`}
    >
      + Another {short(picks[i].raid)} setup
    </button>
  );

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
        {runs.length > 0 && (
        <div role="group" aria-label="Waves and delves" className="flex flex-wrap gap-2">
          {runs.map((r) => (
            <TogglePill key={r.id} on={has(r.id)} onClick={() => toggle(r.id)} label={`${r.label} (${r.unit})${runsComingSoon ? ', coming soon' : ''}`}>
              {r.label} <span className="text-text-muted">({r.unit})</span>
              {runsComingSoon && <ComingSoonChip />}
            </TogglePill>
          ))}
        </div>
        )}
        <p className="text-xs text-text-muted">
          {runs.length > 0 ? 'Any of them counts: a raid when it is cleared, a wave or delve run when it reaches its depth.' : 'Any of them counts when it is cleared.'}
          {' '}A raid can have more than one setup, like solo under 19:00 or a 4-man under 17:00: a clear counts when it fits any one.
        </p>
      </div>

      {picks.length === 0 ? (
        <p className="text-sm text-text-muted">Pick something above.</p>
      ) : (
        <div className={narrow ? 'grid grid-cols-1 gap-3 items-start' : 'grid grid-cols-1 md:grid-cols-2 gap-3 items-start'}>
          {picks.map((p, i) =>
            isRunId(p.raid) ? (
              <RunCard key={`${p.raid}-${i}`} pick={p} onChange={(next) => setPick(i, next)} comingSoon={runsComingSoon} setup={countOf(p.raid) > 1 ? setupNo(i) : null} footer={isLastOf(i) ? another(i) : null} />
            ) : (
              <RaidCard key={`${p.raid}-${i}`} raid={p.raid} pick={p} onChange={(next) => setPick(i, next)} setup={countOf(p.raid) > 1 ? setupNo(i) : null} footer={isLastOf(i) ? another(i) : null}>
                {/* Room and invocation rules are the whole tile's: shown once, on the raid's first setup. */}
                {setupNo(i) === 1 && (p.raid === 'cox' || p.raid === 'tfa') && (!limitsComingSoon || hasRooms(gear, p.raid)) && (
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
                {setupNo(i) === 1 && p.raid === 'toa' && (!invosComingSoon || !!(toaInvos.need?.length || toaInvos.avoid?.length)) && (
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
          {picks.length > 0 && picks.every((p) => p.waves) ? `${picks.every((p) => p.raid === 'doom') ? 'Delves' : picks.some((p) => p.raid === 'doom') ? 'Waves or delves' : 'Waves'} needed` : kind === 'run' ? 'Runs needed' : picks.some((p) => isRunId(p.raid)) ? 'Clears or runs needed' : 'Clears needed'}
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

      {picks.some((p) => !isRunId(p.raid)) && <TileRules conditions={conditions} onChange={onConditions} teamPlay={teamPlay} />}
    </fieldset>
  );
}

function hasRooms(gear: GearRules, raid: 'cox' | 'tfa'): boolean {
  const mine = new Set(ROOMS.filter((r) => r.raid === raid).map((r) => r.key));
  const keys = [...(gear.rooms?.need ?? []), ...(gear.rooms?.avoid ?? [])];
  return keys.some((k) => mine.has(k)) || (raid === 'cox' && !!gear.unsure);
}

/** A run pick with its empty fields dropped. */
function cleanRun(p: RaidPick): RaidPick {
  const next = { ...p };
  for (const key of Object.keys(next) as (keyof RaidPick)[]) if (next[key] == null) delete next[key];
  return next;
}

/** One wave or delve run: the depth to reach in one go and an optional time to it, or its waves cleared in a range. */
function RunCard({
  pick,
  onChange,
  comingSoon,
  setup = null,
  footer = null,
}: {
  pick: RaidPick;
  onChange: (p: RaidPick | null) => void;
  comingSoon: boolean;
  setup?: number | null;
  footer?: ReactNode;
}) {
  const k = runKind(pick.raid as RunId);
  const set = (patch: Partial<RaidPick>) => {
    const next = { ...pick, ...patch };
    for (const key of Object.keys(patch) as (keyof RaidPick)[]) if (next[key] == null) delete next[key];
    onChange(next);
  };
  const depth = pick.depth ?? k.depthStart;
  const waves = pick.waves ?? null;
  const Unit = k.depth === 'delve' ? 'Delve' : 'Wave';
  return (
    <div className="rounded-xl border border-gold/50 bg-gold/[0.04] p-2.5 flex flex-col gap-2 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold flex flex-wrap items-center gap-1.5">
          {k.place}
          {setup != null && <span className="font-normal text-xs text-text-muted">setup {setup}</span>}
          <span className="font-normal text-xs text-text-muted">counts at the {k.depth}</span>
          {comingSoon && <ComingSoonChip />}
        </span>
        <button type="button" onClick={() => onChange(null)} aria-label={`Remove ${k.place}`} className={`${FOCUS} w-11 h-11 sm:w-9 sm:h-9 -m-1 grid place-items-center text-text-muted hover:text-foreground`}>
          <span aria-hidden="true">&times;</span>
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`${k.place}: what counts`}>
        <TogglePill on={!waves} onClick={() => waves && onChange(cleanRun({ ...pick, waves: null, depth: k.depthStart }))}>
          Runs reaching a {k.depth}
        </TogglePill>
        <TogglePill on={!!waves} onClick={() => !waves && onChange(cleanRun({ ...pick, waves: {}, depth: null, under: null }))}>
          {Unit}s cleared
        </TogglePill>
      </div>
      {waves ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <span>{Unit}s</span>
            <NumberInput value={waves.from ?? 1} onChange={(n) => set({ waves: { ...waves, from: n ?? 1 } })} label={`${k.place}: first ${k.depth} that counts`} min={k.depthMin} max={k.depthMax} className="w-14" />
            <span>to</span>
            <NumberInput value={waves.upTo ?? null} onChange={(n) => set({ waves: { ...waves, upTo: n } })} label={`${k.place}: last ${k.depth} that counts (blank: no end)`} min={waves.from ?? 1} max={k.depthMax} className="w-14" />
            <span className="text-text-muted">count, one each</span>
          </div>
          <p className="text-xs text-text-muted">
            Every {k.depth} cleared in that range adds one to the tile, even in a run that ends in a death. Leave the second box blank to count every {k.depth} from the first.
          </p>
        </div>
      ) : (<>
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
      </>)}
      {footer}
    </div>
  );
}
