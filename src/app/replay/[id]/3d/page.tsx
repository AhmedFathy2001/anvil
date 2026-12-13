import { redirect } from 'next/navigation';
import { requireRecording } from '@/lib/recordingSwitch';

/** The 3D viewer moved to /replay/:id (the old top-down player is gone); links already shared keep working. */
export default async function Replay3DRedirect({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fixture?: string }> }) {
  // Off for this viewer (lib/recordingSwitch): a 404, like a page that isn't there.
  await requireRecording();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  redirect(`/replay/${encodeURIComponent(id)}${sp.fixture === '1' ? '?fixture=1' : ''}`);
}
