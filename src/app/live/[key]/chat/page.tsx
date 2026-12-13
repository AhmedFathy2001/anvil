import type { Metadata } from 'next';

import LiveChatWindow from '@/components/live/LiveChatWindow';
import { isStreamKey } from '@/lib/liveStreamRules';
import { requireRecording } from '@/lib/recordingSwitch';

type Params = { params: Promise<{ key: string }> };

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Stream chat', robots: { index: false } };

/**
 * A live stream's chat in its own small window (the watch page's pop-out, O). Who may read it is
 * who may watch the stream: the chat API asks on every load, so this page holds nothing itself.
 */
export default async function LiveChatPage({ params }: Params) {
  // Off for this viewer (lib/recordingSwitch): a 404, like a page that isn't there.
  await requireRecording();
  const key = (await params).key;
  if (!isStreamKey(key)) return <p className="p-6 text-sm text-text-muted">This chat isn&rsquo;t there.</p>;
  return <LiveChatWindow streamKey={key} />;
}
