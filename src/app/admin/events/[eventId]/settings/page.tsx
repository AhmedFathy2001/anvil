import { SettingsPane } from './SettingsTabs';
import ClanLink from '@/components/ClanLink';
import MovedSettingRedirect from './MovedSettingRedirect';
import { holderTabsFor, tabHref, tabsFor, type SettingsTab } from '@/lib/eventSettingsTabs';
import { redirect } from 'next/navigation';
import { verifyEventSettings } from '@/lib/auth';
import { clanHref } from '@/lib/clanPath';
import { boardTiles, loadSettings, settingsTiles } from './load';
import {
  AccessSection,
  JoiningSection,
  PrizesSection,
  SignupsSection,
  BoardSection,
  ChatSection,
  ElsewhereNote,
  EventSection,
  ModeSection,
  MoreSection,
  RulesSection,
  StaffSection,
  StreamSection,
} from './sections';

export const dynamic = 'force-dynamic';

/**
 * An event's Settings: one address, one section shown at a time (SettingsTabs). Every section is on
 * the page, so the search box can ring any setting and one save bar covers them all, but the list
 * beside them picks which one shows: all of them at once was a 7,000-pixel scroll.
 */
export default async function EventSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ uninvited?: string }>;
}) {
  const s = await loadSettings((await params).eventId);
  const { id, kind, isAdmin } = s;
  // The admin gate lets a settings job open some event's Settings; this asks whether it is this one.
  if (!isAdmin && !(await verifyEventSettings(id))) redirect(await clanHref('/admin/events'));
  // Clans the create form could not invite: a typo, or the multi-clan plan gate. The create form
  // lands here; the fix is in Entry & co-hosts.
  const uninvited = ((await searchParams).uninvited ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const tiles = isAdmin ? await boardTiles(id) : await settingsTiles(s.event);

  const body: Partial<Record<SettingsTab, React.ReactNode>> = {
    event: <EventSection s={s} tiles={tiles} />,
    mode: <ModeSection s={s} tiles={tiles} />,
    board: <BoardSection s={s} tiles={tiles} />,
    rules: <RulesSection s={s} />,
    // Prizes sit with the fee that pays for them; #tab-prizes (old links) still opens this section.
    signups: (
      <>
        <span id="tab-prizes" aria-hidden />
        <SignupsSection s={s} />
        {isAdmin && <PrizesSection s={s} />}
      </>
    ),
    joining: <JoiningSection s={s} />,
    chat: <ChatSection s={s} />,
    ...(isAdmin
      ? {
          access: <AccessSection s={s} />,
          staff: <StaffSection s={s} />,
          stream: <StreamSection s={s} />,
          more: <MoreSection s={s} tiles={tiles} />,
        }
      : {}),
  };

  return (
    <>
      {/* For anyone but an admin the moved settings are on this page. */}
      {isAdmin && <MovedSettingRedirect eventId={id} goals={!!kind.goals} />}
      {uninvited.length > 0 && (
        <div className="rounded-xl border border-accent-red/40 bg-accent-red/10 p-4">
          <div className="text-[14px] font-semibold text-accent-red">
            {uninvited.length === 1 ? 'One clan was not invited' : `${uninvited.length} clans were not invited`}
          </div>
          <div className="mt-0.5 text-[12.5px] text-text-muted">
            The board was created, but {uninvited.join(', ')} could not be reached. This event is
            invite-only, so until somebody is invited, nobody outside your clan can see it.{' '}
            <ClanLink href={`/admin/events/${id}/settings#access`} className="text-gold hover:underline">
              Invite them
            </ClanLink>
          </div>
        </div>
      )}
      {(isAdmin ? tabsFor(kind) : holderTabsFor(kind)).map((t) => (
        <SettingsPane key={t.key} tab={t.key} id={tabHref(id, t.key).split('#')[1] ?? 'tab-event'} labelledBy={`h-${t.key}`}>
          <header>
            <h2 id={`h-${t.key}`} className="flex items-center gap-2 text-xl font-bold">
              <span className="h-5 w-1 rounded-full bg-gold" aria-hidden />
              {t.label}
            </h2>
            <p className="mt-1 text-sm text-text-muted">{t.blurb}</p>
          </header>
          {body[t.key]}
        </SettingsPane>
      ))}
      {isAdmin && <ElsewhereNote id={id} creator={kind.creator} />}
    </>
  );
}
