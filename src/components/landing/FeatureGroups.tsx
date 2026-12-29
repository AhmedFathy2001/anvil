import ClanLink from '@/components/ClanLink';
import { wikiImageUrl } from '@/lib/assetUrls';
import { DISCORD_LOCALES } from '@/lib/discordI18n';
import { PLANS } from '@/lib/plans';
import type { ShowcaseCard, ShowcaseSet } from '@/lib/landingShowcaseTypes';

/**
 * Everything Anvil does, by who it is for. The front page used to stop at events, so a player with
 * no clan, or a streamer, read the whole thing and found nothing for them.
 *
 * EACH ICON MEANS ITS LINE. Game icons picked for what the row is about (the log for the log, coins
 * for the Coffer, clan rank icons for ranks), each file checked to exist on the wiki and served
 * through our cache. Not a pool of nice-looking sprites handed out in turn.
 *
 * Every row links somewhere that goes deeper, so this replaced the old six-card map without losing
 * any of its guide links. Server component, no client JS.
 *
 * ONE REAL PAGE ON TOP OF EACH COLUMN, when there is one: a player's card, a clan's, a creator
 * space's, each the social card Anvil makes for that page and shown the way a stranger sees it
 * (lib/landingShowcase featuresFor). The rows under it are unchanged; nothing was dropped for it.
 */

type Item = { title: string; line: string; icon: string; href: string };

const GROUPS: { key: 'player' | 'clan' | 'space'; title: string; note: string; items: Item[] }[] = [
  {
    key: 'player',
    title: 'For players',
    note: 'no clan needed',
    items: [
      { title: 'Tracking while you play', line: 'Levels, kills, drops, pets and clues, counted from the game.', icon: 'Stats_icon.png', href: '/guide/plugin' },
      { title: 'A profile per character', line: 'Stats, kills, collection log and personal bests on one page you can share.', icon: 'Worn_Equipment.png', href: '/guide/profile' },
      { title: 'Collection log and PBs', line: 'Synced from the game in one click, then kept current.', icon: 'Collection_log.png', href: '/guide/profile' },
      { title: 'Goals', line: 'Boards of your own goals, ticked off by the plugin.', icon: 'Quest_point_icon.png', href: '/goals' },
      { title: 'Hall of Records', line: 'Hiscores across Anvil, by skill, boss and clan.', icon: 'Max_cape.png', href: '/guide/luck-and-records' },
      { title: 'Wrapped', line: 'Your month and your year as a story, with a card to post.', icon: 'Christmas_cracker.png', href: '/guide/profile' },
      { title: 'Look up anyone', line: 'Compare two players row by row, on the site or in game.', icon: 'Spyglass.png', href: '/compare' },
    ],
  },
  {
    key: 'clan',
    title: 'For clans',
    note: `free up to ${PLANS.free.memberCap} members`,
    items: [
      { title: 'Events in every format', line: 'Built from a template in minutes, counted by the plugin.', icon: 'Castle_wars_ticket.png', href: '/guide/formats' },
      { title: 'Weekly competitions', line: 'Skill and Boss of the Week that run themselves.', icon: "Champion's_cape.png", href: '/guide/team-competitions' },
      { title: 'Ranks from the game', line: 'In-game ranks set site roles, and rank-ups say what they need.', icon: 'Clan_icon_-_General.png', href: '/guide/ranks-points' },
      { title: 'Points, trials and gear checks', line: 'Reward the regulars, try out new members, check a setup before a raid.', icon: 'Combat_Achievements_icon.png', href: '/guide/moderator' },
      { title: 'Coffer', line: 'Donations, entry fees and prizes in one ledger.', icon: 'Coins_10000.png', href: '/guide/coffer' },
      { title: 'Recruiting', line: 'Say who you take and ask your own questions when people ask to join.', icon: 'Clan_icon_-_Recruit.png', href: '/guide/clan-hall' },
      { title: 'Anvil in Discord', line: `Drops and results where you want them, and the board inside a Discord call, in ${DISCORD_LOCALES.length} languages.`, icon: 'Grouping_icon.png', href: '/guide/discord' },
      { title: 'Polls', line: 'Vote on the next competition on the site or in Discord, and the winner runs next.', icon: 'Achievement_Diaries_icon.png', href: '/guide/team-competitions' },
      { title: 'The side panel', line: 'Your clan and your event, inside RuneLite.', icon: 'Rune_pouch.png', href: '/guide/side-panel' },
    ],
  },
  {
    key: 'space',
    title: 'For streamers',
    note: 'your own space',
    items: [
      { title: 'Events for your viewers', line: 'A bingo or boss week for chat, joined with Discord. No clan needed.', icon: 'Red_partyhat.png', href: '/host' },
      { title: 'Followers or subs only', line: 'Keep it to your Twitch, Kick or YouTube followers or subs, and let chat type !join.', icon: 'Clan_icon_-_Captain.png', href: '/guide/joining-a-streamer-event' },
      { title: 'Your space, your look', line: 'A page in your colours, with your art.', icon: 'Construction_icon.png', href: '/guide/creators' },
      { title: 'Overlays', line: 'The board and the standings on stream, updating live.', icon: 'Scrying_orb.png', href: '/guide/creators' },
      { title: 'Set up for you', line: 'We can build your first event and hand you the keys.', icon: 'Crystal_key.png', href: '/guide/creators' },
    ],
  },
];

