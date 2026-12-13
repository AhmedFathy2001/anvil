import type { Metadata } from 'next';

import GroupsManager from '@/components/live/group/GroupsManager';
import { requireRecording } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Co-stream groups on Anvil', robots: { index: false } };

/** A streamer's co-stream groups: make one, ask players in by character name, answer the asks they got. */
export default async function GroupsPage() {
  await requireRecording();
  return <GroupsManager />;
}
