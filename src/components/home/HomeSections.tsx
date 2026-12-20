import type { HomeClanEvent, HomeView } from '@/lib/homeView';
import LocalTime from '@/components/LocalTime';
import ClanLink from '@/components/ClanLink';
import { HomeCard } from '@/components/home/ClanHomeParts';
import { displayImageUrl } from '@/lib/displayImageServer';

/**
 * What's left of the members' home's old sections: the clan's own events (a mass, a hangout). The
 * rest of the page moved to the shared parts in components/home/ClanHomeParts.
 */

/** The clan's own events coming up: they aren't competitions, so they get a card of their own. */
export function ClanEvents({ view }: { view: HomeView }) {
  const list = view.clanEvents ?? [];
  if (list.length === 0) return null;
  return (
    <HomeCard title="Clan events" note="Masses, hangouts and the like" more={{ href: '/events', label: 'All events' }}>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {list.map((e) => (
          <ClanEventCard key={e.id} e={e} />
        ))}
      </div>
    </HomeCard>
  );
}

function ClanEventCard({ e }: { e: HomeClanEvent }) {
  return (
    <ClanLink
      href={`/clan-events/${e.id}`}
      className="flex items-center gap-3 rounded-[10px] border border-[#2a221c] bg-background px-3 py-2.5 transition-colors hover:border-gold/50"
    >
      {e.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- the event's own picture
        <img src={displayImageUrl(e.imageUrl)} alt="" className="h-10 w-10 shrink-0 rounded-lg border border-card-border object-cover" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold">{e.title}</span>
        <span className="block truncate text-xs text-text-muted">
          {e.live && <span className="text-accent-green-light">On now. </span>}
          <LocalTime date={e.start} />
          {e.weekly ? ', weekly' : ''}
          {e.where ? `, ${e.where}` : ''}
          {e.going != null ? `, ${e.going} ${e.signups ? 'signed up' : 'going'}` : ''}
        </span>
      </span>
    </ClanLink>
  );
}
