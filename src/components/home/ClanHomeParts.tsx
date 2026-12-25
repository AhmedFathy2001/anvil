import type { ReactNode } from 'react';

import ClanCrest from '@/components/ClanCrest';
import ClanLink from '@/components/ClanLink';
import MotionImg from '@/components/MotionImg';
import HomeCountdown from '@/components/home/HomeCountdown';
import { BoostedBadge, boostedClanNameStyle } from '@/components/ClanBoost';
import { boostNameClass, boostPerks, type ClanBoostNameStyle } from '@/lib/clanBoostRules';
import { endsInText, lootRarityText, lootTone, stampMs, type FinishedLine } from '@/lib/clanHomeRules';
import type { LiveRace, LootItem } from '@/lib/clanHomeData';
import { wikiImageUrl } from '@/lib/assetUrls';
import { itemIconUrl } from '@/lib/tileIcons';
import { mixLine, WELCOME_LABEL, type AccountMix, type WelcomeType } from '@/lib/recruitRules';

/**
 * The clan home's pieces, shared by the members' home and the visitors' one (app/page.tsx picks).
 *
 * One look for both: a banner over a real game scene with the live race beside the name, then the
 * week's loot as item sprites, what finished, what's next, and a side column with the week's top
 * player, who's around and the week's shape. Site colours only, the display face for headings, game
 * art for pictures; no glow, no icon fonts.
 */

/** The scene behind a clan that has no banner of its own (cached wiki art, never committed). */
export const HOME_SCENE = wikiImageUrl('Mount_Karuulm.png');

