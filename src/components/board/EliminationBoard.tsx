'use client';

// The elimination board (rules.elimination, lib/gameModes/elimination), laid out like the approved
// mockup: a banner with the round clock and the round strip, then three columns. One: this round's
// tiles and the shrinking pool. Two: the round standings with the red cut line (before the start,
// who's in). Three: where knocked-out players go (the draft when one is open) and how it plays.
// Staff get the next cut as it stands, with hold and undo, under the banner. Above the scoreboard.
//
// Everything comes from GET /api/events/:id/elimination, which already left out what this viewer may
// not see (later rounds' tiles, rival points behind the standings curtain).

import { useTileNavBoard } from '@/hooks/useTileNav';
import { useCallback, useEffect, useState } from 'react';

import ThingIcon from '@/components/ThingIcon';
import { clanFetch } from '@/lib/clanFetch';
import { openBoardTile } from '@/hooks/useUrlTile';
import { formatCountdown } from '@/lib/eventTime';
import { eliminationRuleLines, joinNames, ordinal, outWords, playersWord, roundLengthLabel } from '@/lib/gameModes/elimination';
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
  const setup = v.phase === 'setup';
  const afterFinal = live && v.current > v.roundTotal;
  const playing = live && !afterFinal;
  const roundNow = playing ? v.current : 0;
  const isFinal = roundNow === v.roundTotal;
  const left = v.cutAtMs != null ? v.cutAtMs - now : 0;
  const thisRound = v.rounds.find((r) => r.n === roundNow) ?? null;
  const fuse = thisRound ? Math.max(0, Math.min(1, (thisRound.endMs - now) / Math.max(1, thisRound.endMs - thisRound.startMs))) : 0;
  const lastMinutes = playing && v.cutAtMs != null && left > 0 && left < 15 * 60_000;
  const toStart = setup && v.startMs != null ? v.startMs - now : null;
  const { one, many } = v.noun;
  const One = one.charAt(0).toUpperCase() + one.slice(1);

  // The bubble: the last safe team and the first one below the line.
  const safeCount = v.standings.length - v.outThisRound;
  const lastSafe = playing && !v.standingsHidden && v.outThisRound > 0 && !isFinal ? v.standings[safeCount - 1] ?? null : null;
  const firstOut = playing && !v.standingsHidden && v.outThisRound > 0 && !isFinal ? v.standings[safeCount] ?? null : null;
  const bubbleGap = lastSafe && firstOut ? (lastSafe.points ?? 0) - (firstOut.points ?? 0) : null;

  // A cut in the last 15 minutes gets its moment.
  const lastCut = v.feed.find((f) => f.kind === 'cut');
  const freshCut = lastCut && now - Date.parse(lastCut.at) < 15 * 60_000 && now - Date.parse(lastCut.at) >= 0 ? lastCut : null;

  const teamsLeft = v.standings.length;
  const lengthMs = v.rounds.length ? v.rounds[v.rounds.length - 1].endMs - v.rounds[0].startMs : 0;
  const perTeam = v.teamCount > 0 && v.playerCount > 0 ? Math.round(v.playerCount / v.teamCount) : 0;

  const kicker = [
    `Elimination, ${v.teamCount} ${v.teamCount === 1 ? one : many}`,
    v.playerCount > 0 ? `${v.playerCount} ${v.playerCount === 1 ? 'player' : 'players'}` : null,
    playing ? `${teamsLeft} left` : null,
  ]
    .filter(Boolean)
    .join(', ');
  const title = ended ? `Last ${one} standing: ${v.final?.[0]?.name ?? 'the winner'}` : `Last ${One} Standing`;
  const sub = ended
    ? `${v.final?.[0]?.name ?? 'The winner'} outlasted ${v.teamCount - 1} other ${v.teamCount - 1 === 1 ? one : many}. Placings follow the order they went out.`
    : afterFinal
      ? 'The final is over. The results land at the next check, any minute now.'
      : v.teamCount < 2
        ? `Needs at least 2 ${many} before it can start.`
        : `${perTeam > 1 && one === 'team' ? `Teams of about ${perTeam}. ` : ''}${v.teamCount} ${many} down to 1 over ${roundLengthLabel(lengthMs)}, ${v.plan.roundLabel} a round.`;

  const ruleLines = eliminationRuleLines({
    noun: one,
    teamCount: v.teamCount,
    cuts: v.plan.cuts,
    roundLabel: v.plan.roundLabel,
    tilesPerRound: v.rules.tilesPerRound,
    knockedOut: v.knockedOutMode,
    draftMinutes: v.rules.draftMinutes,
    undoMinutes: v.rules.undoMinutes,
  });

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

      {/* The banner: what this is, how it runs, and the clock. */}
      <div className={`relative overflow-hidden rounded-xl border bg-card-bg p-4 sm:p-5 ${lastMinutes ? 'elim-alarm border-[#b7442c]' : 'border-card-border'}`}>
        {playing && <div aria-hidden className="elim-sweep pointer-events-none absolute inset-0" />}
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2">
              <div className="h-5 w-1 rounded bg-gold" />
              <span className="text-xs font-semibold uppercase tracking-widest text-text-muted">{kicker}</span>
            </div>
            <h2 id="elimination-title" className="text-2xl font-extrabold text-foreground sm:text-3xl">{title}</h2>
            <p className="text-sm text-text-muted">{sub}</p>
            {!ended && <p className="text-sm font-medium text-gold">{howToLine(v)}</p>}
          </div>
          {playing && v.cutAtMs != null && (
            <div className="w-full rounded-xl border border-[#b7442c] bg-brown-dark/80 px-4 py-3 sm:w-auto sm:min-w-[15rem]">
              <div className="text-xs text-text-muted">{isFinal ? 'The final ends in' : `Round ${roundNow} ends in`}</div>
              <div className="elim-tick font-mono text-3xl font-extrabold tabular-nums text-[#ff9a85] sm:text-4xl">{clock(left)}</div>
              <div className="relative mt-2 h-1.5 rounded-full bg-[#2a221b]" aria-hidden>
                <div className="h-full rounded-full bg-gradient-to-r from-[#b7442c] to-[#ffb35c]" style={{ width: `${fuse * 100}%` }} />
                <span className="elim-spark absolute top-1/2 h-2.5 w-2.5 rounded-full bg-[#ffd35c] shadow-[0_0_10px_3px_rgba(255,180,80,.7)]" style={{ right: `${100 - fuse * 100}%` }} />
              </div>
              <div className="mt-1.5 text-xs font-semibold text-[#ff9a85]">{isFinal ? `Top ${one} wins` : v.outThisRound ? `Bottom ${v.outThisRound} ${v.outThisRound === 1 ? 'goes' : 'go'} out` : 'Nobody goes out'}</div>
            </div>
          )}
          {setup && (
            <div className="w-full rounded-xl border border-gold/50 bg-brown-dark/80 px-4 py-3 sm:w-auto sm:min-w-[15rem]">
              <div className="text-xs text-text-muted">Round 1 starts in</div>
              {toStart != null && toStart > 0 ? (
                <div className="font-mono text-3xl font-extrabold tabular-nums text-gold sm:text-4xl">{clock(toStart)}</div>
              ) : (
                <div className="text-lg font-bold text-gold">{v.startMs == null ? 'No start date yet' : 'Any minute now'}</div>
              )}
              <div className="mt-1.5 text-xs text-text-muted">{v.startMs != null ? when(v.startMs) : 'The host sets the start.'}</div>
            </div>
          )}
        </div>

        {/* The bubble. */}
        {lastSafe && firstOut && (
          <div className="relative mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-[#b7442c]/60 bg-[#b7442c]/10 px-3 py-2 text-sm">
            <span className="text-xs font-bold uppercase tracking-wide text-[#ff9a85]">On the bubble</span>
            <span className="text-foreground">
              <strong style={{ color: firstOut.color }}>{firstOut.name}</strong>
              {bubbleGap === 0
                ? <> are level with <strong style={{ color: lastSafe.color }}>{lastSafe.name}</strong>. The next tile decides it.</>
                : <> are {bubbleGap} {bubbleGap === 1 ? 'point' : 'points'} behind <strong style={{ color: lastSafe.color }}>{lastSafe.name}</strong>. One tile could flip it.</>}
            </span>
            {v.myLine && (
              <span className={`ml-auto text-xs font-semibold ${v.myLine.danger ? 'text-[#ff9a85]' : 'text-accent-green-light'}`}>
                {v.myLine.danger ? (v.myLine.gap === 0 ? "You're below the line on ties." : `You're below the line, ${v.myLine.gap} behind.`) : v.myLine.gap === 0 ? "You're safe, but only on ties." : `You're safe by ${v.myLine.gap}.`}
              </span>
            )}
          </div>
        )}

        {/* The rounds: when each starts, who is in, how many go. A row that scrolls on a phone. */}
        <ol
          aria-label="The rounds"
          className="relative -mx-1 mt-4 flex snap-x gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:grid sm:overflow-visible sm:px-0 sm:pb-0 sm:[grid-template-columns:var(--elim-cols)]"
          style={{ ['--elim-cols' as string]: `repeat(${Math.max(1, v.rounds.length)}, minmax(0, 1fr))` }}
        >
          {v.rounds.map((r) => {
            const isNow = r.status === 'now' && playing;
            const done = r.status === 'done' || afterFinal || ended;
            const gone = v.knockedOut.filter((t) => t.round === r.n);
            const sealed = v.plan.tiles[r.n - 1] ?? 0;
            const note = done
              ? r.final
                ? 'Winner decided'
                : `${gone.length || r.out} out, done`
              : isNow
                ? r.final ? `Winner at ${clockTime(r.endMs)}` : outWords(r.out)
                : r.final
                  ? // No start date yet: the clock has no end to name.
                    v.startMs != null ? `Winner at ${when(r.endMs)}` : 'Winner decided here'
                  : outWords(r.out);
            return (
              <li
                key={r.n}
                aria-current={isNow ? 'step' : undefined}
                title={gone.length ? `Out: ${gone.map((t) => t.name).join(', ')}` : undefined}
                className={`relative min-w-[9.5rem] shrink-0 snap-start rounded-[10px] border px-3 py-2 sm:min-w-0 ${isNow ? 'border-gold bg-[#2a2117]' : done ? 'border-card-border bg-brown-dark/60' : 'border-card-border bg-card-bg'}`}
              >
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <strong className={isNow ? 'text-[#ffd35c]' : done ? 'text-text-muted' : 'text-foreground'}>{r.final ? 'Final' : `Round ${r.n}`}</strong>
                  {v.startMs != null && <span className="truncate text-text-muted">{when(r.startMs)}</span>}
                </div>
                <div className={`text-[13px] font-semibold ${done ? 'text-text-muted' : 'text-foreground'}`}>{r.teams === 0 ? `No ${many} yet` : r.final ? `${r.teams} ${r.teams === 1 ? one : many} left` : `${r.teams} ${many}`}</div>
                <div className={`text-xs ${isNow ? 'font-semibold text-[#ff9a85]' : 'text-text-muted'}`}>{note}</div>
                {!done && !isNow && sealed > 0 && <div className="text-[11px] text-text-muted/80">{sealed} {sealed === 1 ? 'tile' : 'tiles'}, sealed</div>}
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
          <p className="font-semibold text-gold">{v.knockedOutMode === 'sit-out' ? `Your ${one} is out` : 'Knocked out? You keep playing.'}</p>
          <p className="mt-1 text-sm text-foreground/85">
            {v.viewer.out.fromTeam} went out in round {v.viewer.out.round}.{' '}
            {v.viewer.out.joinedTeam
              ? `You joined ${v.viewer.out.joinedTeam}${v.viewer.out.joinedRound ? ` for ${v.viewer.out.joinedRound === v.roundTotal ? 'the final' : `round ${v.viewer.out.joinedRound}`}` : ''}. Their tiles are your tiles now.`
              : v.knockedOutMode === 'draft' && v.draft
                ? 'Captains are picking players now. Anyone unpicked joins one of the lowest teams when the draft closes.'
                : v.knockedOutMode === 'sit-out'
                  ? `Your ${one} sits the rest out and keeps its placing.`
                  : `You join one of the lowest ${many} shortly.`}
          </p>
        </div>
      )}

      {/* Staff: the next cut, as it stands, with hold and undo. */}
      {v.staff && (playing || v.staff.undo) && <StaffCut v={v} isFinal={isFinal} busy={busy} act={act} />}

      {note && <p className={`text-sm ${note.ok ? 'text-accent-green-light' : 'text-red-400'}`}>{note.text}</p>}

      {/* Final placings: the winner, then the rest in the order they fell. */}
      {ended && v.final && (
        <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
          <SectionTitle aside="By knockout order">Final placings</SectionTitle>
          <ol className="space-y-1.5">
            {[...v.final.map((t) => ({ ...t, note: 'reached the final' })), ...v.knockedOut.map((t) => ({ ...t, note: `out in round ${t.round}` }))].map((t, i) => (
              <li key={t.teamId} className={`flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2 ${i === 0 ? 'elim-slam border-gold bg-gold/10' : 'border-card-border bg-brown-dark'}`}>
                <span className={`w-10 text-sm tabular-nums ${i === 0 ? 'font-bold text-gold' : 'text-text-muted'}`}>{ordinal(i + 1)}</span>
                <span aria-hidden className="h-3 w-3 shrink-0 rounded-[3px]" style={{ background: t.color }} />
                <span className={`flex-1 truncate ${i === 0 ? 'text-base font-bold text-gold' : 'text-sm text-foreground'}`}>{t.name}</span>
                <span className="text-xs text-text-muted">{i === 0 ? 'Winner' : t.note}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className={`grid gap-4 lg:grid-cols-2 ${ended ? '' : 'xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,0.85fr)]'}`}>
        {/* Column one: this round's tiles and the shrinking pool. */}
        <div className="min-w-0 flex flex-col gap-4">
          {playing && (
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
                          className={`flex min-h-14 w-full items-center gap-3 rounded-[10px] border px-3 py-2 text-left transition-colors hover:border-gold/60 ${t.mineDone ? 'border-accent-green-light/40 bg-accent-green-light/5' : 'border-card-border bg-[#141010]'}`}
                        >
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center">
                            <ThingIcon src={t.icon} alt="" size={36} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-foreground">{t.label}</span>
                            <span className="block text-xs text-text-muted">
                              {t.mineDone ? `Your ${one} has it. ` : ''}
                              {t.detail ?? (t.teamsDone != null ? `${t.teamsDone} of ${teamsLeft} ${many} have it.` : v.viewer.teamId != null && !t.mineDone ? 'Not done yet.' : '')}
                            </span>
                          </span>
                          {pct != null && (
                            <span className="hidden w-24 shrink-0 sm:block" title={`${t.teamsDone} of ${teamsLeft} ${many} have it`}>
                              <span className="block h-2 overflow-hidden rounded-full bg-[#2a221b]" aria-hidden>
                                <span className="block h-full rounded-full bg-gold" style={{ width: `${pct}%` }} />
                              </span>
                              <span className="mt-0.5 block text-right text-[10px] text-text-muted">{t.teamsDone} of {teamsLeft} have it</span>
                            </span>
                          )}
                          <strong className="w-10 shrink-0 text-right text-sm tabular-nums text-gold">+{t.points}</strong>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="text-xs text-text-muted">Tap a tile for its details and to send proof.</p>
            </div>
          )}

          {setup && (
            <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-2">
              <SectionTitle aside={v.plan.tiles[0] ? `${v.plan.tiles[0]} tiles` : undefined}>Round 1&apos;s board</SectionTitle>
              <p className="text-sm text-text-muted">
                {v.plan.tiles[0]
                  ? `Round 1's tiles open ${v.startMs != null ? `at ${when(v.startMs)}` : 'at the start'}. Every round's tiles stay sealed until that round begins, so nobody can get ahead.`
                  : 'Add tiles on the Tiles tab. Each round opens a few of them.'}
              </p>
            </div>
          )}

          {/* On a phone the pool waits until after the standings (below). */}
          {v.pool.some((t) => t.state !== 'spare') && <div className={ended ? '' : 'hidden lg:block'}><Pool v={v} /></div>}
        </div>

        {/* Column two: the round standings with the cut line, and who is out. */}
        {!ended && (
          <div className="min-w-0 flex flex-col gap-4">
            {(playing || setup) && <Standings v={v} setup={setup} />}
            {v.pool.some((t) => t.state !== 'spare') && <div className="lg:hidden"><Pool v={v} /></div>}
            {!ended && v.knockedOut.length > 0 && (
              <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
                <SectionTitle aside={`${v.knockedOut.length} of ${v.teamCount} ${many}`}>Knocked out</SectionTitle>
                <ul className="space-y-1.5">
                  {v.knockedOut.map((t) => (
                    <li key={t.teamId} className="flex min-h-11 items-center gap-3 rounded-lg border border-card-border bg-brown-dark/60 px-3 py-2">
                      <span aria-hidden className="h-3 w-3 shrink-0 rounded-[3px] opacity-50 grayscale" style={{ background: t.color }} />
                      <span className="flex-1 truncate text-sm text-text-muted line-through decoration-[#b7442c]">{t.name}</span>
                      <span className="text-xs text-[#ff9a85]">Out in round {t.round}, {ordinal(t.place)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Column three: where knocked-out players go, and how it plays. */}
        <div className={`min-w-0 flex flex-col gap-4 ${ended ? '' : 'lg:col-span-2 xl:col-span-1'}`}>
          {v.draft ? <DraftPanel v={v} now={now} busy={busy} act={act} /> : !ended && v.roundTotal > 1 && <AfterTheCut v={v} />}
          <details open={setup || undefined} className="group rounded-xl border border-card-border bg-card-bg p-4 [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold text-foreground">
              <span className="h-5 w-1 rounded bg-gold" />
              How elimination works
              <span aria-hidden className="ml-auto text-xs font-normal text-text-muted group-open:hidden">Show</span>
              <span aria-hidden className="ml-auto hidden text-xs font-normal text-text-muted group-open:inline">Hide</span>
            </summary>
            <ol className="mt-2 space-y-2 text-[13px] leading-relaxed text-text-muted">
              {ruleLines.map((l, i) => (
                <li key={l.key} className="flex gap-2.5">
                  <span className="mt-px w-4 shrink-0 text-right text-xs font-bold tabular-nums text-gold">{i + 1}</span>
                  <span>{l.text}</span>
                </li>
              ))}
            </ol>
          </details>
        </div>
      </div>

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

/** The gold line under the title: what to do right now. */
function howToLine(v: EliminationView): string {
  const n = v.tiles.length || v.rules.tilesPerRound;
  if (v.phase === 'setup') return `Each round: do its ${n} tiles and stay above the red line.`;
  if (v.current === v.roundTotal) return `The final: do its ${n} ${n === 1 ? 'tile' : 'tiles'} and finish on top.`;
  return `Do this round's ${n} ${n === 1 ? 'tile' : 'tiles'} and stay above the red line.`;
}

function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

const FEED_TAG: Record<string, { word: string; cls: string }> = {
  cut: { word: 'OUT', cls: 'text-[#ff9a85]' },
  'cut-undone': { word: 'BACK', cls: 'text-accent-green-light' },
  round: { word: 'ROUND', cls: 'text-gold' },
  move: { word: 'MOVE', cls: 'text-[#8fd0ea]' },
  draft: { word: 'DRAFT', cls: 'text-[#8fd0ea]' },
  hold: { word: 'HOLD', cls: 'text-gold' },
};

function Pool({ v }: { v: EliminationView }) {
  const shown = v.pool.filter((t) => t.state !== 'spare');
  const gone = shown.filter((t) => t.state === 'gone').length;
  const sealed = shown.filter((t) => t.state === 'hidden').length;
  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
      <SectionTitle aside={v.phase === 'setup' ? `${sealed} tiles over ${v.roundTotal} ${v.roundTotal === 1 ? 'round' : 'rounds'}` : `${gone} gone, ${sealed} sealed`}>The board shrinks</SectionTitle>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-1.5">
        {shown.map((t, i) => (
          <div
            key={i}
            title={t.label ?? (t.round ? (t.round === v.roundTotal ? 'Sealed until the final' : `Sealed until round ${t.round}`) : 'Sealed')}
            className={`relative flex aspect-square min-h-11 items-center justify-center rounded-lg border ${
              t.state === 'live' ? 'border-gold bg-[#2a2117]' : t.state === 'gone' ? 'border-card-border bg-[#141010] opacity-35' : 'border-dashed border-card-border bg-brown-dark/50'
            }`}
          >
            {t.state === 'hidden' ? (
              <span className="flex flex-col items-center text-[10px] leading-tight text-text-muted">
                <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5 fill-current opacity-70"><path d="M5 7V5a3 3 0 0 1 6 0v2h1v7H4V7zm1.5 0h3V5a1.5 1.5 0 0 0-3 0z" /></svg>
                {t.round === v.roundTotal ? 'Final' : t.round ? `R${t.round}` : ''}
              </span>
            ) : (
              <>
                <ThingIcon src={t.icon} alt={t.label ?? ''} size={30} />
                {t.state === 'gone' && <span aria-hidden className="absolute left-1 right-1 top-1/2 h-0.5 -rotate-[20deg] bg-[#b7442c]" />}
              </>
            )}
          </div>
        ))}
      </div>
      <p className="text-xs text-text-muted">
        Each round opens a few tiles and closes them at the cut, done or not. The hardest come first, so later rounds are short and frantic. Struck-through tiles are gone; locked ones open in their round.
      </p>
    </div>
  );
}

function Standings({ v, setup }: { v: EliminationView; setup: boolean }) {
  const isFinal = v.current === v.roundTotal;
  const safe = v.standings.length - v.outThisRound;
  const { one, many } = v.noun;
  if (setup) {
    return (
      <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
        <SectionTitle aside={`${v.standings.length} ${v.standings.length === 1 ? one : many}`}>Who&apos;s in</SectionTitle>
        {v.standings.length === 0 ? (
          <p className="text-sm text-text-muted">No {many} yet. They appear here once the host sets them up.</p>
        ) : (
          <ul className="space-y-1">
            {v.standings.map((t) => (
              <li key={t.teamId} className={`flex min-h-11 items-center gap-3 rounded-[10px] border border-card-border bg-[#141010] px-3 py-1.5 ${t.mine ? 'ring-1 ring-gold/60' : ''}`}>
                <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: t.color }} />
                <span className={`min-w-0 flex-1 truncate text-sm ${t.mine ? 'font-semibold text-gold' : 'text-foreground'}`}>{t.name}</span>
                <span className="text-xs text-text-muted">{playersWord(t.players)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-text-muted">Everyone starts every round on zero. The round&apos;s standings and the red line show up here once round 1 begins.</p>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="h-5 w-1 rounded bg-gold" />
          <h3 className="font-semibold text-foreground">{isFinal ? 'Final standings' : 'Round standings'}</h3>
        </div>
        <span className="text-xs font-bold text-[#ff9a85]">{isFinal ? `Top ${one} wins` : v.outThisRound ? `Bottom ${v.outThisRound} ${v.outThisRound === 1 ? 'goes' : 'go'} out` : 'Nobody goes out'}</span>
      </div>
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
      {v.standingsHidden && <p className="text-xs text-text-muted">The standings are hidden for now. You can see your own {one}&apos;s points.</p>}
      <ol className="space-y-1">
        {v.standings.map((t, i) => {
          const meta = [
            playersWord(t.players),
            t.tilesDone != null ? `${t.tilesDone} ${t.tilesDone === 1 ? 'tile' : 'tiles'} done` : null,
            t.joined > 0 ? `${t.joined} joined` : null,
          ]
            .filter(Boolean)
            .join(', ');
          return (
            <li key={t.teamId}>
              {!v.standingsHidden && v.outThisRound > 0 && i === safe && (
                <div className="my-1.5 flex items-center gap-2" aria-label="The cut line">
                  <span className="h-0.5 flex-1 rounded bg-[#b7442c]" />
                  <span className="text-[10px] font-bold uppercase tracking-wide text-[#ff9a85]">Out below</span>
                  <span className="h-0.5 flex-1 rounded bg-[#b7442c]" />
                </div>
              )}
              <div className={`flex min-h-11 items-center gap-2.5 rounded-[10px] border px-2.5 py-1.5 ${t.danger ? 'elim-danger border-[#b7442c]' : 'border-card-border'} ${t.mine ? 'ring-1 ring-gold/60' : ''}`}>
                <span className={`w-6 text-sm font-extrabold tabular-nums ${t.danger ? 'text-[#ff9a85]' : 'text-text-muted'}`}>{t.place ?? ''}</span>
                <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: t.color }} />
                <div className="min-w-0 flex-1">
                  <div className={`truncate text-sm font-semibold ${t.mine ? 'text-gold' : 'text-foreground'}`}>{t.name}</div>
                  <div className="text-[11px] text-text-muted">{meta}</div>
                </div>
                <strong className="text-sm tabular-nums text-foreground">{t.points ?? ''}</strong>
              </div>
            </li>
          );
        })}
      </ol>
      {!isFinal && <p className="text-xs text-text-muted">Below the red line when the clock hits zero: knocked out. Ties go to event points, then to whoever got there first.</p>}
    </div>
  );
}

/** Where knocked-out players go: the last cut's moves, or what will happen at the first cut. */
function AfterTheCut({ v }: { v: EliminationView }) {
  const { one, many } = v.noun;
  const clan = one === 'clan';
  const mode = v.knockedOutMode;
  const title = mode === 'sit-out' ? 'Knocked-out ' + many : clan ? 'Hired help' : 'Knocked out? Keep playing';
  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
      <SectionTitle>{title}</SectionTitle>
      {mode === 'sit-out' ? (
        <p className="text-[13px] text-text-muted">A knocked-out {one} sits out the rest of the event. It still gets a placing by when it went out.</p>
      ) : v.arrivals && v.arrivals.teams.length > 0 ? (
        <>
          <p className="text-[13px] text-text-muted">
            {clan
              ? `The players knocked out in round ${v.arrivals.round} were shared out to the clans still in. They score for their new clan.`
              : `The players knocked out in round ${v.arrivals.round} moved straight on. The lowest ${many} got the most, so the field evens out.`}
          </p>
          <ul className="space-y-1.5">
            {v.arrivals.teams.map((t, i) => (
              <li key={t.teamId} className={`flex min-h-11 items-center gap-3 rounded-[10px] border px-3 py-2 ${i === 0 ? 'border-gold bg-[#2a2117]' : 'border-card-border bg-[#141010]'}`}>
                <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: t.color }} />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{t.name}</span>
                <span className="text-xs font-semibold text-gold">gets {playersWord(t.count)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-[13px] text-text-muted">
          {mode === 'draft'
            ? `When the clock hits zero, the knocked-out players go up for a draft. Teammates back the ones they want, captains pick, last place first. Anyone unpicked after ${v.rules.draftMinutes} minutes joins the lowest ${many}.`
            : clan
              ? 'When a clan goes out, its players are shared out to the clans still in as hired help, lowest first. They score for their new clan, and the knocked-out clan still gets a placing.'
              : `When the clock hits zero, the knocked-out players join the lowest ${many} straight away, the lowest getting the most. Nobody sits the weekend out.`}
        </p>
      )}
    </div>
  );
}

/** Staff: the next cut as it stands, and the hold and undo buttons. */
function StaffCut({ v, isFinal, busy, act }: { v: EliminationView; isFinal: boolean; busy: string | null; act: (a: string, extra?: Record<string, unknown>) => Promise<void> }) {
  const s = v.staff!;
  const { many } = v.noun;
  const below = v.standings.filter((t) => t.danger);
  const players = below.reduce((n, t) => n + t.players, 0);
  const at = v.cutAtMs != null ? new Date(v.cutAtMs).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : null;
  const playing = v.phase === 'live' && v.current <= v.roundTotal && v.cutAtMs != null;
  const where =
    v.knockedOutMode === 'draft'
      ? `Their ${playersWord(players)} go up for the captains' draft at ${at}.`
      : v.knockedOutMode === 'sit-out'
        ? 'They sit out the rest.'
        : `Their ${playersWord(players)} move to the lowest ${many} at ${at}.`;
  return (
    <div className="rounded-xl border border-[#b7442c] bg-[#2b1a14] p-4 space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-[15px] font-extrabold text-foreground">
          {playing ? (isFinal ? `The final ends at ${at}` : `Round ${v.current} cut at ${at}`) : `Round ${s.undo?.round} cut`}
        </div>
        <span className="text-xs text-[#c9a99e]">Staff only</span>
      </div>
      {playing && (
        <p className="text-sm text-[#e7c1b6]">
          {isFinal
            ? `Right now ${v.standings[0]?.name ?? 'nobody'} wins it.`
            : v.outThisRound === 0
              ? 'Nobody goes out this round.'
              : below.length
                ? `Right now ${joinNames(below.map((t) => t.name))} ${below.length === 1 ? 'goes' : 'go'} out. ${where}`
                : `${outWords(v.outThisRound)} at ${at}.`}
        </p>
      )}
      {s.undo && (
        <p className="text-sm text-[#e7c1b6]">
          The round {s.undo.round} cut took out {joinNames(s.undo.teams)}. Undo brings them back and moves their players home, until {clockTime(s.undo.untilMs)}.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {s.canHold && (
          <button
            type="button"
            disabled={busy != null}
            onClick={() => void act('hold')}
            className="min-h-11 rounded-lg border border-[#5a4526] px-4 text-sm font-medium text-foreground hover:border-gold/60 hover:bg-gold/10 disabled:opacity-50"
          >
            Hold the cut {s.holdMinutes} minutes
          </button>
        )}
        {s.undo && (
          <button
            type="button"
            disabled={busy != null}
            onClick={() => void act('undo')}
            className="min-h-11 rounded-lg border border-[#5a4526] px-4 text-sm font-medium text-foreground hover:border-red-400/60 hover:bg-red-500/10 disabled:opacity-50"
          >
            Undo the last cut
          </button>
        )}
      </div>
      <p className="text-xs text-[#c9a99e]">
        {s.undoMinutes > 0 ? `Undo works for ${s.undoMinutes} minutes after the cut.` : 'Undo is off for this event (Settings, Board and play).'} A hold pushes this cut and every later round back.
      </p>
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
      <SectionTitle aside={`closes in ${formatCountdown(d.endsAtMs - now)}`}>{v.noun.one === 'clan' ? `Hired help: knocked out in round ${d.round}` : `Draft: knocked out in round ${d.round}`}</SectionTitle>
      <p className="text-sm text-foreground/85">
        {d.players.length} {d.players.length === 1 ? 'player is' : 'players are'} up. The lowest teams get the most picks.
        {canPick ? ` You have ${d.myFree} ${d.myFree === 1 ? 'pick' : 'picks'} left.` : canBack ? ' Back the players you want; your captain picks.' : ''}
      </p>
      <ul className="grid gap-2">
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
