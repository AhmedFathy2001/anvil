'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import SettingsCard from './settings/SettingsCard';
import { useSaveBar } from './settings/SaveBar';
import { Segmented, SettingRow } from './settings/controls';
import { clanFetch } from '@/lib/clanFetch';
import { parseEventRules } from '@/lib/eventRules';
import { DEFAULT_SNAKES, type SnakesRules, type SnakesUse } from '@/lib/gameModes/rules';
import { JUMP_KINDS, SNAKES_MIN_STEPS, placeJumps, roadOf, roadSeed, snakesRuleLines } from '@/lib/gameModes/snakes';
import type { Event } from '@/lib/types';

/**
 * Shortcuts and skulls (rules.snakes, lib/gameModes/snakes). Up front: how often a shortcut and a
 * skull work, the caps, Rings of life and who rolls. Under More: the last step, stuck tiles, and
 * whether the first team over the line ends it. The road itself (which steps jump where) is placed
 * for you from the tile count; Shuffle deals a new one before the start.
 *
 * Saves only its own rules key; the API merges it over the rest and logs the change.
 */
export default function SnakesSettingsPanel({ event, tiles }: { event: Event; tiles: { id: number; label: string; position: number; icon?: string | null }[] }) {
  const router = useRouter();
  const stored = parseEventRules(event.rules).snakes ?? DEFAULT_SNAKES;
  const [rules, setRules] = useState<SnakesRules>(stored);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const started = !!event.startDate && Date.parse(event.startDate) <= Date.now();
  const dirty = JSON.stringify(rules) !== JSON.stringify(stored);
  const inBar = useSaveBar('snakes', 'Shortcuts and skulls', dirty, () => save(), () => setRules(stored));
  const set = (patch: Partial<SnakesRules>) => {
    setRules((r) => ({ ...r, ...patch }));
    setMsg(null);
  };

  const n = tiles.length;
  const road = roadOf(rules, n, roadSeed(event.id));
  const ups = road.jumps.filter((j) => j.to > j.from);
  const downs = road.jumps.filter((j) => j.to < j.from);

  async function save(): Promise<boolean> {
    setSaving(true);
    setMsg(null);
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules: { snakes: rules } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: 'error', text: data.error || 'Could not save the road settings.' });
        return false;
      }
      setMsg({ type: 'success', text: 'Saved.' });
      router.refresh();
      return true;
    } catch {
      setMsg({ type: 'error', text: 'Could not save the road settings.' });
      return false;
    } finally {
      setSaving(false);
    }
  }

  const useOptions = (gone: string): { value: SnakesUse; label: string }[] => [
    { value: 'any', label: 'Any number of times' },
    { value: 'team', label: 'Once per team' },
    { value: 'once', label: gone },
  ];
  const capOptions = (max: number) => Array.from({ length: max + 1 }, (_, i) => ({ value: String(i), label: i === 0 ? 'No limit' : String(i) }));

  return (
    <SettingsCard
      id="snakes"
      title="Shortcuts and skulls"
      description={<>A road of your tiles, one per step. Finish the tile you stand on, roll, walk on. Shortcuts jump you ahead, skulls knock you back.</>}
      flush
    >
      <div className="px-5 py-4">
        {n < SNAKES_MIN_STEPS ? (
          <p className="text-[13px] text-text-muted">The road needs at least {SNAKES_MIN_STEPS} tiles before shortcuts and skulls are placed. It has {n}.</p>
        ) : (
          <>
            <p className="text-[13px] text-foreground/85">
              {n} steps, {ups.length} shortcut{ups.length === 1 ? '' : 's'} and {downs.length} skull{downs.length === 1 ? '' : 's'}
              {rules.jumps.length ? ', placed by you.' : ', placed for you. Every jump square keeps its tile for when the jump is used up.'}
            </p>
            <ul className="mt-3 flex flex-wrap gap-2" aria-label="Jumps on the road">
              {road.jumps.map((j) => {
                const k = JUMP_KINDS[j.kind];
                return (
                  <li key={j.from} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${k.up ? 'border-accent-green/40 text-accent-green-light' : 'border-red-500/40 text-red-300'}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={k.art} alt="" width={20} height={20} className="h-5 w-5 object-contain" style={k.pixel ? { imageRendering: 'pixelated' } : undefined} />
                    <span>{k.short}: {j.from} {k.up ? 'up' : 'back'} to {j.to}</span>
                  </li>
                );
              })}
              {road.ringSteps.map((s) => (
                <li key={`r${s}`} className="flex items-center gap-2 rounded-lg border border-gold/40 px-2.5 py-1.5 text-xs text-gold">Ring of life at {s}</li>
              ))}
            </ul>
            {!started && (
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => set({ jumps: placeJumps(n, (Math.random() * 2 ** 32) >>> 0), ringSteps: [] })}
                  className="min-h-11 rounded-lg border border-card-border px-3 text-xs text-foreground hover:border-gold/50"
                >
                  Shuffle the road
                </button>
                {rules.jumps.length > 0 && (
                  <button type="button" onClick={() => set({ jumps: [], ringSteps: [] })} className="min-h-11 rounded-lg border border-gold/40 px-3 text-xs text-gold hover:bg-gold/10">
                    Back to the road placed for you
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <SettingRow title="Each shortcut can be taken" hint="Fairy rings, spirit trees, gliders, agility shortcuts." stack>
        <Segmented<SnakesUse> label="Each shortcut can be taken" value={rules.shortUse} options={useOptions('Once, then it closes')} onChange={(v) => set({ shortUse: v })} showHint={false} />
      </SettingRow>
      <SettingRow title="Most shortcuts per team" hint="Past the cap, a team walks over them.">
        <Segmented label="Most shortcuts per team" value={String(Math.min(rules.shortCap, 4))} options={capOptions(4)} onChange={(v) => set({ shortCap: Number(v) })} showHint={false} />
      </SettingRow>
      <SettingRow title="Each skull knocks back" hint="Count Draynor, PKers, green dragons, Jad, Zuk." stack>
        <Segmented<SnakesUse> label="Each skull knocks back" value={rules.skullUse} options={[{ value: 'any', label: 'Every team, every time' }, { value: 'team', label: 'Each team once' }, { value: 'once', label: 'Once, then it is gone' }]} onChange={(v) => set({ skullUse: v })} showHint={false} />
      </SettingRow>
      <SettingRow title="Most knock-backs per team" hint="Past the cap, skulls leave that team alone.">
        <Segmented label="Most knock-backs per team" value={String(Math.min(rules.skullCap, 3))} options={capOptions(3)} onChange={(v) => set({ skullCap: Number(v) })} showHint={false} />
      </SettingRow>
      <SettingRow title="Ring of life" hint="Saves a team from one skull." stack>
        <Segmented
          label="Ring of life"
          value={rules.ring}
          options={[{ value: 'off', label: 'Off' }, { value: 'tiles', label: 'Some steps hand one out' }, { value: 'start', label: 'One each at the start' }]}
          onChange={(v) => set({ ring: v })}
          showHint={false}
        />
      </SettingRow>
      <SettingRow title="Who rolls" stack>
        <Segmented
          label="Who rolls"
          value={rules.roll}
          options={[{ value: 'auto', label: 'Rolls by itself' }, { value: 'captain', label: 'Captain presses Roll' }]}
          onChange={(v) => set({ roll: v })}
          showHint={false}
        />
      </SettingRow>

      <div className="border-t border-card-border/70 px-5 py-3">
        <button type="button" aria-expanded={more} onClick={() => setMore((m) => !m)} className="min-h-11 text-sm font-medium text-gold hover:underline">
          {more ? 'Less' : 'More'}
        </button>
      </div>

      {more && (
        <>
          <SettingRow title="The last step" hint="An exact finish can stall the end.">
            <Segmented label="The last step" value={rules.finish} options={[{ value: 'over', label: 'Walking past it finishes' }, { value: 'exact', label: 'Exact roll needed' }]} onChange={(v) => set({ finish: v })} showHint={false} />
          </SettingRow>
          <SettingRow title="Stuck on a tile" hint="The captain can swap it for the step behind; it swaps itself an hour later.">
            <Segmented
              label="Stuck on a tile"
              value={String(rules.stuckHours)}
              options={[...new Set([0, 3, 6, 12, rules.stuckHours])].sort((a, b) => a - b).map((h) => ({ value: String(h), label: h === 0 ? 'Never' : `After ${h}h` }))}
              onChange={(v) => set({ stuckHours: Number(v) })}
              showHint={false}
            />
          </SettingRow>
          <SettingRow title="When a team finishes">
            <Segmented
              label="When a team finishes"
              value={rules.endOnFinish ? 'end' : 'race'}
              options={[{ value: 'end', label: 'The event ends' }, { value: 'race', label: 'The rest race for places' }]}
              onChange={(v) => set({ endOnFinish: v === 'end' })}
              showHint={false}
            />
          </SettingRow>
        </>
      )}

      <div className="border-t border-card-border/70 px-5 py-4">
        <div className="text-[13px] font-medium">What players read</div>
        <ul className="mt-2 space-y-1.5 text-[12.5px] leading-relaxed text-text-muted">
          {snakesRuleLines(rules).map((l) => <li key={l.key}>{l.text}</li>)}
        </ul>
      </div>

      {started && (
        <p className="border-t border-card-border/70 px-5 py-3 text-[12.5px] text-text-muted">The event has started: the road is fixed. The rules above apply from now on.</p>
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
