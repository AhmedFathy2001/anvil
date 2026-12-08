import type { Metadata } from 'next';

import ReplayPlayer from '@/components/ReplayPlayer';

export const metadata: Metadata = { title: 'Replay', robots: { index: false } };

/** A clip's scene replay, drawn from the plugin's tick record (lib/clipReplay). Who may see it is decided by /api/replays/:id. */
export default async function ReplayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-4 flex items-center gap-3">
        <span className="h-5 w-1 bg-gold" />
        <h1 className="text-xl font-semibold">Replay</h1>
        {/* eslint-disable-next-line clan-scope/clan-prefix -- replays are a site-wide route, never under a clan path */}
        <a href={`/replay/${id}/3d`} className="ml-auto rounded-md border border-card-border px-3 py-1 text-sm hover:border-gold">
          Watch in 3D
        </a>
      </div>
      <ReplayPlayer id={Number(id)} />
    </main>
  );
}
