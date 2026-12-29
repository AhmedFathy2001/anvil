'use client';

// The tile editor's contest controls (components/tile-editor): the quick start ("Describe it"), a
// custom score's weights (lib/competeScore), its tie-breaks, and the hard limits a run must keep
// (lib/gearRules). All judged on the site from the fight the plugin reports, so a rule change needs
// no plugin release.

import { useId, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import Input from '@/components/Input';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import { parseGpInput } from '@/lib/adminEventsFormat';
import { type CompeteMeasure, competeError, gearContestFor } from '@/lib/competeRules';
import { PRESETS, type ScoreRule, TIE_LABEL, type Tie, normalizeScoreRule, scoreRun, scoreSentence, scoreWords } from '@/lib/competeScore';
import { parseCompeteQuery } from '@/lib/competeQuery';
import { parseRaidQuery } from '@/lib/raidQuery';
import type { TileConditions } from '@/lib/tileConditions';
import { type CompeteContent, type CompeteKind, type CompeteTemplate, fitRule, inputToRate, presetOf, rateToInput, sampleRuns, templatesFor, tieChoices } from '@/lib/competeEditor';
import { MAX_SUPPLY_LIMIT, ROOMS, roomsError, type GearRules } from '@/lib/gearRules';
import { SPELL_FAMILIES } from '@/lib/spellRules';
import { templateComingSoon } from '@/lib/pluginFeatureGate';
import { clockWords } from '@/lib/tileConditions';
import { formatGp } from '@/lib/itemPrices';
import { pickWords, type RaidPick } from '@/lib/tileConditions';
import { type PlacePrize, ordinal } from '@/lib/challengePrizes';

export const HOW: Record<string, string> = {
  '': 'The first team to finish it gets it.',
  most: 'The team with the most at the end wins the tile. Anyone can overtake the leader until then.',
  fastest: 'The fastest clear at the end wins the tile. Beat the leader’s time to take it.',
  cheapest: 'The clear in the cheapest gear wins the tile. On a raid it is for solo clears. Items with no market price are free unless you set a price for them.',
  teamgear: 'Everyone’s gear in the raid is added up, and the lowest total wins. A run only counts if everyone in it is on the team in Anvil, with the plugin on, when it ends.',
  supplies: 'The fight with the fewest supplies used wins the tile: every bite and every potion sip the plugin saw counts as one. Ties go to whoever did it first. A fight the plugin didn’t see eat or drink can’t rank.',
  budget: PRESETS.budget.note,
  iron: PRESETS.iron.note,
  custom: 'The lowest score wins: the clear time plus a time cost for each thing you weigh below.',
  longest: 'The longest fight at this boss wins, ended by the kill or by your death. Timed from your first hit to the end, so time spent before you attack isn’t counted, and a fight with the plugin off isn’t seen.',
};

export type Choice = '' | 'fastest' | 'cheapest' | 'teamgear' | 'most' | 'supplies' | 'longest' | 'budget' | 'iron' | 'custom';
export const PLAIN: Choice[] = ['fastest', 'cheapest', 'teamgear', 'most', 'supplies', 'longest'];

export type RateKey = 'gear' | 'team' | 'heal' | 'pots' | 'deaths' | 'level' | 'scale' | 'size' | 'under';

/** Each factor's row: its name, a one-line hint, the rate's unit and how sure the site is of it. */
function factorMeta(k: RateKey, content: CompeteContent): { name: string; hint: string; unit: string; acc: string } {
  switch (k) {
    case 'gear':
      return { name: 'Your gear', hint: 'What you wore and held, at GE value or the clan’s own price.', unit: 'per 100m', acc: 'Exact' };
    case 'team':
      return { name: 'Team gear', hint: 'Every member’s gear for the run, added up.', unit: 'per 100m', acc: 'Needs every member’s report' };
    case 'heal':
      return { name: 'Healing', hint: 'Each bite, and each sip of a brew, nectar or other healing drink.', unit: 'per bite or sip', acc: 'Exact' };
    case 'pots':
      return { name: 'Potions', hint: 'Each other potion dose drunk.', unit: 'per dose', acc: 'Exact' };
    case 'deaths':
      return { name: 'Deaths', hint: 'Each death in the party.', unit: 'per death', acc: 'Exact' };
    case 'level':
      return { name: 'Raid level', hint: 'Time off for each 10 levels above', unit: 'off per 10 levels', acc: 'Exact' };
    case 'scale':
      return { name: 'Extra scale', hint: 'Time off for each player the raid is scaled above the party.', unit: 'off per extra player', acc: 'Exact' };
    case 'size':
      return { name: 'Smaller team', hint: 'Time off for each player under', unit: 'off per player', acc: content.raid ? 'Exact' : 'Best effort' };
    case 'under':
      return { name: 'Under the challenge time', hint: 'Seconds off for each second under the game’s challenge time (0.5 is half).', unit: 's off per second under', acc: 'Exact' };
  }
}

export function FactorTable({ rule, factors, content, onRule, disabled }: { rule: ScoreRule; factors: (keyof ScoreRule)[]; content: CompeteContent; onRule: (r: ScoreRule) => void; disabled?: boolean }) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-foreground/85">What adds to the score</p>
      <Checkbox
        checked={rule.time !== false}
        onChange={(on: boolean) => onRule({ ...rule, time: on ? undefined : false })}
        disabled={disabled}
        label="The clear time counts"
        description="Off: a pure gear contest, scored in points."
        className="text-xs"
      />
      <ul className="divide-y divide-card-border/60 rounded border border-card-border">
        {(factors as RateKey[]).map((k) => {
          const meta = factorMeta(k, content);
          return (
            <li key={k} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5">
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-xs text-foreground">{meta.name}</p>
                <p className="text-[11px] text-text-muted">
                  {meta.hint}
                  {k === 'level' && (
                    <>
                      {' '}
                      <InlineNumber value={rule.levelFrom ?? 0} max={600} label="Levels counted above" onChange={(n) => onRule({ ...rule, levelFrom: n })} disabled={disabled} />.
                    </>
                  )}
                  {k === 'size' && (
                    <>
                      {' '}
                      <InlineNumber value={rule.sizeFrom ?? 4} max={100} label="Players counted under" onChange={(n) => onRule({ ...rule, sizeFrom: n })} disabled={disabled} />.
                    </>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <RateField k={k} value={rule[k] as number | undefined} onChange={(v) => onRule({ ...rule, [k]: v || undefined, ...(k === 'size' && v && rule.sizeFrom == null ? { sizeFrom: 4 } : {}) })} disabled={disabled} />
                <span className="text-[11px] text-text-muted w-28">{meta.unit}</span>
              </div>
              <span className={`text-[11px] shrink-0 ${meta.acc === 'Exact' ? 'text-accent-green/80' : 'text-amber-300/80'}`}>{meta.acc}</span>
            </li>
          );
        })}
      </ul>
      <p className="text-[11px] text-text-muted">Times as m:ss or seconds. Blank is not weighed.</p>
    </div>
  );
}

function RateField({ k, value, onChange, disabled }: { k: RateKey; value: number | undefined; onChange: (v: number) => void; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const bad = draft != null && inputToRate(k, draft) == null;
  return (
    <Input
      value={draft ?? rateToInput(k, value)}
      onChange={(e) => {
        setDraft(e.target.value);
        const v = inputToRate(k, e.target.value);
        if (v != null) onChange(v);
      }}
      onBlur={() => setDraft(null)}
      disabled={disabled}
      placeholder={k === 'under' ? '0' : '0:00'}
      aria-label={`${k} rate`}
      aria-invalid={bad}
      className={`w-20 px-2 py-1 bg-brown-dark border rounded text-sm text-foreground tabular-nums disabled:opacity-50 ${bad ? 'border-red-400' : 'border-card-border'}`}
    />
  );
}

function InlineNumber({ value, max, label, onChange, disabled }: { value: number; max: number; label: string; onChange: (n: number) => void; disabled?: boolean }) {
  return (
    <NumberInput
      value={value}
      onChange={(n) => onChange(Math.max(0, Math.min(max, Math.floor(n))))}
      min={0}
      max={max}
      disabled={disabled}
      aria-label={label}
      className="inline-block w-16 px-1.5 py-0.5 bg-brown-dark border border-card-border rounded text-xs text-foreground disabled:opacity-50"
    />
  );
}

export function TieBreaks({ rule, withDeaths, onRule, disabled }: { rule: ScoreRule; withDeaths: boolean; onRule: (r: ScoreRule) => void; disabled?: boolean }) {
  const list = tieChoices(rule.ties, withDeaths);
  const save = (next: { tie: Tie; on: boolean }[]) => onRule({ ...rule, ties: [...next.filter((x) => x.on).map((x) => x.tie), 'first'] });
  const move = (i: number, d: -1 | 1) => {
    const next = [...list];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    save(next);
  };
  const btn = 'h-6 w-6 rounded border border-card-border text-xs text-text-muted hover:text-gold hover:border-gold/40 disabled:opacity-30';
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-foreground/85">Ties</p>
      <ol className="space-y-1 text-xs">
        <li className="flex items-center gap-2 text-text-muted">
          <span className="w-4 tabular-nums">1.</span> Lower score first
        </li>
        {list.map((x, i) => (
          <li key={x.tie} className="flex items-center gap-2">
            <span className="w-4 tabular-nums text-text-muted">{i + 2}.</span>
            <Checkbox checked={x.on} onChange={(on: boolean) => save(list.map((y) => (y.tie === x.tie ? { ...y, on } : y)))} disabled={disabled} label={TIE_LABEL[x.tie]} className="text-xs" />
            <span className="ml-auto flex gap-1">
              <button type="button" className={btn} onClick={() => move(i, -1)} disabled={disabled || i === 0} aria-label={`Move ${TIE_LABEL[x.tie]} up`}>
                ↑
              </button>
              <button type="button" className={btn} onClick={() => move(i, 1)} disabled={disabled || i === list.length - 1} aria-label={`Move ${TIE_LABEL[x.tie]} down`}>
                ↓
              </button>
            </span>
          </li>
        ))}
        <li className="flex items-center gap-2 text-text-muted">
          <span className="w-4 tabular-nums">{list.length + 2}.</span> {TIE_LABEL.first}
        </li>
      </ol>
    </div>
  );
}

export function TryIt({ rule, content }: { rule: ScoreRule; content: CompeteContent }) {
  if (!normalizeScoreRule(rule)) return <p className="text-xs text-amber-300/90">Weigh at least one thing, or pick Fastest instead.</p>;
  const runs = sampleRuns(rule, content).map((r) => ({ ...r, s: scoreRun(rule, r.facts) }));
  const totals = runs.map((r) => (r.s && !r.s.missing ? r.s.total : null));
  const best = totals.every((t) => t != null) ? (totals[0]! === totals[1]! ? -1 : totals[0]! < totals[1]! ? 0 : 1) : null;
  return (
    <div className="space-y-1 rounded border border-card-border bg-card-bg/50 p-2">
      <p className="text-xs font-medium text-foreground/85">Try it</p>
      {runs.map((r, i) => (
        <div key={i} className="text-xs">
          <p className="text-foreground/85">
            {r.label}
            {best === i && <span className="ml-2 text-gold">wins</span>}
            {best === -1 && <span className="ml-2 text-text-muted">level</span>}
          </p>
          {r.s && !r.s.missing && <p className="text-[11px] text-text-muted tabular-nums">{r.s.parts.length ? scoreSentence(rule, r.s.total, r.s.parts) : scoreWords(rule, r.s.total)}</p>}
        </div>
      ))}
    </div>
  );
}

/** A bite, dose or heal limit: 0 is no limit (lib/gearRules MAX_SUPPLY_LIMIT tops it). */
export function SupplyLimit({ label, value, onChange, disabled }: { label: string; value: number; onChange: (n: number | null) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-2 pt-1">
      <label className="text-xs text-text-muted">{label}</label>
      <NumberInput
        value={value}
        onChange={(n) => onChange(n > 0 ? Math.min(MAX_SUPPLY_LIMIT, Math.floor(n)) : null)}
        min={0}
        max={MAX_SUPPLY_LIMIT}
        disabled={disabled}
        aria-label={label}
        className="w-20 px-3 py-1.5 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
      />
    </div>
  );
}

/** Gp per place from the clan coffer, paid to each placed team when the event ends, and whether to hold it now. */
export function PrizeFields({ prize, onPrize, slots, available, disabled }: { prize: PlacePrize | null; onPrize: (p: PlacePrize | null) => void; slots: number; available: number | null; disabled?: boolean }) {
  const gp = Array.from({ length: slots }, (_, i) => prize?.gp[i] ?? 0);
  const hold = prize?.hold ?? true;
  const total = gp.reduce((a, b) => a + b, 0);
  const set = (next: number[], h: boolean) => onPrize(next.some((n) => n > 0) ? { gp: next, hold: h } : null);
  return (
    <div className="space-y-1.5 pt-2">
      <p className="text-xs font-medium text-foreground/85">Coin prizes (optional)</p>
      <p className="text-xs text-text-muted">Paid from the clan coffer to each placed team when the event ends, on top of the points. A treasurer sends the gp.</p>
      <div className="flex flex-wrap gap-x-4">
        {gp.map((n, i) => (
          <GpField key={i} label={slots === 1 ? 'Winner' : ordinal(i + 1)} value={n || null} placeholder="none" onChange={(v) => set(gp.map((g, j) => (j === i ? v ?? 0 : g)), hold)} disabled={disabled} />
        ))}
      </div>
      {total > 0 && (
        <>
          <Checkbox checked={hold} onChange={(on: boolean) => set(gp, on)} disabled={disabled} label="Hold this gp in the coffer now" className="text-xs" />
          <p className={`text-xs ${hold && available != null && total > available ? 'text-amber-300' : 'text-text-muted'}`}>
            {hold
              ? available != null && total > available
                ? `These prizes need ${formatGp(total)} gp and the coffer has ${formatGp(available)} available to hold. Save without holding, or put more in the pot first.`
                : `Holds ${formatGp(total)} gp until the event ends. Whatever nobody wins goes back.`
              : `Promises ${formatGp(total)} gp without holding it. A place the coffer can't cover when the event ends still scores its points.`}
          </p>
        </>
      )}
    </div>
  );
}

export function GpField({ label, value, onChange, disabled, placeholder = 'any' }: { label: string; value: number | null; onChange: (n: number | null) => void; disabled?: boolean; placeholder?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const bad = draft != null && draft.trim() !== '' && parseGpInput(draft) == null;
  return (
    <div className="flex items-center gap-2 pt-1">
      <label className="text-xs text-text-muted">{label}</label>
      <Input
        value={draft ?? (value ? formatGp(value) : '')}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = parseGpInput(e.target.value);
          if (e.target.value.trim() === '' || n != null) onChange(n && n > 0 ? n : null);
        }}
        onBlur={() => setDraft(null)}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={label}
        className="w-28 px-3 py-1.5 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
      />
      {bad && <span className="text-xs text-red-400">Like 5m or 500k</span>}
    </div>
  );
}

