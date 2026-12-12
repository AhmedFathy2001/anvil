import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, memberClogItems, users } from '@/db/schema';
import { apexCharacter, apexClan, type ApexCharacter } from '@/lib/apexProfiles';
import { verifyPluginTokenUser } from '@/lib/auth';
import { hasPlatformRole } from '@/lib/clanRoles';
import { LAB_CLAN_SLUG } from '@/lib/lab';
import { loadPlayerCard } from '@/lib/playerCard';
import type { PlayerCard } from '@/lib/playerCardShape';
import { FALLBACK_TABLES, lacksMainStats, withModeStats } from '@/lib/modeStatsCard';
import { publicHiscoresCard } from '@/lib/publicHiscoresCard';
import { rateLimit } from '@/lib/rate-limit';
import { mediaForCharacter } from '@/lib/profileMedia';
import { clanSeat } from '@/lib/seatScope';
import { avatarUrl } from '@/lib/discord-oauth';
import { displayCaseForPlayer } from '@/lib/displayCase';
import { luckCandidates } from '@/lib/clogLuckBoard';
import { pinLuck } from '@/lib/pinLuck';
import { pluginVersionHeader } from '@/lib/pluginSeen';
import { itemLuck } from '@/lib/logPageFacts';
import { supporterForPlayer } from '@/lib/supporter';
import { canAnimateProfileMedia } from '@/lib/profileMediaRules';
import { mediaRevision } from '@/lib/pluginUi/mediaRevision';
import { clanBeforeSpace, namespaceOf, parseTypedSlug, slugWhere } from '@/lib/clanSlugLookup';

// The reads behind the plugin's cards, shared by the card routes (/api/players/<rsn>/card,
// /api/clans/<slug>/card) and the panel's views (/api/plugin/ui), so both answer the same.

/** The person behind the Account Token, as the player id visibility is judged by; null without one. */
export async function viewerPlayerId(request: Request): Promise<number | null> {
  const viewer = await verifyPluginTokenUser(request);
  if (!viewer) return null;
  const row = await db.query.users.findFirst({ where: eq(users.id, viewer.userId), columns: { playerId: true } });
  return row?.playerId ?? null;
}

export type CardLookup =
  | { kind: 'card'; card: PlayerCard }
  | { kind: 'missing' }
  | { kind: 'busy'; retryAfterSec: number }
  | { kind: 'limited'; retryAfterSec: number };

/**
 * A character's card, with the /p/<rsn> visibility rule (apexCharacter): a hidden character is told
 * the same as for a name not on Anvil. Such a name falls back to the OSRS hiscores (lib/publicHiscoresCard) — the only path here
 * that reaches Jagex, so it alone carries the per-IP limit.
 */
export async function lookupPlayerCard(request: Request, rsn: string): Promise<CardLookup> {
  if (!rsn || rsn.length > 12) return { kind: 'missing' };
  const character = await apexCharacter(rsn, await viewerPlayerId(request));
  if (character) {
    const card = await loadPanelPlayerCard(character);
    if (!lacksMainStats(card)) return { kind: 'card', card };
    // Nothing on the main game: it may be a game-mode save. The same per-address limit as any other
    // read that can reach Jagex; over it, or with nothing found, the card goes out as it is.
    const limit = await rateLimit(request, 'player-card-lookup', { limit: 30, windowMs: 60_000 });
    return { kind: 'card', card: limit.ok ? await modeStatsOver(card) : card };
  }

  const limit = await rateLimit(request, 'player-card-lookup', { limit: 30, windowMs: 60_000 });
  if (!limit.ok) return { kind: 'limited', retryAfterSec: Math.max(1, Math.ceil((limit.reset - Date.now()) / 1000)) };
  const result = await publicHiscoresCard(rsn);
  if (result.kind === 'card') return { kind: 'card', card: lacksMainStats(result.card) ? await modeStatsOver(result.card) : result.card };
  if (result.kind === 'busy') return { kind: 'busy', retryAfterSec: result.retryAfterSec };
  // Not on the main table at all: a mode-only name still gets a card, built from its mode table.
  for (const from of FALLBACK_TABLES) {
    const mode = await publicHiscoresCard(rsn, { table: from.table }).catch(() => null);
    if (mode?.kind === 'card') return { kind: 'card', card: withModeStats(mode.card, mode.card, from) };
  }
  return { kind: 'missing' };
}

/** `card` with a game-mode table's numbers over it, when the name is on one; else `card` unchanged. */
async function modeStatsOver(card: PlayerCard): Promise<PlayerCard> {
  for (const from of FALLBACK_TABLES) {
    const mode = await publicHiscoresCard(card.rsn, { table: from.table }).catch(() => null);
    if (mode?.kind === 'card' && !lacksMainStats(mode.card)) return withModeStats(card, mode.card, from);
  }
  return card;
}

