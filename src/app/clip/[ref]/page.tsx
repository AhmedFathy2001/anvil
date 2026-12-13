import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import ClipWatch from '@/components/live/ClipWatch';
import { readStartS } from '@/lib/liveViewerRules';

import { ClipMissing, loadClip } from '../loadClip';
import { requireRecording } from '@/lib/recordingSwitch';

type Params = { params: Promise<{ ref: string }>; searchParams: Promise<{ t?: string }> };

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Clip on Anvil', robots: { index: false } };

/**
 * An unlisted or clan clip cut from a live stream, by its long unguessable code (/clip/<code>). It
 * plays as a clip, never as the live stream. A public clip lives under its streamer's name
 * (/clip/<name>/<short>); its short code alone here goes there.
 */
export default async function ClipByCodePage({ params, searchParams }: Params) {
  // Off for this viewer (lib/recordingSwitch): a 404, like a page that isn't there.
  await requireRecording();
  const [{ ref }, sp] = await Promise.all([params, searchParams]);
  const got = await loadClip(ref);
  if (!got) return <ClipMissing />;
  if (got.card.path !== `/clip/${ref}`) redirect(`${got.card.path}${sp.t ? `?t=${readStartS(sp.t)}` : ''}`);
  return <ClipWatch clip={got.card} startS={readStartS(sp.t)} />;
}
