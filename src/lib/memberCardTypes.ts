import type { Metal, PillarKey } from '@/lib/accountTiers';
import type { ShownProfileMedia } from '@/lib/profileMediaRules';

/** What the Members page's side panel fetches when it opens (lib/memberCard). */
export interface MemberCard extends ShownProfileMedia {
  combatLevel: number | null;
  metal: Metal;
  next: { metal: Metal; sides: number } | null;
  sides: { key: PillarKey; value: number; metal: Metal; next: Metal | null; progress: number }[];
  /** Weeks in a row they have played. */
  streak: number | null;
}