export function TeamSize({ gear, set, disabled }: { gear: GearRules; set: (p: Partial<GearRules>) => void; disabled?: boolean }) {
  return (
    <div className="space-y-1">
      <label className="block text-xs text-text-muted">Team size at the boss</label>
      <div className="flex items-center gap-2">
        <Select
          ariaLabel="Team size rule"
          value={gear.team?.op ?? ''}
          onChange={(v) => set({ team: v ? { op: v as 'eq' | 'gte' | 'lte', n: gear.team?.n ?? 1 } : null })}
          options={[{ value: '', label: 'Any size' }, { value: 'eq', label: 'Exactly' }, { value: 'gte', label: 'At least' }, { value: 'lte', label: 'At most' }]}
          disabled={disabled}
        />
        {gear.team && (
          <NumberInput
            value={gear.team.n}
            onChange={(n) => set({ team: { op: gear.team!.op, n: Math.max(1, Math.min(100, Math.floor(n) || 1)) } })}
            min={1}
            max={100}
            disabled={disabled}
            aria-label="Team size"
            className="w-20 px-3 py-1.5 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
          />
        )}
      </div>
      {gear.team && <p className="text-xs text-text-muted">Best effort: counted from the players seen attacking the same boss, you included. A late joiner can be missed or someone who only tagged it counted, so close calls are worth a look.</p>}
    </div>
  );
}

