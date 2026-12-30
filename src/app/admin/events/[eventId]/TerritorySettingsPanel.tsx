'use client';

import SettingsCard from './settings/SettingsCard';
import { useSaveBar } from './settings/SaveBar';
import { Segmented, SettingRow, Switch } from './settings/controls';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import ClanLink from '@/components/ClanLink';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import { parseEventRules } from '@/lib/eventRules';
import { COMPETE_LABEL, isCompeteMeasure } from '@/lib/competeRules';
import { DEFAULT_TERRITORY, type TerritoryOnRotate, type TerritoryRules } from '@/lib/gameModes/rules';
import { poolNeed, regionOrder, regionTiles, slotDay } from '@/lib/gameModes/territory';
import { AREAS, REGIONS, regionName } from '@/lib/gameModes/territoryMap';
import { TERRITORY_STARTER_WORTH } from '@/lib/gameModes/territoryStarter';
import { clanFetch } from '@/lib/clanFetch';
import type { Event } from '@/lib/types';

type PanelTile = { id: number; label: string; position: number; icon?: string | null; compete?: string | null };

/** Regions shown before "Show the other regions". */
const FIRST_ROWS = 6;

/**
 * Territory war (rules.territory, lib/gameModes/territory), set up in five numbered steps in the
 * order a host thinks about them, as the host-screen mockup lays them out: the regions and their
 * challenges (step 1, its own card, like the Tiles tab reading "Regions"), then the war rules: homes,
 * who can attack, when a region changes hands, and what holding is worth. Every choice says what it
 * does; the defaults play well untouched, and a "What players read" summary shows the result.
 * Saves only its own rules key; the API merges it over the rest.
 */
