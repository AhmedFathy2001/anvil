import { redirect } from 'next/navigation';

/** The 3D viewer moved to /replay/:id (the old top-down player is gone); links already shared keep working. */
export default async function Replay3DRedirect({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fixture?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  redirect(`/replay/${encodeURIComponent(id)}${sp.fixture === '1' ? '?fixture=1' : ''}`);
}
