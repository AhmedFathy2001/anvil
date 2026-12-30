import { SettingsTabsProvider } from './SettingsTabs';
import { requireClan } from '@/lib/clanContext';
import { requireEventForPage } from '@/lib/eventScope';
import { boardRulesParts, tabsFor } from '@/lib/eventSettingsTabs';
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
  return (
    <div data-settings-root className="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-10">
      <SettingsTabsProvider tabs={tabsFor(kind).map((t) => t.key)}>
        <SettingsNav eventId={id} kind={kind} tabs={tabsFor(kind)} boardParts={boardRulesParts(kind, { race: event.format === 'tilerace', practice: !!event.practice })} />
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