const short = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}K` : String(Math.round(n)));

export interface BannerStat {
  n: string;
  label: string;
}

/** The banner: scene, crest, name, numbers, the viewer's block (you, or the way in), and the race. */
export function HomeBanner({
  name,
  slug,
  logoUrl,
  bannerUrl,
  bannerPosition,
  tagline,
  stats,
  boostLevel = 0,
  boostNameStyle,
  chips,
  corner,
  foot,
  side,
}: {
  name: string;
  slug: string;
  logoUrl: string | null;
  /** The clan's own banner; without one, the home scene. */
  bannerUrl: string | null;
  bannerPosition: number | null;
  tagline?: string | null;
  stats: BannerStat[];
  boostLevel?: number;
  boostNameStyle?: ClanBoostNameStyle | null;
  /** Small badges under the name (boosted, tenure, verified, focus). */
  chips?: ReactNode;
  /** Beside the crest: staff's "See it as a visitor". */
  corner?: ReactNode;
  /** The bottom of the left half: the member's standing, or the mix and Ask to join. */
  foot?: ReactNode;
  /** The right half: the live race. */
  side?: ReactNode;
}) {
  const perks = boostPerks(boostLevel);
  return (
    <section className="relative mb-4 overflow-hidden rounded-2xl border border-card-border bg-background">
      {bannerUrl ? (
        <MotionImg
          src={bannerUrl}
          className="absolute inset-0 h-full w-full object-cover"
          style={{ objectPosition: `50% ${bannerPosition ?? 40}%` }}
          // An animated banner plays from boost Level 2; below that its still frame.
          still={!perks.animatedBanner}
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- cached game art (lib/assetUrls)
        <img src={HOME_SCENE} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ objectPosition: '50% 40%' }} />
      )}
      <div aria-hidden className="absolute inset-0 bg-[linear-gradient(90deg,#141010_0%,#141010e6_34%,#14101066_62%,#14101099_100%)] max-lg:bg-[#141010d9]" />
      <div className="relative flex flex-col gap-5 p-5 sm:p-7 lg:min-h-[300px] lg:flex-row lg:items-stretch lg:gap-6">
        <div className="flex min-w-0 flex-col gap-2.5 lg:w-[440px] lg:shrink-0">
          <div className="flex items-start gap-3">
            <ClanCrest variant="letter" slug={slug} name={name} logoUrl={logoUrl} size={64} rounded="rounded-[14px]" className="shrink-0 text-2xl" />
            {corner && <div className="ml-auto">{corner}</div>}
          </div>
          <h1
            className={`display text-[38px] font-bold leading-none sm:text-[52px] ${perks.gradientName ? boostNameClass(boostLevel) : 'text-foreground'}`}
            style={boostedClanNameStyle(boostLevel, boostNameStyle)}
          >
            {name}
          </h1>
          {tagline && <p className="line-clamp-2 max-w-[52ch] text-[14px] text-[#d8ccb6]">{tagline}</p>}
          {(boostLevel > 0 || chips) && (
            <div className="flex flex-wrap items-center gap-1.5">
              <BoostedBadge level={boostLevel} compact />
              {chips}
            </div>
          )}
          <div className="flex flex-wrap gap-x-[18px] gap-y-1 text-[14px] text-[#d8ccb6]">
            {stats.map((s) => (
              <span key={s.label}>
                <b className="font-semibold text-foreground">{s.n}</b> {s.label}
              </span>
            ))}
          </div>
          {foot && <div className="mt-2 lg:mt-auto">{foot}</div>}
        </div>
        {side && <div className="min-w-0 lg:ml-auto lg:w-[540px]">{side}</div>}
      </div>
    </section>
  );
}

/** A small pill under the clan's name. */
export function BannerChip({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span title={title} className="inline-flex items-center gap-1.5 rounded-full border border-card-border bg-[#141010cc] px-2 py-0.5 text-[11.5px] text-[#d8ccb6]">
      {children}
    </span>
  );
}

/** The member's block in the banner: character and rank, clan points, the rank bar, the week. */
export function YouBlock({ title, aside, pct, line, href }: { title: string; aside?: string | null; pct: number | null; line: string; href?: string }) {
  const body = (
    <>
      <div className="flex gap-2 text-[13px]">
        <b className="min-w-0 truncate font-semibold">{title}</b>
        {aside && <span className="ml-auto shrink-0 text-text-muted">{aside}</span>}
      </div>
      {pct != null && (
        <div className="mt-[7px] h-1.5 rounded-[3px] bg-card-border">
          <span className="block h-1.5 rounded-[3px] bg-gold" style={{ width: `${Math.max(3, Math.min(100, pct))}%` }} />
        </div>
      )}
      <div className="mt-[5px] text-xs text-text-muted">{line}</div>
    </>
  );
  const cls = 'block rounded-[10px] border border-card-border bg-card-bg px-3 py-2.5';
  return href ? (
    <ClanLink href={href} className={`${cls} transition-colors hover:border-gold/50`}>
      {body}
    </ClanLink>
  ) : (
    <div className={cls}>{body}</div>
  );
}

const MIX_COLOR: Record<WelcomeType, string> = { mains: '#e0aa1e', ironman: '#9aa4ad', group: '#5f9a6e', hardcore: '#b0473c', ultimate: '#d8ccb6' };

/** The visitor's block in the banner: who plays here, what it asks for, and the way in. */
export function MixJoin({ mix, asks, action }: { mix: AccountMix | null; asks: string | null; action?: ReactNode }) {
  const parts = mix?.parts.filter((p) => p.pct > 0) ?? [];
  const words = [parts.length ? `${mixLine(mix!)}.` : null, asks ? `Asks for ${asks}.` : null].filter(Boolean).join(' ');
  return (
    <div className="flex flex-col gap-[7px]">
      {parts.length > 0 && (
        <div className="flex h-2 w-full max-w-[320px] overflow-hidden rounded" role="img" aria-label={mixLine(mix!)}>
          {parts.map((p) => (
            <span key={p.type} title={`${p.pct}% ${WELCOME_LABEL[p.type].toLowerCase()}`} style={{ width: `${p.pct}%`, background: MIX_COLOR[p.type] }} />
          ))}
        </div>
      )}
      {words && <span className="text-[12.5px] text-[#d8ccb6]">{words}</span>}
      {action}
    </div>
  );
}

/** The live race beside the name: the top few, the viewer's row in gold, and a note under it. */
export function RacePanel({ race, now, more }: { race: LiveRace; now: number; more?: ReactNode }) {
  const end = stampMs(race.endDate);
  return (
    <div className="flex h-full flex-col gap-[7px] rounded-xl border border-card-border bg-[#141010f0] px-[18px] py-4">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
        {race.icon && <GameIcon src={race.icon} size="sm" />}
        <span className="text-xs font-semibold text-accent-green-light">On now</span>
        <ClanLink href={race.href} className="min-w-0 truncate text-[16px] font-bold hover:text-gold-light">
          {race.name}
        </ClanLink>
        {end && <span className="ml-auto text-[13px] text-text-muted">{endsInText(end - now)}</span>}
      </div>
      {race.rows.length === 0 && (
        <div className="flex flex-col gap-0.5 py-1">
          <span className="display text-[20px] font-bold leading-tight">Nobody has scored yet</span>
          <span className="text-[13px] text-text-muted">The first to score takes the lead.</span>
        </div>
      )}
      <ol className="flex flex-col gap-[7px] empty:hidden">
        {race.rows.map((r) => (
          <li
            key={`${r.rank}-${r.name}`}
            className={`grid grid-cols-[22px_minmax(0,1fr)_minmax(48px,32%)_auto] items-center gap-2 sm:grid-cols-[26px_minmax(0,130px)_1fr_minmax(56px,auto)] sm:gap-2.5 rounded-lg px-1 ${r.mine ? 'bg-[#2a221c] py-1.5' : 'py-[3px]'}`}
          >
            <span className={`display text-[18px] font-bold ${r.leader || r.mine ? 'text-gold-light' : 'text-foreground'}`}>{r.rank}</span>
            <span className={`truncate text-[13px] ${r.mine ? 'font-bold' : 'font-medium'}`}>{r.name}</span>
            <span className="h-2 rounded bg-[#2a221c]">
              <span className={`block h-2 rounded ${r.leader || r.mine ? 'bg-gold' : 'bg-[#7a6a55]'}`} style={{ width: `${Math.max(2, r.pct)}%` }} />
            </span>
            <span className="text-right text-[13px] tabular-nums">
              {r.value.toLocaleString('en-US')} {race.unit}
            </span>
          </li>
        ))}
      </ol>
      {race.pics.length > 1 && race.rows.length < 4 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {race.pics.map((p) => (
            <GameIcon key={p} src={p} />
          ))}
        </div>
      )}
      <div className="mt-auto flex flex-wrap items-baseline gap-x-3 gap-y-1 pt-1">
        <span className="text-[12.5px] text-text-muted">{race.note}</span>
        {more && <span className="ml-auto text-[12.5px]">{more}</span>}
      </div>
    </div>
  );
}

/** The right half of the banner when nothing live has a race: what's on as a short list, or nothing. */
export function OnNowMini({ items }: { items: { key: string; href: string; name: string; line: string; icon?: string | null }[] }) {
  if (items.length === 0) return null;
  return (
    <div className="flex h-full flex-col gap-2 rounded-xl border border-card-border bg-[#141010f0] px-[18px] py-4">
      <span className="text-xs font-semibold text-accent-green-light">On now</span>
      {items.slice(0, 4).map((i) => (
        <ClanLink key={i.key} href={i.href} className="group flex items-center gap-2.5 border-t border-[#2a221c] pt-2 first-of-type:border-t-0 first-of-type:pt-0">
          {i.icon && <GameIcon src={i.icon} />}
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-[14px] font-semibold group-hover:text-gold-light">{i.name}</span>
            <span className="truncate text-xs text-text-muted">{i.line}</span>
          </span>
        </ClanLink>
      ))}
    </div>
  );
}

/** The bar a staff member sees above the visitor's page. */
export function PreviewBar({ home }: { home: string }) {
  return (
    <div className="mb-2.5 flex flex-col gap-2 rounded-[10px] border border-card-border bg-card-bg px-3.5 py-2.5 text-[13px] sm:flex-row sm:items-center">
      <span>You’re seeing the page as someone outside the clan sees it. Presence, your own standing and members-only events follow what the clan shows strangers.</span>
      <ClanLink href={home} className="shrink-0 self-start rounded-lg border border-gold px-3 py-1.5 text-[12.5px] font-semibold text-gold-light transition-colors hover:bg-gold/10 sm:ml-auto sm:self-auto">
        Back to my view
      </ClanLink>
    </div>
  );
}

/**
 * Staff's switch to the visitor's view, in the banner's corner. `home` is the clan's own address
 * (clanBasePath): a bare "/" is not a clan path, so ClanLink would leave it alone and send staff to
 * Anvil's home instead.
 */
export function SeeAsVisitor({ home }: { home: string }) {
  return (
    <ClanLink href={`${home}?as=visitor`} className="inline-block rounded-lg border border-card-border bg-[#141010cc] px-[11px] py-1.5 text-xs text-foreground transition-colors hover:border-gold/60">
      See it as a visitor
    </ClanLink>
  );
}

/** A card on the page: the site's card, a display-face title, an optional note and link. */
export function HomeCard({
  title,
  note,
  more,
  children,
  id,
  className = '',
  size = 'lg',
}: {
  title?: ReactNode;
  note?: ReactNode;
  more?: { href: string; label: string };
  children: ReactNode;
  id?: string;
  className?: string;
  size?: 'lg' | 'sm';
}) {
  return (
    <section id={id} className={`flex scroll-mt-20 flex-col gap-2.5 rounded-[14px] border border-card-border bg-card-bg px-4 py-3.5 ${className}`}>
      {(title || note || more) && (
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          {title && <h2 className={`display font-bold ${size === 'lg' ? 'text-[20px]' : 'text-[18px]'}`}>{title}</h2>}
          {note && <span className="text-[13px] text-text-muted">{note}</span>}
          {more && (
            <ClanLink href={more.href} className="ml-auto text-[13px] text-gold hover:text-gold-light">
              {more.label}
            </ClanLink>
          )}
        </div>
      )}
      {children}
    </section>
  );
}

/** The week's drops as item sprites, rarest first, with the rate as small text. */
export function LootGrid({ items, total }: { items: LootItem[]; total: number }) {
  if (items.length === 0) return null;
  return (
    <HomeCard title="Loot this week" note={`${total} drop${total === 1 ? '' : 's'} worth showing. Rarest first.`} more={{ href: '/members?tab=lately&f=drops', label: 'All drops' }}>
      <ul className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        {items.map((l) => {
          const rate = lootRarityText(l);
          return (
            <li key={l.key} className="flex min-w-0 items-center gap-2 rounded-[10px] border border-[#2a221c] bg-background px-2 py-2 sm:gap-2.5 sm:px-2.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#2a221c] sm:h-11 sm:w-11">
                {l.itemId != null && (
                  // eslint-disable-next-line @next/next/no-img-element -- cached item sprite
                  <img src={itemIconUrl(l.itemId)} alt="" className="h-8 w-9 object-contain [image-rendering:pixelated]" />
                )}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-semibold">
                  {l.itemName}
                  {l.count > 1 && <span className="font-normal text-text-muted"> x{l.count}</span>}
                </span>
                <ClanLink href={`/members/${encodeURIComponent(l.rsn)}`} className="block truncate text-xs text-text-muted hover:text-foreground">
                  {l.rsn}
                </ClanLink>
                {rate && <span className={`block text-[11.5px] ${lootTone(l) === 'rare' ? 'text-[#d98ac0]' : 'text-gold'}`}>{l.haulItems != null ? `${rate}, ${l.haulItems} items` : rate}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </HomeCard>
  );
}

/** Finished results, a series folded into one line (lib/clanHomeRules foldFinished). */
export function FinishedCard({ lines, more = { href: '/events', label: 'All results' } }: { lines: FinishedLine[]; more?: { href: string; label: string } }) {
  if (lines.length === 0) return null;
  return (
    <HomeCard title="Recently finished" more={more}>
      <ul className="grid gap-x-6 md:grid-cols-2">
        {lines.map((f) => (
          <li key={f.key} className="min-w-0 border-t border-[#2a221c] py-2.5">
            <ClanLink href={f.href} className="group flex items-center gap-2.5 text-[13px]">
              {f.icon && <GameIcon src={f.icon} />}
              <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5">
              <b className="truncate font-semibold group-hover:text-gold-light">{f.name}</b>
              <span className="max-w-[180px] truncate text-right text-gold-light">{f.winner ?? <span className="text-text-dim">No winner</span>}</span>
              <span className="truncate text-xs text-text-muted">{f.sub}</span>
              <span className="text-right text-xs text-text-muted">{f.when}</span>
              </span>
            </ClanLink>
          </li>
        ))}
      </ul>
    </HomeCard>
  );
}

/** A skill, boss, item or the event's own picture on its dark square, beside the name it stands for. */
export function GameIcon({ src, size = 'md' }: { src: string; size?: 'sm' | 'md' | 'lg' }) {
  const [box, img] = { sm: ['h-7 w-7 rounded-md', 'h-5 w-5'], md: ['h-9 w-9 rounded-lg', 'h-7 w-7'], lg: ['h-16 w-16 rounded-xl', 'h-11 w-11'] }[size];
  return (
    <span className={`flex shrink-0 items-center justify-center bg-[#2a221c] ${box}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- cached game art or the event's own picture */}
      <img src={src} alt="" className={`${img} rounded object-contain`} />
    </span>
  );
}