export async function loadPanelPlayerCard(character: ApexCharacter): Promise<PlayerCard> {
  const card = await loadPlayerCard(character);
  if (card.clogPages.length) {
    // What they hold of each log item, for the log search's "got 3" (playerCardUi logPanes).
    // clan-scope: global -- an OSRS account is one account however many clans roster it.
    const held = await db
      .select({ itemId: memberClogItems.itemId, quantity: memberClogItems.quantity })
      .from(memberClogItems)
      .where(eq(memberClogItems.accountId, character.accountId))
      .catch(() => []);
    card.clogQty = Object.fromEntries(held.map((h) => [h.itemId, h.quantity]));
  }
  if (!character.personId || !character.personMedia) return card;
  // Their own uploads show on every character by default; the Discord picture fallback says who the
  // person is, so it only stands in where they link characters publicly.
  const discordOk = character.personPublic || character.viewerOwns;
  const [media, discordAvatar, displayCase] = await Promise.all([
    mediaForCharacter(character.accountId, character.personId).catch(() => ({ avatar: null, banner: null })),
    discordOk ? panelDiscordAvatar(character.personId) : Promise.resolve(null),
    displayCaseForPlayer(character.personId, { accountId: character.accountId }),
  ]);
  card.panelMedia = {
    avatar: !!media.avatar || !!discordAvatar,
    avatarAnimated: !!media.avatar?.animated || (!media.avatar && !!discordAvatar?.animated),
    banner: !!media.banner,
    bannerAnimated: !!media.banner?.animated,
    // A character override is a different URL, so switching to/from one changes this; the banner's
    // focal point is in it too, since the panel crops there.
    revision: mediaRevision(media.avatar?.src, media.banner?.src, media.banner ? `p${media.banner.position}` : null, discordAvatar?.src),
  };
  const cands = luckCandidates();
  const kcOf = (key: string) => [...card.bosses, ...card.topBosses].find((b) => b.key === key)?.kc ?? 0;
  const kills: Record<string, number> = {};
  for (const b of [...card.bosses, ...card.topBosses]) kills[b.key] = Math.max(kills[b.key] ?? 0, b.kc);
  card.displayCase = displayCase.map((p) => {
    if ((p.kind !== 'drop' && p.kind !== 'clog') || p.itemId <= 0) return p;
    // A log slot with its count: copies held against what the rate owed by today's kills (lib/logPageFacts).
    // Else the drop's own KC against the rate (lib/pinLuck). Neither known: no line.
    const held = p.kind === 'clog' && p.qty ? itemLuck({ quantity: p.qty, kcAtUnlock: p.kc }, cands.find((c) => c.itemId === p.itemId)?.sources ?? [], kills) : null;
    const luck = held ? { text: held.text, tone: held.tone === 'green' ? ('green' as const) : ('muted' as const) } : pinLuck({ itemId: p.itemId, source: p.source, kc: p.kc, qty: p.qty }, cands, kcOf);
    return luck ? { ...p, luck } : p;
  });
  return card;
}

/** Most recently used Discord login for a person, used only when they uploaded no Anvil avatar. */
export async function panelDiscordAvatar(playerId: number): Promise<{ src: string; animated: boolean } | null> {
  try {
    const [[row], supporter] = await Promise.all([
      db
        .select({ discordId: users.discordId, discordAvatar: users.discordAvatar })
        .from(users)
        .where(and(eq(users.playerId, playerId), isNotNull(users.discordId), isNotNull(users.discordAvatar)))
        .orderBy(desc(users.lastLoginAt), desc(users.id))
        .limit(1),
      supporterForPlayer(playerId).catch(() => null),
    ]);
    if (!row?.discordId) return null;
    const src = avatarUrl(row.discordId, row.discordAvatar);
    const mayMove = canAnimateProfileMedia(supporter?.tier.id ?? null);
    return src ? { src, animated: mayMove && !!row.discordAvatar?.startsWith('a_') } : null;
  } catch {
    return null;
  }
}

/**
 * A clan by slug if the caller may see it: any clan the platform lists publicly (apexClan — the test
 * the clan's public page uses), plus the caller's OWN clan whatever its listing, read off the Account
 * Token, so a member sees their clan's card even when it keeps itself off the directory.
 */
export async function visibleClan(request: Request, rawSlug: string) {
  if (rawSlug.length > 128) return null;
  // The plugin echoes slugs bare, so a bare one means the clan (else the space); a card for a space
  // that shares its slug with a clan hands back `s/<slug>` to say which.
  const typed = parseTypedSlug(rawSlug);
  if (!typed) return null;
  const slug = typed.slug;
  // clan-scope: global -- resolving a clan by slug is what this is.
  const clan = await db.query.clans.findFirst({
    where: slugWhere(slug, typed.kind),
    orderBy: [clanBeforeSpace],
    columns: { id: true, slug: true, name: true, logoUrl: true, bannerUrl: true, bannerPosition: true, status: true, kind: true },
  });
  if (!clan || clan.status === 'suspended') return null;
  if ((await apexClan(slug, namespaceOf(clan.kind))) != null) return clan;
  // The hidden lab clan opens for platform staff, so its test drops can be tried in the panel.
  if (clan.slug === LAB_CLAN_SLUG && namespaceOf(clan.kind) === 'clan') return (await pluginStaff(request)) ? clan : null;

  const playerId = await viewerPlayerId(request);
  if (playerId == null) return null;
  // clan-scope: global -- does this person hold a live seat in this one clan.
  const [seat] = await db
    .select({ id: clanMemberships.id })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    // A member or guest seat: an event player's seat opens its event, not the clan (lib/pluginBoards
    // still addresses that one board through it).
    .where(and(eq(clanMemberships.clanId, clan.id), eq(accounts.playerId, playerId), isNull(clanMemberships.leftAt), clanSeat()))
    .limit(1);
  return seat ? clan : null;
}

