import ClanLink from '@/components/ClanLink';

/**
 * What Anvil does for a clan between events. Each card is a shipped feature, in the words a clan
 * leader would use for the job it replaces, and links the guide that covers it.
 */
const TOOLS: { title: string; body: string; href: string; link: string }[] = [
  {
    title: 'Rank-ups and clan points',
    body: 'Ladders with needs like total level, kills or points. Members see their own progress, staff get a weekly list of who is ready.',
    href: '/guide/people',
    link: 'Members guide',
  },
  {
    title: 'The clan coffer',
    body: 'Donations, prizes and entry fees in one ledger. See what is free to promise, and what is waiting on you.',
    href: '/guide/coffer',
    link: 'Coffer guide',
  },
  {
    title: 'Polls',
    body: 'Vote on the next competition on the site or in Discord, and the winner becomes the next one.',
    href: '/guide/weekly',
    link: 'Competitions guide',
  },
  {
    title: 'Trials and gear checks',
    body: 'A checklist for new members that staff sign off, and a gear check read from their bank.',
    href: '/guide/people',
    link: 'Members guide',
  },
  {
    title: 'Anvil inside Discord',
    body: 'Open the board and the clan home inside a Discord call, no browser needed.',
    href: '/guide/discord',
    link: 'Discord guide',
  },
  {
    title: 'Goals for every character',
    body: 'Your own goal board per account, filled in by the plugin like an event.',
    href: '/guide/profile',
    link: 'Profile guide',
  },
];

export default function ClanTools() {
  return (
    <ul className="m-0 grid list-none gap-2.5 p-0 sm:grid-cols-2 xl:grid-cols-3">
      {TOOLS.map((t) => (
        <li key={t.title} className="flex flex-col gap-1 rounded-2xl border border-card-border bg-card-bg px-4 py-3.5 sm:px-5">
          <b className="text-[15px] font-semibold">{t.title}</b>
          <span className="text-[13px] leading-[1.5] text-text-muted">{t.body}</span>
          <ClanLink href={t.href} className="mt-auto pt-1.5 text-[12.5px] text-gold hover:text-gold-light">
            {t.link} →
          </ClanLink>
        </li>
      ))}
    </ul>
  );
}
