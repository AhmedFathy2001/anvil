'use client';

import LiveFollowButton, { type FollowView } from '@/components/live/LiveFollowButton';

export type { FollowView };

/**
 * Follow a player, with the go-live bell once followed, wherever they are shown (Watch's cards today; the
 * clip, replay and profile pages next). One system: lib/liveFollow and its routes, the same button the
 * live page draws. `target` is their running stream's key when there is one, else their name (the route
 * finds a streamer this viewer may watch, and answers 404 for anyone else). `initial` comes from
 * lib/followViews; null on their own card, where nothing is drawn. Signed out it asks them to sign in.
 */
export default function FollowButton({ target, initial, signedIn, compact = false }: { target: { key: string } | { name: string }; initial: FollowView | null; signedIn: boolean; compact?: boolean }) {
  if (signedIn && !initial) return null;
  return <LiveFollowButton target={target} initial={initial} signedIn={signedIn} compact={compact} />;
}
