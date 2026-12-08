import { requireClan } from '@/lib/clanContext';
import { isCreatorSpace, streamsEvents } from '@/lib/creatorSpaces';
import { requireEventForPage } from '@/lib/eventScope';
import { tabsFor } from '@/lib/eventSettingsTabs';
import ClanLink from '@/components/ClanLink';
import SettingsNav from './SettingsNav';
import { SaveBarProvider } from './SaveBar';
import { idParam } from '@/lib/routeIds';
import { isGoalsHost } from '@/lib/goalBoardRules';

export const dynamic = 'force-dynamic';

/**
 * Settings, as tabs (lib/eventSettingsTabs): a creator space and a clan get their own set, and a
 * search box finds any setting on any tab — or the event page it actually lives on. One column, one
 * width, for every tab: the old single page stacked panels of three different widths.
 */
export default async function EventSettingsLayout({ children, params }: { children: React.ReactNode; params: Promise<{ eventId: string }> }) {
  const id = idParam((await params).eventId);
  await requireEventForPage(id);
  const clan = await requireClan();
  const kind = { creator: isCreatorSpace(clan), streams: streamsEvents(clan) };
  // A goals board (lib/goalBoards) is set up on its own page; only the stream overlay lives here.
  if (isGoalsHost(clan)) {
    return (
      <div className="max-w-4xl">
        <SaveBarProvider>
          <div className="space-y-6">{children}</div>
        </SaveBarProvider>
      </div>
    );
  }
  return (
    <div className="max-w-4xl">
      <SettingsNav eventId={id} kind={kind} tabs={tabsFor(kind)} />
      {/* One save bar for the whole tab (SaveBar): panels register their unsaved edits with it. */}
      <SaveBarProvider>
        <div className="space-y-6">{children}</div>
      </SaveBarProvider>
      {/* Event settings live in more places than these tabs; say where, so nobody has to guess. */}
      <p className="mt-8 border-t border-card-border pt-4 text-[13px] text-text-muted">
        Also for this event:{' '}
        {[
          ['discord', 'Discord posts'],
          ['payouts', 'Prizes'],
          ['signups', 'Sign-ups and fees'],
          ['survey', 'Survey'],
        ].map(([slug, label], i) => (
          <span key={slug}>
            {i > 0 && ' · '}
            <ClanLink href={`/admin/events/${id}/${slug}`} className="text-gold hover:text-gold-light">
              {label}
            </ClanLink>
          </span>
        ))}
        . For every event in the {kind.creator ? 'space' : 'clan'}:{' '}
        <ClanLink href="/admin/rules" className="text-gold hover:text-gold-light">
          Rules &amp; scoring
        </ClanLink>
        {!kind.creator && (
          <>
            {' · '}
            <ClanLink href="/admin/integrations#discord-event-posts" className="text-gold hover:text-gold-light">
              Default event posts
            </ClanLink>
          </>
        )}
        .
      </p>
    </div>
  );
}
