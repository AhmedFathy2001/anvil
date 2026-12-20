import { liveWho, type LiveWho } from '@/lib/liveViewerMeta';
import { viewerIsClanInsider } from '@/lib/clanInsider';

/**
 * The owner row of a clip or replay watch page: the player's picture, rank icon, clan (only where the
 * viewer may see it named) and Follow state, from the same reader the live page uses. Null when it fails.
 */
export async function ownerWho(owner: { userId: number; accountId: number; clanId: number | null; rsn: string }, viewerId: number | null): Promise<LiveWho | null> {
  return liveWho(owner, viewerId, viewerIsClanInsider).catch(() => null);
}
