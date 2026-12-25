import type { ReactNode } from 'react';
import SignInReceives from '@/components/SignInReceives';

import ClanLink from '@/components/ClanLink';
import type { PublicClanActivity, PublicClanHome as View, ClanFocus } from '@/lib/clanHome';
import { FOCUS_LABEL as FOCUS_RULE_LABELS, PLAY_TIME_LABEL, bossLabel, skillLabel } from '@/lib/recruitRules';
import { SITE } from '@/lib/site';
import { clanBasePath } from '@/lib/clanScopedPaths';
import ApplyToClan from '@/components/ApplyToClan';
import NameCharacterInline from '@/components/NameCharacterInline';
import ReportButton from '@/components/ReportButton';
import { accentStyle } from '@/lib/accentStyle';
import {
  BannerChip,
  FinishedCard,
  HomeBanner,
  HomeCard,
  LootGrid,
  MixJoin,
  NextUpCard,
  OnNowList,
  OnNowMini,
  RacePanel,
  ThisWeekCard,
  TopPlayerCard,
  type OnNowItem,
} from '@/components/home/ClanHomeParts';
import { foldFinished, stampMs, type FinishedInput } from '@/lib/clanHomeRules';
import type { LiveRace, LootItem, TakingMembers } from '@/lib/clanHomeData';
import type { Moment } from '@/lib/clanMomentsRules';
import { SupporterStar } from '@/components/SupporterName';
import { boostPerks } from '@/lib/clanBoostRules';

const FOCUS_LABEL: Record<ClanFocus, string> = FOCUS_RULE_LABELS;

