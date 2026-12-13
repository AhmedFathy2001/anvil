import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import ClipWatch from '@/components/live/ClipWatch';
import { isNameRef, isPublicCode, readStartS } from '@/lib/liveViewerRules';

import { ClipMissing, loadClip } from '../../loadClip';
import { requireRecording } from '@/lib/recordingSwitch';

type Params = { params: Promise<{ ref: string; short: string }>; searchParams: Promise<{ t?: string }> };

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Clip on Anvil', robots: { index: false } };

/**
 * A public clip at its readable address, /clip/<streamer's name>/<short code>. The short code finds
 * only a public clip (lib/liveClips clipByCode); the name is the streamer's, and a wrong or old one
 * goes to the right address.
 */
export default async function PublicClipPage({ params, searchParams }: Params) {
  // Off for this viewer (lib/recordingSwitch): a 404, like a page that isn't there.
  await requireRecording();
  const [{ ref, short }, sp] = await Promise.all([params, searchParams]);
  if (!isNameRef(ref) || !isPublicCode(short)) return <ClipMissing />;
  const got = await loadClip(short);
  if (!got) return <ClipMissing />;
  if (got.card.path !== `/clip/${ref}/${short}`) redirect(`${got.card.path}${sp.t ? `?t=${readStartS(sp.t)}` : ''}`);
  return <ClipWatch clip={got.card} startS={readStartS(sp.t)} />;
}
