import ClanLink from '@/components/ClanLink';

export type StudioPage = 'content' | 'live' | 'clips' | 'stats' | 'channel';

const ITEMS: { id: StudioPage; label: string; href: string }[] = [
  { id: 'content', label: 'Content', href: '/replays' },
  { id: 'live', label: 'Live settings', href: '/replays/settings#live' },
  { id: 'clips', label: 'Auto-clips', href: '/replays/settings#clips' },
  { id: 'stats', label: 'Stream stats', href: '/replays/settings#stats' },
  { id: 'channel', label: 'Your channel', href: '/replays/settings#channel' },
];

/**
 * Your studio's left rail (a row of pills on a phone): its pages, like a creator dashboard's. Content is
 * /replays; the rest are the cards of /replays/settings. No hooks: server pages draw it.
 */
export default function StudioNav({ active, aside }: { active: StudioPage; aside?: React.ReactNode }) {
  return (
    <nav aria-label="Studio" className="flex shrink-0 flex-col gap-3 lg:w-52" data-testid="studio-nav">
      <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
        {ITEMS.map((i) => (
          <li key={i.id} className="shrink-0">
            <ClanLink
              href={i.href}
              aria-current={active === i.id ? 'page' : undefined}
              className={`flex min-h-10 items-center rounded-[9px] px-3 text-sm ${active === i.id ? 'bg-gold/[0.1] font-bold text-gold-light' : 'font-semibold text-text-muted hover:bg-white/[0.04] hover:text-foreground'}`}
            >
              {i.label}
            </ClanLink>
          </li>
        ))}
      </ul>
      {aside}
    </nav>
  );
}
