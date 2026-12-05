import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildPluginEmbed,
  clogRank,
  DEATH_TAUNT_LINES,
  FUN_DEATH_CHANCE,
  luckLabel,
  SPOON_LINES,
  type PluginEmbedKind,
} from '../src/lib/pluginEmbeds.ts';
import { proxyWikiUrl } from '../src/lib/assetUrls.ts';
import { FUN_DEATH_MESSAGES } from '../src/lib/constants.ts';
import { absoluteAssetUrl, discordAssetUrl } from '../src/lib/seo.ts';

// Parity with the plugin. Until site-embeds the plugin built every clan-notification embed itself;
// tests/fixtures/legacy-plugin-embeds.json is what those Java builders (plugin d876ce6 + the quest
// tiers of df9e9b6) produced for the inputs below — dumped by running the old builders verbatim, not
// written by hand. Each case here sends the same inputs as facts and must get the same embed back.
//
// Intentional differences (none show up here): the brand footer/timestamp stampBrand adds at send
// time to every embed, and numbers always use "," grouping where the plugin used the player's JVM
// locale.

// One more intentional difference: the plugin hotlinked game art from the wiki and RuneLite's static
// host, and the site now serves the same images through its own asset cache (lib/assetUrls), so the
// fixture's sprite URLs are mapped onto those addresses before comparing. The fixture stays verbatim.
// Item thumbnails intentionally remain native-sized; other small sprites are asked for at 2× (DISCORD_SPRITE_SCALE)
// treatment. Event/boss artwork owns the larger visual treatment in current embeds.
const legacy = JSON.parse(
  readFileSync(new URL('./fixtures/legacy-plugin-embeds.json', import.meta.url), 'utf8'),
  (key, value) => {
    // Strings stay relative here; the thumbnail/image objects make theirs absolute just below.
    if (typeof value === 'string') return proxyWikiUrl(value);
    if (key === 'thumbnail' && value && typeof value.url === 'string') {
      return { ...value, url: value.url.includes('/img/item/') ? absoluteAssetUrl(value.url) : discordAssetUrl(value.url) };
    }
    if (key === 'image' && value && typeof value.url === 'string') return { ...value, url: absoluteAssetUrl(value.url) };
    return value;
  },
) as Record<string, unknown>;

/** Pick SPOON_LINES[i] deterministically. */
const pick = (i: number) => () => (i + 0.5) / SPOON_LINES.length;

type Case = { kind: PluginEmbedKind; facts: unknown; image?: string | null; spoon?: number };

