import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { apexCharacter, type ApexCharacter } from '@/lib/apexProfiles';
import { isApexHost } from '@/lib/clanContext';
import { verifyUser } from '@/lib/auth';
import { loadPlayerCard } from '@/lib/playerCard';
import type { PlayerCard } from '@/lib/playerCardShape';
import { comparePlayers, queryName } from '@/lib/compare';
import { headToHeadDescription } from '@/lib/linkText';
import Corners from './Corners';
import { accountTop } from '@/lib/memberCard';
import CompareSearch from './CompareSearch';
import Arena from './Arena';
import LogBoard from './LogBoard';
import { BoardTile, Commentary, RoundRecap, TaleOfTheTape, WithinReach, edgeOf } from './MatchParts';
import { duelBadges, matchResult, overtakeTargets, roundHighlights, type Highlight, type RoundKey, type Unlock } from '@/lib/compareMatch';
import { buildCompareHits, pbSeconds } from '@/lib/compareSearch';
import { ITEM_ASSET_PREFIX } from '@/lib/assetUrls';
import { compareInsights } from '@/lib/compareInsights';
import { getDailySeries } from '@/lib/memberProfile';
import { clogItemLabels, clogPageItems } from '@/lib/clogDataset';
import { db } from '@/db';
import { accounts, memberClogItems } from '@/db/schema';
import { inArray } from 'drizzle-orm';
import { SKILL_LABELS } from '@/lib/constants';
import { bossIconForStatKey, itemIconUrl, skillIconUrl } from '@/lib/tileIcons';
import ClanLink from '@/components/ClanLink';
import { CompareForm } from './CompareParts';

export const dynamic = 'force-dynamic';

/**
 * Two characters, side by side: /compare?a=<rsn>&b=<rsn>.
 *
 * Built to be PASTED. "Who's further, me or you?" is a conversation clanmates already have in
 * Discord, settled today by two hiscores tabs and some squinting. A link that answers it — headline
 * numbers with the leader in gold, then every skill, boss and log page where the two actually differ
 * — is the comparison and the bragging rights in one URL.
 *
 * SAME VISIBILITY AS /p/<rsn>, and for the same reason: `apexCharacter` is the one rule. A name it
 * does not answer for gets the form back with "not on Anvil".
 *
 * The numbers come off `loadPlayerCard`, the loader the plugin's card already uses, so a comparison
 * can never disagree with the profile each name links to.
 */

interface Resolved {
  /** The names as typed, for refilling the form. */
  rawA: string;
  rawB: string;
  a: ApexCharacter | null;
  b: ApexCharacter | null;
}

async function resolve(sp: Record<string, string | string[] | undefined>): Promise<Resolved> {
  const rawA = (Array.isArray(sp.a) ? sp.a[0] : sp.a)?.trim() ?? '';
  const rawB = (Array.isArray(sp.b) ? sp.b[0] : sp.b)?.trim() ?? '';
  const nameA = queryName(sp.a);
  const nameB = queryName(sp.b);
  const session = nameA || nameB ? await verifyUser() : null;
  const viewer = session?.playerId ?? null;
  const [a, b] = await Promise.all([
    nameA ? apexCharacter(nameA, viewer) : Promise.resolve(null),
    nameB ? apexCharacter(nameB, viewer) : Promise.resolve(null),
  ]);
  return { rawA, rawB, a, b };
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { a, b } = await resolve(await searchParams);
  if (!a || !b) return { title: 'Compare players — Anvil' };
  const title = `${a.rsn} vs ${b.rsn} — Anvil`;
  const tail = 'Levels, XP, efficiency, boss kills and collection log, side by side on Anvil.';
  const description = headToHeadDescription(a.rsn, b.rsn, comparePlayers(...(await Promise.all([loadPlayerCard(a), loadPlayerCard(b)]))).headline, tail);
  const image = `/api/og/compare/${encodeURIComponent(a.rsn)}/${encodeURIComponent(b.rsn)}`;
  return {
    title,
    description,
    openGraph: { title, description, type: 'website', siteName: 'Anvil', images: [{ url: image, width: 1200, height: 630, alt: title }] },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  };
}

