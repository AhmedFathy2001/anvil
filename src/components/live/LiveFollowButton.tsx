'use client';

import { useState } from 'react';

import ClanLink from '@/components/ClanLink';
import { clanFetch } from '@/lib/clanFetch';
import { followersLabel } from '@/lib/liveFollowRules';

export interface FollowView {
  following: boolean;
  alerts: boolean;
  followers: number;
}

const BTN = 'inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-semibold disabled:opacity-50';

/**
 * Follow a streamer, and their go-live bell (POST /api/live/:key/follow, or /api/live/follow by name on
 * an offline page). Signed out it asks them to sign in; on their own stream it isn't drawn.
 */
export default function LiveFollowButton({ target, initial, signedIn, compact = false }: { target: { key: string } | { name: string }; initial: FollowView | null; signedIn: boolean; compact?: boolean }) {
  const [state, setState] = useState<FollowView | null>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!signedIn) {
    return (
      <ClanLink href="/login" className={`${BTN} border-gold/50 text-gold hover:bg-gold/10`} title="Sign in to follow and hear when they go live">
        <HeartIcon filled={false} />
        Follow
      </ClanLink>
    );
  }
  if (!state) return null;
  const send = async (change: { follow: boolean } | { alerts: boolean }) => {
    setBusy(true);
    setErr(null);
    const url = 'key' in target ? `/api/live/${target.key}/follow` : '/api/live/follow';
    const body = 'key' in target ? change : { name: target.name, ...change };
    const r = await clanFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as (FollowView & { error?: string }) | null) : null;
    setBusy(false);
    if (!r?.ok || !j || typeof j.following !== 'boolean') {
      setErr(j?.error ?? 'Could not reach Anvil.');
      return;
    }
    setState({ following: j.following, alerts: j.alerts, followers: j.followers });
  };
  return (
    <span className="inline-flex items-center gap-1" data-testid="live-follow">
      <button
        type="button"
        disabled={busy}
        onClick={() => void send({ follow: !state.following })}
        aria-pressed={state.following}
        title={state.following ? `Unfollow. ${followersLabel(state.followers)}.` : `${followersLabel(state.followers)}. Follow to hear when they go live.`}
        className={`${BTN} ${state.following ? 'border-card-border text-foreground hover:border-accent-red/50 hover:text-accent-red' : 'border-gold/50 text-gold hover:bg-gold/10'}`}
      >
        <HeartIcon filled={state.following} />
        {state.following ? 'Following' : 'Follow'}
        {!compact && state.followers > 0 && <span className="font-normal tabular-nums text-text-muted">{state.followers}</span>}
      </button>
      {state.following && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void send({ alerts: !state.alerts })}
          aria-pressed={state.alerts}
          aria-label={state.alerts ? 'Go-live alerts on. Turn off' : 'Go-live alerts off. Turn on'}
          title={state.alerts ? 'You hear when they go live (here and in Discord). Press to stop.' : 'Alerts off for this streamer. Press to hear when they go live.'}
          className={`inline-flex h-8 w-8 items-center justify-center rounded-md border disabled:opacity-50 ${state.alerts ? 'border-gold/50 text-gold hover:bg-gold/10' : 'border-card-border text-text-muted hover:text-foreground'}`}
          data-testid="live-follow-bell"
        >
          <BellIcon on={state.alerts} />
        </button>
      )}
      {err && <span className="text-[11px] text-accent-red">{err}</span>}
    </span>
  );
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width={13} height={13} aria-hidden fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2}>
      <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" strokeLinejoin="round" />
    </svg>
  );
}

function BellIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width={14} height={14} aria-hidden fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" fill={on ? 'currentColor' : 'none'} />
      <path d="M10 20a2 2 0 0 0 4 0" />
      {!on && <path d="M4 4l16 16" />}
    </svg>
  );
}
