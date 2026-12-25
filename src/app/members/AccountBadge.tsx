/* eslint-disable @next/next/no-img-element -- the game's own chat badge through our proxy */
import { rosterTypeBadgeFile, rosterTypeLabel } from '@/lib/accountType';
import { wikiImageUrl } from '@/lib/assetUrls';

/** The badge the game draws before an ironman's name, or the Hardcore Worlds icon. Nothing for a regular or unknown account. */
export default function AccountBadge({ type }: { type?: string | null }) {
  const file = rosterTypeBadgeFile(type);
  if (!file) return null;
  const label = rosterTypeLabel(type)!;
  // Lifted a little: the plain Ironman helm is a dark grey that sinks into the page.
  return <img src={wikiImageUrl(file)} alt={label} title={label} className="h-[13px] w-auto shrink-0 brightness-[1.35] [image-rendering:pixelated]" />;
}
