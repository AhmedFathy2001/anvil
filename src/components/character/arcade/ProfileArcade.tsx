'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';

import CollectionLog, { type CollectionLogProps } from '@/app/members/[rsn]/CollectionLog';
import PersonalLuck from '@/app/members/[rsn]/PersonalLuck';
import ProfileClipsTab from '@/app/members/[rsn]/ProfileClipsTab';
import LatestClips from './LatestClips';
import { ClipDialog } from '@/components/ClipCard';
import type { FeedClip } from '@/lib/clipFeed';
import LocalTime from '@/components/LocalTime';
import MomentReactions from '@/components/MomentReactions';
import { BOSSES, SKILL_LABELS } from '@/lib/constants';
import { METAL_LOOK, METALS, killTier, type Metal } from '@/lib/accountTiers';
import type { BossTask } from '@/lib/combatTasks';
import type { CompetitionHistory, DailyPoint, MilestoneRow, UpcomingMilestone, AccountProfile } from '@/lib/memberProfile';
import { groupLootHauls, type LootHaul } from '@/lib/lootHauls';
import { momentSentence } from '@/lib/moments';
import type { MomentRow } from '@/lib/momentsStore';
import { TAB_SLUG, profileLinkState, type ProfileLinkState, type ProfileTab } from '@/lib/profileLink';
import type { SiteReactions } from '@/lib/siteReactions';
import { levelUps, statTrends } from '@/lib/statTrends';
import { activityImageUrl, bossIconForStatKey, itemIconUrl, skillIconUrl, wikiImageUrl } from '@/lib/tileIcons';
import { totalXpLabel } from '@/lib/totalXpMilestones';
import { setUrlParams } from '@/lib/urlState';
import { progressToLevel } from '@/lib/xp';
import BossesTab from './BossesTab';
import { ArcadeModal, CountUp, Flame, MetalShield, SectionHead, Segmented, Sprite, TierBar, fmtCompact } from './parts';
import SkillsTab from './SkillsTab';

// The character profile's tabs. Five, one question each: how are they doing (Overview), and then
// the four places to dig — Skills, Bosses, Collection, Moments. Every tab renders from data the
// server already sent, so switching is instant.

const TABS: { key: ProfileTab; label: string }[] = [
  { key: 'stats', label: 'Overview' },
  { key: 'skills', label: 'Skills' },
  { key: 'bosses', label: 'Bosses' },
  { key: 'collection', label: 'Collection' },
  { key: 'moments', label: 'Moments' },
];

const bossLabel = (key: string) => BOSSES.find((b) => b.key === key)?.label ?? key;
const SKULL_ICON = wikiImageUrl('Skull_(status)_icon.png');
const XP_99 = 13_034_431;

function milestoneText(m: MilestoneRow): string {
  const label = m.metric ? (SKILL_LABELS[m.metric] ?? bossLabel(m.metric)) : null;
  switch (m.kind) {
    case 'level':
      return `${m.threshold} ${label}`;
    case 'xp':
      return `${fmtCompact(m.threshold)} ${label} XP`;
    case 'kc':
      return `${m.threshold.toLocaleString()} ${label} kills`;
    case 'ehp':
      return `${m.threshold.toLocaleString()} efficient hours played`;
    case 'ehb':
      return `${m.threshold.toLocaleString()} efficient hours bossed`;
    case 'totalxp':
      return `${totalXpLabel(m.threshold)} total XP`;
    default:
      return `${m.kind} ${m.threshold}`;
  }
}

type FeedKind = 'time' | 'milestone' | 'unlock' | 'drop' | 'task' | 'death';
interface FeedEntry {
  key: string;
  kind: FeedKind;
  label: string;
  value: string | null;
  at: string;
  icon: string | null;
  momentId?: number;
  /** PK loot or a loot key's contents, one row for the pile (lib/lootHauls). */
  haul?: LootHaul;
  /** A clip of this moment, when there is one this viewer may watch. */
  clip?: FeedClip;
}

const KIND: Record<FeedKind, { label: string; color: string }> = {
  time: { label: 'PB', color: '#6cc4e8' },
  unlock: { label: 'Log', color: '#7fd99a' },
  milestone: { label: 'Level', color: '#c9b99f' },
  drop: { label: 'Drop', color: '#e8b33a' },
  task: { label: 'Task', color: '#b48cf0' },
  death: { label: 'Death', color: '#e0675c' },
};

export interface ProfileArcadeProps {
  profile: AccountProfile;
  series: DailyPoint[];
  milestones: MilestoneRow[];
  history: CompetitionHistory;
  upcoming: UpcomingMilestone[];
  collection: CollectionLogProps;
  moments: MomentRow[];
  reactions?: SiteReactions;
  accountProgress?: ReactNode;
  records?: ReactNode;
  goals?: ReactNode;
  /** The player-shape radar (against the clan), shown in the Overview. */
  shape?: ReactNode;
  h2h?: ReactNode;
  initial?: ProfileLinkState;
  bossPages?: Record<string, string>;
  /** Each boss's own kill rungs (lib/accountTiers killStepsFor), keyed by stat key. */
  killSteps?: Record<string, number[]>;
  /** Each killed boss's combat tasks (lib/combatTasks bossTasksByKey). Absent when none synced. */
  bossTasks?: Record<string, BossTask[]>;
  /** Moment id → the clip of it (lib/clipMomentLinks), so a Lately row can play it. */
  clipLinks?: Record<number, FeedClip>;
  clips?: { count: number; capped: boolean; accountId: number; clanId?: number; /** The Latest clips row: only with the recording module on. */ latest?: boolean };
  streak: { weeks: number; best: number; history: string[] } | null;
}

