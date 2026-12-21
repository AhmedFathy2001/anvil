// /guide/clips: OBS clips, more than one client with Source Record, and installing Source Record.
// Pinned here: it is a registered guide page (sitemap, switcher, hreflang), sits in the index, is
// findable, walks the same sections as its /setup outline, links only to pages that exist, keeps the
// plugin's on-screen warnings word for word in every language, and the Clips settings link to it and
// ask before "I play on more than one client" turns on.
//
// Pure: reads source as text where importing would pull in the database (page components).
//
// Run: npx tsx --test tests/guide-clips.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { en } from '../src/app/guide/_i18n/en.ts';
import { GUIDE_PAGES, LOCALES, guideHref } from '../src/app/guide/_i18n/index.ts';
import { SEARCH_TERMS } from '../src/app/guide/_i18n/searchTerms.ts';
import { rank } from '../src/app/guide/_i18n/searchRank.ts';
import { CLIPS_GUIDE_HREF, PER_WINDOW_CONFIRM, SOURCE_RECORD_GUIDE_HREF, perWindowNeedsConfirm } from '../src/lib/clipRules.ts';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8');

/** The plugin's own warnings (Anvil Reel's ObsClips), as the guide's trouble rows name them. */
const PLUGIN_WARNINGS = [
  'Anvil clips: set the OBS host in RuneLite (Anvil Reel, OBS)',
  "Anvil clips: OBS isn't reachable",
  'Anvil clips: OBS replay buffer is off',
  'Anvil clips: turn on Replay Buffer in OBS (Settings, Output)',
  'Anvil clips: OBS refused the password',
  'Anvil clips: OBS has a password, put it in RuneLite (Anvil Reel, OBS)',
  'Anvil clips: install Source Record in OBS for per-client clips',
];

function strings(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(strings);
  if (node && typeof node === 'object') return Object.values(node).flatMap(strings);
  return [];
}

test('it is a registered page, with an English and a per-language route, in the sitemap', async () => {
  assert.ok((GUIDE_PAGES as readonly string[]).includes('clips'));
  assert.ok(existsSync(join(ROOT, 'src/app/guide/clips/page.tsx')));
  assert.ok(existsSync(join(ROOT, 'src/app/guide/[lang]/clips/page.tsx')));
  const { allGuideHrefs } = await import('../src/app/guide/_i18n/meta.ts');
  const hrefs = new Set(allGuideHrefs().map((h) => h.href));
  for (const l of LOCALES) assert.ok(hrefs.has(guideHref(l.code, 'clips')), `${guideHref(l.code, 'clips')} in the sitemap`);
});

test('the index lists it for players, with a card, and search finds it', () => {
  assert.match(read('src/app/guide/_pages/GuideIndex.tsx'), /key: 'playing', pages: \[[^\]]*'clips'/);
  const card = en.index.cards.clips;
  assert.ok(card.title && card.blurb && card.eyebrow && card.minutes);
  const items = (Object.keys(SEARCH_TERMS) as (keyof typeof SEARCH_TERMS)[]).map((page) => {
    const key = page === 'clips' ? 'clips' : null;
    const c = key ? en.index.cards[key] : { title: '', eyebrow: '', blurb: '' };
    return { page, title: c.title, eyebrow: c.eyebrow, blurb: c.blurb, terms: SEARCH_TERMS[page] };
  });
  const top = (q: string) => rank(q, items)?.[0]?.page;
  assert.equal(top('replay buffer'), 'clips');
  assert.equal(top('source record'), 'clips');
  assert.equal(top('two clients'), 'clips');
});

test('the page walks the same sections as its /setup outline, and every section has words', async () => {
  const { GUIDE_OUTLINES } = await import('../src/lib/discordGuides.ts');
  const src = read('src/app/guide/_pages/ClipsGuide.tsx');
  const ids = /CLIPS_SECTIONS = \[([^\]]+)\]/.exec(src)![1].match(/'([a-z]+)'/g)!.map((s) => s.slice(1, -1));
  assert.deepEqual(GUIDE_OUTLINES.clips, { ns: 'clips', page: 'clips', sections: ids });
  assert.match(read('src/lib/discordCommandDefs.ts'), /value: 'clips' \}/);
  assert.ok(ids.includes('install'), 'the Source Record install section the settings link to');
  const dict = en.clips as unknown as Record<string, { title?: string; body?: string[]; intro?: string }>;
  for (const id of ids) {
    assert.ok(src.includes(`<Section id="${id}"`), `renders #${id}`);
    assert.ok(dict[id]?.title, `clips.${id} has a title`);
    assert.ok(dict[id]?.body?.length || dict[id]?.intro, `clips.${id} has text`);
  }
});

