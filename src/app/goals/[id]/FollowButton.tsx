'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** Follow a goals board: a Discord DM when one of its goals is done (lib/goalViewers). */
export default function FollowButton({ boardId, following, followers, loginHref }: { boardId: number; following: boolean | null; followers: number; loginHref: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const label = followers === 1 ? '1 follower' : `${followers.toLocaleString('en-US')} followers`;
  if (following === null) {
    return (
      <a href={loginHref} /* clan-prefix: platform -- the apex sign-in */ className="inline-flex items-center gap-2 rounded-full border border-card-border px-4 py-1.5 text-sm font-semibold hover:border-gold/50">
        Follow <span className="font-normal text-text-muted">{label}</span>
      </a>
    );
  }
  return (
    <button
      type="button"
      disabled={busy}
      aria-pressed={following}
      title={following ? 'You get a Discord DM when a goal is done' : 'Get a Discord DM when a goal is done'}
      onClick={async () => {
        setBusy(true);
        await fetch(`/api/goals/boards/${boardId}/viewers`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: following ? 'unfollow' : 'follow' }),
        }).catch(() => null);
        setBusy(false);
        router.refresh();
      }}
      className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-semibold transition-colors disabled:opacity-60 ${
        following ? 'border-gold bg-gold/15 text-gold' : 'border-card-border hover:border-gold/50'
      }`}
    >
      {following ? 'Following' : 'Follow'} <span className="font-normal text-text-muted">{label}</span>
    </button>
  );
}
