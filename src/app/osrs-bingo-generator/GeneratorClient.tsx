'use client';

// The public board generator: deal, change, share, save, and see the same board being played. Everything
// happens in the browser; the board itself lives in the link (lib/boardGen/code).

import { useEffect, useState } from 'react';
import ClanLink from '@/components/ClanLink';
import { BoardFacts, BoardGrid, BoardList, Demands, demandText, MixFold, MustHave, Themes, TilePanel } from '@/components/boardGen/Board';
import { btn, btnGold, Field, LeftOut, link, Pic, Seg, useUndo } from '@/components/boardGen/parts';
import { DEFAULT_MIX, dealBoard, withPick, type BoardSettings, type Slot } from '@/lib/boardGen/board';
import { encodeBoard, MAX_SIDE, MIN_SIDE, type SharedBoard } from '@/lib/boardGen/code';
import { BOARD_KINDS, drawnGrid, KINDS, type BoardKind } from '@/lib/boardGen/kinds';
import { nextSeed, titleOf, TRACK_TEXT } from '@/lib/boardGen/deal';
import { DEMO_TEAMS, demoFeed, demoPlay, demoStandings } from '@/lib/boardGen/demo';
import type { DealtTile, PoolTask } from '@/lib/boardGen/types';
import { cn } from '@/lib/utils';

interface State {
  kind: BoardKind;
  grid: { rows: number; cols: number } | null;
  slots: Slot[];
  settings: BoardSettings;
  seed: number;
}

const blanks = (n: number): Slot[] => Array.from({ length: n }, () => ({ kind: 'empty' }));

