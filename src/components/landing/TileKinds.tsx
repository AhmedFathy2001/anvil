import ClanLink from '@/components/ClanLink';
import { itemIconUrl, wikiImageUrl } from '@/lib/tileIcons';
import { TILE_KIND_BADGES, type TileKindKey } from '@/lib/tileKinds';

/**
 * Everything a tile can watch for, as a grid.
 *
 * DERIVED FROM THE SOURCE, not retyped. `TILE_KIND_BADGES` is what the tile authoring surfaces
 * actually offer, so the landing's count is the real count and a new kind appears here the day it
 * ships. A hand-written list of fifteen would be a claim rather than a fact, and it would be wrong
 * within a release — this project has added four tile kinds in a month.
 *
 * THE SAME SPRITES THE GAME USES. Items come from RuneLite's export of the game cache and the
 * abstract kinds from the wiki's own skill and status icons, which is exactly where a real board
 * gets its tile art (lib/tileIcons). A page selling "if it happens in game, it counts" should be
 * drawn out of the game rather than out of an icon set nobody recognises. Every URL below was
 * fetched before it shipped.
 *
 * The blurbs are rewritten for a stranger. The ones on `TILE_KIND_BADGES` are addressed to the
 * person building a board ("hiscores-polled", "plugin-detected"); somebody deciding whether to try
 * Anvil wants to know what it watches, not how.
 */

const COPY: Record<TileKindKey, { label: string; blurb: string; icon: string }> = {
  drop: { label: 'Drops', blurb: 'N of an item, or any one from a pool', icon: itemIconUrl(4151) },
  boss: { label: 'Boss KC', blurb: 'Kill counts, straight off the hiscores', icon: itemIconUrl(20997) },
  skill: { label: 'Skill XP', blurb: 'Reach a level, or an experience goal', icon: wikiImageUrl('Stats_icon.png') },
  collection: { label: 'Item sets', blurb: 'Several items, each with its own count', icon: itemIconUrl(11832) },
  kill: { label: 'NPC kills', blurb: 'Even ones the hiscores never tracked', icon: wikiImageUrl('Slayer_icon.png') },
  lap: { label: 'Agility laps', blurb: 'Laps, Sepulchre floors, full runs', icon: wikiImageUrl('Agility_icon.png') },
  timed: { label: 'Timed clears', blurb: 'Inferno, raids, Colosseum — under a cap', icon: itemIconUrl(21295) },
  deathless: { label: 'Deathless', blurb: 'Raids finished with nobody dying', icon: wikiImageUrl('Hitpoints_icon.png') },
  run: { label: 'Wave and delve runs', blurb: 'Inferno, Colosseum or Doom: reach a wave or depth, inside a time', icon: itemIconUrl(6570) },
  raid: { label: 'Raids', blurb: 'Clears of any of several raids, each with its own bar', icon: itemIconUrl(20851) },
  pvp: { label: 'PvP kills', blurb: 'Anyone, a rival team, or a named bounty', icon: wikiImageUrl('Skull_(status)_icon.png') },
  lms: { label: 'LMS', blurb: 'Place top-N in Last Man Standing', icon: itemIconUrl(12746) },
  value: { label: 'Loot value', blurb: 'A haul worth X gp, priced as it drops', icon: itemIconUrl(995) },
  gain: { label: 'Gathering', blurb: 'Catch, cook or gather N of anything', icon: wikiImageUrl('Fishing_icon.png') },
  diary: { label: 'Diaries', blurb: 'Achievement diary tiers, as they complete', icon: wikiImageUrl('Achievement_Diaries_icon.png') },
  ca: { label: 'Combat tasks', blurb: 'Combat achievements earned during the event', icon: wikiImageUrl('Combat_Achievements_icon.png') },
  clog: { label: 'Collection log', blurb: 'New log slots, or whole pages finished', icon: itemIconUrl(22711) },
  combo: { label: 'Combos', blurb: 'Any mixture of the others in one tile', icon: itemIconUrl(19835) },
  standard: { label: 'Anything else', blurb: 'A captain marks it, with the proof attached', icon: itemIconUrl(19835) },
};

/** Reading order: the kinds people recognise first, with the manual fallback last. */
const ORDER: TileKindKey[] = [
  'drop', 'boss', 'skill', 'collection', 'kill',
  'lap', 'timed', 'raid', 'run', 'deathless',
  'pvp', 'lms', 'value', 'gain', 'diary',
  'ca', 'clog', 'standard',
];

