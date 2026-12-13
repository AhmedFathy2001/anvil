import ClanLink from '@/components/ClanLink';
import AddCharacterClient from '@/app/profile/AddCharacterClient';
import ProfileTabs, { HostForFriendsButton, MyReplaysButton, MySetupsButton, SettingsButton } from '@/app/profile/ProfileTabs';
import type { MyClan } from '@/lib/myClans';
import CreatorChip from '@/components/CreatorChip';
import { YOUR_CLANS_HEADING, groupClansAndSpaces } from '@/lib/creatorSpaces';
import SupporterName from '@/components/SupporterName';
import { WriterBadge, type QuillTone } from '@/components/guides/osrs';
import type { SupporterView } from '@/components/SupporterSection';
import { ProfileAvatar, ProfileBanner } from '@/components/ProfileMedia';
import type { ShownProfileMedia } from '@/lib/profileMediaRules';
import { BoostBadgeChips, BoostGem } from '@/components/ClanBoost';
import type { MyBoosts } from '@/lib/clanBoosts';
import { clanPathOf } from '@/lib/clanScopedPaths';

export interface PersonCharacter {
  id: number;
  rsn: string;
  /** Where it stands with the clans — lib/characterStanding. */
  standing?: string;
  isPrimary?: boolean;
}

/**
 * You, across the platform — the "Everywhere" tab of the profile (`/profile?everywhere=1`, and
 * plain `/profile` for someone with no clan).
 *
 * Every clan tab is that clan's locker; this one holds only what is true of the PERSON regardless of
 * clan: which clans they are in and which characters they play. It changes nothing — every setting
 * that used to sit here (sharing, announcements, webhooks, chat, Supporter) is on /settings, one
 * button away, so the profile is a page you look at and settings is the page you change things on.
 */