export default function ProfileArcade(props: ProfileArcadeProps) {
  const { profile, series, milestones, history, collection, moments, reactions, initial, clips } = props;
  const bossPages = useMemo(() => props.bossPages ?? {}, [props.bossPages]);
  const killSteps = useMemo(() => props.killSteps ?? {}, [props.killSteps]);
  const bossTasks = useMemo(() => props.bossTasks ?? {}, [props.bossTasks]);
  const [tab, setTabState] = useState<ProfileTab>(initial?.tab ?? 'stats');
  const [pick, setPick] = useState<string | undefined>(initial?.pick);
  const setTab: OpenTab = (next, key) => {
    setTabState(next);
    setPick(key);
    if (key) window.scrollTo({ top: 0, behavior: 'smooth' });
    setUrlParams({ tab: next === 'stats' ? null : TAB_SLUG[next], stat: null, boss: next === 'bosses' ? key ?? null : null, skill: next === 'skills' ? key ?? null : null, ...(next === 'collection' ? {} : { page: null }) });
  };
  // Back/forward: the router's cached copy carries the tab it first rendered with; the address wins.
  useEffect(() => {
    const fromUrl = profileLinkState(Object.fromEntries(new URLSearchParams(window.location.search))).tab ?? 'stats';
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing from the address bar once, on mount
    setTabState((cur) => (cur === fromUrl ? cur : fromUrl));
  }, []);
  const [logPage, setLogPage] = useState<string | undefined>(initial?.page);
  const [momentsView, setMomentsView] = useState<MomentsView>('feed');
  const openLogPage = (page: string) => {
    setLogPage(page);
    setTabState('collection');
    setUrlParams({ tab: 'collection', stat: null, boss: null, skill: null, page });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const trends = useMemo(() => statTrends(series), [series]);
  const levels = useMemo(() => levelUps(series), [series]);
  const feed = useFeed(collection, milestones, moments, levels, props.clipLinks);
  const hasClips = (clips?.count ?? 0) > 0;
  const wins = history.eventWins + history.weeklyWins;
  const killedBosses = profile.bosses.filter((b) => b.kc > 0).length;

  const counts: Partial<Record<ProfileTab, string>> = {
    bosses: killedBosses > 0 ? String(killedBosses) : undefined,
    collection: collection.synced ? `${collection.synced.obtained}` : undefined,
    moments: wins > 0 ? `${wins} won` : feed.length > 0 ? String(Math.min(feed.length, 199)) : undefined,
  };

  return (
    <>
      <nav className="sticky top-0 z-20 -mx-1 mb-6 flex gap-1 overflow-x-auto border-b border-card-border bg-background/90 px-1 py-2 backdrop-blur" role="tablist" aria-label="Profile">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`flex shrink-0 items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition-colors ${
              tab === t.key ? 'bg-gold text-brown-dark' : 'text-text-muted hover:bg-white/5 hover:text-foreground'
            }`}
          >
            {t.label}
            {counts[t.key] && (
              <span className={`rounded-md px-1.5 text-[10px] tabular-nums ${tab === t.key ? 'bg-brown-dark/20' : 'bg-white/5 text-text-dim'}`}>{counts[t.key]}</span>
            )}
          </button>
        ))}
      </nav>

      {tab === 'stats' && (
        <Overview
          {...props}
          bossPages={bossPages}
          killSteps={killSteps}
          trends={trends}
          feed={feed}
          onTab={setTab}
          onClips={() => {
            setMomentsView('clips');
            setTab('moments');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onOpenLogPage={openLogPage}
        />
      )}
      {tab === 'skills' && <SkillsTab profile={profile} trends={trends} levels={levels} initialPick={pick} />}
      {tab === 'bosses' && <BossesTab profile={profile} trends={trends} bossPages={bossPages} collection={collection} onOpenLogPage={openLogPage} killSteps={killSteps} bossTasks={bossTasks} initialPick={pick} />}
      {tab === 'collection' && (
        <div className="space-y-8">
          <CollectionHeader collection={collection} />
          {props.accountProgress}
          <CollectionLog key={logPage ?? ''} {...collection} initialPage={logPage} bare />
          {collection.luck && collection.luck.total.items > 0 && collection.luck.total.expected > 0 && (
            <section id="luck">
              <SectionHead title="Luck" aside="every drop the rates cover" />
              <PersonalLuck {...collection.luck} full />
            </section>
          )}
        </div>
      )}
      {tab === 'moments' && <MomentsTab feed={feed} reactions={reactions} history={history} records={props.records} clips={hasClips ? clips : undefined} view={momentsView} onView={setMomentsView} />}
    </>
  );
}

type MomentsView = 'feed' | 'clips' | 'records' | 'trophies';

/** One part of the Moments tab at a time, so a long clip list never buries the feed under it. */
function MomentsTab({
  feed,
  reactions,
  history,
  records,
  clips,
  view,
  onView,
}: {
  feed: FeedEntry[];
  reactions?: SiteReactions;
  history: CompetitionHistory;
  records?: ReactNode;
  clips?: ProfileArcadeProps['clips'];
  view: MomentsView;
  onView: (v: MomentsView) => void;
}) {
  const trophies = history.events.length + history.weeklies.length;
  const options: [MomentsView, string][] = [['feed', 'Lately']];
  if (clips && clips.count > 0) options.push(['clips', `Clips ${clips.count}${clips.capped ? '+' : ''}`]);
  if (records) options.push(['records', 'Records']);
  if (trophies > 0) options.push(['trophies', `Trophies ${trophies}`]);
  const shown = options.some(([k]) => k === view) ? view : 'feed';
  return (
    <div className="space-y-5">
      {options.length > 1 && (
        <div className="sticky top-14 z-10 -mx-1 bg-background/90 px-1 py-2 backdrop-blur">
          <Segmented label="Moments" value={shown} onChange={onView} options={options} />
        </div>
      )}
      {shown === 'feed' && <Feed feed={feed} reactions={reactions} />}
      {shown === 'clips' && clips && (
        <section id="clips" className="scroll-mt-20">
          <ProfileClipsTab accountId={clips.accountId} clanId={clips.clanId} />
        </section>
      )}
      {shown === 'records' && records}
      {shown === 'trophies' && <Trophies history={history} />}
    </div>
  );
}

