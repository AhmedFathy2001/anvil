import ThingIcon from '@/components/ThingIcon';
import type { AwardMark as Mark } from '@/lib/recapAward';

/**
 * A recap award's mark (lib/recapAward): its game-art icon when it has one, else the older awards'
 * emoji, else nothing. Decorative: the award's title always sits beside it.
 */
export default function AwardMark({ award, size = 24, className }: { award: Mark; size?: number; className?: string }) {
  if (award.icon) return <ThingIcon src={award.icon} alt="" size={size} className={className} />;
  if (award.emoji) return <span aria-hidden className={className}>{award.emoji}</span>;
  return null;
}