export default function FeatureGroups({ features }: { features?: ShowcaseSet['features'] }) {
  return (
    <section className="pt-14 sm:pt-16">
      <div className="mb-2.5 flex items-center gap-3">
        <span className="molten h-[22px] w-1 shrink-0 rounded-sm" />
        <h2 className="display text-[clamp(1.35rem,2.6vw,1.7rem)] font-semibold leading-tight [text-wrap:balance]">
          Everything Anvil does.
        </h2>
      </div>
      <p className="mb-5 ml-4 max-w-[62ch] text-[14.5px] leading-relaxed text-text-muted">
        One account and one plugin. Here is all of it, by who it is for.
      </p>
      <div className="grid items-start gap-4 lg:grid-cols-3">
        {GROUPS.map((g) => (
          <section key={g.title} className="overflow-hidden rounded-2xl border border-card-border bg-card-bg">
            <header className="flex items-baseline gap-2 border-b border-card-border px-4 py-3.5">
              <h3 className="display text-[19px] font-semibold">{g.title}</h3>
              <span className="ml-auto text-[12.5px] text-text-muted">{g.note}</span>
            </header>
            {features?.[g.key] && <RealCard card={features[g.key]!} kind={g.key} />}
            <ul className="m-0 list-none p-0">
              {g.items.map((it) => (
                <li key={it.title} className="border-b border-[#2a221c] last:border-b-0">
                  <ClanLink href={it.href} className="grid grid-cols-[36px_1fr] items-start gap-3 px-4 py-2.5 transition-colors hover:bg-brown-light/40">
                    <span className="grid h-9 w-9 place-items-center rounded-lg bg-background">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={wikiImageUrl(it.icon)} alt="" loading="lazy" className="h-[26px] w-[26px] object-contain [image-rendering:pixelated]" />
                    </span>
                    <span className="min-w-0">
                      <b className="block text-[14px] font-semibold">{it.title}</b>
                      <span className="block text-[12.5px] leading-[1.45] text-text-muted">{it.line}</span>
                    </span>
                  </ClanLink>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}

const CAPTION: Record<'player' | 'clan' | 'space', (name: string) => string> = {
  player: (n) => `${n}, on Anvil. The card their profile shares.`,
  clan: (n) => `${n}, this week's busiest clan here.`,
  space: (n) => `${n}, a creator space on Anvil.`,
};

/** A real page's social card, linking to the page. */
function RealCard({ card, kind }: { card: ShowcaseCard; kind: 'player' | 'clan' | 'space' }) {
  return (
    <ClanLink href={card.href} className="block border-b border-card-border p-3 transition-colors hover:bg-brown-light/40">
      {/* eslint-disable-next-line @next/next/no-img-element -- our own card route, already sized and cached */}
      <img
        src={card.image}
        alt={`${card.name} on Anvil`}
        loading="lazy"
        width={1200}
        height={630}
        className="aspect-[1200/630] h-auto w-full rounded-lg border border-card-border bg-background object-cover"
      />
      <span className="mt-2 block text-[12px] text-text-muted">{CAPTION[kind](card.name)}</span>
    </ClanLink>
  );
}
