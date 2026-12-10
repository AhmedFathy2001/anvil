import ClanLink from '@/components/ClanLink';
import { tabHref, tabsFor, type SettingsTab } from '@/lib/eventSettingsTabs';
import { boardTiles, loadSettings } from './load';
import {
  AccessSection,
  JoiningSection,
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
 * An event's Settings: ONE PAGE. It was eight (Event, Board & play, Entry & co-hosts, Rules, Chat,
 * Staff, Stream, More), each its own address, so finding a setting meant guessing its tab first. Now
 * every section is on one scroll in the order a host needs them (lib/eventSettingsTabs), the strip at
 * the top jumps between them, and the search box rings any one setting. One save bar covers it all.
 */
export default async function EventSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ uninvited?: string }>;
}) {
  const s = await loadSettings((await params).eventId);
  const { id, kind } = s;
  // Clans the create form could not invite: a typo, or the multi-clan plan gate. The create form
  // lands here; the fix is in Entry & co-hosts.
  const uninvited = ((await searchParams).uninvited ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const tiles = await boardTiles(id);

  const body: Record<SettingsTab, React.ReactNode> = {
    event: <EventSection s={s} tiles={tiles} />,
    mode: <ModeSection s={s} tiles={tiles} />,
    board: <BoardSection s={s} tiles={tiles} />,
    rules: <RulesSection s={s} tiles={tiles} />,
    access: <AccessSection s={s} />,
    joining: <JoiningSection s={s} />,
    chat: <ChatSection s={s} />,
    staff: <StaffSection s={s} />,
    stream: <StreamSection s={s} />,
    more: <MoreSection s={s} tiles={tiles} />,
  };

  return (
    <>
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
      {tabsFor(kind).map((t, i) => (
        <section key={t.key} data-reveal="top" id={tabHref(id, t.key).split('#')[1] ?? 'tab-event'} aria-labelledby={`h-${t.key}`} className={`scroll-mt-28 space-y-6 ${i > 0 ? 'border-t border-card-border pt-10' : ''}`}>
          <header>
            <h2 id={`h-${t.key}`} className="flex items-center gap-2 text-xl font-bold">
              <span className="h-5 w-1 rounded-full bg-gold" aria-hidden />
              {t.label}
            </h2>
            <p className="mt-1 text-sm text-text-muted">{t.blurb}</p>
          </header>
          {body[t.key]}
        </section>
      ))}
      <ElsewhereNote id={id} creator={kind.creator} />
    </>
  );
}
