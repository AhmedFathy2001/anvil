'use client';

/* eslint-disable @next/next/no-img-element -- tile icons and stills through our own proxy, drawn pixelated */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';
import Replay3DViewer from '@/components/Replay3DViewer';
import LiveAvatar from '@/components/live/LiveAvatar';
import type { BroadcastDone, BroadcastMoment, BroadcastStream, EventBroadcastState, WeeklyBroadcastState } from '@/lib/broadcast';
import { BROADCAST_POLL_MS, countLine, intoStream, newlyDone } from '@/lib/broadcastRules';
import { clanFetch } from '@/lib/clanFetch';
import { useClanHref } from '@/lib/useClanPath';

type State = EventBroadcastState | WeeklyBroadcastState;

interface Toast {
  id: string;
  title: React.ReactNode;
  line: string;
  icon: string | null;
  /** A completion to open, or a stream to put on the big picture. */
  done?: BroadcastDone;
  streamKey?: string | null;
  action: string;
}

const TOAST_MS = 9_000;
const FLASH_MS = 3_500;
/** A team colour that isn't one: the site's muted line. */
const FALLBACK_COLOUR = '#a89b86';

/**
 * Event broadcast mode (canvas A1a, A1b, A1c): every team's streams side by side with one enlarged, the
 * board or leaderboard beside them, held to each team's stream delay on the server (lib/broadcast). Only
 * the enlarged picture runs the game renderer (the watch page in a frame, or the streamer's own platform
 * player); the rest are stills with where they are. A tile done slides in a toast and flashes; clicking
 * a done tile opens the moment it was done.
 */