/** What's next: its name, a countdown to the start, one line, and its button. */
export function NextUpCard({
  name,
  href,
  start,
  now,
  line,
  action,
  icon,
}: {
  name: string;
  href: string;
  icon?: string | null;
  start: number | null;
  now: number;
  line: string;
  action: { label: string; href: string; quiet?: boolean } | null;
}) {
  return (
    <section className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[14px] border border-card-border bg-card-bg px-4 py-3.5">
      {icon && <GameIcon src={icon} size="lg" />}
      <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-0.5">
        <span className="text-xs font-semibold text-text-muted">Next up</span>
        <ClanLink href={href} className="display text-[22px] font-bold leading-tight hover:text-gold-light">
          {name}
        </ClanLink>
        {line && <span className="text-[12.5px] text-text-muted">{line}</span>}
      </div>
      {start != null && <HomeCountdown at={start} serverNow={now} />}
      {action && (
        <ClanLink
          href={action.href}
          className={`ml-auto whitespace-nowrap rounded-[9px] px-3.5 py-2 text-[13px] font-semibold transition-colors ${
            action.quiet ? 'border border-card-border text-foreground hover:border-gold/60' : 'bg-gold text-brown-dark hover:bg-gold-light'
          }`}
        >
          {action.label}
        </ClanLink>
      )}
    </section>
  );
}

