/**
 * The chat icons `<img=n>` draws, as the client numbers them with RuneLite on: the cache's own mod icons
 * (the mod_icons sprite group, an icon a frame), then the icons RuneLite's ChatIconManager adds after them:
 * one per friends chat rank (enum 1543, in its order, outlined), then one per clan title (enum 3798, the
 * title -6..-1 at 0..5 and 1 up at 6 up). What plugins register after those is not in the cache: drawn from the recording's
 * own pictures (`ci`, pluginSprites chatIconRefs), else not drawn.
 */
import { CLAN_RANK_GRAPHIC, FRIENDS_CHAT_RANK_ICONS } from '../overlays/players';
import { chatIconRefs } from './pluginSprites';

/** The rank sprite icon `n` is, and whether RuneLite outlines it (friends chat); null when `n` isn't one. */
export function rankChatIcon(n: number, modIcons: number, enums: (id: number) => ReadonlyMap<number, number> | null): { sprite: number; outline: boolean } | null {
  const fc = enums(FRIENDS_CHAT_RANK_ICONS);
  const clan = enums(CLAN_RANK_GRAPHIC);
  if (!fc || !clan || n < modIcons) return null;
  const j = n - modIcons;
  if (j < fc.size) {
    const sprite = [...fc.values()][j];
    return sprite >= 0 ? { sprite, outline: true } : null;
  }
  const idx = j - fc.size;
  if (idx >= clan.size) return null;
  const sprite = clan.get(idx < 6 ? ~idx : idx - 5);
  return sprite != null && sprite >= 0 ? { sprite, outline: false } : null;
}

/** The icon numbers chat text in a replay's interfaces uses (`<img=n>`), at most 64. */
export function chatIconNumbers(frames: readonly (readonly unknown[])[]): number[] {
  const out = new Set<number>();
  const scan = (v: unknown, depth: number): void => {
    if (out.size >= 64 || depth > 8) return;
    if (typeof v === 'string') {
      if (v.includes('<img=')) for (const m of v.matchAll(/<img=(\d{1,4})>/g)) out.add(Number(m[1]));
    } else if (Array.isArray(v)) for (const x of v) scan(x, depth + 1);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k === 'wf' || k === 'chat' || k === 'cp' || /^w\d{1,5}$/.test(k) || depth > 0) scan(x, depth + 1);
  };
  for (const f of frames) scan(f[5], 0);
  return [...out];
}

/**
 * What a live stream's new ticks may need fetched for their chat icons, as keys to remember once fetched: each icon
 * number its lines name (`ic<n>`: a rank icon's enums and sprite) and each picture the tape gives one (`ci<n>:<hash>`).
 */
export function chatIconKeys(frames: readonly (readonly unknown[])[]): string[] {
  return [...chatIconNumbers(frames).map((n) => `ic${n}`), ...[...chatIconRefs(frames)].map(([n, h]) => `ci${n}:${h}`)];
}