/** Is the plugin's login platform staff (it may open the lab clan and react to its test drops)? */
export async function pluginStaff(request: Request): Promise<boolean> {
  const viewer = await verifyPluginTokenUser(request);
  if (!viewer) return false;
  const row = await db.query.users.findFirst({ where: eq(users.id, viewer.userId), columns: { platformRole: true } });
  return hasPlatformRole(row?.platformRole, 'staff');
}

/** The plugin draws the Feed tab (capability 'panel-rows'): the clan card can drop its long drop log. */
/** The plugin draws the Supporter tenure shapes (glyphs 'star-ring', 'star-hex', 'hex'), not only 'star'. */
export function hasTenureGlyphs(request: Request): boolean {
  return request.headers.get('X-Anvil-Glyphs') === '1';
}

export function hasFeedTab(request: Request): boolean {
  return request.headers.get('X-Anvil-Feed-Tab') === '1';
}

/** The plugin can open its own tabs from a panel row (`{ a: 'tab' }`): the Feed pointer becomes a link. */
export function hasTabLinks(request: Request): boolean {
  return Number(request.headers.get('X-Anvil-Tab-Links')) >= 1;
}

/** ...and open the Feed tab ON a given list (`{ a: 'tab', tab: 'feed', args }`): a board's feed or chat. */
export function hasTabArgs(request: Request): boolean {
  return Number(request.headers.get('X-Anvil-Tab-Links')) >= 2;
}

/** ...and start or stop session recording from a panel button (`{ a: 'rec' }`). */
export function hasRecAction(request: Request): boolean {
  return Number(request.headers.get('X-Anvil-Tab-Links')) >= 3;
}

/** Does this plugin stream (the `rec` action's `live`, the LIVE box)? X-Anvil-Tab-Links 4 and up. */
export function hasLiveAction(request: Request): boolean {
  return Number(request.headers.get('X-Anvil-Tab-Links')) >= 4;
}

/** ...and hide the stream from the panel (`{ a: 'brb' }`: viewers see Be right back)? X-Anvil-Tab-Links 5 and up. */
export function hasBrbAction(request: Request): boolean {
  return Number(request.headers.get('X-Anvil-Tab-Links')) >= 5;
}

/** The first plugin build whose filter fills templates (`at`, `x`): the log search's matched item and item rows. */
export const LOG_SEARCH_MIN_PLUGIN = '1.17.3';

/**
 * Does this plugin fill filter templates? By its X-Anvil-Plugin-Version; unknown reads as no. An older
 * plugin would ignore them anyway, so this only spares it the bytes.
 */
export function hasLogSearch(request: Request): boolean {
  const parts = (v: string | null | undefined) => /^\s*(\d+(?:\.\d+)*)/.exec(v ?? '')?.[1].split('.').map(Number) ?? null;
  const a = parts(pluginVersionHeader(request));
  const b = parts(LOG_SEARCH_MIN_PLUGIN)!;
  if (!a) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}

/**
 * The first plugin build that handles the guide panel's new pieces — the `copy` action, the Lookup
 * tab's Players | Guides switch (`tab: 'lookup'`), the quill glyphs, the `region` arg on view
 * 'guides', and the item push (POST /api/plugin/items). Older plugins get the fallbacks (copy on the
 * site, no switch, a text rank).
 */
export const GUIDES_PANEL_MIN_PLUGIN = '1.17.3';

/** Does this plugin take the guide panel's phase-2 pieces? Same version test as hasLogSearch. */
export function hasGuidesPanel(request: Request): boolean {
  return versionAtLeast(pluginVersionHeader(request), GUIDES_PANEL_MIN_PLUGIN);
}

function versionAtLeast(have: string | null | undefined, want: string): boolean {
  const parts = (v: string | null | undefined) => /^\s*(\d+(?:\.\d+)*)/.exec(v ?? '')?.[1].split('.').map(Number) ?? null;
  const a = parts(have);
  const b = parts(want)!;
  if (!a) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}

/** The plugin draws `img` nodes (capability 'panel-images'): proof thumbnails in a tile's detail. */
export function hasPanelImages(request: Request): boolean {
  return request.headers.get('X-Anvil-Panel-Images') === '1';
}