/** The week's top player over the scene: name, what they did, and their best drop as a sprite. */
export function TopPlayerCard({ rsn, line, drop }: { rsn: string; line: string; drop: { itemId: number; text: string } | null }) {
  return (
    <section className="relative h-[190px] overflow-hidden rounded-[14px] border border-card-border">
      {/* eslint-disable-next-line @next/next/no-img-element -- cached game art (lib/assetUrls) */}
      <img src={HOME_SCENE} alt="" className="absolute inset-0 h-full w-full object-cover grayscale-[.3]" style={{ objectPosition: '50% 40%' }} />
      <div aria-hidden className="absolute inset-0 bg-[linear-gradient(180deg,#14101000_0%,#141010e6_78%)]" />
      <div className="absolute inset-x-4 bottom-3.5 flex flex-col gap-1">
        <span className="text-xs font-semibold text-gold-light">Top player this week</span>
        <ClanLink href={`/members/${encodeURIComponent(rsn)}`} className="display truncate pb-0.5 text-[34px] font-bold leading-[1.15] hover:text-gold-light">
          {rsn}
        </ClanLink>
        <span className="text-[13.5px]">{line}</span>
        {drop && (
          <span className="flex items-center gap-2 text-[12.5px] text-[#d8ccb6]">
            {/* eslint-disable-next-line @next/next/no-img-element -- cached item sprite */}
            <img src={itemIconUrl(drop.itemId)} alt="" className="h-7 w-7 object-contain [image-rendering:pixelated]" />
            {drop.text}
          </span>
        )}
      </div>
    </section>
  );
}

