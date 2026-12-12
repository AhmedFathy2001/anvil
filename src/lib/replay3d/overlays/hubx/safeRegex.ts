/**
 * Regexes from a recording's config. They come from the streamer and run in every viewer's browser
 * and in the render worker, so a pattern that can backtrack for ever must never run: patterns are
 * capped in length and number, ones whose shape can blow up (a repeated group that itself repeats or
 * alternates, a backreference, too many open-ended repeats) are refused, and the text they're run on
 * is cut short. A refused or invalid pattern is skipped, never thrown.
 */

export const MAX_PATTERN_LENGTH = 200;
export const MAX_PATTERNS = 20;
export const MAX_SUBJECT_LENGTH = 500;
/** Open-ended repeats (*, +, {n,}) allowed in one pattern: each multiplies the worst case by the text's length. */
const MAX_UNBOUNDED = 3;
/** Quantifiers of any kind in one pattern. */
const MAX_QUANTIFIERS = 8;
/** A bounded repeat above this many counts as open-ended (`\w{1,10000}` backtracks like `\w+`). */
const LARGE_REPEAT = 10;

/**
 * Whether a pattern's shape is safe to run on short text: no backreferences, no repeated group that
 * contains a repeat or an alternation (`(a+)+`, `(a|aa)*`), no repeat straight after a repeat, at most
 * a few open-ended repeats (large bounded ones count as open-ended) and a few quantifiers in all. Conservative: it refuses some harmless patterns too.
 */
export function regexShapeSafe(src: string): boolean {
  if (src.length > MAX_PATTERN_LENGTH) return false;
  // Per open group: whether it holds a repeat or an alternation so far.
  const groups: { risky: boolean }[] = [];
  let unbounded = 0;
  let quantifiers = 0;
  let lastWasQuantifier = false;
  let i = 0;
  const quantAt = (j: number): { len: number; repeats: boolean; open: boolean } | null => {
    const c = src[j];
    if (c === '*' || c === '+') return { len: src[j + 1] === '?' ? 2 : 1, repeats: true, open: true };
    if (c === '?') return { len: src[j + 1] === '?' ? 2 : 1, repeats: false, open: false };
    if (c === '{') {
      const m = /^\{(\d+)(,(\d*))?\}\??/.exec(src.slice(j));
      if (!m) return null;
      const max = m[2] == null ? Number(m[1]) : m[3] === '' ? Infinity : Number(m[3]);
      return { len: m[0].length, repeats: max > 1, open: max === Infinity || max > LARGE_REPEAT };
    }
    return null;
  };
  const markRisky = () => {
    for (const g of groups) g.risky = true;
  };
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      const n = src[i + 1];
      if (n == null) return false;
      if (/[1-9]/.test(n) || (n === 'k' && src[i + 2] === '<')) return false;
      i += 2;
    } else if (c === '[') {
      // A character class: one atom, whatever is inside.
      let j = i + 1;
      if (src[j] === '^') j++;
      if (src[j] === ']') j++;
      while (j < src.length && src[j] !== ']') j += src[j] === '\\' ? 2 : 1;
      if (j >= src.length) return false;
      i = j + 1;
    } else if (c === '(') {
      groups.push({ risky: false });
      i++;
      if (src[i] === '?') {
        // (?:, (?=, (?!, (?<=, (?<!, (?<name>
        i++;
        if (src[i] === '<' && src[i + 1] !== '=' && src[i + 1] !== '!') {
          const end = src.indexOf('>', i);
          if (end < 0) return false;
          i = end + 1;
        } else i += src[i] === '<' ? 2 : 1;
      }
      lastWasQuantifier = false;
      continue;
    } else if (c === ')') {
      const g = groups.pop();
      if (!g) return false;
      const q = quantAt(i + 1);
      if (q?.repeats && g.risky) return false;
      if (g.risky) markRisky();
      i++;
      lastWasQuantifier = false;
      continue;
    } else if (c === '|') {
      markRisky();
      i++;
      lastWasQuantifier = false;
      continue;
    } else {
      const q = quantAt(i);
      if (q) {
        // A quantifier with nothing to repeat, or straight after another one.
        if (i === 0 || lastWasQuantifier) return false;
        if (++quantifiers > MAX_QUANTIFIERS) return false;
        if (q.open && ++unbounded > MAX_UNBOUNDED) return false;
        if (q.repeats) markRisky();
        i += q.len;
        lastWasQuantifier = true;
        continue;
      }
      i++;
    }
    lastWasQuantifier = false;
  }
  return groups.length === 0;
}

/** A config pattern as a RegExp, or null when it's refused or doesn't compile. */
export function safeRegex(src: string, flags = ''): RegExp | null {
  if (!src || !regexShapeSafe(src)) return null;
  try {
    return new RegExp(src, flags);
  } catch {
    return null;
  }
}

/** One pattern per line (blank lines skipped, refused ones dropped), at most MAX_PATTERNS of them. */
export function safeRegexLines(v: string | undefined, flags = ''): RegExp[] {
  const out: RegExp[] = [];
  for (const line of (v ?? '').split('\n')) {
    if (out.length >= MAX_PATTERNS) break;
    const t = line.trim();
    if (!t) continue;
    const re = safeRegex(t, flags);
    if (re) out.push(re);
  }
  return out;
}

/** The text a config pattern is run on: at most MAX_SUBJECT_LENGTH characters. */
export const subject = (s: string) => (s.length > MAX_SUBJECT_LENGTH ? s.slice(0, MAX_SUBJECT_LENGTH) : s);
