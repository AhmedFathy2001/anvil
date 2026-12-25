import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, accountStatSnapshots, memberClogItems } from '@/db/schema';
import { parseStatKeyTimes } from '@/lib/liveStats';
import { clanTakes, dropRarity, enrichNotable, freshSiteKc, judgeDropFor, type CandidateItem, type DropCandidate, type DropVerdict } from '@/lib/notifyDrops';
import { parsePluginStats } from '@/lib/pluginStats';
import { jsonStatValue } from '@/lib/statTracking';
import { characterClanDrops, dropHookFilters } from '@/lib/notifyDefaults';
import { getDayAverages, steadyValue } from '@/lib/itemPrices';
import { itemNameIndex } from '@/lib/notifyDropItems';
import { getNotifyPrefs } from '@/lib/notifyPrefsStore';
import { clanPluginSettings } from '@/lib/pluginConfigEnrolled';
import { getClanDropDefaults } from '@/lib/pluginConfig';
import { pluginModeThresholds } from '@/lib/worldModeStore';

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = 128) => (typeof v === 'string' ? v.slice(0, max) : null);

/** A drop candidate off the notify body, or null when it isn't one. */
export function parseCandidate(raw: unknown): DropCandidate | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.items) || o.items.length === 0 || o.items.length > 50) return null;
  const items: CandidateItem[] = [];
  for (const it of o.items) {
    const i = (it ?? {}) as Record<string, unknown>;
    const qty = num(i.qty);
    const value = num(i.value);
    const name = str(i.name);
    if (!name || qty == null || qty < 1 || value == null || value < 0) return null;
    items.push({ id: num(i.id), name, qty: Math.round(qty), value: Math.round(value) });
  }
  return {
    rsn: str(o.rsn, 12),
    source: str(o.source),
    sourceKind: str(o.sourceKind, 32),
    kc: num(o.kc),
    kcOf: str(o.kcOf, 64),
    items,
    key: o.key === true,
    note: str(o.note, 512),
    notable: o.notable === 'loot' || o.notable === 'unlock' ? o.notable : null,
  };
}

/**
 * Judge a drop the plugin's screenshot gate let through (facts.judge): the post's facts and which of the
 * person's destinations take it, or null when nothing in it posts. The addressed clan's floor and guaranteed list, the person's prefs, and this
 * world's mode thresholds — what the plugin used to read off its own config to decide the same thing.
 */
export async function judgeDropRequest(
  request: Request,
  clanId: number,
  userId: number,
  accountId: number | null,
  facts: unknown,
): Promise<DropVerdict | null> {
  const candidate = parseCandidate(facts);
  if (!candidate) return null;
  const [prefs, settings, mode, names, hooks, days] = await Promise.all([
    getNotifyPrefs(userId),
    clanPluginSettings(clanId),
    pluginModeThresholds(request, { userId, addressedClanId: clanId, accountId: async () => accountId }),
    itemNameIndex(),
    dropHookFilters(userId),
    getDayAverages(),
  ]);
  // The client's prices follow the latest trade, however odd (lib/itemPrices steadyPrice).
  for (const it of candidate.items) if (it.id != null) it.value = steadyValue(it.value, it.qty, days.get(it.id));
  const clan = await characterClanDrops(accountId, clanId, settings.dropRarityFloor);
  const ctx = {
    prefs,
    clan,
    mode,
    guaranteed: settings.facts?.guaranteed,
    nameOf: names.nameOf,
    // The clan's own list: an item only on the person's list posts to their own webhooks, not here.
    clanAlways: alwaysSet(settings.alwaysNotifyItems),
  };
  const verdict = judgeDropFor(candidate, ctx, hooks);
  if (!verdict) return null;
  // A host clan judges a guest's drop by ITS rules (Ahmed, 2026-11-30: a 150k shard at 1/1,524 reached
  // a 1/128-and-1m channel because only the guest's own clan's rules and Anvil's minimums were asked).
  verdict.takesClan = async (hostId: number) => {
    const [host, defaults] = await Promise.all([clanPluginSettings(hostId), getClanDropDefaults(hostId)]);
    const floor = host.dropRarityFloor != null && host.dropRarityFloor > 0 ? host.dropRarityFloor : null;
    return clanTakes(candidate, { ...ctx, clan: { ...defaults, hardFloor: floor }, clanAlways: alwaysSet(host.alwaysNotifyItems) });
  };
  return verdict;
}

