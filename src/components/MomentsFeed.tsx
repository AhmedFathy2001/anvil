import { MOMENT_EMOJI, momentSentence } from '@/lib/moments';
import { BoosterMark } from '@/components/ClanBoost';
import type { MomentRow } from '@/lib/momentsStore';
import { runTooltip, type WithRun } from '@/lib/feedRuns';
import { MomentStreamLinks } from '@/components/HighlightsStrip';
import type { SiteReactions } from '@/lib/siteReactions';
import SupporterName from '@/components/SupporterName';
import type { SupporterLook } from '@/lib/supporterStyle';
import MomentReactions from './MomentReactions';
import MomentRows from './MomentRows';
import { ClipFigure } from '@/components/ClipCard';
import type { FeedClip } from '@/lib/clipFeed';
import { interleaveByTime } from '@/lib/clipFeedRules';

/**
 * What actually happened — the pets, the drops, the deaths.
 *
 * None of it scores. That's the point: a scoreboard says who is winning and says nothing about the
 * twenty minutes somebody spent dying to the boss their tile wanted, the 99 that landed on the
 * Tuesday, or the 40M that fell out of a chest for a tile nobody had. Those are the things people
 * tell each other about afterwards, and until now the clan's Discord was the only place they existed.
 *
 * The same feed serves a board, a competition week and the clan itself — the rows are identical and
 * only the framing changes, so the caller supplies the heading and the line under it.
 *
 * Plugin-reported, so it covers whoever has it installed — the same caveat every live surface here
 * carries. A quiet feed means a quiet week or a clan that mostly plays without the plugin. Where the
 * feed is one panel among many an empty one is just clutter, so it renders nothing; where the reader
 * ASKED for it (a tab they clicked) silence needs explaining, which is what `emptyNote` is for.
 */
export default function MomentsFeed({
  moments,
  title = 'Moments',
  blurb = 'what happened while the board ran — pets, big drops and deaths. Nothing here scores.',
  emptyNote,
  streamLinks,
  reactions,
  boosters,
  looks,
  clips = [],
}: {
  /** Clips posted to the clan's clips channel over the same span (lib/clipFeed clanFeedClips), placed by time. */
  clips?: FeedClip[];
  /** Names' Supporter looks (lib/supporter supporterLooksByName): their colours and tenure badge. */
  looks?: Record<string, SupporterLook>;
  /** This clan's boosting characters by name (lib/clanBoosts boosterMarks): the Booster mark. */
  boosters?: Record<string, number>;
  /** Back-to-back repeats already collapsed (lib/feedRuns collapseMomentRuns): a run reads "×N". */
  moments: WithRun<MomentRow>[];
  title?: string;
  blurb?: string;
  emptyNote?: string;
  /** A streamed board's clip / stream links per moment id (lib/highlights linksByMoment). */
  streamLinks?: Record<number, { clipUrl: string | null; vodUrl: string | null }>;
  /** The rows' GZ / Sad / Sit (lib/siteReactions): counts for anyone, names and presses for those who may. */
  reactions?: SiteReactions;
}) {
  const empty = moments.length === 0 && clips.length === 0;
  if (empty && !emptyNote) return null;

  return (
    <section className="mb-6">
      <div className="mb-2.5 flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-[15px] font-bold">
          <span aria-hidden className="h-4 w-1 rounded-full bg-gold" />
          {title}
        </h2>
        <span className="text-[11.5px] text-text-muted">{blurb}</span>
      </div>

      {empty && (
        <p className="rounded-xl border border-card-border bg-card-bg px-4 py-6 text-center text-[13px] text-text-muted">
          {emptyNote}
        </p>
      )}

      {!empty && (
        <MomentRows
          items={interleaveByTime(moments, (m) => m.occurredAt, clips, (c) => c.at).map((x) => {
            if (x.c) return {
            // Negative: a clip's id never collides with a moment's in the list's keys.
            id: -x.c.id,
            kind: x.c.kind,
            node: (
              <div className="py-3">
                <div className="max-w-md">
                  <ClipFigure clip={x.c} compact />
                </div>
              </div>
            ),
          };
            const m = x.m;
            return {
            id: m.id,
            kind: m.kind,
            node: (
              <div className="flex items-center gap-2.5 py-2 text-[13px]">
                <span aria-hidden className="text-base leading-none">
                  {MOMENT_EMOJI[m.kind] ?? '⭐'}
                </span>
                <span className="min-w-0 flex-1 truncate text-text-muted" title={runTooltip(m.run, m.occurredAt)}>
                  {looks?.[m.rsn] ? (
                    <SupporterName
                      name={m.rsn}
                      tier={looks[m.rsn].tier}
                      style={looks[m.rsn].style}
                      tenure={looks[m.rsn].tenure ?? null}
                      plain
                      className="align-bottom font-semibold"
                    />
                  ) : (
                    <b className="font-semibold text-foreground">{m.rsn}</b>
                  )}
                  {boosters?.[m.rsn] ? <span className="mx-1 inline-flex align-[-2px]"><BoosterMark count={boosters[m.rsn]} /></span> : ' '}
                  {momentSentence(m)}
                </span>
                {detail(m) && <span className="shrink-0 text-[11px] text-text-muted/80">{detail(m)}</span>}
                <MomentStreamLinks links={streamLinks?.[m.id]} />
                {reactions?.byMoment[m.id] && (
                  <MomentReactions momentId={m.id} chips={reactions.byMoment[m.id]} canReact={reactions.canReact} target={reactions.target} />
                )}
                <span className="shrink-0 font-mono text-[10.5px] text-text-muted">{when(m.occurredAt)}</span>
              </div>
            ),
          };
          })}
        />
      )}
    </section>
  );
}

/** The supporting fact, when there is one worth the space: how rare, how deep, how much. */
function detail(m: MomentRow): string | null {
  const bits: string[] = [];
  if (m.rarityDenominator && m.rarityDenominator >= 100) bits.push(`1 in ${m.rarityDenominator.toLocaleString()}`);
  if (m.kc && m.kc > 0) bits.push(`${m.kc.toLocaleString()} KC`);
  if (m.valueGp && m.valueGp >= 1_000_000) bits.push(`${(m.valueGp / 1_000_000).toFixed(1)}M`);
  return bits.length > 0 ? bits.join(' · ') : null;
}

function when(raw: string): string {
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
