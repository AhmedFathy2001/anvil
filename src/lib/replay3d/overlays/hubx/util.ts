/** Reading a plugin's stored settings (ConfigManager's strings), its default for any not stored or unreadable. */
import { parseColour, type Argb } from '../parse';

export const bool = (v: string | undefined, d: boolean) => (v === 'true' ? true : v === 'false' ? false : d);
export const num = (v: string | undefined, d: number, lo: number, hi: number) => {
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
export const int = (v: string | undefined, d: number, lo: number, hi: number) => Math.trunc(num(v, d, lo, hi));
export const colourOr = (v: string | undefined, d: Argb) => (v == null ? d : (parseColour(v) ?? d));
/** An enum's name when it is one of `names`, else `d`. */
export const oneOf = <T extends string>(v: string | undefined, names: readonly T[], d: T): T => ((names as readonly string[]).includes(v ?? '') ? (v as T) : d);
/** java.awt.Color(r, g, b, a) as ARGB. */
export const rgba = (r: number, g: number, b: number, a = 255): Argb => ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
/** A group's getter: `g('key')` reads `group.key`. */
export const reader = (m: ReadonlyMap<string, string>, group: string) => (k: string) => m.get(`${group}.${k}`);
