/**
 * The HUD fields that hold chat lines ([type, name, text, ...]): `chat` as recorded, and `cp` the same lines as the chat
 * box drew them ([type, name, text, drawn name, drawn text], lib/reelTape). Every chat filter, scrub, redaction and carry
 * goes over ALL of these, in the tick's own HUD patch and in its in-between changes (`wf`): a chat-like list one of them
 * missed would be a second copy of the chat that leaks what the first was filtered of. A new chat-like field goes here.
 *
 * Pure, client-safe.
 */
export const CHAT_LINE_KEYS = ['chat', 'cp'] as const;
export type ChatLineKey = (typeof CHAT_LINE_KEYS)[number];

const plainObject = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** A frame's HUD patches: its own (the 6th element), then each in-between change's (`wf` [ms, patch]). */
export function framePatches(f: unknown): Record<string, unknown>[] {
  const u = Array.isArray(f) ? plainObject(f[5]) : null;
  if (!u) return [];
  const out = [u];
  if (Array.isArray(u.wf))
    for (const e of u.wf as unknown[]) {
      const c = Array.isArray(e) ? plainObject(e[1]) : null;
      if (c) out.push(c);
    }
  return out;
}

/**
 * Keeps only the chat lines `keep` passes, in every chat-like list of every patch of the frames, in place (a list left
 * empty goes). Returns whether anything went.
 */
export function filterChatLines(frames: readonly unknown[], keep: (line: unknown[], key: ChatLineKey) => boolean): boolean {
  let changed = false;
  for (const f of frames)
    for (const u of framePatches(f))
      for (const k of CHAT_LINE_KEYS) {
        const list = u[k];
        if (list === undefined) continue;
        if (!Array.isArray(list)) {
          delete u[k];
          changed = true;
          continue;
        }
        const kept = list.filter((l) => !Array.isArray(l) || keep(l, k));
        if (kept.length === list.length) continue;
        changed = true;
        if (kept.length || k === 'chat') u[k] = kept;
        else delete u[k];
      }
  return changed;
}

/** A chat line's visible text (tags out, no-break spaces as spaces), for matching a drawn name against a plain one. */
export const visibleChat = (s: unknown): string => (typeof s === 'string' ? s.replace(/<[^>]*>/g, '').replace(/ /g, ' ').trim() : '');