export default function TerritorySettingsPanel({ event, tiles, tileLinks = true }: { event: Event; tiles: PanelTile[]; /** May edit the board's tiles: fill the pools and open a challenge. */ tileLinks?: boolean }) {
  const router = useRouter();
  const stored: TerritoryRules = parseEventRules(event.rules).territory ?? DEFAULT_TERRITORY;
  const storedMap = useMemo(() => regionTiles(stored, tiles), [stored, tiles]);
  const storedOrder = useMemo(() => regionOrder(stored, tiles), [stored, tiles]);
  const fromStored = () => ({
    rotateHours: stored.rotateHours,
    onRotate: stored.onRotate,
    flip: stored.flip,
    homes: stored.homes,
    attack: stored.attack,
    pointsPerHour: stored.pointsPerHour,
    regionWorth: { ...(stored.regionWorth ?? {}) } as Record<string, number>,
    areaBonus: stored.areaBonus,
    regions: Object.fromEntries(Object.entries(storedMap).map(([k, v]) => [k, v == null ? '' : String(v)])) as Record<string, string>,
  });
  const [form, setForm] = useState(fromStored);
  const [saving, setSaving] = useState(false);
  const [allRows, setAllRows] = useState(false);
  const [lastBonus, setLastBonus] = useState(stored.areaBonus || 1);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const base = Math.max(1, Math.min(1000, Math.round(form.pointsPerHour) || 1));
  const worthOf = (key: string) => form.regionWorth[key] ?? base;
  const typed = (): TerritoryRules => ({
    // Pools are edited on the Tiles tab; this panel keeps them as they are.
    pools: stored.pools ?? {},
    rotateHours: form.rotateHours,
    onRotate: form.onRotate,
    flip: form.flip,
    homes: form.homes,
    attack: form.attack,
    pointsPerHour: base,
    // Only the regions that differ from the base are stored: change the base and the rest follow.
    regionWorth: Object.fromEntries(Object.entries(form.regionWorth).filter(([, v]) => v !== base)),
    areaBonus: Math.max(0, Math.min(1000, Math.round(form.areaBonus) || 0)),
    regions: Object.fromEntries(Object.entries(form.regions).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)])),
  });
  const dirty = JSON.stringify(form) !== JSON.stringify(fromStored());
  const inBar = useSaveBar('territory', 'Territory war', dirty, () => save(), () => setForm(fromStored()));
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setMsg(null);
  };
  const setWorth = (key: string, n: number) => {
    const next = { ...form.regionWorth };
    if (n === base) delete next[key];
    else next[key] = n;
    set('regionWorth', next);
  };

  const dupes = useMemo(() => {
    const seen = new Map<string, number>();
    for (const v of Object.values(form.regions)) if (v) seen.set(v, (seen.get(v) ?? 0) + 1);
    return new Set([...seen].filter(([, n]) => n > 1).map(([v]) => v));
  }, [form.regions]);

  // Rotation: how many tiles each region needs for the war, and the regions short of it.
  const when = (v: string | null | undefined) => {
    const t = v ? Date.parse(v.includes('T') ? v : `${v.replace(' ', 'T')}Z`) : NaN;
    return Number.isFinite(t) ? t : null;
  };
  const startMs = when(event.startDate);
  const endMs = when(event.endDate);
  const need = poolNeed({ rotateHours: form.rotateHours }, startMs, endMs);
  const short = REGIONS.filter((r) => storedOrder[r.key].length < need);
  const [filling, setFilling] = useState(false);
  async function fillRest() {
    if (dirty && !(await save())) return;
    setFilling(true);
    try {
      const res = await clanFetch(`/api/events/${event.id}/territory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'fill-pools', mode: 'fill' }),
      });
      const data = await res.json().catch(() => ({}));
      setMsg(res.ok ? { type: 'success', text: 'Every region is filled from its own list.' } : { type: 'error', text: data.error || 'Could not fill the regions.' });
      if (res.ok) router.refresh();
    } finally {
      setFilling(false);
    }
  }

  async function save(): Promise<boolean> {
    if (dupes.size) {
      setMsg({ type: 'error', text: 'Each tile can decide only one region. Pick a different challenge for the regions marked "Used twice".' });
      return false;
    }
    setSaving(true);
    setMsg(null);
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules: { territory: typed() } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: 'error', text: data.error || 'Could not save the war settings.' });
        return false;
      }
      setMsg({ type: 'success', text: 'Saved.' });
      router.refresh();
      return true;
    } catch {
      setMsg({ type: 'error', text: 'Could not save the war settings.' });
      return false;
    } finally {
      setSaving(false);
    }
  }

  const tileById = new Map(tiles.map((t) => [String(t.id), t]));
  const tileOptions = [...tiles].sort((a, b) => a.position - b.position).map((t) => ({ value: String(t.id), label: t.label || `Tile ${t.position + 1}` }));
  const mapped = REGIONS.filter((r) => form.regions[r.key]).length;
  const rows = allRows ? REGIONS : REGIONS.slice(0, FIRST_ROWS);
  const started = !!event.startDate && Date.parse(event.startDate) <= Date.now();
  const raidKeys = Object.keys(TERRITORY_STARTER_WORTH);
  const raidsDouble = raidKeys.every((k) => worthOf(k) === base * 2) && REGIONS.every((r) => raidKeys.includes(r.key) || worthOf(r.key) === base);
  const allSame = REGIONS.every((r) => worthOf(r.key) === base);
  const odd = REGIONS.filter((r) => worthOf(r.key) !== base);

  // What players will read, from the choices as they stand.
  const summary = [
    form.homes === 'random' ? 'Every team starts with a home region dealt at random, spread apart.' : form.homes === 'captains' ? 'Every team starts with a home region its captain picks.' : 'Every team starts with a home region the host assigns.',
    form.attack === 'adjacent' ? 'Teams take regions on the border of what they hold.' : 'Any team can take any region.',
    form.flip === 'instant' ? 'A region changes hands the moment its best result is beaten.' : 'A better result takes a region at the next hour mark.',
    ...(form.rotateHours > 0
      ? [`Every ${form.rotateHours} hours each region moves to the next tile of its pool, and only results on the live tile count.${form.onRotate === 'open' ? ' A region on a new tile opens up: the best result on it takes it.' : ' Holders keep a region until a team beats them on the new tile.'}`]
      : []),
    `Each region held earns ${base} point${base === 1 ? '' : 's'} an hour${odd.length ? ` (${odd.map((r) => `${r.name} ${worthOf(r.key)}`).join(', ')})` : ''}${form.areaBonus > 0 ? `, and holding a whole area adds ${form.areaBonus}` : ''}.`,
    'Most points at the end wins.',
  ];

  return (
    <div className="space-y-7">
      <SettingsCard
        id="territory-regions"
        title="Regions"
        description={
          <>
            <StepTag n={1} /> Check the challenge for each region. The best result on it, among the teams allowed to attack, holds the region. The starter board fills all 11.
          </>
        }
        aside={
          <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${mapped === REGIONS.length ? 'border-accent-green/50 text-accent-green-light' : 'border-gold/50 text-gold'}`}>
            {mapped} of {REGIONS.length} regions ready
          </span>
        }
        flush
      >
        {tiles.length === 0 ? (
          <div className="px-5 py-4 text-[13px] text-text-muted">
            {tileLinks ? (
              <>
                This board has no tiles yet. Add one challenge tile per region on the{' '}
                <ClanLink href={`/admin/events/${event.id}/tiles`} className="font-semibold text-gold hover:underline">Tiles tab</ClanLink>, then come back to match them to regions.
              </>
            ) : (
              'This board has no tiles yet. Match them to regions here once a tile editor has added them.'
            )}
          </div>
        ) : (
          <>
            <div className="hidden grid-cols-[44px_minmax(0,0.9fr)_minmax(0,1.4fr)_6.5rem] gap-3 px-5 pt-4 text-[11px] text-text-muted sm:grid">
              <span />
              <span>Region</span>
              <span>Hold challenge</span>
              <span>Points an hour</span>
            </div>
            <ul className="divide-y divide-card-border/60">
              {rows.map((r) => {
                const id = form.regions[r.key] ?? '';
                const t = id ? tileById.get(id) : undefined;
                return (
                  <li key={r.key} className="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 px-5 py-3 sm:grid-cols-[44px_minmax(0,0.9fr)_minmax(0,1.4fr)_6.5rem]">
                    <span className="flex h-11 w-11 items-center justify-center rounded-lg border border-card-border bg-brown-dark">
                      {t?.icon ? (
                        // eslint-disable-next-line @next/next/no-img-element -- a small sprite from our image cache
                        <img src={t.icon} alt="" width={30} height={30} className="h-[30px] w-[30px] object-contain [image-rendering:pixelated]" />
                      ) : (
                        <span className="font-serif text-lg font-bold text-text-muted" aria-hidden>{r.name[0]}</span>
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[14px] font-bold">{r.name}</div>
                      <div className="truncate text-[11.5px] text-text-muted" title={r.content}>{r.content}</div>
                    </div>
                    <div className="col-span-2 min-w-0 sm:col-span-1">
                      {storedOrder[r.key].length > 1 ? (
                        <div className="text-[13px]">
                          <span className="font-semibold">{storedOrder[r.key].length} tiles take turns here.</span>{' '}
                          {tileLinks && (
                            <ClanLink href={`/admin/events/${event.id}/tiles#territory-pools`} className="inline-flex min-h-11 items-center font-semibold text-gold hover:underline sm:min-h-0">
                              Edit the pool
                            </ClanLink>
                          )}
                        </div>
                      ) : (
                      <>
                      <Select
                        value={id}
                        onChange={(v) => set('regions', { ...form.regions, [r.key]: v })}
                        options={tileOptions}
                        placeholder="No challenge: sits out"
                        ariaLabel={`${r.name} challenge`}
                        searchable={tileOptions.length > 12}
                        className="w-full"
                      />
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11.5px] text-text-muted">
                        {t && isCompeteMeasure(t.compete) && <span>{COMPETE_LABEL[t.compete]} wins</span>}
                        {tileLinks && t && !t.compete && <span className="text-gold">Not a competitive tile: open it and pick how it is won</span>}
                        {id && dupes.has(id) && <span className="text-red-400">Used twice</span>}
                        {tileLinks && t && (
                          <ClanLink href={`/admin/events/${event.id}/tiles?tile=${t.id}`} className="inline-flex min-h-11 items-center font-semibold text-gold hover:underline sm:min-h-0">
                            Edit challenge
                          </ClanLink>
                        )}
                      </div>
                      </>
                      )}
                    </div>
                    <div className="col-span-2 flex items-center gap-2 sm:col-span-1">
                      <span className="text-[12px] text-text-muted sm:hidden">Points an hour</span>
                      <NumberInput value={worthOf(r.key)} onChange={(n) => setWorth(r.key, n)} min={0} max={1000} fallback={base} className="w-20" aria-label={`${r.name} points an hour`} />
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-card-border/70 px-5 py-3">
              <button
                type="button"
                onClick={() => setAllRows((v) => !v)}
                className="min-h-11 text-[13px] font-semibold text-gold hover:underline"
              >
                {allRows ? 'Show fewer regions' : `Show the other ${REGIONS.length - FIRST_ROWS} regions`}
              </button>
              <span className="text-[12px] text-text-muted">
                Edit challenge opens the tile: what is measured (fastest, most kills, cheapest gear), gear and food rules, tie-breaks.
              </span>
            </div>
          </>
        )}
      </SettingsCard>

      <SettingsCard
        title="War rules"
        description={
          <>
            <StepTag n={2} /> to <StepTag n={5} /> How regions are taken and what holding them is worth. The defaults play well; change only what you want different.
            {started && <span className="mt-2 block text-gold">The war has started: changes apply from the next check.</span>}
          </>
        }
        flush
      >
        <SettingRow title={<StepTitle n={2}>Home regions</StepTitle>} hint="Where each team starts. A home counts like any region and can be lost." stack>
          <Segmented
            label="Home regions"
            value={form.homes}
            onChange={(v) => set('homes', v)}
            options={[
              { value: 'random', label: 'Random, spread apart', hint: 'Dealt as soon as there are teams, as far apart as the map allows, and dealt again if the teams change. Nothing for you or the captains to do.' },
              { value: 'captains', label: 'Captains pick', hint: 'Teammates back a home on the board and the captain picks it. A team without a pick at the start gets its most-backed home, or one dealt at random.' },
              { value: 'host', label: 'Host assigns', hint: 'You assign homes from the board: open a region and use Assign as home. A team left without one is dealt one at the start.' },
            ]}
          />
        </SettingRow>
        <SettingRow title={<StepTitle n={3}>Who can attack a region</StepTitle>} hint="This is what makes it a war of fronts rather than a free-for-all." stack>
          <Segmented
            label="Who can attack a region"
            value={form.attack}
            onChange={(v) => set('attack', v)}
            options={[
              { value: 'adjacent', label: 'Teams on its border', hint: 'A team can only take regions next to ones it holds, so fronts move one region at a time. A team that holds nothing can strike anywhere, so nobody is ever knocked out.' },
              { value: 'any', label: 'Anyone', hint: 'Any team can take any region. Faster and more chaotic; borders stop mattering.' },
            ]}
          />
        </SettingRow>
        <SettingRow title={<StepTitle n={4}>A region changes hands</StepTitle>} hint="Points are counted to the minute either way." stack>
          <Segmented
            label="A region changes hands"
            value={form.flip}
            onChange={(v) => set('flip', v)}
            options={[
              { value: 'instant', label: 'The moment its best is beaten', hint: 'Checked every minute: beat the best result and the region is yours straight away.' },
              { value: 'hourly', label: 'On the hour', hint: '"On the hour" stops last-second sniping: a better result waits for the next hour mark before the region flips, so the holder sees it coming.' },
            ]}
          />
        </SettingRow>
        <SettingRow title="Rotate every" hint="Each region has a pool of tiles and one is live at a time. Lines up with the daily map post. A region with one tile never rotates." stack>
          <Segmented
            label="Rotate every"
            value={String(form.rotateHours) as '0' | '12' | '24' | '48'}
            onChange={(v) => set('rotateHours', Number(v))}
            showHint={false}
            options={[
              { value: '0', label: 'Off' },
              { value: '12', label: '12h' },
              { value: '24', label: '24h' },
              { value: '48', label: '48h' },
            ]}
          />
          <div className={`mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2 ${form.rotateHours === 0 || short.length === 0 ? 'border-accent-green/40 bg-accent-green/5' : 'border-[#6b4a1f] bg-[#2b2114]'}`}>
            <span className={`text-[13px] font-semibold ${form.rotateHours === 0 || short.length === 0 ? 'text-accent-green-light' : 'text-[#f2b45a]'}`}>
              {form.rotateHours === 0
                ? 'Rotation is off. Each region keeps its first tile.'
                : short.length === 0
                  ? 'Every region is filled for the whole war.'
                  : `Needs ${need} tiles a region.${tileLinks ? ' Fill the rest?' : ' A tile editor can fill the rest.'}`}
            </span>
            {tileLinks && form.rotateHours > 0 && short.length > 0 && !started && (
              <button
                type="button"
                onClick={fillRest}
                disabled={filling || saving}
                className="min-h-11 rounded-lg border border-gold bg-gold px-4 text-[13px] font-extrabold text-brown-dark disabled:opacity-50"
              >
                {filling ? 'Filling…' : 'Fill every region'}
              </button>
            )}
          </div>
          {form.rotateHours > 0 && short.length > 0 && (
            <p className="mt-2 text-[12px] text-text-muted">
              Short now: {short.map((r) => `${r.name} (${storedOrder[r.key].length} of ${need}, repeats from day ${slotDay({ rotateHours: form.rotateHours }, Math.max(1, storedOrder[r.key].length))})`).join(', ')}.
            </p>
          )}
        </SettingRow>
        <SettingRow title="When a region's tile changes" hint="Only results on the live tile count for its region." stack>
          <div role="radiogroup" aria-label="When a region's tile changes" className={`grid gap-2 ${form.rotateHours === 0 ? 'opacity-45' : ''}`}>
            {([
              ['keep', 'Holder keeps it until beaten on the new tile (default)', 'The team holding the region stays on top. Others must beat them at the new fight.'],
              ['open', 'Region opens up: best result on the new tile takes it', 'Nobody holds it at the switch, so it earns nobody points until the first result on the new tile claims it.'],
            ] as [TerritoryOnRotate, string, string][]).map(([v, title, line]) => {
              const on = form.onRotate === v;
              return (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={form.rotateHours === 0}
                  onClick={() => set('onRotate', v)}
                  className={`flex min-h-11 items-start gap-3 rounded-lg border px-3.5 py-3 text-left ${on ? 'border-gold bg-[#2a2117]' : 'border-card-border bg-brown-dark hover:border-gold/50'}`}
                >
                  <span className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-gold' : 'border-[#5a4526]'}`} aria-hidden>
                    {on && <span className="h-2 w-2 rounded-full bg-gold" />}
                  </span>
                  <span className="flex flex-col gap-0.5">
                    <span className="text-[14px] font-extrabold">{title}</span>
                    <span className="text-[12px] leading-snug text-text-muted">{line}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </SettingRow>
        <SettingRow title={<StepTitle n={5}>Points an hour</StepTitle>} hint="What a team earns for every hour it holds a region. Set a region's own worth in step 1.">
          <div className="flex items-center gap-2">
            <NumberInput value={form.pointsPerHour} onChange={(n) => set('pointsPerHour', n)} min={1} max={1000} fallback={1} className="w-20" aria-label="Points an hour per region" />
            <span className="text-[13px] text-text-muted">a region</span>
          </div>
        </SettingRow>
        <SettingRow
          title="Raid regions worth more"
          hint={`Kourend, Morytania and the Desert (the raids) earn double, so the map has prizes worth fighting over.${!allSame && !raidsDouble ? ' Your regions have their own worths now.' : ''}`}
        >
          <Switch
            on={raidsDouble}
            label="Raid regions worth more"
            onChange={(on) => set('regionWorth', on ? Object.fromEntries(raidKeys.map((k) => [k, base * 2])) : {})}
          />
        </SettingRow>
        <SettingRow
          title="Area bonuses"
          hint={
            <>
              Holding every region of an area earns extra each hour: {AREAS.map((a) => `${a.name} (${a.regions.map(regionName).join(', ')})`).join('; ')}.
            </>
          }
        >
          <div className="flex items-center gap-3">
            {form.areaBonus > 0 && (
              <span className="flex items-center gap-2">
                <span className="text-[13px] text-text-muted">+</span>
                <NumberInput value={form.areaBonus} onChange={(n) => set('areaBonus', n)} min={1} max={1000} fallback={1} className="w-20" aria-label="Area bonus an hour" />
              </span>
            )}
            <Switch
              on={form.areaBonus > 0}
              label="Area bonuses"
              onChange={(on) => {
                if (!on) setLastBonus(form.areaBonus || 1);
                set('areaBonus', on ? lastBonus || 1 : 0);
              }}
            />
          </div>
        </SettingRow>
        <div className="border-t border-card-border/70 px-5 py-4">
          <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-text-muted">What players read</div>
          <p className="mt-1.5 text-[13px] leading-relaxed">{summary.join(' ')}</p>
        </div>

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
    </div>
  );
}

function StepTag({ n }: { n: number }) {
  return <span className="mr-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-gold align-[1px] text-[11px] font-black text-brown-dark">{n}</span>;
}

function StepTitle({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <StepTag n={n} />
      {children}
    </span>
  );
}
