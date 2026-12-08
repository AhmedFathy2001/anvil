import type { Metadata } from 'next';

import Replay3DViewer from '@/components/Replay3DViewer';

export const metadata: Metadata = { title: 'Replay', robots: { index: false } };

/**
 * A clip's scene replay played in 3D from the game cache (lib/replay3d), with the player's interface
 * and the clip maker. Who may see it is decided by /api/replays/:id, owner only
 * `?fixture=1` (development only) draws a built-in sample instead, with no database or login.
 */
export default async function ReplayPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fixture?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const fixture = process.env.NODE_ENV !== 'production' && sp.fixture === '1';
  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-4 flex items-center gap-3">
        <span className="h-5 w-1 bg-gold" />
        <h1 className="text-xl font-semibold">Replay</h1>
      </div>
      <Replay3DViewer id={Number(id)} fixture={fixture} />
    </main>
  );
}