export default function PersonProfile({
  displayName,
  clans,
  characters,
  detectedCount = 0,
  suggestedRsn = '',
  unfinishedSetup = false,
  setupHref = '/welcome',
  supporter = null,
  media = null,
  discordAvatar = null,
  boosts = null,
  writer = null,
  recording = true,
}: {
  /** The recording module is open to them (lib/recordingSwitch): off, no Replays button. */
  recording?: boolean;
  /** Their guide writer rank (lib/guideCredit), shown beside the name with an impact band. */
  writer?: { rank: string; tone: QuillTone; band: string } | null;
  /** Their clan boosts (lib/clanBoosts myBoosts): only ever shown to them, on this private page. */
  boosts?: Pick<MyBoosts, 'slots' | 'free' | 'placements'> | null;
  /** Their Discord avatar, shown when they have not uploaded one of their own. */
  discordAvatar?: string | null;
  /** Their own avatar and banner as shown now (Supporter perk, set on /settings/profile#look). */
  media?: ShownProfileMedia | null;
  displayName: string;
  clans: MyClan[];
  characters: PersonCharacter[];
  /** Characters the plugin saw them play that aren't linked yet — reviewed on /settings/characters#add. */
  detectedCount?: number;
  /** Their first run is still outstanding — see lib/onboarding's `offer`. */
  unfinishedSetup?: boolean;
  /** Where "Finish setting up" goes; carries the page they were heading for as `next`. */
  setupHref?: string;
  /** A name arrived at from `?connect=` — see AddCharacterClient. */
  suggestedRsn?: string;
  /** Their Anvil Supporter subscription, for the name's flair. */
  supporter?: SupporterView | null;
}) {
  const clanCount = clans.filter((c) => c.clanKind !== 'creator').length;
  return (
    <div className="mx-auto max-w-6xl">
      {unfinishedSetup && (
        <ClanLink
          href={setupHref}
          className="mb-6 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-gold/35 bg-gold/[0.06] px-4 py-3 text-sm transition-colors hover:border-gold/60"
        >
          <span className="font-medium text-gold">Finish setting up</span>
          <span className="text-text-muted">— a couple of minutes, and the plugin fills in the rest by itself.</span>
        </ClanLink>
      )}

      {media?.banner && <ProfileBanner banner={media.banner} className="mb-5" />}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        {media?.avatar ? (
          <ProfileAvatar avatar={media.avatar} size={56} eager className="border-2 border-gold/45" />
        ) : discordAvatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={discordAvatar}
            alt=""
            width={56}
            height={56}
            referrerPolicy="no-referrer"
            className="h-14 w-14 shrink-0 rounded-full border-2 border-gold/45 object-cover"
          />
        ) : (
          <span className="h-8 w-1 rounded-full bg-gold" />
        )}
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-bold text-gold">
            <SupporterName name={displayName} tier={supporter?.tier} style={supporter?.style} plain />
          </h1>
          {writer && (
            <ClanLink href="/guides/writers" className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-0.5 text-xs text-foreground hover:text-gold">
              <WriterBadge tone={writer.tone} supporter={!!supporter} size={14} title={writer.rank} />
              {writer.rank} · {writer.band} helped
            </ClanLink>
          )}
          <p className="text-sm text-text-muted">
            {/* The clans listed under "Your clans" below: a seat, or running it (an owner is in their clan). */}
            {characters.length} character{characters.length === 1 ? '' : 's'} · {clanCount} clan
            {clanCount === 1 ? '' : 's'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <HostForFriendsButton />
          {recording && <MyReplaysButton />}
          <MySetupsButton />
          <SettingsButton />
        </div>
      </div>

      <ProfileTabs clans={clans} current={null} />

      {detectedCount > 0 && (
        <ClanLink
          href="/settings/characters#add"
          className="mb-5 flex items-center gap-2 rounded-xl border border-gold/35 bg-gold/[0.06] px-4 py-3 text-sm transition-colors hover:border-gold/60"
        >
          <span className="font-medium text-gold">
            We noticed you playing {detectedCount} character{detectedCount === 1 ? '' : 's'} that aren&rsquo;t linked yet.
          </span>
          <span className="ml-auto text-text-muted">Review →</span>
        </ClanLink>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <section className="rounded-xl border border-card-border bg-card-bg p-5">
          {clans.length === 0 ? (
            <>
              <div className="mb-4 flex items-center gap-2">
                <span className="h-5 w-1 rounded-full bg-gold" />
                <h2 className="text-lg font-semibold">{YOUR_CLANS_HEADING}</h2>
              </div>
              <p className="text-sm text-text-muted">
                You&rsquo;re not in a clan yet.{' '}
                <ClanLink href="/clans" className="text-gold hover:text-gold-light">
                  Browse the clans on Anvil
                </ClanLink>
                .
              </p>
            </>
          ) : (
            // "Your clans", then "Your spaces" (creator spaces are not clans). Only non-empty groups.
            groupClansAndSpaces(clans, (c) => c.clanKind).map((g, i) => (
            <div key={g.key} className={i > 0 ? 'mt-6' : undefined}>
            <div className="mb-4 flex items-center gap-2">
              <span className="h-5 w-1 rounded-full bg-gold" />
              <h2 className="text-lg font-semibold">{g.label}</h2>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {g.items.map((c) => (
                <li key={c.id}>
                  <ClanLink
                    href={clanPathOf({ slug: c.slug, kind: c.clanKind }, c.seat ? '/profile' : '')}
                    className="block rounded-lg border border-card-border bg-brown-dark/40 p-4 transition-colors hover:border-gold/40"
                  >
                    <span className="flex items-center gap-2">
                      <span className="font-medium text-foreground">{c.name}</span>
                      {g.key === 'spaces' && <CreatorChip />}
                    </span>
                    <span className="mt-1 flex gap-2 text-xs text-text-muted">
                      {c.seat === 'member' && <span className="text-gold">Member</span>}
                      {c.seat === 'guest' && <span>{c.clanKind === 'creator' ? 'Player' : 'Guest'}</span>}
                      {!c.seat && !c.staff && <span>Not on the member list</span>}
                      {c.staff && <span className="capitalize text-gold/70">{c.seat ? '· ' : ''}{c.role || 'staff'}</span>}
                    </span>
                    {c.seat && <span className="mt-2 block text-[12.5px] text-text-muted">Your board, team and this week →</span>}
                  </ClanLink>
                </li>
              ))}
            </ul>
            </div>
            ))
          )}
        </section>

        <section className="rounded-xl border border-card-border bg-card-bg p-5">
          <div className="mb-4 flex items-center gap-2">
            <span className="h-5 w-1 rounded-full bg-gold" />
            <h2 className="text-lg font-semibold">Characters</h2>
          </div>
          {characters.length === 0 ? (
            <div id="plugin-token">
              <p className="mb-4 text-sm text-text-muted">No characters linked yet. Here&rsquo;s the quickest way to add your first.</p>
              <AddCharacterClient first suggestedRsn={suggestedRsn} linkedCount={0} detectedCount={detectedCount} />
            </div>
          ) : (
            <ul className="grid gap-2">
              {characters.map((a) => (
                <li key={a.id} className="rounded-lg border border-tile-border bg-tile-bg px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <ClanLink href={`/p/${encodeURIComponent(a.rsn)}`} className="min-w-0 font-semibold hover:text-gold">
                      <SupporterName name={a.rsn} tier={supporter?.tier} style={supporter?.style} plain className="max-w-full" />
                    </ClanLink>
                    {a.isPrimary && <span className="rounded-full border border-gold-dark px-1.5 text-[10.5px] text-gold">main</span>}
                    <ClanLink href={`/settings/characters/${a.id}`} className="ml-auto text-[12px] text-text-muted hover:text-gold" aria-label={`Settings for ${a.rsn}`}>
                      ⚙
                    </ClanLink>
                  </div>
                  {a.standing && <span className="mt-0.5 block text-xs text-text-muted">{a.standing}</span>}
                </li>
              ))}
            </ul>
          )}
          {!supporter && characters.length > 0 && (
            <ClanLink href="/settings/account#plan" className="mt-4 block text-[12.5px] text-text-muted hover:text-gold">
              Wear your name in colour on every board — Anvil Supporter →
            </ClanLink>
          )}
          {boosts && (boosts.slots > 0 || boosts.placements.length > 0) && (
            <div className="mt-5 border-t border-card-border pt-4">
              <div className="mb-2 flex items-center gap-2">
                <BoostGem size={14} />
                <h3 className="text-[14px] font-semibold">Clan boosts</h3>
                <span className="font-mono text-[11px] text-text-dim">
                  {boosts.placements.length}/{boosts.slots}
                </span>
              </div>
              {boosts.placements.length > 0 && (
                <ul className="mb-2 grid gap-1.5">
                  {/* Boosts are the person's, not a character's: one line per clan, with how many. */}
                  {[...new Map(boosts.placements.map((p) => [p.clanSlug, boosts.placements.filter((q) => q.clanSlug === p.clanSlug)])).values()].map((group) => {
                    const p = group[0];
                    const idle = group.filter((q) => q.state !== 'active');
                    return (
                      <li key={p.clanSlug} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                        {/* Boosts ride on in-game clan seats, so this is always a clan, never a space. */}
                        <ClanLink href={`/c/${p.clanSlug}`} className="font-medium hover:text-gold">
                          {p.clanName}
                        </ClanLink>
                        {group.length > 1 && <span className="font-mono text-[11px] text-text-dim">×{group.length}</span>}
                        {idle.length > 0 && <span className="text-[11px] text-text-dim">({idle.length === group.length ? '' : `${idle.length} `}{idle[0].state === 'paused' ? 'paused' : 'seat gone'})</span>}
                        <BoostBadgeChips badges={[...new Set(group.flatMap((q) => q.badges))]} />
                      </li>
                    );
                  })}
                </ul>
              )}
              {boosts.free > 0 && (
                <ClanLink href="/settings/profile#boosts" className="block text-[12.5px] text-gold hover:text-gold-light">
                  You have {boosts.free} boost{boosts.free === 1 ? '' : 's'}. Boost any clan you&rsquo;re a member of →
                </ClanLink>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
