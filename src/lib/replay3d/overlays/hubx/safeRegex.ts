/**
 * Regexes from a recording's config (the reminder plugins' chat patterns). They come from the streamer
 * and run in every viewer's browser and in the render worker, so only a small grammar whose worst case
 * is known is let through; anything else is refused (the pattern then never matches):
 *
 * - literals, escapes (\d \w \s \b, their capitals, \n \r \t, escaped punctuation), character classes,
 *   `.`, `^` and `$`;
 * - `|` at the top level only;
 * - groups `(...)` and `(?:...)`, never quantified, with no `|` inside;
 * - quantifiers (`*` `+` `?` `{n}` `{n,}` `{n,m}`, lazy or not) on a single atom only (a character, a
 *   class, `.` or an escape), at most MAX_VARIABLE of them of variable width in the whole pattern.
 *
 * No lookarounds, backreferences, named groups or other escapes, no class starting with `]` or `^]`, and
 * every pattern is compiled with the `u` flag (one that doesn't compile so is refused). With no quantified group nothing can
 * nest, so the worst case is a run of variable quantifiers side by side, about n^(k+1) for k of them
 * on n characters; the text a pattern runs on shrinks with k (subjectLimit), so that stays a few ms.
 */

export const MAX_PATTERN_LENGTH = 200;
export const MAX_SUBJECT_LENGTH = 500;
const MAX_VARIABLE = 3;
/** The text a pattern with k variable quantifiers runs on (`\w*\w*\w*!` costs 19 s on 500, a few ms on 60). */
const SUBJECT_BY_VARIABLE = [MAX_SUBJECT_LENGTH, MAX_SUBJECT_LENGTH, 200, 60] as const;
/** Repeat counts above this are refused (`a{1000000}`). */
const MAX_COUNT = 100;

/** Escapes allowed after a backslash: character types, word boundaries, controls, punctuation. */
const ESCAPE_TYPES = new Set(['d', 'D', 'w', 'W', 's', 'S', 'b', 'B', 'n', 'r', 't', 'f', 'v']);
const isPunct = (c: string) => /[^A-Za-z0-9\s]/.test(c);

/** How many variable-width quantifiers the pattern has, or null when it falls outside the grammar. */
function variableQuantifiers(src: string): number | null {
  if (!src || src.length > MAX_PATTERN_LENGTH) return null;
  let variable = 0;
  let depth = 0;
  // What came last: something a quantifier may follow, or not.
  let quantifiable = false;
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      const n = src[i + 1];
      if (n == null || !(ESCAPE_TYPES.has(n) || isPunct(n))) return null;
      quantifiable = n !== 'b' && n !== 'B';
      i += 2;
    } else if (c === '[') {
      let j = i + 1;
      if (src[j] === '^') j++;
      // `[]` and `[^]` end there in JavaScript: refused rather than read two ways.
      if (src[j] === ']') return null;
      for (; j < src.length && src[j] !== ']'; j++) {
        if (src[j] === '\\') {
          const n = src[j + 1];
          if (n == null || !(ESCAPE_TYPES.has(n) || isPunct(n)) || n === 'b' || n === 'B') return null;
          j++;
        }
      }
      if (j >= src.length) return null;
      quantifiable = true;
      i = j + 1;
    } else if (c === '(') {
      if (src[i + 1] === '?') {
        if (src[i + 2] !== ':') return null; // lookarounds, named groups
        i += 3;
      } else i++;
      depth++;
      quantifiable = false;
    } else if (c === ')') {
      if (depth === 0) return null;
      depth--;
      i++;
      quantifiable = false; // a group is never quantified
      if (i < src.length && '*+?{'.includes(src[i])) return null;
    } else if (c === '|') {
      if (depth > 0) return null;
      i++;
      quantifiable = false;
    } else if (c === '*' || c === '+' || c === '?' || c === '{') {
      if (!quantifiable) return null;
      let fixed = false;
      if (c === '{') {
        const m = /^\{(\d{1,3})(,(\d{0,3}))?\}/.exec(src.slice(i));
        if (!m) return null;
        const min = Number(m[1]);
        const max = m[2] == null ? min : m[3] === '' ? Infinity : Number(m[3]);
        if (min > MAX_COUNT || (max !== Infinity && (max > MAX_COUNT || max < min))) return null;
        fixed = max === min;
        i += m[0].length;
      } else i++;
      if (src[i] === '?') i++; // lazy
      if (!fixed && ++variable > MAX_VARIABLE) return null;
      quantifiable = false; // no quantifier on a quantifier
    } else if (c === '^' || c === '$') {
      i++;
      quantifiable = false;
    } else if (c === ']' || c === '}') {
      return null;
    } else {
      // A literal character or `.`.
      i++;
      quantifiable = true;
    }
  }
  if (depth !== 0) return null;
  // Compiled with `u` (as every allowed pattern runs): the strict syntax, no Annex B leniency.
  try {
    new RegExp(src, 'u');
  } catch {
    return null;
  }
  return variable;
}

/** Whether a pattern is inside the grammar. */
export const regexShapeSafe = (src: string): boolean => variableQuantifiers(src) != null;

/** How much text a pattern may run on (fewer characters the more variable quantifiers it has); 0 when refused. */
export function subjectLimit(src: string): number {
  const k = variableQuantifiers(src);
  return k == null ? 0 : SUBJECT_BY_VARIABLE[k];
}

/** A pattern as a RegExp, or null when it's refused or doesn't compile. */
export function safeRegex(src: string, flags = ''): RegExp | null {
  if (!regexShapeSafe(src)) return null;
  try {
    return new RegExp(src, flags.includes('u') ? flags : flags + 'u');
  } catch {
    return null;
  }
}
