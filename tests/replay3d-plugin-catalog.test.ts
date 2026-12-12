// Run: npx tsx --test tests/replay3d-plugin-catalog.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { maskSettings, maskTick, normalizePluginIds, pluginsInRecording, pluginsOnAt } from '../src/lib/replay3d/overlays/catalog.ts';
import { parsePluginSettings, pluginTimeline } from '../src/lib/replay3d/overlays/parse.ts';
import { installedOn } from '../src/lib/replay3d/overlays/hubx/types.ts';
import { DEFAULT_PLUGIN_PREFS, parsePluginPrefs, serializePluginPrefs, toggleHidden } from '../src/lib/replay3d/pluginPrefs.ts';
import { parseSegment } from '../src/lib/studio/sequence.ts';

const frame = (rl: Record<string, string> | null, extra: Record<string, unknown> = {}) => [0, 0, [], [], [], rl ? { rl, ...extra } : extra];

test('only the plugins a recording had on are offered', () => {
  const tl = pluginTimeline([
    frame({ groundMarker: 'on', 'runelite.externalPlugins': 'tile-packs,chat-fade', tilepacks: 'on' }),
    frame({ groundMarker: 'on', npcindicators: 'on', 'runelite.externalPlugins': 'chat-fade', 'runelite.chatfadeplugin': 'false' }),
  ]);
  const ids = pluginsInRecording(tl).map((p) => p.id);
  assert.ok(ids.includes('groundMarker') && ids.includes('npcindicators'));
  assert.ok(ids.includes('chatFade'), 'on in the first settings');
  assert.ok(!ids.includes('tileindicators'), 'never on');
  assert.deepEqual(pluginsInRecording(null), []);
});

test('a hub plugin is on when installed and not switched off; a core one by its default', () => {
  const m = (o: Record<string, string>) => new Map(Object.entries(o));
  const hub = { hubName: 'chat-fade', enableKey: 'chatfadeplugin' };
  assert.equal(installedOn(m({ 'runelite.externalPlugins': 'a,chat-fade' }), hub), true);
  assert.equal(installedOn(m({ 'runelite.externalPlugins': 'chat-fade', 'runelite.chatfadeplugin': 'false' }), hub), false);
  assert.equal(installedOn(m({ 'runelite.externalPlugins': 'other' }), hub), false);
  const core = { hubName: null, enableKey: 'xpglobesplugin', enabledByDefault: false };
  assert.equal(installedOn(m({}), core), false);
  assert.equal(installedOn(m({ 'runelite.xpglobesplugin': 'true' }), core), true);
});

test('hiding only takes away: the hidden plugins come back off, the rest untouched', () => {
  const s = parsePluginSettings({ groundMarker: 'on', npcindicators: 'on', 'runelite.externalPlugins': 'chat-fade' });
  const t = { settings: s, destination: null, hovered: null, boxes: [{} as never], widgets: new Map() };
  const hidden = new Set(['groundMarker', 'chatFade', 'infoboxes']);
  const m = maskTick(t, hidden);
  assert.equal(m.settings.ground, null);
  assert.notEqual(m.settings.npcs, null);
  assert.equal(m.settings.hubx.chatFade, undefined);
  assert.deepEqual(m.boxes, []);
  assert.ok(s.ground && s.hubx.chatFade, 'the recorded settings are not changed');
  assert.equal(maskSettings(s, new Set()), s, 'nothing hidden: the same object');
  assert.deepEqual(pluginsOnAt(m).sort(), ['npcindicators']);
});

test('the viewer\'s choices read back safely from storage', () => {
  assert.deepEqual(parsePluginPrefs(null), DEFAULT_PLUGIN_PREFS);
  assert.deepEqual(parsePluginPrefs('{oops'), DEFAULT_PLUGIN_PREFS);
  const p = parsePluginPrefs(JSON.stringify({ on: false, hidden: ['groundMarker', 'nope', 'groundMarker', 7], look: 'standard' }));
  assert.deepEqual(p, { on: false, hidden: ['groundMarker'], look: 'standard' });
  assert.deepEqual(parsePluginPrefs(serializePluginPrefs(p)), p);
  assert.deepEqual(toggleHidden(p, 'groundMarker', true).hidden, []);
  assert.deepEqual(toggleHidden(p, 'chatFade', false).hidden, ['groundMarker', 'chatFade']);
  assert.deepEqual(normalizePluginIds('x'), []);
});

test('a studio segment keeps its hidden plugins and look', () => {
  const seg = parseSegment({ replayId: 3, inMs: 0, outMs: 1000, camera: 'game', hiddenPlugins: ['chatFade', 'bogus'], clientLook: 'standard' });
  assert.ok(seg);
  assert.deepEqual(seg.hiddenPlugins, ['chatFade']);
  assert.equal(seg.clientLook, 'standard');
  const plain = parseSegment({ replayId: 3, inMs: 0, outMs: 1000, camera: 'game', clientLook: 'weird' });
  assert.equal(plain?.hiddenPlugins, undefined);
  assert.equal(plain?.clientLook, undefined);
});