/** One dated stream of everything they did, newest first. */
function useFeed(
  collection: CollectionLogProps,
  milestones: MilestoneRow[],
  moments: MomentRow[],
  levels: ReturnType<typeof levelUps>,
  clipLinks: Record<number, FeedClip> | undefined,
): FeedEntry[] {
  return useMemo(() => {
    const out: FeedEntry[] = [];
    for (const b of collection.bests) {
      if (b.at) out.push({ key: `pb-${b.activity}`, kind: 'time', label: b.activity, value: b.time, at: b.at, icon: activityImageUrl(b.activity) });
    }
    for (const m of milestones) {
      out.push({
        key: `ms-${m.kind}-${m.metric ?? ''}-${m.threshold}`,
        kind: 'milestone',
        label: milestoneText(m),
        value: null,
        at: m.noticedAt,
        icon: m.metric ? (skillIconUrl(m.metric) ?? bossIconForStatKey(m.metric)) : skillIconUrl('overall'),
      });
    }
    // Level-ups from the daily rows; a 99 is the milestone above already.
    for (const [skill, ups] of Object.entries(levels)) {
      for (const l of ups) {
        if (l.level >= 99) continue;
        out.push({
          key: `lvl-${skill}-${l.level}`,
          kind: 'milestone',
          label: `${l.level} ${SKILL_LABELS[skill] ?? skill}`,
          value: l.from != null && l.level - l.from > 1 ? `+${l.level - l.from}` : null,
          at: `${l.day}T12:00:00Z`,
          icon: skillIconUrl(skill),
        });
      }
    }
    // Log unlocks we watched happen; one the plugin also reported has its own row below.
    const reported = new Set(moments.map((m) => m.itemId).filter((x): x is number => x != null));
    for (const u of collection.recent) {
      if (reported.has(u.itemId)) continue;
      out.push({ key: `clog-${u.itemId}`, kind: 'unlock', label: u.name, value: u.kcAtUnlock != null ? `${u.kcAtUnlock.toLocaleString()} KC` : null, at: u.at, icon: itemIconUrl(u.itemId) });
    }
    const { hauls, rest } = groupLootHauls(moments);
    for (const h of hauls) {
      out.push({
        key: h.key,
        kind: 'drop',
        label: h.lootKey ? 'Loot key' : `PK loot from ${h.source}`,
        value: `${fmtCompact(h.totalGp)} gp`,
        at: h.at,
        icon: h.items[0]?.itemId != null ? itemIconUrl(h.items[0].itemId) : null,
        haul: h,
        clip: h.items.map((it) => clipLinks?.[it.momentId]).find(Boolean),
      });
    }
    for (const m of rest) {
      out.push({
        key: `moment-${m.id}`,
        momentId: m.id,
        clip: clipLinks?.[m.id],
        kind: m.kind === 'ca' ? 'task' : m.kind === 'death' ? 'death' : 'drop',
        label: momentSentence(m),
        value: m.kc != null && m.kc > 0 ? `${m.kc.toLocaleString()} KC` : null,
        at: m.occurredAt,
        icon: m.kind === 'death' ? SKULL_ICON : m.itemId != null ? itemIconUrl(m.itemId) : null,
      });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200);
  }, [collection.bests, collection.recent, milestones, moments, levels, clipLinks]);
}

// ── Overview ────────────────────────────────────────────────────────────────────────────────

