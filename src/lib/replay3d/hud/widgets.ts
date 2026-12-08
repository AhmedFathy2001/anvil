/**
 * The game's interface layouts, read from the cache (index 3): one group per interface, one file per
 * component. Only what the layout needs is decoded: type, position and size and how they are measured
 * (the x/y/width/height modes), the parent, whether it starts hidden, and the sprite, text or colour
 * it draws. The scripts that follow (listeners, run at runtime) are not read, so a component whose
 * look a script sets keeps its cache default.
 *
 * The format is the cache's "if3" component layout, written here from the field order; no client code
 * is copied.
 */
import { ByteBuffer } from '../rs/io/ByteBuffer';

export const enum WidgetType {
  Layer = 0,
  Rectangle = 3,
  Text = 4,
  Graphic = 5,
  Model = 6,
  Line = 9,
}

export interface Widget {
  /** (interface << 16) | component. */
  id: number;
  type: number;
  contentType: number;
  x: number;
  y: number;
  width: number;
  height: number;
  widthMode: number;
  heightMode: number;
  xMode: number;
  yMode: number;
  /** The parent component's id, or -1 for a root component. */
  parent: number;
  hidden: boolean;
  /** Graphic: sprite group (-1 none), tiled, opacity (0 opaque), flips. */
  sprite: number;
  tiled: boolean;
  opacity: number;
  border: number;
  shadow: number;
  flipV: boolean;
  flipH: boolean;
  /** Text and rectangle. */
  font: number;
  text: string;
  lineHeight: number;
  xAlign: number;
  yAlign: number;
  textShadow: boolean;
  color: number;
  filled: boolean;
}

/** One component file, or null when it isn't an if3 component (the old format, unused by these interfaces). */
export function decodeWidget(id: number, data: Int8Array | Uint8Array): Widget | null {
  const b = new ByteBuffer(data instanceof Int8Array ? data : new Int8Array(data.buffer, data.byteOffset, data.byteLength));
  if (b.readUnsignedByte() !== 0xff) return null;
  const w: Widget = {
    id,
    type: b.readUnsignedByte(),
    contentType: b.readUnsignedShort(),
    x: b.readShort(),
    y: b.readShort(),
    width: b.readUnsignedShort(),
    height: 0,
    widthMode: 0,
    heightMode: 0,
    xMode: 0,
    yMode: 0,
    parent: -1,
    hidden: false,
    sprite: -1,
    tiled: false,
    opacity: 0,
    border: 0,
    shadow: 0,
    flipV: false,
    flipH: false,
    font: -1,
    text: '',
    lineHeight: 0,
    xAlign: 0,
    yAlign: 0,
    textShadow: false,
    color: 0,
    filled: false,
  };
  w.height = w.type === WidgetType.Line ? b.readShort() : b.readUnsignedShort();
  w.widthMode = b.readByte();
  w.heightMode = b.readByte();
  w.xMode = b.readByte();
  w.yMode = b.readByte();
  const parent = b.readUnsignedShort();
  w.parent = parent === 0xffff ? -1 : (id & ~0xffff) | parent;
  w.hidden = b.readUnsignedByte() === 1;
  if (w.type === WidgetType.Layer) {
    b.readUnsignedShort();
    b.readUnsignedShort();
    b.readUnsignedByte();
  } else if (w.type === WidgetType.Graphic) {
    w.sprite = b.readInt();
    b.readUnsignedShort();
    w.tiled = b.readUnsignedByte() === 1;
    w.opacity = b.readUnsignedByte();
    w.border = b.readUnsignedByte();
    w.shadow = b.readInt();
    w.flipV = b.readUnsignedByte() === 1;
    w.flipH = b.readUnsignedByte() === 1;
  } else if (w.type === WidgetType.Text) {
    const f = b.readUnsignedShort();
    w.font = f === 0xffff ? -1 : f;
    w.text = b.readString();
    w.lineHeight = b.readUnsignedByte();
    w.xAlign = b.readUnsignedByte();
    w.yAlign = b.readUnsignedByte();
    w.textShadow = b.readUnsignedByte() === 1;
    w.color = b.readInt();
  } else if (w.type === WidgetType.Rectangle) {
    w.color = b.readInt();
    w.filled = b.readUnsignedByte() === 1;
    w.opacity = b.readUnsignedByte();
  } else if (w.type === WidgetType.Line) {
    b.readUnsignedByte();
    w.color = b.readInt();
  }
  return w;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A size measured against the parent's: absolute, parent minus it, or a share in 1/16384ths. */
function sizeOf(mode: number, v: number, parent: number): number {
  if (mode === 1) return parent - v;
  if (mode === 2) return (parent * v) >> 14;
  return v;
}

/** A position along one axis: from the start, centred, from the end, or proportional variants of those. */
function posOf(mode: number, v: number, size: number, parent: number): number {
  switch (mode) {
    case 1:
      return ((parent - size) >> 1) + v;
    case 2:
      return parent - size - v;
    case 3:
      return (parent * v) >> 14;
    case 4:
      return ((parent - size) >> 1) + ((parent * v) >> 14);
    case 5:
      return parent - size - ((parent * v) >> 14);
    default:
      return v;
  }
}

/** Where a component sits on screen, inside its parent's rectangle. */
export function placeWidget(w: Widget, parent: Rect): Rect {
  const width = sizeOf(w.widthMode, w.width, parent.w);
  const height = sizeOf(w.heightMode, w.height, parent.h);
  return { x: parent.x + posOf(w.xMode, w.x, width, parent.w), y: parent.y + posOf(w.yMode, w.y, height, parent.h), w: width, h: height };
}

/**
 * Every component's rectangle in an interface laid over `root`, parents before children. `mounts`
 * puts another interface's root components inside a component (the client's sub-interfaces: the
 * orbs inside the minimap box, a side tab inside the side panel).
 */
export function layoutInterface(widgets: ReadonlyMap<number, Widget>, root: Rect, mounts: ReadonlyMap<number, ReadonlyMap<number, Widget>> = new Map()): Map<number, Rect> {
  const out = new Map<number, Rect>();
  const kids = new Map<number, Widget[]>();
  const all: Widget[] = [];
  const add = (set: ReadonlyMap<number, Widget>, parentOf?: number) => {
    for (const w of set.values()) {
      const p = w.parent < 0 ? (parentOf ?? -1) : w.parent;
      all.push(w);
      const list = kids.get(p);
      if (list) list.push(w);
      else kids.set(p, [w]);
    }
  };
  add(widgets);
  for (const [at, set] of mounts) add(set, at);
  const walk = (id: number, r: Rect, depth: number) => {
    if (depth > 64) return;
    for (const w of kids.get(id) ?? []) {
      const rect = placeWidget(w, r);
      out.set(w.id, rect);
      walk(w.id, rect, depth + 1);
    }
  };
  walk(-1, root, 0);
  void all;
  return out;
}
