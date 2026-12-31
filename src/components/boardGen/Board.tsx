'use client';

// The board a generator deals, as both of them show it: the event tool (admin, Edit board) and the
// public page. The grid, one tile's panel, the mix switches and the facts beside it.

import { Fragment, useState, type ReactNode } from 'react';
import Input from '@/components/Input';
import NumberInput from '@/components/NumberInput';
import { amountsOf, DIFFICULTIES, hoursText, maxAmount, PACES, pointsOf, titleOf, TRACK_TEXT, type Difficulty } from '@/lib/boardGen/deal';
import { activePlayers, budgetHours, capHours, dealFor, gridLines, lineHours, MAX_TEAM, MUCH, MUCHES, searchTasks, swapsFor, type BoardSettings, type Much, type Slot } from '@/lib/boardGen/board';
import { bigOne, KINDS, listGroups, type BoardKind } from '@/lib/boardGen/kinds';
import { applyTheme, themeOf, THEMES } from '@/lib/boardGen/themes';
import { MIX_NAMES, MIXES, STYLE_NAMES, type ClanHabits, type DealtTile, type Mix, type Pace, type PoolTask } from '@/lib/boardGen/types';
import { cn } from '@/lib/utils';
import { btn, Facts, Field, LevelTag, link, Pic, Seg } from './parts';

/** The next round amount up or down from any amount, or null at the end. */
function stepped(tile: DealtTile, by: 1 | -1): number | null {
  const all = amountsOf(tile.task);
  return (by > 0 ? all.find((n) => n > tile.n) : [...all].reverse().find((n) => n < tile.n)) ?? null;
}
const hasAmount = (task: PoolTask) => task.kind === 'count' || task.kind === 'xp';

function Heading({ icon, title, sub, tag }: { icon: string | null; title: string; sub: string; tag?: ReactNode }) {
  return (
    <div className="mb-3 flex items-start gap-3">
      <Pic src={icon} size={44} />
      <div className="min-w-0">
        <h3 className="font-bold leading-snug">{title}</h3>
        <p className="mb-1 text-sm text-text-muted">{sub}</p>
        {tag}
      </div>
    </div>
  );
}

/** One square's panel: less, more or an amount of your own, lock, leave out, or swap it for something just as hard. */
export function TilePanel({ index, slots, pool, settings, pointsMode = false, onReplace, onLeaveOut, onClose }: {
  index: number;
  slots: Slot[];
  pool: readonly PoolTask[];
  settings: BoardSettings;
  pointsMode?: boolean;
  onReplace: (slot: Slot) => void;
  onLeaveOut: (tile: DealtTile) => void;
  onClose: () => void;
}) {
  const [more, setMore] = useState(0);
  const slot = slots[index];
  if (!slot || slot.kind === 'empty') return null;
  if (slot.kind === 'kept') {
    return (
      <div>
        <Heading icon={slot.square.icon} title={slot.square.label} sub={slot.square.hours != null ? `About ${hoursText(slot.square.hours)}` : "Anvil doesn't know how long this one takes"} />
        <p className="text-sm text-text-muted">This tile was already on your board, so the generator leaves it alone.</p>
        <button type="button" onClick={onClose} className={cn(link, 'mt-2')}>Close</button>
      </div>
    );
  }
  const { tile, lock } = slot;
  const [less, up] = [stepped(tile, -1), stepped(tile, 1)];
  const toAmount = (n: number) => onReplace({ ...slot, tile: dealFor(tile.task, n, settings) });
  const swaps = swapsFor(tile, slots, pool, settings, more);
  return (
    <div>
      <Heading
        icon={tile.task.icon}
        title={titleOf(tile)}
        sub={`${pointsMode ? `${pointsOf(tile)} points, about` : 'About'} ${hoursText(tile.hours)} at ${PACE_WORDS[settings.pace]} pace. ${TRACK_TEXT[tile.task.track]}.`}
        tag={<LevelTag level={tile.task.level} />}
      />
      <div className="flex flex-wrap gap-2">
        {hasAmount(tile.task) && (
          <>
            <button type="button" disabled={less == null} onClick={() => less != null && toAmount(less)} className={btn}>Less</button>
            <button type="button" disabled={up == null} onClick={() => up != null && toAmount(up)} className={btn}>More</button>
          </>
        )}
        <button type="button" onClick={() => onReplace({ ...slot, lock: !lock, pick: false })} className={btn}>{lock ? 'Unlock' : 'Lock it in'}</button>
        <button type="button" onClick={() => onLeaveOut(tile)} className={btn}>Leave it out</button>
      </div>
      {hasAmount(tile.task) && <AmountBox key={tile.n} tile={tile} onAmount={toAmount} />}
      <p className="mb-1 mt-4 text-xs text-text-muted">Swap for something just as hard</p>
      {swaps.map((t) => (
        <button key={t.task.id} type="button" onClick={() => onReplace({ kind: 'dealt', tile: t, lock })} className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 text-left text-sm hover:bg-card-bg-hover">
          <Pic src={t.task.icon} size={28} />
          <span className="min-w-0 flex-1">{titleOf(t)}</span>
          <span className="whitespace-nowrap text-xs text-text-muted">{hoursText(t.hours)}</span>
        </button>
      ))}
      {!swaps.length && <p className="text-sm text-text-muted">Nothing else is as hard and as long. Turn on more kinds, or change the amount.</p>}
      <div className="mt-2 flex gap-4">
        {swaps.length > 3 && <button type="button" onClick={() => setMore(more + 1)} className={link}>Show others</button>}
        <button type="button" onClick={onClose} className={link}>Close</button>
      </div>
    </div>
  );
}