export default function BroadcastView({ initial, apiPath, backHref, backLabel }: { initial: State; apiPath: string; backHref: string; backLabel: string }) {
  const [state, setState] = useState<State>(initial);
  const [activeKey, setActiveKey] = useState<string | null>(initial.streams[0]?.key ?? null);
  const [allAtOnce, setAllAtOnce] = useState(false);
  const [source, setSource] = useState<'platform' | 'anvil'>('platform');
  const [tab, setTab] = useState<'board' | 'feed'>('board');
  const [toast, setToast] = useState<Toast | null>(null);
  const [flash, setFlash] = useState<Set<number>>(new Set());
  const [moment, setMoment] = useState<{ title: string; m: BroadcastMoment } | { title: string; error: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const prev = useRef<State>(initial);

  const teamOf = useMemo(() => {
    const m = new Map<number, { name: string; color: string }>();
    if (state.kind === 'event') for (const t of state.teams) m.set(t.id, { name: t.name, color: t.color || FALLBACK_COLOUR });
    return m;
  }, [state]);
  const tileOf = useMemo(() => new Map(state.kind === 'event' ? state.tiles.map((t) => [t.id, t]) : []), [state]);

  // ── Polling: the server holds each team's results; the page only asks again. ──
  const absorb = useCallback(
    (next: State) => {
      const before = prev.current;
      prev.current = next;
      setState(next);
      if (next.kind === 'event' && before.kind === 'event') {
        const fresh = newlyDone(before.done, next.done);
        if (fresh.length) {
          setFlash((f) => new Set([...f, ...fresh.map((d) => d.tileId)]));
          window.setTimeout(() => setFlash((f) => new Set([...f].filter((id) => !fresh.some((d) => d.tileId === id)))), FLASH_MS);
          const d = fresh[fresh.length - 1];
          const team = next.teams.find((t) => t.id === d.teamId);
          const tile = next.tiles.find((t) => t.id === d.tileId);
          const lead = leaderLine(next);
          // "Moys, 41:12 into the stream" when the one who finished it is on the page.
          const by = d.by ? next.streams.find((s) => s.rsn.toLowerCase() === d.by!.toLowerCase()) : undefined;
          const who = d.by ? (by ? `${d.by}, ${intoStream(by.firstMs, d.atMs)}` : d.by) : null;
          setToast({
            id: `d${d.id}`,
            title: (
              <>
                <span style={{ color: team?.color || FALLBACK_COLOUR }}>{team?.name ?? 'A team'}</span> completed {tile?.label ?? 'a tile'}
              </>
            ),
            line: [who, lead].filter(Boolean).join('. '),
            icon: tile?.icon ?? null,
            done: d,
            action: 'Watch it',
          });
        }
      }
      if (next.kind === 'weekly' && before.kind === 'weekly') {
        const passed = passedLine(before, next);
        if (passed) setToast({ id: `p${next.now}`, title: passed.title, line: passed.line, icon: null, streamKey: passed.streamKey, action: 'Watch' });
      }
      setActiveKey((k) => (k && next.streams.some((s) => s.key === k) ? k : (next.streams[0]?.key ?? null)));
    },
    [],
  );

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (document.visibilityState !== 'visible') return;
      const r = await clanFetch(apiPath, { cache: 'no-store' }).catch(() => null);
      if (!r?.ok || stop) return;
      const next = (await r.json().catch(() => null)) as State | null;
      if (next && !stop) absorb(next);
    };
    const t = window.setInterval(() => void tick(), BROADCAST_POLL_MS);
    const vis = () => void tick();
    document.addEventListener('visibilitychange', vis);
    return () => {
      stop = true;
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [apiPath, absorb]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast((cur) => (cur?.id === toast.id ? null : cur)), TOAST_MS);
    return () => window.clearTimeout(t);
  }, [toast]);

  const openMoment = useCallback(
    async (d: BroadcastDone) => {
      if (state.kind !== 'event') return;
      const title = `${teamOf.get(d.teamId)?.name ?? 'A team'}, ${tileOf.get(d.tileId)?.label ?? 'a tile'}`;
      const r = await clanFetch(`${apiPath}/moment?c=${d.id}`, { cache: 'no-store' }).catch(() => null);
      const body = (await r?.json().catch(() => null)) as (BroadcastMoment & { error?: string }) | null;
      if (r?.ok && body && !body.error) setMoment({ title, m: body });
      else setMoment({ title, error: body?.error ?? 'No picture of that moment for you.' });
    },
    [apiPath, state.kind, teamOf, tileOf],
  );

  const active = state.streams.find((s) => s.key === activeKey) ?? null;
  const teamName = (s: BroadcastStream) => (s.teamId != null ? (teamOf.get(s.teamId)?.name ?? null) : null);
  const colourOf = (s: BroadcastStream) => (s.teamId != null ? (teamOf.get(s.teamId)?.color ?? FALLBACK_COLOUR) : FALLBACK_COLOUR);
  const teams = state.kind === 'event' ? state.teams.length : state.rows.length;

  const share = () => {
    const url = window.location.href;
    void navigator.clipboard?.writeText(url).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  const toastCard = toast && (
    <div className="flex items-center gap-3 rounded-xl border border-gold/60 bg-[#1f1810] px-3 py-2.5 shadow-2xl shadow-black/50" role="status" data-testid="broadcast-toast">
      {toast.icon && <img src={toast.icon} alt="" className="h-8 w-8 shrink-0 rounded bg-[#241d17] object-contain p-0.5 [image-rendering:pixelated]" />}
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold">{toast.title}</p>
        {toast.line && <p className="truncate text-[11.5px] text-text-muted">{toast.line}</p>}
      </div>
      {(toast.done || toast.streamKey) && (
        <button
          type="button"
          onClick={() => {
            if (toast.done) void openMoment(toast.done);
            else if (toast.streamKey) setActiveKey(toast.streamKey);
          }}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-gold/50 px-2 text-[11.5px] font-semibold text-gold hover:bg-gold/10"
        >
          <PlayIcon size={11} />
          {toast.action}
        </button>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-40 flex flex-col overflow-y-auto bg-background text-foreground lg:overflow-hidden" data-testid="broadcast">
      {/* ── Header ── */}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-card-border bg-brown-dark px-3 lg:h-[60px] lg:gap-3 lg:px-4">
        <ClanLink href={backHref} className="inline-flex h-9 items-center gap-1.5 rounded-md px-1.5 text-[13px] text-text-muted hover:text-foreground lg:px-2" aria-label={`Back to the ${backLabel.toLowerCase()}`}>
          <ArrowLeft />
          <span className="max-lg:hidden">{backLabel}</span>
        </ClanLink>
        <span aria-hidden className="h-6 w-px bg-card-border max-lg:hidden" />
        <div className="min-w-0 flex-1 leading-tight lg:flex-none">
          <h1 className="display truncate text-base font-semibold lg:text-[19px]">{state.name}</h1>
          <p className="truncate text-xs text-text-muted max-lg:hidden">
            {state.clanName && <span className="text-gold/90">{state.clanName}</span>}
            <span className="ml-2">{state.kind === 'weekly' ? `Ends ${new Date(state.endDate).toLocaleString(undefined, { weekday: 'long', hour: '2-digit', minute: '2-digit' })}` : formatName(state.format)}</span>
          </p>
        </div>
        <div className="flex items-center gap-3 text-[12.5px] lg:ml-4">
          {state.live && <LivePill />}
          <BetaTag />
          <span className="text-foreground/80 max-lg:hidden" data-testid="broadcast-count">
            {state.kind === 'event' ? countLine(teams, state.streams.length) : `${teams === 1 ? '1 player' : `${teams} players`}, ${state.streams.length === 1 ? '1 stream' : `${state.streams.length} streams`}`}
          </span>
          {state.holdNote && (
            <span className="inline-flex items-center gap-1.5 text-text-muted max-xl:hidden" data-testid="broadcast-hold">
              <ClockIcon />
              {state.holdNote}
            </span>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2 max-lg:hidden">
          <button type="button" onClick={share} className="inline-flex h-9 items-center gap-2 rounded-lg border border-card-border px-3.5 text-[13px] text-foreground/85 hover:border-gold/50 hover:text-gold">
            <ShareIcon />
            {copied ? 'Link copied' : 'Share'}
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* ── Pictures ── */}
        <div className="flex min-w-0 flex-col gap-3 lg:flex-1 lg:p-3">
          {allAtOnce && state.streams.length > 1 ? (
            <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-2 xl:grid-cols-3" data-testid="broadcast-all">
              {state.streams.map((s) => (
                <Still
                  key={s.key}
                  s={s}
                  colour={colourOf(s)}
                  team={teamName(s)}
                  big
                  onPick={() => {
                    setActiveKey(s.key);
                    setAllAtOnce(false);
                  }}
                />
              ))}
            </div>
          ) : (
            <div
              className="relative aspect-video shrink-0 overflow-hidden border-y-2 bg-black lg:aspect-auto lg:min-h-0 lg:flex-1 lg:rounded-xl lg:border-2"
              style={{ borderColor: active ? colourOf(active) : 'var(--color-card-border, #332a22)' }}
              data-testid="broadcast-stage"
            >
              {active ? (
                <Stage key={`${active.key}:${source}`} s={active} source={active.platform ? source : 'anvil'} />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
                  <p className="font-semibold">Nobody on this board is streaming right now</p>
                  <p className="max-w-[46ch] text-sm text-text-muted">The board keeps updating. Players who go live with the Anvil plugin show here.</p>
                </div>
              )}
              {active && (
                <div className="pointer-events-none absolute left-2 top-2 flex items-center gap-2 lg:left-3 lg:top-3">
                  <span className="inline-flex items-center gap-2 rounded-lg bg-black/75 px-2.5 py-1.5 text-[13px] font-semibold text-white">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: colourOf(active) }} />
                    {active.rsn}
                    {teamName(active) && <span className="font-normal text-white/70 max-sm:hidden">{teamName(active)}</span>}
                  </span>
                </div>
              )}
              {active?.platform && (
                <div className="absolute right-2 top-2 flex overflow-hidden rounded-md border border-white/20 bg-black/70 text-[11.5px] lg:right-3 lg:top-3" role="group" aria-label="Picture">
                  {(['platform', 'anvil'] as const).map((k) => (
                    <button key={k} type="button" onClick={() => setSource(k)} className={`h-7 px-2.5 ${source === k ? 'bg-gold font-semibold text-[#100d0c]' : 'text-white/85 hover:text-white'}`}>
                      {k === 'platform' ? (active.platform!.platform === 'twitch' ? 'Twitch' : 'Kick') : 'Anvil spectate'}
                    </button>
                  ))}
                </div>
              )}
              {toastCard && <div className="absolute right-3 top-12 z-10 w-[380px] max-w-[calc(100%-24px)] max-lg:hidden">{toastCard}</div>}
            </div>
          )}

          {/* The other pictures: stills, never a second renderer. */}
          {!allAtOnce && state.streams.length > 1 && (
            <div className="flex gap-2 overflow-x-auto px-2 lg:grid lg:grid-cols-6 lg:overflow-visible lg:px-0" data-testid="broadcast-strip">
              {state.streams.map((s) => (
                <Still key={s.key} s={s} colour={colourOf(s)} team={teamName(s)} on={s.key === activeKey} onPick={() => setActiveKey(s.key)} />
              ))}
            </div>
          )}
          {state.streams.length > 1 && (
            <div className="flex items-center gap-2 px-2 text-xs text-text-muted lg:px-0">
              <span className="max-lg:hidden">Click a team&rsquo;s picture to watch it here</span>
              <button
                type="button"
                onClick={() => setAllAtOnce((v) => !v)}
                className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-md border border-card-border px-2.5 text-xs text-foreground/85 hover:border-gold/50 hover:text-gold max-lg:hidden"
                data-testid="broadcast-all-toggle"
              >
                <GridIcon />
                {allAtOnce ? 'One big' : 'All at once'}
              </button>
            </div>
          )}
          {toastCard && <div className="px-2 lg:hidden">{toastCard}</div>}
        </div>

        {/* ── Board ── */}
        <aside className="flex shrink-0 flex-col border-card-border bg-brown-dark lg:w-[440px] lg:border-l">
          <div className="flex shrink-0 items-center gap-5 border-b border-card-border px-4" role="tablist">
            {(['board', 'feed'] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={`h-11 border-b-2 text-[13px] ${tab === k ? 'border-gold font-semibold text-gold' : 'border-transparent text-text-muted hover:text-foreground'}`}
              >
                {k === 'board' ? (state.kind === 'weekly' ? 'Leaderboard' : 'Board') : 'Feed'}
              </button>
            ))}
            {state.kind === 'event' && state.grid && <span className="ml-auto text-[11.5px] text-text-muted">{`${state.grid.rows} x ${state.grid.cols}`}</span>}
          </div>
          <div className="relative min-h-0 flex-1 overflow-y-auto p-4">
            {state.kind === 'event' ? (
              tab === 'board' ? (
                <EventBoard state={state} flash={flash} onWatch={(d) => void openMoment(d)} />
              ) : (
                <EventFeed state={state} onWatch={(d) => void openMoment(d)} />
              )
            ) : tab === 'board' ? (
              <WeeklyBoard state={state} onWatch={(k) => setActiveKey(k)} />
            ) : (
              <p className="text-sm text-text-muted">Kills and levels show on each player&rsquo;s picture. The leaderboard moves as each one shows there.</p>
            )}
          </div>
        </aside>
      </div>

      {moment && <MomentDialog moment={moment} onClose={() => setMoment(null)} />}
    </div>
  );
}