export default async function ComparePlayersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isApexHost((await headers()).get('host'))) notFound();
  const sp = await searchParams;
  const { rawA, rawB, a, b } = await resolve(sp);

  if (!a || !b) {
    // Only names that were actually typed are "missing"; an empty side is just a question not asked.
    const missing = [rawA && !a ? rawA : null, rawB && !b ? rawB : null].filter((n): n is string => !!n);
    return (
      <div className="mx-auto w-full max-w-3xl">
        <PageHeading />
        <CompareForm
          action="/compare"
          a={a?.rsn ?? rawA}
          b={b?.rsn ?? rawB}
          missing={missing}
          noun="player"
          placeholderA="Zezima"
          placeholderB="Lynx Titan"
          maxLength={12}
        />
        <p className="mt-4 text-xs text-text-dim">
          Any character its owner has shared can be compared. Clans can be compared too, at{' '}
          <ClanLink href="/compare/clans" className="text-gold hover:underline">
            /compare/clans
          </ClanLink>
          .
        </p>
      </div>
    );
  }

  const session = await verifyUser();
  const viewerPlayer = session?.playerId ?? null;
  const [cardA, cardB] = await Promise.all([loadPlayerCard(a), loadPlayerCard(b)]);
  const topOf = (c: ApexCharacter, card: PlayerCard) =>
    accountTop({ accountId: c.accountId, rsn: card.rsn, totalLevel: card.totalLevel, ehb: card.ehb ?? 0, combatLevel: card.combatLevel, viewerPlayerId: viewerPlayer });
  const [topA, topB, seriesA, seriesB, ownedRows, owners] = await Promise.all([
    topOf(a, cardA),
    topOf(b, cardB),
    getDailySeries(a.accountId, 8),
    getDailySeries(b.accountId, 8),
    // Both logs' items, for the page-by-page itemized view.
    // clan-scope: global -- two characters' own collection logs, already visibility-checked above.
    db
      .select({
        accountId: memberClogItems.accountId,
        itemId: memberClogItems.itemId,
        pageName: memberClogItems.pageName,
        kcAtUnlock: memberClogItems.kcAtUnlock,
      })
      .from(memberClogItems)
      .where(inArray(memberClogItems.accountId, [a.accountId, b.accountId])),
    // Who owns each side, so a target offers a challenge only to the person who can chase it.
    // clan-scope: global -- the two characters on this page, already visibility-checked above.
    db.select({ id: accounts.id, playerId: accounts.playerId }).from(accounts).where(inArray(accounts.id, [a.accountId, b.accountId])),
  ]);
  const cmp = comparePlayers(cardA, cardB);
  const weekOf = (series: { ehpGained: number; ehbGained: number }[]) =>
    series.length >= 7 ? series.slice(-7).reduce((t, d) => t + d.ehpGained + d.ehbGained, 0) : null;
  const insights = compareInsights(cardA, cardB, cmp, { a: weekOf(seriesA), b: weekOf(seriesB) });
  const ownedA = new Set(ownedRows.filter((r) => r.accountId === a.accountId).map((r) => r.itemId));
  const ownedB = new Set(ownedRows.filter((r) => r.accountId === b.accountId).map((r) => r.itemId));
  const hits = buildCompareHits({
        a: cardA,
        b: cardB,
        cmp,
        ownedA,
        ownedB,
        pageItems: clogPageItems,
        skillLabel: (k) => SKILL_LABELS[k] ?? k,
        icons: { skill: (k) => skillIconUrl(k), boss: (k) => bossIconForStatKey(k), item: itemIconUrl },
      });

  const labels = clogItemLabels();
  const unlocksOf = (accountId: number): Unlock[] =>
    ownedRows
      .filter((r) => r.accountId === accountId)
      .map((r) => ({ itemId: r.itemId, name: labels.get(r.itemId) ?? `Item ${r.itemId}`, page: r.pageName, kc: r.kcAtUnlock }));
  const match = matchResult(cmp, cardA, cardB);
  const targets = overtakeTargets(cmp, cardA, cardB, { a: ownedA, b: ownedB }, clogPageItems, (k) => SKILL_LABELS[k] ?? k);
  const badges = duelBadges(match, cardA, cardB, { a: unlocksOf(a.accountId), b: unlocksOf(b.accountId) });
  const owns = (accountId: number) => viewerPlayer != null && owners.some((o) => o.id === accountId && o.playerId === viewerPlayer);
  const canChallenge = { a: owns(a.accountId), b: owns(b.accountId) };

  const timeNames = [...new Set([...cardA.times.map((t) => t.name), ...cardB.times.map((t) => t.name)])];

  // Nothing to line up page by page: say whose log is missing, or that they match.
  const noLog = [!cardA.clog ? cardA.rsn : null, !cardB.clog ? cardB.rsn : null].filter(Boolean);
  const logNote = (
    <p className="rounded-xl border border-dashed border-card-border px-5 py-4 text-sm text-text-muted">
      {noLog.length ? `${noLog.join(' and ')} ${noLog.length === 2 ? "haven't" : "hasn't"} synced a collection log yet, so there is nothing to line up page by page.` : 'Every page matches, slot for slot.'}
    </p>
  );

  // The match layout's rounds as boards of tiles, each opened by its recap and the two knockouts.
  const names = { a: cardA.rsn, b: cardB.rsn };
  const highlights = roundHighlights(cmp, cardA, cardB, (k) => SKILL_LABELS[k] ?? k);
  const pageIcon = new Map(cmp.logPages.map((p) => [p.name, p.iconItemId]));
  const highlightIcon = (h: Highlight) =>
    h.round === 'skills' ? skillIconUrl(h.key) : h.round === 'log' ? ((id) => (id != null ? itemIconUrl(id) : null))(pageIcon.get(h.key) ?? null) : bossIconForStatKey(h.key);
  const recap = (k: RoundKey) => <RoundRecap round={match.rounds.find((r) => r.key === k)!} names={names} highlights={highlights} icon={highlightIcon} />;
  const boardGrid = 'grid grid-cols-3 gap-1.5 sm:grid-cols-5 md:grid-cols-6';
  const matchPanels: Partial<Record<RoundKey, ReactNode>> = {
        skills:
          cmp.skills.length > 0 ? (
            <section>
              {recap('skills')}
              <div className={boardGrid}>
                {SKILL_TAB_ORDER.map((key) => cmp.skills.find((x) => x.key === key))
                  .filter((x): x is NonNullable<typeof x> => !!x)
                  .map((x) => (
                    <BoardTile
                      key={x.key}
                      src={skillIconUrl(x.key)}
                      label={SKILL_LABELS[x.key] ?? x.key}
                      a={x.levelA ?? '—'}
                      b={x.levelB ?? '—'}
                      leader={x.leader}
                      edge={Math.min(1, edgeOf(x.xpA, x.xpB) * 2)}
                      title={`${SKILL_LABELS[x.key] ?? x.key}: ${x.xpA?.toLocaleString('en-US') ?? '?'} to ${x.xpB?.toLocaleString('en-US') ?? '?'} xp`}
                    />
                  ))}
              </div>
            </section>
          ) : null,
        bosses:
          cmp.bosses.length > 0 ? (
            <section>
              {recap('bosses')}
              <div className={boardGrid}>
                {cmp.bosses.map((x) => (
                  <BoardTile
                    key={x.key}
                    src={bossIconForStatKey(x.key)}
                    label={x.label}
                    a={x.kcA != null ? x.kcA.toLocaleString('en-US') : '—'}
                    b={x.kcB != null ? x.kcB.toLocaleString('en-US') : '—'}
                    leader={x.leader}
                    edge={edgeOf(x.kcA, x.kcB)}
                    title={x.label}
                  />
                ))}
              </div>
            </section>
          ) : null,
        log:
          cardA.clog && cardB.clog && cmp.logPages.length > 0 ? (
            <section>
              {recap('log')}
              <p className="mb-2 text-xs text-text-dim">Pages where you differ. Pick one to see it slot by slot.</p>
              <LogBoard
                pages={cmp.logPages.map((p) => ({
                  key: p.name,
                  tile: (
                    <BoardTile
                      src={p.iconItemId != null ? itemIconUrl(p.iconItemId) : null}
                      label={p.name}
                      a={p.a}
                      b={p.b}
                      leader={p.leader}
                      edge={p.total > 0 ? Math.min(1, (Math.abs(p.a - p.b) / p.total) * 4) : 0}
                      title={`${p.name}: ${p.a} to ${p.b} of ${p.total}`}
                    />
                  ),
                  slots: <SlotGrid items={clogPageItems(p.name)} ownedA={ownedA} ownedB={ownedB} names={names} />,
                }))}
              />
            </section>
          ) : (
            logNote
          ),
        times:
          timeNames.length > 0 ? (
            <section>
              {recap('times')}
              <div className={boardGrid}>
                {timeNames.map((n) => {
                  const ta = cardA.times.find((t) => t.name === n);
                  const tb = cardB.times.find((t) => t.name === n);
                  const sa = pbSeconds(ta?.best);
                  const sb = pbSeconds(tb?.best);
                  const leader = sa && sb ? (sa < sb ? 'a' : sb < sa ? 'b' : 'tie') : sa ? 'a' : sb ? 'b' : null;
                  // Seconds are close races: a tenth faster already counts for a lot.
                  const edge = sa && sb ? Math.min(1, (Math.abs(sa - sb) / Math.max(sa, sb)) * 10) : 1;
                  return (
                    <BoardTile key={n} src={bossIconForStatKey((ta ?? tb)!.icon)} label={n} a={ta?.best ?? '—'} b={tb?.best ?? '—'} leader={leader} edge={edge} title={n} />
                  );
                })}
              </div>
            </section>
          ) : null,
      };

  return (
    <div className="mx-auto w-full max-w-5xl">
      <Corners
        match={match}
        a={{ card: cardA, top: topA }}
        b={{ card: cardB, top: topB }}
        badges={badges}
        // What the five sides below the names do not already say.
        tape={<TaleOfTheTape rows={cmp.headline.filter((r) => ['Total XP', 'Hours played'].includes(r.label))} />}
      />

      <Arena
        match={match}
        names={names}
        panels={matchPanels}
        initial={(match.rounds.find((r) => (r.winner === 'a' || r.winner === 'b') && matchPanels[r.key]) ?? match.rounds[0]).key}
      />

      <WithinReach targets={targets} names={names} canChallenge={canChallenge} />

      <CompareSearch hits={hits} nameA={cardA.rsn} nameB={cardB.rsn} itemPrefix={ITEM_ASSET_PREFIX} />

      <Commentary insights={insights} names={names} />

      <p className="mt-8 text-xs text-text-dim">
        Compare someone else:{' '}
        <ClanLink href={`/compare?a=${encodeURIComponent(cardA.rsn)}`} className="text-gold hover:underline">
          {cardA.rsn} vs …
        </ClanLink>
      </p>
    </div>
  );
}