/**
 * Room and boss rules for the raids on the tile: CoX's rooms only when CoX is picked, TFA's bosses
 * only when TFA is (`raids`; absent shows both). The new editor puts each list on its raid's card.
 */
export function RoomRules({ gear, onGear, disabled, raids }: { gear: GearRules; onGear: (g: GearRules) => void; disabled?: boolean; raids?: readonly string[] }) {
  const shows = (r: 'cox' | 'tfa') => !raids || raids.includes(r);
  const state = (k: string) => (gear.rooms?.need?.includes(k) ? 'need' : gear.rooms?.avoid?.includes(k) ? 'avoid' : '');
  const setRoom = (k: string, v: string) => {
    const need = (gear.rooms?.need ?? []).filter((x) => x !== k);
    const avoid = (gear.rooms?.avoid ?? []).filter((x) => x !== k);
    if (v === 'need') need.push(k);
    if (v === 'avoid') avoid.push(k);
    onGear({ ...gear, rooms: need.length || avoid.length ? { need, avoid } : null });
  };
  const err = roomsError(gear.rooms);
  const group = (raid: 'cox' | 'tfa', title: string, note: string) => (
    <div className="space-y-1">
      <p className="text-xs font-medium text-foreground/85">{title}</p>
      <p className="text-xs text-text-muted">{note}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
        {ROOMS.filter((r) => r.raid === raid).map((r) => (
          <div key={r.key} className="flex items-center justify-between gap-2 text-xs">
            <span>{r.label}</span>
            <Select
              ariaLabel={`${r.label} rule`}
              value={state(r.key)}
              onChange={(v) => setRoom(r.key, v)}
              options={[{ value: '', label: 'Either' }, { value: 'need', label: 'Must have' }, { value: 'avoid', label: 'Must avoid' }]}
              disabled={disabled}
            />
          </div>
        ))}
      </div>
    </div>
  );
  return (
    <div className="space-y-3">
      {shows('cox') && group('cox', 'Chambers of Xeric rooms', 'For normal CoX: a small layout has only 5 or 6 rooms. Challenge Mode and full layouts have every room, so a rule here only matters for normal runs. Read from RuneLite’s own Chambers of Xeric scouting (it must be on) and from the bosses hit.')}
      {shows('tfa') && group('tfa', 'Fractured Archive bosses', 'One boss of each pair is fought: Ezekiel or Bork, Moia or Dreadnoth, the Dagon’hai or Xarth. Read from the bosses you hit, so in a big team someone who never hit a room’s boss won’t show it.')}
      {shows('cox') && <Checkbox
        checked={!!gear.unsure}
        onChange={(on: boolean) => onGear({ ...gear, unsure: on || undefined })}
        disabled={disabled}
        label="Count a run whose CoX layout couldn’t be fully scouted"
        description="Off: a run with an unscouted room the rule depends on is refused and says why."
        className="text-xs"
      />}
      {err && <p className="text-xs text-red-400">{err}</p>}
    </div>
  );
}