function Overview({
  profile,
  series,
  collection,
  upcoming,
  goals,
  shape,
  h2h,
  clips,
  streak,
  trends,
  feed,
  bossPages,
  killSteps,
  onTab,
  onClips,
  onOpenLogPage,
}: ProfileArcadeProps & {
  trends: ReturnType<typeof statTrends>;
  feed: FeedEntry[];
  bossPages: Record<string, string>;
  killSteps: Record<string, number[]>;
  onTab: OpenTab;
  onClips: () => void;
  onOpenLogPage: (page: string) => void;
}) {
  // The last 7 days against the 7 before.
  const week = useMemo(() => {
    const last = series.slice(-7);
    const prev = series.slice(-14, -7);
    const sum = (rows: DailyPoint[], f: (p: DailyPoint) => number) => rows.reduce((s, p) => s + f(p), 0);
    const kills = (p: DailyPoint) => Object.values(p.deltas?.bosses ?? {}).reduce((s, n) => s + n, 0);
    // From the series' own first day of the week, not the clock, so a render is the same every time.
    const since = last[0]?.day ?? '9999';
    const unlocks = collection.recent.filter((u) => u.at.slice(0, 10) >= since).length;
    return {
      xp: sum(last, (p) => p.xpGained),
      xpPrev: sum(prev, (p) => p.xpGained),
      kills: sum(last, kills),
      killsPrev: sum(prev, kills),
      hours: sum(last, (p) => p.ehpGained + p.ehbGained),
      days: last.map((p) => ({ day: p.day, v: p.ehpGained + p.ehbGained })),
      unlocks,
    };
  }, [series, collection.recent]);

  return (
    <div className="space-y-9">
      {/* This week: four big numbers and the streak. */}
      <section>
        <SectionHead title="This week" aside="the last 7 days" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <WeekTile label="XP gained" value={week.xp} format="compact" prev={week.xpPrev} accent="#e8b33a">
            <MiniBars days={week.days} />
          </WeekTile>
          <WeekTile label="Boss kills" value={week.kills} prev={week.killsPrev} accent="#d9483b" />
          <WeekTile label="Log slots" value={week.unlocks} accent="#7fd99a" sub={collection.closest ? `${collection.closest.remaining} from finishing ${collection.closest.page}` : undefined} />
          <StreakTile streak={streak} />
        </div>
      </section>

      <TrophyShelf profile={profile} collection={collection} trends={trends} killSteps={killSteps} onTab={onTab} />

      {clips && clips.count > 0 && clips.latest && (
        <LatestClips
          accountId={clips.accountId}
          clanId={clips.clanId}
          count={clips.count}
          capped={clips.capped}
          onAll={() => {
            onClips();
          }}
        />
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <NextUnlocks profile={profile} collection={collection} upcoming={upcoming} killSteps={killSteps} onOpenLogPage={onOpenLogPage} onTab={onTab} />
        <section>
          <SectionHead title="Latest">
            <button type="button" onClick={() => onTab('moments')} className="text-xs font-semibold text-gold hover:underline">
              All moments
            </button>
          </SectionHead>
          {feed.length === 0 ? (
            <p className="rounded-xl border border-dashed border-card-border p-6 text-center text-sm text-text-muted">Nothing yet. Drops, levels and best times show up here as they happen.</p>
          ) : (
            <ul className="space-y-1.5">
              {feed.slice(0, 7).map((e, i) => (
                <FeedRow key={e.key} e={e} index={i} />
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Their goals boards: what they're chasing, after what the account has done. */}
      {goals}

      {shape}

      {h2h}
    </div>
  );
}

function WeekTile({
  label,
  value,
  prev,
  format = 'int',
  accent,
  sub,
  children,
}: {
  label: string;
  value: number;
  prev?: number;
  format?: 'int' | 'compact';
  accent: string;
  sub?: string;
  children?: ReactNode;
}) {
  const delta = prev != null && prev > 0 ? Math.round(((value - prev) / prev) * 100) : null;
  return (
    <div className="arc-rise relative overflow-hidden rounded-2xl border border-card-border bg-card-bg p-4" style={{ background: `linear-gradient(160deg, ${accent}1c, var(--card-bg) 55%)` }}>
      <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">{label}</div>
      <div className="mt-1 text-4xl font-black leading-none" style={{ color: value > 0 ? accent : 'var(--text-muted)' }}>
        {value > 0 && '+'}
        <CountUp value={value} format={format} />
      </div>
      {delta != null && (
        <div className={`mt-1 text-[11px] font-bold ${delta >= 0 ? 'text-accent-green-light' : 'text-red-400'}`}>
          {delta >= 0 ? '▲' : '▼'} {Math.abs(delta)}% on last week
        </div>
      )}
      {sub && <div className="mt-1 text-[11px] text-text-muted">{sub}</div>}
      {children}
    </div>
  );
}

function MiniBars({ days }: { days: { day: string; v: number }[] }) {
  const max = Math.max(...days.map((d) => d.v), 0.01);
  return (
    <div className="mt-3 flex h-8 items-end gap-1">
      {days.map((d, i) => (
        <span key={d.day} className="flex h-full flex-1 items-end" title={`${d.day}: ${d.v.toFixed(1)}h`}>
          <span className={`arc-grow block w-full rounded-sm ${d.v === 0 ? 'bg-white/5' : 'bg-gold/70'}`} style={{ height: d.v === 0 ? '12%' : `${Math.max(15, (d.v / max) * 100)}%`, animationDelay: `${i * 50}ms` }} />
        </span>
      ))}
    </div>
  );
}

function StreakTile({ streak }: { streak: ProfileArcadeProps['streak'] }) {
  const weeks = streak?.weeks ?? 0;
  const recent = (streak?.history ?? []).slice(-12);
  return (
    <div className="arc-rise relative overflow-hidden rounded-2xl border border-[#ff8a3d]/30 p-4" style={{ background: 'linear-gradient(160deg, #ff8a3d22, var(--card-bg) 60%)' }}>
      <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">Streak</div>
      <div className="mt-1 flex items-center gap-2">
        <Flame size={30} lit={weeks > 0} />
        <span className={`text-4xl font-black leading-none ${weeks > 0 ? 'text-[#ff8a3d]' : 'text-text-muted'}`}>{weeks}</span>
        <span className="text-sm text-text-muted">{weeks === 1 ? 'week' : 'weeks'}</span>
      </div>
      {streak && <div className="mt-1 text-[11px] text-text-muted">Best {streak.best} weeks</div>}
      {recent.length > 0 && (
        <div className="mt-3 flex gap-1" aria-hidden>
          {recent.map((m, i) => (
            <i key={i} className={`block h-3 flex-1 rounded-sm ${m === 'active' ? 'bg-[#ff8a3d]' : m === 'rest' ? 'bg-[#7ae0ff]' : 'bg-white/5'}`} />
          ))}
        </div>
      )}
    </div>
  );
}

/** The four things worth bragging about, each with its picture. */
function TrophyShelf({
  profile,
  collection,
  trends,
  killSteps,
  onTab,
}: {
  profile: AccountProfile;
  collection: CollectionLogProps;
  trends: ReturnType<typeof statTrends>;
  killSteps: Record<string, number[]>;
  onTab: OpenTab;
}) {
  const rarest = collection.showcase[0] ?? null;
  const priciest = collection.valuable[0] ?? null;
  // Their proudest boss: the highest rung for that boss, then the most hours there. 3,000 Scorpia
  // loses to 100 Zuk.
  const rung = (b: { key: string; kc: number }) => {
    const t = killTier(b.kc, killSteps[b.key]);
    return METALS.indexOf(t.metal) + (t.next ? t.progress : 0);
  };
  const topBoss = profile.bosses.filter((b) => b.kc > 0).sort((a, b) => rung(b) - rung(a) || b.ehb - a.ehb)[0] ?? null;
  const topSkill = profile.skills.filter((s) => s.key !== 'overall').sort((a, b) => b.xp - a.xp)[0] ?? null;
  const cards: ReactNode[] = [];
  if (rarest) {
    cards.push(
      <ShelfCard
        key="rarest"
        kicker="Rarest find"
        title={rarest.name}
        icon={itemIconUrl(rarest.itemId)}
        glow="#b48cf0"
        big={`1 in ${rarest.denominator.toLocaleString()}`}
        sub={rarest.kcAtUnlock != null ? `${rarest.source}, at ${rarest.kcAtUnlock.toLocaleString()} KC` : rarest.source}
        onClick={() => onTab('collection')}
      />,
    );
  }
  if (priciest && priciest.itemId !== rarest?.itemId) {
    cards.push(
      <ShelfCard
        key="priciest"
        kicker="Priciest drop"
        title={priciest.name}
        icon={itemIconUrl(priciest.itemId)}
        glow="#e8b33a"
        big={`${fmtCompact(priciest.value)} gp`}
        sub={priciest.page}
        onClick={() => onTab('collection')}
      />,
    );
  }
  if (topBoss) {
    const tier = killTier(topBoss.kc, killSteps[topBoss.key]);
    cards.push(
      <ShelfCard
        key="boss"
        kicker="Best boss"
        title={bossLabel(topBoss.key)}
        icon={bossIconForStatKey(topBoss.key, 2)}
        glow={METAL_LOOK[tier.metal].color}
        big={`${topBoss.kc.toLocaleString()} kills`}
        sub={`${METAL_LOOK[tier.metal].label} tier${trends.bosses[topBoss.key]?.week ? `, +${trends.bosses[topBoss.key].week} this week` : ''}`}
        metal={tier.metal}
        onClick={() => onTab('bosses', topBoss.key)}
      />,
    );
  }
  if (topSkill) {
    cards.push(
      <ShelfCard
        key="skill"
        kicker="Best skill"
        title={SKILL_LABELS[topSkill.key] ?? topSkill.key}
        icon={skillIconUrl(topSkill.key, 2)}
        glow="#6cc4e8"
        big={`${fmtCompact(topSkill.xp)} XP`}
        sub={topSkill.rank > 0 ? `Rank #${topSkill.rank.toLocaleString()} in the world` : `Level ${topSkill.level}`}
        onClick={() => onTab('skills', topSkill.key)}
      />,
    );
  }
  if (cards.length === 0) return null;
  return (
    <section>
      <SectionHead title="Trophy shelf" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{cards}</div>
    </section>
  );
}

function ShelfCard({ kicker, title, icon, glow, big, sub, metal, onClick }: { kicker: string; title: string; icon: string | null; glow: string; big: string; sub: string; metal?: Metal; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="arc-rise group relative overflow-hidden rounded-2xl border bg-[#15110e] p-4 text-left transition-transform hover:-translate-y-1"
      style={{ borderColor: `${glow}44` }}
    >
      <div className="pointer-events-none absolute inset-x-0 -top-16 mx-auto h-40 w-40 rounded-full blur-3xl transition-opacity group-hover:opacity-100" style={{ background: `${glow}33`, opacity: 0.75 }} aria-hidden />
      <div className="relative flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-[0.18em]" style={{ color: glow }}>
          {kicker}
        </span>
        {metal && <MetalShield metal={metal} size={20} />}
      </div>
      <div className="relative my-3 flex h-20 items-center justify-center">
        <Sprite src={icon} size={64} className="drop-shadow-[0_6px_14px_rgba(0,0,0,.6)] transition-transform group-hover:scale-110" />
      </div>
      <div className="relative truncate text-sm font-bold">{title}</div>
      <div className="relative text-xl font-black" style={{ color: glow }}>
        {big}
      </div>
      <div className="relative truncate text-[11px] text-text-muted">{sub}</div>
    </button>
  );
}

/** Open a tab, on one boss or skill when it is about one. */
type OpenTab = (tab: ProfileTab, pick?: string) => void;

const COLLECTION_LOG_ITEM = 22711;

interface Quest {
  key: string;
  title: string;
  icon: string | null;
  progress: number;
  left: string;
  reward: { text: string; metal?: Metal };
  go?: () => void;
}

/** What they're closest to, from every kind of goal at once, nearest first. */
function NextUnlocks({
  profile,
  collection,
  upcoming,
  killSteps,
  onOpenLogPage,
  onTab,
}: {
  profile: AccountProfile;
  collection: CollectionLogProps;
  upcoming: UpcomingMilestone[];
  killSteps: Record<string, number[]>;
  onOpenLogPage: (page: string) => void;
  onTab: OpenTab;
}) {
  const quests = useMemo(() => {
    const out: Quest[] = [];
    for (const s of profile.skills) {
      if (s.key === 'overall' || s.xp >= XP_99 || s.xp <= 0) continue;
      const p = progressToLevel(s.xp, 99);
      out.push({ key: `99-${s.key}`, title: `99 ${SKILL_LABELS[s.key] ?? s.key}`, icon: skillIconUrl(s.key), progress: p.progress, left: `${fmtCompact(p.xpToNext)} XP`, reward: { text: 'Skillcape' }, go: () => onTab('skills', s.key) });
    }
    for (const b of profile.bosses) {
      const t = killTier(b.kc, killSteps[b.key]);
      if (b.kc <= 0 || !t.next || t.nextAt == null) continue;
      out.push({
        key: `kc-${b.key}`,
        title: `${t.nextAt.toLocaleString()} ${bossLabel(b.key)}`,
        icon: bossIconForStatKey(b.key),
        progress: b.kc / t.nextAt,
        left: `${(t.nextAt - b.kc).toLocaleString()} kills`,
        reward: { text: `${METAL_LOOK[t.next].label} tier`, metal: t.next },
        go: () => onTab('bosses', b.key),
      });
    }
    for (const p of collection.pages) {
      if (p.complete || p.total === 0 || p.obtained === 0 || p.total - p.obtained > 3) continue;
      out.push({ key: `log-${p.name}`, title: `Finish ${p.name}`, icon: itemIconUrl(COLLECTION_LOG_ITEM), progress: p.obtained / p.total, left: `${p.total - p.obtained} ${p.total - p.obtained === 1 ? 'slot' : 'slots'}`, reward: { text: 'Page complete' }, go: () => onOpenLogPage(p.name) });
    }
    for (const u of upcoming) {
      // A round number that is also the boss's next tier, or a 99, is already listed above.
      const tier = u.kind === 'boss' ? killTier(profile.bosses.find((b) => b.key === u.key)?.kc ?? 0, killSteps[u.key]).nextAt : null;
      if (tier === u.target || out.some((q) => q.title === u.label)) continue;
      const tab: ProfileTab = u.kind === 'skill' ? 'skills' : 'bosses';
      out.push({
        key: `up-${u.label}`,
        title: u.label,
        icon: u.kind === 'skill' ? skillIconUrl(u.key) : bossIconForStatKey(u.key),
        progress: u.progress,
        left: u.remaining,
        reward: { text: 'Milestone' },
        go: () => onTab(tab, u.key),
      });
    }
    return out.sort((a, b) => b.progress - a.progress).slice(0, 6);
  }, [profile.skills, profile.bosses, collection.pages, upcoming, killSteps, onOpenLogPage, onTab]);

  if (quests.length === 0) return null;
  return (
    <section>
      <SectionHead title="Next unlocks" aside="closest first" />
      <ul className="space-y-2">
        {quests.map((q, i) => (
          <li key={q.key}>
            <button
              type="button"
              disabled={!q.go}
              onClick={q.go}
              className="arc-rise flex w-full items-center gap-3 rounded-xl border border-card-border bg-card-bg px-3 py-2.5 text-left transition-colors enabled:hover:border-gold/50 disabled:cursor-default"
              style={{ animationDelay: `${i * 60}ms` }}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-black/35">
                {q.icon ? <Sprite src={q.icon} size={26} /> : <span className="text-lg font-black text-gold">{Math.round(q.progress * 100)}</span>}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-sm font-bold">{q.title}</span>
                  <span className="shrink-0 text-[11px] text-text-muted">{q.left} to go</span>
                </span>
                <TierBar progress={q.progress} metal={q.reward.metal ?? 'gilded'} height={6} className="mt-1.5" delay={i * 80} />
              </span>
              <span
                className="hidden shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-bold uppercase tracking-wide sm:flex"
                style={q.reward.metal ? { borderColor: `${METAL_LOOK[q.reward.metal].color}66`, color: METAL_LOOK[q.reward.metal].light } : { borderColor: '#e8b33a55', color: '#ffd35c' }}
              >
                {q.reward.metal && <MetalShield metal={q.reward.metal} size={12} />}
                {q.reward.text}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const CHEST_SLOTS = 8;
/** The plugin sends this many items of one pile, the most valuable first. */
const MOST_REPORTED = 3;

/** The pile laid out as the loot chest shows it: a slot an item, the stack size in the corner. */
function LootChest({ haul }: { haul: LootHaul }) {
  const empty = Math.max(0, CHEST_SLOTS - haul.items.length);
  return (
    <div className="mt-4 rounded-lg border-2 border-[#5a4a33] bg-[#3e3529] p-2 shadow-[inset_0_0_0_1px_#1f1a13]">
      <p className="mb-2 text-center text-[13px] font-bold text-[#ff981f]">{haul.lootKey ? 'Wilderness Loot Chest' : `Loot from ${haul.source}`}</p>
      <ul className="grid grid-cols-4 gap-1 rounded bg-[#2b251c] p-1.5">
        {haul.items.map((it) => (
          <li key={it.momentId} title={`${it.name}, ${it.valueGp.toLocaleString()} gp`} className="relative flex aspect-square items-center justify-center rounded-sm bg-[#3a3226]">
            <Sprite src={it.itemId != null ? itemIconUrl(it.itemId) : null} size={44} />
            {it.quantity > 1 && (
              <span className="absolute left-1 top-0.5 text-[12px] font-bold text-[#ffff00] [text-shadow:1px_1px_0_#000]">{it.quantity >= 100_000 ? fmtCompact(it.quantity) : it.quantity.toLocaleString()}</span>
            )}
          </li>
        ))}
        {Array.from({ length: empty }, (_, i) => (
          <li key={`empty-${i}`} aria-hidden className="aspect-square rounded-sm bg-[#332c21]" />
        ))}
      </ul>
      <p className="mt-2 text-center text-[13px] text-[#ff981f]">
        Value: <span className="font-bold text-white">{haul.totalGp.toLocaleString()} gp</span>
      </p>
    </div>
  );
}

function HaulRow({ e, haul, index, dated }: { e: FeedEntry; haul: LootHaul; index: number; dated: boolean }) {
  const [open, setOpen] = useState(false);
  const k = KIND.drop;
  const shown = haul.items.slice(0, 6);
  return (
    <li
      className="arc-rise flex items-center gap-2 rounded-xl border pr-3 transition-colors hover:border-gold/60"
      style={{ animationDelay: `${Math.min(index, 12) * 40}ms`, borderColor: `${k.color}44`, background: `linear-gradient(100deg, ${k.color}14, var(--card-bg) 45%)` }}
    >
      <button type="button" onClick={() => setOpen(true)} className="flex min-w-0 flex-1 items-center gap-3 py-2 pl-3 text-left">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg" style={{ background: `${k.color}1f` }}>
          <Sprite src={haul.lootKey ? wikiImageUrl('Loot_key.png') : SKULL_ICON} size={24} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{e.label}</span>
          <span className="mt-0.5 flex items-center gap-1">
            {shown.map((it) => (
              <Sprite key={it.momentId} src={it.itemId != null ? itemIconUrl(it.itemId) : null} size={20} />
            ))}
            {haul.items.length > shown.length && <span className="text-[11px] text-text-muted">and {haul.items.length - shown.length} more</span>}
            {dated && (
              <span className="ml-1 text-[11px] text-text-dim">
                <LocalTime date={e.at} format="date" />
              </span>
            )}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block font-mono text-sm font-bold text-gold">{e.value}</span>
          <span className="block text-[10.5px] text-text-muted">{haul.items.length === 1 ? '1 item' : `${haul.items.length} items`}</span>
        </span>
      </button>
      {e.clip && <WatchClip clip={e.clip} />}
      {open && (
        <ArcadeModal label={e.label} onClose={() => setOpen(false)}>
          <div className="p-5">
            <div className="text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color: k.color }}>
              {haul.lootKey ? 'Loot key' : 'PK loot'}
            </div>
            <div className="mt-0.5 pr-8 text-xl font-black">{haul.lootKey ? 'Loot key opened' : `Off ${haul.source}`}</div>
            <div className="mt-1 text-sm text-text-muted">
              <span className="font-mono font-bold text-gold">{haul.totalGp.toLocaleString()} gp</span> in {haul.items.length === 1 ? '1 item' : `${haul.items.length} items`},{' '}
              <LocalTime date={haul.at} />
            </div>
            <LootChest haul={haul} />
            <ul className="mt-4 space-y-1">
              {haul.items.map((it) => (
                <li key={it.momentId} className="flex items-center gap-3 rounded-lg bg-black/25 px-2.5 py-1.5">
                  <Sprite src={it.itemId != null ? itemIconUrl(it.itemId) : null} size={26} />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {it.quantity > 1 && <span className="font-mono text-text-muted">{it.quantity.toLocaleString()} x </span>}
                    {it.name}
                  </span>
                  <span className="shrink-0 font-mono text-sm text-gold">{fmtCompact(it.valueGp)}</span>
                </li>
              ))}
            </ul>
            {haul.items.length === MOST_REPORTED && <p className="mt-3 text-[12px] text-text-dim">The plugin sends up to {MOST_REPORTED} items from each pile, the most valuable first.</p>}
          </div>
        </ArcadeModal>
      )}
    </li>
  );
}

function FeedRow({ e, index, reactions, dated = true }: { e: FeedEntry; index: number; reactions?: SiteReactions; dated?: boolean }) {
  if (e.haul) return <HaulRow e={e} haul={e.haul} index={index} dated={dated} />;
  const k = KIND[e.kind];
  return (
    <li className="arc-rise flex items-center gap-3 rounded-xl border border-card-border bg-card-bg px-3 py-2" style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg" style={{ background: `${k.color}1f` }}>
        <Sprite src={e.icon} size={24} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{e.label}</span>
        <span className="flex items-center gap-2 text-[11px]">
          <span className="font-bold uppercase tracking-wide" style={{ color: k.color }}>
            {k.label}
          </span>
          {dated && (
            <span className="text-text-dim">
              <LocalTime date={e.at} format="date" />
            </span>
          )}
        </span>
        {reactions && e.momentId != null && reactions.byMoment[e.momentId] && (
          <MomentReactions momentId={e.momentId} chips={reactions.byMoment[e.momentId]} canReact={reactions.canReact} target={reactions.target} />
        )}
      </span>
      {e.value && <span className="shrink-0 font-mono text-sm font-bold text-gold">{e.value}</span>}
      {e.clip && <WatchClip clip={e.clip} />}
    </li>
  );
}

/** The play button on a Lately row whose moment was clipped; the clip opens over the page. */
function WatchClip({ clip }: { clip: FeedClip }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Watch the clip"
        title="Watch the clip"
        className="flex shrink-0 items-center gap-1.5 rounded-lg border border-gold/40 bg-gold/10 px-2.5 py-1 text-xs font-bold text-gold transition-colors hover:bg-gold hover:text-brown-dark"
      >
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current" aria-hidden>
          <path d="M8 5v14l11-7z" />
        </svg>
        Clip
      </button>
      {open && <ClipDialog clip={clip} onClose={() => setOpen(false)} />}
    </>
  );
}

// ── Collection ──────────────────────────────────────────────────────────────────────────────

function CollectionHeader({ collection }: { collection: CollectionLogProps }) {
  const s = collection.synced;
  if (!s) return null;
  const pct = s.total > 0 ? s.obtained / s.total : 0;
  const r = 42;
  const c = 2 * Math.PI * r;
  const luck = collection.luck?.total;
  const pagesDone = collection.pages.filter((p) => p.complete).length;
  return (
    <section className="grid gap-4 rounded-2xl border border-card-border bg-card-bg p-5 md:grid-cols-[auto_1fr_auto] md:items-center">
      <div className="flex items-center gap-4">
        <svg width="104" height="104" viewBox="0 0 104 104" role="img" aria-label={`${s.obtained} of ${s.total} log slots`}>
          <circle cx="52" cy="52" r={r} fill="none" stroke="#00000066" strokeWidth="10" />
          <circle cx="52" cy="52" r={r} fill="none" stroke="var(--gold)" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(c * pct).toFixed(1)} ${c.toFixed(1)}`} transform="rotate(-90 52 52)" />
          <text x="52" y="56" textAnchor="middle" fill="var(--foreground)" fontSize="20" fontWeight="900">
            {Math.round(pct * 100)}%
          </text>
        </svg>
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">Collection log</div>
          <div className="text-3xl font-black">
            <CountUp value={s.obtained} />
            <span className="text-base font-bold text-text-muted"> / {s.total.toLocaleString()}</span>
          </div>
          <div className="text-xs text-text-muted">
            Worth <span className="font-bold text-gold">{fmtCompact(collection.totalValue)} gp</span>
          </div>
        </div>
      </div>
      <div className="min-w-0 space-y-1.5 text-sm">
        <div>
          <span className="font-black text-foreground">{pagesDone}</span> <span className="text-text-muted">{pagesDone === 1 ? 'page' : 'pages'} finished</span>
        </div>
        {collection.closest && (
          <div className="text-accent-green-light">
            {collection.closest.remaining} {collection.closest.remaining === 1 ? 'item' : 'items'} from finishing {collection.closest.page}
          </div>
        )}
        <div className="text-[11px] text-text-dim">
          {s.at && (
            <>
              Synced <LocalTime date={s.at} />
            </>
          )}
          {s.pagesSynced < s.pagesTotal && <span className="text-yellow-300/80">. {s.pagesSynced} of {s.pagesTotal} pages seen, open the log in game to fill the rest</span>}
        </div>
      </div>
      {luck && luck.items > 0 && luck.expected > 0 && (
        <a href="#luck" className="rounded-xl border border-card-border bg-black/25 px-4 py-3 text-center hover:border-gold/50">
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">Luck</div>
          <div className={`text-2xl font-black ${luck.percentile >= 50 ? 'text-accent-green-light' : 'text-red-400'}`}>{luck.percentile >= 50 ? 'Spooned' : 'Dry'}</div>
          <div className="text-[11px] text-text-muted">luckier than {Math.min(99, Math.round(luck.percentile))}% of outcomes</div>
        </a>
      )}
    </section>
  );
}

// ── Moments ─────────────────────────────────────────────────────────────────────────────────

function Trophies({ history }: { history: CompetitionHistory }) {
  if (history.events.length === 0 && history.weeklies.length === 0) return null;
  const placed = [
    ...history.events.map((e) => ({ key: `e${e.eventId}`, name: e.name, rank: e.teamRank, of: e.teamsTotal, when: e.endedOn, what: e.points != null ? `${Math.round(e.points).toLocaleString()} pts` : null, kind: 'Bingo' })),
    ...history.weeklies.map((w) => ({ key: `w${w.competitionId}`, name: w.title, rank: w.rank as number | null, of: w.entrants as number | null, when: w.endedOn as string | null, what: w.type === 'efficiency' ? `${(w.gained / 1000).toFixed(1)}h` : fmtCompact(w.gained), kind: 'Weekly' })),
  ].sort((a, b) => (b.when ?? '').localeCompare(a.when ?? ''));
  const medal = (rank: number | null) => (rank === 1 ? '#e8b33a' : rank === 2 ? '#c9d1d9' : rank === 3 ? '#c98a4a' : null);
  return (
    <section>
      <SectionHead title="Trophy cabinet" aside={`${history.eventWins + history.weeklyWins} won, ${history.eventPodiums + history.weeklyPodiums} podiums`} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {placed.slice(0, 16).map((p) => {
          const m = medal(p.rank);
          return (
            <div key={p.key} className={`rounded-xl border p-3 ${m ? '' : 'border-card-border bg-card-bg'}`} style={m ? { borderColor: `${m}66`, background: `linear-gradient(160deg, ${m}22, var(--card-bg) 60%)` } : undefined}>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-text-muted">{p.kind}</span>
                {p.rank != null && (
                  <span className="text-lg font-black" style={{ color: m ?? 'var(--text-muted)' }}>
                    #{p.rank}
                    {p.of ? <span className="text-[11px] font-bold text-text-muted">/{p.of}</span> : null}
                  </span>
                )}
              </div>
              <div className="mt-1 truncate text-sm font-bold">{p.name}</div>
              <div className="text-[11px] text-text-muted">{p.what ?? ''}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Feed({ feed, reactions }: { feed: FeedEntry[]; reactions?: SiteReactions }) {
  const [filter, setFilter] = useState<'all' | 'drops' | 'bests' | 'levels'>('all');
  const [shown, setShown] = useState(30);
  const rows = useMemo(() => {
    const keep: Record<typeof filter, (k: FeedKind) => boolean> = {
      all: () => true,
      drops: (k) => k === 'unlock' || k === 'drop',
      bests: (k) => k === 'time',
      levels: (k) => k === 'milestone' || k === 'task',
    };
    return feed.filter((e) => keep[filter](e.kind));
  }, [feed, filter]);
  // Grouped by day, so a big session reads as one.
  const days = useMemo(() => {
    const out: { day: string; items: FeedEntry[] }[] = [];
    for (const e of rows.slice(0, shown)) {
      const day = e.at.slice(0, 10);
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(e);
      else out.push({ day, items: [e] });
    }
    return out;
  }, [rows, shown]);
  return (
    <section>
      <SectionHead title="Lately">
        <Segmented
          label="Show"
          value={filter}
          onChange={(v) => {
            setFilter(v);
            setShown(30);
          }}
          options={[
            ['all', 'Everything'],
            ['drops', 'Drops'],
            ['bests', 'Best times'],
            ['levels', 'Levels'],
          ]}
        />
      </SectionHead>
      {days.length === 0 ? (
        <p className="rounded-xl border border-dashed border-card-border p-6 text-center text-sm text-text-muted">Nothing of that kind yet.</p>
      ) : (
        <div className="space-y-5">
          {days.map((d) => (
            <div key={d.day} className="grid gap-2 sm:grid-cols-[110px_minmax(0,1fr)]">
              <div className="pt-2 text-xs font-bold uppercase tracking-wide text-text-muted">
                <LocalTime date={`${d.day}T12:00:00Z`} format="date" />
              </div>
              <ul className="space-y-1.5 border-l-2 border-card-border pl-3">
                {d.items.map((e, i) => (
                  <FeedRow key={e.key} e={e} index={i} reactions={reactions} dated={false} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {rows.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + 40)} className="mt-4 w-full rounded-xl border border-card-border py-2.5 text-sm font-semibold text-text-muted hover:border-gold/50 hover:text-foreground">
          Show {Math.min(40, rows.length - shown)} more
        </button>
      )}
    </section>
  );
}