/** The in-game skill tab, read left to right. */
const SKILL_TAB_ORDER = [
  'attack', 'hitpoints', 'mining', 'strength', 'agility', 'smithing', 'defence', 'herblore', 'fishing',
  'ranged', 'thieving', 'cooking', 'prayer', 'crafting', 'firemaking', 'magic', 'fletching', 'woodcutting',
  'runecraft', 'slayer', 'farming', 'construction', 'hunter', 'sailing',
];

function PageHeading() {
  return (
    <div className="mb-5">
      <h1 className="display text-2xl font-semibold">Compare players</h1>
      <p className="mt-1 text-sm text-text-muted">Two characters side by side — levels, bosses and collection log.</p>
    </div>
  );
}

/** A log page slot by slot: both have it, only one does (in their colour), or neither (faded). */
function SlotGrid({
  items,
  ownedA,
  ownedB,
  names,
}: {
  items: { id: number; name: string }[];
  ownedA: Set<number>;
  ownedB: Set<number>;
  names: { a: string; b: string };
}) {
  return (
    <div className="flex flex-wrap justify-center gap-1.5">
      {items.map((item) => {
        const hasA = ownedA.has(item.id);
        const hasB = ownedB.has(item.id);
        const who = hasA && hasB ? 'both have it' : hasA ? `only ${names.a}` : hasB ? `only ${names.b}` : 'neither has it';
        return (
          <span
            key={item.id}
            title={`${item.name}: ${who}`}
            className={`flex h-10 w-10 items-center justify-center rounded-md border-2 ${
              hasA && hasB
                ? 'border-card-border bg-brown-light/40'
                : hasA
                  ? 'border-gold bg-gold/10'
                  : hasB
                    ? 'border-[#8fb4d4] bg-[#8fb4d4]/10'
                    : 'border-transparent bg-brown-dark/40 opacity-30'
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- remote game sprites, tiny and cached */}
            <img src={itemIconUrl(item.id)} alt="" loading="lazy" className="max-h-8 max-w-8 object-contain [image-rendering:pixelated]" />
          </span>
        );
      })}
    </div>
  );
}
