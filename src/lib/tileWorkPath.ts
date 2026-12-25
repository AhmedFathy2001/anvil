/**
 * A board's TILE WORK addresses: its tiles and their tools, the tile generator, the race map, tile
 * suggestions, the reveal test, saving it as a preset, copying it and exporting its archive (each
 * carries every tile), and the draft tile's effort check. A clan prefix may come first;
 * `/api/admin/events/7/…` counts too.
 */
const TILE_WORK_PATH = /\/api\/(?:admin\/)?events\/([^/]+)\/(?:tiles|generator|race-route|tile-suggestions|test-board-reveal|save-preset|clone|archive|balance\/draft)(?:\/|$)/;

/**
 * Which event a tile-work address is about, or null for any other address. The id is read the way the
 * routes read theirs (decoded, then parseInt), so "7abc" is event 7 here as it is there.
 */
export function tileWorkEventId(pathname: string): number | null {
  // The fixed words can be spelled with escapes too, and the router decodes them.
  const path = pathname.split('/').map((part) => {
    try {
      return decodeURIComponent(part).replaceAll('/', ' ');
    } catch {
      return part;
    }
  }).join('/');
  const match = TILE_WORK_PATH.exec(path);
  const id = match ? parseInt(match[1], 10) : NaN;
  return Number.isInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
}