export function SpellRules({ gear, set, disabled }: { gear: GearRules; set: (p: Partial<GearRules>) => void; disabled?: boolean }) {
  const on = new Set(gear.noSpells ?? []);
  const any = on.has('any');
  const toggle = (k: string, v: boolean) => {
    const next = new Set(on);
    if (v) next.add(k);
    else next.delete(k);
    set({ noSpells: next.size ? (next.has('any') ? ['any'] : [...next]) : null });
  };
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-foreground/85">Spells and special attacks</p>
      <p className="text-xs text-text-muted">
        Read from the plugin: a manual cast is the spell you click on the monster, an autocast is your autocast setting when you attack. Best effort: a spell the plugin didn’t see being cast won’t count against the rule.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
        {SPELL_FAMILIES.map((f) => (
          <Checkbox
            key={f.key}
            checked={any || on.has(f.key)}
            onChange={(v: boolean) => toggle(f.key, v)}
            disabled={disabled || (any && f.key !== 'any')}
            label={f.key === 'any' ? 'No spells at all' : `No ${f.label}`}
            className="text-xs"
          />
        ))}
      </div>
      {on.size > 0 && !any && (
        <Checkbox
          checked={!!gear.spellsUnsure}
          onChange={(v: boolean) => set({ spellsUnsure: v || undefined })}
          disabled={disabled}
          label="Count a fight whose autocast spell couldn’t be named"
          description="Off: a fight autocasting a spell Anvil doesn’t know yet is refused and says why."
          className="text-xs"
        />
      )}
      <Checkbox checked={!!gear.noSpec} onChange={(v: boolean) => set({ noSpec: v || undefined })} disabled={disabled} label="No special attacks (read from your special attack energy dropping)" className="text-xs" />
    </div>
  );
}