const cases: Record<string, Case> = {
  'drop.rare': {
    kind: 'drop',
    image: 'anvil-drop.png',
    facts: {
      rsn: 'Zezima', source: 'Vorkath', sourceKind: 'npc', kc: 54, dropRate: 1 / 1000,
      items: [{ id: 22111, name: 'Dragonbone necklace', qty: 1, value: 12_345_678 }],
    },
  },
  'drop.rare-spoon-note': {
    kind: 'drop',
    image: 'anvil-drop.png',
    spoon: 0,
    facts: {
      rsn: 'Zezima', source: 'Vorkath', sourceKind: 'npc', kc: 1, dropRate: 1 / 50, spoon: true,
      note: 'Roll 2 of 3 toward a Venator vestige.',
      items: [{ id: 21907, name: "Vorkath's head", qty: 1, value: 75_000 }],
    },
  },
  'drop.troll-casket': {
    kind: 'drop',
    image: 'anvil-drop.png',
    facts: {
      rsn: 'Lynx Titan', source: 'Clue Scroll (Master)', sourceKind: 'event', kc: 1_204, dropRate: 1 / 128,
      troll: true, items: [{ id: 1249, name: 'Dragon spear', qty: 3, value: 99_000 }],
    },
  },
  'drop.guaranteed-lootkey': {
    kind: 'drop',
    image: 'anvil-drop.png',
    spoon: 1,
    facts: {
      rsn: 'Zezima', source: 'Loot Chest', sourceKind: 'pvp', kc: 7, dropRate: 1, guaranteed: true,
      // The plugin never sets spoon on a guaranteed drop; the site would drop it anyway.
      spoon: true, items: [{ id: 4151, name: 'Abyssal whip', qty: 1, value: 1_500_000 }],
    },
  },
  'drop.pickpocket-nokc': {
    kind: 'drop',
    image: 'anvil-drop.png',
    facts: {
      source: 'Elves', sourceKind: 'pickpocket', dropRate: 1 / 1024,
      items: [{ id: 23959, name: 'Enhanced crystal teleport seed', qty: 1, value: 0 }],
    },
  },
  'drop.pvp-named': {
    kind: 'drop',
    image: 'anvil-drop.png',
    facts: {
      rsn: 'Bob', source: 'Zezima', sourceKind: 'pvp',
      items: [{ id: 11802, name: 'Armadyl godsword', qty: 1, value: 9_000_000 }],
    },
  },
  'drop.notable-earned': {
    kind: 'drop',
    image: 'anvil-drop.png',
    facts: {
      rsn: 'Zezima', source: 'TzKal-Zuk', sourceKind: 'npc', kc: 3, notable: 'loot', earned: true,
      items: [{ id: 21295, name: 'Infernal cape', qty: 1, value: 0 }],
    },
  },
  'drop.notable-loot-spoon': {
    kind: 'drop',
    image: 'anvil-drop.png',
    spoon: 3,
    facts: {
      rsn: 'Zezima', source: 'Theatre of Blood', sourceKind: 'event', kc: 412, notable: 'loot', spoon: true,
      items: [{ id: 25746, name: 'Sanguine dust', qty: 1, value: 0 }],
    },
  },
  'drop.notable-unlock-anon': {
    kind: 'drop',
    image: 'anvil-drop.png',
    facts: { notable: 'unlock', earned: true, items: [{ id: -1, name: 'Fire cape', qty: 1, value: 0 }] },
  },
  'drop.notable-unlock-guaranteed': {
    kind: 'drop',
    image: 'anvil-drop.png',
    facts: {
      rsn: 'Zezima', notable: 'unlock', guaranteed: true,
      items: [{ id: -1, name: 'Holy ornament kit', qty: 1, value: 0 }],
    },
  },
  'drop.combined-spoon': {
    kind: 'drop',
    image: 'anvil-drop.png',
    spoon: 2,
    facts: {
      rsn: 'Zezima', source: 'Vorkath', sourceKind: 'npc', kc: 120, spoon: true,
      items: [
        { id: 22006, name: 'Skeletal visage', qty: 1, value: 5_000_000 },
        { id: 21907, name: "Vorkath's head", qty: 2, value: 60_000_000 },
        { id: 11286, name: 'Draconic visage', qty: 1, value: 60_000_000 },
      ],
    },
  },
  'drop.combined-anon': {
    kind: 'drop',
    image: 'anvil-drop.png',
    facts: {
      items: [
        { id: 1, name: 'Item A', qty: 1, value: 1_000_000 },
        { id: 2, name: 'Item B', qty: 4, value: 2_000_000 },
      ],
    },
  },
  'drop.no-screenshot': {
    kind: 'drop',
    image: null,
    facts: {
      rsn: 'Zezima', source: 'Vorkath', sourceKind: 'npc', kc: 54, dropRate: 1 / 1000,
      items: [{ id: 22111, name: 'Dragonbone necklace', qty: 1, value: 12_345_678 }],
    },
  },

  'pet.named': {
    kind: 'pet',
    image: 'anvil-pet.png',
    facts: { rsn: 'Zezima', name: 'Vorki', itemId: 21992, source: 'Vorkath', kc: 1_500, dropRate: 1 / 3000 },
  },
  'pet.duplicate-skill': {
    kind: 'pet',
    image: 'anvil-pet.png',
    facts: { rsn: 'Zezima', name: 'Beaver', itemId: 13322, duplicate: true, skill: 'woodcutting', dropRate: 1 / 317_647 },
  },
  'pet.unnamed': {
    kind: 'pet',
    image: 'anvil-pet.png',
    facts: { source: 'General Graardor', kc: 50, dropRate: 1 / 5000 },
  },
  'pet.spooned': {
    kind: 'pet',
    image: 'anvil-pet.png',
    facts: { rsn: 'Lucky', name: 'Pet snakeling', itemId: 12921, source: 'Zulrah', kc: 100, dropRate: 1 / 4000 },
  },

  'clogSlot.full': {
    kind: 'clogSlot',
    image: 'anvil-clog.png',
    facts: { rsn: 'Zezima', item: 'Abyssal whip', itemId: 4151, slots: 548, slotsMax: 1712, source: 'Abyssal demon', kc: 2500 },
  },
  'clogSlot.unsynced': {
    kind: 'clogSlot',
    image: 'anvil-clog.png',
    facts: { item: 'Pet rock', slots: 0, slotsMax: 0 },
  },
  'clogSlot.gilded': {
    kind: 'clogSlot',
    image: 'anvil-clog.png',
    facts: { rsn: 'Zezima', item: 'Twisted bow', itemId: 20997, slots: 1600, slotsMax: 1712, source: 'Chambers of Xeric' },
  },

  'caTask.hard': {
    kind: 'caTask',
    image: 'anvil-ca.png',
    facts: { rsn: 'Zezima', tier: 'Hard', task: 'Into the Den of Giants', totalPoints: 216, nextThreshold: 726 },
  },
  'caTask.all-unlocked': {
    kind: 'caTask',
    image: 'anvil-ca.png',
    facts: { rsn: 'Zezima', tier: 'Grandmaster', task: 'Perfect Zulrah', totalPoints: 2500, nextThreshold: 0 },
  },
  'caTask.no-total': {
    kind: 'caTask',
    image: 'anvil-ca.png',
    facts: { tier: 'Easy', task: 'Noxious Foe', totalPoints: 0 },
  },

  'caTier.elite': { kind: 'caTier', facts: { rsn: 'Zezima', tier: 'Elite' } },
  'caTier.anon': { kind: 'caTier', facts: { tier: 'Master' } },
  'diary.elite': {
    kind: 'diary',
    image: 'anvil-diary.png',
    facts: { rsn: 'Zezima', area: 'Lumbridge & Draynor', tier: 'Elite' },
  },
  'quest.Dragon Slayer II': { kind: 'quest', facts: { rsn: 'Zezima', quest: 'Dragon Slayer II', difficulty: 'Grandmaster' } },
  "quest.Cook's Assistant": { kind: 'quest', facts: { rsn: 'Zezima', quest: "Cook's Assistant", difficulty: null } },
  'quest.The Grand Tree': { kind: 'quest', facts: { rsn: 'Zezima', quest: 'The Grand Tree', difficulty: 'Experienced' } },
  'level99.slayer': {
    kind: 'level99',
    image: 'anvil-achievement.png',
    facts: { rsn: 'Zezima', skill: 'Slayer', at99: 12, skills: 23 },
  },
  'totalLevel.milestone': {
    kind: 'totalLevel',
    image: 'anvil-achievement.png',
    facts: { rsn: 'Zezima', total: 1800, current: 1803, max: 2277 },
  },
  'totalLevel.maxed': {
    kind: 'totalLevel',
    image: 'anvil-achievement.png',
    facts: { rsn: 'Zezima', total: 2277, maxed: true, current: 2277, max: 2277 },
  },
  'totalLevel.not-chasing': {
    kind: 'totalLevel',
    image: 'anvil-achievement.png',
    facts: { total: 1500 },
  },
};

