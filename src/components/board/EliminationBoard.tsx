'use client';

// The elimination board (rules.elimination, lib/gameModes/elimination): the rounds, this round's
// tiles, the round standings with the red cut line, the shrinking pool, the knocked-out teams, the
// draft when one is open, the feed, and staff's hold and undo. Above the normal scoreboard.
//
// Everything comes from GET /api/events/:id/elimination, which already left out what this viewer may
// not see (later rounds' tiles, rival points behind the standings curtain).

import { useCallback, useEffect, useState } from 'react';

import ThingIcon from '@/components/ThingIcon';
import { clanFetch } from '@/lib/clanFetch';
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

  if (!view) {
    return failed ? null : (
      <section className="mb-6 rounded-xl border border-card-border bg-card-bg p-5 text-sm text-text-muted">Loading the rounds…</section>
    );
  }

  const v = view;
  const live = v.phase === 'live';
  const ended = v.phase === 'ended';
  const roundNow = live ? v.current : 0;
  const isFinal = roundNow === v.roundTotal;
  const left = v.cutAtMs != null ? v.cutAtMs - now : 0;

  return (
    <section className="mb-6 space-y-4" aria-labelledby="elimination-title">
      <style>{`
        @keyframes elim-danger{0%,100%{background-color:rgba(183,68,44,.10)}50%{background-color:rgba(183,68,44,.24)}}
        .elim-danger{animation:elim-danger 1.8s ease-in-out infinite}
        @keyframes elim-tick{0%,100%{opacity:1}50%{opacity:.55}}
        .elim-tick{animation:elim-tick 1s steps(2) infinite}
        @media (prefers-reduced-motion:reduce){.elim-danger,.elim-tick{animation:none}}
      `}</style>

      {/* Header: where we are and the clock to the cut. */}
      <div className="rounded-xl border border-card-border bg-card-bg p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-wide text-gold">Elimination</p>
            <h2 id="elimination-title" className="text-xl font-bold text-foreground">
              {ended ? 'Final placings' : live ? (isFinal ? 'The final' : `Round ${roundNow} of ${v.roundTotal}`) : 'Before the start'}
            </h2>
            <p className="mt-1 text-sm text-text-muted">{v.howTo}</p>
          </div>
          {live && v.cutAtMs != null && (
            <div className="rounded-lg border border-gold/40 bg-brown-dark px-4 py-2 text-right">
              <div className="text-[11px] text-text-muted">{isFinal ? 'Final ends in' : `Round ${roundNow} cut in`}</div>
              <div className={`font-mono text-2xl font-bold tabular-nums text-gold ${left < 3_600_000 ? 'elim-tick' : ''}`}>{clock(left)}</div>
              <div className="text-[11px] text-text-muted">{isFinal ? 'top team wins' : outWords(v.outThisRound)}</div>
            </div>
          )}
        </div>
        {!live && !ended && (
          <p className="mt-3 text-sm text-foreground/85">
            {v.plan.sentence}. {v.plan.roundLabel} a round
            {v.startMs != null ? `, starting ${new Date(v.startMs).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}.
          </p>
        )}

        {/* The round strip. */}
        <ol className="mt-4 flex gap-2 overflow-x-auto pb-1">
          {v.rounds.map((r) => {
            const now = r.status === 'now' && live;
            const done = r.status === 'done';
            return (
              <li
                key={r.n}
                className={`min-w-[7.5rem] flex-1 rounded-lg border px-3 py-2 ${now ? 'border-gold bg-gold/10' : 'border-card-border bg-brown-dark'}`}
                aria-current={now ? 'step' : undefined}
              >
                <div className={`text-xs font-semibold ${now ? 'text-gold' : done ? 'text-text-muted' : 'text-foreground'}`}>
                  {r.final ? 'Final' : `Round ${r.n}`}
                  {v.startMs != null && <span className="font-normal text-text-muted"> {when(r.startMs)}</span>}
                </div>
                <div className={`text-sm ${done ? 'text-text-muted' : 'text-foreground'}`}>{r.final ? `${r.teams} left` : `${r.teams} teams`}</div>
                <div className={`text-[11px] ${now ? 'text-red-300' : 'text-text-muted'}`}>
                  {r.final ? 'winner takes it' : done ? `${r.out} out, done` : outWords(r.out)}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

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

      {/* The draft. */}
      {v.draft && <DraftPanel v={v} now={now} busy={busy} act={act} />}

      {/* Final placings. */}
      {ended && v.final && (
        <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
          <SectionTitle>Final placings</SectionTitle>
          <ol className="space-y-1.5">
            {[...v.final.map((t) => ({ ...t, note: 'reached the final' })), ...v.knockedOut.map((t) => ({ ...t, note: `out in round ${t.round}` }))].map((t, i) => (
              <li key={t.teamId} className={`flex items-center gap-3 rounded-lg border px-3 py-2 ${i === 0 ? 'border-gold bg-gold/10' : 'border-card-border bg-brown-dark'}`}>
                <span className={`w-10 text-sm tabular-nums ${i === 0 ? 'text-gold font-bold' : 'text-text-muted'}`}>{ordinal(i + 1)}</span>
                <span aria-hidden className="h-3 w-3 shrink-0 rounded-full" style={{ background: t.color }} />
                <span className="flex-1 truncate text-sm text-foreground">{t.name}</span>
                <span className="text-xs text-text-muted">{t.note}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {live && (
        <div className="grid gap-4 lg:grid-cols-2">
          {/* This round's tiles. */}
          <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
            <SectionTitle aside={`${v.tiles.length} tiles, points count for this round only`}>{isFinal ? 'The final’s tiles' : 'This round’s tiles'}</SectionTitle>
            {v.tiles.length === 0 ? (
              <p className="text-sm text-text-muted">No tiles open this round. Event points decide ties.</p>
            ) : (
              <ul className="space-y-2">
                {v.tiles.map((t) => (
                  <li key={t.id} className={`flex items-center gap-3 rounded-lg border px-3 py-2 ${t.mineDone ? 'border-accent-green-light/40 bg-accent-green-light/5' : 'border-card-border bg-brown-dark'}`}>
                    <ThingIcon src={t.icon} alt="" size={32} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-foreground">{t.label}</div>
                      <div className="text-[11px] text-text-muted">
                        {t.mineDone ? 'Your team has it. ' : v.viewer.teamId != null ? 'Not done yet. ' : ''}
                        {t.teamsDone != null ? `${t.teamsDone} ${t.teamsDone === 1 ? 'team has' : 'teams have'} it.` : ''}
                      </div>
                    </div>
                    <span className="text-sm font-semibold tabular-nums text-gold">+{t.points}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Round standings with the cut line. */}
          <Standings v={v} />
        </div>
      )}

      {/* The shrinking pool. */}
      {(live || ended) && v.pool.length > 0 && (
        <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
          <SectionTitle>The board shrinks</SectionTitle>
          <div className="flex flex-wrap gap-1.5">
            {v.pool
              .filter((t) => t.state !== 'spare')
              .map((t, i) => (
                <div
                  key={i}
                  title={t.label ?? (t.round ? `Opens in round ${t.round}` : 'Hidden')}
                  className={`flex h-11 w-11 items-center justify-center rounded-md border ${
                    t.state === 'live' ? 'border-gold bg-gold/10' : t.state === 'gone' ? 'border-card-border bg-brown-dark opacity-35' : 'border-card-border bg-brown-dark'
                  }`}
                >
                  {t.state === 'hidden' ? (
                    <span className="text-[10px] text-text-muted">{t.round ? `R${t.round}` : '?'}</span>
                  ) : (
                    <span className={t.state === 'gone' ? 'relative' : ''}>
                      <ThingIcon src={t.icon} alt={t.label ?? ''} size={28} />
                      {t.state === 'gone' && <span aria-hidden className="absolute left-0 right-0 top-1/2 h-px -rotate-45 bg-red-400" />}
                    </span>
                  )}
                </div>
              ))}
          </div>
          <p className="text-xs text-text-muted">
            Each round opens a few tiles and closes them at the cut. The hardest ones come first, so later rounds are short and frantic. Faded tiles are gone; the rest open in their round.
          </p>
        </div>
      )}

      {/* Knocked-out teams. */}
      {!ended && v.knockedOut.length > 0 && (
        <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-2">
          <SectionTitle>Knocked out</SectionTitle>
          <ul className="flex flex-wrap gap-2">
            {v.knockedOut.map((t) => (
              <li key={t.teamId} className="flex items-center gap-2 rounded-lg border border-card-border bg-brown-dark px-3 py-1.5 text-sm text-text-muted">
                <span aria-hidden className="h-2.5 w-2.5 rounded-full opacity-60" style={{ background: t.color }} />
                <span className="line-through decoration-red-400/70">{t.name}</span>
                <span className="text-[11px]">round {t.round}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* The feed. */}
      {v.feed.length > 0 && (
        <div className="rounded-xl border border-card-border bg-card-bg p-4 space-y-2">
          <SectionTitle>What happened</SectionTitle>
          <ul className="space-y-1.5">
            {v.feed.slice(0, 12).map((f) => (
              <li key={f.id} className="flex gap-3 text-sm">
                <span className="w-14 shrink-0 text-[11px] tabular-nums text-text-muted">
                  {new Date(f.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                </span>
                <span className={f.kind === 'cut' ? 'text-red-300' : f.kind === 'cut-undone' ? 'text-accent-green-light' : 'text-foreground/85'}>{f.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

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
              ? `You're ${ordinal(v.myLine.place)}, ${outWords(v.myLine.out)}, ${v.myLine.gap} behind.`
              : v.myLine.out
                ? `You're ${ordinal(v.myLine.place)}, ${v.myLine.gap} clear of the line.`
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