/** "Nov 7" — dates on this page are day-level; the event pages carry the times. */
function shortDate(iso: string): string {
  const t = Date.parse(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
}

/** "2 days ago" — the wall is about lately, so a relative time says it better than a date. */
function ago(iso: string, now: number): string {
  const t = Date.parse(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  if (!Number.isFinite(t)) return '';
  const h = Math.max(0, Math.round((now - t) / 3_600_000));
  if (h < 1) return 'just now';
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** What the clan's members did lately (lib/clanMoments), as a short list with the game art. */
function MomentsCard({ moments }: { moments: Moment[] }) {
  const now = Date.now();
  return (
    <HomeCard title="Lately" size="sm">
      <ul className="flex flex-col gap-2" aria-label="Moments">
        {moments.slice(0, 6).map((m, i) => (
          <li key={`${m.rsn}-${m.at}-${i}`} className="flex items-center gap-2.5 text-[12.5px]">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#2a221c]">
              {m.iconUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- cached game art (lib/assetUrls)
                <img src={m.iconUrl} alt="" className="h-6 w-6 object-contain [image-rendering:pixelated]" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">
                <b className="font-semibold">{m.rsn}</b> <span className="text-text-muted">{m.text}</span>
              </span>
              <span className="block text-[11.5px] text-text-dim">
                {m.tag}, {ago(m.at, now)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </HomeCard>
  );
}

const short = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}K` : String(Math.round(n)));

/**
 * The public face of a clan for someone who isn't in it: what the clan is, what it is running, who
 * plays here and how to get in. Members get their own home (app/page.tsx branches on the
 * relationship); both wear the same parts (components/home/ClanHomeParts).
 */
export default function PublicClanHome({
  view,
  signedIn,
  canReport = false,
  hall = null,
  activity = null,
  boost = null,
  boosters = null,
  guide = null,
  race = null,
  taking = null,
  loot = null,
  top = null,
  week = null,
  now = Date.now(),
  streams = null,
  clips = null,
}: {
  /** Its boost level in force and (Level 2+) recruiting line (lib/clanBoosts). */
  boost?: { level: number; recruitingLine: string | null; nameStyle?: import('@/lib/clanBoostRules').ClanBoostNameStyle | null } | null;
  /** The boosters wall (components/ClanBoost ClanBoostPanel), when anyone boosts it. */
  boosters?: ReactNode;
  /** The getting-started strip, for a signed-in visitor who has not finished getting started. */
  guide?: ReactNode;
  view: View;
  signedIn: boolean;
  /** Show the Report flag: signed in and not this clan's staff (lib/platformReportRules showReportButton). */
  canReport?: boolean;
  /** What a visitor can open: live, coming and finished competitions and the week's top players. */
  activity?: PublicClanActivity | null;
  /** Who's around right now (components/ClanHall), when the clan's Discord is connected. */
  hall?: ReactNode;
  /** The banner's race: the live thing with the most in it (lib/clanHomeData liveRace). */
  race?: LiveRace | null;
  /** Who plays here and what it asks (lib/clanHomeData takingMembers). */
  taking?: TakingMembers | null;
  loot?: { items: LootItem[]; total: number } | null;
  top?: { rsn: string; xp: number } | null;
  week?: { total: number; deltaPct: number | null; days: { day: string; xp: number }[] } | null;
  now?: number;
  /** Live streams and the newest clips, each behind its own switch inside. */
  streams?: ReactNode;
  clips?: ReactNode;
}) {
  const reqs = view.requirements;
  const hasReqs = reqs.minTotal != null || reqs.minEhp != null || reqs.region != null || reqs.timezone != null || !!reqs.kc?.length || !!reqs.skills?.length || !!reqs.plays?.length;
  const level = boost?.level ?? 0;
  const perks = boostPerks(level);
  /** Either door is offered (recruiting, or a guest seat), so the line explaining the two shows. */
  const waysIn = view.recruiting || view.guestPolicy !== 'closed';

  const live = activity?.live ?? [];
  const liveItems: OnNowItem[] = live.map((i) => ({
    key: i.key,
    href: i.href,
    tone: 'live',
    tag: `Live, ${i.kind}`,
    name: i.name,
    iconUrl: i.icon,
    sub: [i.top ? `${i.top.name} leads, ${i.top.text}` : null, i.line ? i.line.replaceAll(' · ', ', ') : null].filter(Boolean).join('. '),
    cta: { label: 'Standings', href: i.href, primary: false },
  }));
  // Recently finished, a series folded into one line, the same way members see it.
  const finished = foldFinished(
    (activity?.past ?? []).map(
      (i): FinishedInput => ({
        key: i.key,
        href: i.href,
        name: i.name,
        kind: i.badge?.kind ?? i.kind,
        sub: i.line ? `${i.kind}, ${i.line}` : i.kind,
        winner: i.top ? { name: i.top.name, text: i.top.text } : null,
        entrants: null,
        endedAt: i.when,
        icon: i.icon,
      }),
    ),
    now,
    4,
  );
  const upcoming = activity?.upcoming ?? [];
  const next = upcoming.find((u) => u.when && (stampMs(u.when) ?? 0) > now) ?? upcoming[0] ?? null;
  const topDrop = top ? loot?.items.find((d) => d.rsn === top.rsn && d.itemId != null) : null;
  const askHref = `/clans?ask=${encodeURIComponent(view.slug)}`;

  return (
    <div style={accentStyle(view.accent)}>
      <HomeBanner
        name={view.name}
        slug={view.slug}
        logoUrl={view.logoUrl}
        bannerUrl={view.bannerUrl}
        bannerPosition={view.bannerPosition}
        tagline={view.tagline}
        boostLevel={level}
        boostNameStyle={boost?.nameStyle}
        chips={
          view.tenure || view.verified || view.focus.length > 0 ? (
            <>
              {view.tenure && (
                <BannerChip title={`This clan has paid for Anvil without a break: ${view.tenure.line.toLowerCase()}.`}>
                  <SupporterStar size={13} decorative tenure={view.tenure.id} />
                  {view.tenure.line}
                </BannerChip>
              )}
              {view.verified && <BannerChip>Verified in game</BannerChip>}
              {view.focus.map((f) => (
                <BannerChip key={f}>{FOCUS_LABEL[f]}</BannerChip>
              ))}
            </>
          ) : null
        }
        stats={[
          // No roster has ever come in (a clan that was only listed): "0 members" would read as dead.
          ...(view.verified || view.memberCount > 1
            ? [{ n: view.memberCount.toLocaleString('en-US'), label: view.memberCount === 1 ? 'member' : 'members' }]
            : []),
          ...(week && week.total > 0 ? [{ n: short(week.total), label: 'XP this week' }] : []),
          ...(view.verified || view.memberCount > 1 || view.eventsRun > 0 ? [{ n: view.eventsRun.toLocaleString('en-US'), label: 'events run' }] : []),
        ]}
        foot={
          (taking?.mix && taking.mix.parts.length > 0) || taking?.asks || view.recruiting ? (
            <MixJoin
              mix={taking?.mix ?? null}
              asks={taking?.asks ?? null}
              action={
                view.recruiting ? (
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <ClanLink href={askHref} className="rounded-[9px] bg-gold px-4 py-[9px] text-[14px] font-semibold text-brown-dark transition-colors hover:bg-gold-light">
                      Ask to join
                    </ClanLink>
                    {taking?.fit && (
                      <span className="text-[12.5px] text-[#d8ccb6]">{taking.fit.meets ? 'Your main meets what it asks.' : 'Your main doesn’t meet all of it yet.'}</span>
                    )}
                  </span>
                ) : null
              }
            />
          ) : null
        }
        side={
          race ? (
            <RacePanel
              race={race}
              now={now}
              more={
                live.length > 1 ? (
                  <a href="#on-now" className="text-gold hover:text-gold-light">
                    {live.length - 1} more on now
                  </a>
                ) : (
                  <ClanLink href={race.href} className="text-gold hover:text-gold-light">
                    Standings
                  </ClanLink>
                )
              }
            />
          ) : (
            <OnNowMini items={live.map((i) => ({ key: i.key, href: i.href, name: i.name, line: i.top ? `${i.top.name} leads, ${i.top.text}` : i.kind, icon: i.icon }))} />
          )
        }
      />
      {perks.recruitingLine && boost?.recruitingLine && (
        <p className="mb-4 rounded-[10px] border border-card-border bg-card-bg px-3.5 py-2.5 text-[13.5px]">
          <b className="font-semibold text-gold-light">Recruiting.</b> {boost.recruitingLine}
        </p>
      )}

      {guide}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-4">
          {loot && <LootGrid items={loot.items} total={loot.total} />}
          {(finished.length > 0 || next) && (
            <div className="flex flex-col gap-4">
              {next && (
                <NextUpCard
                  name={next.name}
                  href={next.href}
                  start={stampMs(next.when)}
                  now={now}
                  line={[next.kind, next.when ? shortDate(next.when) : null, next.line ? next.line.replaceAll(' · ', ', ').replace(/(^|, )starts .*$/i, '') : null].filter(Boolean).join(', ')}
                  action={{ label: 'See it', href: next.href, quiet: true }}
                  icon={next.icon}
                />
              )}
              <FinishedCard lines={finished} more={{ href: '/events', label: 'All their events' }} />
            </div>
          )}

          {/* Everything live, when the banner's race is only one of several. */}
          {liveItems.length > 1 && (
            <HomeCard id="on-now" title="On now" note={`${liveItems.length} running`} more={{ href: '/events', label: 'All their events' }}>
              <OnNowList items={liveItems} member={false} />
            </HomeCard>
          )}

          {streams && <div className="empty:hidden">{streams}</div>}

          {/* The ways in. One line on the two before either door: a guest seat and membership look
              alike from outside, and only one of them is something this page can give. */}
          {waysIn && (
            <section id="join" className="flex scroll-mt-20 flex-col gap-3">
              <p className="text-[13px] text-text-muted">Members come from the clan&rsquo;s in-game member list. Guests can play the clan&rsquo;s events.</p>

              {view.recruiting && (
                <div className="flex flex-col gap-3 rounded-[14px] border border-gold/40 bg-card-bg p-4 sm:flex-row sm:items-start">
                  <div className="flex-1">
                    <div className="display text-[18px] font-bold">This clan is recruiting</div>
                    <div className="text-[13px] text-text-muted">
                      {/* "Recruiting" is the clan saying it takes new members. With the site's own door closed
                          that still holds: the way in is their Discord, or asking in game — never "closed". */}
                      {view.guestPolicy === 'closed'
                        ? view.discordInvite
                          ? 'Ask to join on their Discord, or ask a member in game.'
                          : 'Ask a member in game to join. This clan doesn’t take applications on the site.'
                        : view.guestPolicy === 'open'
                          ? 'Open to join. Hop in.'
                          : 'New members are reviewed before joining.'}
                    </div>
                    {/* Asking to join (lib/recruit): the form lives on Clan Hall, with the checks against their character. */}
                    {/* clan-prefix: platform -- Clan Hall is the apex's. */}
                    <ClanLink href={askHref} className="mt-1 mr-3 inline-block text-[13px] font-semibold text-gold-light underline underline-offset-2">
                      Ask to join on Anvil
                    </ClanLink>
                    {/* The clan's own trial (lib/clanTrials): read the checklist, raid with staff or send a recording. */}
                    {view.trials && (
                      <ClanLink href={`/clans/trial/${view.slug}`} className="mt-1 inline-block text-[13px] font-semibold text-gold-light underline underline-offset-2">
                        Take the trial: see what’s checked
                      </ClanLink>
                    )}
                  </div>
                  {(view.guestPolicy !== 'closed' || !!view.discordInvite) &&
                    (view.discordInvite ? (
                      <a
                        href={view.discordInvite}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 rounded-lg bg-gold px-4 py-2 text-center text-[13px] font-semibold text-brown-dark transition-colors hover:bg-gold-light"
                      >
                        Apply on Discord
                      </a>
                    ) : !signedIn ? (
                      // The same box a signed-in person gets: the name is typed first, and Apply starts
                      // sign-in and comes back here with it kept.
                      <div className="flex w-full shrink-0 flex-col gap-1.5 sm:w-[24rem]">
                        <NameCharacterInline slug={view.slug} clanName={view.name} clanPath={clanBasePath(view)} returnPath={clanBasePath(view)} mode="apply" signedIn={false} />
                        <SignInReceives />
                      </div>
                    ) : (
                      // Signed in, no Discord invite: the button, so signing in never makes the page less useful.
                      <ApplyToClan slug={view.slug} clanName={view.name} />
                    ))}
                </div>
              )}

              {/* THE GUEST DOOR, which is not the recruiting one: a seat to play this clan's events,
                  get drops counted on their boards and show up on their pages as a visitor.
                  Membership comes from the in-game roster and nothing here can grant it. */}
              {view.guestPolicy !== 'closed' && (!view.recruiting || !!view.discordInvite) && (
                <div className="flex flex-col gap-3 rounded-[14px] border border-card-border bg-card-bg p-4 sm:flex-row sm:items-center">
                  <div className="flex-1">
                    <div className="display text-[18px] font-bold">Just want to play with them?</div>
                    <div className="text-[13px] text-text-muted">
                      {view.guestPolicy === 'open'
                        ? `Ask to join as a guest and you can enter ${view.name}’s events. You stay in your own clan.`
                        : `Ask to join as a guest and a moderator answers. You can then enter ${view.name}’s events, and you stay in your own clan.`}
                    </div>
                  </div>
                  {signedIn ? (
                    <ApplyToClan slug={view.slug} clanName={view.name} labels={{ open: 'Guest here', approval: 'Ask to guest' }} />
                  ) : (
                    <div className="flex w-full shrink-0 flex-col gap-1.5 sm:w-[24rem]">
                      <NameCharacterInline
                        slug={view.slug}
                        clanName={view.name}
                        clanPath={clanBasePath(view)}
                        returnPath={clanBasePath(view)}
                        mode="apply"
                        signedIn={false}
                        applyLabel={view.guestPolicy === 'open' ? 'Guest here' : 'Ask to guest'}
                      />
                      <SignInReceives />
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {view.description ? (
            <HomeCard title="About">
              <p className="whitespace-pre-line text-[14px] leading-relaxed text-text-muted">{view.description}</p>
            </HomeCard>
          ) : (
            <div className="rounded-[14px] border border-dashed border-card-border px-4 py-3.5 text-[13px] text-text-muted">This clan hasn’t written an introduction yet.</div>
          )}

          {clips && <div className="empty:hidden">{clips}</div>}
        </div>

        <aside className="flex min-w-0 flex-col gap-4">
          {top && (
            <TopPlayerCard
              rsn={top.rsn}
              line={`${short(top.xp)} XP this week.`}
              drop={topDrop ? { itemId: topDrop.itemId!, text: `${topDrop.itemName} on ${new Date(Date.parse(topDrop.occurredAt)).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}` } : null}
            />
          )}

          {hall}

          {week && (
            <ThisWeekCard
              days={week.days}
              total={week.total}
              deltaPct={week.deltaPct}
              line={
                view.heat && view.heat.on > 0
                  ? `${view.heat.pct}% play every week: ${view.heat.on} of ${view.heat.total} on a weekly streak.${view.heat.longest > 0 ? ` Longest ${view.heat.longest} weeks.` : ''}`
                  : null
              }
            />
          )}

          {activity && activity.week.top.length > 0 && (
            <HomeCard title="This clan’s leaderboard" note={<span className="text-xs">this week, {activity.week.activeThisWeek} played</span>} size="sm">
              <ol>
                {activity.week.top.map((p, i) => (
                  <li key={p.rsn} className="border-t border-[#2a221c] first:border-t-0">
                    <ClanLink href={`/members/${encodeURIComponent(p.rsn)}`} className="grid grid-cols-[1.5rem_1fr_auto] items-center gap-3 py-1.5 text-[13.5px] hover:text-gold-light">
                      <span className={`display font-bold ${i === 0 ? 'text-gold-light' : 'text-text-dim'}`}>{i + 1}</span>
                      <span className="truncate">{p.rsn}</span>
                      <span className="tabular-nums text-text-muted">+{p.hours.toFixed(1)}h</span>
                    </ClanLink>
                  </li>
                ))}
              </ol>
              <div className="flex flex-wrap justify-between gap-2 text-[13px]">
                <ClanLink href="/members" className="text-gold hover:text-gold-light">
                  Full clan leaderboard
                </ClanLink>
                {/* The cross-clan pages stay one click away, but secondary: this page is about THIS clan. */}
                <ClanLink href={`/compare/clans?a=${encodeURIComponent(view.slug)}`} className="text-text-muted hover:text-gold-light">
                  Compare with another clan
                </ClanLink>
              </div>
            </HomeCard>
          )}

          {activity && activity.moments.length > 0 && <MomentsCard moments={activity.moments} />}

          {hasReqs && (
            <HomeCard title="To join" size="sm">
              <dl className="grid gap-2 text-[13px]">
                {reqs.minTotal != null && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-text-muted">Min total level</dt>
                    <dd className="font-medium tabular-nums text-foreground">{reqs.minTotal.toLocaleString()}</dd>
                  </div>
                )}
                {reqs.minEhp != null && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-text-muted">Min hours played</dt>
                    <dd className="font-medium tabular-nums text-foreground">{reqs.minEhp.toLocaleString()}</dd>
                  </div>
                )}
                {(reqs.skills ?? []).map((r) => (
                  <div key={r.skill} className="flex justify-between gap-2">
                    <dt className="text-text-muted">{skillLabel(r.skill)}</dt>
                    <dd className="font-medium tabular-nums text-foreground">{r.min}</dd>
                  </div>
                ))}
                {(reqs.kc ?? []).map((r) => (
                  <div key={r.boss} className="flex justify-between gap-2">
                    <dt className="text-text-muted">{bossLabel(r.boss)} kills</dt>
                    <dd className="font-medium tabular-nums text-foreground">{r.min.toLocaleString()}</dd>
                  </div>
                ))}
                {!!reqs.plays?.length && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-text-muted">Plays most</dt>
                    <dd className="font-medium text-foreground">{reqs.plays.map((p) => PLAY_TIME_LABEL[p]).join(', ')}</dd>
                  </div>
                )}
                {reqs.region && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-text-muted">Region</dt>
                    <dd className="font-medium text-foreground">{reqs.region}</dd>
                  </div>
                )}
                {reqs.timezone && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-text-muted">Timezone</dt>
                    <dd className="font-medium text-foreground">{reqs.timezone}</dd>
                  </div>
                )}
              </dl>
            </HomeCard>
          )}

          {upcoming.length > 1 && (
            <HomeCard title="Coming up" size="sm">
              <ul className="grid gap-2.5">
                {upcoming.slice(0, 4).map((item) => (
                  <li key={item.key}>
                    <ClanLink href={item.href} className="group flex flex-col">
                      <span className="text-[14px] group-hover:text-gold-light">{item.name}</span>
                      <span className="text-[12.5px] text-text-muted">
                        {[item.kind, item.when ? shortDate(item.when) : null, item.line ? item.line.replaceAll(' · ', ', ') : null].filter(Boolean).join(', ')}
                      </span>
                    </ClanLink>
                  </li>
                ))}
              </ul>
            </HomeCard>
          )}

          <nav aria-label={`${view.name} pages`} className="rounded-[14px] border border-card-border bg-card-bg p-2">
            <ClanLink href="/events" className="flex items-center rounded-lg px-3 py-2 text-[13.5px] font-medium hover:bg-card-bg-hover">
              All their events
            </ClanLink>
            <ClanLink href="/members" className="flex items-center rounded-lg px-3 py-2 text-[13.5px] font-medium hover:bg-card-bg-hover">
              Members
            </ClanLink>
          </nav>
        </aside>
      </div>

      {boosters}

      {/* Anvil, said once and quietly: this page is somebody else's clan, not an ad. */}
      <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[14px] border border-card-border bg-card-bg px-5 py-4 text-[13.5px]">
        <span className="min-w-0 flex-[1_1_22rem] text-text-muted">This page runs on Anvil, a free indie project for OSRS clans. Run your own bingos and competitions the same way.</span>
        <ClanLink href="/clans/new" className="text-gold hover:text-gold-light">
          Start a clan
        </ClanLink>
        <a href={SITE.supportDiscord} target="_blank" rel="noopener noreferrer" className="text-gold hover:text-gold-light">
          Join the Anvil Discord
        </a>
      </div>
      {/* To Anvil staff, not the clan (lib/platformReports). Signed-in visitors who don't run it. */}
      {canReport && (
        <div className="mt-3 flex justify-end">
          <ReportButton type="clan" id={view.id} label="Report this clan" />
        </div>
      )}
    </div>
  );
}