/** Any amount at all, typed. Takes effect on Set, so half a number never lands on the board. */
function AmountBox({ tile, onAmount }: { tile: DealtTile; onAmount: (n: number) => void }) {
  const [n, setN] = useState(tile.n);
  const most = maxAmount(tile.task);
  const whole = Math.min(most, Math.max(1, Math.round(n)));
  const unit = tile.task.kind === 'xp' ? 'thousand XP' : tile.task.amountIn === 'gp' ? 'million gp' : '';
  return (
    <form className="mt-3 flex items-center gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); onAmount(whole); }}>
      <span className="text-text-muted">Or exactly</span>
      <NumberInput value={n} onChange={setN} min={1} max={most} fallback={tile.n} aria-label="Exact amount" className="min-h-11 w-24" />
      {unit && <span className="text-text-muted">{unit}</span>}
      <button type="submit" disabled={whole === tile.n} className={btn}>Set</button>
    </form>
  );
}

const PACE_WORDS: Record<Pace, string> = { casual: 'a casual', regular: 'a regular', sweaty: 'a sweaty' };
const TEAMS = [3, 5, 10, 20, 30];

/** "Players on a team": the usual sizes a tap away, or any number typed. */
export function TeamField({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  // Dealt again only once the number is finished, not on every key.
  const commit = (raw: string) => {
    const n = Math.min(MAX_TEAM, Math.max(1, Math.round(Number(raw))));
    if (raw.trim() && Number.isFinite(n) && n !== value) onChange(n);
  };
  return (
    <Field label="Players on a team">
      <div className="flex flex-wrap items-center gap-2">
        <Seg label="Players on a team" value={value} options={TEAMS.map((n) => [n, String(n)] as const)} onChange={onChange} />
        <Input
          key={value}
          type="number"
          min={1}
          max={MAX_TEAM}
          defaultValue={value}
          aria-label="Players on a team, any number"
          className="min-h-11 w-20"
          onBlur={(e) => commit(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            commit(e.currentTarget.value);
          }}
        />
      </div>
    </Field>
  );
}

/** Who it is for (the team's size, how sweaty the clan is), then how hard and how much. */
export function Demands({ settings, onChange }: { settings: BoardSettings; onChange: (patch: Partial<BoardSettings>) => void }) {
  return (
    <>
      <TeamField value={settings.team} onChange={(team) => onChange({ team })} />
      <Field label="How sweaty your clan is">
        <Seg<Pace> label="How sweaty your clan is" value={settings.pace} options={PACES.map((p) => [p.key, p.name] as const)} onChange={(pace) => onChange({ pace })} />
      </Field>
      <Field label="How hard the content is">
        <Seg<Difficulty> label="How hard the content is" value={settings.difficulty} options={DIFFICULTIES.map((d) => [d.key, d.name] as const)} onChange={(difficulty) => onChange({ difficulty })} />
      </Field>
      <Field label="How much of it">
        <Seg<Much> label="How much of it" value={settings.much} options={MUCHES.map((m) => [m, MUCH[m].name] as const)} onChange={(much) => onChange({ much })} />
      </Field>
    </>
  );
}

const A_DAY: Record<Much, string> = { light: '45 minutes', steady: 'an hour and a half', grindy: '3 hours', massive: '5 hours' };
/** What the two choices add up to, in words. */
export function demandText(s: BoardSettings): string {
  const playing = activePlayers(s);
  const who = playing < s.team ? `counting on about ${playing} of ${s.team} to keep playing` : `for a team of ${s.team}`;
  return `${PACES.find((p) => p.key === s.pace)!.text} ${DIFFICULTIES.find((d) => d.key === s.difficulty)!.text} ${MUCH[s.much].name} is about ${A_DAY[s.much]} a day each, so ${Math.round(budgetHours(s)).toLocaleString('en')} hours over ${s.days} days, ${who}.`;
}

/** Where a clan's own event starts from, and why. */
export const habitText = (h: ClanHabits, s: Pick<BoardSettings, 'pace' | 'much'>) =>
  h.pace === s.pace && h.much === s.much ? `Set to ${PACES.find((p) => p.key === h.pace)!.name} and ${MUCH[h.much].name} from how ${h.players} of your members have played these four weeks.` : null;

/** What the host insists on: anything in the pool, at any amount. The rest is dealt around it. */
export function MustHave({ slots, pool, settings, onAdd, onReplace, onRemove }: {
  slots: Slot[];
  pool: readonly PoolTask[];
  settings: BoardSettings;
  /** False when every square is already spoken for. */
  onAdd: (task: PoolTask) => boolean;
  onReplace: (index: number, slot: Slot) => void;
  onRemove: (index: number) => void;
}) {
  const [query, setQuery] = useState('');
  const [full, setFull] = useState(false);
  const picks = slots.flatMap((s, i) => (s.kind === 'dealt' && s.pick ? [{ s, i }] : []));
  const on = new Set(picks.map((p) => p.s.tile.task.id));
  const hits = query.trim() ? searchTasks(pool.filter((t) => !on.has(t.id)), query) : [];
  const add = (task: PoolTask) => {
    const ok = onAdd(task);
    setFull(!ok);
    if (ok) setQuery('');
  };
  const mini = 'grid h-9 w-9 shrink-0 place-items-center rounded-md text-lg leading-none text-gold hover:bg-gold/15 disabled:opacity-35';
  return (
    <div>
      <p className="mb-1.5 text-xs text-text-muted">Must be on it</p>
      <div className="flex flex-wrap items-start gap-2">
        {picks.map(({ s, i }) => {
          const [less, up] = [stepped(s.tile, -1), stepped(s.tile, 1)];
          const to = (n: number) => onReplace(i, { ...s, tile: dealFor(s.tile.task, n, settings) });
          const title = titleOf(s.tile);
          return (
            <span key={s.tile.task.id} className="flex min-h-11 max-w-full items-center gap-1 rounded-lg border border-gold/50 bg-gold/10 pl-2 text-sm">
              <Pic src={s.tile.task.icon} size={24} />
              {hasAmount(s.tile.task) && <button type="button" disabled={less == null} onClick={() => less != null && to(less)} aria-label={`Fewer: ${title}`} className={mini}>−</button>}
              <span className="min-w-0 px-1">{title}</span>
              {hasAmount(s.tile.task) && <button type="button" disabled={up == null} onClick={() => up != null && to(up)} aria-label={`More: ${title}`} className={mini}>+</button>}
              <button type="button" onClick={() => onRemove(i)} aria-label={`Remove ${title}`} className={mini}>×</button>
            </span>
          );
        })}
        <form className="relative w-full sm:w-80" onSubmit={(e) => { e.preventDefault(); if (hits[0]) add(hits[0]); }} onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); } }}>
          <Input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setFull(false); }} autoComplete="off" placeholder="A raid, a skill, a drop, a pet" aria-label="Add something that must be on it" className="min-h-11 rounded-lg" />
          {query.trim() !== '' && (
            <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-lg border border-card-border bg-card-bg p-1 shadow-xl">
              {full && <p role="status" className="p-2 text-sm text-amber-300">Every square is locked. Unlock one first.</p>}
              {hits.map((t) => (
                <button key={t.id} type="button" onClick={() => add(t)} className="flex min-h-11 w-full items-center gap-3 rounded-md px-2 text-left text-sm hover:bg-card-bg-hover">
                  <Pic src={t.icon} size={24} />
                  <span className="min-w-0 flex-1">{t.kind === 'xp' ? `${t.label} XP` : t.label[0].toUpperCase() + t.label.slice(1)}</span>
                  {hasAmount(t) && <span className="text-xs text-text-muted">any amount</span>}
                </button>
              ))}
              {!hits.length && <p className="p-2 text-sm text-text-muted">Nothing by that name with a time Anvil knows.</p>}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}

/** Tap a kind for more of it, or none. */
export function MixPicker({ mix, onChange }: { mix: BoardSettings['mix']; onChange: (mix: BoardSettings['mix']) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {MIXES.map((m) => {
        const v = mix[m];
        const next = ((v + 1) % 3) as 0 | 1 | 2;
        return (
          <button
            key={m}
            type="button"
            aria-label={`${MIX_NAMES[m]}: ${['none', 'some', 'lots'][v]}`}
            onClick={() => {
              const changed: Record<Mix, 0 | 1 | 2> = { ...mix, [m]: next };
              // Something has to be on. The last one skips "none".
              if (MIXES.every((k) => changed[k] === 0)) changed[m] = 1;
              onChange(changed);
            }}
            className={cn('min-h-12 rounded-lg border px-3.5 text-sm transition-colors', v ? 'border-gold/50 bg-gold/10 text-foreground' : 'border-card-border text-text-muted line-through')}
          >
            {MIX_NAMES[m]}
            <span className="mt-1 flex justify-center gap-1" aria-hidden>
              {[1, 2].map((k) => <i key={k} className={cn('h-1 w-4 rounded-full', v >= k ? 'bg-gold' : 'bg-card-border')} />)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** One tile on a board: its picture, its title and a line under it. */
function TileButton({ slot, note, on, big = false, corner, onClick }: { slot: Exclude<Slot, { kind: 'empty' }>; note: string; on: boolean; big?: boolean; corner?: string; onClick: () => void }) {
  const kept = slot.kind === 'kept';
  const lock = slot.kind === 'dealt' && slot.lock;
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'relative flex h-full min-h-24 w-full min-w-0 flex-col items-center justify-between gap-1 rounded-lg border px-0.5 py-1.5 text-center transition-colors sm:min-h-32 sm:p-2',
        kept ? 'border-accent-green/60 bg-tile-completed' : big ? 'border-gold/60 bg-gold/[0.12] hover:border-gold' : 'border-tile-border bg-tile-bg hover:border-gold/50',
        lock && 'border-gold/70',
        on && 'border-gold ring-2 ring-inset ring-gold',
      )}
    >
      {corner && <span className="absolute left-1.5 top-1 text-[11px] tabular-nums text-text-muted">{corner}</span>}
      <Pic src={kept ? slot.square.icon : slot.tile.task.icon} size={big ? 38 : 30} />
      <span className="line-clamp-4 w-full hyphens-auto break-words text-[11px] leading-tight tracking-tight sm:text-[13px] sm:tracking-normal">{kept ? slot.square.label : titleOf(slot.tile)}</span>
      <span className={cn('text-[11px]', big ? 'text-gold' : 'text-text-muted')}>{note}</span>
      {lock && <LockMark />}
    </button>
  );
}

const Blank = () => <span className="grid h-full min-h-24 place-items-center rounded-lg border border-dashed border-card-border text-xs text-text-dim">Blank</span>;

export function BoardGrid({ grid, slots, sel, onSel }: { grid: { rows: number; cols: number }; slots: Slot[]; sel: number | null; onSel: (i: number) => void }) {
  const { rows, cols } = grid;
  const lines = gridLines(grid);
  const big = bigOne(slots, grid);
  const total = (l: number[]) => <span className="self-center text-center text-[11px] text-text-muted">{hoursText(lineHours(slots, l))}</span>;
  return (
    // The padding gives the first and last tiles room for their outline: a scroller clips at its edge.
    <div className="-m-1 overflow-x-auto p-1">
      {/* Big grids scroll sideways on a phone; up to 5 across they fit. */}
      <div className="grid grid-cols-[repeat(var(--cols),minmax(0,1fr))] gap-1 sm:grid-cols-[repeat(var(--cols),minmax(0,1fr))_40px] sm:gap-1.5" style={{ ['--cols' as string]: cols, minWidth: cols > 5 ? cols * 74 : undefined }}>
        {Array.from({ length: rows }, (_, r) => [
          ...lines.rows[r].map((i) => {
            const s = slots[i];
            if (!s || s.kind === 'empty') return <Blank key={i} />;
            const hours = s.kind === 'dealt' ? s.tile.hours : s.square.hours;
            const time = hours != null ? hoursText(hours) : 'No time';
            return <TileButton key={i} slot={s} big={i === big} note={i === big ? `The big one, ${time}` : time} on={sel === i} onClick={() => onSel(i)} />;
          }),
          <span key={`r${r}`} className="hidden sm:grid">{total(lines.rows[r])}</span>,
        ])}
        {lines.cols.map((l, c) => <span key={`c${c}`} className="hidden py-1 sm:grid">{total(l)}</span>)}
      </div>
    </div>
  );
}

const LIST_GRID = 'grid grid-flow-row-dense grid-cols-3 gap-1 sm:grid-cols-[repeat(auto-fill,minmax(128px,1fr))] sm:gap-1.5';

/** A board that is not a grid: a Point Hunt by kind of content, a race by number, a draw as it falls. */
export function BoardList({ kind, slots, sel, onSel, panel }: { kind: BoardKind; slots: Slot[]; sel: number | null; onSel: (i: number) => void; /** The open tile's panel, put under it on a phone. */ panel?: ReactNode }) {
  const tile = (i: number) => {
    const s = slots[i];
    if (s.kind === 'empty') return <li key={i}><Blank /></li>;
    const last = kind === 'race' && i === slots.length - 1;
    const time = s.kind === 'dealt' ? hoursText(s.tile.hours) : '';
    const note = s.kind === 'dealt' && KINDS[kind].points ? `${pointsOf(s.tile)} points` : last ? `Finish, ${time}` : time;
    return (
      <Fragment key={i}>
        <li><TileButton slot={s} big={last} corner={kind === 'race' ? String(i + 1) : undefined} note={note} on={sel === i} onClick={() => onSel(i)} /></li>
        {sel === i && panel && <li className="col-span-full my-1 rounded-xl border border-gold/40 bg-brown-dark p-4 lg:hidden">{panel}</li>}
      </Fragment>
    );
  };
  const all = slots.map((_, i) => i);
  if (kind !== 'leagues') return <ol className={LIST_GRID}>{all.map(tile)}</ol>;
  const blank = all.filter((i) => slots[i].kind === 'empty');
  return (
    <div className="space-y-5">
      {listGroups(slots).map((g) => (
        <section key={g.mix}>
          <h3 className="mb-2 font-bold">{MIX_NAMES[g.mix]}</h3>
          <ul className={LIST_GRID}>{g.at.map(tile)}</ul>
        </section>
      ))}
      {blank.length > 0 && <ul className={LIST_GRID}>{blank.map(tile)}</ul>}
    </div>
  );
}

/** Where to start: a theme sets what goes on the board, and all of it can be changed after. */
export function Themes({ settings, onChange }: { settings: BoardSettings; onChange: (patch: Partial<BoardSettings>) => void }) {
  const on = themeOf(settings)?.key;
  return (
    <div role="group" aria-label="Theme" className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
      {THEMES.map((t) => (
        <button
          key={t.key}
          type="button"
          aria-pressed={on === t.key}
          onClick={() => onChange(applyTheme(t, settings))}
          className={cn('flex min-w-0 flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors', on === t.key ? 'border-gold bg-gold/[0.12]' : 'border-card-border bg-card-bg hover:border-gold/50')}
        >
          <Pic src={t.icon} size={32} />
          <b className="text-sm leading-tight">{t.name}</b>
          <span className="text-xs leading-snug text-text-muted">{t.what}</span>
        </button>
      ))}
    </div>
  );
}

/** The mix switches, folded away: the theme has already set them. */
export function MixFold({ mix, onChange }: { mix: BoardSettings['mix']; onChange: (mix: BoardSettings['mix']) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={link}>{open ? 'Hide the mix' : 'Change the mix'}</button>
      {open && <div className="mt-2"><Field label="What's on it. Tap for more, or none"><MixPicker mix={mix} onChange={onChange} /></Field></div>}
    </div>
  );
}

function LockMark() {
  return (
    <svg width="12" height="14" viewBox="0 0 14 16" className="absolute right-1.5 top-1.5 text-gold" role="img" aria-label="Locked">
      <path d="M3 7V5a4 4 0 0 1 8 0v2" fill="none" stroke="currentColor" strokeWidth="2" />
      <rect x="1" y="7" width="12" height="8" rx="2" fill="currentColor" />
    </svg>
  );
}

export function BoardFacts({ grid, pointsMode = false, slots, settings, noun }: { grid: { rows: number; cols: number } | null; pointsMode?: boolean; slots: Slot[]; settings: BoardSettings; noun: string }) {
  const known = slots.flatMap((s): { title: string; hours: number; kept: boolean }[] =>
    s.kind === 'dealt' ? [{ title: titleOf(s.tile), hours: s.tile.hours, kept: false }] : s.kind === 'kept' && s.square.hours != null ? [{ title: s.square.label, hours: s.square.hours, kept: true }] : [],
  );
  if (!known.length) return null;
  const total = known.reduce((a, t) => a + t.hours, 0);
  const { days, team } = settings;
  const playing = activePlayers(settings);
  const longest = known.reduce((a, t) => (t.hours > a.hours ? t : a));
  const dealt = slots.flatMap((s) => (s.kind === 'dealt' ? [s.tile] : []));
  const styles = new Map<string, number>();
  for (const t of dealt) styles.set(STYLE_NAMES[t.task.style], (styles.get(STYLE_NAMES[t.task.style]) ?? 0) + 1);
  const auto = dealt.filter((t) => t.task.track !== 'screenshot').length;
  const sums = grid ? [...gridLines(grid).rows, ...gridLines(grid).cols].map((l) => lineHours(slots, l)) : [];
  return (
    <>
      <Facts
        title={grid ? 'This board' : 'This list'}
        rows={[
          ['All of it', `${Math.round(total).toLocaleString('en')} hours of play`],
          [playing < team ? `${playing} of ${team} playing` : `A team of ${team}`, `${hoursText(total / playing / days)} a day each`],
          ...(sums.length ? [['Shortest and longest line', `${hoursText(Math.min(...sums))} and ${hoursText(Math.max(...sums))}`] as [string, string]] : []),
          [`Longest ${noun}`, `${longest.title}, ${hoursText(longest.hours)}`],
          ...(pointsMode ? [['Points', dealt.reduce((a, t) => a + pointsOf(t), 0).toLocaleString('en')] as [string, string]] : []),
          ['Tracks by itself', `${auto} of ${dealt.length}${dealt.length < slots.length ? ' new' : ''}`],
        ]}
      />
      <Facts title="What's on it" rows={[...styles].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, n]) => [name, n])} />
      {longest.kept && grid && longest.hours > capHours(settings) && (
        <p className="rounded-lg border border-amber-400/40 bg-amber-400/[0.08] p-3 text-sm">{longest.title} was already here and takes about {hoursText(longest.hours)}, so its row and column run long.</p>
      )}
    </>
  );
}
