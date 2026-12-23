// A challenge event's standings (lib/eventModes 'challenge'): every challenge with its leaderboard,
// above the board. Each leaderboard is the tile popup's own (components/board/CompeteStandings).

import CompeteStandings from '@/components/board/CompeteStandings';

export default function ChallengeBoard({ eventId, ended, challenges, onOpen }: { eventId: number; ended: boolean; /** Manage: a challenge's name opens its tile. */ onOpen?: (tileId: number) => void; challenges: { id: number; label: string; compete: string | null; prizes?: string | null }[] }) {
  if (challenges.length === 0) return null;
  return (
    <section className="mb-6 space-y-3" aria-labelledby="challenge-standings">
      <div className="flex items-center gap-2">
        <div className="w-1 h-5 bg-gold rounded" />
        <h2 id="challenge-standings" className="text-lg font-semibold">{ended ? 'Final standings' : 'Challenge standings'}</h2>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {challenges.map((c) => (
          <div key={c.id} className="border border-card-border rounded-xl bg-card-bg p-4 space-y-2">
            <h3 className="font-semibold text-foreground">
              {onOpen ? (
                <button type="button" onClick={() => onOpen(c.id)} className="min-h-9 text-left underline-offset-4 hover:text-gold hover:underline">
                  {c.label}
                </button>
              ) : (
                c.label
              )}
            </h3>
            {/* What each place wins: its points, and any coin prize from the clan coffer (lib/challengePrizes). */}
            {c.prizes && <p className="text-xs text-text-muted">{c.prizes}</p>}
            <CompeteStandings eventId={eventId} tileId={c.id} measure={c.compete} ended={ended} />
          </div>
        ))}
      </div>
    </section>
  );
}