/** Every key, in reading order, with anything new appended rather than silently dropped. */
const KEYS = [
  ...ORDER,
  // A combo is a mixture of the others, not a kind of its own to sell.
  ...(Object.keys(TILE_KIND_BADGES) as TileKindKey[]).filter((k) => !ORDER.includes(k) && k !== 'combo'),
];

export const TILE_KIND_COUNT = KEYS.length;

/**
 * The cells the last row is short by, at each breakpoint's column count (2, 3, 5): the guide link
 * fills exactly that, so the grid ends square at every width whatever the count. Tailwind needs the
 * class names whole, hence the tables rather than built strings.
 */
const short = (cols: number) => (cols - (TILE_KIND_COUNT % cols)) % cols;
const BASE_SPAN = ['hidden', 'flex col-span-1'];
const SM_SPAN = ['sm:hidden', 'sm:flex sm:col-span-1', 'sm:flex sm:col-span-2'];
const XL_SPAN = ['xl:hidden', 'xl:flex xl:col-span-1', 'xl:flex xl:col-span-2', 'xl:flex xl:col-span-3', 'xl:flex xl:col-span-4'];
const FILLER = [short(2), short(3), short(5)].some((n) => n > 0)
  ? `${BASE_SPAN[short(2)]} ${SM_SPAN[short(3)]} ${XL_SPAN[short(5)]}`
  : null;

export default function TileKinds() {
  return (
    // Fixed column counts rather than auto-fill, and a guide link sized to finish the last row
    // (FILLER): a ragged row reads as an oversight, and the count changes whenever a kind ships.
    <div className="grid gap-px overflow-hidden rounded-2xl border border-card-border bg-card-border [grid-template-columns:repeat(2,1fr)] sm:[grid-template-columns:repeat(3,1fr)] xl:[grid-template-columns:repeat(5,1fr)]">
      {KEYS.map((k) => {
        const c = COPY[k];
        const label = c?.label ?? TILE_KIND_BADGES[k].label;
        const blurb = c?.blurb ?? TILE_KIND_BADGES[k].blurb;
        return (
          <div
            key={k}
            className="group flex gap-3 bg-card-bg p-3.5 transition-colors hover:bg-card-bg-hover sm:p-4"
          >
            {c && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={c.icon}
                alt=""
                width={26}
                height={26}
                loading="lazy"
                className="mt-0.5 h-[26px] w-[26px] shrink-0 object-contain opacity-70 drop-shadow-md transition-opacity group-hover:opacity-100"
              />
            )}
            <span className="min-w-0">
              <b className="mb-1 block text-[13.5px] font-semibold">{label}</b>
              <span className="block text-[11.5px] leading-[1.45] text-text-muted [overflow-wrap:anywhere]">
                {blurb}
              </span>
            </span>
          </div>
        );
      })}
      {FILLER && (
        <ClanLink
          href="/guide/tiles"
          className={`${FILLER} items-center justify-center bg-card-bg p-3.5 text-center text-[13.5px] font-semibold text-gold transition-colors hover:bg-card-bg-hover hover:text-gold-light sm:p-4`}
        >
          Mix any of them in one tile. See every tile kind →
        </ClanLink>
      )}
    </div>
  );
}

/**
 * Rules a tile can add on top of what it counts, judged from the fight as the plugin saw it
 * (lib/gearRules, lib/competeRules). Only rules that exist: keep this in step with GearRules and
 * COMPETE_MEASURES rather than selling one that doesn't.
 */
const RULES: { title: string; items: string[] }[] = [
  {
    title: 'Gear',
    items: ['Untradeables only', 'Gear under a GE value', 'A whole-team gear budget', 'Banned spellbooks', 'No special attacks'],
  },
  {
    title: 'Supplies',
    items: ['No food', 'No potions', 'Caps on bites and sips', 'No raid supplies'],
  },
  {
    title: 'The fight',
    items: ['Team size', 'Raid rooms to have or avoid', 'ToA invocation level', 'Survive a set time'],
  },
  {
    title: 'Contests',
    items: ['Fastest clear', 'Cheapest kit', 'Fewest supplies', 'Longest fight', 'Most kills'],
  },
];

export function TileRules() {
  return (
    <div className="mt-4 grid gap-px overflow-hidden rounded-2xl border border-card-border bg-card-border sm:grid-cols-2 xl:grid-cols-4">
      {RULES.map((r) => (
        <div key={r.title} className="bg-card-bg p-4 sm:p-5">
          <b className="mb-2 block font-mono text-[10.5px] font-medium uppercase tracking-[0.15em] text-gold">{r.title}</b>
          <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
            {r.items.map((t) => (
              <li key={t} className="rounded-md border border-card-border px-2 py-1 text-[12px] text-text-muted">
                {t}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
