'use client';

import { useState } from 'react';

import Checkbox from '@/components/Checkbox';
import ChipsInput from '@/components/ChipsInput';
import Input from '@/components/Input';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import { CountsOnChoice, PrizeCurrencyChoice } from '@/components/weekly/CompetitionGameFields';
import { CompetitionPingFields } from '@/components/weekly/CompetitionPingFields';
import { HuntPrizesField } from '@/components/weekly/HuntFields';
import { formatGp, parseGpInput } from '@/lib/adminEventsFormat';
import { cleanTeams, MAX_LENGTH_DAYS, MAX_LENGTH_HOURS, MAX_POLL_TEAMS, type PollSetup } from '@/lib/clanPolls';
import { countsHardcore } from '@/lib/competitionGame';

/** How long something runs: a number of days or of hours. */
export function LengthField({ hours, onChange, label, most = MAX_LENGTH_HOURS }: { hours: number; onChange: (hours: number) => void; label: string; most?: number }) {
  const [unit, setUnit] = useState<'days' | 'hours'>(hours % 24 === 0 ? 'days' : 'hours');
  // Settings filled in from an earlier competition may not be whole days.
  const shown = unit === 'days' && hours % 24 === 0 ? 'days' : 'hours';
  return (
    <div className="flex items-center gap-2">
      <NumberInput
        value={shown === 'days' ? hours / 24 : hours}
        onChange={(n) => onChange(shown === 'days' ? n * 24 : n)}
        min={1}
        max={shown === 'days' ? Math.floor(most / 24) : most}
        fallback={shown === 'days' ? Math.min(7, Math.floor(most / 24)) : 24}
        className="w-20"
        aria-label={label}
      />
      <div className="w-28">
        <Select
          value={shown}
          onChange={(v) => {
            const next = v === 'hours' ? 'hours' : 'days';
            setUnit(next);
            if (next === 'days') onChange(Math.min(Math.floor(most / 24), Math.max(1, Math.round(hours / 24))) * 24);
          }}
          ariaLabel={`${label}: days or hours`}
          options={[
            { value: 'days', label: 'days' },
            { value: 'hours', label: 'hours' },
          ]}
        />
      </div>
    </div>
  );
}

/** The event the winner becomes: what the event form asks about any competition, asked once for all the options. */
export default function PollSetupFields({ value, onChange, money, pots, teams = true }: { /** False where only Boss Rushes or item hunts can win: those are always solo. */ teams?: boolean; value: PollSetup; onChange: (v: PollSetup) => void; money: boolean; pots: { hcwCoffer: boolean; mainAvailable: number; hcwAvailable: number } }) {
  const set = (p: Partial<PollSetup>) => onChange({ ...value, ...p });
  const [more, setMore] = useState(false);
  const [fee, setFee] = useState<string | null>(null);
  // Kept while names are being typed: the poll holds no teams until there are two.
  const [names, setNames] = useState<string[] | null>(value.teams.length ? value.teams : null);
  return (
    <div className="space-y-4">
      {money ? (
        <HuntPrizesField places={value.prizes} onChange={(prizes) => set({ prizes })} />
      ) : (
        <p className="text-[13px] text-text-muted">Prizes and entry fees are for a treasurer or admin to set. They can add them to the event once it’s set up.</p>
      )}
      <div>
        <span className="mb-1 block text-xs text-text-muted">Who takes part</span>
        <Select
          value={value.signup ? 'signup' : 'all'}
          onChange={(v) => {
            set(v === 'signup' ? { signup: true, includeGuests: false } : { signup: false, entryFee: null });
            setFee(null);
          }}
          ariaLabel="Who takes part"
          options={[
            { value: 'all', label: 'All members, entered automatically' },
            { value: 'signup', label: 'People sign up, with an optional entry fee' },
          ]}
        />
      </div>
      {value.signup && money && (
        <div className="space-y-2">
          <label className="block max-w-xs">
            <span className="mb-1 block text-xs text-text-muted">Entry fee (empty: free)</span>
            <Input
              value={fee ?? (value.entryFee ? formatGp(value.entryFee) : '')}
              onChange={(e) => {
                setFee(e.target.value);
                set({ entryFee: parseGpInput(e.target.value) || null });
              }}
              placeholder="500k, 2m"
            />
          </label>
          {!!fee?.trim() && !value.entryFee && <p className="text-[13px] text-amber-300">Write an amount like 500k or 2m, or leave it empty.</p>}
          {!!value.entryFee && (
            <>
              <Checkbox checked={value.feesToPrizes} onChange={(feesToPrizes) => set({ feesToPrizes })} label="Add the entry fees to the prizes" description="With no prizes set, first place takes the fees." />
              <Checkbox checked={value.feeGatesPrize} onChange={(feeGatesPrize) => set({ feeGatesPrize })} label="Hold the prizes while a winner still owes their fee" />
            </>
          )}
        </div>
      )}
      {!value.signup && <Checkbox checked={value.includeGuests} onChange={(includeGuests) => set({ includeGuests })} label="Guests take part too" />}
      {teams && (
        <div className="space-y-2">
          <Checkbox
            checked={!!names}
            onChange={(on) => {
              const next = on ? ['Team 1', 'Team 2'] : null;
              setNames(next);
              set({ teams: next ?? [] });
            }}
            label="Play in teams"
            description="Everyone is split evenly by level or kill count, and team totals win. Boss Rushes and item hunts stay solo."
          />
          {names && (
            <>
              <ChipsInput
                value={names}
                onChange={(typed) => {
                  const next = typed.slice(0, MAX_POLL_TEAMS);
                  setNames(next);
                  set({ teams: cleanTeams(next) });
                }}
                placeholder="Add a team name and press Enter"
                ariaLabel="Team names"
              />
              {value.teams.length < 2 && <p className="text-[13px] text-amber-300">Name at least two teams, or everyone plays for themselves.</p>}
            </>
          )}
        </div>
      )}
      <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="min-h-11 text-sm text-gold hover:text-gold-light">
        {more ? 'Hide game and Discord posts' : 'Which game counts, and Discord posts'}
      </button>
      {more && (
        <div className="space-y-4">
          <div>
            <span className="mb-1 block text-xs text-text-muted">Which game counts</span>
            <CountsOnChoice value={value.countsOn} onChange={(countsOn) => set({ countsOn })} type="hunt" />
          </div>
          {pots.hcwCoffer && countsHardcore(value.countsOn) && (
            <PrizeCurrencyChoice value={value.prizeCurrency} onChange={(prizeCurrency) => set({ prizeCurrency })} mainAvailable={pots.mainAvailable} hcwAvailable={pots.hcwAvailable} />
          )}
          <CompetitionPingFields
            value={{ roleId: value.pingRoleId ?? '', onStart: value.pingOnStart, onEnd: value.pingOnEnd, postStart: value.postOnStart, postEnd: value.postOnEnd }}
            onChange={(p) => set({ pingRoleId: p.roleId || null, pingOnStart: p.onStart, pingOnEnd: p.onEnd, postOnStart: p.postStart, postOnEnd: p.postEnd })}
          />
        </div>
      )}
    </div>
  );
}