export default function GeneratorClient({ pool, board, seed, freeMembers }: { pool: PoolTask[]; board: SharedBoard; seed: number; freeMembers: number }) {
  const { state, set, undo, steps } = useUndo<State>(() => ({
    kind: board.kind,
    grid: board.grid,
    slots: board.slots,
    settings: { days: board.days, difficulty: board.difficulty, much: board.much, team: board.team, mix: DEFAULT_MIX, own: false, out: [] },
    seed,
  }));
  const [sel, setSel] = useState<number | null>(null);
  const [view, setView] = useState<'mine' | 'live'>('mine');
  const [took, setTook] = useState('');
  const { kind, grid, slots, settings } = state;
  const code = encodeBoard({ kind, grid, slots, days: settings.days, difficulty: settings.difficulty, much: settings.much, team: settings.team });

  // A refresh keeps the board they were working on.
  useEffect(() => {
    if (steps > 0) window.history.replaceState(null, '', `?b=${code}`);
  }, [code, steps]);

  const redeal = (s: Omit<State, 'seed'>) => {
    const next = nextSeed(state.seed);
    setSel(null);
    setTook('');
    set({ ...s, seed: next, slots: dealBoard({ slots: s.slots, pool, settings: s.settings, shape: KINDS[s.kind].shape, grid: s.grid, seed: next }) });
  };
  const change = (patch: Partial<BoardSettings>, from = slots) => redeal({ kind, grid, slots: from, settings: { ...settings, ...patch } });
  /** Another kind of event or another size. Locked tiles come along, as many as fit. */
  const reshape = (to: BoardKind, count: number) => {
    const side = to === 'classic' ? Math.round(Math.sqrt(count)) : 0;
    const kept = slots.filter((s) => s.kind === 'dealt' && s.lock).slice(0, count);
    redeal({ kind: to, settings, grid: side ? { rows: side, cols: side } : null, slots: [...kept, ...blanks(count - kept.length)] });
  };
  const replace = (at: number, slot: Slot) => set({ ...state, slots: slots.map((s, i) => (i === at ? slot : s)) });
  const mustHave = (task: PoolTask) => {
    const next = withPick(slots, task, settings, state.seed);
    if (next) change({ out: settings.out.filter((f) => f !== task.family) }, next);
    return !!next;
  };
  const leaveOut = (t: DealtTile) => change({ out: [...settings.out, t.task.family] }, slots.map((s) => (s.kind === 'dealt' && s.tile.task.family === t.task.family ? { kind: 'empty' } : s)));

  const dealt = slots.flatMap((s) => (s.kind === 'dealt' ? [s] : []));
  const locked = dealt.filter((s) => s.lock).length;
  const auto = dealt.filter((s) => s.tile.task.track !== 'screenshot').length;
  const run = `/osrs-bingo-generator/run?b=${code}`;
  const sides = Array.from({ length: MAX_SIDE - MIN_SIDE + 1 }, (_, i) => MIN_SIDE + i);
  const counts = [...new Set([...KINDS[kind].counts, slots.length])].sort((a, b) => a - b);
  const { points } = KINDS[kind];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/osrs-bingo-generator?b=${code}`);
      setTook('Link copied.');
    } catch {
      window.history.replaceState(null, '', `?b=${code}`);
      setTook('The link is in your address bar.');
    }
  };

  const panel = sel != null && slots[sel]?.kind === 'dealt' && (
    <TilePanel key={sel} index={sel} slots={slots} pool={pool} settings={settings} pointsMode={points} onReplace={(slot) => replace(sel, slot)} onLeaveOut={leaveOut} onClose={() => setSel(null)} />
  );

  return (
    <div className="space-y-5">
      <Themes settings={settings} onChange={change} />
      <div className="flex flex-wrap gap-x-6 gap-y-4">
        <Field label="Event type">
          <Seg<BoardKind> label="Event type" value={kind} options={BOARD_KINDS.map((k) => [k, KINDS[k].name] as const)} onChange={(k) => k !== kind && reshape(k, KINDS[k].start)} />
        </Field>
        {grid ? (
          <Field label="Size">
            <Seg label="Size" value={grid.rows === grid.cols ? grid.rows : 0} options={sides.map((n) => [n, `${n}x${n}`] as const)} onChange={(n) => reshape('classic', n * n)} />
          </Field>
        ) : (
          <Field label="How many tiles">
            <Seg label="How many tiles" value={slots.length} options={counts.map((n) => [n, String(n)] as const)} onChange={(n) => reshape(kind, n)} />
          </Field>
        )}
        <Field label="How long it runs">
          <Seg label="How long it runs" value={settings.days} options={[[2, 'Weekend'], [7, 'A week'], [14, '2 weeks'], [30, 'A month']]} onChange={(days) => change({ days })} />
        </Field>
        <Demands settings={settings} onChange={change} />
      </div>
      <div>
        <p className="text-sm text-text-muted">{demandText(settings)}</p>
        <MixFold mix={settings.mix} onChange={(mix) => change({ mix })} />
      </div>
      <MustHave slots={slots} pool={pool} settings={settings} onAdd={mustHave} onReplace={replace} onRemove={(at) => change({}, slots.map((s, i) => (i === at ? { kind: 'empty' } : s)))} />
      <LeftOut items={settings.out.map((f) => ({ key: f, name: pool.find((t) => t.family === f)?.groupName ?? f }))} onBack={(f) => change({ out: settings.out.filter((x) => x !== f) })} />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Seg<'mine' | 'live'> label="View" value={view} options={[['mine', 'Your board'], ['live', 'See it being played']]} onChange={setView} />
        <span className="text-sm text-text-muted">{view === 'live' ? 'Example teams and players, on your real board.' : KINDS[kind].how}</span>
      </div>

      {view === 'live' ? (
        <LiveView kind={kind} slots={slots} grid={grid ?? drawnGrid(state)} seed={state.seed} aside={<Pitch run={run} freeMembers={freeMembers} />} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0">
            {grid ? <BoardGrid grid={grid} slots={slots} sel={sel} onSel={(i) => setSel(i === sel ? null : i)} /> : <BoardList kind={kind} slots={slots} sel={sel} onSel={(i) => setSel(i === sel ? null : i)} panel={panel} />}
            {grid && panel && <div className="mt-3 rounded-xl border border-gold/40 bg-brown-dark p-4 lg:hidden">{panel}</div>}
            {dealt.length < slots.length && <p className="mt-3 text-sm text-amber-300">Nothing fits the blank squares. Turn on more kinds, or give the team more time.</p>}
            <div className="sticky bottom-0 z-10 mt-4 border-t border-card-border bg-background py-3">
            {took && (
              <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-xl border border-gold/40 bg-brown-dark p-4">
                <div className="min-w-0">
                  <p className="font-bold">{took} Who is checking the screenshots?</p>
                  <p className="mt-1 text-sm">On Anvil, {auto === dealt.length ? `all ${auto}` : `${auto} of these ${dealt.length}`} tiles tick themselves off while people play.</p>
                </div>
                <div className="flex items-center gap-4">
                  <button type="button" onClick={() => { setView('live'); setTook(''); }} className={btnGold}>Show me</button>
                  <button type="button" onClick={() => setTook('')} className={link}>No thanks</button>
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-1.5 max-sm:[&>*]:whitespace-nowrap max-sm:[&>*]:px-2 max-sm:[&>*]:text-[13px] sm:gap-2">
              <button type="button" disabled={locked >= slots.length} onClick={() => change({})} className={btnGold}>{locked ? `Reroll the other ${slots.length - locked}` : 'New board'}</button>
              <button type="button" disabled={!steps} onClick={() => { setSel(null); undo(); }} className={btn}>Undo</button>
              <span className="flex-1 max-sm:hidden" />
              <button type="button" onClick={copy} className={btn}>Copy link</button>
              <ClanLink href={`/api/og/bingo-board/${code}/picture`} prefetch={false} download="osrs-bingo-board.jpg" onClick={() => setTook('Your picture is on its way.')} className={cn(btn, 'inline-flex items-center')}>Save picture</ClanLink>
            </div>
            </div>
            <p className="mt-3 text-xs text-text-muted">Everyone with the link sees this same board.{kind === 'leagues' && ' Inside an event a Point Hunt can go on to hundreds of tiles.'}</p>
          </div>
          <aside className="space-y-6">
            {panel && <section className="hidden rounded-xl border border-gold/40 bg-brown-dark p-4 lg:block">{panel}</section>}
            <Pitch run={run} freeMembers={freeMembers} onSee={() => setView('live')} />
            <BoardFacts grid={grid} pointsMode={points} slots={slots} settings={settings} noun="tile" />
          </aside>
        </div>
      )}
    </div>
  );
}

function Pitch({ run, freeMembers, onSee }: { run: string; freeMembers: number; onSee?: () => void }) {
  return (
    <section className="rounded-xl border border-gold/50 bg-gold/[0.08] p-5">
      <h2 className="text-lg font-bold">Play it with your clan</h2>
      <p className="mb-4 mt-1 text-sm">Free for clans of up to {freeMembers} members. This exact board comes with you.</p>
      <ClanLink href={run} rel="nofollow" prefetch={false} className={cn(btnGold, 'flex w-full items-center justify-center')}>Run this as an event</ClanLink>
      {onSee && <button type="button" onClick={onSee} className={cn(link, 'mx-auto mt-2 block')}>See it being played first</button>}
    </section>
  );
}

/** The visitor's own board, part way through an event between four made-up teams. */
function LiveView({ kind, slots, grid, seed, aside }: { kind: BoardKind; slots: Slot[]; grid: { rows: number; cols: number }; seed: number; aside: React.ReactNode }) {
  const standings = demoStandings(slots, seed, kind);
  const [team, setTeam] = useState(standings[0].team);
  const play = demoPlay(slots, team, seed, kind);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 overflow-x-auto">
        <ul className="grid gap-1 sm:gap-1.5" style={{ gridTemplateColumns: `repeat(${grid.cols}, minmax(0, 1fr))`, minWidth: grid.cols > 5 ? grid.cols * 74 : undefined }}>
          {slots.map((s, i) => {
            if (s.kind !== 'dealt') return <li key={i} className="min-h-24 rounded-lg border border-dashed border-card-border" />;
            const p = play[i];
            if (p.hidden) return <li key={i} className="grid min-h-24 place-items-center rounded-lg border border-dashed border-card-border text-[11px] text-text-muted sm:min-h-32">Not open yet</li>;
            return (
              <li key={i} className={cn('flex min-h-24 min-w-0 flex-col items-center justify-between gap-1 rounded-lg border px-0.5 py-1.5 text-center sm:min-h-32 sm:p-2', p.done ? 'border-accent-green/60 bg-tile-completed' : 'border-tile-border bg-tile-bg')}>
                <Pic src={s.tile.task.icon} size={30} />
                <span className="line-clamp-4 w-full hyphens-auto break-words text-[11px] leading-tight tracking-tight sm:text-[13px] sm:tracking-normal">{titleOf(s.tile)}</span>
                {p.done ? (
                  <span className="w-full truncate text-[11px] text-accent-green-light">Done<span className="hidden sm:inline">, {p.who}</span></span>
                ) : p.part ? (
                  <span role="img" aria-label={`${Math.round(p.part * 100)} percent done`} className="block h-1.5 w-4/5 overflow-hidden rounded-full bg-card-border">
                    <span className="block h-full bg-gold" style={{ width: `${p.part * 100}%` }} />
                  </span>
                ) : <span className="text-[11px] text-text-muted">Open</span>}
              </li>
            );
          })}
        </ul>
      </div>
      <aside className="space-y-6">
        <section>
          <h2 className="mb-1 font-bold">Standings</h2>
          {standings.map((s) => (
            <button key={s.team} type="button" aria-pressed={team === s.team} onClick={() => setTeam(s.team)} className={cn('flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm', team === s.team ? 'bg-gold/15' : 'hover:bg-card-bg-hover')}>
              <i className="h-3.5 w-3.5 rounded-sm" style={{ background: DEMO_TEAMS[s.team].color }} aria-hidden />
              <span className="flex-1">{DEMO_TEAMS[s.team].name}</span>
              <b>{KINDS[kind].points ? `${s.score.toLocaleString('en')} points` : `${s.tiles} ${s.tiles === 1 ? 'tile' : 'tiles'}`}</b>
            </button>
          ))}
          <p className="mt-2 text-xs text-text-muted">Tap a team to see their board.</p>
        </section>
        <section>
          <h2 className="mb-1 font-bold">Just now</h2>
          <ul className="divide-y divide-card-border-soft text-sm">
            {demoFeed(slots, seed, kind).map((f) => {
              const s = slots[f.square];
              return s.kind === 'dealt' && (
                <li key={f.square} className="flex items-center gap-3 py-2.5">
                  <Pic src={s.tile.task.icon} />
                  <span><b>{f.who}</b> ticked off “{titleOf(s.tile)}” for {DEMO_TEAMS[f.team].name}<span className="block text-xs text-text-muted">{TRACK_TEXT[s.tile.task.track]}</span></span>
                </li>
              );
            })}
          </ul>
        </section>
        {aside}
      </aside>
    </div>
  );
}
