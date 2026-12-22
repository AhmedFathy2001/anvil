'use client';

// The battleship board (rules.battleship, lib/gameModes/battleship), above the scoreboard on the
// event page. Before the start: the fleet placement (the captain places, teammates drag to suggest a
// layout, one tap lays it out at random). While it runs: the rival waters with every shot, your own
// waters with your fleet and its damage, the selected square (suggest, back, call, drop), your team's
// calls and suggestions, the fleet standings and the feed. Spectators see every shot but never a
// fleet that is still afloat; staff can show all fleets (logged).
//
// Everything hidden is kept hidden by the API (api/events/[id]/battleship): this component only
// draws what it is sent.

import { useTileNavBoard } from '@/hooks/useTileNav';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import BattleshipShip from '@/components/board/BattleshipShip';
import CrowdList from '@/components/eventFrame/CrowdList';
import FeedList from '@/components/eventFrame/FeedList';
import SectionTitle from '@/components/eventFrame/FrameCardTitle';
import type { ModeFrame } from '@/components/eventFrame/modeFrame';
import Select from '@/components/Select';
import ThingIcon from '@/components/ThingIcon';
import { EFFORT_GRADE_WORD, type EffortGrade } from '@/lib/effortGrade';
import { usePollWhileVisible } from '@/hooks/usePollWhileVisible';
import { openBoardTile } from '@/hooks/useUrlTile';
import { useDialog } from '@/components/Confirm';
import { useModalA11y } from '@/hooks/useModalA11y';
import { clanFetch } from '@/lib/clanFetch';
import { parseStamp } from '@/lib/dbTime';
import {
  BATTLESHIP_HOW_TO_PLAY,
  areaAround,
  cellName,
  layoutKey,
  randomFleet,
  shipCells,
  shipName,
  validateFleet,
  type Ship,
  type ShotView,
} from '@/lib/gameModes/battleship';
import { bonusPlace, ordinal } from '@/lib/gameModes/battleshipMessages';
import { Charted, EFFORT_LOOK, SEA_CSS, SeaTile, WORD, effortWords, spanStyle, type CellLook, type Square } from '@/components/board/BattleshipSea';

/** The key under a sea with difficulty badges on it. Hidden on phones, where the badges are. */
function EffortKey({ squares, hint }: { squares: Square[]; hint?: string }) {
  const used = new Set(squares.map((s) => s.effort).filter((e): e is EffortGrade => !!e));
  if (!used.size) return null;
  return (
    <div className="hidden flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted sm:flex">
      {(['easy', 'medium', 'hard', 'luck'] as const).filter((g) => used.has(g)).map((g) => (
        <span key={g}><strong style={{ color: EFFORT_LOOK[g].fg }}>{EFFORT_LOOK[g].letter}</strong> {g === 'luck' ? 'luck (drop chance)' : EFFORT_GRADE_WORD[g].toLowerCase()}</span>
      ))}
      {hint && <span>{hint}</span>}
    </div>
  );
}
interface TeamRow { id: number; name: string; color: string; placed: boolean; ships: number; afloat: number | null; hits: number | null; shots: number | null; sinks: number | null; bonus: number | null }
interface FeedLine { id: number; kind: string; teamId: number | null; text: string; at: string }
interface State {
  howTo: string;
  phase: 'setup' | 'live' | 'ended';
  startDate: string | null;
  endDate: string | null;
  n: number;
  rules: {
    fleet: number[];
    placement: 'captain' | 'random';
    targeting: 'team' | 'captain' | 'every';
    callsAtOnce: number;
    autoCallMinutes: number;
    hitPoints: number;
    sinkPoints: number;
    repairs: boolean;
    endWhenSunk: boolean;
    powerUps: Record<string, 'sonar' | 'strike'>;
  };
  squares: Square[];
  teams: TeamRow[];
  me: { teamId: number | null; member: boolean; decider: boolean; staff: boolean } | null;
  myFleet: { ships: Ship[]; random: boolean; bySite: boolean; locked: boolean } | null;
  myDone: number[];
  shots: ShotView[];
  wrecks: { teamId: number; ship: Ship }[];
  allFleets: { teamId: number; ships: Ship[] }[] | null;
  calls: { id: number; tileId: number; auto: boolean; chosenAt: string }[];
  suggestions: { tileId: number; backers: number; mine: boolean; firstAt: string }[];
  layouts: { ships: Ship[]; backers: number; mine: boolean }[];
  nextAuto: { tileId: number; at: string } | null;
  feed: FeedLine[];
  /** Staff, before the start: when "Remind in Discord" last went out. */
  remindedAt?: string | null;
}

