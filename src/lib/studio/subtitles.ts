/**
 * Caption files: reading .srt and .vtt into timed lines, laying them onto a sequence's clips as
 * caption effects (sequence time to each clip's scene time, through its slow motion and freezes),
 * and writing a sequence's captions back out as .srt. Pure.
 */
import { buildTimeMap, CAPTION_MAX, newEffectId, outAt, sceneAt, type ClipEdit, type Effect } from './effects';

/** Biggest caption file read, bytes (characters), and the most lines taken from one. */
export const SUBTITLE_FILE_MAX = 200 * 1024;
export const SUBTITLE_CUES_MAX = 500;
/** A caption shorter than this on a clip (scene ms) is dropped: it would only flicker. */
const MIN_PIECE_MS = 150;

export interface Cue {
  /** Sequence ms. */
  from: number;
  to: number;
  text: string;
}

export type SubtitleParse = { ok: true; cues: Cue[]; format: 'srt' | 'vtt'; dropped: number } | { ok: false; error: string };

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** A cue's text without markup (<i>, <c.x>, <00:01.000>, {\an8}), entities decoded, on one line. */
export function plainCueText(raw: string): string {
  const s = raw
    .replace(/<[^>]*>/g, '')
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      const k = e.toLowerCase();
      if (ENTITIES[k]) return ENTITIES[k];
      if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16) || 32);
      if (k.startsWith('#')) return String.fromCodePoint(Number(k.slice(1)) || 32);
      return m;
    })
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length <= CAPTION_MAX) return s;
  const cut = s.slice(0, CAPTION_MAX - 1);
  const sp = cut.lastIndexOf(' ');
  return `${sp > CAPTION_MAX * 0.6 ? cut.slice(0, sp) : cut}…`;
}

/** "01:02:03,456", "02:03.456", "2:03.4": ms, or null. */
export function parseTimestamp(t: string): number | null {
  const m = /^\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?\s*$/.exec(t);
  if (!m) return null;
  const [, h, mi, s, frac] = m;
  if (Number(mi) > 59 || Number(s) > 59) return null;
  const ms = frac ? Number(frac.padEnd(3, '0')) : 0;
  return ((Number(h ?? 0) * 60 + Number(mi)) * 60 + Number(s)) * 1000 + ms;
}

const ARROW = /^\s*(\S+)\s+-->\s+(\S+)/;

/** An .srt or .vtt file's text into cues, in time order. */
export function parseSubtitles(text: string): SubtitleParse {
  if (text.length > SUBTITLE_FILE_MAX) return { ok: false, error: `That file is over ${Math.round(SUBTITLE_FILE_MAX / 1024)} KB` };
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const format: 'srt' | 'vtt' = /^WEBVTT\b/.test(src) ? 'vtt' : 'srt';
  const blocks = src.split(/\n{2,}/);
  const cues: Cue[] = [];
  let dropped = 0;
  for (const block of blocks) {
    const lines = block.split('\n').filter((l, i, a) => l.trim() || (i > 0 && i < a.length - 1));
    if (!lines.length) continue;
    if (/^(WEBVTT|NOTE|STYLE|REGION)\b/.test(lines[0])) continue;
    const at = lines.findIndex((l) => ARROW.test(l));
    // The timing line comes first or after one identifier line (an srt number, a vtt id).
    if (at < 0 || at > 1) continue;
    const [, a, b] = ARROW.exec(lines[at]) ?? [];
    const from = parseTimestamp(a ?? '');
    const to = parseTimestamp(b ?? '');
    if (from == null || to == null || to <= from) {
      dropped++;
      continue;
    }
    const body = plainCueText(lines.slice(at + 1).join(' '));
    if (!body) continue;
    if (cues.length >= SUBTITLE_CUES_MAX) {
      dropped++;
      continue;
    }
    cues.push({ from, to, text: body });
  }
  if (!cues.length) return { ok: false, error: 'No captions found in that file (it should be .srt or .vtt)' };
  cues.sort((x, y) => x.from - y.from);
  return { ok: true, cues, format, dropped };
}

/**
 * Cues (sequence ms) onto clips: a caption effect on each clip it overlaps, in that clip's scene
 * time. A cue across a cut becomes one piece on each side. Returns each clip's new captions.
 */
export function placeCues(cues: readonly Cue[], clips: readonly Pick<ClipEdit, 'inMs' | 'outMs' | 'effects'>[]): Effect[][] {
  const out: Effect[][] = clips.map(() => []);
  let start = 0;
  clips.forEach((c, i) => {
    const map = buildTimeMap(c);
    const end = start + map.length;
    for (const q of cues) {
      if (q.to <= start || q.from >= end) continue;
      const from = Math.round(sceneAt(map, Math.max(q.from, start) - start).sceneMs);
      const to = Math.round(sceneAt(map, Math.min(q.to, end) - start).sceneMs);
      if (to - from < MIN_PIECE_MS) continue;
      out[i].push({ id: newEffectId(), kind: 'caption', from, to, text: q.text, style: 'lower' });
    }
    start = end;
  });
  return out;
}

/** Every clip's captions as sequence-time cues (each kept to its clip's stretch), in time order. */
export function sequenceCues(clips: readonly Pick<ClipEdit, 'inMs' | 'outMs' | 'effects'>[]): Cue[] {
  const cues: Cue[] = [];
  let start = 0;
  for (const c of clips) {
    const map = buildTimeMap(c);
    for (const e of c.effects) {
      if (e.kind !== 'caption' || !e.text.trim() || e.to <= c.inMs || e.from >= c.outMs) continue;
      const from = start + outAt(map, Math.max(c.inMs, e.from));
      const to = start + Math.min(map.length, outAt(map, Math.min(c.outMs, e.to)));
      if (to > from) cues.push({ from: Math.round(from), to: Math.round(to), text: e.text });
    }
    start += map.length;
  }
  return cues.sort((a, b) => a.from - b.from);
}

const srtTime = (ms: number) => {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000);
  const m = Math.floor((t % 3_600_000) / 60_000);
  const s = Math.floor((t % 60_000) / 1000);
  const f = t % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(f).padStart(3, '0')}`;
};

/** Cues as an .srt file, shifted by `offsetMs` (a title card before the first clip). */
export function toSrt(cues: readonly Cue[], offsetMs = 0): string {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.from + offsetMs)} --> ${srtTime(c.to + offsetMs)}\n${c.text}\n`).join('\n');
}
