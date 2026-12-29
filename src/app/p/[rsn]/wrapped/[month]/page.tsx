import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { SupporterStar } from '@/components/SupporterName';
import CopyLink from '@/app/events/[eventId]/wrapped/CopyLink';
import { CardImage } from '@/app/events/[eventId]/wrapped/parts';
import { apexCharacter } from '@/lib/apexProfiles';
import { OutsideEmpty, OutsideJoin } from '@/components/wrapped/OutsideWrapped';
import WrappedFinder from '@/components/wrapped/WrappedFinder';
import { verifyUser } from '@/lib/auth';
import { isApexHost } from '@/lib/clanContext';
import { formatHours, ordinal, shortNumber } from '@/lib/eventWrappedRules';
import { getMonthlyWrapped, monthsWithData } from '@/lib/monthlyWrapped';
import {
  isMonthKey,
  isYearKey,
  monthHasAnything,
  monthLabel,
  monthlyCardStats,
  wrappedIsOpen,
  wrappedOpensAt,
  type MonthItem,
} from '@/lib/monthlyWrappedRules';
import { outsideYear } from '@/lib/outsideYear';
import { OUTSIDE_WHAT_COUNTS, sameName } from '@/lib/outsideYearRules';
import { outsideCard } from '@/lib/outsideCard';
import { yearWithStory, type YearStory } from '@/lib/yearlyStory';
import { SLIDE_ORDER, TITLES, earnedTitles, titleInputOf, whatCounts, type SlideId } from '@/lib/yearlyStoryRules';
import type { YearlyWrapped } from '@/lib/yearlyWrappedRules';
import WrappedStory from '@/components/wrapped/WrappedStory';
import { configuredOrigin } from '@/lib/request-origin';
import { itemIconUrl } from '@/lib/tileIcons';

export const dynamic = 'force-dynamic';

type Params = { rsn: string; month: string };

/** The same page's data for a player who isn't on Anvil (lib/outsideYear): no months, no preview, no owner. */
async function loadOutside(p: Params) {
  const h = await headers();
  if (!isApexHost(h.get('host'))) return null;
  let name: string;
  try {
    name = decodeURIComponent(p.rsn);
  } catch {
    return null;
  }
  const found = await outsideYear(name, p.month, h);
  if (!found) return null;
  // Typed another way ("Some-Name"), it can still be somebody on Anvil: their own Wrapped says more.
  if (sameName(found.rsn) !== name.trim().toLowerCase() && (await apexCharacter(found.rsn, null))) redirect(`/p/${encodeURIComponent(found.rsn)}/wrapped/${p.month}`); // clan-prefix: platform -- the apex character page
  const base = { character: { rsn: found.rsn, viewerOwns: false }, months: [] as string[], key: p.month, preview: false, outside: true as const };
  return found.kind === 'year' ? { ...base, w: found.y, year: found.y, story: found.story } : { ...base, w: null, year: null, story: null, none: found };
}

async function load(p: Params) {
  if (!isApexHost((await headers()).get('host'))) return null;
  const key = p.month;
  if (!isMonthKey(key) && !isYearKey(key)) return null;
  const session = await verifyUser();
  const character = await apexCharacter(decodeURIComponent(p.rsn), session?.playerId ?? null);
  if (!character) return null;
  const open = wrappedIsOpen(key);
  // A year is previewable by its owner before it opens; a running month isn't worth previewing.
  const preview = !open && isYearKey(key) && character.viewerOwns;
  const months = await monthsWithData(character.accountId);
  if (!open && !preview) return { character, w: null, year: null, story: null, months, key, preview };
  const both = isYearKey(key) ? await yearWithStory(character.accountId, character.rsn, key, character.clan?.name ?? null) : null;
  const year: YearlyWrapped | null = both?.y ?? null;
  const story: YearStory | null = both?.story ?? null;
  const w = year ?? (await getMonthlyWrapped(character.accountId, character.rsn, key));
  return { character, w, year, story, months, key, preview };
}

const opensOn = (key: string) =>
  wrappedOpensAt(key).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

type Search = Promise<Record<string, string | string[] | undefined>>;

/** ?s=<slide>: a shared slide. Opens the story there, and the link shows that slide's square. */
function slideParam(raw: string | string[] | undefined): SlideId | null {
  return typeof raw === 'string' && (SLIDE_ORDER as readonly string[]).includes(raw) ? (raw as SlideId) : null;
}

