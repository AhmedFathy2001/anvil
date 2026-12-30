import { SettingsTabsProvider } from './SettingsTabs';
import { verifyUser } from '@/lib/auth';
import { atLeast } from '@/lib/clanRoles';
import { requireClan } from '@/lib/clanContext';
import { requireEventForPage } from '@/lib/eventScope';
import { boardRulesParts, holderTabsFor, tabsFor } from '@/lib/eventSettingsTabs';
import SettingsNav from './SettingsNav';
import { settingsKindFor } from './load';
import { SaveBarProvider } from './SaveBar';
import { idParam } from '@/lib/routeIds';

export const dynamic = 'force-dynamic';

/**
 * Settings, one page of sections (lib/eventSettingsTabs): a creator space and a clan get their own
 * set, a strip jumps between them and a search box rings any setting, or names the event page it
 * actually lives on. The parts of the Board & rules drawer are listed too, so every setting of the event
 * can be found from here. One column, one width.
 */
export default async function EventSettingsLayout({ children, params }: { children: React.ReactNode; params: Promise<{ eventId: string }> }) {
  const id = idParam((await params).eventId);
  const event = await requireEventForPage(id);
  const clan = await requireClan();
  const kind = settingsKindFor(clan, event);
  // Somebody with the settings and no admin seat gets their own set, all on this page.
  const holder = !atLeast((await verifyUser())?.role, 'admin');
  const tabs = holder ? holderTabsFor(kind) : tabsFor(kind);
  return (
    <div data-settings-root className="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-10">
      <SettingsTabsProvider tabs={tabs.map((t) => t.key)}>
        <SettingsNav eventId={id} kind={kind} tabs={tabs} holder={holder} discord={!holder && !kind.goals} boardParts={holder ? [] : boardRulesParts(kind, { race: event.format === 'tilerace', practice: !!event.practice })} />
        {/* One save bar for every section (SaveBar): panels register their unsaved edits with it. */}
        {/* In the settings' own column: loose in the grid it landed under the section list, squeezed. */}
        <div className="min-w-0">
        <SaveBarProvider>
          {/* A screen tall at least: switching to a short section never shortens the page under the
              reader, so the browser has no reason to pull the scroll position (SettingsTabs). */}
          <div className="min-w-0 space-y-10 min-h-[calc(100dvh-1.5rem)]">{children}</div>
        </SaveBarProvider>
        </div>
      </SettingsTabsProvider>
    </div>
  );
}
