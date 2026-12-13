// The panel's Discover card (lib/discoverRules picks the tip, lib/discover reads it): one tip about
// Anvil Reel or a part of the site, at the foot of the home page. Pure.
//
// Plain words and at most one link, to a page on this site. The Reel tip says where to find Reel in
// words: the plugin can't open the Plugin Hub, and never looks for other plugins itself.

import type { DiscoverTip } from '@/lib/discoverRules';
import { type Action, type Node, gap, muted, row, text } from './nodes';
import { CARD_W, FAINT, SOFT, link, section } from './sections';

export interface DiscoverCard {
  tip: Pick<DiscoverTip, 'key' | 'title' | 'body' | 'how' | 'path' | 'linkLabel'>;
  /** Tips in the rotation now: "Next tip" only when there is another. */
  of: number;
}

/** `ctx` rides on each action so the answer is the same home page (the clan picked, Auto or not). */
export function discoverCard(d: DiscoverCard, ctx: Record<string, string>): Node {
  const post = (act: string, extra: Record<string, string> = {}): Action => ({ a: 'post', act, args: { ...ctx, ...extra } });
  const hide = post('discover-hide', { key: d.tip.key });
  const off = post('discover-off');
  const foot = row(
    d.tip.path && d.tip.linkLabel ? link(d.tip.linkLabel, { a: 'site', path: d.tip.path }, 'Opens on the Anvil site') : undefined,
    undefined,
    d.of > 1 ? text('Next tip', FAINT, { font: 'small', on: post('discover-next'), tip: 'Show another tip' }) : undefined,
    { gap: 6 },
  );
  return section(
    [
      row(
        text('Discover', 'brand', { font: 'small' }),
        undefined,
        muted('Hide', { font: 'small', on: hide, tip: 'Hide this tip. Turn tips off in the menu, or on Anvil in Settings, In game.' }),
      ),
      gap(2),
      text(d.tip.title, 'white', { font: 'bold', wrap: CARD_W }),
      muted(d.tip.body, { wrap: CARD_W }),
      d.tip.how ? text(d.tip.how, SOFT, { font: 'small', wrap: CARD_W }) : null,
      gap(2),
      foot,
    ],
    {
      menu: [
        { label: 'Hide this tip', on: hide },
        { label: 'Turn off tips', on: off },
      ],
    },
  );
}