/** The clan's XP by day this week, today in gold, with the comparison and the streak line. */
export function ThisWeekCard({ days, total, deltaPct, line }: { days: { day: string; xp: number }[]; total: number; deltaPct: number | null; line: string | null }) {
  if (total === 0 && !line) return null;
  const max = Math.max(...days.map((d) => d.xp), 1);
  const weekday = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'narrow', timeZone: 'UTC' });
  const note = deltaPct == null ? `${short(total)} XP` : `${short(total)} XP, ${deltaPct >= 0 ? 'up' : 'down'} ${Math.abs(deltaPct)}% on last week`;
  return (
    <HomeCard title="This week" note={<span className="text-xs">{note}</span>} size="sm">
      {total > 0 && (
        <div className="flex h-20 items-end gap-1.5">
          {days.map((d, i) => (
            <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end gap-[3px]" title={`${d.day}: ${d.xp ? `${short(d.xp)} XP` : 'nothing tracked'}`}>
              {/* The bar has its own box: a percentage of the whole column left no room for the day under it, and the tall days all came out level. */}
              <span className="flex min-h-0 w-full flex-1 items-end">
                <span className={`block w-full rounded-t-[3px] ${i === days.length - 1 ? 'bg-gold' : 'bg-[#5a4a3a]'}`} style={{ height: `${d.xp ? Math.max(4, Math.round((d.xp / max) * 100)) : 3}%` }} />
              </span>
              <span className="text-[10.5px] text-text-dim">{weekday(d.day)}</span>
            </div>
          ))}
        </div>
      )}
      {line && <p className="text-[12.5px] text-text-muted">{line}</p>}
    </HomeCard>
  );
}

