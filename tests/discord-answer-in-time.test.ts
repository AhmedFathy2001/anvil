// Discord drops an interaction after 3 seconds, so a slow answer must become "thinking…" and be
// edited in; and where a command may be used must fit what the application supports.
//
// Run: npx tsx --test tests/discord-answer-in-time.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { answerInTime, textReply, type Interaction } from '../src/lib/discordInteractions.ts';
import { COMMAND_DEFINITIONS, fitCommandContexts } from '../src/lib/discordCommandDefs.ts';

const it = { id: 'i', type: 2, application_id: 'app', token: 'tok' } as Interaction;

test('a quick answer goes straight back', async () => {
  const r = await answerInTime(it, Promise.resolve(textReply('hi')), { ephemeral: true, failed: 'no', later: () => assert.fail('not needed') });
  assert.equal(r.data?.content, 'hi');
});

test('a slow one is acknowledged, then edited in; a failed one says so', async () => {
  const real = globalThis.fetch;
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init.body)) });
    return new Response('{}');
  }) as never;
  try {
    for (const slow of [
      () => new Promise<ReturnType<typeof textReply>>((r) => setTimeout(() => r(textReply('late')), 40)),
      () => new Promise<never>((_, no) => setTimeout(() => no(new Error('x')), 40)),
    ]) {
      const tasks: (() => Promise<void>)[] = [];
      const r = await answerInTime(it, slow(), { ephemeral: true, failed: 'broke', withinMs: 5, later: (t) => tasks.push(t) });
      assert.deepEqual(r, { type: 5, data: { flags: 64 } });
      await tasks[0]();
    }
  } finally {
    globalThis.fetch = real;
  }
  assert.match(sent[0].url, /webhooks\/app\/tok\/messages\/@original$/);
  assert.deepEqual(sent.map((s) => s.body), [{ content: 'late' }, { content: 'broke' }]);
});

test('only /stats leaves the server, and only as far as the app allows', () => {
  const contexts = (app: { guild: boolean; userInstall: boolean }) =>
    Object.fromEntries((fitCommandContexts([...COMMAND_DEFINITIONS], app) as { name: string; contexts: number[]; integration_types?: number[] }[]).map((c) => [c.name, c]));
  const full = contexts({ guild: false, userInstall: true });
  assert.deepEqual([full.stats.contexts, full.stats.integration_types], [[0, 1, 2], [0, 1]]);
  for (const [name, c] of Object.entries(full)) if (name !== 'stats') assert.deepEqual(c.contexts, [0], name);
  const plain = contexts({ guild: false, userInstall: false }).stats;
  assert.deepEqual([plain.contexts, plain.integration_types], [[0, 1], undefined]);
  assert.deepEqual(contexts({ guild: true, userInstall: true }).stats.contexts, [0]);
});
