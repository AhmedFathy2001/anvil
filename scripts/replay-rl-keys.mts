/**
 * The RuneLite settings ("group.key") the replay renderer reads, as JSON: { group: [key, ...] }, and
 * under "$hub" the Plugin Hub plugins it draws (their hub names, as runelite.externalPlugins lists them).
 * Reel's tape records an allow-list of settings per group (SceneTape KEYS); its tests check every key
 * listed here is allowed, so a key the renderer starts reading can't be left out of recordings.
 *
 *   npx tsx scripts/replay-rl-keys.mts > ../../Anvil.Reel/src/test/resources/site-rl-keys.json
 *
 * Every group reads as on and every hub plugin as installed; keys read by pattern (tag_<id>,
 * region_<id>, highlightcolor_<id>, ...) come from iterating what is stored, so they are not listed.
 */
import { readFileSync } from 'node:fs';
import { parsePluginSettings } from '../src/lib/replay3d/overlays/parse';
import { HUBX_PLUGINS } from '../src/lib/replay3d/overlays/hubx/registry';

const read = new Set<string>();
const REC = '\u0000rec';
const recording = new WeakSet<Map<unknown, unknown>>();
const { get, has, set } = Map.prototype;
Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
  if (k === REC) {
    recording.add(this);
    return this;
  }
  return set.call(this, k, v);
};
Map.prototype.get = function (this: Map<unknown, unknown>, k: unknown) {
  if (recording.has(this) && typeof k === 'string') read.add(k);
  return get.call(this, k);
};
Map.prototype.has = function (this: Map<unknown, unknown>, k: unknown) {
  if (recording.has(this) && typeof k === 'string') {
    read.add(k);
    return true;
  }
  return has.call(this, k);
};

// The hub plugins drawn (their Plugin Hub names): the redrawn ones' own, and hub.ts's (hubOn(m, group, name, key)).
const hubTs = readFileSync(new URL('../src/lib/replay3d/overlays/hub.ts', import.meta.url), 'utf8');
const hub = [...new Set([...HUBX_PLUGINS.flatMap((p) => (p.hubName ? [p.hubName] : [])), ...[...hubTs.matchAll(/hubOn\(m, '[^']+', '([a-z0-9-]+)'/g)].map((x) => x[1])])].sort();
const input: Record<string, string> = { [REC]: '1' };
for (const p of HUBX_PLUGINS) input[`runelite.${p.enableKey}`] = 'true';
for (const x of hubTs.matchAll(/hubOn\(m, '[^']+', '[a-z0-9-]+', '([a-z0-9]+)'/g)) input[`runelite.${x[1]}`] = 'true';
input['runelite.externalPlugins'] = hub.join(',');
parsePluginSettings(input);
Object.assign(Map.prototype, { get, has, set });

const out: Record<string, string[]> = { $hub: hub };
for (const k of [...read].sort()) {
  const dot = k.indexOf('.');
  const [g, key] = dot < 0 ? [k, null] : [k.slice(0, dot), k.slice(dot + 1)];
  (out[g] ??= []);
  if (key != null && !out[g].includes(key)) out[g].push(key);
}
process.stdout.write(JSON.stringify(out, null, 1) + '\n');
