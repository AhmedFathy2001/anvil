'use client';

import { useEffect, useRef, useState } from 'react';

import { clanFetch } from '@/lib/clanFetch';

interface Home {
  clan: { name: string; home: string } | null;
  boards: { id: number; name: string; path: string }[];
  weeklies: { id: number; title: string; path: string }[];
  streams: { key: string; rsn: string; note: string; path: string }[];
  signedIn: boolean;
  open: string | null;
}

type Sdk = import('@discord/embedded-app-sdk').DiscordSDK;
type Phase = { at: 'outside' } | { at: 'starting'; step: string } | { at: 'failed'; why: string } | { at: 'ready'; home: Home };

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
 * The Activity: start the SDK, sign in, then a home list of what's running and a viewer that shows
 * the site's own page for the thing picked (a board, a weekly, a live stream).
 */
export default function ActivityApp({ clientId }: { clientId: string | null }) {
  const [phase, setPhase] = useState<Phase>({ at: 'starting', step: 'Loading Anvil' });
  const [view, setView] = useState<{ path: string; label: string } | null>(null);
  const sdkRef = useRef<Sdk | null>(null);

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
        step('Loading what’s on');
        const home = await within(getJson<Home>(`/api/activity/home?guild=${encodeURIComponent(sdk.guildId ?? '')}`), 'loading what’s on');
        if (!home) throw new Error('Anvil couldn’t load what’s on.');
        if (!live) return;
        setPhase({ at: 'ready', home });
        if (home.open) setView({ path: home.open, label: 'Back' });
      } catch (e) {
        if (live) setPhase({ at: 'failed', why: e instanceof Error ? e.message : 'Something went wrong.' });
      }
    })();
    return () => {
      live = false;
    };
  }, [clientId]);

  // What the person's Discord profile says while they're in here.
  useEffect(() => {
    const sdk = sdkRef.current;
    if (!sdk || phase.at !== 'ready') return;
    const clan = phase.home.clan?.name;
    const details = view ? `Watching ${view.label}` : clan ? `Checking ${clan}` : 'On Anvil';
    sdk.commands.setActivity({ activity: { type: 0, details: details.slice(0, 120), state: clan ? clan.slice(0, 120) : undefined } }).catch(() => null);
  }, [phase, view]);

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

  const { home } = phase;
  if (view) {
    return (
      <div className="fixed inset-0 z-[200] flex flex-col bg-background text-foreground">
        <div className="flex items-center gap-3 border-b border-card-border bg-card-bg px-3 py-2">
          <button type="button" onClick={() => setView(null)} className="rounded-lg border border-card-border px-3 py-1 text-xs hover:border-gold/50">
            ◀ What’s on
          </button>
          <span className="truncate text-sm text-text-muted">{view.label}</span>
        </div>
        <iframe key={view.path} src={view.path} title={view.label} className="w-full flex-1 border-0" />
      </div>
    );
  }

  const nothing = !home.boards.length && !home.weeklies.length && !home.streams.length;
  const item = (path: string, label: string, note?: string) => (
    <li key={path}>
      <button
        type="button"
        onClick={() => setView({ path, label })}
        className="flex w-full items-center gap-3 rounded-xl border border-card-border bg-card-bg px-4 py-3 text-left hover:border-gold/50"
      >
        <span className="flex-1 font-semibold">{label}</span>
        {note && <span className="text-xs text-text-muted">{note}</span>}
      </button>
    </li>
  );
  return (
    <Frame>
    <main className="mx-auto max-w-2xl px-4 py-6">
      <h1 className="flex items-center gap-2.5 text-xl font-semibold">
        <span className="molten h-6 w-1 shrink-0 rounded-sm" />
        {home.clan ? home.clan.name : 'Anvil'}
      </h1>
      {!home.clan && <p className="mt-2 text-sm text-text-muted">This server isn’t a clan on Anvil yet, so there’s nothing of its own to show.</p>}
      {home.streams.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-accent-red" />
            Live now
          </h2>
          <ul className="space-y-2">{home.streams.map((s) => item(s.path, s.rsn, s.note))}</ul>
        </section>
      )}
      {home.boards.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-sm font-semibold">Boards running</h2>
          <ul className="space-y-2">{home.boards.map((b) => item(b.path, b.name))}</ul>
        </section>
      )}
      {home.weeklies.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-sm font-semibold">This week</h2>
          <ul className="space-y-2">{home.weeklies.map((w) => item(w.path, w.title))}</ul>
        </section>
      )}
      {home.clan && (
        <section className="mt-6">
          <ul className="space-y-2">{item(home.clan.home, 'The clan home', 'your rank, polls and more')}</ul>
        </section>
      )}
      {home.clan && nothing && <p className="mt-6 text-sm text-text-muted">Nothing is running right now.</p>}
    </main>
    </Frame>
  );
}
