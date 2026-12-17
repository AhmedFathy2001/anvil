// Region art for Point Hunt region unlocks (lib/regionUnlocks): each region drawn as its own land, cut
// from our territory map outlines (lib/gameModes/territoryShapes), so no wiki picture is needed. Anywhere
// is a compass; a locked region is a padlock.

import { isRegionKey } from '@/lib/gameModes/territoryMap';
import { ANYWHERE, regionArt } from '@/lib/regionUnlocks';

const GOLD = '#e0aa1e';

export function Padlock({ size = 16, color = '#8f8170' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size * 1.125} viewBox="0 0 16 18" aria-hidden className="shrink-0">
      <rect x="2" y="8" width="12" height="9" rx="2" fill="none" stroke={color} strokeWidth="1.6" />
      <path d="M5 8V5.5a3 3 0 0 1 6 0V8" fill="none" stroke={color} strokeWidth="1.6" />
    </svg>
  );
}

/** A region's land (or Anywhere's compass) at `size` px. */
export default function RegionArt({ region, size = 24, color = GOLD, dim = false }: { region: string; size?: number; color?: string; dim?: boolean }) {
  const fill = dim ? '#8f8170' : color;
  if (region === ANYWHERE || !isRegionKey(region)) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
        <circle cx="12" cy="12" r="9.5" fill="none" stroke={fill} strokeWidth="1.8" />
        <path d="M12 4.5l2.2 7.5L12 19.5 9.8 12z" fill={fill} />
        <circle cx="12" cy="12" r="1.4" fill="#141010" />
      </svg>
    );
  }
  const art = regionArt(region);
  return (
    <svg width={size} height={size} viewBox={art.viewBox} aria-hidden className="shrink-0">
      <path d={art.path} fill={fill} fillRule="evenodd"/>
    </svg>
  );
}

/** The same art as a data URL, for pickers that take a picture (components/Select icon). */
export function regionArtDataUrl(region: string): string {
  if (region === ANYWHERE || !isRegionKey(region)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5" fill="none" stroke="${GOLD}" stroke-width="1.8"/><path d="M12 4.5l2.2 7.5L12 19.5 9.8 12z" fill="${GOLD}"/></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }
  const art = regionArt(region);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${art.viewBox}"><path d="${art.path}" fill="${GOLD}" fill-rule="evenodd"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
