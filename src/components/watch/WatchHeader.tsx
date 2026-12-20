import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';

export type WatchTab = 'browse' | 'studio';

/** Watch's two tabs: Browse (/live, other people's) and Your studio (/replays and the clip settings, your own). */
export const WATCH_TABS: { id: WatchTab; label: string; href: string }[] = [
  { id: 'browse', label: 'Browse', href: '/live' },
  { id: 'studio', label: 'Your studio', href: '/replays' },
];

/**
 * The Watch shell's title row: "Watch", its Beta tag, and the Browse / Your studio tabs; `children` sits at
 * the right (Browse's search). On a phone the tabs take their own full-width row under the title.
 * No hooks: drawn by the server pages and by Browse's client part alike.
 */
export default function WatchHeader({ active, children, aside }: { active: WatchTab; children?: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3.5" data-testid="watch-header">
      <div className="flex items-center gap-2.5">
        <h1 className="flex items-center gap-2.5 text-2xl font-extrabold tracking-tight sm:text-3xl">
          <span className="h-6 w-1 rounded-full bg-gold sm:h-7" />
          Watch
        </h1>
        <BetaTag />
        {aside && <span className="ml-auto sm:hidden">{aside}</span>}
      </div>
      <nav aria-label="Watch" className="grid grid-cols-2 rounded-[10px] border border-card-border bg-card-bg p-[3px] sm:ml-3 sm:inline-flex sm:gap-0.5">
        {WATCH_TABS.map((t) => (
          <ClanLink
            key={t.id}
            href={t.href}
            aria-current={active === t.id ? 'page' : undefined}
            className={`rounded-lg px-4 py-2 text-center text-sm ${active === t.id ? 'bg-gold/[0.12] font-bold text-gold-light' : 'font-semibold text-text-muted hover:text-foreground'}`}
            data-testid={`watch-tab-${t.id}`}
          >
            {t.label}
          </ClanLink>
        ))}
      </nav>
      {children}
    </div>
  );
}
