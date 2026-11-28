import ClanLink from '@/components/ClanLink';
import type { Badge, MatchResult, Side, Target, TargetChallenge } from '@/lib/compareMatch';
import { SIDE } from './CompareParts';
import { Crown } from './RoundTabs';

// The match's server-drawn pieces: the scoreline, the titles each side earned, and what's within reach.

/** The scoreline across the top: rounds won, the crown on the winner, and the verdict in words. */
export function MatchBanner({ match, nameA, nameB }: { match: MatchResult; nameA: string; nameB: string }) {
  const verdict =
    match.winner === 'a'
      ? `${nameA} takes it ${match.a}-${match.b}`
      : match.winner === 'b'
        ? `${nameB} takes it ${match.b}-${match.a}`
        : match.winner === 'tie'
          ? `All square at ${match.a}-${match.b}`
          : 'Nothing to settle yet';
  return (
    <div className="relative overflow-hidden rounded-xl border border-card-border bg-card-bg px-4 py-5 text-center">
      {/* The winner's colour washes in from their side. */}
      {match.winner === 'a' && <div className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-gold/15 to-transparent" aria-hidden />}
      {match.winner === 'b' && <div className="pointer-events-none absolute inset-y-0 right-0 w-1/2 bg-gradient-to-l from-[#8fb4d4]/15 to-transparent" aria-hidden />}
      <div className="relative text-[11px] uppercase tracking-[0.3em] text-text-dim">Match</div>
      <div className="relative mt-1 flex items-center justify-center gap-4 font-mono text-5xl font-bold tabular-nums">
        <span className={match.winner === 'a' ? SIDE.a.text : 'text-text-muted'}>
          {match.winner === 'a' && <Crown className="!h-6 !w-6" />}
          {match.a}
        </span>
        <span className="text-2xl text-text-dim">:</span>
        <span className={match.winner === 'b' ? SIDE.b.text : 'text-text-muted'}>
          {match.b}
          {match.winner === 'b' && <Crown className="!h-6 !w-6" />}
        </span>
      </div>
      <div className="relative mt-1 text-sm text-text-muted">{verdict}, best of {match.rounds.length} rounds</div>
    </div>
  );
}

/** The titles one side earned, as small plaques under their name. */
export function BadgeRow({ badges, side, align }: { badges: Badge[]; side: Side; align: 'left' | 'right' }) {
  const mine = badges.filter((b) => b.side === side);
  if (mine.length === 0) return null;
  return (
    <div className={`mt-2 flex flex-wrap gap-1.5 ${align === 'right' ? 'justify-end' : ''}`}>
      {mine.map((b) => (
        <span
          key={b.key}
          title={b.why}
          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${
            side === 'a' ? 'border-gold/40 bg-gold/10 text-gold' : 'border-[#8fb4d4]/40 bg-[#8fb4d4]/10 text-[#8fb4d4]'
          }`}
        >
          {b.title}
        </span>
      ))}
    </div>
  );
}

function challengeHref(rsn: string, c: TargetChallenge): string {
  const q = new URLSearchParams({ rsn, kind: c.kind });
  if (c.kind === 'drop') {
    q.set('item', String(c.item.id));
    q.set('itemName', c.item.name);
  } else q.set('stat', c.stat);
  // clan-prefix: platform -- head-to-head lives on the apex
  return `/challenges?${q.toString()}`;
}

/**
 * What each side could take back soon, side by side. A target the viewer can chase themselves (it is
 * their character) offers a head-to-head on it: the other player still has to accept.
 */
export function WithinReach({
  targets,
  names,
  canChallenge,
}: {
  targets: Target[];
  names: { a: string; b: string };
  canChallenge: { a: boolean; b: boolean };
}) {
  if (targets.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-center gap-2.5 text-lg font-semibold">
        <span className="h-5 w-1 rounded-full bg-gold" />
        Within reach
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {(['a', 'b'] as const).map((s) => {
          const mine = targets.filter((t) => t.side === s);
          return (
            <div key={s} className="flex flex-col gap-2">
              <div className={`text-xs font-semibold ${SIDE[s].text}`}>{names[s]} can</div>
              {mine.length === 0 ? (
                <p className="rounded-xl border border-dashed border-card-border px-4 py-3 text-xs text-text-dim">Nothing close: every gap is a long one.</p>
              ) : (
                mine.map((t) => (
                  <div key={t.text} className="flex items-center gap-3 rounded-xl border border-card-border bg-card-bg px-4 py-2.5">
                    <div className="flex h-9 w-1 shrink-0 flex-col justify-end overflow-hidden rounded-full bg-brown-light/60" aria-hidden>
                      <div className={`w-full ${SIDE[s].bg}`} style={{ height: `${Math.round(Math.min(1, Math.max(0.1, t.close)) * 100)}%`}} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm">{t.text}</div>
                      <div className="font-mono text-xs text-text-dim">{t.detail}</div>
                    </div>
                    {t.challenge && canChallenge[s] && (
                      <ClanLink
                        href={challengeHref(names[s === 'a' ? 'b' : 'a'], t.challenge)}
                        className="shrink-0 rounded-lg border border-gold/40 px-2.5 py-1 text-xs text-gold hover:bg-gold/10"
                      >
                        Challenge
                      </ClanLink>
                    )}
                  </div>
                ))
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
