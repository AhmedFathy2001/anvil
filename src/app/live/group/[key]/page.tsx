import type { Metadata } from 'next';

import ClanLink from '@/components/ClanLink';
import GroupPlayer from '@/components/live/group/GroupPlayer';
import type { GroupState } from '@/lib/liveGroup';
import { isGroupKey } from '@/lib/liveGroupRules';
import { requireRecording } from '@/lib/recordingSwitch';

type Params = { params: Promise<{ key: string }> };

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Group view on Anvil', robots: { index: false } };

/**
 * Group view (lib/liveGroup): a raid team or a clan vs clan as one scene built from everyone's game data. Only
 * the members whose streams this viewer may watch are in it; a wrong key and a group that never was look the same.
 */
export default async function GroupPage({ params }: Params) {
  // Off for this viewer (lib/recordingSwitch): a 404, like a page that isn't there.
  await requireRecording();
  const key = (await params).key;
  let state: GroupState | null = null;
  if (isGroupKey(key)) {
    try {
      const [{ verifyUser }, { viewerIsClanInsider }, { groupByKey, groupState }] = await Promise.all([import('@/lib/auth'), import('@/lib/clanInsider'), import('@/lib/liveGroup')]);
      const g = await groupByKey(key);
      const viewer = await verifyUser().catch(() => null);
      if (g && !g.endedAt) state = await groupState(g, viewer?.userId ?? null, viewerIsClanInsider);
    } catch (e) {
      console.error('[live] group page', e);
    }
  }
  if (!state) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="text-lg font-semibold">This group isn&rsquo;t there</h1>
        <p className="mt-2 text-sm text-text-muted">It may have ended, or the link is wrong.</p>
        <ClanLink href="/live" className="mt-6 inline-block text-sm text-gold hover:underline">
          Live now
        </ClanLink>
      </main>
    );
  }
  return <GroupPlayer initial={state} />;
}