test('every legacy fixture has a case, and every case a fixture', () => {
  assert.deepEqual(Object.keys(cases).sort(), Object.keys(legacy).sort());
});

// Restyled since the plugin built them (author line, wiki link, fields, thumbnail like the drop
// posts); their own tests below pin the new look. The fixture keeps the old post verbatim.
const RESTYLED = /^(caTier|diary|quest|totalLevel)\.|^pet\.unnamed$/;

// A pet with no name (a duplicate names none) takes the one pet its source drops; the plugin's post had none.
test('an unnamed pet is named from its source', () => {
  const out = buildPluginEmbed('pet', { source: 'General Graardor', kc: 50, dropRate: 1 / 5000, duplicate: true }, { imageFilename: 'anvil-pet.png', random: () => 0 });
  const title = JSON.stringify(out);
  assert.match(title, /Pet general graardor/i);
  const none = JSON.stringify(buildPluginEmbed('pet', { duplicate: true }, { imageFilename: 'anvil-pet.png', random: () => 0 }));
  assert.match(none, /Pet drop!/);
});

for (const [name, c] of Object.entries(cases)) {
  if (RESTYLED.test(name)) continue;
  test(`matches the plugin's own embed: ${name}`, () => {
    const out = buildPluginEmbed(c.kind, c.facts, {
      imageFilename: c.image ?? null,
      random: pick(c.spoon ?? 0),
    });
    assert.ok(out.ok, out.ok ? '' : out.error);
    // Through JSON so an `undefined` key can't hide behind deepEqual.
    const want = legacy[name] as { description: string };
    // Intentional difference: a notable item's lucky line now needs a rate and a count behind it, and
    // this post has no rate (the plugin used to print the line regardless).
    if (name === 'drop.notable-loot-spoon') want.description = want.description.split('\n')[0];
    assert.deepEqual(JSON.parse(JSON.stringify(out.embed)), want);
  });
}

