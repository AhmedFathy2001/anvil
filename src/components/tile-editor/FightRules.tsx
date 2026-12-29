'use client';

// The tile editor's fight sections: "How it's won" (one row of measures, only the ones the server
// takes for the tile's kind), "Limits" (four toggle cards over the tile-wide gear rules), and the
// score and fight-length settings that live under Advanced. Built from the classic Competitive box's
// own controls (tile-creator/CompeteFields), so the rules and their words stay the same.

import { useCallback, useId, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import ClanLink from '@/components/ClanLink';
import BannedGear from '@/components/tile-editor/BannedGear';
import Input from '@/components/Input';
import NumberInput from '@/components/NumberInput';
import { FactorTable, GpField, HOW, PrizeFields, SpellRules, SupplyLimit, SurviveField, TeamSize, TieBreaks, TryIt } from '@/components/tile-creator/CompeteFields';
import { type CompeteMeasure, competeError } from '@/lib/competeRules';
import type { PlacePrize } from '@/lib/challengePrizes';
import { type CompeteContent, fitRule, presetOf } from '@/lib/competeEditor';
import { PRESETS, type ScoreRule, factorsFor, normalizeScoreRule } from '@/lib/competeScore';
import { gearRulesSentence, type GearRules } from '@/lib/gearRules';
import { formatGp } from '@/lib/itemPrices';
import { measureComingSoon } from '@/lib/pluginFeatureGate';
import { LIMIT_GROUPS, clearLimitGroup, limitGroupOn, limitGroupRules, winChoicesFor, type CompeteKind, type LimitGroupId } from '@/lib/tileEditorTypes';
import { ComingSoonChip, FOCUS, PillGroup, TAP } from './parts';

type FightKind = 'raid' | 'timed' | 'kill';

const WIN_HOW: Record<string, string> = {
  none: 'Pass or fail: every team that finishes it gets it.',
  first: 'Only the first team to finish it scores it. Later teams can’t complete it.',
  score: 'Ranked by a score: set it up under Advanced.',
  most: 'The team with the most at the end wins the tile. Anyone can overtake the leader until then.',
};

export function WinRow({
  kind,
  compete,
  onCompete,
  firstOnly,
  onFirstOnly,
  scoring,
  challenge,
  mission,
  noFirst = false,
  noContest = false,
  places,
  onPlaces,
  prize,
  onPrize,
  prizeSlots = 1,
  prizeCoffer = null,
  streakOn,
  onStreakOff,
  gearPrices = false,
  disabled,
}: {
  /** The contest kind (lib/tileEditorTypes competeKindOf), or null on a pass or fail only tile. */
  kind: CompeteKind;
  compete: CompeteMeasure | null;
  onCompete: (m: CompeteMeasure | null) => void;
  firstOnly: boolean;
  onFirstOnly: (on: boolean) => void;
  scoring: ScoreRule;
  challenge: boolean;
  mission: boolean;
  /** No First to finish here (a task library entry doesn't keep it). */
  noFirst?: boolean;
  /** No contests on this board (lib/eventAxes supportsContests). */
  noContest?: boolean;
  places: string;
  onPlaces: (v: string) => void;
  /** Coin prizes by place from the clan coffer (lib/challengePrizes); no onPrize hides them. */
  prize?: PlacePrize | null;
  onPrize?: (p: PlacePrize | null) => void;
  /** How many places the tile pays at the end (lib/challengePrizes prizeSlots). */
  prizeSlots?: number;
  /** Gp the coffer has available, for the hold line. */
  prizeCoffer?: number | null;
  /** Kills in a row is on: a streak is pass or fail, so ranking is a choice to make first. */
  streakOn: boolean;
  onStreakOff: () => void;
  /** The tile adds up gear value, so the clan's own prices matter (lib/gearPrices). */
  gearPrices?: boolean;
  disabled?: boolean;
}) {
  const placesId = useId();
  const choices = winChoicesFor(kind, { challenge, mission, noFirst, noContest });
  // 'food' is the supplies chip with "food only" ticked; a score shows as its own chip.
  const value: string = compete == null ? (firstOnly ? 'first' : 'none') : compete === 'food' ? 'supplies' : compete;
  // A contest the released plugin can't judge yet (lib/pluginFeatureGate) isn't offered; a tile that
  // already has one (an import, an older tile) still shows it, marked, so it can be changed.
  const options = [
    ...choices
      .filter((c) => c.value === 'none' || c.value === 'first' || c.value === value || !measureComingSoon(c.value))
      .map((c) => ({
        value: c.value as string,
        label: c.label,
        extra: c.value !== 'none' && c.value !== 'first' && measureComingSoon(c.value) ? <ComingSoonChip /> : undefined,
        disabled: streakOn && c.value !== 'none' && c.value !== 'first',
      })),
    ...(compete === 'score' ? [{ value: 'score', label: 'Score', extra: measureComingSoon('score', scoring) ? <ComingSoonChip /> : undefined, disabled: false }] : []),
  ];
  const pick = (v: string) => {
    onFirstOnly(v === 'first');
    onCompete(v === 'none' || v === 'first' ? null : (v as CompeteMeasure));
  };
  return (
    <div className="space-y-2">
      <PillGroup label="How it’s won" options={options} value={value} onChange={pick} disabled={disabled} />
      <p className="text-xs text-text-muted">{WIN_HOW[value] ?? HOW[value] ?? ''}</p>
      {gearPrices && (
        <p className="text-xs text-text-muted">
          Earned items like an Infernal cape have no market price, so they count nothing unless you{' '}
          <ClanLink href="/admin/rules#gear-prices" target="_blank" className="text-gold hover:text-gold-light">
            set gear prices
          </ClanLink>
          . Set them before the tile opens.
        </p>
      )}
      {streakOn && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
          <span>Kills in a row is on, so this tile is pass or fail. To rank teams instead, turn kills in a row off.</span>
          <button type="button" onClick={onStreakOff} disabled={disabled} className={`${TAP} ${FOCUS} rounded-lg border border-gold/40 px-3 text-gold hover:bg-gold/10 disabled:opacity-50`}>
            Turn kills in a row off
          </button>
        </div>
      )}
      {(compete === 'supplies' || compete === 'food') && (
        <Checkbox
          checked={compete === 'food'}
          onChange={(on: boolean) => onCompete(on ? 'food' : 'supplies')}
          disabled={disabled}
          label="Count food only"
          description="Only bites count; potions and brews are free."
          className="text-xs"
        />
      )}
      {compete && (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={placesId} className="text-xs text-text-muted">
            Points by place (points boards)
          </label>
          <Input
            id={placesId}
            value={places}
            onChange={(e) => onPlaces(e.target.value)}
            placeholder="e.g. 5, 3, 1"
            disabled={disabled}
            className={`w-32 ${TAP} px-3 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50`}
          />
          <span className="text-xs text-text-muted">{places.trim() ? 'Each placed team scores its place’s points when the event ends.' : 'Blank: only the leader scores.'}</span>
        </div>
      )}
      {compete && onPrize && <PrizeFields prize={prize ?? null} onPrize={onPrize} slots={prizeSlots} available={prizeCoffer} disabled={disabled} />}
    </div>
  );
}

