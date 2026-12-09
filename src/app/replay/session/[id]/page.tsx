import type { Metadata } from 'next';
import ClanLink from '@/components/ClanLink';

import SessionBrowser from '@/components/studio/SessionBrowser';

type Params = { params: Promise<{ id: string }> };

export const metadata: Metadata = { title: 'Recorded session', robots: { index: false } };

const validId = (raw: string) => (/^\d{1,10}$/.test(raw) && Number(raw) > 0 && Number(raw) <= 2_147_483_647 ? Number(raw) : null);

/**
 * One of your recorded sessions (lib/replaySession): pick a stretch, preview it, open it in the
 * studio. Its owner only; anyone else (or nobody signed in) sees that it isn't there.
 */
export default async function SessionPage({ params }: Params) {
  const id = validId((await params).id);
  let session = null;
  if (id) {
    try {
      const [{ verifyUser }, { sessionOverview }] = await Promise.all([import('@/lib/auth'), import('@/lib/replaySession')]);
      const viewer = await verifyUser();
      if (viewer?.userId) session = await sessionOverview(viewer.userId, id);
    } catch (e) {
      console.error('[replay-session] overview', e);
    }
  }
  if (!session) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="text-lg font-semibold">This session isn’t there</h1>
        <p className="mt-2 text-sm text-text-muted">Recorded sessions are only ever seen by the player who recorded them, and are kept for 90 days. Sign in as them to open it.</p>
        <ClanLink href="/" className="mt-6 inline-block text-sm text-gold hover:underline">
          Home
        </ClanLink>
      </main>
    );
  }
  return <SessionBrowser session={session} />;
}
