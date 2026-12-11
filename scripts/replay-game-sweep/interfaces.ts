/**
 * Interfaces (check 4): every interface group in the cache laid out by the HUD's own code at the
 * fixed client size and two resizable sizes, and drawn (drawSide) with the cache's own texts. Needs
 * every interface group: scripts/replay-sweep/fetch-extra.ts fetches the ones the served cache leaves out.
 *
 * Classes: decode/layout/draw throws, non-finite or out-of-range rectangles, components laid out wholly
 * outside the screen, sizes that don't follow the screen (a full-size layer at one size but not another),
 * unknown component types, sprites or fonts missing or not decoding, text wider than its box.
 *
 *   npx tsx scripts/replay-game-sweep/interfaces.ts [--shard i/n]
 */
import { IDX } from '../../src/lib/replay3d/cache.ts';
import { drawSide, HudAssets } from '../../src/lib/replay3d/hud/draw.ts';
import type { SideItem } from '../../src/lib/replay3d/hud/state.ts';
import { Surface } from '../../src/lib/replay3d/hud/surface.ts';
import { layoutInterface, WidgetType } from '../../src/lib/replay3d/hud/widgets.ts';
import { cacheRoot, groupsOnDisk } from '../replay-sweep/diskStore.ts';
import { errClass, Findings, openCache, shardOf } from './common.ts';

const argv = process.argv.slice(2);
const shard = shardOf(argv);
const cache = openCache();
const f = new Findings('interfaces');
const assets = new HudAssets(cache);
const t0 = performance.now();
const SIZES = [
  { name: 'fixed 765x503', x: 0, y: 0, w: 765, h: 503 },
  { name: 'resizable 1280x720', x: 0, y: 0, w: 1280, h: 720 },
  { name: 'resizable 1920x1080', x: 0, y: 0, w: 1920, h: 1080 },
];
const KNOWN = new Set<number>([WidgetType.Layer, WidgetType.Rectangle, WidgetType.Text, WidgetType.Graphic, WidgetType.Model, WidgetType.Line]);
const plain = (s: string) => s.replace(/<[^>]*>/g, '');

for (const group of groupsOnDisk(cacheRoot(), IDX.INTERFACES).filter((_, k) => k % shard.n === shard.i)) {
  let widgets;
  try {
    widgets = cache.interfaceWidgets(group);
  } catch (e) {
    f.add(errClass('interface decode', e), `interface ${group}`);
    continue;
  }
  if (!widgets.size) continue;
  f.total('interfaces');
  const seenType = new Set<number>();
  for (const w of widgets.values())
    if (!KNOWN.has(w.type) && !seenType.has(w.type)) {
      seenType.add(w.type);
      f.add(`interface: component type the HUD does not know (type ${w.type})`, `interface ${group} component ${w.id & 0xffff}`, '', `type ${w.type}`);
    }
  const full = new Map<number, boolean[]>();
  for (const root of SIZES) {
    let rects;
    try {
      rects = layoutInterface(widgets, root);
    } catch (e) {
      f.add(errClass(`interface layout (${root.name})`, e), `interface ${group}`);
      continue;
    }
    const items: SideItem[] = [];
    for (const w of widgets.values()) {
      const r = rects.get(w.id);
      if (!r || w.hidden) continue;
      const id = `interface ${group} component ${w.id & 0xffff}`;
      if (![r.x, r.y, r.w, r.h].every(Number.isFinite)) {
        f.add(`interface layout: non-finite rectangle (${root.name})`, id, JSON.stringify(r));
        continue;
      }
      if (r.w < 0 || r.h < 0 || r.w > 16384 || r.h > 16384) f.add(`interface layout: size out of range (${root.name})`, id, `${r.w}x${r.h}`);
      else if (r.w > 0 && r.h > 0 && (r.x >= root.w || r.y >= root.h || r.x + r.w <= 0 || r.y + r.h <= 0) && Math.max(Math.abs(r.x), Math.abs(r.y)) > 4 * root.w)
        f.add(`interface layout: component more than 4 screens away (${root.name}; often scroll content)`, id, `${r.x},${r.y} ${r.w}x${r.h}`);
      if (w.parent === -1 && w.type === WidgetType.Layer) {
        const l = full.get(w.id) ?? [];
        l.push(r.w === root.w && r.h === root.h);
        full.set(w.id, l);
      }
      if (w.type === WidgetType.Graphic && w.sprite >= 0) {
        if (!cache.store.holds(IDX.SPRITES, w.sprite)) f.add('interface: sprite not in the cache', id, `${w.sprite}`, `sprite ${w.sprite}`);
        else if (!assets.sprite(w.sprite)) f.add('interface: sprite does not decode', id, `${w.sprite}`, `sprite ${w.sprite}`);
        items.push({ k: 'sprite', x: r.x, y: r.y, w: r.w, h: r.h, sprite: w.sprite, opacity: w.opacity, tiled: w.tiled, flip: (w.flipH ? 1 : 0) | (w.flipV ? 2 : 0) });
      } else if (w.type === WidgetType.Text && w.font >= 0) {
        const font = assets.font(w.font);
        if (!font) f.add('interface: font missing or does not decode', id, `${w.font}`, `font ${w.font}`);
        else if (root === SIZES[0] && w.text && r.w > 0) {
          const widest = Math.max(...w.text.split(/<br>/i).map((line) => font.width(plain(line))));
          if (widest > r.w * 1.5 && widest - r.w > 24) f.add('interface: cache text wider than its box (1.5x)', id, `"${plain(w.text).slice(0, 40)}" ${widest}px in ${r.w}px`);
        }
        items.push({ k: 'text', x: r.x, y: r.y, w: r.w, h: r.h, font: w.font, colour: w.color, xAlign: w.xAlign, yAlign: w.yAlign, shadow: w.textShadow, text: w.text || 'Sample 123' });
      } else if (w.type === WidgetType.Rectangle) items.push({ k: 'box', x: r.x, y: r.y, w: r.w, h: r.h, colour: w.color, opacity: w.opacity, filled: w.filled });
    }
    const sf = new Surface(root.w, root.h);
    try {
      drawSide(sf, assets, items, 0, 0);
    } catch (e) {
      f.add(errClass(`interface draw (${root.name})`, e), `interface ${group}`);
    }
  }
  for (const [wid, l] of full) if (l.length === SIZES.length && l.some((x) => x) && !l.every((x) => x)) f.add('interface layout: root layer fills the screen at some sizes only', `interface ${group} component ${wid & 0xffff}`, l.map((x, k) => `${SIZES[k].name}: ${x}`).join(', '));
}
const file = f.write(`interfaces${shard.n > 1 ? `-${shard.i}` : ''}`, { seconds: (performance.now() - t0) / 1000, argv });
console.error(`wrote ${file}: ${[...f.counts.values()].reduce((a, b) => a + b, 0)} findings in ${f.counts.size} classes; ${JSON.stringify(f.totals)}`);