const alwaysSet = (items: string[] | null | undefined) => new Set((items ?? []).map((n: string) => n.trim().toLowerCase()));

/**
 * A notable item's facts with what the site knows added (lib/notifyDrops enrichNotable): an unlock's
 * one possible source, the drop rate, and this character's kill count there when the plugin sent
 * none. The count is the reading the site already holds (hiscores read + live push, one row by id);
 * nothing is fetched. Any other facts come back unchanged.
 */
export async function withNotableFacts(facts: unknown, accountId: number | null, nowMs: number = Date.now()): Promise<unknown> {
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)) return facts;
  const o = facts as Record<string, unknown>;
  if (o.notable !== 'loot' && o.notable !== 'unlock') return facts;
  const { nameOf, idsByName } = await itemNameIndex();
  const kc = num(o.kc);
  // clan-scope: global -- an OSRS account is one account however many clans roster it.
  const [row] = accountId == null || (kc != null && kc > 0)
    ? []
    : await db
      .select({ live: accounts.liveStats, keyTimes: accounts.liveStatKeyTimes, polledAt: accounts.statsPolledAt, snapshot: accountStatSnapshots.snapshot })
      .from(accounts)
      .leftJoin(accountStatSnapshots, eq(accountStatSnapshots.accountId, accounts.id))
      .where(eq(accounts.id, accountId));
  const live = parsePluginStats(row?.live);
  const keyTimes = parseStatKeyTimes(row?.keyTimes);
  return enrichNotable(o, {
    nameOf,
    idsOf: (name) => idsByName.get(name),
    siteKc: row
      ? (key) => freshSiteKc({
        hiscores: jsonStatValue(row.snapshot, 'boss', key),
        polledAt: row.snapshot ? row.polledAt : null,
        live: live[key],
        liveAt: keyTimes[key],
      }, nowMs)
      : undefined,
  });
}

/** A collection-log row this fresh was written by this very drop's unlock, not an earlier copy. */
const UNLOCK_RACE_MS = 15 * 60_000;

/**
 * A single-item drop with how many copies this character's collection log already held (`heldBefore`),
 * so its luck line measures the second ring against players holding two, not one. The count is the
 * last log sync's, so it can trail; a slot first seen within minutes is this drop's own unlock. Facts
 * come back unchanged when the item isn't in their synced log or there's no character.
 */
export async function withHeldBefore(facts: unknown, accountId: number | null, nowMs: number = Date.now()): Promise<unknown> {
  if (accountId == null || !facts || typeof facts !== 'object' || Array.isArray(facts)) return facts;
  const o = facts as Record<string, unknown>;
  if (!Array.isArray(o.items) || o.items.length !== 1) return facts;
  const id = num((o.items[0] as Record<string, unknown> | null)?.id);
  if (id == null || id <= 0) return facts;
  // clan-scope: global -- the collection log belongs to the account, not a seat.
  const [row] = await db
    .select({ quantity: memberClogItems.quantity, firstSeenAt: memberClogItems.firstSeenAt })
    .from(memberClogItems)
    .where(and(eq(memberClogItems.accountId, accountId), eq(memberClogItems.itemId, id)));
  if (!row) return facts;
  const seen = row.firstSeenAt ? Date.parse(row.firstSeenAt) : NaN;
  const held = row.quantity - (Number.isFinite(seen) && nowMs - seen < UNLOCK_RACE_MS ? 1 : 0);
  return held > 0 ? { ...o, heldBefore: held } : facts;
}

/**
 * A named pet's drop rate, filled in here off the same tables as rare drops (the plugin used to price it
 * itself). Unchanged facts when it already has one, or when there's nothing to price it by.
 */
export async function withPetRarity(facts: unknown): Promise<unknown> {
  if (!facts || typeof facts !== 'object') return facts;
  const o = facts as Record<string, unknown>;
  const itemId = num(o.itemId);
  const name = str(o.name);
  const source = str(o.source);
  if (o.dropRate != null || itemId == null || itemId <= 0 || !name || !source) return facts;
  const { nameOf } = await itemNameIndex();
  // A pet the server files under a killable monster is by definition an npc drop.
  const rate = dropRarity(str(o.sourceKind, 32) ?? 'npc', source, { id: itemId, name, qty: 1 }, nameOf);
  return rate != null && rate > 0 ? { ...o, dropRate: rate } : facts;
}
