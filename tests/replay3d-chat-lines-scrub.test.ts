// Run: npx tsx --test tests/replay3d-chat-lines-scrub.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { chatShown, filterChatKinds } from '../src/lib/chatShowRules.ts';
import { CHAT_LINE_KEYS } from '../src/lib/replay3d/chatLines.ts';
import { stripPlayer } from '../src/lib/replay3d/groupMerge.ts';
import { sanitizeLive, scrubPrivate } from '../src/lib/replay3d/privacy.ts';
import { assembleWindow } from '../src/lib/replaySessionRules.ts';

/**
 * `cp` (chat lines as the chat box drew them) is a second copy of chat: every chat filter, scrub and redaction goes over
 * every chat-like list (replay3d/chatLines CHAT_LINE_KEYS), in a tick's HUD and its in-between changes (`wf`). Whatever is
 * filtered from `chat` must never survive in `cp`.
 */

const drawn = (type: number, name: string, text: string) => [type, name, text, `<col=ff0000>${name}</col>`, null];
const frame = (ui: Record<string, unknown>, ms = 0) => [ms, 0, [], [], [], ui, 0];
/** A frame with the same lines in chat and cp, at the top and in an in-between change. */
function both(lines: unknown[][], ms = 0) {
  const cp = lines.map((l) => drawn(l[0] as number, l[1] as string, l[2] as string));
  return frame({ chat: lines.map((l) => [...l]), cp, wf: [[10, { chat: lines.map((l) => [...l]), cp: cp.map((l) => [...l]) }]] }, ms);
}
/** Every chat-like line left in the frames, as "key:type:name:text" (in-between changes too). */
function left(frames: unknown[][]): string[] {
  const out: string[] = [];
  for (const f of frames) {
    const u = f[5] as Record<string, unknown>;
    const parts = [u, ...(((u.wf as unknown[][]) ?? []).map((e) => e[1]) as Record<string, unknown>[])];
    for (const p of parts) for (const k of CHAT_LINE_KEYS) for (const l of (p[k] as unknown[][]) ?? []) out.push(`${k}:${l[0]}:${l[1]}:${l[2]}`);
  }
  return out.sort();
}

test('the chat-like keys are chat and cp', () => {
  assert.deepEqual([...CHAT_LINE_KEYS], ['chat', 'cp']);
});

test('filterChatKinds: a switched-off kind goes from cp as from chat, in-between changes too', () => {
  const f = [both([[2, 'Bob', 'public hi'], [41, 'Clanmate', 'clan secret'], [3, 'Alice', 'pm secret']])];
  assert.equal(filterChatKinds(f, chatShown({}, 'public')), true);
  const l = left(f);
  assert.ok(l.every((x) => x.includes('public hi')), l.join('|'));
  assert.equal(l.length, 4, 'chat and cp, top and wf');
});

test('stripPlayer: a removed player goes from cp by their name or by the drawn name, in-between changes too', () => {
  const f = [both([[2, 'Bob', 'hi'], [2, 'Eve', 'yo']])];
  const u = f[0][5] as Record<string, unknown>;
  (u.cp as unknown[]).push([2, 'x', 'hidden', '<img=70><col=ff0000>Eve</col>', null]);
  stripPlayer(f as never, null, 'Eve');
  const l = left(f);
  assert.ok(l.every((x) => !x.includes('Eve') && !x.includes('hidden')), l.join('|'));
  assert.equal(l.length, 4);
});

test('scrubPrivate: private lines go from cp unless shown, World Hider masks both texts, in-between changes too', () => {
  const f = [both([[2, 'Bob', 'on World 330'], [3, 'Alice', 'pm secret']])];
  scrubPrivate(f as unknown[][], true);
  const l = left(f);
  assert.ok(l.every((x) => !x.includes('pm secret') && !x.includes('330')), l.join('|'));
  assert.equal(l.length, 4);
  const kept = [both([[3, 'Alice', 'pm shown']])];
  scrubPrivate(kept as unknown[][], false, () => null, true);
  assert.equal(left(kept).length, 4);
});

test('sanitizeLive: a hidden chat box takes every chat-like list; others keep cp', () => {
  const f = [both([[2, 'Bob', 'hi']])];
  sanitizeLive(f as unknown[], new Set([162]));
  assert.deepEqual(left(f), []);
  const g = [both([[2, 'Bob', 'hi']])];
  sanitizeLive(g as unknown[], new Set());
  assert.deepEqual(left(g), ['chat:2:Bob:hi', 'cp:2:Bob:hi'], 'in-between changes carry no chat to live viewers');
});

test("assembleWindow: cp is carried with the window's chat, and nothing said before `since` comes in either", () => {
  const chunk = { v: 1, frames: [both([[2, 'Bob', 'before']], 1000), frame({ inv: [] }, 1600), frame({ inv: [] }, 2200)] };
  const w = assembleWindow([chunk as never], 1500, 3000)!;
  const first = w.frames[0][5] as Record<string, unknown>;
  assert.deepEqual((first.cp as unknown[][]).map((l) => l[2]), ['before']);
  const shared = assembleWindow([chunk as never], 1500, 3000, 1500)!;
  const f0 = shared.frames[0][5] as Record<string, unknown>;
  assert.equal(f0.cp, undefined);
  assert.equal(f0.chat, undefined);
});