export async function generateMetadata({ params, searchParams }: { params: Promise<Params>; searchParams: Search }): Promise<Metadata> {
  const p = await params;
  const data = (await load(p)) ?? (await loadOutside(p));
  if (!data?.w || data.preview) return {};
  const { character, w, story } = data;
  const path = `/p/${encodeURIComponent(character.rsn)}/wrapped/${w.monthKey}`;
  const facts = monthlyCardStats(w).map((s) => `${s.value} ${s.label.toLowerCase()}`).join(', ');
  const title = `${character.rsn} — ${w.monthLabel} Wrapped on Anvil`;
  const description = facts || `${character.rsn}'s ${w.monthLabel} in Old School RuneScape.`;
  const slide = story ? slideParam((await searchParams).s) : null;
  const shown = slide && story?.slides.some((x) => x.id === slide) ? slide : null;
  const image = shown
    ? { url: `/api/og/year/${encodeURIComponent(character.rsn)}/${w.monthKey}/${shown}`, width: 1080, height: shown === 'title' ? 1350 : 1080 }
    : { url: `/api/og/monthly/${encodeURIComponent(character.rsn)}/${w.monthKey}`, width: 1200, height: 630 };
  return {
    title,
    description,
    // Shareable, but not a page a search engine should walk: any name makes one.
    ...('outside' in data ? { robots: { index: false, follow: false } } : {}),
    alternates: { canonical: `${configuredOrigin()}${path}` },
    openGraph: { type: 'profile', title, description, url: `${configuredOrigin()}${path}`, images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  };
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-card-border bg-card-bg px-4 py-3">
      <div className="text-xs text-text-muted">{label}</div>
      <div className="text-2xl font-bold text-gold mt-0.5 tabular-nums">{value}</div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="flex items-center gap-2 font-semibold mb-3">
        <span className="w-1 h-5 bg-gold" />
        {title}
      </h2>
      {children}
    </section>
  );
}

function Rows({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-card-border bg-card-bg divide-y divide-card-border">{children}</div>;
}

function Row({ left, right, icon }: { left: ReactNode; right: ReactNode; icon?: number | null }) {
  return (
    <div className="flex items-center gap-3 px-4 py-2.5 text-sm">
      {icon != null && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={itemIconUrl(icon)} alt="" className="h-6 w-6 object-contain shrink-0" />
      )}
      <span className="truncate">{left}</span>
      <span className="ml-auto shrink-0 text-text-muted tabular-nums">{right}</span>
    </div>
  );
}

const SLOT_LIMIT = 15;

function itemRight(i: MonthItem): string {
  if (i.denominator != null) return `1 in ${i.denominator.toLocaleString('en-US')}${i.source ? `, ${i.source}` : ''}`;
  return i.source ?? '';
}

/**
 * A character's month: what they trained, killed, logged and set, on one card they can paste.
 *
 * Same gate as the character page (shared, or the viewer's own). Everything comes off the account,
 * so it works the same for a player in no clan.
 */
