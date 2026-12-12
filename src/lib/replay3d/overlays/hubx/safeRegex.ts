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
/**
 * Variable-width quantifiers (*, +, ?, {n,m} with m != n) allowed in one pattern, bounded or not. Each
 * one can multiply the backtracking by the text's length, so the text a pattern runs on shrinks with
 * how many it has (SUBJECT_BY_VARIABLE): run anywhere in the text, the worst shape (`\w*\w*\w*!`) costs
 * about n^4, 19 s on 500 characters and about 6 ms on 80.
 */
const MAX_VARIABLE = 3;
const SUBJECT_BY_VARIABLE = [MAX_SUBJECT_LENGTH, MAX_SUBJECT_LENGTH, 250, 80] as const;

/**
 * Whether a pattern's shape is safe to run on short text: no backreferences, no repeated group that
 * contains a repeat or an alternation (`(a+)+`, `(a|aa)*`), no repeat straight after a repeat, and at
 * most MAX_VARIABLE variable-width quantifiers. Conservative: it refuses some harmless patterns too.
 */
export function regexShapeSafe(src: string): boolean {
  return variableQuantifiers(src) != null;
}

/** How many variable-width quantifiers a safe pattern has; null when it isn't safe. */
function variableQuantifiers(src: string): number | null {
  if (src.length > MAX_PATTERN_LENGTH) return null;
  // Per open group: whether it holds a repeat or an alternation so far.
  const groups: { risky: boolean }[] = [];
  let variable = 0;
  let lastWasQuantifier = false;
  let i = 0;
  const quantAt = (j: number): { len: number; repeats: boolean; variable: boolean } | null => {
    const c = src[j];
    if (c === '*' || c === '+') return { len: src[j + 1] === '?' ? 2 : 1, repeats: true, variable: true };
    if (c === '?') return { len: src[j + 1] === '?' ? 2 : 1, repeats: false, variable: true };
    if (c === '{') {
      const m = /^\{(\d+)(,(\d*))?\}\??/.exec(src.slice(j));
      if (!m) return null;
      const min = Number(m[1]);
      const max = m[2] == null ? min : m[3] === '' ? Infinity : Number(m[3]);
      return { len: m[0].length, repeats: max > 1, variable: max !== min };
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
      if (n == null) return null;
      if (/[1-9]/.test(n) || (n === 'k' && src[i + 2] === '<')) return null;
      i += 2;
    } else if (c === '[') {
      // A character class: one atom, whatever is inside.
      let j = i + 1;
      if (src[j] === '^') j++;
      if (src[j] === ']') j++;
      while (j < src.length && src[j] !== ']') j += src[j] === '\\' ? 2 : 1;
      if (j >= src.length) return null;
      i = j + 1;
    } else if (c === '(') {
      groups.push({ risky: false });
      i++;
      if (src[i] === '?') {
        // (?:, (?=, (?!, (?<=, (?<!, (?<name>
        i++;
        if (src[i] === '<' && src[i + 1] !== '=' && src[i + 1] !== '!') {
          const end = src.indexOf('>', i);
          if (end < 0) return null;
          i = end + 1;
        } else i += src[i] === '<' ? 2 : 1;
      }
      lastWasQuantifier = false;
      continue;
    } else if (c === ')') {
      const g = groups.pop();
      if (!g) return null;
      const q = quantAt(i + 1);
      if (q?.repeats && g.risky) return null;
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
        if (i === 0 || lastWasQuantifier) return null;
        if (q.variable && ++variable > MAX_VARIABLE) return null;
        if (q.repeats) markRisky();
        i += q.len;
        lastWasQuantifier = true;
        continue;
      }
      i++;
    }
    lastWasQuantifier = false;
  }
  return groups.length === 0 ? variable : null;
}

/** A config pattern as a RegExp, or null when it's refused or doesn't compile. */
export function safeRegex(src: string, flags = ''): RegExp | null {
  const k = src ? variableQuantifiers(src) : null;
  if (k == null) return null;
  try {
    const re = new RegExp(src, flags);
    LIMITS.set(re, SUBJECT_BY_VARIABLE[k]);
    return re;
  } catch {
    return null;
  }
}
const LIMITS = new WeakMap<RegExp, number>();

/** How much text a safe pattern may run on (fewer characters the more variable quantifiers it has). */
export function subjectLimit(src: string): number {
  const k = variableQuantifiers(src);
  return k == null ? 0 : SUBJECT_BY_VARIABLE[k];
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

/** The text a config pattern is run on: at most its limit (MAX_SUBJECT_LENGTH for a RegExp not made here). */
export function subject(s: string, re?: RegExp): string {
  const n = (re && LIMITS.get(re)) ?? MAX_SUBJECT_LENGTH;
  return s.length > n ? s.slice(0, n) : s;
}