// ── Notable items: source, count, rate and luck agree with each other ───────────────────────────

const fieldsOf = (facts: Record<string, unknown>) => {
  const out = buildPluginEmbed('drop', facts, { random: () => 0 });
  assert.ok(out.ok, out.ok ? '' : out.error);
  return { desc: out.embed.description!, fields: Object.fromEntries((out.embed.fields ?? []).map((f) => [f.name, f.value])) };
};
const vestige = { id: 28281, name: 'Magus vestige', qty: 1, value: 0 };

test('an unlock names its source, rate and count when it has them', () => {
  const { desc, fields } = fieldsOf({
    rsn: 'Zezima', notable: 'unlock', spoon: true, source: 'Duke Sucellus', sourceKind: 'npc',
    kc: 150, kcAbout: true, dropRate: 1 / 720, rateRolls: 3, items: [vestige],
  });
  assert.equal(desc, 'Zezima unlocked Magus vestige from Duke Sucellus!\nSPOONED. 🥄');
  assert.deepEqual(Object.keys(fields), ['Item', 'Drop rate', 'KC (about)', 'Luck']);
  assert.equal(fields['Drop rate'], '`1/720`');
  assert.equal(fields['KC (about)'], '`150`');
  assert.match(fields.Luck, /spooned/);
});

test('a notable loot drop shows its rate, and the plugin count keeps its plain label', () => {
  const { desc, fields } = fieldsOf({
    rsn: 'Zezima', notable: 'loot', spoon: true, source: 'Duke Sucellus', sourceKind: 'npc', kc: 40, dropRate: 1 / 720,
    items: [{ id: 28321, name: 'Eye of the duke', qty: 1, value: 0 }],
  });
  assert.equal(desc, 'Zezima received Eye of the duke from Duke Sucellus!\nSPOONED. 🥄');
  assert.deepEqual(fields, { Item: '`Eye of the duke`', 'Drop rate': '`1/720`', KC: '`40`', Luck: '`Top 5% — spooned`' });
});

