import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forgetRecentConfigs, recentConfig, rememberConfig } from '../src/lib/pluginConfigRecent';

const req = (path: string, h: Record<string, string>) => new Request(`http://site${path}`, { headers: h });
const player = { authorization: 'Bearer tok-a', 'x-rsn': 'Zezima', 'x-anvil-plugin-version': '1.18.0' };

test('rules finds the config this player was just sent, across the path headers and per-request ids', () => {
  forgetRecentConfigs();
  rememberConfig(req('/api/plugin/config', { ...player, 'x-anvil-pathname': '/api/plugin/config', 'cf-ray': 'r1', 'if-none-match': 'W/"x"' }), '{"a":1}', 1_000);
  const rules = req('/api/plugin/rules', { ...player, 'x-anvil-pathname': '/api/plugin/rules', 'cf-ray': 'r2' });
  assert.equal(recentConfig(rules, 1_500), '{"a":1}');
});

test('another token, character, plugin version or world is a different config', () => {
  forgetRecentConfigs();
  rememberConfig(req('/api/plugin/config', player), '{"a":1}', 1_000);
  const changes: Record<string, string>[] = [
    { authorization: 'Bearer tok-b' },
    { 'x-rsn': 'Other' },
    { 'x-anvil-plugin-version': '1.19.0' },
    { 'x-world-types': 'SEASONAL' },
    { 'x-account-hash': '123' },
  ];
  for (const change of changes) {
    assert.equal(recentConfig(req('/api/plugin/rules', { ...player, ...change }), 1_500), null, JSON.stringify(change));
  }
});

test('kept 5 seconds, and the latest build wins', () => {
  forgetRecentConfigs();
  rememberConfig(req('/api/plugin/config', player), '{"v":1}', 1_000);
  rememberConfig(req('/api/plugin/config', player), '{"v":2}', 5_000);
  assert.equal(recentConfig(req('/api/plugin/rules', player), 9_999), '{"v":2}');
  assert.equal(recentConfig(req('/api/plugin/rules', player), 10_000), null);
});

test('entries past their age are dropped as new ones arrive', () => {
  forgetRecentConfigs();
  rememberConfig(req('/x', { ...player, authorization: 'Bearer old' }), '{}', 0);
  rememberConfig(req('/x', player), '{}', 6_000);
  assert.equal(recentConfig(req('/x', { ...player, authorization: 'Bearer old' }), 0), null);
});

test('through Bunny: its per-request headers and the X-Anvil-Inm copy of the ETag still find the config', () => {
  forgetRecentConfigs();
  const bunny = (id: string, ip: string, inm: string) => ({ ...player, 'cdn-requestid': id, 'cdn-connectionid': id, 'cdn-serverid': id, via: `1.1 ${id}`, 'cf-connecting-ip': ip, 'x-anvil-inm': inm });
  rememberConfig(req('/api/plugin/config', bunny('a', '1.1.1.1', 'W/"cfg"')), '{"a":1}', 1_000);
  assert.equal(recentConfig(req('/api/plugin/rules', bunny('b', '2.2.2.2', 'W/"rules"')), 1_500), '{"a":1}');
});
