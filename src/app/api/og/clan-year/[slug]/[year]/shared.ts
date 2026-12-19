import { resolveClanBySlug } from '@/lib/clanContext';
import { clanVisibilityOf } from '@/lib/clanVisibility';
import { clanYearInput, storyHasYear, wrappedClan } from '@/lib/clanYear';
import { buildClanStory } from '@/lib/clanYearRules';
import { isYearKey, wrappedIsOpen } from '@/lib/monthlyWrappedRules';
import { cardParam } from '@/lib/ogKit';
import { STORY_ICONS } from '@/lib/yearlyStory';

/**
 * The clan story as a stranger sees it, for the card routes: a public, listed clan with a year that
 * is out and has something in it. Never the member's own slide (no viewer). Null otherwise, and the
 * route draws the plain Anvil card.
 */
export async function publicClanStory(rawSlug: string, year: string) {
  if (!isYearKey(year) || !wrappedIsOpen(year)) return null;
  const slug = cardParam(rawSlug, 32);
  if (!slug) return null;
  const ctx = await resolveClanBySlug(slug.toLowerCase(), 'clan');
  if (!ctx || ctx.kind !== 'clan' || ctx.platformHidden) return null;
  const clan = await wrappedClan(ctx.id);
  if (!clan || clan.status === 'suspended' || clanVisibilityOf(clan.visibility) !== 'public') return null;
  const input = await clanYearInput(clan, year);
  const slides = buildClanStory(input, STORY_ICONS, null);
  if (!storyHasYear(slides)) return null;
  return { clan, input, slides };
}
