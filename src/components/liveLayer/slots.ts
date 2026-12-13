import type { ReactNode } from 'react';

import type { LiveTapeSource } from '@/lib/liveLayer/tape';

/** A tab the layer adds to the watch page's rail, after Chat and Feed. */
export interface RailExtraTab {
  id: string;
  label: string;
  render: () => ReactNode;
}

/**
 * Where a watch page (LivePlayer) mounts the Anvil layer. Every slot is optional; a page without a
 * `layer` prop is exactly as before.
 *
 *   attach      the page hands over its tape (lib/liveLayer/tape LiveTapeSource); returns the detach
 *   header      beside the streamer's name (the embed page's platform switcher)
 *   stage       inside the stage, over the 3D picture (an embedded video, the stats overlay, Catch me up)
 *   underStage  between the stage and the controls (the sync bar and the gear row)
 *   railTabs    the rail's extra tabs (Stats, Inspect, Catch me up)
 *   hideControls the 3D picture's own controls hidden (the embed page while their video is on stage)
 *   video       the streamer is live on their own channel here: the page is theirs, not Spectate (no Spectate wording)
 */
export interface LiveLayerSlots {
  attach?: (source: LiveTapeSource) => () => void;
  header?: ReactNode;
  stage?: ReactNode;
  underStage?: ReactNode;
  railTabs?: RailExtraTab[];
  railInitialTab?: string;
  hideControls?: boolean;
  video?: boolean;
}
