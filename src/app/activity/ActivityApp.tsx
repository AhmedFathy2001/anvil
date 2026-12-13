'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';

import BetaTag from '@/components/BetaTag';
import ClipPlayer from '@/components/ClipPlayer';
import { clanFetch } from '@/lib/clanFetch';
import type { StreamState } from '@/lib/liveStream';

// The 3D player is heavy: only loaded once someone opens a stream or a replay.
const LivePlayer = dynamic(() => import('@/components/live/LivePlayer'), { ssr: false });
const Replay3DViewer = dynamic(() => import('@/components/Replay3DViewer'), { ssr: false });

/** How often each viewer asks what the call is watching. */
const POLL_MS = 4000;

type Kind = 'live' | 'replay' | 'clip';
interface Pick {
  kind: Kind;
  ref: string;
}

interface Watch {
  here: { name: string } | null;
  live: { key: string; rsn: string; clan: string | null; note: string; path: string }[];
  clips: { id: number; rsn: string; label: string; clan: string | null; at: string; poster: string; video: boolean; replay: boolean }[];
  /** What the call is watching, and whether this viewer may see it. */
  call: (Pick & { allowed: boolean }) | null;
  /** What a launch button asked for, once. */
  launch: Pick | null;
  /** The call's host (Discord id), whether anyone may switch, and this viewer's own Discord id. */
  host: string | null;
  anyone: boolean;
  me: string | null;
  signedIn: boolean;
  /** The recording module is open to this viewer (lib/recordingSwitch): off, clips only, no live or replays. */
  recording?: boolean;
}

interface Person {
  id: string;
  name: string;
}

const same = (a: Pick | null, b: Pick | null) => !!a && !!b && a.kind === b.kind && a.ref === b.ref;
// Discord's minimized window (picture in picture) is short: below 320px high the bar goes and lists
// get tight. The variant is spelled out in each class, since Tailwind only finds whole class names.

type Sdk = import('@discord/embedded-app-sdk').DiscordSDK;
type Phase = { at: 'outside' } | { at: 'starting'; step: string } | { at: 'failed'; why: string } | { at: 'ready'; watch: Watch; instance: string; guild: string | null };

/** Over the site's own header and footer: inside Discord the Activity is the whole frame. */
function Frame({ children }: { children: React.ReactNode }) {
  return <div className="fixed inset-0 z-[200] overflow-y-auto bg-background text-foreground">{children}</div>;
}

/**
 * Each start-up step either finishes or fails within 15 seconds, naming itself, so a launch that
 * stalls says where (Discord's handshake, its sign-in prompt, ours) instead of waiting forever.
 */
function within<T>(p: Promise<T>, step: string, ms = 15_000): Promise<T> {
  return Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(`Stopped at: ${step}.`)), ms))]);
}

/** Relative to this origin: inside Discord every request has to go through its proxy, which is this origin. */
async function getJson<T>(url: string, init?: RequestInit): Promise<T | null> {
  const r = await clanFetch(url, { credentials: 'include', ...init }).catch(() => null);
  return r?.ok ? ((await r.json()) as T) : null;
}

/**
 * The Activity: watching together in a Discord call. Start the SDK, sign in, then show a live
 * stream, a clip or a replay. Everyone in the call follows one pick (lib/discordActivityCall): anyone
 * can change it for everyone, or stop following and watch something of their own. Boards and the rest
 * of the site stay on the site and in RuneLite.
 */
