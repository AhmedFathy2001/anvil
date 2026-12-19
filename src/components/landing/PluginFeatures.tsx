/**
 * What the RuneLite plugin does beyond filling tiles: the landing's answer to "why install it".
 *
 * Eight, so the grid is 2×4 or 4×2 with no ragged row (TileKinds' rule). Each line is something the
 * released plugin does today; keep it that way when a feature changes. Clips are not here: they
 * come from the second plugin, Anvil Reel, which is behind the recording switch.
 */
const FEATURES: { title: string; body: string }[] = [
  {
    title: 'A side panel that updates live',
    body: 'Standings, your team and the board change the moment something counts. Nothing to refresh.',
  },
  {
    title: 'Raid room and wave times',
    body: 'Raid rooms under a time in CoX, ToB and ToA, and how far you got in the Inferno, Colosseum or Doom.',
  },
  {
    title: 'Tiles pinned on screen',
    body: 'Pin the tiles you are working on and watch them fill in as you play.',
  },
  {
    title: 'Your log and PBs in one click',
    body: 'Sync your whole collection log and personal bests to your profile, between events too.',
  },
  {
    title: 'Raid conditions and deaths',
    body: 'ToA invocation level, deathless runs, party size and hard mode times can all decide a tile.',
  },
  {
    title: 'Look players and clans up in game',
    body: 'Check anyone on Anvil from the panel, without alt-tabbing.',
  },
  {
    title: 'Name colours and badges',
    body: 'Supporter colours, tenure badges and weekly streaks, shown in your clan’s chat.',
  },
  {
    title: 'Game modes kept apart',
    body: 'Leagues, Deadman and other mode worlds are recognised, so they never mix with your main account.',
  },
];

export default function PluginFeatures() {
  return (
    <ul className="m-0 grid list-none gap-px overflow-hidden rounded-2xl border border-card-border bg-card-border p-0 sm:grid-cols-2 xl:grid-cols-4">
      {FEATURES.map((f) => (
        <li key={f.title} className="bg-card-bg p-4 transition-colors hover:bg-card-bg-hover sm:p-5">
          <b className="mb-1 block text-[14px] font-semibold">{f.title}</b>
          <span className="block text-[12.5px] leading-[1.5] text-text-muted">{f.body}</span>
        </li>
      ))}
    </ul>
  );
}
