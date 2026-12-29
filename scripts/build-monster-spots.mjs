// Regenerates src/data/monsterSpots.json from the OSRS Wiki: where each monster in the gear data is
// found, how many spawn there, how many of those stand close together, whether the spot is
// multi-combat and whether a dwarf multicannon works. The pre-trip check uses it to know where area
// damage (barrage, chinchompas, a Venator bow) and a cannon help (lib/loadout/groups).
//
// Sources:
//   each monster's page        its {{LocLine}} rows: place, levels, spawn tiles
//   "Slayer task/<task>"       the location tables' Multicombat and Cannonable columns
//   Module:DeadmanAnnihilationMulticombatZones.json   the surface's multi-combat areas
//
// A spot whose multi-combat no source states is left without a flag and counts as single-way.
//
// Run:  node scripts/build-monster-spots.mjs      (or: npm run data:spots), after data:gear and data:slayer

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const data = (f) => resolve(HERE, '../src/data', f);
const API = 'https://oldschool.runescape.wiki/api.php';
const HEADERS = { 'User-Agent': 'osrs-monster-spots-builder/1.0', 'Content-Type': 'application/x-www-form-urlencoded' };

async function query(params) {
  const res = await fetch(API, { method: 'POST', headers: HEADERS, body: new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params }) });
  if (!res.ok) throw new Error(`wiki HTTP ${res.status}`);
  return (await res.json()).query;
}

/** Page texts by the title asked for (redirects followed). */
async function pages(titles) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const q = await query({ prop: 'revisions', rvprop: 'content', rvslots: 'main', redirects: '1', titles: batch.join('|') });
    const to = new Map([...(q.normalized ?? []), ...(q.redirects ?? [])].map((r) => [r.from, r.to]));
    const text = new Map(q.pages.map((p) => [p.title, p.revisions?.[0]?.slots?.main?.content]));
    for (const t of batch) {
      let at = t;
      for (let hop = 0; hop < 3 && to.has(at); hop++) at = to.get(at);
      if (text.get(at)) out.set(t, text.get(at));
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return out;
}

/** Wiki markup to plain words. */
const plain = (s) =>
  s
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[\s\S]*?(<\/ref>|\/>)/g, '')
    .replace(/\{\{FloorNumber[^}]*\}\}/gi, '')
    .replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]|]*)\]\]/g, '$1')
    .replace(/\{\{.*$/, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/''+/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const placeKey = (s) => plain(s).toLowerCase().replace(/\(.*$/, '').replace(/^the /, '').replace(/[^a-z' ]/g, ' ').replace(/\s+/g, ' ').trim();

// ── Slayer task tables: multi-combat and cannon by place ──
function taskFlags(text) {
  let t = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>|<ref[\s\S]*?<\/ref>/g, '');
  t = t.replace(/\{\{\s*yes[^{}]*\}\}/gi, 'YES').replace(/\{\{\s*no(\|[^{}]*)?\}\}/gi, 'NO').replace(/\{\{\s*(partial|some|maybe)[^{}]*\}\}/gi, 'SOME');
  for (let prev = ''; prev !== t; ) {
    prev = t;
    t = t.replace(/\{\{[^{}]*\}\}/g, '');
  }
  const out = [];
  for (const table of t.match(/\{\|[\s\S]*?\n\s*\|\}/g) ?? []) {
    const rows = table.split(/\n\|-[^\n]*/);
    const heads = rows.slice(0, 2).flatMap((r) => r.split('\n').filter((l) => l.startsWith('!')).flatMap((l) => l.slice(1).split('!!').map((h) => h.split('|').pop().trim().toLowerCase())));
    const mi = heads.findIndex((h) => h.includes('multi'));
    const ci = heads.findIndex((h) => h.includes('cannon'));
    if (mi < 0) continue;
    for (const r of rows.slice(1)) {
      const cells = r.split(/\n\|(?!\})/).slice(1).flatMap((c) => c.split('||')).map((c) => c.trim());
      if (cells.length <= mi || !/YES|NO|SOME/.test(cells[mi])) continue;
      out.push({ place: placeKey(cells[0]), multi: /^(YES|SOME)/.test(cells[mi]), // "Some" is another part of the place: the multi-combat part has none.
        cannon: ci >= 0 && /^YES/.test(cells[ci] ?? '') });
    }
  }
  return out;
}

const inside = (x, y, ring) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i];
    const [d, e] = ring[j];
    if (b > y !== e > y && x < ((d - a) * (y - b)) / (e - b) + a) c = !c;
  }
  return c;
};

const monsters = JSON.parse(readFileSync(data('gearMonsters.json'), 'utf8')).monsters;
const slayer = JSON.parse(readFileSync(data('slayerMonsters.json'), 'utf8')).categories;
const tasksOf = new Map();
for (const c of slayer) for (const m of c.monsters) tasksOf.set(m.name.toLowerCase(), [...(tasksOf.get(m.name.toLowerCase()) ?? []), c.label.toLowerCase()]);

const taskPages = [];
for (let cont = {}; cont; ) {
  const res = await fetch(`${API}?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', list: 'allpages', apprefix: 'Slayer task/', aplimit: '500', ...cont })}`, { headers: HEADERS });
  const j = await res.json();
  taskPages.push(...j.query.allpages.map((p) => p.title));
  cont = j.continue ?? null;
}
const byTask = new Map();
const byPlace = new Map();
for (const [title, text] of await pages(taskPages)) {
  const flags = taskFlags(text);
  if (!flags.length) continue;
  byTask.set(title.slice('Slayer task/'.length).toLowerCase(), flags);
  for (const f of flags) byPlace.set(f.place, [...(byPlace.get(f.place) ?? []), f]);
}
const zones = JSON.parse((await pages(['Module:DeadmanAnnihilationMulticombatZones.json'])).get('Module:DeadmanAnnihilationMulticombatZones.json'))
  .features.flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates[0]] : f.geometry.coordinates.map((p) => p[0])));

