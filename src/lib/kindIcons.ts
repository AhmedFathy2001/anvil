import type { HubKind } from '@/lib/eventsHub';
import { itemIconUrl } from '@/lib/tileIcons';

/**
 * A game item for each kind of event, for a row whose event has no picture of its own. A week draws its
 * skill or boss instead (lib/tileIcons competitionIconUrl); these stand in only when that has none.
 */
const ITEM: Record<HubKind, number> = {
  classic: 3853, // games necklace
  leagues: 2677, // clue scroll
  race: 88, // boots of lightness
  showdown: 2575, // watch
  luckydraw: 405, // casket
  bounty: 1004, // coins
  ladder: 954, // rope
  battleship: 2, // cannonball
  territory: 2576, // chart
  elimination: 4587, // dragon scimitar
  snakes: 964, // skull
  challenge: 1289, // rune sword
  sotw: 3853,
  botw: 13652,
  hunt: 6199, // mystery box
  rush: 13652, // dragon claws
  eff: 2575,
};

export const kindIconUrl = (kind: HubKind): string => itemIconUrl(ITEM[kind] ?? ITEM.classic);
