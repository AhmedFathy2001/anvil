/**
 * What one worn or held item counts for in a gear budget ("ToA 500 under 50m"), for lib/gearRules
 * gearValue and the kit list (lib/competeKit).
 *
 * An item with a market price counts that price. An item with none was a loophole: kitting an
 * ornament onto a weapon, or charging it, makes the game's copy untradeable, and an untradeable
 * item used to count nothing. So an item with no price that is a form of a tradeable item counts
 * as that item, plus its kit when the kit is known and has a price:
 *
 *   - form:    the same item under another id (charged / uncharged, inactive, a Deadman copy):
 *              lib/itemVariants groups, which already keep apart the ids that mean different items
 *              (its apart() and shared collection-log names). Charges themselves aren't counted.
 *   - kitted:  a cosmetic form of a base item (lib/itemFamilies: same slot and bonuses, an (or) /
 *              (g) / (t) tag or a word in front), priced as the base plus its kit. The kit is found
 *              by name: KIT_RULES below for the ones named unlike the item, else "<base> ornament
 *              kit" and the short forms the game uses ("Torture ornament kit"). Not found, or the kit
 *              itself untradeable: the base alone, said as "kit not counted".
 *   - made:    an untradeable item made from tradeable ones (KIT_RULES `base` and `kits`: Avernic
 *              defender from its hilt, Infernal axe from a Dragon axe and a Smouldering stone).
 *   - upgrade: an imbued or fortified copy (lib/itemFamilies upgradeOf): the plain item; the
 *              upgrade itself is not counted.
 *
 * Anything else with no price counts 0 and the kit list says "no market price".
 *
 * This is ONLY the value. The `untradeable` gear rule still reads the item's own market price
 * (GearLookup.price): a kitted or charged copy is untradeable in game, and a tile that allows only
 * untradeable gear means the items as the game has them.
 *
 * Pure: the item data and prices come in, so tests need no database.
 */

export type WorthHow = 'market' | 'form' | 'kit' | 'noKit' | 'made' | 'upgrade' | 'custom' | 'none';

/** 'custom' is a clan's own price (lib/gearPrices), over any other. */
export interface ItemWorth {
  /** What the item counts for, gp. */
  gp: number;
  how: WorthHow;
  /** The item it was priced as (form, kit, upgrade). */
  baseId?: number;
  /** The kits added on top, each priced. */
  kitIds?: number[];
  /** A price came from the day of the run, not the prices saved when the tile opened. */
  live?: boolean;
}

/** How an item with no price of its own is priced. */
export interface WorthRoute {
  kind: 'form' | 'kitted' | 'made' | 'upgrade';
  /** Candidate ids of the base item: a form takes the cheapest priced one, the rest the first that has a worth. */
  base: number[];
  /** Each kit or part: candidate ids, the first priced one counts. */
  kits: number[][];
  /** False when the item has a kit that couldn't be named. */
  kitKnown: boolean;
}

/** Prices for the worth: the market price of an id, and whether it is from the day of the run. */
export interface WorthPrices {
  price(id: number): number | undefined;
  live?(id: number): boolean;
}

/**
 * Kits named unlike the item they go on, and untradeables made from tradeables. Matched on the
 * wiki's item name, lower case. `base` names the item it is priced on when that isn't its cosmetic
 * family's base (or when it has none); `kits` are added on top.
 */
