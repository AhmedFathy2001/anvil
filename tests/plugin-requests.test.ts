// Run: npx tsx --test tests/plugin-requests.test.ts (pure: no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readFileSync } from 'node:fs';

import { PLUGIN_REQUEST_STATUS_ROLE, canSetPluginRequestStatus, cleanPluginRequest, plainText, pluginKey, pluginRequestStatus, sortPluginRequests } from '../src/lib/pluginRequestRules.ts';

const ours = (u: string) => u.startsWith('https://media.example/feedback/');

test('plugin requests: a name and what to show are needed; text is plain; a screenshot must be one we stored', () => {
  assert.deepEqual(cleanPluginRequest({ name: ' NPC  Indicators ', want: 'The tiles it draws.' }, ours), { ok: true, value: { name: 'NPC Indicators', want: 'The tiles it draws.', shot: null } });
  assert.equal(cleanPluginRequest({ name: 'x', want: 'The tiles it draws.' }, ours).ok, false);
  assert.equal(cleanPluginRequest({ name: 'NPC Indicators', want: 'hi' }, ours).ok, false);
  assert.equal(cleanPluginRequest({ name: 'NPC Indicators', want: 'The tiles it draws.', shot: 'https://evil.example/x.png' }, ours).ok, false);
  const ok = cleanPluginRequest({ name: 'NPC Indicators', want: 'The tiles it draws.', shot: 'https://media.example/feedback/u1/a.png' }, ours);
  assert.ok(ok.ok && ok.value.shot === 'https://media.example/feedback/u1/a.png');
  // No markup survives, and nothing breaks out of a line in a name.
  assert.equal(plainText('<img src=x onerror=alert(1)>Tile <b>Packs</b>', 60), 'Tile Packs');
  assert.equal(plainText('a<script>b', 60), 'ab');
  assert.equal(plainText('one\ntwo\u0000', 60), 'one two');
  assert.equal(plainText('one\n\n\n\ntwo', 60, true), 'one\n\ntwo');
  assert.equal(plainText('x'.repeat(100), 60).length, 60);
  assert.equal(plainText(42, 60), '');
});

test('plugin requests: names match loosely; most votes first; closed ones hidden; unknown status reads as requested', () => {
  assert.equal(pluginKey('NPC Indicators'), pluginKey('npc-indicators'));
  assert.equal(pluginRequestStatus('in_progress'), 'in_progress');
  assert.equal(pluginRequestStatus('weird'), 'open');
  const rows = [
    { id: 1, votes: 2, status: 'open' as const, createdAt: '2026-12-01 10:00:00' },
    { id: 2, votes: 5, status: 'planned' as const, createdAt: '2026-12-02 10:00:00' },
    { id: 3, votes: 2, status: 'open' as const, createdAt: '2026-11-30 10:00:00' },
    { id: 4, votes: 9, status: 'closed' as const, createdAt: '2026-11-30 10:00:00' },
  ];
  assert.deepEqual(sortPluginRequests(rows).map((r) => r.id), [2, 3, 1]);
});

test('plugin requests: only staff who can write set a status; read-only support and everyone else are refused', () => {
  assert.equal(PLUGIN_REQUEST_STATUS_ROLE, 'staff', 'the CAN_WRITE level of lib/platformAccess');
  assert.equal(canSetPluginRequestStatus('support'), false);
  assert.equal(canSetPluginRequestStatus(null), false);
  assert.equal(canSetPluginRequestStatus('none'), false);
  assert.equal(canSetPluginRequestStatus('staff'), true);
  assert.equal(canSetPluginRequestStatus('root'), true);
  // The route and the page gate on that level, never on support.
  const route = readFileSync(new URL('../src/app/api/plugin-requests/[id]/route.ts', import.meta.url), 'utf8');
  assert.match(route, /requirePlatformApi\(PLUGIN_REQUEST_STATUS_ROLE\)/);
  assert.doesNotMatch(route, /'support'/);
  const page = readFileSync(new URL('../src/app/replays/plugins/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /platformActor\(CAN_WRITE\)/);
  assert.doesNotMatch(page, /platformActor\('support'\)/);
});
