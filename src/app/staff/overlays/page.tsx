import { notFound } from 'next/navigation';

import { overlayGaps } from '@/lib/overlayGaps';
import { requirePlatformPage } from '@/lib/platformAccess';

export const dynamic = 'force-dynamic';

/**
 * Overlays seen but not drawn (lib/overlayGaps): RuneLite overlays recordings showed that the replay viewer
 * doesn't redraw yet, most people first. The list to pick the next redraw from (how to add one:
 * lib/replay3d/overlays/overlayMap). Counts only, no names of who.
 */
export default async function StaffOverlaysPage() {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const rows = await overlayGaps();
  return (
    <div className="max-w-4xl">
      <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold text-gold">
        <span className="h-6 w-1 rounded-full bg-gold" />
        Overlays seen but not drawn
      </h1>
      <p className="mb-6 text-sm text-text-muted">
        RuneLite overlays that were on screen in recordings and live streams, which replays don&rsquo;t redraw yet. People counts each
        person once per overlay.
      </p>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-card-border bg-card-bg p-6 text-sm text-text-muted">Nothing yet. Recordings from Anvil Reel fill this in.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-card-border bg-card-bg">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Plugin</th>
                <th className="px-4 py-2 font-medium">Overlay</th>
                <th className="px-4 py-2 text-right font-medium">People</th>
                <th className="px-4 py-2 text-right font-medium">Recordings</th>
                <th className="px-4 py-2 text-right font-medium">Last seen</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const cut = r.overlay.indexOf('/');
                return (
                  <tr key={r.overlay} className="border-t border-card-border">
                    <td className="px-4 py-2 text-text-primary">{r.overlay.slice(0, cut)}</td>
                    <td className="px-4 py-2 font-mono text-xs text-text-muted">{r.overlay.slice(cut + 1)}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-gold">{r.users}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{r.recordings}</td>
                    <td className="px-4 py-2 text-right text-xs text-text-muted">{r.lastSeenAt.slice(0, 10)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