/** "m:ss" or minutes ("5") → seconds; null when unreadable. */
function parseClock(v: string): number | null {
  const t = v.trim();
  if (!t) return null;
  const m = /^(\d{1,3}):([0-5]\d)$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 60) : null;
}

export function SurviveField({ gear, set, longest, disabled }: { gear: GearRules; set: (p: Partial<GearRules>) => void; longest: boolean; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const bad = draft != null && draft.trim() !== '' && parseClock(draft) == null;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="survive-at-least" className="text-xs text-text-muted">{longest ? 'Only fights lasting at least' : 'Survive at least'}</label>
        <Input
          id="survive-at-least"
          value={draft ?? (gear.survive ? clockWords(gear.survive) : '')}
          onChange={(e) => {
            setDraft(e.target.value);
            const n = parseClock(e.target.value);
            if (e.target.value.trim() === '' || n != null) set({ survive: n && n <= 86_400 ? n : null });
          }}
          onBlur={() => setDraft(null)}
          disabled={disabled}
          placeholder="m:ss"
          aria-label="Survive at least"
          className="w-24 px-3 py-1.5 bg-brown-dark border border-card-border rounded text-sm text-foreground tabular-nums disabled:opacity-50"
        />
        {bad && <span className="text-xs text-red-400">Like 5:00 or 5</span>}
      </div>
      {(gear.survive || longest) && (
        <p className="text-xs text-text-muted">
          {gear.survive && !longest ? 'A fight counts once it lasts this long, whether it ends in the kill or your death. ' : ''}
          Timed from your first hit to the kill or your death, so it can read a little short. A fight with the plugin off isn’t seen.
        </p>
      )}
    </div>
  );
}