export default function ActivityApp({ clientId }: { clientId: string | null }) {
  const [phase, setPhase] = useState<Phase>({ at: 'starting', step: 'Loading Anvil' });
  const [follow, setFollow] = useState(true);
  const [own, setOwn] = useState<Pick | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [hostMenu, setHostMenu] = useState(false);
  const sdkRef = useRef<Sdk | null>(null);

  const load = useCallback(async (instance: string, guild: string | null) => getJson<Watch>(`/api/activity/watch?instance=${encodeURIComponent(instance)}&guild=${encodeURIComponent(guild ?? '')}`), []);

  /** Change the call (lib/discordActivityCall); the reason it was refused, if it was. */
  const post = useCallback(async (instance: string, body: Record<string, unknown>): Promise<string | null> => {
    const r = await clanFetch('/api/activity/watch', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ instance, ...body }) }).catch(() => null);
    if (r?.ok) return null;
    return ((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Couldn’t change the call.';
  }, []);
  /** Point the whole call at something; when that's refused, watch it alone and say why. */
  const pickForCall = useCallback(
    async (instance: string, pick: Pick) => {
      const why = await post(instance, { action: 'pick', ...pick });
      if (why) setNote(`${why} Watching on your own.`);
      return !why;
    },
    [post],
  );

  useEffect(() => {
    let live = true;
    (async () => {
      // Discord opens the Activity with frame_id in the address; anywhere else this page has nothing to do.
      if (!new URLSearchParams(window.location.search).get('frame_id') || !clientId) {
        if (live) setPhase({ at: 'outside' });
        return;
      }
      try {
        const step = (s: string) => {
          if (live) setPhase({ at: 'starting', step: s });
        };
        step('Starting Discord’s connection');
        const { DiscordSDK } = await within(import('@discord/embedded-app-sdk'), 'loading Discord’s connection');
        const sdk = new DiscordSDK(clientId);
        sdkRef.current = sdk;
        step('Waiting for Discord');
        await within(sdk.ready(), `Discord’s handshake (app ${clientId})`);
        step('Asking Discord who you are');
        // A first launch shows Discord's "Authorize" prompt, so this one waits longer.
        const { code } = await within(
          sdk.commands.authorize({ client_id: clientId, response_type: 'code', state: '', prompt: 'none', scope: ['identify', 'rpc.activities.write'] }),
          'Discord’s sign-in prompt',
          120_000,
        );
        step('Signing in to Anvil');
        const session = await within(getJson<{ accessToken: string }>('/api/activity/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) }), 'Anvil’s sign-in');
        if (!session) throw new Error('Anvil couldn’t sign you in.');
        await within(sdk.commands.authenticate({ access_token: session.accessToken }), 'Discord accepting the sign-in');
        step('Finding who’s live');
        const instance = sdk.instanceId;
        const guild = sdk.guildId ?? null;
        let watch = await within(load(instance, guild), 'finding who’s live');
        if (!watch) throw new Error('Anvil couldn’t load who’s live.');
        // Who's in the call, for the host's hand-over and for taking over when the host leaves.
        const named = (u: { id: string; username: string; global_name?: string | null; nickname?: string }) => ({ id: u.id, name: u.nickname || u.global_name || u.username });
        const seen = (list: { id: string; username: string; bot: boolean; global_name?: string | null; nickname?: string }[]) => {
          if (live) setPeople(list.filter((u) => !u.bot).map(named));
        };
        sdk.commands
          .getInstanceConnectedParticipants()
          .then((r) => seen(r.participants))
          .catch(() => null);
        sdk.subscribe('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', (r: { participants: Parameters<typeof seen>[0] }) => seen(r.participants)).catch(() => null);
        const canSwitch = !watch.host || watch.host === watch.me || watch.anyone;
        // A launch button's pick, or, when the call isn't watching anything yet, the first person live.
        const start: Pick | null = watch.launch ?? (watch.call ? null : watch.live[0] ? { kind: 'live', ref: watch.live[0].key } : null);
        if (start && !same(start, watch.call) && canSwitch && (await pickForCall(instance, start))) watch = (await load(instance, guild)) ?? watch;
        else if (start && !same(start, watch.call)) {
          setFollow(false);
          setOwn(start);
        }
        if (live) setPhase({ at: 'ready', watch, instance, guild });
      } catch (e) {
        if (live) setPhase({ at: 'failed', why: e instanceof Error ? e.message : 'Something went wrong.' });
      }
    })();
    return () => {
      live = false;
    };
  }, [clientId, load, pickForCall]);

  // Keep up with the call: what it's watching and who's live.
  const ready = phase.at === 'ready' ? phase : null;
  useEffect(() => {
    if (!ready) return;
    let stop = false;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const watch = await load(ready.instance, ready.guild);
      if (!stop && watch) setPhase((p) => (p.at === 'ready' ? { ...p, watch } : p));
    }, POLL_MS);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [ready?.instance, ready?.guild, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const watch = ready?.watch ?? null;
  const isHost = !!watch?.me && watch.host === watch.me;
  const canSwitch = !!watch && (!watch.host || isHost || watch.anyone);
  const nameOf = (id: string | null) => (id && people.find((p) => p.id === id)?.name) || 'The host';

  // The host left the call: whoever has been in it longest (first in Discord's list) takes over.
  const hostHere = !watch?.host || people.some((p) => p.id === watch.host);
  useEffect(() => {
    if (!ready || hostHere || !watch?.me || people[0]?.id !== watch.me) return;
    post(ready.instance, { action: 'host', to: watch.me }).then((why) => {
      if (!why) setPhase((p) => (p.at === 'ready' ? { ...p, watch: { ...p.watch, host: p.watch.me } } : p));
    });
  }, [hostHere, people, watch?.me]); // eslint-disable-line react-hooks/exhaustive-deps
  const current: Pick | null = follow ? (watch?.call ?? null) : own;
  const blocked = follow && !!watch?.call && !watch.call.allowed;
  const label = (p: Pick | null) => {
    if (!p || !watch) return null;
    if (p.kind === 'live') return watch.live.find((l) => l.key === p.ref)?.rsn ?? 'a live stream';
    return watch.clips.find((c) => String(c.id) === p.ref)?.label ?? (p.kind === 'replay' ? 'a replay' : 'a clip');
  };

  // What the person's Discord profile says while they're in here.
  const showing = browsing || blocked ? null : label(current);
  useEffect(() => {
    const sdk = sdkRef.current;
    if (!sdk || !ready) return;
    const details = showing ? `Watching ${showing}` : 'Picking something to watch';
    sdk.commands
      .setActivity({ activity: { type: 0, details: details.slice(0, 120), state: ready.watch.here?.name.slice(0, 120) } })
      .catch((e: unknown) => console.warn('[activity] Discord refused the profile line', e));
  }, [showing, ready?.watch.here?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = async (pick: Pick) => {
    setBrowsing(false);
    setNote(null);
    if (!ready) return;
    if (follow && !canSwitch) {
      setNote(`${nameOf(ready.watch.host)} is hosting, so this is just on your screen.`);
      setFollow(false);
      setOwn(pick);
      return;
    }
    if (follow && (await pickForCall(ready.instance, pick))) {
      setPhase((p) => (p.at === 'ready' ? { ...p, watch: { ...p.watch, call: { ...pick, allowed: true } } } : p));
      return;
    }
    setFollow(false);
    setOwn(pick);
  };
  const followCall = (on: boolean) => {
    setFollow(on);
    setNote(null);
    if (!on) setOwn(current);
  };

  if (phase.at === 'outside') {
    return (
      <Frame>
        <main className="mx-auto max-w-md px-4 py-20 text-center">
          <h1 className="text-lg font-semibold">This is Anvil’s Discord app</h1>
          <p className="mt-2 text-sm text-text-muted">Open it from a Discord call: the rocket button, or a “Watch live” button under an Anvil post.</p>
        </main>
      </Frame>
    );
  }
  if (phase.at === 'starting')
    return (
      <Frame>
        <p className="p-8 text-center text-sm text-text-muted">{phase.step}…</p>
      </Frame>
    );
  if (phase.at === 'failed') {
    return (
      <Frame>
        <main className="mx-auto max-w-md px-4 py-20 text-center">
          <h1 className="text-lg font-semibold">Anvil didn’t open</h1>
          <p className="mt-2 text-sm text-text-muted">{phase.why} Close it and open it again.</p>
        </main>
      </Frame>
    );
  }

  const w = phase.watch;
  const instance = phase.instance;
  const handOver = async (to: string) => {
    setHostMenu(false);
    const why = await post(instance, { action: 'host', to });
    if (why) setNote(why);
    else setPhase((p) => (p.at === 'ready' ? { ...p, watch: { ...p.watch, host: to } } : p));
  };
  const letAnyone = async (on: boolean) => {
    const why = await post(instance, { action: 'anyone', on });
    if (why) setNote(why);
    else setPhase((p) => (p.at === 'ready' ? { ...p, watch: { ...p.watch, anyone: on } } : p));
  };
  const hostChip = w.host && (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => isHost && setHostMenu((o) => !o)}
        title={isHost ? 'You’re hosting: what you pick, the call watches.' : `${nameOf(w.host)} picks what the call watches.`}
        className={`rounded-lg border px-2.5 py-1 text-xs ${isHost ? 'border-gold/60 text-gold hover:border-gold' : 'cursor-default border-card-border text-text-muted'}`}
      >
        {isHost ? 'You’re hosting' : `Host: ${nameOf(w.host)}`}
        {w.anyone && ', anyone can switch'}
      </button>
      {isHost && hostMenu && (
        <div className="absolute right-0 top-full z-10 mt-1 w-60 rounded-xl border border-card-border bg-card-bg p-2 text-xs shadow-lg">
          <button type="button" role="switch" aria-checked={w.anyone} onClick={() => letAnyone(!w.anyone)} className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 hover:bg-white/[0.05]">
            Anyone can switch
            <span className={`h-4 w-7 rounded-full p-0.5 transition ${w.anyone ? 'bg-gold' : 'bg-card-border'}`}>
              <span className={`block h-3 w-3 rounded-full bg-background transition ${w.anyone ? 'translate-x-3' : ''}`} />
            </span>
          </button>
          {people.filter((p) => p.id !== w.me).length > 0 && <p className="mt-2 px-2 text-text-muted">Hand hosting to</p>}
          {people
            .filter((p) => p.id !== w.me)
            .map((p) => (
              <button key={p.id} type="button" onClick={() => handOver(p.id)} className="block w-full truncate rounded-lg px-2 py-1.5 text-left hover:bg-white/[0.05]">
                {p.name}
              </button>
            ))}
        </div>
      )}
    </div>
  );
  const bar = (
    <div className="flex shrink-0 items-center gap-2 border-b border-card-border bg-card-bg px-2 py-1.5 [@media(max-height:320px)]:hidden">
      <button type="button" onClick={() => setBrowsing(true)} className="shrink-0 rounded-lg border border-card-border px-2.5 py-1 text-xs hover:border-gold/50">
        What’s on
      </button>
      <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto">
        {/* Live chips; replays are in What’s on. */}
        {w.live.map((l) => (
          <button
            key={l.key}
            type="button"
            onClick={() => choose({ kind: 'live', ref: l.key })}
            className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${same(current, { kind: 'live', ref: l.key }) ? 'border-gold text-gold' : 'border-card-border hover:border-gold/50'}`}
          >
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent-red" />
            {l.rsn}
          </button>
        ))}
      </div>
      {w.recording !== false && <BetaTag />}
      {hostChip}
      <button
        type="button"
        role="switch"
        aria-checked={follow}
        onClick={() => followCall(!follow)}
        title={follow ? 'Everyone here watches the same thing. Switch off to watch on your own.' : 'Watching on your own. Switch on to watch what the call watches.'}
        className={`shrink-0 rounded-lg border px-2.5 py-1 text-xs ${follow ? 'border-gold/60 text-gold' : 'border-card-border text-text-muted hover:border-gold/50'}`}
      >
        {follow ? 'Following the call' : 'On your own'}
      </button>
    </div>
  );

  if (current && !browsing) {
    const back = () => setBrowsing(true);
    return (
      <div className="fixed inset-0 z-[200] flex flex-col bg-background text-foreground">
        {bar}
        {note && <p className="shrink-0 bg-card-bg px-3 py-1 text-xs text-text-muted [@media(max-height:320px)]:hidden">{note}</p>}
        {/* A transform makes this box the frame for the players' own full-screen (fixed) layout. */}
        <div className="relative min-h-0 flex-1 [transform:translateZ(0)]">
          {blocked ? (
            <div className="mx-auto max-w-sm px-4 py-16 text-center">
              <h2 className="text-base font-semibold">You can’t watch this one</h2>
              <p className="mt-2 text-sm text-text-muted">The call is watching something for its clan only. Pick something else to watch on your own.</p>
              <button type="button" onClick={back} className="mt-4 rounded-lg border border-card-border px-3 py-1.5 text-sm hover:border-gold/50">
                What’s on
              </button>
            </div>
          ) : (
            <Showing key={`${current.kind}:${current.ref}`} pick={current} label={label(current) ?? ''} onBack={back} />
          )}
        </div>
      </div>
    );
  }

  const nothing = !w.live.length && !w.clips.length;
  const item = (key: string, pick: Pick, title: string, sub: string | null) => (
    <li key={key}>
      <button
        type="button"
        onClick={() => choose(pick)}
        className={`flex w-full items-center gap-3 rounded-xl border bg-card-bg px-4 py-3 text-left hover:border-gold/50 [@media(max-height:320px)]:rounded-lg [@media(max-height:320px)]:px-2.5 [@media(max-height:320px)]:py-1.5 [@media(max-height:320px)]:text-sm ${same(current, pick) ? 'border-gold/60' : 'border-card-border'}`}
      >
        <span className="flex-1 truncate font-semibold">{title}</span>
        {sub && <span className="shrink-0 text-xs text-text-muted">{sub}</span>}
      </button>
    </li>
  );
  const section = (title: React.ReactNode, items: React.ReactNode[]) =>
    items.length > 0 && (
      <section className="mt-6 [@media(max-height:320px)]:mt-3">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold [@media(max-height:320px)]:mb-1 [@media(max-height:320px)]:text-xs">{title}</h2>
        <ul className="space-y-2 [@media(max-height:320px)]:space-y-1">{items}</ul>
      </section>
    );
  return (
    <Frame>
      <main className="mx-auto max-w-2xl px-4 py-6 [@media(max-height:320px)]:px-2 [@media(max-height:320px)]:py-2">
        <div className="flex items-center gap-2.5">
          <h1 className="flex flex-1 items-center gap-2.5 text-xl font-semibold [@media(max-height:320px)]:text-base">
            <span className="molten h-6 w-1 shrink-0 rounded-sm" />
            {w.here ? w.here.name : 'Anvil'}
          </h1>
          {w.recording !== false && <BetaTag />}
          {hostChip}
          {current && (
            <button type="button" onClick={() => setBrowsing(false)} className="rounded-lg border border-card-border px-3 py-1 text-xs hover:border-gold/50">
              Back to {label(current)}
            </button>
          )}
        </div>
        <p className="mt-1 text-xs text-text-muted [@media(max-height:320px)]:hidden">
          {!follow
            ? 'You’re watching on your own: picks here only change your screen.'
            : canSwitch
              ? 'Whatever you pick, everyone following the call switches to it.'
              : `${nameOf(w.host)} is hosting and picks what the call watches. Anything you pick here is just on your screen.`}
        </p>
        {note && <p className="mt-2 text-xs text-text-muted">{note}</p>}
        {section(
          <>
            <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-accent-red" />
            Live now
          </>,
          w.live.map((s) => item(`live:${s.key}`, { kind: 'live', ref: s.key }, s.rsn, s.clan ? `${s.clan}, ${s.note.toLowerCase()}` : s.note)),
        )}
        {section(
          w.recording === false ? 'Clips' : 'Replays',
          // The 3D replay first; a clip's video only when it has no replay.
          w.clips.flatMap((c) => {
            const sub = [c.rsn, c.clan].filter(Boolean).join(', ');
            if (c.replay) return [item(`replay:${c.id}`, { kind: 'replay', ref: String(c.id) }, c.label, sub)];
            if (c.video) return [item(`clip:${c.id}`, { kind: 'clip', ref: String(c.id) }, c.label, `${sub}, video`)];
            return [];
          }),
        )}
        {nothing && (
          <p className="mt-6 text-sm text-text-muted [@media(max-height:320px)]:mt-3 [@media(max-height:320px)]:text-xs">
            {w.recording === false
              ? w.signedIn
                ? 'No recent clips in your clans yet.'
                : 'Nothing to watch here yet.'
              : w.signedIn
                ? 'Nobody is live and there are no recent clips in your clans. When someone goes live on Anvil, they show up here.'
                : 'Nobody is live on Anvil right now.'}
          </p>
        )}
      </main>
    </Frame>
  );
}

/** One thing being watched: a stream in the live player, a clip's video, or a replay in 3D. */
function Showing({ pick, label, onBack }: { pick: Pick; label: string; onBack: () => void }) {
  const [state, setState] = useState<StreamState | null | 'gone'>(null);
  useEffect(() => {
    if (pick.kind !== 'live') return;
    let live = true;
    getJson<StreamState>(`/api/activity/live?key=${encodeURIComponent(pick.ref)}`).then((s) => {
      if (live) setState(s ?? 'gone');
    });
    return () => {
      live = false;
    };
  }, [pick.kind, pick.ref]);
  if (pick.kind === 'clip') {
    return (
      <div className="flex h-full items-center justify-center bg-black">
        <div className="w-full max-w-5xl">
          <ClipPlayer src={`/api/clips/${pick.ref}`} label={label} />
        </div>
      </div>
    );
  }
  if (pick.kind === 'replay') return <Replay3DViewer id={Number(pick.ref)} fixture={false} autoplay hud />;
  if (state === null) return <p className="p-8 text-center text-sm text-text-muted">Loading the stream…</p>;
  if (state === 'gone') return <p className="p-8 text-center text-sm text-text-muted">This stream has ended, or it’s for its clan only.</p>;
  return <LivePlayer initial={state} onBack={onBack} />;
}
