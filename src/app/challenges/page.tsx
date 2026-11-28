import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

import ClanLink from '@/components/ClanLink';
import { isApexHost } from '@/lib/clanContext';
import { verifyUser } from '@/lib/auth';
import { capForPlayer, challengesForPlayer, getH2hPrefsView, myH2hCharacters, openCount, recordForPlayer } from '@/lib/h2h';
import ChallengesClient from './ChallengesClient';
import { H2H_KINDS, type H2hKind } from '@/lib/h2hRules';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Head-to-head challenges',
  description: 'Challenge a friend one on one: first to a drop, or most kills or XP in a set time. Anvil tracks you both and calls the winner.',
};

// Head-to-head challenges (lib/h2h): a person's, across every clan, so apex only like /supporter.
export default async function ChallengesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!isApexHost((await headers()).get('host'))) notFound();
  const session = await verifyUser();
  const sp = await searchParams;
  const vs = typeof sp.rsn === 'string' ? sp.rsn.slice(0, 20) : '';
  // From /compare's "Challenge" on a gap: the race is filled in; the sender still checks and sends,
  // and nothing starts until the other side accepts.
  const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');
  const presetKind = (H2H_KINDS as readonly string[]).includes(str(sp.kind, 8)) ? (str(sp.kind, 8) as H2hKind) : null;
  const presetItemId = Number(str(sp.item, 8));
  const preset = {
    kind: presetKind,
    statKey: presetKind === 'kc' || presetKind === 'xp' ? str(sp.stat, 40).replace(/[^A-Za-z0-9_]/g, '') : '',
    item: presetKind === 'drop' && Number.isInteger(presetItemId) && presetItemId > 0 && str(sp.itemName, 80)
      ? { id: presetItemId, name: str(sp.itemName, 80) }
      : null,
  };

  if (!session?.playerId) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-16 text-center">
        <h1 className="display display-lg text-[clamp(1.7rem,4vw,2.2rem)] font-semibold">Head-to-head</h1>
        <p className="mx-auto mt-3 max-w-[52ch] text-text-muted">
          Challenge a friend one on one: first to a drop, or most kills or XP in a set time. Anvil tracks you both and
          calls the winner. Just for bragging rights, never for stakes.
        </p>
        <ClanLink
          href={`/login?return=${encodeURIComponent(vs ? `/challenges?rsn=${encodeURIComponent(vs)}` : '/challenges')}`}
          className="mt-6 inline-block rounded-lg bg-gold px-4 py-2 font-semibold text-brown-dark transition-colors hover:bg-gold-light"
        >
          Sign in to challenge someone
        </ClanLink>
      </div>
    );
  }

  const [challenges, record, cap, open, prefs, characters] = await Promise.all([
    challengesForPlayer(session.playerId),
    recordForPlayer(session.playerId, false),
    capForPlayer(session.playerId),
    openCount(session.playerId),
    getH2hPrefsView(session.playerId),
    myH2hCharacters(session.playerId),
  ]);

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10">
      <ChallengesClient
        initial={{ challenges, record, cap, open, prefs, characters }}
        presetOpponent={vs}
        preset={preset}
      />
    </div>
  );
}
