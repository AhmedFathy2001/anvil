// Fetching the gear calculator's datasets from the OSRS Wiki (Bucket API). Shared by the CLI
// (scripts/build-gear-dataset.ts → src/data/gear*.json, bundled with the app) and by /staff's
// "Refresh from the wiki" button (stored in gear_datasets, no deploy needed). No database here.
//
// Facts only: the formulas live in lib/dps/engine and are written from the wiki's published
// mechanics, not taken from any calculator.

import type { GearItem, Monster } from './engine';
import { REQ_SKILLS, parseLevelUpTable, requirementsByItem, type ReqSkill, type TableEntry } from './requirements';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- raw wiki rows

const WIKI_API = 'https://oldschool.runescape.wiki/api.php';
const USER_AGENT = 'anvil-gear dataset builder (contact: clan admin)';
const PAGE_SIZE = 5000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function bucketQuery(query: string): Promise<Row[]> {
  const body = new URLSearchParams({ action: 'bucket', format: 'json', query });
  const res = await fetch(WIKI_API, {
    method: 'POST',
    headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) throw new Error(`bucket query HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`bucket error: ${json.error}`);
  return json.bucket ?? [];
}

async function fetchAll(bucket: string, fields: string[], label: string, progress?: (msg: string) => void): Promise<Row[]> {
  const selects = fields.map((f) => `"${f}"`).join(',');
  const rows: Row[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await bucketQuery(`bucket("${bucket}").select(${selects}).limit(${PAGE_SIZE}).offset(${offset}).run()`);
    rows.push(...page);
    progress?.(`${label}: ${rows.length} rows`);
    if (page.length < PAGE_SIZE) break;
    await sleep(150);
  }
  return rows;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : v !== '' && v != null && Number.isFinite(Number(v)) ? Number(v) : 0);
const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);

// Variants that are never the one a player fights with. A Deadman VERSION of a page ("#Deadman") is
// one, but an item of its own named "… (Deadman)" is not: the Deadman reward copies (Imbued Zamorak
// cape (Deadman), Voidwaker (Deadman)) are worn on the main game, so they stay.
const DEAD_VARIANT = /uncharged|inactive|broken|degraded|#[^#]*deadman|last man standing|\blms\b|\(beta\)|partially charged|\bempty\b|#0$|#25$|#50$|#75$|locked|\bplaceholder\b|\bnoted\b/i;
// When several live variants remain, the one to keep.
const PREFERRED_VARIANT = /undamaged|#charged|#active|#normal|#new|#full|#100$|#standard/i;

// Items the engine models an effect for — kept even when their raw bonuses are all zero.
const EFFECT_ITEMS = /salve amulet|slayer helmet|black mask|void|crystal (helm|body|legs)|obsidian|berserker necklace|inquisitor|elite void/i;


/** One page's wikitext. */
async function pageText(page: string): Promise<string> {
  const body = new URLSearchParams({ action: 'parse', format: 'json', page, prop: 'wikitext', redirects: '1' });
  const res = await fetch(WIKI_API, { method: 'POST', headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  if (!res.ok) throw new Error(`parse ${page} HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`parse ${page}: ${json.error.info ?? json.error.code}`);
  return json.parse?.wikitext?.['*'] ?? '';
}

/**
 * Every item's wear/wield requirements, from each combat skill's "Level up table" page (no wiki
 * bucket holds them). Sets `rq` (levels) and `rqq` (quests) on the items, in place.
 */
export async function attachRequirements(items: GearItem[], progress?: (msg: string) => void): Promise<number> {
  const entries: TableEntry[] = [];
  for (const skill of REQ_SKILLS) {
    const label = (skill[0].toUpperCase() + skill.slice(1)) as Capitalize<ReqSkill>;
    entries.push(...parseLevelUpTable(skill, await pageText(`${label}/Level_up_table`)));
    progress?.(`requirements: ${skill}, ${entries.length} lines`);
    await sleep(150);
  }
  const found = requirementsByItem(items, entries);
  for (const it of items) {
    delete it.rq;
    delete it.rqq;
    const r = found.get(it.id);
    if (!r) continue;
    it.rq = r.rq;
    if (r.rqq.length) it.rqq = r.rqq;
  }
  return found.size;
}

/**
 * Monsters whose Defence moves during the fight, so the wiki's data has no number and the fetch would
 * drop them: at the middle of the range its page gives.
 * https://oldschool.runescape.wiki/w/Vardorvis (Defence 215 to 145 post-quest, 268 to 181 awakened, 180 to 130 quest)
 */
export const MOVING_DEFENCE: Monster[] = [
  { n: 'Vardorvis', v: 'Awakened', hp: 1400, cb: 1136, lv: [225, 215], mab: 0, d: [215, 65, 85, 580, 580, 580, 580], sz: 2, atk: { sp: 5, mh: [[61, 'melee'], [96, 'axes']], st: ['slash'] } },
  { n: 'Vardorvis', v: 'Post-quest', hp: 700, cb: 784, lv: [180, 215], mab: 0, d: [215, 65, 85, 580, 580, 580, 580], sz: 2, atk: { sp: 5, mh: [[43, 'melee'], [35, 'axes']], st: ['slash'] } },
  { n: 'Vardorvis', v: 'Quest', hp: 500, cb: 572, lv: [155, 180], mab: 0, d: [150, 25, 50, 560, 560, 560, 560], sz: 2, atk: { sp: 5, mh: [[37, 'melee']], st: ['slash'] } },
];

/** The list with the moving-Defence monsters it lacks added, sorted as the dataset is. */
export function withMovingDefence(monsters: Monster[]): Monster[] {
  const add = MOVING_DEFENCE.filter((x) => !monsters.some((m) => m.n === x.n && (m.v ?? '') === (x.v ?? '')));
  return add.length ? [...monsters, ...add].sort((a, b) => a.n.localeCompare(b.n) || (a.v ?? '').localeCompare(b.v ?? '')) : monsters;
}

const ATTACK_FIELDS = ['max_hit', 'attack_style', 'attack_speed', 'poisonous', 'thrall_immune'];

/** How a monster attacks, off its infobox row: "30 (Magic)" → [30, 'magic']. What it doesn't say is left out. */
export function attackFacts(r: Row): Pick<Monster, 'atk' | 'psn' | 'nth'> {
  const list = (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []).map(String);
  const mh = list(r.max_hit)
    .map((x): [number, string] | null => {
      const m = /^\s*(\d+)\s*(?:\(([^)]*)\))?/.exec(x);
      return m ? [Number(m[1]), (m[2] ?? '').trim().toLowerCase()] : null;
    })
    .filter((x): x is [number, string] => !!x);
  const sp = num(r.attack_speed);
  const poison = String(r.poisonous ?? '');
  return {
    ...(sp > 0 && mh.length ? { atk: { sp, mh, st: list(r.attack_style).map((x) => x.toLowerCase()) } } : {}),
    ...(/venom/i.test(poison) ? { psn: 'venom' as const } : /^yes/i.test(poison) ? { psn: 'poison' as const } : {}),
    ...(/^yes/i.test(String(r.thrall_immune ?? '')) ? { nth: 1 as const } : {}),
  };
}

