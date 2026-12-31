'use client';

// The Point Hunt tab: hundreds of tiles at once, handled a ladder at a time. Say how many tiles come from
// each level, then tap a boss or skill to change all of its steps together.

import { useEffect, useState } from 'react';
import Input from '@/components/Input';
import { amountText, DIFFICULTIES, hoursText, PACES, nextSeed, rowOf, setPoints, titleOf, deal, type Difficulty } from '@/lib/boardGen/deal';
import { dealLadders, dropPay, extraPoints, groupLevel, groupPoints, groupSize, HOURS_A_DAY, huntHours, isLongShot, LADDER_KINDS, levelSplit, nextStep, pacedPool, partyFor, rungsOf, shiftSteps, type LadderGroup, type LadderSettings } from '@/lib/boardGen/ladders';
import { activePlayers, LENGTHS, MAX_TEAM, shortFor } from '@/lib/boardGen/board';
import type { GeneratorData, Pace } from '@/lib/boardGen/types';
import { LEVELS, type ContentLevel } from '@/lib/contentLevels';
import type { TileCsvRow } from '@/lib/csvTiles';
import { cn } from '@/lib/utils';
import { DEFAULT_DAYS } from './BoardTab';
import { TeamField } from '@/components/boardGen/Board';
import { btn, btnGold, Facts, Field, LeftOut, LevelGuide, LevelTag, link, Pic, Seg, useUndo } from '@/components/boardGen/parts';

interface State {
  groups: LadderGroup[];
  settings: Omit<LadderSettings, 'taken' | 'pace'>;
  difficulty: Difficulty;
  pace: Pace;
  seed: number;
  /** The new list takes the place of the one on the board, instead of going on the end of it. */
  fresh: boolean;
}

/** From here up a list was dealt, not started by hand, and a second one is meant to replace it. */
const WHOLE_LIST = 50;

type GroupBy = 'kind' | 'level' | 'region';
/** Groups shown per heading before "Show all". */
const PREVIEW = 8;

const sum = (list: number[]) => list.reduce((a, x) => a + x, 0);
const iconOf = (g: LadderGroup) => g.task?.icon ?? g.extras[0]?.icon ?? null;
const kindOf = (g: LadderGroup) => (g.extras.some((e) => e.pieces) ? 'Sets, paid piece by piece' : g.task && g.steps.length ? (g.task.kind === 'xp' ? 'Skills' : 'Bosses, raids and clues') : g.extras.some((e) => e.kind === 'feat') ? 'One-off feats' : 'Drops only');
const KIND_ORDER = ['Bosses, raids and clues', 'Skills', 'One-off feats', 'Sets, paid piece by piece', 'Drops only'];