/**
 * "Describe it" and the common contests as one-tap starts: a sentence (lib/competeQuery, and for a
 * raid tile lib/raidQuery) or a template fills the measure, a score's weights, the limits and (a raid
 * tile) the raids. The classic Competitive box and the new editor's "How it's won" both show it.
 */
export function QuickStart({
  tileType,
  run = false,
  compete,
  onCompete,
  onScoring,
  onGear,
  onRaidPick,
  onRaidQuery,
  factors,
  onMode,
  onUsed,
  disabled,
}: {
  tileType: CompeteKind;
  run?: boolean;
  compete: CompeteMeasure | null;
  onCompete: (m: CompeteMeasure | null) => void;
  onScoring: (r: ScoreRule) => void;
  onGear: (g: GearRules) => void;
  onRaidPick?: (p: RaidPick) => void;
  onRaidQuery?: (c: TileConditions) => void;
  factors: (keyof ScoreRule)[];
  /** A score preset was picked (the classic box keeps which one). */
  onMode?: (m: string) => void;
  onUsed?: () => void;
  disabled?: boolean;
}) {
  const [showStart, setShowStart] = useState(!compete);
  const [note, setNote] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const sayId = useId();
  const understood = said.trim() ? parseCompeteQuery(said) : null;
  // Starts the released plugin can't count yet (lib/pluginFeatureGate) aren't offered.
  const templates = run ? [] : templatesFor(tileType).filter((t) => !templateComingSoon(t));
  const applyTemplate = (t: CompeteTemplate) => {
    onUsed?.();
    onCompete(t.measure);
    if (t.scoring) {
      onScoring(t.scoring);
      onMode?.(presetOf(t.scoring, factors));
    }
    onGear({ ...t.gear });
    const lines: string[] = [];
    if (t.pick && onRaidPick) {
      onRaidPick(t.pick);
      lines.push(`Raid set to ${pickWords(t.pick)}.`);
    } else if (t.pick) lines.push(`Now pick ${pickWords(t.pick)} as the raid.`);
    if (t.note) lines.push(t.note);
    setNote(lines.join(' ') || null);
    setShowStart(false);
  };
  const applySaid = () => {
    if (!understood) return;
    onUsed?.();
    const raid = tileType === 'raid' && onRaidQuery ? parseRaidQuery(said) : null;
    const measure = raid ? gearContestFor(understood.compete, raid.conditions) : understood.compete;
    if (measure && !competeError(tileType, measure)) onCompete(measure);
    if (understood.scoring) {
      onScoring(fitRule(understood.scoring, factors));
      onMode?.(presetOf(understood.scoring, factors));
    }
    // A raid's party is the raid's own rule: the boss team size is for kill and timed tiles.
    const g = { ...understood.gear };
    if (tileType === 'raid') delete g.team;
    onGear(g);
    if (raid?.conditions.raids?.length) onRaidQuery?.(raid.conditions);
    setNote(understood.chips.length ? `Set: ${understood.chips.join(', ')}.` : null);
    setShowStart(false);
  };
  if (templates.length === 0 && !showStart) return note ? <p className="text-xs text-gold/90">{note}</p> : null;
  return (
    <div className="space-y-1.5">
      {!showStart ? (
        <button type="button" onClick={() => setShowStart(true)} disabled={disabled} className="min-h-11 sm:min-h-9 text-xs text-gold/80 hover:text-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50">
          Describe it, or start from a common one
        </button>
      ) : (
        <>
          <label htmlFor={sayId} className="block text-xs text-text-muted">Describe it</label>
          <div className="flex gap-2">
            <Input
              id={sayId}
              value={said}
              onChange={(e) => setSaid(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  applySaid();
                }
              }}
              placeholder={tileType === 'raid' ? 'fastest toa 500 4 man no deaths under 50m each' : 'fastest no food untradeables'}
              disabled={disabled}
              className="flex-1 min-h-11 sm:min-h-9 px-3 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
            />
            <button type="button" onClick={applySaid} disabled={disabled || !understood} className="min-h-11 sm:min-h-9 rounded border border-gold/50 px-3 text-xs text-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-40">
              Use
            </button>
          </div>
          {understood && understood.chips.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {understood.chips.map((c) => (
                <span key={c} className="rounded-full border border-gold/30 bg-gold/10 px-2.5 py-0.5 text-[11px] text-foreground/85">{c}</span>
              ))}
            </div>
          )}
          {templates.length > 0 && (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-text-muted">Start from a common one, then change anything:</p>
                {compete && (
                  <button type="button" onClick={() => setShowStart(false)} className="min-h-9 text-xs text-text-muted hover:text-foreground">
                    Hide
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {templates.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => applyTemplate(t)}
                    disabled={disabled}
                    className="min-h-11 sm:min-h-8 rounded-full border border-card-border bg-card-bg px-3 text-xs text-foreground/85 hover:border-gold/50 hover:text-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50"
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      )}
      {note && <p className="text-xs text-gold/90">{note}</p>}
    </div>
  );
}
