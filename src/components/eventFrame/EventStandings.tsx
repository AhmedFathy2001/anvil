import type { ReactNode } from 'react';

import StandingsHiddenNotice from '@/components/StandingsHiddenNotice';
import type { StandingsCurtainInfo } from '@/lib/standingsVisibility';
import FrameTitle from './FrameTitle';

/**
 * The standings heading every board shares: "Standings", or "Your team" while the curtain hides
 * rivals, with the curtain notice under it. The rows are the board type's own (a scoreboard, race
 * lines, fleets), passed as children.
 */
export default function EventStandings({
  curtain,
  ownTeamNames,
  titleClassName = 'mb-4',
  children,
}: {
  curtain?: StandingsCurtainInfo | null;
  /** The viewer's own teams: shown under the curtain, and what turns the heading to "Your team". */
  ownTeamNames: string[];
  titleClassName?: string;
  children: ReactNode;
}) {
  return (
    <>
      <FrameTitle className={titleClassName}>{curtain && ownTeamNames.length > 0 ? 'Your team' : 'Standings'}</FrameTitle>
      {curtain && <StandingsHiddenNotice curtain={curtain} ownTeamNames={ownTeamNames} className="mb-4" />}
      {children}
    </>
  );
}