// ── The enlarged picture ────────────────────────────────────────────────────────────────────────────

/** The one picture that plays: the streamer's own platform player, or Anvil spectate (the watch page, framed, its header folded away). */
function Stage({ s, source }: { s: BroadcastStream; source: 'platform' | 'anvil' }) {
  const href = useClanHref();
  if (source === 'platform' && s.platform) {
    const parent = typeof window !== 'undefined' ? window.location.hostname : '';
    const src =
      s.platform.platform === 'twitch'
        ? `https://player.twitch.tv/?channel=${encodeURIComponent(s.platform.channel)}&parent=${encodeURIComponent(parent)}&muted=true`
        : `https://player.kick.com/${encodeURIComponent(s.platform.channel)}?muted=true`;
    return <iframe src={src} title={`${s.rsn} on ${s.platform.platform === 'twitch' ? 'Twitch' : 'Kick'}`} className="absolute inset-0 h-full w-full" allow="autoplay; fullscreen" allowFullScreen />;
  }
  return <iframe src={href(`/live/${s.key}?embed=1`)} title={`${s.rsn} live on Anvil`} className="absolute inset-0 h-full w-full" allow="autoplay; fullscreen; picture-in-picture" allowFullScreen data-testid="broadcast-spectate" />;
}

/** A small picture: the streamer's still and where they are, held to their delay. No renderer. */
function Still({ s, colour, team, on = false, big = false, onPick }: { s: BroadcastStream; colour: string; team: string | null; on?: boolean; big?: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={`Watch ${s.rsn}`}
      aria-pressed={on}
      className={`relative block shrink-0 overflow-hidden rounded-lg border-2 border-card-border bg-black text-left max-lg:w-[132px] ${big ? 'h-full min-h-[120px]' : 'aspect-video'}`}
      style={{ boxShadow: on ? '0 0 0 2px var(--color-gold, #e0aa1e)' : undefined, background: `radial-gradient(120% 90% at 30% 20%, ${colour}33, #0b0908 70%)` }}
      data-testid="broadcast-still"
    >
      <span className="absolute inset-0 flex items-center justify-center">
        <LiveAvatar name={s.rsn} avatar={s.avatar} size={big ? 64 : 34} />
      </span>
      <span className="absolute left-1.5 top-1.5 flex max-w-[calc(100%-12px)] items-center gap-1.5">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colour }} />
        <span className="truncate rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold text-white">{s.rsn}</span>
      </span>
      <span className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[10.5px] text-white/75">{s.activity ?? team ?? ''}</span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded bg-accent-red px-1 text-[9px] font-bold uppercase tracking-wider text-white">
          <span aria-hidden className="h-1 w-1 rounded-full bg-white" />
          Live
        </span>
      </span>
    </button>
  );
}

