import type { Metadata } from 'next';
import ClanLink from '@/components/ClanLink';

import Replay3DViewer from '@/components/Replay3DViewer';

export const metadata: Metadata = { title: 'Replay in 3D', robots: { index: false } };

/**
 * A clip's scene replay played in 3D from the game cache (lib/replay3d), with the player's interface
 * and the clip maker. Who may see it is decided by /api/replays/:id, as for the 2D player.
 * `?fixture=1` (development only) draws a built-in sample instead, with no database or login.
 */
export default async function Replay3DPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fixture?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const fixture = process.env.NODE_ENV !== 'production' && sp.fixture === '1';
  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-4 flex items-center gap-3">
        <span className="h-5 w-1 bg-gold" />
        <h1 className="text-xl font-semibold">Replay in 3D</h1>
        {!fixture && (
          <ClanLink href={`/replay/${id}`} className="ml-auto text-sm text-white/60 hover:text-gold">
            Top-down view
          </ClanLink>
        )}
      </div>
      <Replay3DViewer id={Number(id)} fixture={fixture} />
    </main>
  );
}