/** Multi-combat by the Multicombat area page's list, or the place's own page, where no task table says. */
const STATED = new Set(['mor ul rek', "kruk's dungeon", 'god wars dungeon', 'wilderness slayer cave', 'catacombs of kourend', 'kalphite lair', "jormungand's prison", 'waterbirth island dungeon', 'revenant caves', 'gryphon caves']);

/** The task's own table first, then a place every task agrees on. */
function flagsFor(name, place) {
  const singular = (s) => s.replace(/(es|s)$/, '');
  const own = (tasksOf.get(name.toLowerCase()) ?? []).flatMap((t) => [...byTask].filter(([k]) => singular(k) === singular(t)).flatMap(([, f]) => f));
  const at = (list) => list.filter((f) => f.place === place || f.place.startsWith(`${place} `) || place.startsWith(`${f.place} `));
  const mine = at(own);
  // One building's floors share a name (the Slayer Tower's roof is multi-combat, its floors aren't): most rows decide.
  const most = (k) => mine.filter((f) => f[k]).length * 2 > mine.length;
  if (mine.length) return { multi: most('multi'), cannon: most('cannon') };
  const all = at([...byPlace].filter(([k]) => k === place).flatMap(([, f]) => f));
  const agreed = (k) => (all.length && all.every((f) => f[k] === all[0][k]) ? all[0][k] : undefined);
  return { multi: agreed('multi') ?? (STATED.has(place) ? true : undefined), cannon: agreed('cannon') };
}

/** The most spawns within reach of one spot: what a player can pull into one pile. */
const REACH = 9;
const packed = (tiles) => Math.max(0, ...tiles.map(([x, y]) => tiles.filter(([a, b]) => Math.max(Math.abs(a - x), Math.abs(b - y)) <= REACH).length));

const names = [...new Set(monsters.map((m) => m.n))].sort();
const texts = await pages(names);
const spots = {};
/** Never attack first: a pile of them has to be pulled together. */
const calm = [];
/** Thralls do it no damage. */
const thrallproof = [];
for (const name of names) {
  const text = texts.get(name);
  if (!text) continue;
  const aggressive = [...text.matchAll(/\|\s*aggressive\d*\s*=\s*(yes|no)/gi)].map((m) => m[1].toLowerCase());
  if (aggressive.length && aggressive.every((a) => a === 'no')) calm.push(name);
  const immune = (k) => {
    const said = [...text.matchAll(new RegExp(`\\|\\s*immune${k}\\d*\\s*=\\s*(\\w+)`, 'gi'))].map((m) => m[1].toLowerCase());
    return said.length > 0 && said.every((v) => v === 'yes' || v === 'immune');
  };
  if (immune('thrall')) thrallproof.push(name);
  const noCannon = immune('cannon');
  const list = [];
  for (const [, body] of text.matchAll(/\{\{LocLine\s*([\s\S]*?)\n\}\}/g)) {
    const field = (k) => new RegExp(`\\|\\s*${k}\\s*=\\s*([^\\n]*)`).exec(body)?.[1]?.trim() ?? '';
    const place = plain(field('location'));
    const tiles = [...body.matchAll(/(?:x:)?(\d{3,5}),\s*(?:y:)?(\d{3,5})/g)].map((m) => [Number(m[1]), Number(m[2])]);
    if (!place || !tiles.length) continue;
    const f = flagsFor(name, placeKey(field('location')));
    const surface = tiles.every(([, y]) => y < 4160);
    if (f.multi === undefined && surface) f.multi = tiles.filter(([x, y]) => zones.some((r) => inside(x + 0.5, y + 0.5, r))).length * 2 > tiles.length;
    const wild = /wilderness|revenant caves/i.test(place) || tiles.every(([x, y]) => x >= 2944 && x < 3392 && y >= 3525 && y < 3970);
    const levels = [...field('levels').matchAll(/\d+/g)].map((m) => Number(m[0]));
    list.push({ p: place, n: tiles.length, c: packed(tiles), ...(levels.length ? { lv: levels } : {}), ...(f.multi ? { m: 1 } : {}), ...(f.cannon && !noCannon ? { k: 1 } : {}), ...(wild ? { w: 1 } : {}) });
  }
  if (list.length) spots[name] = list;
}
const head = {
  source: 'https://oldschool.runescape.wiki',
  generatedAt: new Date().toISOString().slice(0, 10),
  note: 'Where monsters are found. p: place, n: spawns, c: the most spawns close together, lv: combat levels there, m: multi-combat, k: a cannon works, w: Wilderness. calm: monsters that never attack first. thrallproof: thralls do them no damage. Rebuild with `npm run data:spots`.',
};
writeFileSync(data('monsterSpots.json'), `${JSON.stringify(head).slice(0, -1)},"calm":${JSON.stringify(calm)},"thrallproof":${JSON.stringify(thrallproof)},"spots":{\n${Object.entries(spots).map(([n, l]) => `${JSON.stringify(n)}:${JSON.stringify(l)}`).join(',\n')}\n}}\n`);
const all = Object.values(spots).flat();
console.log(`${Object.keys(spots).length} monsters, ${all.length} spots, ${all.filter((s) => s.m).length} multi-combat, ${all.filter((s) => s.k).length} with a cannon`);