// ── Boards ──────────────────────────────────────────────────────────────────────────────────────────

function EventBoard({ state, flash, onWatch }: { state: EventBroadcastState; flash: ReadonlySet<number>; onWatch: (d: BroadcastDone) => void }) {
  const [openTile, setOpenTile] = useState<number | null>(null);
  const doneBy = useMemo(() => {
    const m = new Map<number, BroadcastDone[]>();
    for (const d of state.done) m.set(d.tileId, [...(m.get(d.tileId) ?? []), d]);
    return m;
  }, [state.done]);
  const colour = (teamId: number) => state.teams.find((t) => t.id === teamId)?.color || FALLBACK_COLOUR;
  const name = (teamId: number) => state.teams.find((t) => t.id === teamId)?.name ?? 'A team';
  const lastDone = useMemo(() => new Map(state.teams.map((t) => [t.id, state.done.filter((d) => d.teamId === t.id).at(-1)?.atMs ?? 0])), [state]);
  const recentMs = state.now - 10 * 60_000;
  const cols = state.grid?.cols ?? 5;
  const byPos = [...state.tiles].sort((a, b) => a.position - b.position);

  return (
    <div className="flex flex-col gap-3" data-testid="broadcast-board">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {state.teams.map((t) => (
          <div key={t.id} className="rounded-lg border border-card-border bg-brown-dark px-2.5 py-2">
            <p className="flex items-center gap-1.5 text-xs font-semibold">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: t.color || FALLBACK_COLOUR }} />
              <span className="truncate">{t.name}</span>
              {(lastDone.get(t.id) ?? 0) > recentMs && <span className="ml-auto text-[11px] text-gold">+1</span>}
            </p>
            <p className="num mt-0.5 text-lg font-semibold tabular-nums" data-testid="broadcast-team-done">
              {t.done ?? '?'}
              <span className="ml-1 text-[11px] font-normal text-text-muted">tiles</span>
            </p>
          </div>
        ))}
      </div>
      {state.curtain && <p className="rounded-lg border border-card-border px-3 py-2 text-xs text-text-muted">The host hides the standings for now: you see your own team&rsquo;s tiles only.</p>}
      {state.boardHidden ? (
        <p className="rounded-lg border border-dashed border-card-border px-3 py-6 text-center text-sm text-text-muted">The board isn&rsquo;t revealed yet.</p>
      ) : state.grid ? (
        <div className="relative grid gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {byPos.map((t) => {
            const ds = doneBy.get(t.id) ?? [];
            const lit = flash.has(t.id);
            return (
              <div key={t.id} className="relative">
                <button
                  type="button"
                  disabled={!ds.length}
                  onClick={() => setOpenTile((o) => (o === t.id ? null : t.id))}
                  title={t.label}
                  aria-label={ds.length ? `${t.label}, done by ${ds.length === 1 ? '1 team' : `${ds.length} teams`}` : t.label}
                  className={`relative flex h-[50px] w-full items-center justify-center rounded-md border transition-shadow lg:h-[58px] ${lit ? 'border-gold bg-gold/10 shadow-[0_0_0_3px_rgba(224,170,30,.35),0_0_24px_rgba(224,170,30,.35)]' : ds.length ? 'border-card-border bg-[#241d17] hover:border-gold/50' : 'border-[#3b3025] bg-[#241d17]'}`}
                  data-testid="broadcast-tile"
                  data-done={ds.length ? '1' : undefined}
                  data-flash={lit ? '1' : undefined}
                >
                  {t.icon ? (
                    <img src={t.icon} alt="" className={`h-7 w-7 object-contain [image-rendering:pixelated] ${ds.length ? '' : 'opacity-55'}`} />
                  ) : (
                    <span className={`line-clamp-2 px-1 text-center text-[9.5px] leading-tight ${ds.length ? '' : 'text-text-muted'}`}>{t.label}</span>
                  )}
                  <span className="absolute inset-x-1 bottom-1 flex gap-0.5">
                    {ds.map((d) => (
                      <span key={d.id} className="h-1.5 flex-1 rounded-full" style={{ background: colour(d.teamId) }} />
                    ))}
                  </span>
                  {ds.length > 0 && (
                    <span className="absolute right-1 top-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-black/60 text-gold/90">
                      <PlayIcon size={8} />
                    </span>
                  )}
                </button>
                {openTile === t.id && ds.length > 0 && (
                  <TilePopover label={t.label} done={ds} name={name} colour={colour} now={state.now} onWatch={onWatch} onClose={() => setOpenTile(null)} />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <EventFeed state={state} onWatch={onWatch} />
      )}
      {!state.boardHidden && (
        <p className="text-[11.5px] leading-relaxed text-text-muted">
          Coloured bars: the teams that have the tile. Click a done tile to watch the moment, in the stream while it still holds it, else in the recording.
          {state.holdNote ? ' Each team’s tiles show when their stream shows them.' : ''}
        </p>
      )}
    </div>
  );
}

function TilePopover({ label, done, name, colour, now, onWatch, onClose }: { label: string; done: BroadcastDone[]; name: (id: number) => string; colour: (id: number) => string; now: number; onWatch: (d: BroadcastDone) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const off = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', off);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', off);
      window.removeEventListener('keydown', esc);
    };
  }, [onClose]);
  return (
    <div ref={ref} className="absolute left-1/2 top-full z-20 mt-1 w-[260px] -translate-x-1/2 rounded-xl border border-card-border bg-[#1c1714] p-3 shadow-2xl shadow-black/60" data-testid="broadcast-tile-pop">
      <p className="text-[13px] font-semibold">{label}</p>
      <p className="mt-1 text-xs text-text-muted">{done.length === 1 ? 'Done by 1 team' : `Done by ${done.length} teams`}</p>
      <div className="mt-2 flex flex-col gap-1.5 text-xs">
        {done.map((d) => (
          <button key={d.id} type="button" onClick={() => onWatch(d)} className="flex items-center gap-2 rounded-md bg-white/[0.04] px-2 py-1.5 text-left hover:bg-white/[0.08]">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colour(d.teamId) }} />
            <span className="truncate">{d.by ?? name(d.teamId)}</span>
            <span className="shrink-0 text-text-muted">{ago(d.atMs, now)}</span>
            <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-gold">
              <PlayIcon size={10} />
              Watch
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function EventFeed({ state, onWatch }: { state: EventBroadcastState; onWatch: (d: BroadcastDone) => void }) {
  const list = [...state.done].reverse().slice(0, 60);
  if (!list.length) return <p className="text-sm text-text-muted">No tiles done yet.</p>;
  return (
    <ul className="flex flex-col gap-1.5" data-testid="broadcast-feed">
      {list.map((d) => {
        const team = state.teams.find((t) => t.id === d.teamId);
        const tile = state.tiles.find((t) => t.id === d.tileId);
        return (
          <li key={d.id} className="flex items-center gap-2.5 rounded-lg border border-card-border bg-card-bg px-3 py-2">
            {tile?.icon ? <img src={tile.icon} alt="" className="h-6 w-6 shrink-0 object-contain [image-rendering:pixelated]" /> : <span className="h-6 w-6 shrink-0" />}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px]">
                <span className="font-semibold" style={{ color: team?.color || FALLBACK_COLOUR }}>
                  {team?.name ?? 'A team'}
                </span>{' '}
                completed {tile?.label ?? 'a tile'}
              </span>
              <span className="block text-[11.5px] text-text-muted">{[d.by, ago(d.atMs, state.now)].filter(Boolean).join(', ')}</span>
            </span>
            <button type="button" onClick={() => onWatch(d)} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-gold/50 px-2 text-[11.5px] font-semibold text-gold hover:bg-gold/10">
              <PlayIcon size={10} />
              Watch it
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function WeeklyBoard({ state, onWatch }: { state: WeeklyBroadcastState; onWatch: (key: string) => void }) {
  const max = Math.max(1, ...state.rows.map((r) => r.value ?? 0));
  return (
    <div className="flex flex-col gap-3" data-testid="broadcast-leaderboard">
      <div className="flex items-center gap-3 rounded-xl border border-card-border bg-card-bg p-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{state.name}</p>
          <p className="text-xs text-text-muted">{state.metric}</p>
        </div>
        <span className="ml-auto text-right">
          <span className="num block text-xl font-semibold tabular-nums">{state.total.toLocaleString()}</span>
          <span className="text-[11px] text-text-muted">so far</span>
        </span>
      </div>
      <ol className="flex flex-col gap-1">
        {state.rows.slice(0, 50).map((r, i) => (
          <li key={r.rsn} className={`flex items-center gap-3 rounded-lg border px-3 py-2 ${i === 0 ? 'border-gold/60 bg-gold/[0.07]' : 'border-transparent'}`} data-testid="broadcast-row">
            <span className={`num w-5 text-right text-[13px] font-semibold ${i < 3 ? 'text-gold' : 'text-text-muted'}`}>{i + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-semibold">{r.rsn}</span>
              <span className="mt-1 block h-1.5 rounded-full bg-white/[0.06]">
                <span className="block h-full rounded-full bg-gold/80" style={{ width: `${Math.round(((r.value ?? 0) / max) * 100)}%` }} />
              </span>
            </span>
            <span className="num w-14 text-right text-[15px] font-semibold tabular-nums" title={r.held ? 'Held to their stream’s delay' : undefined}>
              {r.value == null ? <span className="text-xs font-normal text-text-muted">held</span> : r.value.toLocaleString()}
            </span>
            {r.streamKey ? (
              <button type="button" onClick={() => onWatch(r.streamKey!)} className="inline-flex h-6 items-center gap-1 rounded-md border border-card-border px-1.5 text-[10.5px] font-semibold text-[#ee8075] hover:border-accent-red/50">
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent-red" />
                Watch
              </button>
            ) : (
              <span className="w-[52px] text-center text-[10.5px] text-text-muted">offline</span>
            )}
          </li>
        ))}
      </ol>
      <p className="text-[11.5px] leading-relaxed text-text-muted">Counts move with each player&rsquo;s stream delay. A kill shows here when it shows on their picture.</p>
    </div>
  );
}

// ── The moment a tile was done ─────────────────────────────────────────────────────────────────────

function MomentDialog({ moment, onClose }: { moment: { title: string; m: BroadcastMoment } | { title: string; error: string }; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3" role="dialog" aria-modal="true" aria-label={moment.title} onClick={onClose} data-testid="broadcast-moment">
      <div className="w-full max-w-4xl rounded-xl border border-card-border bg-card-bg p-3" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center gap-2">
          <p className="truncate text-sm font-semibold">{moment.title}</p>
          {'m' in moment && <span className="text-xs text-text-muted">{moment.m.kind === 'live' ? `From ${moment.m.rsn}’s stream` : `From ${moment.m.rsn}’s recording`}</span>}
          {'m' in moment && (
            <ClanLink href={moment.m.path} className="ml-auto text-xs text-gold hover:underline">
              {moment.m.kind === 'live' ? 'Open the stream' : 'Open the recording'}
            </ClanLink>
          )}
          <button type="button" onClick={onClose} className={`${'m' in moment ? '' : 'ml-auto'} inline-flex h-8 items-center rounded-md border border-card-border px-2.5 text-xs hover:border-gold/50 hover:text-gold`}>
            Close
          </button>
        </div>
        {'m' in moment ? (
          <Replay3DViewer id={0} src={moment.m.src} fixture={false} startAt={moment.m.startAt} />
        ) : (
          <p className="px-2 py-8 text-center text-sm text-text-muted">{moment.error}</p>
        )}
      </div>
    </div>
  );
}

// ── Bits ────────────────────────────────────────────────────────────────────────────────────────────

/** "Ember leads by 2", for a completion's toast. */
function leaderLine(s: EventBroadcastState): string | null {
  const shown = s.teams.filter((t) => t.done != null).sort((a, b) => (b.done ?? 0) - (a.done ?? 0));
  if (shown.length < 2) return null;
  const [a, b] = shown;
  if ((a.done ?? 0) === (b.done ?? 0)) return `${a.name} and ${b.name} level`;
  return `${a.name} leads by ${(a.done ?? 0) - (b.done ?? 0)}`;
}

/** Someone moved above someone else between two answers: "Moys passed Iron Tavi". */
function passedLine(before: WeeklyBroadcastState, after: WeeklyBroadcastState): { title: string; line: string; streamKey: string | null } | null {
  const was = new Map(before.rows.map((r, i) => [r.rsn, i]));
  for (let i = 0; i < Math.min(after.rows.length, 10); i += 1) {
    const r = after.rows[i];
    const old = was.get(r.rsn);
    if (old == null || old <= i || r.value == null) continue;
    const passed = before.rows[i];
    if (!passed || passed.rsn === r.rsn) continue;
    return { title: `${r.rsn} passed ${passed.rsn}`, line: `${r.value.toLocaleString()}, ${ordinal(i + 1)} place`, streamKey: r.streamKey };
  }
  return null;
}

function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
}

function ago(atMs: number, now: number): string {
  const m = Math.max(0, Math.round((now - atMs) / 60_000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(atMs).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

function formatName(format: string): string {
  const f: Record<string, string> = { bingo: 'Bingo', tilerace: 'Tile race', battleship: 'Battleship', territory: 'Territory war', elimination: 'Elimination', snakes: 'Snakes and ladders' };
  return f[format] ?? 'Event';
}

function LivePill() {
  return (
    <span className="inline-flex items-center gap-1 rounded bg-accent-red px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-white" data-testid="broadcast-live">
      <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
      Live
    </span>
  );
}

const svg = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
function ArrowLeft() {
  return (
    <svg viewBox="0 0 24 24" width={16} height={16} {...svg}>
      <path d="M19 12H5M12 19l-7-7 7-7" />
    </svg>
  );
}
function ClockIcon() {
  return (
    <svg viewBox="0 0 24 24" width={14} height={14} {...svg}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}
function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" width={15} height={15} {...svg}>
      <path d="M15 5l6 6-6 6" />
      <path d="M21 11h-9a8 8 0 0 0-8 8" />
    </svg>
  );
}
function GridIcon() {
  return (
    <svg viewBox="0 0 24 24" width={13} height={13} {...svg}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  );
}
function PlayIcon({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} {...svg}>
      <path d="M7 4l13 8-13 8z" />
    </svg>
  );
}
