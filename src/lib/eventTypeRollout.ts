// Event type rollout (lib/eventTypeRolloutRules): the stored map, cached, and what each clan is offered.
//
//   Pickers   await offeredFormats(clan.id)      the cards a clan may pick (its Features and the rollout)
//   APIs      const refused = await eventTypeRefusal(key, clanId); if (refused) return 403 refused
//   Staff     setEventTypeRollout(...)           audit-logged, root only (api/staff/rollouts)

import { inArray } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, clans } from '@/db/schema';
import { getClanFeatures } from '@/lib/clanFeatures';
import { FORMAT_CARDS, type FormatCard, type FormatKey } from '@/lib/formatCatalog';
import { EVENT_MODES, type EventMode } from '@/lib/eventModes';
import { log } from '@/lib/logger';
import { getPlatformSetting, setPlatformSetting } from '@/lib/platformSettings';
import {
  EVENT_TYPE_ROLLOUT_AUDIT,
  EVENT_TYPE_HELD_ERROR,
  EVENT_TYPE_ROLLOUT_KEY,
  parseRolloutMap,
  typeOpenTo,
  withRollout,
  type RolloutMap,
  type TypeRollout,
} from '@/lib/eventTypeRolloutRules';

const KNOWN = FORMAT_CARDS.map((f) => f.key);
const CACHE_MS = 30_000;
let cache: { map: RolloutMap; at: number } | null = null;

/** The held-back types, cached for 30 seconds. `fresh` reads the database (staff pages, right after a change). */
export async function eventTypeRollouts(fresh = false): Promise<RolloutMap> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.map;
  const map = parseRolloutMap(await getPlatformSetting(EVENT_TYPE_ROLLOUT_KEY), KNOWN);
  cache = { map, at: Date.now() };
  return map;
}

/** May this clan create this type of event? */
export async function eventTypeOpen(key: FormatKey | null, clanId: number): Promise<boolean> {
  if (!key) return true;
  return typeOpenTo(await eventTypeRollouts(), key, clanId);
}

/**
 * Why this clan can't create this type (or change an event into it), or null when it can: staff are
 * still trying it on a few clans, or the clan switched it off on its Features page. An event already of
 * that type is never asked.
 */
export async function eventTypeRefusal(key: FormatKey | null, clanId: number): Promise<string | null> {
  if (!key) return null;
  if (!(await eventTypeOpen(key, clanId))) return EVENT_TYPE_HELD_ERROR;
  const card = FORMAT_CARDS.find((f) => f.key === key);
  if (card?.feature && !(await getClanFeatures(clanId)).on(card.feature)) {
    return `${card.name} is switched off for this clan. An admin can switch it back on under Features.`;
  }
  return null;
}

/**
 * The cards this clan's New event pickers show: not switched off on its Features page, and open to it.
 * `featureHidden` are the ones its Features switched off, which the picker names (a held-back type
 * isn't named: the clan has no switch for it).
 */
export async function offeredFormats(clanId: number): Promise<{ offered: FormatCard[]; featureHidden: FormatCard[] }> {
  const [features, map] = await Promise.all([getClanFeatures(clanId), eventTypeRollouts()]);
  const open = FORMAT_CARDS.filter((f) => typeOpenTo(map, f.key, clanId));
  return {
    offered: open.filter((f) => !f.feature || features.on(f.feature)),
    featureHidden: open.filter((f) => f.feature && !features.on(f.feature)),
  };
}

/** Set one type's rollout, and log it in the operator log (/staff/audit). */
export async function setEventTypeRollout(opts: { key: FormatKey; next: TypeRollout; actorUserId: number; actorRole: string }): Promise<RolloutMap> {
  const before = await eventTypeRollouts(true);
  const after = withRollout(before, opts.key, opts.next);
  await setPlatformSetting(EVENT_TYPE_ROLLOUT_KEY, Object.keys(after).length ? JSON.stringify(after) : null);
  cache = null;
  await db
    .insert(clanAuditLog)
    .values({
      clanId: null,
      eventType: EVENT_TYPE_ROLLOUT_AUDIT,
      actorUserId: opts.actorUserId,
      oldValue: JSON.stringify({ type: opts.key, ...(before[opts.key] ?? { stage: 'everyone', clans: [] }) }),
      newValue: JSON.stringify({ type: opts.key, ...(after[opts.key] ?? { stage: 'everyone', clans: [] }) }),
      notes: `platform ${opts.actorRole}`,
    })
    .catch((err: unknown) => log.warn('event-type-rollout.audit-failed', { message: (err as Error).message }));
  return eventTypeRollouts(true);
}

/** The clans named in the map, for the staff page: id, name and slug. */
export async function rolloutClans(map: RolloutMap): Promise<{ id: number; name: string; slug: string | null }[]> {
  const ids = [...new Set(Object.values(map).flatMap((r) => r?.clans ?? []))];
  if (ids.length === 0) return [];
  // clan-scope: global -- platform staff naming the clans a type is open to.
  return db.select({ id: clans.id, name: clans.name, slug: clans.slug }).from(clans).where(inArray(clans.id, ids));
}

/** Tests: forget the cached map. */
export function forgetRolloutCache(): void {
  cache = null;
}

/**
 * The event modes open to every clan (not held back at /staff/rollouts), for pages that speak to
 * everyone at once, like the landing. A type tried out with a few clans is not advertised yet.
 */
export async function openEventModes(): Promise<EventMode[]> {
  const map = await eventTypeRollouts().catch(() => ({}) as RolloutMap);
  return EVENT_MODES.filter((m) => typeOpenTo(map, m.key, null)).map((m) => m.key);
}