/** Puts the attack facts on monsters already held (matched by page and version, in order), in place. */
export async function attachAttacks(monsters: Monster[], progress?: (msg: string) => void): Promise<number> {
  const rows = await fetchAll('infobox_monster', ['page_name', 'version_anchor', 'hitpoints', 'combat_level', ...ATTACK_FIELDS], 'infobox_monster', progress);
  const key = (n: unknown, v: unknown, hp: number, cb: number) => `${n}#${v ?? ''}#${hp}#${cb}`;
  const by = new Map<string, Row>();
  for (const r of rows) by.set(key(r.page_name, r.version_anchor || '', num(r.hitpoints), num(r.combat_level)), r);
  let n = 0;
  for (const m of monsters) {
    const r = by.get(key(m.n, m.v ?? '', m.hp, m.cb ?? 0));
    if (!r || MOVING_DEFENCE.some((x) => x.n === m.n)) continue;
    delete m.atk;
    delete m.psn;
    delete m.nth;
    Object.assign(m, attackFacts(r));
    if (m.atk) n++;
  }
  return n;
}

export async function fetchGearDataset(progress?: (msg: string) => void): Promise<{ items: GearItem[]; monsters: Monster[] }> {
  const bonusRows = await fetchAll(
    'infobox_bonuses',
    [
      'page_name', 'page_name_sub', 'equipment_slot', 'combat_style', 'weapon_attack_speed', 'weapon_attack_range',
      'stab_attack_bonus', 'slash_attack_bonus', 'crush_attack_bonus', 'magic_attack_bonus', 'range_attack_bonus',
      'strength_bonus', 'ranged_strength_bonus', 'magic_damage_bonus', 'prayer_bonus',
      'stab_defence_bonus', 'slash_defence_bonus', 'crush_defence_bonus', 'magic_defence_bonus', 'range_defence_bonus',
    ],
    'infobox_bonuses',
    progress,
  );
  const itemRows = await fetchAll('infobox_item', ['page_name', 'page_name_sub', 'item_id', 'image'], 'infobox_item', progress);
  const monsterRows = await fetchAll(
    'infobox_monster',
    [
      'page_name', 'page_name_sub', 'version_anchor', 'hitpoints', 'combat_level', 'defence_level', 'magic_level',
      'magic_attack_bonus', 'stab_defence_bonus', 'slash_defence_bonus', 'crush_defence_bonus', 'magic_defence_bonus',
      'light_range_defence_bonus', 'standard_range_defence_bonus', 'heavy_range_defence_bonus', 'range_defence_bonus',
      'attribute', 'size', 'flat_armour', 'elemental_weakness', 'elemental_weakness_percent', 'slayer_category',
      ...ATTACK_FIELDS,
    ],
    'infobox_monster',
    progress,
  );

  // page_name_sub → { id, image }
  const itemInfo = new Map<string, { id: number | null; img: string | null }>();
  for (const r of itemRows) {
    const key = r.page_name_sub || r.page_name;
    const ids = (Array.isArray(r.item_id) ? r.item_id : [r.item_id]).map((v) => parseInt(v, 10)).filter(Number.isInteger);
    const image = first(r.image);
    itemInfo.set(key, {
      id: ids.length ? Math.min(...ids) : null,
      img: typeof image === 'string' ? image.replace(/^File:/, '').replace(/\]\]$/, '').replace(/^\[\[/, '') : null,
    });
  }

  // Group bonus rows per page and pick the variant a player actually uses.
  const byPage = new Map<string, Row[]>();
  for (const r of bonusRows) {
    if (!r.page_name || !r.equipment_slot) continue;
    const list = byPage.get(r.page_name) ?? [];
    list.push(r);
    byPage.set(r.page_name, list);
  }

  const items: GearItem[] = [];
  const seenIds = new Set<number>();
  for (const [page, rows] of byPage) {
    const live = rows.filter((r) => !DEAD_VARIANT.test(r.page_name_sub || ''));
    if (!live.length) continue;
    const pick = live.find((r) => PREFERRED_VARIANT.test(r.page_name_sub || '')) ?? live[0];
    const info = itemInfo.get(pick.page_name_sub || page) ?? itemInfo.get(page) ?? { id: null, img: null };
    if (info.id == null || seenIds.has(info.id)) continue;
    const b = [
      num(pick.stab_attack_bonus),
      num(pick.slash_attack_bonus),
      num(pick.crush_attack_bonus),
      num(pick.magic_attack_bonus),
      num(pick.range_attack_bonus),
      num(pick.strength_bonus),
      num(pick.ranged_strength_bonus),
      num(pick.magic_damage_bonus),
      num(pick.prayer_bonus),
    ];
    const offensive = b.slice(0, 8).some((x) => x > 0);
    // Defence total: no DPS, but a guide's setup still lists the shield that stops dragonfire.
    const df = ['stab_defence_bonus', 'slash_defence_bonus', 'crush_defence_bonus', 'magic_defence_bonus', 'range_defence_bonus'].reduce((a, k) => a + num(pick[k]), 0);
    const slot = String(pick.equipment_slot).toLowerCase().replace(/\s+/g, '');
    // Weapons stay even at zero bonus (a speed and styles still matter) — except the "Unarmed" ones,
    // which are novelty items held in the hand (greegrees, trays, crates) and only clutter a picker.
    // Rings stay at zero too: a ring with no bonuses is a tool, not a costume (Lightbearer, Ring of
    // wealth, Ring of recoil), and a setup wears it.
    const isWeapon = slot === 'weapon' || slot === '2h';
    if (!offensive && df <= 0 && b[8] <= 0 && slot !== 'ring' && !EFFECT_ITEMS.test(page) && (!isWeapon || pick.combat_style === 'Unarmed')) continue;
    seenIds.add(info.id);
    items.push({
      id: info.id,
      n: page,
      s: slot === '2h' ? 'weapon' : slot,
      ...(slot === '2h' ? { h2: 1 } : {}),
      b,
      ...(df ? { df } : {}),
      ...(pick.weapon_attack_speed ? { sp: num(pick.weapon_attack_speed) } : {}),
      ...(pick.combat_style ? { c: String(pick.combat_style) } : {}),
      ...(info.img ? { img: info.img } : {}),
    });
  }
  items.sort((a, b) => a.n.localeCompare(b.n));
  await attachRequirements(items, progress);

  const monsters: Monster[] = [];
  for (const r of monsterRows) {
    const hp = num(r.hitpoints);
    if (!r.page_name || hp <= 0 || r.defence_level == null) continue;
    const attrs = (Array.isArray(r.attribute) ? r.attribute : r.attribute ? [r.attribute] : []).map((a) => String(a).toLowerCase());
    const rangeDef = num(r.range_defence_bonus);
    monsters.push({
      n: r.page_name,
      ...(r.version_anchor ? { v: String(r.version_anchor) } : {}),
      hp,
      cb: num(r.combat_level),
      // [defence level, magic level]
      lv: [num(r.defence_level), num(r.magic_level)],
      mab: num(r.magic_attack_bonus),
      // [stab, slash, crush, magic, light ranged, standard ranged, heavy ranged]
      d: [
        num(r.stab_defence_bonus),
        num(r.slash_defence_bonus),
        num(r.crush_defence_bonus),
        num(r.magic_defence_bonus),
        r.light_range_defence_bonus != null ? num(r.light_range_defence_bonus) : rangeDef,
        r.standard_range_defence_bonus != null ? num(r.standard_range_defence_bonus) : rangeDef,
        r.heavy_range_defence_bonus != null ? num(r.heavy_range_defence_bonus) : rangeDef,
      ],
      ...(attrs.length ? { a: attrs } : {}),
      sz: num(r.size) || 1,
      ...(num(r.flat_armour) ? { fa: num(r.flat_armour) } : {}),
      ...(r.elemental_weakness ? { ew: String(r.elemental_weakness).toLowerCase(), ewp: num(r.elemental_weakness_percent) } : {}),
      ...attackFacts(r),
    });
  }
  monsters.sort((a, b) => a.n.localeCompare(b.n) || (a.v ?? '').localeCompare(b.v ?? ''));

  return { items, monsters: withMovingDefence(monsters) };
}