test('links go to pages that exist, and placeholders are ones the page supplies', () => {
  const src = read('src/app/guide/_pages/ClipsGuide.tsx');
  for (const s of strings(en.clips)) {
    for (const [, name] of s.matchAll(/\{(\w+)\}/g)) assert.match(src, new RegExp(`${name}: guideHref`), `{${name}} supplied`);
    for (const [, href] of s.matchAll(/\]\(([^)]+)\)/g)) {
      if (href.startsWith('{') || href.startsWith('https://')) continue;
      if (href.startsWith('#')) {
        assert.ok(src.includes(`<Section id="${href.slice(1)}"`), `${href} is a section`);
        continue;
      }
      assert.ok(existsSync(join(ROOT, 'src/app', href.split(/[#?]/)[0], 'page.tsx')), `${href} is a real page`);
    }
  }
  assert.match(read('src/app/settings/EmissionPanels.tsx'), /id="posts-clips"/);
  assert.ok(en.plugin.notifications.clips.includes('{clipsGuide}'));
  assert.match(read('src/app/guide/_pages/PluginGuide.tsx'), /clipsGuide: guideHref\(locale\.code, 'clips'\)/);
});

test("the trouble rows are the plugin's warnings word for word, in every language", async () => {
  assert.deepEqual(en.clips.trouble.rows.map((r) => r.term), PLUGIN_WARNINGS);
  const dir = join(ROOT, 'src/app/guide/_i18n');
  for (const f of readdirSync(dir).filter((f) => /^[a-z-]+\.ts$/.test(f) && !['en.ts', 'index.ts', 'meta.ts', 'rich.ts', 'searchRank.ts', 'searchTerms.ts', 'guideTabs.ts'].includes(f))) {
    const mod = await import(join(dir, f));
    const rows = mod.default?.clips?.trouble?.rows as { term: string }[] | undefined;
    assert.ok(rows, `${f} translates the clips guide`);
    assert.deepEqual(rows.map((r) => r.term), PLUGIN_WARNINGS, `${f} keeps the warnings in English`);
    for (const s of strings(mod.default.clips)) assert.ok(!s.includes(' · '), `${f}: no middot separators — "${s.slice(0, 50)}"`);
  }
});

test('the Clips settings link to the guide and ask before more-than-one-client turns on', () => {
  assert.equal(CLIPS_GUIDE_HREF, '/guide/clips');
  assert.equal(SOURCE_RECORD_GUIDE_HREF, '/guide/clips#install');
  // Off → on asks; on → off, and anything already settled, never does.
  assert.equal(perWindowNeedsConfirm(false, true), true);
  assert.equal(perWindowNeedsConfirm(true, false), false);
  assert.equal(perWindowNeedsConfirm(false, false), false);
  assert.equal(perWindowNeedsConfirm(true, true), false);
  assert.equal(PER_WINDOW_CONFIRM.confirmLabel, 'Turn on');
  assert.equal(PER_WINDOW_CONFIRM.cancelLabel, 'Cancel');
  for (const s of strings(PER_WINDOW_CONFIRM)) assert.ok(!s.includes(' · '));
  assert.match(PER_WINDOW_CONFIRM.body, /Source Record/);

  const panel = read('src/app/replays/settings/StudioSettingsPanel.tsx');
  assert.match(panel, /href=\{CLIPS_GUIDE_HREF\}/);
  assert.match(panel, /href=\{SOURCE_RECORD_GUIDE_HREF\}/);
  assert.match(panel, /onChange=\{\(v\) => void savePerWindow\(v\)\}/);
  assert.doesNotMatch(panel, /window\.confirm/);
});
