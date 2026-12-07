import { redirect } from 'next/navigation';
import { GOALS_FEATURES_OFF, isGoalsHost } from '@/lib/goalBoardRules';

import { db } from '@/db';
import { clanHref } from '@/lib/clanPath';
import { resolveClanById } from '@/lib/clanContext';
import { CREATOR_ONLY_OFF, isCreatorSpace } from '@/lib/creatorSpaces';
import { clanAuditLog } from '@/db/schema';
import { getSetting, setSetting } from '@/lib/settings';
import {
  FEATURES_OFF_SETTING,
  featureFlags,
  parseFeaturesOff,
  serializeFeaturesOff,
  type FeatureFlags,
  type FeatureKey,
} from '@/lib/features';
import { FRIENDS_FEATURES_OFF, isFriendsHost } from '@/lib/friendEventRules';

/** This clan's feature switches. Everything is on unless the clan switched it off. */
export async function getClanFeatures(clanId: number): Promise<FeatureFlags> {
  const off = parseFeaturesOff(await getSetting(clanId, FEATURES_OFF_SETTING));
  // A creator space has no roster, so the modules that only work on one are off whatever the setting
  // says (lib/creatorSpaces): a weekly enters "everyone on the roster", which there is nobody.
  const clan = await resolveClanById(clanId);
  if (isCreatorSpace(clan)) for (const k of CREATOR_ONLY_OFF) off.add(k);
  // A friends host (lib/friendEventRules) runs bare boards: everything a clan or a space adds is off.
  if (isFriendsHost(clan)) for (const k of FRIENDS_FEATURES_OFF) off.add(k);
  // So does a goals host (lib/goalBoards): one character's own boards.
  if (isGoalsHost(clan)) for (const k of GOALS_FEATURES_OFF) off.add(k);
  return featureFlags(off);
}

/** Switch one feature on or off, and record who did it in the Activity log. */
export async function setClanFeature(
  clanId: number,
  key: FeatureKey,
  on: boolean,
  actorUserId: number | null,
): Promise<FeatureFlags> {
  const off = new Set(parseFeaturesOff(await getSetting(clanId, FEATURES_OFF_SETTING)));
  const wasOn = !off.has(key);
  if (on) off.delete(key);
  else off.add(key);
  await setSetting(clanId, FEATURES_OFF_SETTING, serializeFeaturesOff(off));
  if (wasOn !== on) {
    await db.insert(clanAuditLog).values({
      clanId,
      eventType: 'feature_toggled',
      actorUserId,
      oldValue: JSON.stringify({ feature: key, on: wasOn }),
      newValue: JSON.stringify({ feature: key, on }),
    });
  }
  return featureFlags(off);
}

/**
 * For a page that belongs to a feature: when the clan has it switched off, send the visitor to
 * `fallback` (clan-relative) instead. Off is off for everyone, so this runs before any role check.
 */
export async function requireFeature(clanId: number, key: FeatureKey, fallback: string): Promise<void> {
  if ((await getClanFeatures(clanId)).on(key)) return;
  redirect(await clanHref(fallback));
}