/** "Around now" without a Discord card: who the plugin says is in game. */
export function InGameChips({ names, max = 6 }: { names: string[]; max?: number }) {
  if (names.length === 0) return null;
  const shown = names.slice(0, max);
  const more = names.length - shown.length;
  return (
    <HomeCard title="Around now" note={<span className="text-xs">{names.length} in game</span>} size="sm">
      <div className="flex flex-wrap gap-1.5">
        {shown.map((n) => (
          <ClanLink key={n} href={`/members/${encodeURIComponent(n)}`} className="rounded-full border border-card-border bg-background px-2.5 py-1 text-xs hover:border-gold/50">
            {n}
          </ClanLink>
        ))}
        {more > 0 && (
          <ClanLink href="/members" className="rounded-full border border-card-border bg-background px-2.5 py-1 text-xs text-text-muted hover:text-foreground">
            {more} more
          </ClanLink>
        )}
      </div>
    </HomeCard>
  );
}

/** A list of what's on or coming, one row each: picture, name, one line, the viewer's place. */
export interface OnNowItem {
  key: string;
  href: string;
  tone: 'live' | 'open' | 'soon';
  tag: string;
  name: string;
  sub: string;
  iconUrl?: string | null;
  you?: string | null;
  cta: { label: string; href: string; primary: boolean };
}

const TAG_TONE = { live: 'text-accent-green-light', open: 'text-gold-light', soon: 'text-text-muted' } as const;

export function OnNowList({ items, member }: { items: OnNowItem[]; member: boolean }) {
  return (
    <ul className="flex flex-col">
      {items.map((e) => (
        <li
          key={e.key}
          className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 border-t border-[#2a221c] py-2.5 first:border-t-0 first:pt-0 ${
            member ? 'sm:grid-cols-[minmax(0,1fr)_170px_auto]' : 'sm:grid-cols-[minmax(0,1fr)_auto]'
          }`}
        >
          <ClanLink href={e.href} className={`group flex min-w-0 items-center gap-3 ${member ? 'max-sm:col-span-2' : ''}`}>
            {e.iconUrl && (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#2a221c]">
                {/* eslint-disable-next-line @next/next/no-img-element -- cached game art or the event's own picture */}
                <img src={e.iconUrl} alt="" className="h-8 w-8 rounded object-contain" />
              </span>
            )}
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-[14px] font-semibold group-hover:text-gold-light">{e.name}</span>
              <span className="truncate text-xs text-text-muted">
                <span className={TAG_TONE[e.tone]}>{e.tag}</span>. {e.sub}
              </span>
            </span>
          </ClanLink>
          {member && <span className={`text-[13px] ${e.you ? 'font-semibold text-gold-light' : 'text-text-dim'}`}>{e.you ?? 'Not in it'}</span>}
          <ClanLink
            href={e.cta.href}
            className={`justify-self-start whitespace-nowrap rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition-colors sm:justify-self-end ${
              e.cta.primary ? 'bg-gold text-brown-dark hover:bg-gold-light' : 'border border-card-border text-foreground hover:border-gold/50'
            }`}
          >
            {e.cta.label}
          </ClanLink>
        </li>
      ))}
    </ul>
  );
}