export const KIT_RULES: { re: RegExp; kits: (m: RegExpExecArray) => string[]; base?: (m: RegExpExecArray) => string[] }[] = [
  { re: /^holy (scythe of vitur|sanguinesti staff|ghrazi rapier)$/, kits: () => ['holy ornament kit'] },
  { re: /^sanguine scythe of vitur$/, kits: () => ['sanguine ornament kit'] },
  { re: /^sanguine torva (full helm|platebody|platelegs)$/, kits: () => ['sanguine dust'] },
  { re: /^twisted ancestral (hat|robe top|robe bottom)$/, kits: () => ['twisted ancestral colour kit'] },
  { re: /^(volcanic|frozen) abyssal whip$/, kits: (m) => [`${m[1]} whip mix`] },
  { re: /^(dark|light) infinity (hat|top|bottoms)$/, kits: (m) => [`${m[1]} infinity colour kit`] },
  { re: /^(volatile|eldritch|harmonised) nightmare staff$/, kits: (m) => [`${m[1]} orb`] },
  { re: /^dragon (platelegs|plateskirt) \(g\)$/, kits: () => ['dragon legs/skirt ornament kit'] },
  // Before the Trailblazer rule: the plain (or) pickaxe is Zalcano's.
  { re: /^dragon pickaxe \(or\)$/, kits: () => ['zalcano shard'] },
  { re: /^dragon pickaxe \(upgraded\)$/, kits: () => ['dragon pickaxe upgrade kit'], base: () => ['dragon pickaxe'] },
  { re: /^(dragon|infernal) (axe|harpoon|pickaxe) \(or\)( \(trailblazer\))?$/, kits: () => ['trailblazer tool ornament kit'] },
  { re: /^(mystic )?(lava|steam) (battlestaff|staff) \(or\)$/, kits: (m) => [`${m[2]} staff upgrade kit`] },
  { re: /^(malediction|odium) ward \(or\)$/, kits: () => ['ward upgrade kit'] },
  { re: /^granite maul \(ornate handle\)$/, kits: () => ['ornate maul handle'], base: () => ['granite maul'] },
  { re: /^trident of the seas \(e\)$/, kits: () => ['kraken tentacle'], base: () => ['trident of the seas (full)', 'uncharged trident'] },
  { re: /^rune scimitar \((guthix|saradomin|zamorak)\)$/, kits: (m) => [`rune scimitar ornament kit (${m[1]})`] },
  { re: /^osmumten's fang \(or\)$/, kits: () => ['cursed phalanx'] },
  { re: /^echo (ahrim's|virtus) /, kits: (m) => [`echo ${m[1]} ornament kit`] },
  { re: /^echo venator bow$/, kits: () => ['echo venator bow ornament kit'] },
  { re: /^blazing blowpipe$/, kits: () => ['trailblazer reloaded blowpipe ornament kit'], base: () => ['toxic blowpipe (empty)', 'toxic blowpipe'] },
  { re: /^amulet of blood fury$/, kits: () => ['blood shard'], base: () => ['amulet of fury'] },
  { re: /^neitiznot faceguard$/, kits: () => ['basilisk jaw'], base: () => ['helm of neitiznot'] },
  { re: /^infernal (axe|pickaxe|harpoon)$/, kits: () => ['smouldering stone'], base: (m) => [`dragon ${m[1]}`] },
  { re: /^avernic defender$/, kits: () => ['avernic defender hilt'], base: () => [] },
  { re: /^ferocious gloves$/, kits: () => ['hydra leather'], base: () => [] },
  { re: /^elidinis' ward \(f\)$/, kits: () => ["arcane prayer scroll"], base: () => ["elidinis' ward"] },
];

/** The item data a route is built from (server: lib/gearWorthData). */
export interface RouteData {
  /** The wiki's name of a gear item, or undefined. */
  gearName(id: number): string | undefined;
  /** The name an id goes by on the market (any item), for matching forms. */
  nameOf(id: number): string | undefined;
  /** Every id under a name, lower case. */
  idsByName(name: string): number[];
  /** The item's other ids (lib/itemVariants withItemVariants, itself left out). */
  forms(id: number): number[];
  /** The base of the item's cosmetic family, or null when it is the base or has none. */
  familyBase(id: number): number | null;
  /** The plain item an imbued / fortified one is made from, or null. */
  upgradeBase(id: number): number | null;
}

const TAG_RE = /^(.*?)\s*\(([^()]{1,24})\)$/;
/** Tags an ornament kit puts on an item, whose kit is "<item> ornament kit" or a short form of it. */
const ORNAMENT_TAGS = new Set(['or', 'g', 't']);
/** Tags a copy of one item carries that don't make it another item. */
const FORM_TAG = /\s*\((uncharged|charged|inactive|empty|deadman|u|l)\)/gi;

/** A name with the tags that only mark a form of one item taken off. */
export function formKey(name: string): string {
  return name.toLowerCase().replace(FORM_TAG, '').replace(/\s+/g, ' ').trim();
}

/** The short kit names the game uses for "<base> ornament kit" ("Torture ornament kit", "Occult ornament kit"). */
export function kitNamesFor(base: string): string[] {
  const b = base.toLowerCase().trim();
  const words = b.split(/\s+/);
  const out = [`${b} ornament kit`];
  const of = /^(amulet|necklace|ring|bracelet) of (.+)$/.exec(b);
  if (of) out.push(`${of[2]} ornament kit`);
  if (words.length > 1) out.push(`${words[0]} ornament kit`);
  return [...new Set(out)];
}

/** How an item with no price is priced, or null when it is no form of anything (stays 0). */
export function routeFor(id: number, d: RouteData): WorthRoute | null {
  const name = d.gearName(id)?.toLowerCase().trim();
  const ids = (names: string[]) => names.flatMap((n) => d.idsByName(n)).filter((x) => x !== id);
  const withForms = (list: number[]) => [...new Set(list.flatMap((x) => [x, ...d.forms(x)]))].filter((x) => x !== id);
  const fam = d.familyBase(id);
  if (name) {
    // Matched without the tags that only mark a copy: a Deadman or locked copy takes its item's kit.
    const key = formKey(name);
    for (const rule of KIT_RULES) {
      const m = rule.re.exec(key);
      if (!m) continue;
      const base = rule.base ? withForms(ids(rule.base(m))) : withForms(fam != null ? [fam] : sameForms(id, name, d));
      return { kind: rule.base ? 'made' : 'kitted', base, kits: rule.kits(m).map((k) => ids([k])), kitKnown: true };
    }
  }
  if (fam != null) {
    const baseName = d.gearName(fam) ?? d.nameOf(fam) ?? '';
    // A tag that only marks a copy ("(l)", "(deadman)") has no kit; an ornament tag (or) / (g) / (t)
    // is looked up by name. Any other tag or word in front (heraldic, (cr), recolours): not known.
    const formOnly = !!name && formKey(name) === formKey(baseName);
    const tag = name ? TAG_RE.exec(name)?.[2]?.trim() : undefined;
    const kits = formOnly || !tag || !ORNAMENT_TAGS.has(tag) ? [] : kitNamesFor(baseName).map((k) => ids([k])).filter((c) => c.length > 0);
    return { kind: 'kitted', base: withForms([fam]), kits: kits.slice(0, 1), kitKnown: formOnly || kits.length > 0 };
  }
  const up = d.upgradeBase(id);
  if (up != null) return { kind: 'upgrade', base: withForms([up]), kits: [], kitKnown: false };
  const forms = name ? sameForms(id, name, d) : d.forms(id);
  // "<name> (u)": the uncharged copy some weapons sell as (Webweaver bow (u)).
  const u = name ? ids([`${name} (u)`]) : [];
  const base = [...new Set([...forms, ...u])];
  return base.length ? { kind: 'form', base, kits: [], kitKnown: true } : null;
}

/** The item's other ids whose market name is the same item (a charged / uncharged copy), not a namesake. */
function sameForms(id: number, name: string, d: RouteData): number[] {
  const key = formKey(name);
  return d.forms(id).filter((x) => {
    const n = d.nameOf(x);
    return !n || formKey(n) === key;
  });
}

/** What each id counts for, through its route; routes are looked up once each. */
export function makeWorth(p: WorthPrices, route: (id: number) => WorthRoute | null): (id: number) => ItemWorth {
  const memo = new Map<number, ItemWorth>();
  const market = (id: number): ItemWorth | null => {
    const gp = p.price(id);
    return gp != null && gp > 0 ? { gp, how: 'market', ...(p.live?.(id) ? { live: true } : {}) } : null;
  };
  const worth = (id: number, depth: number): ItemWorth => {
    const hit = memo.get(id);
    if (hit) return hit;
    const own = market(id);
    if (own) return own;
    const r = depth < 4 ? route(id) : null;
    let out: ItemWorth = { gp: 0, how: 'none' };
    if (r) {
      let base: { id: number; w: ItemWorth } | null = null;
      if (r.kind === 'form') {
        for (const b of r.base) {
          const w = market(b);
          if (w && (!base || w.gp < base.w.gp)) base = { id: b, w };
        }
      } else {
        for (const b of r.base) {
          const w = worth(b, depth + 1);
          if (w.gp > 0) {
            base = { id: b, w };
            break;
          }
        }
      }
      const kits: { id: number; w: ItemWorth }[] = [];
      let missing = !r.kitKnown;
      for (const cands of r.kits) {
        const k = cands.map((c) => ({ id: c, w: market(c) })).find((x) => x.w);
        if (k?.w) kits.push({ id: k.id, w: k.w });
        else missing = true;
      }
      const gp = (base?.w.gp ?? 0) + kits.reduce((a, k) => a + k.w.gp, 0);
      // A kitted copy of an item with no worth stays 0: only something made from tradeables counts its parts alone.
      if (gp > 0 && (base || r.kind === 'made')) {
        const how: WorthHow = r.kind === 'form' ? 'form' : r.kind === 'upgrade' ? 'upgrade' : missing ? 'noKit' : r.kind === 'made' ? 'made' : r.kits.length ? 'kit' : 'form';
        const live = !!base?.w.live || kits.some((k) => k.w.live);
        out = { gp, how, ...(base ? { baseId: base.id } : {}), ...(kits.length ? { kitIds: kits.map((k) => k.id) } : {}), ...(live ? { live: true } : {}) };
      }
    }
    memo.set(id, out);
    return out;
  };
  return (id) => worth(id, 0);
}

/**
 * The kit list's notes for one item, plain ("priced as Abyssal whip plus Volcanic whip mix"), or
 * none for an item at its own price.
 */
export function worthNotes(w: ItemWorth, name: (id: number) => string, opts: { live?: boolean } = {}): string[] {
  const out: string[] = [];
  const base = w.baseId != null ? name(w.baseId) : null;
  const kits = (w.kitIds ?? []).map(name);
  const plus = kits.length ? ` plus ${kits.join(' and ')}` : '';
  if (w.how === 'none') out.push('no market price');
  else if (w.how === 'custom') out.push('clan price');
  else if (w.how === 'form' && base) out.push(`priced as ${base}`);
  else if (w.how === 'kit' || w.how === 'made') out.push(base ? `priced as ${base}${plus}` : `priced as ${kits.join(' and ')}`);
  else if (w.how === 'noKit') out.push(base ? `priced as ${base}${plus}, kit not counted` : `priced as ${kits.join(' and ')}, the rest not counted`);
  else if (w.how === 'upgrade' && base) out.push(`priced as ${base}, upgrade not counted`);
  // Off where the whole list is at today's prices and says so once.
  if (w.live && opts.live !== false) out.push('priced on the day of the run');
  return out;
}