function ago(iso: string): string {
  const ms = Date.now() - Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso.replace(' ', 'T')}Z`);
  if (!Number.isFinite(ms) || ms < 60_000) return 'just now';
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

function until(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const h = Math.floor(ms / 3_600_000);
  const d = Math.floor(h / 24);
  if (d > 0) return `${d} ${d === 1 ? 'day' : 'days'} ${h % 24} ${h % 24 === 1 ? 'hour' : 'hours'}`;
  const m = Math.max(1, Math.round((ms % 3_600_000) / 60_000));
  return h > 0 ? `${h} ${h === 1 ? 'hour' : 'hours'} ${m} min` : `${m} min`;
}

function clock(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
}

function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`border border-card-border rounded-xl bg-card-bg p-4 space-y-3 ${className}`}>{children}</div>;
}

export default function BattleshipBoard({ eventId, frame }: { eventId: number; frame?: ModeFrame }) {
  const [data, setData] = useState<State | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<number | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [staffFleets, setStaffFleets] = useState<{ teamId: number; ships: Ship[] }[] | null>(null);
  const dialog = useDialog();

  const load = useCallback(async () => {
    try {
      const res = await clanFetch(`/api/events/${eventId}/battleship`, { cache: 'no-store' });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setLoadError(d.error || 'Could not load the battleship board.');
        return;
      }
      setData(await res.json());
      setLoadError(null);
    } catch {
      setLoadError('Could not load the battleship board.');
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  usePollWhileVisible(load, data?.phase !== 'ended', 30_000);

  const act = useCallback(
    async (body: Record<string, unknown>, ok?: string): Promise<Record<string, unknown> | null> => {
      setBusy(true);
      setMsg(null);
      try {
        const res = await clanFetch(`/api/events/${eventId}/battleship`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          setMsg({ tone: 'error', text: d.error || 'That did not work. Try again.' });
          return null;
        }
        if (ok) setMsg({ tone: 'ok', text: ok });
        await load();
        return d;
      } catch {
        setMsg({ tone: 'error', text: 'That did not work. Try again.' });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [eventId, load],
  );

  // The tile dialog's Left / Right walk the sea in reading order, over the squares that have a tile.
  const nav = useTileNavBoard(data ? data.squares.filter((s) => s.points != null).sort((a, b) => a.cell - b.cell).map((s) => s.tileId) : []);

  if (loadError && !data) {
    return (
      <section className="mb-6">
        <Card><p className="text-sm text-text-muted">{loadError}</p></Card>
        {frame && <div className="mt-6">{frame.standings()}</div>}
      </section>
    );
  }
  if (!data) {
    return (
      <section className="mb-6 space-y-4" aria-busy>
        <style>{SEA_CSS}</style>
        <div className="h-5 w-48 animate-pulse rounded bg-card-border/60" />
        <Card className="xl:w-[61.5%]">
          <SectionTitle>Loading the fleets</SectionTitle>
          <div className="bs-sea grid aspect-[5/4] w-full grid-cols-7 gap-1 rounded-xl border border-[#5a4526] p-2 sm:p-3">
            {Array.from({ length: 49 }, (_, i) => <span key={i} className="rounded-md border border-[rgba(240,231,214,.08)]" />)}
          </div>
        </Card>
      </section>
    );
  }
  if (data.n === 0) {
    return (
      <section className="mb-6">
        <Card>
          <SectionTitle>Battleship</SectionTitle>
          <p className="text-sm text-text-muted">
            {data.me?.staff
              ? 'This board needs a square grid: at least 4 tiles, and the grid uses the largest square that fits (49 tiles make a 7 by 7). Add tiles on the Board, in Edit.'
              : 'The board is still being set up.'}
          </p>
        </Card>
        {frame && <div className="mt-6">{frame.standings()}</div>}
      </section>
    );
  }

  return (
    <section {...nav} className="mb-6 space-y-4" aria-labelledby="battleship-title">
      <style>{SEA_CSS}</style>
      <Header data={data} />
      {msg && (
        <p role="status" className={`text-sm ${msg.tone === 'error' ? 'text-red-400' : 'text-accent-green-light'}`}>
          {msg.text}
        </p>
      )}
      {data.phase === 'setup' ? (
        <>
          <SetupView data={data} busy={busy} act={act} />
          {frame && <div className="pt-2">{frame.standings()}</div>}
        </>
      ) : (
        <LiveView
          data={data}
          frame={frame}
          busy={busy}
          act={act}
          tab={tab}
          setTab={setTab}
          sel={sel}
          setSel={setSel}
          staffFleets={staffFleets}
          onStaffFleets={async (show) => {
            if (!show) {
              setStaffFleets(null);
              return;
            }
            const myTeam = data.teams.find((t) => t.id === data.me?.teamId);
            if (myTeam) {
              const go = await dialog.confirm({
                title: 'Show every fleet?',
                body: `You also play on ${myTeam.name}. Seeing the rival fleets is logged in the clan audit log with your name.`,
                confirmLabel: 'Show fleets',
                tone: 'danger',
              });
              if (!go) return;
            }
            const d = await act({ action: 'show-fleets' });
            if (d && Array.isArray(d.fleets)) setStaffFleets(d.fleets as { teamId: number; ships: Ship[] }[]);
          }}
          onUndo={async (shot) => {
            const go = await dialog.confirm({
              title: 'Take this shot back?',
              body: 'The hit and its points go. The completion stays, and the square will not fire again.',
              confirmLabel: 'Take it back',
              tone: 'danger',
            });
            if (go) await act({ action: 'undo-shot', shotId: shot.id }, 'Shot taken back.');
          }}
        />
      )}
    </section>
  );
}

function Header({ data }: { data: State }) {
  const myTeam = data.teams.find((t) => t.id === data.me?.teamId);
  const left = data.phase === 'live' ? until(data.endDate) : data.phase === 'setup' ? until(data.startDate) : null;
  const chips: { label: string; value: string; gold?: boolean }[] = [];
  const decider = !!data.me?.decider;
  if (myTeam && data.phase !== 'setup') {
    if (data.rules.targeting !== 'every') chips.push({ label: 'Called shots', value: `${data.calls.length} of ${data.rules.callsAtOnce}`, gold: true });
    if (myTeam.bonus != null) {
      // Ranked on hits and sinks, the battle's own points (the scoreboard adds tile points).
      const seen = data.teams.filter((t) => t.bonus != null);
      const bonus = Object.fromEntries(seen.map((t) => [t.id, t.bonus ?? 0]));
      const place = bonusPlace(myTeam.id, bonus, seen.map((t) => t.id));
      chips.push({ label: 'Battle points', value: seen.length > 1 ? `${myTeam.bonus} pts, ${ordinal(place)}` : `${myTeam.bonus} pts` });
    }
    if (myTeam.afloat != null) chips.push({ label: 'Your fleet', value: `${myTeam.afloat} of ${myTeam.ships} afloat` });
  }
  if (myTeam && data.phase === 'setup' && left) chips.push({ label: 'Locks in', value: left, gold: true });
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="space-y-1.5 min-w-0">
        <div className="flex items-center gap-2">
          <div className="w-1 h-5 bg-gold rounded" />
          <span className="text-xs font-semibold uppercase tracking-widest text-text-muted">
            Battleship, {data.teams.length} {data.teams.length === 1 ? 'fleet' : 'fleets'}
          </span>
        </div>
        <h2 id="battleship-title" className="text-xl font-bold text-foreground">
          {data.phase === 'setup' ? (myTeam ? 'Place your fleet' : 'Before the start') : data.phase === 'ended' ? 'The battle is over' : 'Battle stations'}
        </h2>
        <p className="text-sm text-text-muted">
          {myTeam ? <>You {decider ? 'captain' : 'sail with'} <strong className="text-foreground">{myTeam.name}</strong>. </> : null}
          {data.phase === 'setup'
            ? myTeam
              ? data.rules.placement === 'random'
                ? 'Every fleet goes down at random. Rivals never see yours.'
                : decider ? 'Placement locks when the event starts. Rivals never see it.' : 'Your captain places the fleet; drag ships to suggest a layout. Rivals never see it.'
              : left ? `Fleets lock when the event starts, in ${left}.` : null
            : null}
          {data.phase === 'live' && left ? `${left} left.` : null}
          {data.phase === 'ended' ? 'Every fleet is shown on the final board.' : null}
        </p>
        {data.phase === 'live' && <p className="text-sm text-gold">{BATTLESHIP_HOW_TO_PLAY}</p>}
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {chips.map((c) => (
            <div key={c.label} className="rounded-xl border border-card-border bg-card-bg px-3.5 py-2">
              <div className="text-xs text-text-muted">{c.label}</div>
              <div className={`text-lg font-bold ${c.gold ? 'text-gold' : 'text-foreground'}`}>{c.value}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Before the start ────────────────────────────────────────────────────────────────────────────

interface DraftShip { len: number; cell: number | null; vertical: boolean }

function draftFrom(ships: Ship[] | null | undefined, fleet: number[]): DraftShip[] {
  const pool = [...(ships ?? [])];
  return fleet.map((len) => {
    const i = pool.findIndex((s) => s.len === len);
    if (i < 0) return { len, cell: null, vertical: false };
    const s = pool.splice(i, 1)[0];
    return { len, cell: s.cell, vertical: s.vertical };
  });
}

function fits(draft: DraftShip[], idx: number, cell: number, vertical: boolean, n: number): boolean {
  const len = draft[idx].len;
  const r = Math.floor(cell / n);
  const c = cell % n;
  if (cell < 0 || cell >= n * n || (vertical ? r + len > n : c + len > n)) return false;
  const mine = new Set(shipCells({ len, cell, vertical }, n));
  return draft.every((s, i) => i === idx || s.cell == null || !shipCells({ len: s.len, cell: s.cell, vertical: s.vertical }, n).some((x) => mine.has(x)));
}

function SetupView({ data, busy, act }: { data: State; busy: boolean; act: (b: Record<string, unknown>, ok?: string) => Promise<Record<string, unknown> | null> }) {
  const { n, rules } = data;
  const myTeamId = data.me?.teamId ?? null;
  const onTeam = myTeamId != null && !!(data.me?.member || data.me?.decider);
  // Staff can place or move a fleet for any other team (the captain's job, done for them), also when
  // they sail with a team of their own. Opening a team's fleet is logged (it is hidden from rivals).
  const staff = !!data.me?.staff;
  const [forTeam, setForTeam] = useState<number | null>(null);
  const forStaff = staff && forTeam != null && forTeam !== myTeamId;
  const placingFor = forStaff ? forTeam : onTeam ? myTeamId : null;
  const placingTeam = data.teams.find((t) => t.id === placingFor) ?? null;
  const decider = (!!data.me?.decider && myTeamId != null) || forStaff;
  const editable = (onTeam && rules.placement === 'captain') || forStaff;
  const savedKey = data.myFleet ? layoutKey(data.myFleet.ships) : null;
  const [draft, setDraft] = useState<DraftShip[]>(() => draftFrom(data.myFleet?.ships, rules.fleet));
  const [pick, setPick] = useState<number>(0);
  const [drag, setDrag] = useState<{ idx: number; offset: number; cell: number | null } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  // A new saved fleet (a teammate's captain locked one in, or the fleet rules changed) resets the draft.
  const fleetSig = `${savedKey}|${rules.fleet.join(',')}`;
  const [lastSig, setLastSig] = useState(fleetSig);
  if (fleetSig !== lastSig) {
    setLastSig(fleetSig);
    // Not while staff hold another team's fleet open: the poll would swap it for their own.
    if (!forStaff) setDraft(draftFrom(data.myFleet?.ships, rules.fleet));
  }

  const placed = draft.filter((s) => s.cell != null).map((s) => ({ len: s.len, cell: s.cell!, vertical: s.vertical }));
  const complete = placed.length === draft.length && validateFleet(placed, rules.fleet, n) == null;
  const draftKey = complete ? layoutKey(placed) : null;
  const isSaved = draftKey != null && draftKey === savedKey;

  const placeAt = (idx: number, cell: number, vertical = draft[idx].vertical) => {
    if (!fits(draft, idx, cell, vertical, n)) return false;
    setDraft((d) => d.map((s, i) => (i === idx ? { ...s, cell, vertical } : s)));
    return true;
  };
  const rotate = () => {
    const s = draft[pick];
    if (!s) return;
    if (s.cell == null) {
      setDraft((d) => d.map((x, i) => (i === pick ? { ...x, vertical: !x.vertical } : x)));
      return;
    }
    if (!placeAt(pick, s.cell, !s.vertical)) setDraft((d) => d.map((x, i) => (i === pick ? { ...x, vertical: !x.vertical, cell: null } : x)));
  };
  const shuffle = () => {
    const ships = randomFleet(rules.fleet, n, (Date.now() ^ (Math.random() * 1e9)) >>> 0);
    if (ships) setDraft(draftFrom(ships, rules.fleet));
  };
  const cellAt = (clientX: number, clientY: number): number | null => {
    const el = gridRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const c = Math.floor(((clientX - r.left) / r.width) * n);
    const row = Math.floor(((clientY - r.top) / r.height) * n);
    if (c < 0 || c >= n || row < 0 || row >= n) return null;
    return row * n + c;
  };

  // R rotates the picked ship, unless you're typing somewhere.
  const rotateRef = useRef(rotate);
  useEffect(() => {
    rotateRef.current = rotate;
  });
  useEffect(() => {
    if (!editable) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey) rotateRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editable]);

  const placedCount = data.teams.filter((t) => t.placed).length;
  const stopPlacing = () => {
    setForTeam(null);
    setDraft(draftFrom(data.myFleet?.ships, rules.fleet));
    setPick(0);
  };
  const startPlacing = async (teamId: number) => {
    if (forTeam === teamId) return stopPlacing();
    const d = await act({ action: 'team-fleet', teamId });
    if (!d) return;
    setForTeam(teamId);
    setDraft(draftFrom(Array.isArray(d.ships) ? (d.ships as Ship[]) : null, rules.fleet));
    setPick(0);
  };
  const myRandomLayout = data.myFleet?.bySite;

  return (
    <div className="grid content-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
      <Card className="lg:col-start-1 lg:row-start-1">
        <SectionTitle>{forStaff ? `The board, placing for ${placingTeam?.name ?? 'a team'}` : onTeam ? 'Your waters' : 'The board'}</SectionTitle>
        {editable && (
          <p className="text-sm text-text-muted">
            {forStaff
              ? `${placingTeam?.placed ? 'Their fleet is shown. Move' : 'Drag'} a ship, or pick one and tap a square, then lock it in for ${placingTeam?.name ?? 'the team'}.`
              : decider ? 'Drag a ship, or pick one and tap a square. Rivals never see your fleet.' : 'Drag ships to suggest a layout. Your captain locks one in.'}
          </p>
        )}
        <div className="bs-sea rounded-xl border border-[#5a4526] p-2 shadow-[inset_0_0_60px_rgba(0,0,0,.45),0_0_0_3px_#231c15]">
          <Charted n={n} gapClass="gap-1.5 sm:gap-2.5">
          <div
            ref={gridRef}
            className="relative grid gap-1.5 touch-none select-none sm:gap-2.5"
            style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
          >
            {data.squares.map((sq) => {
              const preview = drag && drag.cell != null ? shipCells({ len: draft[drag.idx].len, cell: drag.cell, vertical: draft[drag.idx].vertical }, n) : [];
              const ok = drag && drag.cell != null && fits(draft, drag.idx, drag.cell, draft[drag.idx].vertical, n);
              return (
                <SeaTile
                  key={sq.cell}
                  sq={sq}
                  n={n}
                  look={null}
                  done={false}
                  teamColor={null}
                  teamName=""
                  // Placing a fleet, a tap puts the picked ship there; otherwise it opens the square's tile,
                  // as on the live board, so staff can check a tile before the start.
                  onClick={editable ? () => {
                    if (!placeAt(pick, sq.cell)) return;
                    const next = draft.findIndex((s, i) => i !== pick && s.cell == null);
                    if (next >= 0) setPick(next);
                  } : () => openBoardTile(sq.tileId)}
                  tint={preview.includes(sq.cell) ? (ok ? 'rgba(224,170,30,.25)' : 'rgba(200,60,40,.3)') : undefined}
                  label={[sq.name, sq.label, effortWords(sq)].filter(Boolean).join(', ')}
                />
              );
            })}
            {(editable ? placed : data.myFleet?.ships ?? []).map((ship) => {
              const idx = editable ? draft.findIndex((s) => s.cell === ship.cell && s.len === ship.len) : -1;
              return (
                <div
                  key={`${ship.len}-${ship.cell}`}
                  className={`bs-bob relative z-10 min-h-0 min-w-0 ${editable ? 'cursor-grab' : 'pointer-events-none'} ${idx === pick && editable ? 'rounded-lg outline-2 outline-dashed outline-[#ffd35c]' : ''}`}
                  style={{ ...spanStyle(ship, n), opacity: drag?.idx === idx ? 0.45 : 0.96 }}
                  onPointerDown={(e) => {
                    if (!editable || idx < 0) return;
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    const at = cellAt(e.clientX, e.clientY);
                    const cells = shipCells(ship, n);
                    const offset = at != null ? Math.max(0, cells.indexOf(at)) : 0;
                    setPick(idx);
                    setDrag({ idx, offset, cell: ship.cell });
                  }}
                  onPointerMove={(e) => {
                    if (!drag) return;
                    const at = cellAt(e.clientX, e.clientY);
                    if (at == null) return;
                    const s = draft[drag.idx];
                    const bow = s.vertical ? at - drag.offset * n : at - drag.offset;
                    setDrag({ ...drag, cell: bow });
                  }}
                  onPointerUp={() => {
                    if (drag && drag.cell != null) placeAt(drag.idx, drag.cell);
                    setDrag(null);
                  }}
                  onPointerCancel={() => setDrag(null)}
                >
                  <div className="pointer-events-none absolute inset-0"><BattleshipShip len={ship.len} vertical={ship.vertical} flag={placingTeam?.color ?? '#e0aa1e'} /></div>
                </div>
              );
            })}
          </div>
          </Charted>
        </div>
        <EffortKey squares={data.squares} hint={editable ? 'Hide ships on squares rivals will struggle to complete.' : undefined} />
        {onTeam && !forStaff && rules.placement === 'random' && (
          <p className="text-sm text-text-muted">This event places every fleet at random. {data.myFleet ? 'Yours is shown above.' : 'Yours appears here shortly.'}</p>
        )}
        {!onTeam && !forStaff && <p className="text-sm text-text-muted">Every team is hiding a fleet under these squares. Nobody sees a ship until it sinks.</p>}
      </Card>

      <div className="min-w-0 space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        {editable && (
          <Card>
            <SectionTitle>{forStaff ? `Placing for ${placingTeam?.name ?? 'a team'}` : 'Your fleet'}</SectionTitle>
            <ul className="space-y-1.5">
              {draft.map((s, i) => (
                <li key={i}>
                  <button
                    type="button"
                    onClick={() => setPick(i)}
                    aria-pressed={pick === i}
                    className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg border px-2 text-left ${pick === i ? 'border-gold bg-gold/10' : 'border-card-border bg-brown-dark/40'}`}
                  >
                    <span className="h-7 w-28 shrink-0"><BattleshipShip len={s.len} /></span>
                    <span className="flex-1 text-sm">{shipName(s.len)}, {s.len} squares</span>
                    <span className={`text-xs font-bold ${s.cell != null ? 'text-accent-green-light' : pick === i ? 'text-gold' : 'text-text-muted'}`}>
                      {s.cell != null ? `At ${cellName(s.cell, n)}` : pick === i ? 'Tap a square' : 'Not placed'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={rotate} className="min-h-[44px] flex-1 rounded-lg border border-card-border bg-brown-dark px-3 text-sm font-semibold hover:border-gold/50">Rotate (R)</button>
              <button type="button" onClick={shuffle} className="min-h-[44px] flex-1 rounded-lg border border-card-border bg-brown-dark px-3 text-sm font-semibold hover:border-gold/50">Shuffle</button>
              {decider ? (
                <button
                  type="button"
                  disabled={busy || !complete || isSaved}
                  onClick={async () => {
                    const d = await act({ action: 'place', teamId: placingFor, ships: placed }, forStaff ? `Fleet locked in for ${placingTeam?.name ?? 'the team'}.` : 'Fleet locked in. You can still move it until the start.');
                    if (d && forStaff) stopPlacing();
                  }}
                  className="min-h-[44px] flex-1 rounded-lg bg-gold px-3 text-sm font-bold text-brown-dark disabled:opacity-50"
                >
                  {isSaved ? 'Locked in' : 'Lock in fleet'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy || !complete}
                  onClick={() => act({ action: 'suggest-layout', teamId: myTeamId, ships: placed }, 'Suggested to your captain.')}
                  className="min-h-[44px] flex-1 rounded-lg bg-gold px-3 text-sm font-bold text-brown-dark disabled:opacity-50"
                >
                  Suggest this layout
                </button>
              )}
            </div>
            {decider && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const d = await act({ action: 'random', teamId: placingFor }, 'Placed at random and locked in.');
                  if (d && forStaff) stopPlacing();
                  else if (d && Array.isArray(d.ships)) setDraft(draftFrom(d.ships as Ship[], rules.fleet));
                }}
                className="min-h-[44px] w-full rounded-lg border border-gold/40 px-3 text-sm font-semibold text-gold hover:bg-gold/10 disabled:opacity-50"
              >
                {forStaff ? `Place at random for ${placingTeam?.name ?? 'them'}` : 'Place at random for us, one tap'}
              </button>
            )}
            {forStaff && (
              <button type="button" onClick={stopPlacing} className="min-h-[44px] w-full rounded-lg border border-card-border px-3 text-sm text-text-muted hover:border-gold/50">
                Stop placing
              </button>
            )}
            <p className="text-xs text-text-muted">
              {forStaff
                ? 'Your name is saved with the fleet. The team can still move it until the start.'
                : data.myFleet
                ? myRandomLayout ? 'Your fleet is down at random. Move it if you like.' : 'Your fleet is locked in. It can move until the start.'
                : 'Not placed yet. A fleet not placed by the start goes down at random.'}
            </p>
          </Card>
        )}

        {editable && onTeam && !forStaff && data.layouts.length > 0 && (
          <Card>
            <SectionTitle>Suggested layouts</SectionTitle>
            <ul className="space-y-2">
              {data.layouts.map((l) => (
                <li key={layoutKey(l.ships)} className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-[#5a4526] bg-brown-dark/40 p-2">
                  <span className="flex-1 text-sm">
                    {l.backers} {l.backers === 1 ? 'teammate backs' : 'teammates back'} this layout
                    {l.mine ? ', you included' : ''}.
                  </span>
                  <button type="button" disabled={busy} onClick={() => setDraft(draftFrom(l.ships, rules.fleet))} className="min-h-[44px] rounded-lg border border-card-border px-3 text-sm">Show it</button>
                  {decider ? (
                    <button type="button" disabled={busy} onClick={() => act({ action: 'place', teamId: myTeamId, ships: l.ships }, 'Layout adopted and locked in.')} className="min-h-[44px] rounded-lg bg-gold px-3 text-sm font-bold text-brown-dark">Use it</button>
                  ) : (
                    <button type="button" disabled={busy} onClick={() => act({ action: 'suggest-layout', teamId: myTeamId, ships: l.ships })} className="min-h-[44px] rounded-lg border border-gold/40 px-3 text-sm text-gold">{l.mine ? 'Unback' : 'Back it'}</button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card>
          <SectionTitle>Fleets ready</SectionTitle>
          {data.teams.length === 0 ? (
            <p className="text-sm text-text-muted">
              No teams yet. {staff ? 'Add teams on Players & teams. ' : ''}Each team&apos;s captain then places its fleet on this board before the start; a fleet nobody places goes down at random.
            </p>
          ) : (
            <>
              <p className="text-sm text-text-muted">{placedCount} of {data.teams.length} placed. Any fleet not placed by the start goes down at random.</p>
              {staff && (data.teams.length < 2 || data.teams.length > 4) && (
                <p className="rounded-lg border border-gold/30 bg-gold/5 p-2 text-xs text-gold">
                  {data.teams.length < 2
                    ? 'Battleship needs at least 2 teams: with one fleet there is nobody to fire at.'
                    : `Battleship plays best with 2 to 4 teams. With ${data.teams.length}, every square fires at ${data.teams.length - 1} fleets and ships sink fast.`}
                </p>
              )}
              {staff && (
                <p className="text-sm text-text-muted">
                  {rules.placement === 'captain'
                    ? 'Captains place their own fleets from the event page. To place or move one for a team, pick Place or Move (opening a fleet is logged), or drop it at random.'
                    : 'This event places every fleet at random at the start. You can drop one now.'}
                </p>
              )}
              <CrowdList rows={data.teams} noun="fleets" namesOf={(t) => t.name} isMine={(t) => t.id === myTeamId} render={(list) => (
              <ul className="space-y-1 text-sm">
                {list.map((t) => (
                  <li key={t.id} className="flex min-h-[44px] items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: t.color }} /><span className="truncate">{t.name}</span></span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className={t.placed ? 'text-accent-green-light' : 'text-text-muted'}>{t.placed ? 'Placed' : 'Not yet'}</span>
                      {staff && t.id !== myTeamId && rules.placement === 'captain' && (
                        <button
                          type="button"
                          disabled={busy}
                          aria-pressed={forTeam === t.id}
                          onClick={() => void startPlacing(t.id)}
                          className={`min-h-[44px] rounded-lg border px-3 text-xs font-semibold ${forTeam === t.id ? 'border-gold bg-gold/10 text-gold' : 'border-card-border hover:border-gold/50'}`}
                        >
                          {t.placed ? 'Move' : 'Place'}
                        </button>
                      )}
                      {staff && t.id !== myTeamId && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => act({ action: 'random', teamId: t.id }, `${t.name}'s fleet is down at random.`)}
                          className="min-h-[44px] rounded-lg border border-card-border px-3 text-xs font-semibold hover:border-gold/50"
                        >
                          Random
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              )} />
              {staff && placedCount < data.teams.length && (
                <div className="space-y-2">
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => act({ action: 'remind' }, 'Reminder posted in Discord.')}
                      className="min-h-[44px] flex-1 rounded-lg bg-gold px-3 text-sm font-bold text-brown-dark hover:bg-gold-light disabled:opacity-50"
                    >
                      Remind in Discord
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        for (const t of data.teams.filter((x) => !x.placed)) await act({ action: 'random', teamId: t.id });
                      }}
                      className="min-h-[44px] flex-1 rounded-lg border border-gold/40 px-3 text-sm font-semibold text-gold hover:bg-gold/10 disabled:opacity-50"
                    >
                      {data.teams.length - placedCount === 1 ? 'Place the last fleet at random' : `Place the ${data.teams.length - placedCount} unplaced fleets at random`}
                    </button>
                  </div>
                  <p className="text-xs text-text-muted">
                    Remind in Discord posts once in the event&apos;s channel and pings the captain of each team still placing.
                    {data.remindedAt ? ` Last sent ${remindedWords(data.remindedAt)}.` : ''}
                  </p>
                </div>
              )}
            </>
          )}
        </Card>

        <RulesCard data={data} />
      </div>
      <div className="min-w-0 lg:col-start-1 lg:row-start-2">
        <OverlapCard data={data} />
      </div>
    </div>
  );
}

/** "4 minutes ago" for the last reminder line. */
function remindedWords(at: string): string {
  const ms = Date.now() - (parseStamp(at) ?? Date.now());
  const m = Math.floor(ms / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} ${m === 1 ? 'minute' : 'minutes'} ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} ${h === 1 ? 'hour' : 'hours'} ago` : `${Math.floor(h / 24)} ${Math.floor(h / 24) === 1 ? 'day' : 'days'} ago`;
}

/** The overlap rules, said before anyone places a ship: every fleet sits on the same squares. */
function OverlapCard({ data }: { data: State }) {
  const r = data.rules;
  const squares = data.n * data.n;
  return (
    <Card>
      <SectionTitle>When squares overlap</SectionTitle>
      <ul className="space-y-2 text-sm text-text-muted">
        <li><strong className="text-foreground">Your own ships</strong> can&apos;t share a square.</li>
        <li><strong className="text-foreground">Rival fleets can sit on your squares.</strong> Every team places on the same {squares} tiles, so overlaps happen and nobody is told.</li>
        <li>
          <strong className="text-foreground">One shot, many hulls.</strong>{' '}
          {r.targeting === 'every' ? 'A finished square' : 'A called square that is finished'} fires at every rival fleet parked there.
        </li>
        {r.repairs && (
          <li>
            <strong className="text-foreground">Under your own damaged ship?</strong> Finishing that tile repairs yours
            {r.targeting === 'every' ? ', and it also fires at rivals there.' : ', and if you called it, it also fires at rivals there.'}
          </li>
        )}
        {r.targeting !== 'every' && (
          <li><strong className="text-foreground">Same square called by two teams?</strong> No lock. Each team fires when it finishes the tile.</li>
        )}
      </ul>
    </Card>
  );
}

function RulesCard({ data }: { data: State }) {
  const r = data.rules;
  const powerUps = Object.values(r.powerUps);
  return (
    <Card>
      <SectionTitle>How this battle runs</SectionTitle>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 text-sm">
        <dt className="text-text-muted">Fleets</dt><dd>{data.teams.length ? `${data.teams.length} ${data.teams.length === 1 ? 'team' : 'teams'}` : 'No teams yet'}</dd>
        <dt className="text-text-muted">Ships</dt><dd>{r.fleet.map((l) => shipName(l)).join(', ')}</dd>
        <dt className="text-text-muted">Targets</dt>
        <dd>{r.targeting === 'every' ? 'Every finished tile fires' : r.targeting === 'captain' ? `Captain calls, ${r.callsAtOnce} at once` : `Team suggests, captain calls, ${r.callsAtOnce} at once`}</dd>
        <dt className="text-text-muted">Repairs</dt><dd>{r.repairs ? 'On, not on sunk ships' : 'Off'}</dd>
        <dt className="text-text-muted">Power-ups</dt><dd>{powerUps.length ? `${powerUps.filter((p) => p === 'sonar').length} sonar, ${powerUps.filter((p) => p === 'strike').length} strike` : 'None'}</dd>
        <dt className="text-text-muted">Scoring</dt><dd>{r.hitPoints} a hit, +{r.sinkPoints} a sink</dd>
      </dl>
      {r.endWhenSunk && <p className="text-xs text-text-muted">When only one fleet is left afloat, the event ends.</p>}
    </Card>
  );
}

// ── While it runs, and after ────────────────────────────────────────────────────────────────────

function LiveView({
  data, frame,
  busy,
  act,
  tab,
  setTab,
  sel,
  setSel,
  staffFleets,
  onStaffFleets,
  onUndo,
}: {
  data: State;
  frame?: ModeFrame;
  busy: boolean;
  act: (b: Record<string, unknown>, ok?: string) => Promise<Record<string, unknown> | null>;
  tab: number | null;
  setTab: (t: number) => void;
  sel: number | null;
  setSel: (c: number | null) => void;
  staffFleets: { teamId: number; ships: Ship[] }[] | null;
  onStaffFleets: (show: boolean) => void;
  onUndo: (s: ShotView) => void;
}) {
  const { n, rules } = data;
  const myTeamId = data.me?.teamId ?? null;
  const onTeam = myTeamId != null && !!(data.me?.member || data.me?.decider);
  const decider = onTeam && !!data.me?.decider;
  const staff = !!data.me?.staff;
  const rivals = data.teams.filter((t) => t.id !== myTeamId);
  const target = rivals.find((t) => t.id === tab) ?? rivals[0] ?? null;
  const tileOfCell = useMemo(() => new Map(data.squares.map((s) => [s.cell, s])), [data.squares]);
  const myDone = useMemo(() => new Set(data.myDone), [data.myDone]);
  const calledTiles = useMemo(() => new Set(data.calls.map((c) => c.tileId)), [data.calls]);
  const live = data.phase === 'live';
  const teamName = (id: number | null) => (id == null ? 'A rival' : data.teams.find((t) => t.id === id)?.name ?? 'A team');

  /** How a square looks on a rival's waters: my team's shots, or (spectating) everyone's. */
  const lookOn = (targetId: number, cell: number): CellLook => {
    const rows = data.shots.filter((s) => s.targetTeamId === targetId && s.cell === cell && s.via !== 'sonar' && (onTeam ? s.shooterTeamId === myTeamId : true));
    const wreck = data.wrecks.some((w) => w.teamId === targetId && shipCells(w.ship, n).includes(cell));
    if (wreck) return 'sunk';
    if (rows.some((s) => s.result !== 'miss' && !s.repaired)) return 'hit';
    if (rows.some((s) => s.repaired)) return 'patched';
    if (rows.some((s) => s.result === 'miss')) return 'miss';
    const sq = tileOfCell.get(cell);
    if (onTeam && sq && calledTiles.has(sq.tileId)) return 'called';
    if (onTeam && sq && myDone.has(sq.tileId)) return 'done';
    return 'open';
  };

  const sonarCells = new Set<number>();
  if (target) {
    for (const s of data.shots) {
      if (s.via === 'sonar' && s.targetTeamId === target.id && s.result === 'hit' && (!onTeam || s.shooterTeamId === myTeamId)) for (const c of areaAround(s.cell, n)) sonarCells.add(c);
    }
  }

  /** A rival tab's line: what your team has done to them, or (watching) how many ships they have left. */
  const tabStat = (t: TeamRow): string => {
    if (!onTeam) return t.afloat != null ? `${t.afloat} of ${t.ships} afloat` : '';
    const mine = data.shots.filter((s) => s.shooterTeamId === myTeamId && s.targetTeamId === t.id && s.via !== 'sonar' && s.result !== 'miss');
    const wreckCells = new Set(data.wrecks.filter((w) => w.teamId === t.id).flatMap((w) => shipCells(w.ship, n)));
    // Ships you sank, and squares of theirs still burning from your hits (not repaired, not a wreck).
    const sunk = mine.filter((s) => s.result === 'sunk').length;
    const hits = mine.filter((s) => s.result === 'hit' && !s.repaired && !wreckCells.has(s.cell)).length;
    if (!sunk && !hits) return 'no hits yet';
    return [sunk ? `${sunk} sunk` : '', hits ? `${hits} ${hits === 1 ? 'hit' : 'hits'}` : ''].filter(Boolean).join(', ');
  };

  const shownFleets = staffFleets ?? data.allFleets;
  const selSq = sel != null ? tileOfCell.get(sel) ?? null : null;
  const myColor = data.teams.find((t) => t.id === myTeamId)?.color ?? null;
  const myName = data.teams.find((t) => t.id === myTeamId)?.name ?? '';

  return (
    // On a wide screen: the rival waters top left, your own side down the right, the standings and
    // the feed under the waters. On a phone, in reading order: waters, your side, then the rest.
    <div className="grid content-start gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] xl:grid-rows-[auto_1fr]">
      <div className="min-w-0 space-y-4 xl:col-start-1 xl:row-start-1">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SectionTitle>{onTeam ? 'Enemy waters' : 'The fleets'}</SectionTitle>
            {rivals.length > MANY_FLEETS ? (
              <Select
                value={target ? String(target.id) : ''}
                onChange={(id) => setTab(Number(id))}
                options={rivals.map((t) => ({ value: String(t.id), label: tabStat(t) ? `${t.name}, ${tabStat(t)}` : t.name, dot: t.color }))}
                ariaLabel="Fleet"
                searchable
                className="w-full sm:w-72"
              />
            ) : (
            <div role="tablist" aria-label="Fleet" className="flex flex-wrap gap-1.5">
              {rivals.map((t) => {
                const on = t.id === target?.id;
                return (
                  <button
                    key={t.id}
                    role="tab"
                    aria-selected={on}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`flex min-h-[44px] items-center gap-2 rounded-lg border px-3 text-sm ${on ? 'border-gold bg-gold/10' : 'border-card-border bg-brown-dark/50'}`}
                  >
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: t.color }} />
                    <span className="font-semibold">{t.name}</span>
                    <span className="text-xs text-text-muted">{tabStat(t)}</span>
                  </button>
                );
              })}
            </div>
            )}
          </div>
          {target ? (
            <div className="bs-sea rounded-xl border border-[#5a4526] p-2 shadow-[inset_0_0_60px_rgba(0,0,0,.45),0_0_0_3px_#231c15] sm:p-4">
              <Charted n={n} gapClass="gap-1.5 sm:gap-2.5">
              <div className="relative grid gap-1.5 sm:gap-2.5" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
                {data.squares.map((sq) => {
                  const look = lookOn(target.id, sq.cell);
                  const power = rules.powerUps[String(sq.tileId)];
                  const backers = data.suggestions.find((s) => s.tileId === sq.tileId)?.backers ?? 0;
                  return (
                    <SeaTile
                      key={sq.cell}
                      sq={sq}
                      n={n}
                      look={look}
                      done={onTeam && myDone.has(sq.tileId)}
                      teamColor={myColor}
                      teamName={myName}
                      selected={sel === sq.cell}
                      onClick={() => setSel(sq.cell)}
                      label={[sq.name, sq.label, effortWords(sq), WORD[look]].filter(Boolean).join(', ')}
                    >
                      {sonarCells.has(sq.cell) && <span className="bs-sonar pointer-events-none absolute z-20 inset-0 rounded-lg" />}
                      {power && <span className={`pointer-events-none absolute z-20 bottom-0.5 left-0.5 rounded px-1 text-[8px] font-bold ${power === 'sonar' ? 'bg-[#13202a] text-[#bfe6f0]' : 'bg-[#2b1d12] text-[#f3c79a]'}`}>{power === 'sonar' ? 'SONAR' : 'STRIKE'}</span>}
                      {backers > 0 && <span className="pointer-events-none absolute z-20 bottom-0.5 right-0.5 rounded bg-gold px-1 text-[9px] font-bold text-brown-dark" title={`${backers} backing`}>{backers}</span>}
                    </SeaTile>
                  );
                })}
                {data.wrecks.filter((w) => w.teamId === target.id).map((w) => (
                  <div key={`w${w.ship.cell}`} className="pointer-events-none relative z-10 min-h-0 min-w-0" style={spanStyle(w.ship, n)}>
                    <div className="absolute inset-0"><BattleshipShip len={w.ship.len} vertical={w.ship.vertical} sunk flag={target.color} /></div>
                  </div>
                ))}
                {(shownFleets?.find((f) => f.teamId === target.id)?.ships ?? [])
                  .filter((s) => !data.wrecks.some((w) => w.teamId === target.id && w.ship.cell === s.cell && w.ship.len === s.len))
                  .map((s) => (
                    <div key={`g${s.cell}`} className="pointer-events-none relative z-10 min-h-0 min-w-0" style={spanStyle(s, n)}>
                      <div className="absolute inset-0"><BattleshipShip len={s.len} vertical={s.vertical} flag={target.color} ghost /></div>
                    </div>
                  ))}
              </div>
              </Charted>
            </div>
          ) : (
            <p className="text-sm text-text-muted">No rival fleets on this board.</p>
          )}
          <EffortKey squares={data.squares} />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
            {onTeam && rules.targeting !== 'every' && <span><strong className="text-gold">Crosshair</strong> called, not fired</span>}
            <span><strong className="text-[#f08a3c]">Fire</strong> hit</span>
            <span><strong className="text-[#ff9a85]">Wreck</strong> ship sunk, shown in full</span>
            <span><strong className="text-[#e6f4ff]">Splash</strong> miss</span>
            {rules.repairs && <span><strong className="text-[#d7b27a]">Planks</strong> repaired</span>}
            {onTeam && Object.values(rules.powerUps).includes('sonar') && <span><strong className="text-[#8fd0ea]">Pulsing edge</strong> sonar found a ship near</span>}
          </div>
          <p className="text-xs text-text-muted">
            {rules.hitPoints} {rules.hitPoints === 1 ? 'point' : 'points'} a hit, +{rules.sinkPoints} for the hit that sinks a ship, on top of tile points. They count in the standings.
            {rules.endWhenSunk ? ' Sink every rival fleet to end it early.' : ''}
          </p>
          {staff && (
            <div className="flex flex-wrap items-center gap-3 border-t border-card-border pt-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => onStaffFleets(!staffFleets)}
                className="min-h-[44px] rounded-lg border border-card-border px-3 text-sm font-semibold hover:border-gold/50"
              >
                {staffFleets ? 'Hide fleets' : 'Show all fleets'}
              </button>
              <span className="text-xs text-text-muted">Staff only. Logged in the clan audit log with your name.</span>
            </div>
          )}
        </Card>

        {selSq && (
          <SquarePopup onClose={() => setSel(null)} title={`Square ${selSq.name}, ${selSq.label}`}>
          <SelectedSquare
            onClose={() => setSel(null)}
            data={data}
            sq={selSq}
            onTeam={onTeam}
            decider={decider}
            staff={staff}
            busy={busy}
            live={live}
            myTeamId={myTeamId}
            lookOn={lookOn}
            act={act}
            onUndo={onUndo}
            teamName={teamName}
          />
          </SquarePopup>
        )}
      </div>

      {onTeam && (
      <div className="min-w-0 space-y-4 xl:col-start-2 xl:row-span-2 xl:row-start-1">
        <OwnWaters data={data} myTeamId={myTeamId!} teamName={teamName} />
        {onTeam && rules.targeting !== 'every' && (
          <CallsCard data={data} decider={decider} busy={busy} live={live} myTeamId={myTeamId!} act={act} onSelect={(tileId) => {
            const sq = data.squares.find((s) => s.tileId === tileId);
            if (sq) setSel(sq.cell);
          }} />
        )}
        {onTeam && Object.keys(rules.powerUps).length > 0 && (
          <PowerUpsCard data={data} onSelect={(cell) => setSel(cell)} />
        )}
      </div>
      )}
      <div className={`grid min-w-0 content-start items-start gap-4 ${onTeam ? 'sm:grid-cols-2 xl:col-start-1 xl:row-start-2' : 'xl:col-start-2 xl:row-start-1'}`}>
        {frame ? <div className="min-w-0">{frame.standings(fleetLines(data.teams))}</div> : <StandingsCard data={data} />}
        <Feed data={data} />
      </div>
    </div>
  );
}

function SelectedSquare({
  onClose, data, sq, onTeam, decider, staff, busy, live, myTeamId, lookOn, act, onUndo, teamName,
}: {
  onClose: () => void;
  data: State;
  sq: Square;
  onTeam: boolean;
  decider: boolean;
  staff: boolean;
  busy: boolean;
  live: boolean;
  myTeamId: number | null;
  lookOn: (targetId: number, cell: number) => CellLook;
  act: (b: Record<string, unknown>, ok?: string) => Promise<Record<string, unknown> | null>;
  onUndo: (s: ShotView) => void;
  teamName: (id: number | null) => string;
}) {
  const { rules } = data;
  const done = data.myDone.includes(sq.tileId);
  const called = data.calls.some((c) => c.tileId === sq.tileId);
  const sug = data.suggestions.find((s) => s.tileId === sq.tileId);
  const full = data.calls.length >= rules.callsAtOnce;
  const power = rules.powerUps[String(sq.tileId)];
  const note = !onTeam
    ? 'Every team that finishes this square fires it at its rivals, when it is one of their called squares.'
    : done
      ? 'Your team finished this tile.'
      : rules.targeting === 'every'
        ? 'Finish this tile and it fires at every rival fleet.'
        : called
          ? 'Called. The first teammate to finish this tile fires the shot.'
          : 'Open. Once called, finishing it fires at every rival.';
  const shotsHere = data.shots.filter((s) => s.cell === sq.cell && s.via !== 'sonar');
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-3">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-card-border bg-brown-dark">
          <ThingIcon src={sq.icon} alt="" size={40} />
        </div>
        <div className="min-w-0 space-y-1">
          <div className="text-xs text-text-muted">Square {sq.name}{sq.points != null ? `, ${sq.points} ${sq.points === 1 ? 'point' : 'points'}` : ''}{sq.effort ? `, ${effortWords(sq)!.toLowerCase()}` : ''}{power ? `, ${power} power-up` : ''}</div>
          <div className="text-lg font-bold text-foreground">{sq.label}</div>
          <div className="text-sm text-text-muted">{note}</div>
          {onTeam && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {/* With a crowd, only the fleets something has happened to on this square. */}
              {data.teams.filter((t) => t.id !== myTeamId && (data.teams.length <= MANY_FLEETS || ['sunk', 'hit', 'patched', 'miss'].includes(lookOn(t.id, sq.cell)))).slice(0, 12).map((t) => (
                <span key={t.id} className="rounded-md border border-card-border bg-brown-dark px-2 py-1 text-xs">{t.name}: <strong>{WORD[lookOn(t.id, sq.cell)]}</strong></span>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        {sq.points != null && (
          <button type="button" onClick={() => { onClose(); openBoardTile(sq.tileId); }} className="min-h-[44px] rounded-lg border border-card-border px-4 text-sm font-semibold text-foreground hover:border-gold/60">
            Tile details and proof
          </button>
        )}
        {onTeam && live && !done && rules.targeting === 'team' && !called && (
          <button type="button" disabled={busy} onClick={() => act({ action: 'target', teamId: myTeamId, tileId: sq.tileId })} className="min-h-[44px] rounded-lg border border-gold/40 px-4 text-sm font-semibold text-gold hover:bg-gold/10">
            {sug?.mine ? `Backed (${sug.backers}), tap to unback` : sug ? `Back it (${sug.backers})` : 'Suggest this square'}
          </button>
        )}
        {decider && live && !done && rules.targeting !== 'every' && (
          called ? (
            <button type="button" disabled={busy} onClick={() => act({ action: 'drop', teamId: myTeamId, tileId: sq.tileId }, 'Call dropped.')} className="min-h-[44px] rounded-lg border border-gold px-4 text-sm font-bold text-gold">Drop this call</button>
          ) : (
            <button type="button" disabled={busy || full} onClick={() => act({ action: 'call', teamId: myTeamId, tileId: sq.tileId }, `Called ${sq.name}.`)} className="min-h-[44px] rounded-lg bg-gold px-4 text-sm font-bold text-brown-dark disabled:opacity-50">
              {full ? `${rules.callsAtOnce} calls held` : `Call shot on ${sq.name}`}
            </button>
          )
        )}
        {staff && shotsHere.length > 0 && (
          <div className="space-y-1">
            <CrowdList rows={shotsHere} noun="shots" namesOf={(s) => [teamName(s.shooterTeamId), teamName(s.targetTeamId)]} render={(list) => <>
            {list.map((s) => (
              <div key={s.id} className="flex items-center gap-2 text-xs">
                <span className="flex-1">{teamName(s.shooterTeamId)} on {teamName(s.targetTeamId)}: {s.result}{s.via === 'strike' ? ' (strike)' : ''}</span>
                <button type="button" disabled={busy} onClick={() => onUndo(s)} className="min-h-[44px] rounded-lg border border-card-border px-2 text-xs hover:border-red-400/60">Undo</button>
              </div>
            ))}
            </>} />
          </div>
        )}
      </div>
    </div>
  );
}

function OwnWaters({ data, myTeamId, teamName }: { data: State; myTeamId: number; teamName: (id: number | null) => string }) {
  const { n } = data;
  const ships = data.myFleet?.ships ?? [];
  const onMe = data.shots.filter((s) => s.targetTeamId === myTeamId && s.via !== 'sonar');
  const color = data.teams.find((t) => t.id === myTeamId)?.color ?? '#e0aa1e';
  const rows = ships.map((ship) => {
    const cells = shipCells(ship, n);
    const damaged = cells.filter((c) => onMe.some((s) => s.cell === c && s.result !== 'miss' && !s.repaired));
    const patched = cells.filter((c) => !damaged.includes(c) && onMe.some((s) => s.cell === c && s.repaired));
    const sunk = damaged.length === cells.length;
    const sinker = sunk ? onMe.find((s) => s.result === 'sunk' && cells.includes(s.cell))?.shooterTeamId ?? null : null;
    return { ship, cells, damaged, patched, sunk, sinker };
  });
  const misses = new Set(onMe.filter((s) => s.result === 'miss').map((s) => s.cell));
  const open = data.rules.repairs
    ? rows.filter((r) => !r.sunk).flatMap((r) => r.damaged.map((c) => ({ ship: r.ship, cell: c, sq: data.squares[c] }))).filter((x) => x.sq && !data.myDone.includes(x.sq.tileId))
    : [];
  return (
    <Card>
      <SectionTitle>Your waters</SectionTitle>
      {data.myFleet?.bySite && <p className="rounded-lg border border-gold/30 bg-gold/5 p-2 text-xs text-gold">Nobody placed your fleet by the start, so it went down at random.</p>}
      <div className="bs-sea rounded-lg border border-[#5a4526] p-1.5">
        <div className="grid gap-0.5" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${n}, minmax(26px, 1fr))` }}>
          {Array.from({ length: n * n }, (_, c) => (
            <div key={c} className="relative flex items-center justify-center rounded-[3px] border border-[rgba(190,230,255,.08)]" style={{ gridColumn: (c % n) + 1, gridRow: Math.floor(c / n) + 1 }}>
              {misses.has(c) && <span className="bs-ripple block h-3 w-3 rounded-full border border-[rgba(220,240,255,.7)]" />}
            </div>
          ))}
          {rows.map((r) => (
            <div key={`${r.ship.cell}-${r.ship.len}`} className="bs-bob z-10 p-px" style={spanStyle(r.ship, n)}>
              <BattleshipShip
                len={r.ship.len}
                vertical={r.ship.vertical}
                sunk={r.sunk}
                hits={r.damaged.map((c) => r.cells.indexOf(c))}
                patches={r.patched.map((c) => r.cells.indexOf(c))}
                flag={color}
              />
            </div>
          ))}
        </div>
      </div>
      <ul className="space-y-1 text-sm">
        {rows.map((r) => (
          <li key={`${r.ship.cell}-${r.ship.len}`} className="flex justify-between gap-2">
            <span>{shipName(r.ship.len)} ({r.ship.len})</span>
            <span className={r.sunk ? 'text-[#ff9a85]' : r.damaged.length ? 'text-[#f3c79a]' : 'text-text-muted'}>
              {r.sunk ? (r.sinker != null ? `sunk by ${teamName(r.sinker)}` : 'sunk') : r.damaged.length ? `${r.damaged.length} ${r.damaged.length === 1 ? 'hit' : 'hits'}` : 'untouched'}
            </span>
          </li>
        ))}
      </ul>
      {open.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-xs font-bold uppercase tracking-wider text-text-muted">Repairs open</div>
          {open.map((o) => (
            <div key={o.cell} className="flex items-center gap-2 rounded-lg border border-[#5a4526] bg-brown-dark/50 px-2 py-1.5 text-sm">
              <ThingIcon src={o.sq.icon} alt="" size={24} />
              <span>{shipName(o.ship.len)} at <strong>{o.sq.name}</strong>: finish <strong>{o.sq.label}</strong> to patch it.</span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function CallsCard({
  data, decider, busy, live, myTeamId, act, onSelect,
}: {
  data: State;
  decider: boolean;
  busy: boolean;
  live: boolean;
  myTeamId: number;
  act: (b: Record<string, unknown>, ok?: string) => Promise<Record<string, unknown> | null>;
  onSelect: (tileId: number) => void;
}) {
  const { rules } = data;
  const sq = (tileId: number) => data.squares.find((s) => s.tileId === tileId);
  const free = rules.callsAtOnce - data.calls.length;
  const auto = data.nextAuto ? sq(data.nextAuto.tileId) : null;
  return (
    <Card>
      <SectionTitle>Called shots</SectionTitle>
      {data.calls.map((k) => {
        const s = sq(k.tileId);
        if (!s) return null;
        return (
          <div key={k.id} className="flex items-center gap-2 rounded-lg border border-[#5a4526] bg-brown-dark/50 px-2 py-1">
            <ThingIcon src={s.icon} alt="" size={28} />
            <button type="button" onClick={() => onSelect(k.tileId)} className="min-h-[44px] min-w-0 flex-1 text-left">
              <div className="truncate font-semibold"><span className="text-gold">{s.name}</span> {s.label}</div>
              <div className="text-xs text-text-muted">{k.auto ? 'Called automatically' : 'Called'} {ago(k.chosenAt)}</div>
            </button>
            {decider && live && (
              <button type="button" disabled={busy} onClick={() => act({ action: 'drop', teamId: myTeamId, tileId: k.tileId }, 'Call dropped.')} aria-label={`Drop call on ${s.name}`} className="min-h-[44px] min-w-[44px] rounded-lg border border-card-border px-2 text-sm text-text-muted hover:text-foreground">Drop</button>
            )}
          </div>
        );
      })}
      {live && free > 0 && (
        <div className="rounded-lg border border-dashed border-[#5a4526] p-2.5 text-sm text-text-muted">
          {free} {free === 1 ? 'call' : 'calls'} left. {decider ? 'Pick a square on the board.' : rules.targeting === 'team' ? 'Suggest a square on the board.' : 'Your captain picks.'}
        </div>
      )}
      {rules.targeting === 'team' && (
        <>
          <div className="text-xs font-bold uppercase tracking-wider text-text-muted">Team suggestions</div>
          {data.suggestions.length === 0 && <p className="text-sm text-text-muted">None yet. Tap a square on the board to suggest it.</p>}
          {data.suggestions.map((g) => {
            const s = sq(g.tileId);
            if (!s) return null;
            return (
              <div key={g.tileId} className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-[#5a4526] bg-brown-dark/50 px-2 py-1">
                <ThingIcon src={s.icon} alt="" size={28} />
                <button type="button" onClick={() => onSelect(g.tileId)} className="min-h-[44px] min-w-0 flex-1 text-left">
                  <div className="truncate font-semibold"><span className="text-gold">{s.name}</span> {s.label}</div>
                  <div className="text-xs text-text-muted">{g.backers} {g.backers === 1 ? 'teammate backs' : 'teammates back'} it{g.mine ? ', you included' : ''}.</div>
                </button>
                {live && !decider && (
                  <button type="button" disabled={busy} onClick={() => act({ action: 'target', teamId: myTeamId, tileId: g.tileId })} className="min-h-[44px] rounded-lg border border-gold/40 px-3 text-sm text-gold">{g.mine ? 'Unback' : 'Back it'}</button>
                )}
                {live && decider && (
                  <>
                    <button type="button" disabled={busy || free <= 0} onClick={() => act({ action: 'call', teamId: myTeamId, tileId: g.tileId }, `Called ${s.name}.`)} className="min-h-[44px] rounded-lg bg-gold px-3 text-sm font-bold text-brown-dark disabled:opacity-50">Call it</button>
                    <button type="button" disabled={busy} onClick={() => act({ action: 'dismiss', teamId: myTeamId, tileId: g.tileId })} className="min-h-[44px] rounded-lg border border-card-border px-3 text-sm text-text-muted">Dismiss</button>
                  </>
                )}
              </div>
            );
          })}
          <p className="text-xs text-text-muted">
            Anyone on the team suggests or backs a square. {decider ? 'You call it.' : 'Your captain calls it.'}
            {rules.autoCallMinutes > 0 && auto && data.nextAuto
              ? ` If a slot is still empty at ${clock(data.nextAuto.at)}, ${auto.name} is called automatically.`
              : rules.autoCallMinutes > 0
                ? ` A slot left empty for ${rules.autoCallMinutes >= 60 && rules.autoCallMinutes % 60 === 0 ? `${rules.autoCallMinutes / 60} ${rules.autoCallMinutes === 60 ? 'hour' : 'hours'}` : `${rules.autoCallMinutes} minutes`} takes the most-backed suggestion.`
                : ''}
          </p>
        </>
      )}
    </Card>
  );
}

/** The power-up squares: finishing one uses it, called or not (lib/gameModes/battleship planTick). */
function PowerUpsCard({ data, onSelect }: { data: State; onSelect: (cell: number) => void }) {
  const rows = data.squares
    .map((sq) => ({ sq, power: data.rules.powerUps[String(sq.tileId)] }))
    .filter((r): r is { sq: Square; power: 'sonar' | 'strike' } => !!r.power);
  const left = (p: 'sonar' | 'strike') => rows.filter((r) => r.power === p && !data.myDone.includes(r.sq.tileId)).length;
  return (
    <Card>
      <SectionTitle>Power-ups</SectionTitle>
      <div className="flex flex-wrap gap-2 text-xs font-bold">
        <span className="rounded-md bg-[#13202a] px-2 py-1 text-[#bfe6f0]">SONAR x{left('sonar')}</span>
        <span className="rounded-md bg-[#2b1d12] px-2 py-1 text-[#f3c79a]">STRIKE x{left('strike')}</span>
      </div>
      <ul className="space-y-1.5">
        {rows.map(({ sq, power }) => {
          const used = data.myDone.includes(sq.tileId);
          return (
            <li key={sq.tileId}>
              <button
                type="button"
                onClick={() => onSelect(sq.cell)}
                className={`flex min-h-[44px] w-full items-center gap-2 rounded-lg border border-[#5a4526] bg-brown-dark/50 px-2 text-left text-sm ${used ? 'opacity-60' : ''}`}
              >
                <ThingIcon src={sq.icon} alt="" size={24} />
                <span className="min-w-0 flex-1 truncate"><span className="font-semibold text-gold">{sq.name}</span> {sq.label}</span>
                <span className={`shrink-0 text-xs font-bold ${power === 'sonar' ? 'text-[#8fd0ea]' : 'text-[#f3c79a]'}`}>{used ? 'Used' : power === 'sonar' ? 'Sonar' : 'Strike'}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-text-muted">
        Finish one of these squares to use it, called or not. Sonar tells you whether a rival ship is in the 3 by 3 around it. Strike also fires at the four squares beside it.
      </p>
    </Card>
  );
}

/** Hits and points from the battle, best first. The scoreboard below adds tile points on top. */
/** More rivals than this and they are picked from a list instead of a tab each. */
const MANY_FLEETS = 8;

/** Each fleet's own line on the event's standings: what is still afloat and what it has scored in battle. */
function fleetLines(teams: TeamRow[]): Record<number, string> {
  const n = (x: number, one: string) => `${x} ${one}${x === 1 ? '' : 's'}`;
  return Object.fromEntries(
    teams.map((t) => [
      t.id,
      [t.afloat != null ? `${t.afloat} of ${n(t.ships, 'ship')} afloat` : '', t.hits != null ? n(t.hits, 'hit') : '', t.bonus != null ? n(t.bonus, 'battle point') : ''].filter(Boolean).join(', '),
    ]),
  );
}

/** The battle's own table, where the event's standings are not on the page (Manage, Edit). */
function StandingsCard({ data }: { data: State }) {
  const { rules } = data;
  const rows = [...data.teams].sort((a, b) => (b.bonus ?? -1) - (a.bonus ?? -1) || (b.hits ?? -1) - (a.hits ?? -1) || a.name.localeCompare(b.name));
  if (!rows.length) return null;
  return (
    <Card>
      <SectionTitle>Standings</SectionTitle>
      <CrowdList rows={rows} noun="fleets" namesOf={(t) => t.name} isMine={(t) => t.id === data.me?.teamId} render={(list) => (
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-text-muted">
            <th className="py-1 font-medium">Fleet</th>
            <th className="py-1 text-right font-medium">Afloat</th>
            <th className="py-1 text-right font-medium">Hits</th>
            <th className="py-1 text-right font-medium">Points</th>
          </tr>
        </thead>
        <tbody>
          {list.map((t) => {
            const me = t.id === data.me?.teamId;
            return (
              <tr key={t.id} className="border-t border-card-border/60">
                <td className="py-1.5 pr-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: t.color }} />
                    <span className={`truncate ${me ? 'font-semibold text-gold' : ''}`}>{t.name}{me ? ' (you)' : ''}</span>
                  </span>
                </td>
                <td className="py-1.5 text-right text-text-muted">{t.afloat != null ? `${t.afloat} of ${t.ships}` : 'Hidden'}</td>
                <td className="py-1.5 text-right">{t.hits ?? 'Hidden'}</td>
                <td className="py-1.5 text-right font-bold">{t.bonus ?? 'Hidden'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      )} />
      <p className="text-xs text-text-muted">
        {rules.hitPoints} {rules.hitPoints === 1 ? 'point' : 'points'} per square hit, +{rules.sinkPoints} per ship sunk.
        {rules.endWhenSunk ? ' Sink every rival fleet to end it early.' : ''} The scoreboard adds tile points to these.
      </p>
    </Card>
  );
}

/** A square's popup: over the page, Escape or the backdrop closes it. A bottom sheet on a phone. */
function SquarePopup({ onClose, title, children }: { onClose: () => void; title: string; children: ReactNode }) {
  const ref = useModalA11y<HTMLDivElement>({ onClose });
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center" onClick={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="relative w-full max-w-xl rounded-xl border border-card-border bg-card-bg p-5 pr-12 shadow-2xl focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-1 top-1 flex h-11 w-11 items-center justify-center rounded-lg text-xl text-text-muted hover:text-foreground"
        >
          ×
        </button>
        {children}
      </div>
    </div>
  );
}

const FEED_TAG: Record<string, { label: string; cls: string }> = {
  shot: { label: 'Shot', cls: 'border-current/40 text-[#f3c79a]' },
  sunk: { label: 'Sunk', cls: 'border-current/40 text-[#ff9a85]' },
  'fleet-out': { label: 'Fleet out', cls: 'border-current/40 text-[#ff9a85]' },
  repair: { label: 'Fixed', cls: 'border-current/40 text-[#d7b27a]' },
  sonar: { label: 'Sonar', cls: 'border-current/40 text-[#8fd0ea]' },
  call: { label: 'Call', cls: 'border-current/40 text-gold' },
  fleet: { label: 'Fleet', cls: 'border-current/40 text-gold' },
};

function Feed({ data }: { data: State }) {
  return (
    <Card>
      <SectionTitle>Shot feed</SectionTitle>
      {data.feed.length === 0 ? (
        <p className="text-sm text-text-muted">No shots yet. The first called tile someone finishes opens fire.</p>
      ) : (
        <FeedList
          compact
          lines={data.feed.map((l) => ({ key: l.id, tag: FEED_TAG[l.kind] ?? { label: l.kind, cls: 'border-card-border text-text-muted' }, text: l.text, when: ago(l.at) }))}
        />
      )}
    </Card>
  );
}