/** A card's summary: the group's own rules in the editor's usual words, or "Off". */
function limitSummary(gear: GearRules, id: LimitGroupId, names?: Map<number, string>): string {
  const words = gearRulesSentence(limitGroupRules(gear, id), formatGp, names ? (n) => names.get(n) : undefined);
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Off';
}

export function LimitCards({
  kind,
  run,
  task = false,
  content,
  gear,
  onGear,
  comingSoon,
  disabled,
}: {
  kind: FightKind;
  /** A wave or delve run: solo, no raid supplies. */
  run: boolean;
  /** A combat task tile: judged on one player's fight, so no team gear. */
  task?: boolean;
  content: CompeteContent;
  gear: GearRules;
  onGear: (g: GearRules) => void;
  comingSoon: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState<LimitGroupId | null>(null);
  const [bannedNames, setBannedNames] = useState<Map<number, string>>();
  const onNames = useCallback((m: Map<number, string>) => setBannedNames(m), []);
  const panelId = useId();
  const set = (patch: Partial<GearRules>) => onGear({ ...gear, ...patch });
  // A raid's party size sits on its own card; Team here is a boss's team size, and CoX's extra scale.
  const teamApplies = kind !== 'raid' || content.raid === 'cox';
  // While the released plugin can't judge limits (lib/pluginFeatureGate), only the ones already set
  // show, so they can be seen and turned off; nothing new is offered.
  const groups = LIMIT_GROUPS.filter((g) => (g.id !== 'team' || teamApplies) && (!comingSoon || limitGroupOn(gear, g.id)));
  if (groups.length === 0) return null;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 min-[400px]:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {groups.map((g) => {
          const on = limitGroupOn(gear, g.id);
          const isOpen = open === g.id;
          return (
            <button
              key={g.id}
              type="button"
              aria-expanded={isOpen}
              aria-controls={`${panelId}-${g.id}`}
              onClick={() => setOpen(isOpen ? null : g.id)}
              disabled={disabled}
              className={`${FOCUS} min-h-11 text-left rounded-xl border p-3 transition-colors disabled:opacity-50 ${
                on ? 'border-gold/60 bg-gold/[0.06]' : 'border-card-border bg-brown-dark/40 hover:border-gold/40'
              } ${isOpen ? 'ring-1 ring-gold/50' : ''}`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">{g.label}</span>
                {comingSoon && <ComingSoonChip />}
              </span>
              <span className={`mt-0.5 block text-xs ${on ? 'text-gold' : 'text-text-muted'}`}>{limitSummary(gear, g.id, bannedNames)}</span>
            </button>
          );
        })}
      </div>
      {open && (
        <div id={`${panelId}-${open}`} role="region" aria-label={LIMIT_GROUPS.find((g) => g.id === open)!.label} className="rounded-xl border border-card-border bg-brown-dark/40 p-3 space-y-2">
          {open === 'gear' && (
            <>
              <GpField label="Gear worth at most" value={gear.maxGp ?? null} onChange={(n) => set({ maxGp: n })} disabled={disabled} />
              {content.group && !task && (
                <>
                  <GpField label="Team gear at most" value={gear.maxTeamGp ?? null} onChange={(n) => set({ maxTeamGp: n })} disabled={disabled} />
                  {gear.maxTeamGp ? <p className="text-xs text-text-muted">Every member’s gear for the run, added up. A run counts once everyone in it has reported.</p> : null}
                </>
              )}
              <Checkbox checked={!!gear.untradeable} onChange={(on: boolean) => set({ untradeable: on || undefined })} disabled={disabled} label="Untradeable gear only (food, potions, runes and ammo are fine)" className="text-xs" />
              <BannedGear banned={gear.banned ?? []} onBanned={(ids) => set({ banned: ids })} onNames={onNames} disabled={disabled} />
            </>
          )}
          {open === 'food' && (
            <>
              <Checkbox checked={!!gear.noFood} onChange={(on: boolean) => set({ noFood: on || undefined })} disabled={disabled} label="No food" className="text-xs" />
              <Checkbox checked={!!gear.noPotions} onChange={(on: boolean) => set({ noPotions: on || undefined })} disabled={disabled} label="No potions" className="text-xs" />
              <Checkbox checked={!!gear.noHealing} onChange={(on: boolean) => set({ noHealing: on || undefined })} disabled={disabled} label="No healing (food or brews)" className="text-xs" />
              <SupplyLimit label="Bites of food at most" value={gear.maxFood ?? 0} onChange={(n) => set({ maxFood: n })} disabled={disabled} />
              <SupplyLimit label="Potion doses at most" value={gear.maxPotionDoses ?? 0} onChange={(n) => set({ maxPotionDoses: n })} disabled={disabled} />
              <SupplyLimit label="Heals at most (bites and brew sips)" value={gear.maxHealing ?? 0} onChange={(n) => set({ maxHealing: n })} disabled={disabled} />
              <p className="text-xs text-text-muted">0 is no limit. Counted from what the plugin saw you eat and drink during the fight: every bite and every sip, repeats included.</p>
              {!run && <Checkbox checked={!!gear.noRaidSupplies} onChange={(on: boolean) => set({ noRaidSupplies: on || undefined })} disabled={disabled} label="No raid supplies (ToA’s supply chest, CoX’s potions and fish)" className="text-xs" />}
            </>
          )}
          {open === 'spells' && <SpellRules gear={gear} set={set} disabled={disabled} />}
          {open === 'team' && (
            <>
              {kind !== 'raid' && <TeamSize gear={gear} set={set} disabled={disabled} />}
              {content.raid === 'cox' && (
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-xs text-text-muted">CoX scaled above the party by at least</span>
                  <NumberInput
                    value={gear.minExtraScale ?? 0}
                    onChange={(n) => set({ minExtraScale: n > 0 ? Math.min(99, Math.floor(n)) : null })}
                    min={0}
                    max={99}
                    disabled={disabled}
                    aria-label="CoX extra scale at least"
                    className="w-20 px-3 py-1.5 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
                  />
                </div>
              )}
            </>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-xs text-text-muted">
              {task ? 'Each task only counts if the fight it was completed in kept to these.' : run ? 'Each run only counts if it kept to these.' : 'Each kill or clear only counts if the fight kept to these.'}
            </p>
            {limitGroupOn(gear, open) && (
              <button type="button" onClick={() => onGear(clearLimitGroup(gear, open))} disabled={disabled} className={`${TAP} ${FOCUS} rounded-lg border border-card-border px-3 text-xs text-text-muted hover:text-foreground`}>
                Turn off
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Advanced: rank by a score (timed and raid tiles), and how long a boss fight must last (kill tiles). */
export function FightAdvanced({
  kind,
  compete,
  onCompete,
  scoring,
  onScoring,
  content,
  gear,
  onGear,
  disabled,
  noContest = false,
}: {
  /** No contests on this board (lib/eventAxes supportsContests), so no score either. */
  noContest?: boolean;
  kind: FightKind;
  compete: CompeteMeasure | null;
  onCompete: (m: CompeteMeasure | null) => void;
  scoring: ScoreRule;
  onScoring: (r: ScoreRule) => void;
  content: CompeteContent;
  gear: GearRules;
  onGear: (g: GearRules) => void;
  disabled?: boolean;
}) {
  const factors = factorsFor(content);
  const rule = fitRule(scoring, factors);
  const scored = compete === 'score';
  const preset = scored ? presetOf(scoring, factors) : null;
  const canScore = !competeError(kind, 'score') && !noContest;
  const pick = (k: string) => {
    onCompete('score');
    if (k === 'custom') {
      if (!normalizeScoreRule(rule)) onScoring(fitRule({ gear: 0.6, ties: ['gear', 'first'] }, factors));
    } else onScoring(fitRule(PRESETS[k].rule, factors));
  };
  return (
    <div className="space-y-4">
      {canScore && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">Rank by a score</p>
          <PillGroup
            label="Score"
            size="sm"
            value={preset}
            onChange={pick}
            disabled={disabled}
            options={[
              { value: 'budget', label: PRESETS.budget.label, extra: <ComingSoonChip /> },
              { value: 'iron', label: PRESETS.iron.label, extra: <ComingSoonChip /> },
              { value: 'custom', label: 'Custom' },
            ]
              // A preset the released plugin can't judge yet isn't offered unless it is the one set.
              .filter((o) => o.value === 'custom' || o.value === preset || !measureComingSoon('score', PRESETS[o.value].rule))
              .map((o) => (measureComingSoon('score', o.value === 'custom' ? scoring : PRESETS[o.value].rule) ? o : { ...o, extra: undefined }))}
          />
          <p className="text-xs text-text-muted">{scored ? (preset && PRESETS[preset] ? PRESETS[preset].note : HOW.custom) : 'The lowest score wins: the clear time plus a time cost for each thing you weigh.'}</p>
          {scored && (
            <>
              <FactorTable rule={rule} factors={factors} content={content} onRule={onScoring} disabled={disabled} />
              <TieBreaks rule={rule} withDeaths={factors.includes('deaths')} onRule={onScoring} disabled={disabled} />
              <TryIt rule={rule} content={content} />
            </>
          )}
        </div>
      )}
      {kind === 'kill' && <SurviveField gear={gear} set={(p) => onGear({ ...gear, ...p })} longest={compete === 'longest'} disabled={disabled} />}
    </div>
  );
}

/** How many of FightAdvanced's settings are on (for the "Advanced (N set)" count). */
export function fightAdvancedCount(compete: CompeteMeasure | null, gear: GearRules): number {
  return (compete === 'score' ? 1 : 0) + (gear.survive ? 1 : 0);
}

/** Whether LimitCards draws anything: every limit while they count, else only those already set. */
export function limitCardsShown(gear: GearRules, comingSoon: boolean): boolean {
  return !comingSoon || LIMIT_GROUPS.some((g) => limitGroupOn(gear, g.id));
}
