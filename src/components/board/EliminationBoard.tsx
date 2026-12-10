'use client';

// The elimination board (rules.elimination, lib/gameModes/elimination): the rounds, this round's
// tiles, the round standings with the red cut line, the shrinking pool, the knocked-out teams, the
// draft when one is open, the feed, and staff's hold and undo. Above the normal scoreboard.
//
// Everything comes from GET /api/events/:id/elimination, which already left out what this viewer may
// not see (later rounds' tiles, rival points behind the standings curtain).

import { useTileNavBoard } from '@/hooks/useTileNav';
import { useCallback, useEffect, useState } from 'react';

import ThingIcon from '@/components/ThingIcon';
import { clanFetch } from '@/lib/clanFetch';
import { openBoardTile } from '@/hooks/useUrlTile';
import { formatCountdown } from '@/lib/eventTime';
import { ordinal, outWords } from '@/lib/gameModes/elimination';
import type { EliminationView } from '@/lib/gameModes/eliminationDb';

const POLL_MS = 30_000;

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function clock(ms: number): string {
  if (ms <= 0) return '00:00:00';
  const s = Math.floor(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return h >= 48 ? formatCountdown(ms) : `${pad(h)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

function when(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

function SectionTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <div className="flex items-center gap-2">
        <div className="w-1 h-5 bg-gold rounded" />
        <h3 className="font-semibold text-foreground">{children}</h3>
      </div>
      {aside && <span className="text-xs text-text-muted">{aside}</span>}
    </div>
  );
}

export default function EliminationBoard({ eventId }: { eventId: number }) {
  const [view, setView] = useState<EliminationView | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [skew, setSkew] = useState(0);

  const load = useCallback(async () => {
    try {
      const r = await clanFetch(`/api/events/${eventId}/elimination`, { cache: 'no-store' });
      if (!r.ok) {
        setFailed(true);
        return;
      }
      const v = (await r.json()) as EliminationView;
      setSkew(v.nowMs - Date.now());
      setView(v);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [eventId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the board's own state, fetched on mount
    void load();
  }, [load]);

  // Poll while the event runs; pause while the tab is hidden and catch up when it comes back.
  const running = view != null && view.phase !== 'ended';
  useEffect(() => {
    if (!running) return;
    let id: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (id == null) id = setInterval(() => void load(), POLL_MS);
    };
    const stop = () => {
      if (id != null) clearInterval(id);
      id = null;
    };
    const onVis = () => {
      if (document.hidden) stop();
      else {
        void load();
        start();
      }
    };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [running, load]);

  const now = useNow(running) + skew;

  // When the cut lands, fetch the new round straight away.
  const cutAt = view?.cutAtMs ?? null;
  useEffect(() => {
    if (cutAt == null) return;
    const wait = cutAt - (Date.now() + skew) + 65_000;
    if (wait <= 0 || wait > 2 ** 31 - 1) return;
    const id = setTimeout(() => void load(), wait);
    return () => clearTimeout(id);
  }, [cutAt, skew, load]);

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action + (extra.participantId ?? ''));
    setNote(null);
    try {
      const r = await clanFetch(`/api/events/${eventId}/elimination`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      });
      const d = await r.json().catch(() => ({}));
      setNote(r.ok ? (d.message ? { ok: true, text: d.message } : null) : { ok: false, text: d.error || 'That did not work. Try again.' });
      await load();
    } finally {
      setBusy(null);
    }
  }

  // The tile dialog's Left / Right walk this round's board.
  const nav = useTileNavBoard(view ? view.tiles.map((t) => t.id) : []);

  if (!view) {
    return failed ? null : (
      <section className="mb-6 rounded-xl border border-card-border bg-card-bg p-5 text-sm text-text-muted">Loading the rounds…</section>
    );
  }

  const v = view;
  const live = v.phase === 'live';
  const ended = v.phase === 'ended';
  const afterFinal = live && v.current > v.roundTotal;
  const roundNow = live && !afterFinal ? v.current : 0;
  const isFinal = roundNow === v.roundTotal;
  const left = v.cutAtMs != null ? v.cutAtMs - now : 0;
  const thisRound = v.rounds.find((r) => r.n === roundNow) ?? null;
  const fuse = thisRound ? Math.max(0, Math.min(1, (thisRound.endMs - now) / Math.max(1, thisRound.endMs - thisRound.startMs))) : 0;
  const lastMinutes = live && !afterFinal && v.cutAtMs != null && left > 0 && left < 15 * 60_000;

  // The bubble: the last safe team and the first one below the line.
  const safeCount = v.standings.length - v.outThisRound;
  const lastSafe = !v.standingsHidden && v.outThisRound > 0 && !isFinal ? v.standings[safeCount - 1] ?? null : null;
  const firstOut = !v.standingsHidden && v.outThisRound > 0 && !isFinal ? v.standings[safeCount] ?? null : null;
  const bubbleGap = lastSafe && firstOut ? (lastSafe.points ?? 0) - (firstOut.points ?? 0) : null;

  // A cut in the last 15 minutes gets its moment.
  const lastCut = v.feed.find((f) => f.kind === 'cut');
  const freshCut = lastCut && now - Date.parse(lastCut.at) < 15 * 60_000 && now - Date.parse(lastCut.at) >= 0 ? lastCut : null;

  const hiddenIn = (n: number) => v.pool.filter((p) => p.round === n && p.state === 'hidden').length;
  const outIn = (n: number) => v.knockedOut.filter((t) => t.round === n);
  const teamsLeft = v.standings.length;

  const title = ended
    ? 'Final placings'
    : afterFinal
      ? 'The final is over'
      : live
        ? (isFinal ? 'The final' : `Round ${roundNow} of ${v.roundTotal}`)
        : 'Before the start';
  const sub = ended
    ? `${v.final?.[0]?.name ?? 'The winner'} is the last team standing.`
    : afterFinal
      ? 'The results land at the next check, any minute now.'
      : live
        ? isFinal
          ? `${teamsLeft} teams left. Top team when the clock hits zero wins it all.`
          : `${teamsLeft} teams left. ${v.outThisRound === 1 ? 'One goes' : `${v.outThisRound} go`} out when the clock hits zero.`
        : `${v.plan.sentence}. ${v.plan.roundLabel} a round.`;

  return (
    <section {...nav} className="mb-6 space-y-4" aria-labelledby="elimination-title">
      <style>{`
        @keyframes elim-danger{0%,100%{background-color:rgba(183,68,44,.10)}50%{background-color:rgba(183,68,44,.26)}}
        .elim-danger{animation:elim-danger 1.8s ease-in-out infinite}
        @keyframes elim-tick{0%,100%{opacity:1}50%{opacity:.55}}
        .elim-tick{animation:elim-tick 1s steps(2) infinite}
        @keyframes elim-alarm{0%,100%{box-shadow:0 0 0 1px rgba(183,68,44,.6),0 0 0 0 rgba(255,90,60,0)}50%{box-shadow:0 0 0 1px rgba(255,120,90,.9),0 0 32px 4px rgba(255,90,60,.28)}}
        .elim-alarm{animation:elim-alarm 1.2s ease-in-out infinite}
        @keyframes elim-spark{0%,100%{opacity:1;transform:translate(50%,-50%) scale(1)}50%{opacity:.6;transform:translate(50%,-50%) scale(1.5)}}
        .elim-spark{animation:elim-spark .5s ease-in-out infinite}
        @keyframes elim-slam{0%{transform:scale(1.25);opacity:0}60%{transform:scale(.97);opacity:1}100%{transform:scale(1)}}
        .elim-slam{animation:elim-slam .5s cubic-bezier(.2,.8,.3,1.2) both}
        @keyframes elim-sweep{from{background-position:-200% 0}to{background-position:200% 0}}
        .elim-sweep{background-image:linear-gradient(100deg,transparent 30%,rgba(255,211,92,.10) 50%,transparent 70%);background-size:200% 100%;animation:elim-sweep 3.5s linear infinite}
        @media (prefers-reduced-motion:reduce){.elim-danger,.elim-tick,.elim-alarm,.elim-spark,.elim-slam,.elim-sweep{animation:none}}
      `}</style>

      {/* The banner: where we are, how many are left, and the clock to the cut. */}
      <div className={`relative overflow-hidden rounded-xl border bg-card-bg p-4 sm:p-5 ${lastMinutes ? 'elim-alarm border-[#b7442c]' : 'border-card-border'}`}>
        {live && !afterFinal && <div aria-hidden className="elim-sweep pointer-events-none absolute inset-0" />}
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2">
              <div className="h-5 w-1 rounded bg-gold" />
              <span className="text-xs font-semibold uppercase tracking-widest text-text-muted">
                Elimination, {v.teamCount} teams{live && !afterFinal ? `, ${teamsLeft} left` : ''}
              </span>
            </div>
            <h2 id="elimination-title" className="text-2xl font-extrabold text-foreground sm:text-3xl">{title}</h2>
            <p className="text-sm text-text-muted">{sub}</p>
            {live && !afterFinal && <p className="text-sm text-gold">{v.howTo}</p>}
          </div>
          {live && !afterFinal && v.cutAtMs != null && (
            <div className="w-full rounded-xl border border-[#b7442c] bg-brown-dark/80 px-4 py-3 sm:w-auto sm:min-w-[15rem]">
              <div className="text-xs text-text-muted">{isFinal ? 'The final ends in' : `Round ${roundNow} cut in`}</div>
              <div className={`font-mono text-3xl font-extrabold tabular-nums text-[#ff9a85] sm:text-4xl ${left < 3_600_000 ? 'elim-tick' : ''}`}>{clock(left)}</div>
              <div className="relative mt-2 h-1.5 rounded-full bg-[#2a221b]" aria-hidden>
                <div className="h-full rounded-full bg-gradient-to-r from-[#b7442c] to-[#ffb35c]" style={{ width: `${fuse * 100}%` }} />
                <span className="elim-spark absolute top-1/2 h-2.5 w-2.5 rounded-full bg-[#ffd35c] shadow-[0_0_10px_3px_rgba(255,180,80,.7)]" style={{ right: `${100 - fuse * 100}%` }} />
              </div>
              <div className="mt-1.5 text-xs font-semibold text-[#ff9a85]">{isFinal ? 'Top team wins' : outWords(v.outThisRound)}</div>
            </div>
          )}
        </div>

        {/* The bubble. */}
        {live && !afterFinal && lastSafe && firstOut && (
          <div className="relative mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-[#b7442c]/60 bg-[#b7442c]/10 px-3 py-2 text-sm">
            <span className="text-xs font-bold uppercase tracking-wide text-[#ff9a85]">On the bubble</span>
            <span className="text-foreground">
              <strong style={{ color: firstOut.color }}>{firstOut.name}</strong>
              {bubbleGap === 0
                ? <> are level with <strong style={{ color: lastSafe.color }}>{lastSafe.name}</strong>. The next tile decides it.</>
                : <> are {bubbleGap} {bubbleGap === 1 ? 'point' : 'points'} behind <strong style={{ color: lastSafe.color }}>{lastSafe.name}</strong>. One tile could flip it.</>}
            </span>
            {v.myLine && !isFinal && (
              <span className={`ml-auto text-xs font-semibold ${v.myLine.danger ? 'text-[#ff9a85]' : 'text-accent-green-light'}`}>
                {v.myLine.danger ? (v.myLine.gap === 0 ? "You're below the line on ties." : `You're below the line, ${v.myLine.gap} behind.`) : v.myLine.gap === 0 ? "You're safe, but only on ties." : `You're safe by ${v.myLine.gap}.`}
              </span>
            )}
          </div>
        )}

        {/* The rounds. */}
        <ol className="relative mt-4 grid grid-cols-1 gap-2 sm:[grid-template-columns:var(--elim-cols)]" style={{ ['--elim-cols' as string]: `repeat(${Math.max(1, v.rounds.length)}, minmax(0, 1fr))` }}>
          {v.rounds.map((r) => {
            const isNow = r.status === 'now' && live && !afterFinal;
            const done = r.status === 'done' || afterFinal || ended;
            const gone = outIn(r.n);
            const waitMs = r.startMs - now;
            const locked = !done && !isNow;
            return (
              <li
                key={r.n}
                aria-current={isNow ? 'step' : undefined}
                className={`relative min-w-0 rounded-lg border px-3 py-2 ${isNow ? 'border-gold bg-gold/10' : done ? 'border-card-border bg-brown-dark/60' : 'border-dashed border-card-border bg-brown-dark/40'}`}
              >
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <strong className={isNow ? 'text-gold' : done ? 'text-text-muted' : 'text-foreground'}>{r.final ? 'Final' : `Round ${r.n}`}</strong>
                  {v.startMs != null && <span className="truncate text-text-muted">{when(r.startMs)}</span>}
                </div>
                <div className={`text-sm font-semibold ${done ? 'text-text-muted' : 'text-foreground'}`}>{r.final ? `Final ${r.teams}` : `${r.teams} teams`}</div>
                {done && gone.length > 0 ? (
                  <div className="truncate text-xs text-[#ff9a85]">
                    <span className="line-through decoration-[#ff9a85]/70">{gone.map((t) => t.name).join(', ')}</span> out
                  </div>
                ) : isNow ? (
                  <div className="text-xs font-semibold text-[#ff9a85]">{r.final ? 'Winner takes it' : outWords(r.out)}</div>
                ) : locked ? (
                  <div className="text-xs text-text-muted">
                    {hiddenIn(r.n) > 0 ? `${hiddenIn(r.n)} tiles, sealed` : 'Sealed'}{waitMs > 0 ? `, opens in ${formatCountdown(waitMs)}` : ''}
                  </div>
                ) : (
                  <div className="text-xs text-text-muted">{r.final ? 'Winner decided' : 'Done'}</div>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      {/* A fresh knockout gets its moment. */}
      {freshCut && (
        <div className="elim-slam rounded-xl border border-[#b7442c] bg-[#b7442c]/15 px-4 py-3">
          <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#ff9a85]">Knocked out</div>
          <div className="text-lg font-bold text-foreground">{freshCut.text}</div>
        </div>
      )}

      {/* Knocked out? You keep playing. */}
      {v.viewer.out && !ended && (
        <div className="rounded-xl border border-gold/40 bg-gold/10 p-4">
          <p className="font-semibold text-gold">Knocked out? You keep playing.</p>
          <p className="mt-1 text-sm text-foreground/85">
            {v.viewer.out.fromTeam} went out in round {v.viewer.out.round}.{' '}
            {v.viewer.out.joinedTeam
              ? `You joined ${v.viewer.out.joinedTeam}.`
              : v.knockedOutMode === 'draft' && v.draft
                ? 'Captains are picking players now. Anyone unpicked joins one of the lowest teams when the draft closes.'
                : v.knockedOutMode === 'sit-out'
                  ? 'Your team sits the rest out. Cheer on the rest from here.'
                  : 'You join one of the lowest teams shortly.'}
          </p>
        </div>
      )}

      {note && <p className={`text-sm ${note.ok ? 'text-accent-green-light' : 'text-red-400'}`}>{note.text}</p>}

      {/* The draft. */}
      {v.draft && <DraftPanel v={v} now={now} busy={busy} act={act} />}

      {/* Final placings: a podium, then the rest in the order they fell. */}
      {ended && v.final && (
        <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
          <SectionTitle>Last team standing</SectionTitle>
          <ol className="space-y-1.5">
            {[...v.final.map((t) => ({ ...t, note: 'reached the final' })), ...v.knockedOut.map((t) => ({ ...t, note: `out in round ${t.round}` }))].map((t, i) => (
              <li key={t.teamId} className={`flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2 ${i === 0 ? 'elim-slam border-gold bg-gold/10' : 'border-card-border bg-brown-dark'}`}>
                <span className={`w-10 text-sm tabular-nums ${i === 0 ? 'font-bold text-gold' : 'text-text-muted'}`}>{ordinal(i + 1)}</span>
                <span aria-hidden className="h-3 w-3 shrink-0 rounded-full" style={{ background: t.color }} />
                <span className={`flex-1 truncate ${i === 0 ? 'text-base font-bold text-gold' : 'text-sm text-foreground'}`}>{t.name}</span>
                <span className="text-xs text-text-muted">{i === 0 ? 'Winner' : t.note}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {live && !afterFinal && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          {/* This round's tiles. */}
          <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
            <SectionTitle aside={`${v.tiles.length} ${v.tiles.length === 1 ? 'tile' : 'tiles'}, points reset each round`}>{isFinal ? 'The final’s board' : 'This round’s board'}</SectionTitle>
            {v.tiles.length === 0 ? (
              <p className="text-sm text-text-muted">No tiles open this round. Event points decide ties.</p>
            ) : (
              <ul className="space-y-2">
                {v.tiles.map((t) => {
                  const pct = t.teamsDone != null && teamsLeft > 0 ? Math.round((t.teamsDone / teamsLeft) * 100) : null;
                  return (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => openBoardTile(t.id)}
                        className={`flex min-h-14 w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors hover:border-gold/60 ${t.mineDone ? 'border-accent-green-light/40 bg-accent-green-light/5' : 'border-card-border bg-brown-dark'}`}
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#141010] ring-1 ring-card-border">
                          <ThingIcon src={t.icon} alt="" size={30} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-foreground">{t.label}</span>
                          <span className="block text-xs text-text-muted">
                            {t.mineDone ? 'Your team has it.' : v.viewer.teamId != null ? 'Not done yet.' : 'Open.'}
                            {t.teamsDone != null ? ` ${t.teamsDone} of ${teamsLeft} teams have it.` : ''}
                          </span>
                        </span>
                        {pct != null && (
                          <span className="hidden h-2 w-24 overflow-hidden rounded-full bg-[#2a221b] sm:block" aria-hidden>
                            <span className="block h-full rounded-full bg-gold" style={{ width: `${pct}%` }} />
                          </span>
                        )}
                        <strong className="w-10 text-right text-sm tabular-nums text-gold">+{t.points}</strong>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="text-xs text-text-muted">Tap a tile for its details and to send proof.</p>
          </div>

          {/* Round standings with the cut line. */}
          <Standings v={v} />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* The shrinking pool. */}
        {(live || ended) && v.pool.some((t) => t.state !== 'spare') && (
          <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
            <SectionTitle aside={`${v.pool.filter((t) => t.state === 'gone').length} gone, ${v.pool.filter((t) => t.state === 'hidden').length} sealed`}>The board shrinks</SectionTitle>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-1.5">
              {v.pool
                .filter((t) => t.state !== 'spare')
                .map((t, i) => (
                  <div
                    key={i}
                    title={t.label ?? (t.round ? `Sealed until round ${t.round}` : 'Sealed')}
                    className={`relative flex aspect-square min-h-11 items-center justify-center rounded-md border ${
                      t.state === 'live' ? 'border-gold bg-gold/10' : t.state === 'gone' ? 'border-card-border bg-brown-dark opacity-40' : 'border-dashed border-card-border bg-brown-dark/50'
                    }`}
                  >
                    {t.state === 'hidden' ? (
                      <span className="flex flex-col items-center text-[10px] leading-tight text-text-muted">
                        <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5 fill-current opacity-70"><path d="M5 7V5a3 3 0 0 1 6 0v2h1v7H4V7zm1.5 0h3V5a1.5 1.5 0 0 0-3 0z" /></svg>
                        {t.round === v.roundTotal ? 'Final' : t.round ? `R${t.round}` : ''}
                      </span>
                    ) : (
                      <>
                        <ThingIcon src={t.icon} alt={t.label ?? ''} size={28} />
                        {t.state === 'gone' && <span aria-hidden className="absolute left-1 right-1 top-1/2 h-0.5 -rotate-[20deg] bg-[#b7442c]" />}
                      </>
                    )}
                  </div>
                ))}
            </div>
            <p className="text-xs text-text-muted">Each round opens a few tiles and closes them at the cut. The hardest come first, so later rounds are short and frantic. Struck tiles are gone; sealed ones open in their round.</p>
          </div>
        )}

        {/* Knocked-out teams. */}
        {!ended && v.knockedOut.length > 0 && (
          <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
            <SectionTitle aside={`${v.knockedOut.length} of ${v.teamCount} teams`}>Knocked out</SectionTitle>
            <ul className="space-y-1.5">
              {v.knockedOut.map((t) => (
                <li key={t.teamId} className="flex min-h-11 items-center gap-3 rounded-lg border border-card-border bg-brown-dark/60 px-3 py-2">
                  <span aria-hidden className="h-3 w-3 shrink-0 rounded-full opacity-50 grayscale" style={{ background: t.color }} />
                  <span className="flex-1 truncate text-sm text-text-muted line-through decoration-[#b7442c]">{t.name}</span>
                  <span className="text-xs text-[#ff9a85]">Out in round {t.round}, {ordinal(t.place)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Staff controls. */}
      {v.staff && (live || v.staff.undo) && (
        <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-2">
          <SectionTitle aside="Staff only">Cut controls</SectionTitle>
          <div className="flex flex-wrap gap-2">
            {v.staff.canHold && (
              <button
                type="button"
                disabled={busy != null}
                onClick={() => void act('hold')}
                className="min-h-11 rounded-lg border border-gold/40 bg-gold/10 px-4 text-sm font-medium text-gold hover:bg-gold/20 disabled:opacity-50"
              >
                Hold the cut {v.staff.holdMinutes} minutes
              </button>
            )}
            {v.staff.undo && (
              <button
                type="button"
                disabled={busy != null}
                onClick={() => void act('undo')}
                className="min-h-11 rounded-lg border border-red-500/40 bg-red-500/10 px-4 text-sm font-medium text-red-300 hover:bg-red-500/20 disabled:opacity-50"
              >
                Undo the round {v.staff.undo.round} cut
              </button>
            )}
          </div>
          <p className="text-xs text-text-muted">
            {v.staff.undo
              ? `Brings back ${v.staff.undo.teams.join(', ')} and moves their players home. Works until ${new Date(v.staff.undo.untilMs).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}.`
              : 'A hold pushes this cut and every later round back. Undo works for a short while after each cut.'}
          </p>
        </div>
      )}

      {/* The feed. */}
      {v.feed.length > 0 && (
        <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-2">
          <SectionTitle>What happened</SectionTitle>
          <ul className="space-y-1.5">
            {v.feed.slice(0, 12).map((f) => {
              const tag = FEED_TAG[f.kind] ?? null;
              return (
                <li key={f.id} className="flex gap-3 text-sm">
                  <span className="w-14 shrink-0 pt-0.5 text-[11px] tabular-nums text-text-muted">
                    {new Date(f.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <span className="text-foreground/85">
                    {tag && <strong className={`mr-1.5 ${tag.cls}`}>{tag.word}</strong>}
                    {f.text}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

const FEED_TAG: Record<string, { word: string; cls: string }> = {
  cut: { word: 'OUT', cls: 'text-[#ff9a85]' },
  'cut-undone': { word: 'BACK', cls: 'text-accent-green-light' },
  round: { word: 'ROUND', cls: 'text-gold' },
  move: { word: 'MOVE', cls: 'text-[#8fd0ea]' },
  draft: { word: 'DRAFT', cls: 'text-[#8fd0ea]' },
  hold: { word: 'HOLD', cls: 'text-gold' },
};

function Standings({ v }: { v: EliminationView }) {
  const isFinal = v.current === v.roundTotal;
  const safe = v.standings.length - v.outThisRound;
  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
      <SectionTitle aside={isFinal ? 'Top team wins' : v.outThisRound ? `Bottom ${v.outThisRound} ${v.outThisRound === 1 ? 'goes' : 'go'} out` : 'Nobody goes out'}>
        {isFinal ? 'Final standings' : 'Round standings'}
      </SectionTitle>
      {v.myLine && (
        <p className={`text-sm font-medium ${v.myLine.danger ? 'text-red-300' : 'text-foreground'}`}>
          {isFinal
            ? `You're ${ordinal(v.myLine.place)}.`
            : v.myLine.danger
              ? `You're ${ordinal(v.myLine.place)}, ${outWords(v.myLine.out)}, ${v.myLine.gap === 0 ? 'level on points' : `${v.myLine.gap} behind`}.`
              : v.myLine.out
                ? v.myLine.gap === 0 ? `You're ${ordinal(v.myLine.place)}, level with the line. Ties go to event points.` : `You're ${ordinal(v.myLine.place)}, ${v.myLine.gap} clear of the line.`
                : `You're ${ordinal(v.myLine.place)}.`}
        </p>
      )}
      {v.standingsHidden && <p className="text-xs text-text-muted">The standings are hidden for now. You can see your own team&apos;s points.</p>}
      <ol className="space-y-1">
        {v.standings.map((t, i) => (
          <li key={t.teamId}>
            {!v.standingsHidden && v.outThisRound > 0 && i === safe && (
              <div className="my-1.5 flex items-center gap-2" aria-label="The cut line">
                <span className="h-px flex-1 bg-red-500/70" />
                <span className="text-[10px] uppercase tracking-wide text-red-300">out below</span>
                <span className="h-px flex-1 bg-red-500/70" />
              </div>
            )}
            <div
              className={`flex min-h-11 items-center gap-3 rounded-lg border px-3 py-1.5 ${t.danger ? 'elim-danger border-red-500/50' : 'border-card-border bg-brown-dark'} ${t.mine ? 'ring-1 ring-gold/60' : ''}`}
            >
              <span className={`w-6 text-sm tabular-nums ${t.danger ? 'text-red-300' : 'text-text-muted'}`}>{t.place ?? ''}</span>
              <span aria-hidden className="h-3 w-3 shrink-0 rounded-full" style={{ background: t.color }} />
              <div className="min-w-0 flex-1">
                <div className={`truncate text-sm ${t.mine ? 'font-semibold text-gold' : 'text-foreground'}`}>{t.name}</div>
                <div className="text-[11px] text-text-muted">{t.players} {t.players === 1 ? 'player' : 'players'}</div>
              </div>
              <span className="text-sm font-semibold tabular-nums text-foreground">{t.points ?? ''}</span>
            </div>
          </li>
        ))}
      </ol>
      {!isFinal && <p className="text-[11px] text-text-muted">Below the red line when the clock hits zero: knocked out. Ties go to event points, then to whoever got there first.</p>}
    </div>
  );
}

function DraftPanel({ v, now, busy, act }: { v: EliminationView; now: number; busy: string | null; act: (a: string, extra?: Record<string, unknown>) => Promise<void> }) {
  const d = v.draft!;
  const myTeam = v.viewer.teamId;
  const canBack = myTeam != null && v.viewer.member && d.slots.some((s) => s.teamId === myTeam);
  const canPick = canBack && v.viewer.decider && d.myFree > 0;
  return (
    <div className="rounded-xl border border-gold/40 bg-card-bg p-4 space-y-3">
      <SectionTitle aside={`closes in ${formatCountdown(d.endsAtMs - now)}`}>Draft: knocked out in round {d.round}</SectionTitle>
      <p className="text-sm text-foreground/85">
        {d.players.length} {d.players.length === 1 ? 'player is' : 'players are'} up. The lowest teams get the most picks.
        {canPick ? ` You have ${d.myFree} ${d.myFree === 1 ? 'pick' : 'picks'} left.` : canBack ? ' Back the players you want; your captain picks.' : ''}
      </p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {d.players.map((p) => (
          <li key={p.participantId} className="flex items-center gap-3 rounded-lg border border-card-border bg-brown-dark px-3 py-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-card-border text-sm font-semibold text-foreground">{p.name.slice(0, 1).toUpperCase()}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm text-foreground">{p.name}</div>
              <div className="text-[11px] text-text-muted">
                from {p.fromTeam}
                {p.backers ? `, ${p.backers} ${p.backers === 1 ? 'teammate backs' : 'teammates back'} them` : ''}
              </div>
            </div>
            {canPick ? (
              <button
                type="button"
                disabled={busy != null}
                onClick={() => void act('pick', { teamId: myTeam, participantId: p.participantId })}
                className="min-h-11 rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark hover:brightness-110 disabled:opacity-50"
              >
                Pick
              </button>
            ) : canBack ? (
              <button
                type="button"
                disabled={busy != null}
                aria-pressed={p.mine}
                onClick={() => void act('back', { teamId: myTeam, participantId: p.participantId })}
                className={`min-h-11 rounded-lg border px-4 text-sm font-medium disabled:opacity-50 ${p.mine ? 'border-gold bg-gold/20 text-gold' : 'border-gold/40 text-gold hover:bg-gold/10'}`}
              >
                {p.mine ? 'Backed' : 'Back'}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 text-[11px] text-text-muted">
        {d.slots.map((s) => (
          <span key={s.teamId} className={`rounded-full border px-2 py-0.5 ${s.teamId === myTeam ? 'border-gold/60 text-gold' : 'border-card-border'}`}>
            {s.name}: {s.free} of {s.total} left
          </span>
        ))}
      </div>
      <p className="text-[11px] text-text-muted">When the draft closes, anyone unpicked joins the lowest teams, most-backed first. Nobody sits it out.</p>
    </div>
  );
}
