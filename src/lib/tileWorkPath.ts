/**
 * A board's TILE WORK addresses: its tiles and their tools, the tile generator, the race map, tile
 * suggestions, the reveal test, saving it as a preset, copying it and exporting its archive (each
 * carries every tile), and the draft tile's effort check. A clan prefix may come first;
 * `/api/admin/events/7/…` counts too.
 */
const TILE_WORK_PATH = /\/api\/(?:admin\/)?events\/([^/]+)\/(?:tiles|generator|race-route|tile-suggestions|test-board-reveal|save-preset|clone|archive|balance\/draft)(?:\/|$)/;

/**
 * Which event a tile-work address is about: null for any other address, 'unclear' when the id is not a
 * plain number. Routes read ids their own way (parseInt takes "7abc", Number takes "0x7"), so an odd
 * spelling is never guessed at here: the caller treats it as a board they are kept off.
 */
export function tileWorkEventId(pathname: string): number | 'unclear' | null {
  // The fixed words can be spelled with escapes too, and the router decodes them.
  const path = pathname.split('/').map((part) => {
    try {
      return decodeURIComponent(part).replaceAll('/', ' ');
    } catch {
      return part;
    }
  }).join('/');
  const match = TILE_WORK_PATH.exec(path);
  if (!match) return null;
  return /^[0-9]{1,10}$/.test(match[1]) && Number(match[1]) <= 2_147_483_647 ? Number(match[1]) : 'unclear';
}
