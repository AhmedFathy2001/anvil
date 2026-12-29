'use client';

import { isBlankMission } from '@/lib/blankMission';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Select from '@/components/Select';
import { parseEventRules, isMissionTile, type MissionAnnounceMode, type MissionDaily, type RampPhase } from '@/lib/eventRules';
import MissionDailyEditor, { DEFAULT_DAILY } from '@/components/MissionDailyEditor';
import { phaseWindow } from '@/lib/missionRamp';
import { DEFAULT_TIER_BANDS, type TierBand } from '@/lib/tileFilter';
import type { Tile } from '@/lib/types';
import { clanFetch } from '@/lib/clanFetch';
import Input from '@/components/Input';
import { useDirtyForm, UnsavedIndicator } from '@/components/UnsavedChanges';

/**
 * How an event's missions drop: by hand, on a timer, on a daily schedule or at set times, plus the
 * button that announces the next one. Shown once the board has a mission tile, which is all it takes
 * to have missions; nothing saved here means staff drop them by hand. On Overview, and beside the
 * missions on the Board in Edit (`bare`, under that list's own heading).
 */
export default function MissionAdminPanel({
  event,
  tiles,
  bare = false,
  onOpen,
  over = false,
  tierBands = DEFAULT_TIER_BANDS,
}: {
  event: {
    id: number;
    rules?: string | null;
    tilesRevealed?: number | null;
    /** The run the ramp's phases are shares OF, so the editor can say what each one is in dates. */
    startDate?: string | null;
    endDate?: string | null;
  };
  tiles: Tile[];
  /** Without the title and counts: the list it sits under already says them. */
  bare?: boolean;
  /** Lists the missions too, each opening here (Overview, where they are not on the board). */
  onOpen?: (tileId: number) => void;
  /** The event is over: the missions can still be opened, there is nothing left to time. */
  over?: boolean;
  /** The clan's own tiers: the ramp is saved by their keys, and the reveal engine reads it by them. */
  tierBands?: TierBand[];
}) {
  const router = useRouter();
  const rules = parseEventRules(event.rules);
  const missionTiles = tiles.filter(isMissionTile);

  const [mode, setMode] = useState<MissionAnnounceMode>(rules.mission?.announceMode ?? 'manual');
  const [order, setOrder] = useState<'random' | 'sequential'>(rules.mission?.order ?? 'random');
  const [intervalMinutes, setIntervalMinutes] = useState(String(rules.mission?.intervalMinutes ?? 60));
  // The recurring schedule. Seeded from the browser's own zone, which is right far more often than
  // UTC is — a host in Sydney setting "20:00" means their 20:00.
  const [daily, setDaily] = useState<MissionDaily>(rules.mission?.daily ?? DEFAULT_DAILY());
  // The difficulty curve. Empty = one pool, which is what missions did before this existed.
  const [ramp, setRamp] = useState<RampPhase[]>(rules.mission?.tierRamp ?? []);
  // Open from the start only for a host who already uses it.
  const [rampSet] = useState(ramp.length > 0);
  const [saving, setSaving] = useState(false);
  const [now] = useState(() => Date.now());
  const [announcing, setAnnouncing] = useState(false);
  const [msg, setMsg] = useState('');
  // Unsaved-changes guard: dirty against the settings as loaded or last saved.
  const configValues = { mode, order, intervalMinutes, daily, ramp };
  const { dirty: configDirty, markSaved: markConfigSaved } = useDirtyForm(configValues);

  if (missionTiles.length === 0) return null;

  // The same test the engine makes before it drops one (lib/revealEngine engineActive).
  const running = !!event.tilesRevealed && !!event.startDate && Date.parse(event.startDate) <= now;

  const blank = missionTiles.filter((t) => !t.revealedAt && isBlankMission(t)).length;
  const hidden = missionTiles.filter((t) => !t.revealedAt).length - blank;
  const live = missionTiles.filter((t) => t.revealedAt && !t.closedAt).length;
  const done = missionTiles.length - hidden - blank - live;

  async function saveConfig() {
    setSaving(true);
    setMsg('');
    try {
      const mission = {
        announceMode: mode,
        order,
        intervalMinutes: Math.max(5, parseInt(intervalMinutes, 10) || 60),
        daily: mode === 'daily' ? daily : null,
        // Phases with no tiers ticked are a restriction on nothing — drop them rather than
        // storing a phase that silently means "anything".
        tierRamp: ramp.filter((p) => p.tiers.length > 0),
      };
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // Only the key this panel owns — the API merges it over the stored rules, so a stale copy of
        // the rest can't wipe what another panel saved since this one rendered.
        body: JSON.stringify({ rules: { mission } }),
      });
      if (res.ok) {
        markConfigSaved(configValues);
        setMsg('Saved.');
        router.refresh();
      } else {
        const d = await res.json().catch(() => ({}));
        setMsg(d.error || 'Save failed.');
      }
    } finally {
      setSaving(false);
    }
  }

  async function announceNext() {
    setAnnouncing(true);
    setMsg('');
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'announce-mission' }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        setMsg(`Mission announced, ${Math.max(0, hidden - 1)} still hidden.`);
        router.refresh();
      } else {
        setMsg(d.error || 'Could not announce.');
      }
    } finally {
      setAnnouncing(false);
    }
  }

  const count = [`${hidden} hidden`, `${live} live`, ...(done > 0 ? [`${done} finished`] : []), ...(blank > 0 ? [`${blank} with no task yet`] : [])].join(', ');

  return (
    <div className={bare ? 'min-w-0 mt-4' : 'min-w-0 mb-6'}>
      {!bare && (
        <>
          <h2 className="text-lg font-bold mb-1 flex items-center gap-2">
            <span className="w-1 h-5 bg-gold rounded-full" />
            Missions
          </h2>
          <p className="text-sm text-text-muted mb-3">
            Bonus tiles that stay hidden until they drop: {count}.
          </p>
        </>
      )}

      {onOpen && (
        <ul className="mb-3 max-h-72 divide-y divide-card-border overflow-y-auto rounded-xl border border-card-border bg-card-bg">
          {missionTiles.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onOpen(t.id)}
                className="flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-gold/10"
              >
                <span className="min-w-0 flex-1 truncate font-medium">{t.label}</span>
                <span className="shrink-0 text-xs text-text-muted">{!t.revealedAt ? (isBlankMission(t) ? 'No task yet' : 'Hidden') : t.closedAt ? 'Finished' : 'Live'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {!over && (
      <div className="border border-card-border rounded-xl bg-card-bg p-4 space-y-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-text-muted mb-1">How they drop</label>
              <Select
                value={mode}
                onChange={(v) => setMode(v as MissionAnnounceMode)}
                ariaLabel="Announce mode"
                options={[
                  { value: 'manual', label: 'When staff announce them' },
                  { value: 'interval', label: 'On a timer' },
                  { value: 'daily', label: 'On a daily schedule' },
                  { value: 'scheduled', label: 'At set times (per mission)' },
                ]}
              />
            </div>
            {mode !== 'scheduled' && (
            <div>
              <label className="block text-xs text-text-muted mb-1">Which one is next</label>
              <Select
                value={order}
                onChange={(v) => setOrder(v as 'random' | 'sequential')}
                ariaLabel="Draw order"
                options={[
                  { value: 'random', label: 'Random' },
                  { value: 'sequential', label: 'In board order' },
                ]}
              />
            </div>
            )}
            {mode === 'interval' && (
              <div>
                <label className="block text-xs text-text-muted mb-1">Every (minutes)</label>
                <Input
                  type="number"
                  min={5}
                  value={intervalMinutes}
                  onChange={(e) => setIntervalMinutes(e.target.value)}
                  className="rounded-lg"
                  aria-label="Interval minutes"
                />
              </div>
            )}
            {mode === 'daily' && (
              <div className="sm:col-span-3">
                <MissionDailyEditor value={daily} onChange={setDaily} eventId={event.id} />
              </div>
            )}
            {mode === 'scheduled' && (
              <p className="sm:col-span-3 text-[11px] text-text-muted">
                Open a mission on the Board, in Edit, and set its reveal time. It goes live then.
              </p>
            )}
          </div>

        {/* The difficulty curve. Not offered in scheduled mode: per-tile times are the host
              saying exactly when each mission lands, and a curve would be second-guessing them. */}
        {mode !== 'scheduled' && (
          <details open={rampSet} className="group border-t border-card-border pt-3">
            <summary className="flex min-h-10 cursor-pointer list-none select-none items-center gap-2 text-sm font-medium text-text-muted hover:text-foreground">
              <span aria-hidden="true" className="transition-transform group-open:rotate-90">▸</span>
              More options
            </summary>
            <div className="pt-2">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <p className="text-sm font-medium">Difficulty curve</p>
                {ramp.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => setRamp(DEFAULT_RAMP)}
                    className="text-xs font-medium px-2.5 py-1 rounded-lg border border-gold/30 text-gold hover:bg-gold/10 transition-colors"
                  >
                    Ramp it up
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setRamp([])}
                    className="text-xs font-medium px-2.5 py-1 rounded-lg border border-card-border text-text-muted hover:text-foreground transition-colors"
                  >
                    Turn off
                  </button>
                )}
              </div>
              <p className="text-[11px] text-text-muted mb-3">
                {ramp.length === 0
                  ? 'Every mission is drawn from one pool, so an Ultra can land on day one and a Troll tile in the last hour.'
                  : 'Each phase covers a share of the event, so this survives the board being cloned into different dates. If a phase runs out of missions the draw falls back to the rest rather than stopping.'}
              </p>

              {ramp.length > 0 && (
                <div className="grid gap-2">
                  {ramp.map((phase, i) => {
                    const from = i === 0 ? 0 : ramp[i - 1].throughPct;
                    const window = phaseWindow(event, from, phase.throughPct);
                    return (
                      <div key={i} className="rounded-lg border border-card-border bg-brown-dark/40 p-3">
                        <div className="flex flex-wrap items-center gap-2 mb-2">
                          <span className="text-xs text-text-muted">First</span>
                          <Input
                            type="number"
                            min={1}
                            max={100}
                            value={phase.throughPct}
                            onChange={(e) =>
                              setRamp((prev) =>
                                prev.map((p, idx) =>
                                  idx === i ? { ...p, throughPct: Number(e.target.value) || p.throughPct } : p,
                                ),
                              )
                            }
                            className="w-16 px-2 py-1 text-right"
                            aria-label={`Phase ${i + 1} ends at percent`}
                          />
                          <span className="text-xs text-text-muted">
                            % of the event{window && <>, {shortDate(window.from)} to {shortDate(window.to)}</>}
                          </span>
                          <button
                            type="button"
                            onClick={() => setRamp((prev) => prev.filter((_, idx) => idx !== i))}
                            className="ml-auto text-xs text-text-muted hover:text-red-400"
                          >
                            Remove
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {tierBands.map((band) => {
                            const on = phase.tiers.includes(band.key);
                            return (
                              <button
                                key={band.key}
                                type="button"
                                onClick={() =>
                                  setRamp((prev) =>
                                    prev.map((p, idx) =>
                                      idx === i
                                        ? {
                                            ...p,
                                            tiers: on
                                              ? p.tiers.filter((t) => t !== band.key)
                                              : [...p.tiers, band.key],
                                          }
                                        : p,
                                    ),
                                  )
                                }
                                className={`text-xs font-medium rounded-lg px-2.5 py-1 border transition-colors ${
                                  on
                                    ? 'bg-gold text-brown-dark border-gold'
                                    : 'border-card-border text-text-muted hover:text-foreground'
                                }`}
                              >
                                {band.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() =>
                      setRamp((prev) => [...prev, { throughPct: 100, tiers: [] }])
                    }
                    className="justify-self-start text-xs font-medium px-2.5 py-1 rounded-lg border border-card-border text-text-muted hover:text-foreground transition-colors"
                  >
                    + Add a phase
                  </button>
                </div>
              )}
            </div>
          </details>
        )}

        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={saveConfig}
            disabled={saving}
            className="px-3 py-2 rounded-lg bg-gold/15 text-gold text-sm font-medium hover:bg-gold/25 disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save timing'}
          </button>
          <UnsavedIndicator dirty={configDirty} />
          {hidden > 0 && (running ? (
            <button
              type="button"
              onClick={announceNext}
              disabled={announcing}
              className="px-3 py-2 rounded-lg bg-accent-green/15 text-accent-green-light text-sm font-medium hover:bg-accent-green/25 disabled:opacity-50"
            >
              {announcing ? 'Announcing…' : 'Announce the next mission'}
            </button>
          ) : (
            <span className="text-xs text-text-muted">You can announce them once the event is running.</span>
          ))}
          {blank > 0 && <span className="text-xs text-amber-300">{blank === 1 ? '1 mission has' : `${blank} missions have`} no task yet, so {blank === 1 ? 'it is' : 'they are'} never announced.</span>}
          {msg && <span className="text-xs text-text-muted">{msg}</span>}
        </div>
      </div>
      )}
    </div>
  );
}

/** What "ramp it up" starts from: easy third, middle third, then the hard stuff. */
const DEFAULT_RAMP: RampPhase[] = [
  { throughPct: 33, tiers: ['troll', 'easy'] },
  { throughPct: 66, tiers: ['medium', 'hard'] },
  { throughPct: 100, tiers: ['ultra'] },
];

/** "Sep 4" — a phase boundary is a day, not a timestamp. */
function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