test('no lucky line on a notable item without a rate and a count, or when the numbers say otherwise', () => {
  const bare = fieldsOf({ rsn: 'Zezima', notable: 'unlock', spoon: true, items: [vestige] });
  assert.equal(bare.desc, 'Zezima unlocked Magus vestige!');
  assert.deepEqual(Object.keys(bare.fields), ['Item']);
  const noKc = fieldsOf({ rsn: 'Zezima', notable: 'unlock', spoon: true, source: 'Duke Sucellus', sourceKind: 'npc', dropRate: 1 / 720, items: [vestige] });
  assert.equal(noKc.desc, 'Zezima unlocked Magus vestige from Duke Sucellus!');
  assert.deepEqual(Object.keys(noKc.fields), ['Item', 'Drop rate']);
  const noRate = fieldsOf({ rsn: 'Zezima', notable: 'loot', spoon: true, source: 'Duke Sucellus', sourceKind: 'npc', kc: 3, items: [vestige] });
  assert.equal(noRate.desc.includes('\n'), false);
  assert.equal(noRate.fields.Luck, undefined);
  const dry = fieldsOf({ rsn: 'Zezima', notable: 'loot', spoon: true, source: 'Duke Sucellus', sourceKind: 'npc', kc: 3000, dropRate: 1 / 720, rateRolls: 3, items: [vestige] });
  assert.equal(dry.desc.includes('\n'), false);
  assert.match(dry.fields.Luck, /^`Dry/);
  // A guaranteed notable is unchanged: the word, no luck, no line.
  const sure = fieldsOf({ rsn: 'Zezima', notable: 'unlock', guaranteed: true, spoon: true, kc: 5, dropRate: 1 / 720, items: [vestige] });
  assert.equal(sure.desc.includes('\n'), false);
  assert.deepEqual(sure.fields, { Item: '`Magus vestige`', 'Drop rate': '`Guaranteed`', KC: '`5`' });
});

test('luck for an item that takes several hidden rolls', () => {
  // One roll: unchanged. Three rolls at 1/240 each: 150 kills is far luckier than a flat 1/720 says.
  assert.equal(luckLabel(1 / 720, 150), 'Top 19%');
  assert.equal(luckLabel(1 / 720, 150, 3), 'Top 3% — spooned');
  assert.equal(luckLabel(1 / 720, 2, 3), 'Top 1% — spooned'); // cannot have it before the third kill
  assert.equal(luckLabel(1 / 720, 720, 3), null); // typical
  assert.equal(luckLabel(1 / 720, 1700, 3), 'Dry — 97% had it by now');
  // A second Berserker ring at 350 kills: 94% hold one by then, only 76% hold two.
  assert.equal(luckLabel(1 / 128, 350), 'Dry — 94% had it by now');
  assert.equal(luckLabel(1 / 128, 350, 1, 2), null);
  assert.equal(luckLabel(1 / 128, 700, 1, 2), 'Dry — 97% had 2 by now');
  assert.equal(luckLabel(1 / 128, 1, 1, 2), 'Top 1% — spooned'); // two copies cannot land in one kill
});

test('a spoon line is drawn from the pool', () => {
  const out = buildPluginEmbed('drop', { spoon: true, items: [{ name: 'Item', qty: 1, value: 1 }] });
  assert.ok(out.ok);
  const line = out.embed.description!.split('\n')[1];
  assert.ok((SPOON_LINES as readonly string[]).includes(line));
});

test('bad input is refused, never thrown', () => {
  const bad: [unknown, unknown][] = [
    ['nope', {}],
    [undefined, {}],
    ['drop', null],
    ['drop', []],
    ['drop', { items: [] }],
    ['drop', { items: [{ name: 'x', qty: 0, value: 1 }] }],
    ['drop', { items: [{ name: 'x', qty: 1, value: 1 }], dropRate: 2 }],
    ['drop', { items: [{ name: 'x', qty: 1, value: 1 }], notable: 'sometimes' }],
    ['drop', { items: [{ name: 'x', qty: '1', value: 1 }] }],
    ['caTask', { task: 't', tier: 'Legendary' }],
    ['caTier', { tier: 5 }],
    ['quest', { quest: '' }],
    ['level99', { skill: 'Slayer', at99: 1.5, skills: 23 }],
    ['clogSlot', { item: 'x', rsn: 7 }],
    ['pet', { duplicate: 'yes' }],
  ];
  for (const [kind, facts] of bad) {
    const out = buildPluginEmbed(kind, facts);
    assert.equal(out.ok, false, `${String(kind)} ${JSON.stringify(facts)}`);
  }
});

test('luck wording matches the plugin DropLuck thresholds', () => {
  assert.equal(luckLabel(null, 10), null);
  assert.equal(luckLabel(1 / 100, null), null);
  assert.equal(luckLabel(1 / 1000, 54), 'Top 5% — spooned');
  assert.equal(luckLabel(1 / 100, 30), 'Top 26%');
  assert.equal(luckLabel(1 / 100, 69), null); // typical
  assert.equal(luckLabel(1 / 100, 300), 'Dry — 95% had it by now');
  assert.equal(luckLabel(1 / 100_000, 1), 'Top 1% — spooned'); // floors at 1%
});

test('collection-log ranks (ported from the plugin ClogRank)', () => {
  assert.equal(clogRank(99, 1712), null);
  assert.equal(clogRank(100, 1712), 'Bronze');
  assert.equal(clogRank(855, 1712), 'Black');
  assert.equal(clogRank(1524, 1712), 'Dragon');
  assert.equal(clogRank(1525, 1712), 'Gilded');
  assert.equal(clogRank(1800, 2000), 'Gilded');
  assert.equal(clogRank(1600, 0), 'Dragon');
  assert.equal(clogRank(0, 1712), null);
});

// ── `level` (capability 'level-rules') ──────────────────────────────────────────────────────────

test('a level-99 `level` post is exactly the legacy level99 post', () => {
  const out = buildPluginEmbed('level', { rsn: 'Zezima', skill: 'Slayer', level: 99, at99: 12, skills: 23 }, {
    imageFilename: 'anvil-achievement.png',
  });
  assert.ok(out.ok, out.ok ? '' : out.error);
  assert.deepEqual(JSON.parse(JSON.stringify(out.embed)), legacy['level99.slayer']);
});

test('a level below 99 reads in the same voice, with an author line, the skill wiki page and icon', () => {
  const out = buildPluginEmbed('level', { rsn: 'Zezima', skill: 'Slayer', level: 85, at99: 12, skills: 23 }, {
    imageFilename: 'anvil-achievement.png',
  });
  assert.ok(out.ok, out.ok ? '' : out.error);
  assert.deepEqual(JSON.parse(JSON.stringify(out.embed)), {
    author: { name: 'Zezima' },
    title: '⬆️ Level up!',
    description: 'Zezima just reached **level 85 Slayer**!',
    color: 4886745,
    url: 'https://oldschool.runescape.wiki/w/Slayer',
    thumbnail: { url: 'https://anvilosrs.com/img/wiki/Slayer_icon.png?x=2' },
    fields: [{ name: 'Progress', value: '12 of 23 skills at 99', inline: true }],
    image: { url: 'attachment://anvil-achievement.png' },
  });
});

test('a level post with no 99s yet and no rsn drops the progress line', () => {
  const out = buildPluginEmbed('level', { skill: 'Runecraft', level: 50, at99: 0, skills: 23 });
  assert.ok(out.ok);
  assert.equal(out.embed.author, undefined);
  assert.equal(out.embed.fields, undefined);
  assert.equal(out.embed.description, 'A clan member just reached **level 50 Runecraft**!');
});

// ── Restyled achievement posts (diary, quest, CA tier, total level) ─────────────────────────────

const embedOf = (kind: PluginEmbedKind, facts: unknown, image: string | null = null) => {
  const out = buildPluginEmbed(kind, facts, { imageFilename: image });
  assert.ok(out.ok, out.ok ? '' : out.error);
  return JSON.parse(JSON.stringify(out.embed));
};

test('diary: author, area wiki page, Area/Tier fields, diary icon', () => {
  assert.deepEqual(embedOf('diary', { rsn: 'HC Scuff', area: 'Ardougne', tier: 'Easy' }, 'anvil-diary.png'), {
    author: { name: 'HC Scuff' },
    title: '📜 Ardougne Easy diary',
    description: 'HC Scuff completed the **Ardougne Easy** achievement diary.',
    color: 4886745,
    url: 'https://oldschool.runescape.wiki/w/Ardougne_Diary',
    fields: [
      { name: 'Area', value: '`Ardougne`', inline: true },
      { name: 'Tier', value: '`Easy`', inline: true },
    ],
    thumbnail: { url: 'https://anvilosrs.com/img/wiki/Achievement_Diaries_icon.png?x=2' },
    image: { url: 'attachment://anvil-diary.png' },
  });
  // An "&" in the area stays in the page name, not a query string.
  const amp = embedOf('diary', { area: 'Lumbridge & Draynor', tier: 'Elite' });
  assert.equal(amp.url, 'https://oldschool.runescape.wiki/w/Lumbridge_%26_Draynor_Diary');
  assert.equal(amp.author, undefined);
  assert.equal(amp.description, 'A clan member completed the **Lumbridge & Draynor Elite** achievement diary.');
});

test('quest: author, quest wiki page, Difficulty when known, quest cape icon', () => {
  assert.deepEqual(embedOf('quest', { rsn: 'Zezima', quest: 'Dragon Slayer II', difficulty: 'Grandmaster' }), {
    author: { name: 'Zezima' },
    title: '🗺️ Dragon Slayer II',
    description: 'Zezima completed **Dragon Slayer II**.',
    color: 4886745,
    url: 'https://oldschool.runescape.wiki/w/Dragon_Slayer_II',
    fields: [{ name: 'Difficulty', value: '`Grandmaster`', inline: true }],
    thumbnail: { url: 'https://anvilosrs.com/img/item/9813.png' },
  });
  const cook = embedOf('quest', { quest: "Cook's Assistant", difficulty: null });
  assert.equal(cook.url, "https://oldschool.runescape.wiki/w/Cook's_Assistant");
  assert.equal(cook.fields, undefined);
  assert.equal(cook.author, undefined);
  assert.equal(cook.description, "A clan member completed **Cook's Assistant**.");
  assert.equal(embedOf('quest', { quest: 'Romeo & Juliet' }).url, 'https://oldschool.runescape.wiki/w/Romeo_%26_Juliet');
});

test('CA tier: author, the tier\'s CA wiki page, Tier field, CA icon', () => {
  assert.deepEqual(embedOf('caTier', { rsn: 'Zezima', tier: 'Elite' }), {
    author: { name: 'Zezima' },
    title: '🏆 Elite Combat Achievements',
    description: 'Zezima unlocked the **Elite** Combat Achievements tier.',
    color: 4886745,
    url: 'https://oldschool.runescape.wiki/w/Combat_Achievements/Elite',
    fields: [{ name: 'Tier', value: '`Elite`', inline: true }],
    thumbnail: { url: 'https://anvilosrs.com/img/wiki/Combat_Achievements_icon.png?x=2' },
  });
  const anon = embedOf('caTier', { tier: 'Master' });
  assert.equal(anon.author, undefined);
  assert.equal(anon.description, 'A clan member unlocked the **Master** Combat Achievements tier.');
});

test('total level: the legacy wording and fields, plus an author line and the Stats icon', () => {
  const stats = 'https://anvilosrs.com/img/wiki/Stats_icon.png?x=2';
  for (const name of ['totalLevel.milestone', 'totalLevel.maxed', 'totalLevel.not-chasing']) {
    const c = cases[name];
    const want = { ...(legacy[name] as Record<string, unknown>) };
    const rsn = (c.facts as { rsn?: string }).rsn;
    assert.deepEqual(embedOf(c.kind, c.facts, c.image ?? null), {
      ...(rsn ? { author: { name: rsn } } : {}),
      ...want,
      thumbnail: { url: stats },
    }, name);
  }
});

test('bad level facts are refused', () => {
  for (const facts of [
    { skill: 'Slayer', level: 0, at99: 1, skills: 23 },
    { skill: 'Slayer', level: 100, at99: 1, skills: 23 },
    { skill: 'Slayer', level: 50.5, at99: 1, skills: 23 },
    { skill: '', level: 50, at99: 1, skills: 23 },
    { skill: 'Slayer', level: 50, skills: 23 },
  ]) {
    assert.equal(buildPluginEmbed('level', facts).ok, false, JSON.stringify(facts));
  }
});

test('totalLevel accepts `milestone` and renders the same post', () => {
  const out = buildPluginEmbed('totalLevel', { rsn: 'Zezima', total: 1800, milestone: 1800, current: 1803, max: 2277 }, {
    imageFilename: 'anvil-achievement.png',
  });
  assert.ok(out.ok);
  assert.deepEqual(JSON.parse(JSON.stringify(out.embed)), embedOf('totalLevel', cases['totalLevel.milestone'].facts, 'anvil-achievement.png'));
  assert.equal(buildPluginEmbed('totalLevel', { total: 1800, milestone: 'x' }).ok, false);
});

// ── death ──────────────────────────────────────────────────────────────────────────────────────

/** A random() that hands out the given values in order (then repeats the last). */
const seq = (...vals: number[]) => {
  let i = 0;
  return () => vals[Math.min(i++, vals.length - 1)];
};
const deathOf = (facts: unknown, death: unknown, random: () => number) => {
  const r = buildPluginEmbed('death', facts, { random, death: death as never });
  assert.ok(r.ok, !r.ok ? r.error : '');
  return r.embed;
};

test('death: the person\'s message with {name}, a reaction line, red skull post', () => {
  const e = deathOf(
    { rsn: 'Zezima', source: null, sourceKind: null },
    { message: 'RIP {name} ({name})', funLines: [], taunts: ['Sit.'] },
    seq(0.5, 0),
  );
  assert.equal(e.title, '💀 Death');
  assert.equal(e.color, 0xc0392b);
  assert.deepEqual(e.author, { name: 'Zezima' });
  assert.equal(e.description, 'RIP Zezima (Zezima)\nSit.');
  assert.equal(e.fields, undefined);
});

test('death: no message falls back to the default, no clan taunts to the shipped list', () => {
  const e = deathOf({ rsn: 'Zezima' }, { message: '  ', taunts: [] }, seq(0.5, 0));
  assert.equal(e.description, `Zezima just died!\n${DEATH_TAUNT_LINES[0]}`);
  const anon = deathOf({}, {}, seq(0.5, 0));
  assert.equal(anon.author, undefined);
  assert.ok(String(anon.description).startsWith('Someone just died!\n'));
});

test('death: killed by an NPC, a player (PvP), or nobody named', () => {
  const npc = deathOf({ rsn: 'A', source: 'Vorkath', sourceKind: 'npc' }, {}, seq(0.5, 0));
  assert.deepEqual(npc.fields, [{ name: 'Killed by', value: '`Vorkath`', inline: true }]);
  const pvp = deathOf({ rsn: 'A', source: 'Pker99', sourceKind: 'player' }, {}, seq(0.5, 0));
  assert.deepEqual(pvp.fields, [{ name: 'Killed by', value: '`Pker99 (PvP)`', inline: true }]);
  const pvpAlias = deathOf({ rsn: 'A', source: 'Pker99', sourceKind: 'pvp' }, {}, seq(0.5, 0));
  assert.deepEqual(pvpAlias.fields, pvp.fields);
  assert.equal(deathOf({ rsn: 'A', source: null, sourceKind: null }, {}, seq(0.5, 0)).fields, undefined);
  // Death himself is never the killer; a 'fought' guess stays only when it's a boss.
  assert.equal(deathOf({ rsn: 'A', source: 'Death', sourceKind: 'npc' }, {}, seq(0.5, 0)).fields, undefined);
  assert.equal(deathOf({ rsn: 'A', source: 'Jug', sourceKind: 'fought' }, {}, seq(0.5, 0)).fields, undefined);
  const boss = deathOf({ rsn: 'A', source: 'Vorkath', sourceKind: 'fought' }, {}, seq(0.5, 0));
  assert.equal(boss.fields?.[0].name, 'Killed by');
  assert.ok(!String(boss.fields?.[0].value).includes('PvP'));
});

test('death: 1 in 100 reads as a fun line, the clan\'s pool first, else the shipped one', () => {
  const wording = { message: '{name} died', funLines: ['F for {name}', 'Bye {name}'], taunts: ['Sit.'] };
  // Just under the 1% roll → fun; the second draw picks from the pool.
  assert.equal(deathOf({ rsn: 'Zezima' }, wording, seq(FUN_DEATH_CHANCE - 0.0001, 0.99, 0)).description, 'Bye Zezima\nSit.');
  // At the threshold → the person's own message.
  assert.equal(deathOf({ rsn: 'Zezima' }, wording, seq(FUN_DEATH_CHANCE, 0.99, 0)).description, 'Zezima died\nSit.');
  // No clan fun lines → the shipped list.
  const shipped = deathOf({ rsn: 'Zezima' }, { funLines: [], taunts: ['Sit.'] }, seq(0, 0, 0));
  assert.equal(shipped.description, `${FUN_DEATH_MESSAGES[0].replaceAll('{name}', 'Zezima')}\nSit.`);
});

test('death: a pile-on of 3+ players swaps the reaction for a gang line and counts the others', () => {
  const ganged = deathOf({ rsn: 'A', source: 'Pker99', sourceKind: 'player', pile: 4 }, { taunts: ['Sit.'] }, seq(0.5, 0));
  assert.equal(ganged.description, 'A just died!\nGanged by 4 players. 🐺');
  assert.equal(ganged.fields?.[0].value, '`Pker99 (PvP) + 3 others`');
  // Two players: no gang line yet, but the second one is still counted.
  const duo = deathOf({ rsn: 'A', source: 'Pker99', sourceKind: 'player', pile: 2 }, { taunts: ['Sit.'] }, seq(0.5, 0));
  assert.equal(duo.description, 'A just died!\nSit.');
  assert.equal(duo.fields?.[0].value, '`Pker99 (PvP) + 1 other`');
  // Junk counts are clamped, never trusted as-is.
  assert.equal(buildPluginEmbed('death', { pile: 'many' }).ok, false);
});

test('bad death facts are refused', () => {
  assert.equal(buildPluginEmbed('death', 'x').ok, false);
  assert.equal(buildPluginEmbed('death', { source: 5 }).ok, false);
  assert.equal(buildPluginEmbed('death', { sourceKind: 1 }).ok, false);
});