export default async function MonthlyWrappedPage({ params, searchParams }: { params: Promise<Params>; searchParams: Search }) {
  const p = await params;
  const data = (await load(p)) ?? (await loadOutside(p));
  if (!data) notFound();
  const outside = 'outside' in data;
  if ('none' in data) {
    const now = await outsideCard(data.none.rsn, await headers());
    return <OutsideEmpty found={data.none} year={data.key} card={now.kind === 'card' ? now.card : null} />;
  }
  const { character, w, year, story, months, key, preview } = data;
  const startSlide = slideParam((await searchParams).s);
  const base = `/p/${encodeURIComponent(character.rsn)}`;
  const isYear = isYearKey(key);
  const idx = months.indexOf(key);
  const older = isYear ? null : idx >= 0 ? months[idx + 1] : months.find((m) => m < key);
  const newer = isYear ? null : idx > 0 ? months[idx - 1] : [...months].reverse().find((m) => m > key);
  const yearMonths = isYear ? months.filter((m) => m.startsWith(`${key}-`)) : [];

  const header = (
    <div>
      {/* Somebody not on Anvil has no profile to go back to. */}
      {outside ? <span className="text-sm text-text-muted">{character.rsn}</span> : <ClanLink href={base} className="text-sm text-text-muted hover:text-gold transition-colors">← {character.rsn}</ClanLink>}
      <div className="flex flex-wrap items-end justify-between gap-3 mt-1">
        <h1 className="text-2xl font-bold text-gold">
          {monthLabel(key)} Wrapped
          {year?.trackedSince && (
            <span className="text-text-muted font-normal text-lg">
              {' '}since {new Date(`${year.trackedSince}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}
            </span>
          )}
        </h1>
        <nav className="flex items-center gap-3 text-sm">
          {older ? <ClanLink href={`${base}/wrapped/${older}`} className="text-text-muted hover:text-gold">← {monthLabel(older)}</ClanLink> : null}
          {newer ? <ClanLink href={`${base}/wrapped/${newer}`} className="text-text-muted hover:text-gold">{monthLabel(newer)} →</ClanLink> : null}
          {!isYear && <ClanLink href={`${base}/wrapped/${key.slice(0, 4)}`} className="text-text-muted hover:text-gold">{key.slice(0, 4)} →</ClanLink>}
        </nav>
      </div>
      {preview && (
        <p className="text-xs text-gold mt-2">
          Preview, only you can see it. Your {key} Wrapped comes out on {opensOn(key)}, and the numbers keep growing until then.
        </p>
      )}
    </div>
  );

  if (!w) {
    return (
      <div className="max-w-5xl mx-auto space-y-8">
        {header}
        <div className="max-w-xl mx-auto border border-dashed border-card-border rounded-xl p-8 text-center">
          <p className="text-lg font-semibold mb-1">Not out yet</p>
          <p className="text-sm text-text-muted">
            {monthLabel(key)} Wrapped comes out on {opensOn(key)}. Keep playing with the Anvil plugin running and it all counts.
          </p>
        </div>
      </div>
    );
  }

  const any = monthHasAnything(w);
  const efficient = Math.round((w.ehpGained + w.ehbGained) * 60);

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      {header}

      {!any ? (
        <div className="max-w-xl mx-auto border border-dashed border-card-border rounded-xl p-8 text-center">
          <p className="text-lg font-semibold mb-1">Nothing tracked in {monthLabel(key)}</p>
          <p className="text-sm text-text-muted">No XP, kills, log slots or PBs reached us. With the Anvil plugin running, every session counts.</p>
        </div>
      ) : (
        <>
          {story && (
            <div className="max-w-3xl">
              <WrappedStory
                rsn={character.rsn}
                year={key}
                slides={story.slides}
                saveBase={`/api/og/year/${encodeURIComponent(character.rsn)}/${key}`}
                startAt={Math.max(0, story.slides.findIndex((x) => x.id === startSlide))}
                playLabel={outside ? `Play ${character.rsn}’s ${key}` : undefined}
                dismissKey={character.viewerOwns ? `anvil-wrapped-${key}-seen` : null}
              />
            </div>
          )}
          <div className="max-w-3xl space-y-3">
            {!preview && (
              <CardImage src={`/api/og/monthly/${encodeURIComponent(character.rsn)}/${key}`} alt={`${character.rsn}'s ${monthLabel(key)} Wrapped`} />
            )}
            {!preview && (
              <div className="flex flex-wrap items-center gap-3">
                <CopyLink label={character.viewerOwns ? 'Copy link to your Wrapped' : 'Copy link'} />
                <span className="text-xs text-text-muted">Paste it in Discord and it shows as this card.</span>
              </div>
            )}
          </div>

          {outside && (
            <div className="max-w-3xl space-y-3">
              <OutsideJoin year={key} />
              <WrappedFinder year={key} title="See somebody else’s" line="Any player, on Anvil or not." />
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {w.xpGained > 0 && <Stat label="XP gained" value={shortNumber(w.xpGained)} />}
            {w.kcGained > 0 && <Stat label="Boss kills" value={w.kcGained.toLocaleString('en-US')} />}
            {w.newSlots > 0 && <Stat label="New log slots" value={w.newSlots.toLocaleString('en-US')} />}
            {w.daysActive > 0 && <Stat label="Days active" value={w.daysActive.toLocaleString('en-US')} />}
            {efficient > 0 && <Stat label="Efficient time" value={formatHours(efficient)} />}
            {w.pbs.length > 0 && <Stat label="Personal bests" value={w.pbs.length.toLocaleString('en-US')} />}
            {w.pets.length > 0 && <Stat label={w.pets.length === 1 ? 'Pet' : 'Pets'} value={w.pets.length.toLocaleString('en-US')} />}
            {year && year.events.length > 0 && <Stat label="Events played" value={year.events.length.toLocaleString('en-US')} />}
            {year?.busiestMonth && <Stat label="Busiest month" value={monthLabel(year.busiestMonth.key).split(' ')[0]} />}
            {year?.streak && <Stat label="Best streak" value={`${year.streak.best} wk`} />}
            {year?.streak && <Stat label="Active weeks" value={`${year.streak.activeWeeks} of 52`} />}
          </div>

          {year && (year.supporter || year.gifted || year.streak?.milestone) && (
            <div className="flex flex-wrap gap-2">
              {year.streak?.milestone && (
                <span className="rounded-full border border-[#ff8a3d]/50 bg-[#ff8a3d]/10 px-3 py-1 text-sm text-[#ffb27a]">
                  {year.streak.milestone}, {year.streak.best}-week streak
                </span>
              )}
              {year.supporter && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-gold/50 bg-gold/10 px-3 py-1 text-sm text-gold-light">
                  <SupporterStar size={14} tenure={year.supporter.tenure} decorative />
                  Anvil {year.supporter.tierName}, {year.supporter.tenureName}
                </span>
              )}
              {year.gifted && (
                <span className="rounded-full border border-[#ff7ab8]/50 bg-[#ff7ab8]/10 px-3 py-1 text-sm text-[#ff9cc8]">
                  Gifted {year.gifted.months} month{year.gifted.months === 1 ? '' : 's'} of Supporter{year.gifted.rank ? `, ${year.gifted.rank}` : ''}
                </span>
              )}
            </div>
          )}

          {(w.maxed.length > 0 || w.milestones.length > 0) && (
            <div className="flex flex-wrap gap-2">
              {w.maxed.map((s) => (
                <span key={s} className="rounded-full border border-gold/60 bg-gold/10 px-3 py-1 text-sm text-gold">99 {s}</span>
              ))}
              {w.milestones.map((m) => (
                <span key={m} className="rounded-full border border-card-border px-3 py-1 text-sm text-text-muted">{m}</span>
              ))}
            </div>
          )}

          {year && year.events.length > 0 && (
            <Section title="Events">
              <Rows>
                {year.events.map((e) => (
                  <div key={e.eventId} className="px-4 py-3 space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      {e.cardKey != null ? (
                        <ClanLink href={clanPathOf({ slug: e.clanSlug, kind: e.clanKind }, `/events/${e.eventId}/wrapped/p/${e.cardKey}`)} className="font-medium hover:text-gold">
                          {e.name}
                        </ClanLink>
                      ) : (
                        <span className="font-medium">{e.name}</span>
                      )}
                      <span className="text-sm text-text-muted">
                        {[
                          e.team ? `${ordinal(e.team.rank)} of ${e.team.of} with ${e.team.name}` : null,
                          e.placeInTeam ? `${ordinal(e.placeInTeam.rank)} on the team` : null,
                        ]
                          .filter(Boolean)
                          .join(', ')}
                      </span>
                    </div>
                    {e.awards.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {e.awards.map((a) => (
                          <span key={a} className="rounded-full border border-gold/40 bg-gold/10 px-2 py-0.5 text-xs text-gold">{a}</span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </Rows>
            </Section>
          )}

          <div className="grid gap-8 lg:grid-cols-2 items-start">
            <div className="space-y-8">
              {w.topBosses.length > 0 && (
                <Section title="Bosses">
                  <Rows>
                    {w.topBosses.map((b) => (
                      <Row key={b.key} left={b.name} right={`${b.kc.toLocaleString('en-US')} KC`} />
                    ))}
                  </Rows>
                </Section>
              )}
              {w.topSkills.length > 0 && (
                <Section title="Skills">
                  <Rows>
                    {w.topSkills.map((s) => (
                      <Row key={s.key} left={s.name} right={`${shortNumber(s.xp)} XP`} />
                    ))}
                  </Rows>
                </Section>
              )}
              {w.pbs.length > 0 && (
                <Section title="Personal bests">
                  <Rows>
                    {w.pbs.map((p, i) => (
                      <Row key={`${p.activity}-${p.teamSize}-${i}`} left={p.teamSize > 1 ? `${p.activity} (${p.teamSize})` : p.activity} right={p.time} />
                    ))}
                  </Rows>
                </Section>
              )}
              {yearMonths.length > 0 && (
                <Section title="Month by month">
                  <div className="flex flex-wrap gap-2">
                    {yearMonths.map((m) => (
                      <ClanLink key={m} href={`${base}/wrapped/${m}`} className="rounded-lg border border-card-border bg-card-bg px-3 py-1.5 text-sm hover:border-gold/60">
                        {monthLabel(m).split(' ')[0]}
                      </ClanLink>
                    ))}
                  </div>
                </Section>
              )}
            </div>
            <div className="space-y-8">
              {(w.pets.length > 0 || w.biggestDrop) && (
                <Section title="Drops">
                  <Rows>
                    {w.pets.map((p) => (
                      <Row key={p.itemName} icon={p.itemId} left={p.itemName} right="Pet" />
                    ))}
                    {w.biggestDrop && (
                      <Row
                        icon={w.biggestDrop.itemId}
                        left={w.biggestDrop.itemName}
                        right={w.biggestDrop.valueGp ? `Biggest drop, ${shortNumber(w.biggestDrop.valueGp)} gp` : 'Biggest drop'}
                      />
                    )}
                  </Rows>
                </Section>
              )}
              {w.slots.length > 0 && (
                <Section title={`New log slots (${w.slots.length})`}>
                  <Rows>
                    {w.slots.slice(0, SLOT_LIMIT).map((s) => (
                      <Row key={s.itemName} icon={s.itemId} left={s.itemName} right={itemRight(s)} />
                    ))}
                    {w.slots.length > SLOT_LIMIT && (
                      <details>
                        <summary className="cursor-pointer px-4 py-2.5 text-sm text-text-muted hover:text-gold">Show {w.slots.length - SLOT_LIMIT} more</summary>
                        <div className="divide-y divide-card-border border-t border-card-border">
                          {w.slots.slice(SLOT_LIMIT).map((s) => (
                            <Row key={s.itemName} icon={s.itemId} left={s.itemName} right={itemRight(s)} />
                          ))}
                        </div>
                      </details>
                    )}
                  </Rows>
                </Section>
              )}
            </div>
          </div>

          {story && <YearTitles story={story} />}
          {story && <WhatCounts outside={outside} earlier={year?.earlier} />}
        </>
      )}
    </div>
  );
}

/** Every title a year can earn: the ones this year earned lit, the card's own first. */
function YearTitles({ story }: { story: YearStory }) {
  const earned = new Set(earnedTitles(titleInputOf(story.input)).map((t) => t.id));
  const shown = story.slides.at(-1)?.card?.title.id ?? null;
  return (
    <Section title="Titles">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {TITLES.map((t) => {
          const on = earned.has(t.id) || t.id === shown;
          return (
            <div key={t.id} className={`rounded-xl border px-3 py-2.5 ${t.id === shown ? 'border-gold/70 bg-gold/[0.06]' : 'border-card-border bg-card-bg'} ${on ? '' : 'opacity-45'}`}>
              <div className="display text-lg font-semibold leading-tight" style={{ color: on ? t.color : undefined }}>{t.name}</div>
              <div className="mt-0.5 text-xs text-text-muted">{t.rule}</div>
              {t.id === shown && <div className="mt-1 text-xs font-semibold text-gold">On your card</div>}
            </div>
          );
        })}
      </div>
    </Section>
  );
}

const COUNT_TONE: Record<string, string> = { Counts: 'text-[#8fc49a]', Estimated: 'text-gold-light', 'Says so': 'text-[#a9c3de]', 'Left out': 'text-[#d48f80]' };

/** The honesty rules, so nobody has to guess what a number means. */
function WhatCounts({ outside, earlier }: { outside: boolean; earlier: YearlyWrapped['earlier'] }) {
  return (
    <Section title="What counts">
      <p className="mb-3 max-w-3xl text-sm text-text-muted">
        {outside
          ? 'This player isn’t on Anvil, so their year comes from public hiscores readings.'
          : 'Only what happened this year, as far as Anvil can tell. A first sync brings years of log and PBs at once, so those never count as this year’s.'}
      </p>
      <Rows>
        {(outside ? OUTSIDE_WHAT_COUNTS : whatCounts(earlier)).map((c) => (
          <div key={c.text} className="flex items-baseline gap-3 px-4 py-2.5 text-sm">
            <span className={`w-20 shrink-0 text-xs font-bold ${COUNT_TONE[c.kind]}`}>{c.kind}</span>
            <span>{c.text}</span>
          </div>
        ))}
      </Rows>
    </Section>
  );
}
