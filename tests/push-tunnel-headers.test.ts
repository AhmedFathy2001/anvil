// A request over the direct plugin socket carries the plugin's own headers (lib/push/tunnel), including
// the panel's drawing flags: without X-Anvil-Panel-Images a tunnelled view lost the clan's logo and
// banner. Pure: no database, no server.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseAsk } from '../src/lib/push/tunnel';

const PLUGIN_HEADERS = {
  'X-RSN': 'Redman',
  'X-Account-Hash': '123',
  'X-Anvil-Plugin-Version': '1.18.0',
  'X-Anvil-Feed-Tab': '1',
  'X-Anvil-Panel-Images': '1',
  'X-Anvil-Tab-Links': '2',
  'X-Anvil-Glyphs': '1',
  'X-Anvil-Bank-Filter': '1',
  'X-Anvil-Text-Input': '1',
};

test('the panel view request keeps every header the plugin sends over HTTP', () => {
  const ask = parseAsk({ t: 'q', i: 1, m: 'GET', p: '/api/plugin/ui/home', h: PLUGIN_HEADERS, a: 1 });
  assert.ok(ask && !('bad' in ask));
  for (const [k, v] of Object.entries(PLUGIN_HEADERS)) assert.equal(ask.headers[k.toLowerCase()], v, k);
});

test('headers a message may not set are still dropped', () => {
  const ask = parseAsk({ t: 'q', i: 2, m: 'GET', p: '/api/plugin/ui/home', h: { Authorization: 'Bearer x', 'X-Push-Secret': 's', 'X-Forwarded-For': '1.2.3.4', 'X-Anvil-Ticket-Path': '/x' } });
  assert.ok(ask && !('bad' in ask));
  assert.deepEqual(ask.headers, {});
});