export default function LadderTab({ data, seed, busy, onAdd, onDirty }: {
  data: GeneratorData;
  seed: number;
  busy: boolean;
  onAdd: (rows: TileCsvRow[], label: string, replace?: boolean) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const takenBy = (fresh: boolean) => (fresh ? data.alsoTaken : [...data.alsoTaken, ...data.squares.flatMap((s) => s.families)]);
  const roomFor = (fresh: boolean) => (fresh && data.replace ? data.replace.room : data.room);
  const redeal = (s: Omit<State, 'seed'>, from: number): State => {
    const next = nextSeed(from);
    const pool = pacedPool(data.pool, s.pace);
    // Locked ladders keep their steps, timed for this pace.
    const now = new Map(pool.map((t) => [t.id, t]));
    const locked = s.groups.filter((g) => g.lock).map((g) => ({ ...g, task: g.task && (now.get(g.task.id) ?? g.task), extras: g.extras.map((t) => now.get(t.id) ?? t) }));
    const { groups } = dealLadders({ pool, settings: { ...s.settings, taken: takenBy(s.fresh), pace: s.pace }, locked, seed: next });
    return { ...s, groups, seed: next };
  };
  const { state, set, undo, steps: undos } = useUndo<State>(() => {
    const fresh = (data.replace?.tiles ?? 0) >= WHOLE_LIST;
    return redeal({
      fresh,
      groups: [],
      difficulty: 'mid',
      pace: data.habits?.pace ?? 'regular',
      settings: { days: data.days ?? DEFAULT_DAYS, team: Math.min(MAX_TEAM, Math.max(1, Math.round(data.teamSize ?? data.teamGuess))), steps: 3, perLevel: levelSplit('mid', fresh ? Math.min(data.replace!.tiles, 300) : Math.min(100, data.room)), kinds: { count: true, xp: true, feat: true, drop: true }, out: [] },
    }, seed);
  });
  const [sel, setSel] = useState<string | null>(null);
  const [by, setBy] = useState<GroupBy>('kind');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string[]>([]);
  const [guide, setGuide] = useState(false);
  useEffect(() => onDirty(undos > 0), [undos, onDirty]);

  const { groups, settings, fresh } = state;
  const room = roomFor(fresh);
  const taken = takenBy(fresh);
  const want = sum(settings.perLevel);
  const pay = dropPay({ ...settings, pace: state.pace });
  const total = sum(groups.map(groupSize));
  const points = sum(groups.map((g) => groupPoints(g, pay)));
  const counts = [...new Set([50, 100, 200, 250, 300].filter((n) => n <= room).concat(want, room < 50 ? room : []))].sort((a, b) => a - b);

  const change = (patch: Partial<State['settings']>, difficulty = state.difficulty, from = groups) => set(redeal({ groups: from, difficulty, fresh, pace: state.pace, settings: { ...settings, ...patch } }, state.seed));
  /** Change one group; an emptied one goes. */
  const edit = (key: string, patch: Partial<LadderGroup>) => {
    const next = groups.map((g) => (g.group === key ? { ...g, ...patch } : g)).filter((g) => groupSize(g) > 0);
    if (!next.some((g) => g.group === key)) setSel(null);
    set({ ...state, groups: next });
  };

  const headingOf = (g: LadderGroup) => (by === 'kind' ? kindOf(g) : by === 'level' ? LEVELS[groupLevel(g) - 1].name : (g.task ?? g.extras[0]).region);
  const headings = by === 'kind'
    ? KIND_ORDER
    : [...new Set(groups.map(headingOf))].sort((a, b) => (a === 'Anywhere' ? 1 : b === 'Anywhere' ? -1 : by === 'level' ? LEVELS.findIndex((l) => l.name === b) - LEVELS.findIndex((l) => l.name === a) : a.localeCompare(b)));
  const q = query.trim().toLowerCase();
  const hit = (g: LadderGroup) => {
    const text = `${g.name} ${g.task?.label ?? ''} ${g.extras.flatMap((e) => [e.label, ...(e.pieces ?? []).map((p) => p.label)]).join(' ')}`.toLowerCase().replace(/['’]/g, '');
    return !q || text.includes(q.replace(/['’]/g, '')) || shortFor(q, text);
  };

  const add = () => {
    const rows = [...groups]
      .sort((a, b) => groupLevel(a) - groupLevel(b) || a.name.localeCompare(b.name))
      .flatMap((g) => [...rungsOf(g).map((r) => rowOf(r, r.points)), ...g.extras.map((t) => rowOf(deal(t), extraPoints(t, pay), pay))]);
    onAdd(rows, `${rows.length} generated`, fresh);
  };

  const active = groups.find((g) => g.group === sel);
  const panel = active && groupPanel(active);

  function groupPanel(g: LadderGroup) {
    const easier = shiftSteps(g, -1);
    const harder = shiftSteps(g, 1);
    const longer = nextStep(g, { ...settings, pace: state.pace }, 1.8);
    const party = g.task ? partyFor(g.task, { ...settings, pace: state.pace }) : 1;
    const hasSteps = g.task != null && g.steps.length > 0;
    return (
      <div>
        <div className="mb-3 flex items-start gap-3">
          <Pic src={iconOf(g)} size={44} />
          <div className="min-w-0">
            <h3 className="font-bold leading-snug">{g.name}</h3>
            <p className="mb-1 text-sm text-text-muted">{groupSize(g)} {groupSize(g) === 1 ? 'tile' : 'tiles'}, {groupPoints(g, pay)} points</p>
            <LevelTag level={groupLevel(g)} />
          </div>
        </div>
        {hasSteps && <p className="mb-2 text-xs text-text-muted">{party > 1 ? 'Everybody in the raid counts, so a full party gets there in fewer raids. ' : ''}Hours are everyone&rsquo;s added up. Each step pays for its new part only.</p>}
        <ul className="text-sm">
          {rungsOf(g).map((r, i) => (
            <PanelRow key={r.n} title={titleOf(r)} sub={`${i ? `${hoursText(r.hours)} in all, ${hoursText(r.extra)} of it new` : `About ${hoursText(r.hours)}`}${party > 1 ? `. ${raidsText(r.n, party, g.group === 'nex' ? 'kill' : 'raid')}` : ''}`} points={r.points} onRemove={() => edit(g.group, { steps: g.steps.filter((n) => n !== r.n), lock: true })} />
          ))}
          {g.extras.map((t) => (
            <PanelRow
              key={t.id}
              title={t.label}
              sub={`${t.kind === 'drop' ? 'Drop, about' : 'About'} ${hoursText(t.hours)}${isLongShot(t, settings.days) ? ', a long shot' : ''}`}
              points={extraPoints(t, pay)}
              onRemove={() => edit(g.group, { extras: g.extras.filter((e) => e.id !== t.id), lock: true })}
            />
          ))}
          {g.extras.map((t) => {
            const set = setPoints(t, pay);
            return set && (
              <li key={`${t.id}-pieces`} className="border-t border-card-border-soft py-2 text-xs text-text-muted">
                <p className="mb-1">One tile. Each piece pays when it lands, all of them pay the bonus.</p>
                <ul className="space-y-1">
                  {t.pieces!.map((p, i) => <li key={p.label} className="flex justify-between gap-3"><span>{p.label}, {hoursText(p.hours)}</span><b className="tabular-nums text-foreground/85">{set.pieces[i]}</b></li>)}
                  <li className="flex justify-between gap-3 text-gold"><span>Bonus for the full set</span><b className="tabular-nums">{set.bonus}</b></li>
                </ul>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          {hasSteps && (
            <>
              <button type="button" disabled={!easier} onClick={() => easier && edit(g.group, { steps: easier, lock: true })} className={btn}>Make easier</button>
              <button type="button" disabled={!harder} onClick={() => harder && edit(g.group, { steps: harder, lock: true })} className={btn}>Make harder</button>
              <button type="button" disabled={longer == null} onClick={() => longer != null && edit(g.group, { steps: [...g.steps, longer], lock: true })} className={btn}>Add a step</button>
            </>
          )}
          <button type="button" onClick={() => edit(g.group, { lock: !g.lock })} className={btn}>{g.lock ? 'Unlock' : 'Lock it in'}</button>
          <button type="button" onClick={() => { setSel(null); change({ out: [...settings.out, g.group] }, state.difficulty, groups.filter((x) => x !== g)); }} className={btn}>Leave it out</button>
        </div>
        <button type="button" onClick={() => setSel(null)} className={cn(link, 'mt-2')}>Close</button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-text-muted">
        Runs {settings.days} days{data.days == null ? ' (the event has no dates yet)' : ''}. Every boss, skill and raid is a ladder, and each step pays only for the extra work.
        {!fresh && taken.length > 0 && ' Anything already on your board is skipped.'}
      </p>
      <div className="flex flex-wrap gap-x-6 gap-y-4">
        {data.replace && (
          <Field label={`The ${data.replace.tiles} already on your list`}>
            <Seg label="What happens to the tiles already on your list" value={fresh ? 'fresh' : 'add'} options={[['fresh', 'Start over'], ['add', 'Add to them']] as const} onChange={(v) => { setSel(null); set(redeal({ ...state, fresh: v === 'fresh' }, state.seed)); }} />
          </Field>
        )}
        <Field label="How many tiles">
          <Seg label="How many tiles" value={want} options={counts.map((n) => [n, String(n)] as const)} onChange={(n) => change({ perLevel: levelSplit(state.difficulty, n) })} />
        </Field>
        {data.days == null && (
          <Field label="How long it runs">
            <Seg label="How long it runs" value={settings.days} options={LENGTHS.slice(1)} onChange={(days) => change({ days })} />
          </Field>
        )}
        <TeamField value={settings.team} onChange={(team) => change({ team })} />
        <Field label="How sweaty your clan is">
          <Seg<Pace> label="How sweaty your clan is" value={state.pace} options={PACES.map((p) => [p.key, p.name] as const)} onChange={(pace) => set(redeal({ ...state, pace }, state.seed))} />
        </Field>
        <Field label="How hard">
          <Seg<Difficulty> label="How hard" value={state.difficulty} options={DIFFICULTIES.map((d) => [d.key, d.name] as const)} onChange={(d) => change({ perLevel: levelSplit(d, want) }, d)} />
        </Field>
        <Field label="Steps per ladder">
          <Seg label="Steps per ladder" value={settings.steps} options={[[1, '1'], [2, '2'], [3, '3'], [4, '4']]} onChange={(steps) => change({ steps })} />
        </Field>
        <Field label="What's on it">
          <div className="flex flex-wrap gap-1.5">
            {LADDER_KINDS.map((k) => {
              const on = settings.kinds[k.key];
              const last = on && Object.values(settings.kinds).filter(Boolean).length === 1;
              return (
                <button key={k.key} type="button" aria-pressed={on} disabled={last} onClick={() => change({ kinds: { ...settings.kinds, [k.key]: !on } })} className={cn('min-h-12 rounded-lg border px-3.5 text-sm transition-colors', on ? 'border-gold/50 bg-gold/10 text-foreground' : 'border-card-border text-text-muted line-through')}>
                  {k.name}
                </button>
              );
            })}
            {settings.kinds.xp && (
              <button type="button" aria-pressed={!settings.noCombatXp} title="Attack, Strength, Defence, Hitpoints, Ranged and Magic. Slayer and Prayer stay either way" onClick={() => change({ noCombatXp: !settings.noCombatXp })} className={cn('min-h-12 rounded-lg border px-3.5 text-sm transition-colors', !settings.noCombatXp ? 'border-gold/50 bg-gold/10 text-foreground' : 'border-card-border text-text-muted line-through')}>
                Combat skills
              </button>
            )}
            <button type="button" aria-pressed={!!settings.pvp} title="Easy to fake and hard to prove, so off unless you want them" onClick={() => change({ pvp: !settings.pvp })} className={cn('min-h-12 rounded-lg border px-3.5 text-sm transition-colors', settings.pvp ? 'border-gold/50 bg-gold/10 text-foreground' : 'border-card-border text-text-muted line-through')}>
              Player kills
            </button>
          </div>
        </Field>
      </div>

      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">Tiles from each tier</h3>
          <button type="button" aria-expanded={guide} onClick={() => setGuide(!guide)} className={link}>{guide ? 'Hide the tiers' : 'What is in each tier?'}</button>
        </div>
        <div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {settings.perLevel.map((n, i) => {
            const bump = (by: number) => change({ perLevel: settings.perLevel.map((x, j) => (j === i ? Math.max(0, x + by) : x)) });
            const step = want < 60 ? 1 : 5;
            return (
              <div key={i} className="flex items-center justify-between gap-2 rounded-xl border border-card-border bg-brown-dark p-3 sm:block">
                <LevelTag level={(i + 1) as ContentLevel} />
                <div className="flex items-center gap-1 sm:mt-2 sm:justify-between">
                  <button type="button" disabled={n === 0 || want - Math.min(n, step) < 1} aria-label={`Fewer ${LEVELS[i].name} tiles`} onClick={() => bump(-step)} className={cn(btn, 'w-11 px-0')}>-</button>
                  <b className="w-10 text-center tabular-nums">{n}</b>
                  <button type="button" disabled={want + step > room} aria-label={`More ${LEVELS[i].name} tiles`} onClick={() => bump(step)} className={cn(btn, 'w-11 px-0')}>+</button>
                </div>
              </div>
            );
          })}
        </div>
        {guide && <div className="mt-3"><LevelGuide pool={data.pool} /></div>}
      </div>
      <LeftOut items={settings.out.map((k) => ({ key: k, name: data.pool.find((t) => t.group === k)?.groupName ?? k }))} onBack={(k) => change({ out: settings.out.filter((x) => x !== k) })} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <Seg<GroupBy> label="Group by" value={by} options={[['kind', 'By kind'], ['level', 'By tier'], ['region', 'By region']]} onChange={setBy} />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a boss, skill or drop" aria-label="Find a boss, skill or drop" className="sm:w-64" />
          </div>
          {headings.map((h) => {
            const list = groups.filter((g) => headingOf(g) === h && hit(g)).sort((a, b) => groupLevel(b) - groupLevel(a) || a.name.localeCompare(b.name));
            if (!list.length) return null;
            const all = !!q || open.includes(h);
            // The open one stays in view even when its heading is folded.
            const shown = all ? list : list.filter((g, i) => i < PREVIEW || g.group === sel);
            return (
              <section key={h} className="mb-5">
                <div className="flex items-baseline justify-between gap-3 border-b border-card-border pb-1.5">
                  <h3 className="font-bold">{h}</h3>
                  <span className="text-xs text-text-muted">{sum(list.map(groupSize))} of {total} tiles, {sum(list.map((g) => groupPoints(g, pay))).toLocaleString('en')} points</span>
                </div>
                <ul>
                  {shown.map((g) => (
                    <li key={g.group} className="border-b border-card-border-soft">
                      <button type="button" aria-expanded={sel === g.group} onClick={() => setSel(sel === g.group ? null : g.group)} className={cn('grid min-h-14 w-full grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-1 py-2 text-left text-sm hover:bg-card-bg-hover sm:grid-cols-[32px_minmax(0,1fr)_minmax(0,1.4fr)_64px]', sel === g.group && 'bg-gold/10')}>
                        <Pic src={iconOf(g)} />
                        <span className="min-w-0">
                          <span className="font-semibold">{g.name}</span>{g.lock && <span className="text-xs text-gold"> locked</span>}
                          <span className="block"><LevelTag level={groupLevel(g)} /></span>
                        </span>
                        <span className="col-span-3 flex flex-wrap gap-1 sm:col-span-1">
                          {g.task && g.steps.map((n) => <Chip key={n}>{amountText(g.task!, n)}</Chip>)}
                          {g.extras.map((t) => <Chip key={t.id} tone={t.kind === 'feat' ? undefined : isLongShot(t, settings.days) ? 'red' : 'gold'}>{t.label}</Chip>)}
                        </span>
                        <span className="col-start-3 row-start-1 text-right text-xs text-text-muted sm:col-start-4">{groupPoints(g, pay)} pts</span>
                      </button>
                      {sel === g.group && <div className="mb-3 rounded-xl border border-gold/40 bg-brown-dark p-4 lg:hidden">{panel}</div>}
                    </li>
                  ))}
                </ul>
                {!all && list.length > PREVIEW && <button type="button" onClick={() => setOpen([...open, h])} className={link}>Show all {list.length}</button>}
              </section>
            );
          })}
          {!groups.some(hit) && <p className="text-sm text-text-muted">{q ? `Nothing dealt matches "${query.trim()}".` : 'Nothing fits. Turn on more kinds, or ask for more tiles.'}</p>}
          {total < want && <p className="mt-3 text-sm text-amber-300">{want - total} short of {want}. Ask for fewer, allow more steps, or turn on more kinds.</p>}
          <div className="sticky bottom-0 z-10 mt-4 sm:-bottom-4 flex flex-wrap gap-2 border-t border-card-border bg-card-bg py-3">
            <button type="button" onClick={() => change({})} className={btn}>{groups.some((g) => g.lock) ? 'Reroll the rest' : 'Reroll all'}</button>
            <button type="button" disabled={!undos} onClick={undo} className={btn}>Undo</button>
            <button type="button" disabled={busy || !total || total > room} onClick={add} className={cn(btnGold, 'ml-auto')}>{busy ? (fresh ? 'Replacing...' : 'Adding...') : fresh ? `Replace with ${total} tiles` : `Add ${total} tiles`}</button>
          </div>
          <p className="text-xs text-text-muted">{total > room ? `The board has room for ${room}${fresh ? '' : ' more'}.` : fresh ? 'Your list stays as it is until you replace it.' : 'Nothing is saved until you add them. After that they are ordinary tiles you can edit.'}</p>
        </div>
        <aside className="space-y-6 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:self-start lg:overflow-y-auto">
          {panel && <section className="hidden rounded-xl border border-gold/40 bg-brown-dark p-4 lg:block">{panel}</section>}
          <HuntFacts groups={groups} total={total} points={points} days={settings.days} team={settings.team} pace={state.pace} pay={pay} />
        </aside>
      </div>
    </div>
  );
}

function Chip({ children, tone }: { children: string; tone?: 'gold' | 'red' }) {
  return <span className={cn('rounded border px-1.5 py-0.5 text-xs', tone === 'red' ? 'border-red-400/40 text-red-300' : tone === 'gold' ? 'border-gold/40 text-gold' : 'border-card-border bg-tile-bg')}>{children}</span>;
}

function PanelRow({ title, sub, points, onRemove }: { title: string; sub: string; points: number; onRemove: () => void }) {
  return (
    <li className="flex items-center gap-3 border-t border-card-border-soft py-1.5 first:border-0">
      <span className="min-w-0 flex-1">{title}<span className="block text-xs text-text-muted">{sub}</span></span>
      <b className="tabular-nums">{points}</b>
      <button type="button" aria-label={`Remove ${title}`} onClick={onRemove} className="min-h-11 px-1 text-text-muted hover:text-foreground">Remove</button>
    </li>
  );
}

const raidsText = (n: number, party: number, noun: string) => {
  const raids = Math.ceil(n / party);
  return raids === 1 ? `One ${noun} with ${Math.min(n, party)} in it` : `${raids.toLocaleString('en')} ${noun}s with ${party} in each`;
};

const BANDS: [string, number, number][] = [['Under 1 h', 0, 1], ['1 to 3 h', 1, 3], ['3 to 8 h', 3, 8], ['Over 8 h', 8, Infinity]];

function HuntFacts({ groups, total, points, days, team, pace, pay }: { groups: LadderGroup[]; total: number; points: number; days: number; team: number; pace: Pace; pay: number }) {
  if (!groups.length) return null;
  const hours = groups.flatMap((g) => [...rungsOf(g).map((r) => r.extra), ...g.extras.map((t) => t.hours)]);
  const all = sum(hours);
  const playing = activePlayers({ team, days, pace });
  const top = groups.reduce((a, g) => (groupPoints(g, pay) > groupPoints(a, pay) ? g : a));
  const bands = BANDS.map(([name, from, to]) => ({ name, n: hours.filter((h) => h >= from && h < to).length }));
  const most = Math.max(...bands.map((b) => b.n), 1);
  return (
    <>
      <Facts
        title="The whole list"
        rows={[
          ['Tiles', total],
          ['Points', points.toLocaleString('en')],
          ['All of it, everyone added up', `${Math.round(all).toLocaleString('en')} hours`],
          [`${playing < team ? `${playing} of ${team} playing` : `${team} ${team === 1 ? 'player' : 'players'}`}, ${HOURS_A_DAY[pace]} h a day`, `about ${Math.min(100, Math.round((huntHours({ team, days, pace }) / all) * 100))}% of it`],
          ['Most points in one place', `${top.name}, ${((groupPoints(top, pay) / points) * 100).toFixed(1)}%`],
          ['Long shots, in red', sum(groups.map((g) => g.extras.filter((t) => isLongShot(t, days)).length))],
        ]}
      />
      <section>
        <h3 className="mb-2 font-bold">How long tiles take</h3>
        <ul className="space-y-1.5 text-sm">
          {bands.map((b) => (
            <li key={b.name} className="grid grid-cols-[70px_minmax(0,1fr)_56px] items-center gap-2">
              <span>{b.name}</span>
              <span className="h-2.5 rounded-full bg-gold" style={{ width: `${(b.n / most) * 100}%` }} />
              <span className="text-right text-xs text-text-muted">{b.n} tiles</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
