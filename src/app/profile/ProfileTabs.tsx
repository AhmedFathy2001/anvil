import { tripEnabled } from '@/lib/serverInfo';
import ClanLink from '@/components/ClanLink';
import { clanBasePath, clanPathOf } from '@/lib/clanScopedPaths';
import type { MyClan } from '@/lib/myClans';
import CreatorChip from '@/components/CreatorChip';
import { isCreatorSpace } from '@/lib/creatorSpaces';

/**
 * The clans a profile has a tab for: those with a seat. Clans before creator spaces (a space is not
 * a clan, so it is never the "home clan" a bare /profile lands on while the person has a clan),
 * then member seats first, then by name.
 */
export function profileClans(clans: MyClan[]): MyClan[] {
  const space = (c: MyClan) => (isCreatorSpace({ kind: c.clanKind }) ? 1 : 0);
  return clans
    .filter((c) => c.seat)
    .sort(
      (a, b) =>
        space(a) - space(b) ||
        (a.seat === b.seat ? a.name.localeCompare(b.name) : a.seat === 'member' ? -1 : 1),
    );
}

/**
 * One profile, a tab per clan. The locker is assembled per clan (boards, teams, this week), so each
 * tab is that clan's /c/<slug>/profile (/s/ for a space); "Public page" is their main character's /p/ page, across every clan. Opening the
 * profile from inside a clan lands on that clan's tab, and opening it on the apex lands on the home
 * clan (app/profile/page.tsx) — so it is always one page, whichever door you came in by.
 */
/** `current`: the open tenant's base path (`/c/x` or `/s/x`) — a clan and a space may share a slug. */
export default function ProfileTabs({ clans, current }: { clans: MyClan[]; current: string | null }) {
  const tabs = profileClans(clans);
  if (tabs.length === 0) return null;
  const tab = (active: boolean) =>
    `-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2.5 text-[14px] transition-colors ${
      active ? 'border-gold text-foreground' : 'border-transparent text-text-muted hover:text-foreground'
    }`;
  return (
    <nav aria-label="Your clans and spaces" className="mb-5 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-card-border">
      {tabs.map((c) => (
        <ClanLink key={c.id} href={clanPathOf({ slug: c.slug, kind: c.clanKind }, '/profile')} className={tab(current === clanBasePath({ slug: c.slug, kind: c.clanKind }))} aria-current={current === clanBasePath({ slug: c.slug, kind: c.clanKind }) ? 'page' : undefined}>
          {c.name}
          {isCreatorSpace({ kind: c.clanKind }) ? (
            <CreatorChip />
          ) : (
            <span
              className={`rounded-full border px-1.5 text-[10.5px] ${
                c.seat === 'member' ? 'border-gold-dark text-gold' : 'border-card-border text-text-muted'
              }`}
            >
              {c.seat === 'member' ? 'member' : 'guest'}
            </span>
          )}
        </ClanLink>
      ))}
      {/* A raw anchor: ClanLink would prefix /profile back into the current clan. Leaving the clan for
          the person view is the point of this tab. */}
      {/* eslint-disable-next-line clan-scope/clan-prefix -- intentional apex link out of the clan locker */}
      <a href="/profile?everywhere=1" className={tab(current === null)} aria-current={current === null ? 'page' : undefined}>
        Public page
      </a>
    </nav>
  );
}

/** The way into settings, beside the name on every tab. */
export function SettingsButton() {
  return (
    <ClanLink
      href="/settings"
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-card-border bg-card-bg px-3 py-1.5 text-[13px] text-foreground transition-colors hover:border-gold/40 hover:text-gold-light"
    >
      <span aria-hidden>⚙</span> Settings
    </ClanLink>
  );
}

/** "My setups": the player's saved pre-trip setups (app/profile/setups), beside Settings on every tab. */
export function MySetupsButton() {
  if (!tripEnabled()) return null;
  return (
    <ClanLink
      href="/profile/setups"
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-card-border bg-card-bg px-3 py-1.5 text-[13px] text-foreground transition-colors hover:border-gold/40 hover:text-gold-light"
    >
      My setups
    </ClanLink>
  );
}

/** "Replays": your recordings, replay clips and streams (app/replays), beside Settings on every tab. */
export function MyReplaysButton() {
  return (
    <ClanLink
      href="/replays"
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-card-border bg-card-bg px-3 py-1.5 text-[13px] text-foreground transition-colors hover:border-gold/40 hover:text-gold-light"
    >
      Replays
    </ClanLink>
  );
}

/** "Host for friends" (lib/friendEventRules): a Supporter's private events, beside Settings on every tab. */
export function HostForFriendsButton() {
  return (
    <ClanLink
      href="/host/friends"
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-gold/40 bg-card-bg px-3 py-1.5 text-[13px] text-gold transition-colors hover:border-gold hover:text-gold-light"
    >
      <span aria-hidden>＋</span> Host for friends
    </ClanLink>
  );
}
