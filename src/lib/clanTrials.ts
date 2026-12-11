// Trials to join a clan: the clan's own checklist, graded by a staff member who raided with the
// applicant or watched their recording. Pure (no database): the sheet, the paste parser, the grading.
//
// THE SHAPE (Ahmed, 2026-12-10, from a clan's trialist raid sheet):
//   - A sheet has raids (CoX, ToB, ...), each with rooms, each with items. Plus general standards
//     that apply to every raid.
//   - An item may be tagged for a role ("Prep", "Chin", "TG", "If on role"): it only counts when the
//     applicant was on that role. Or "Bonus": nice to have, never needed.
//   - Each raid is Required or Optional, staff's choice: an applicant does every required raid and
//     picks any optional ones.
//   - Per raid, the applicant either raids with staff or sends a recording. Nothing here is checked
//     automatically: a staff member marks each item.

export const TRIAL_SHEET_KEY = 'trial_sheet';
export const MAX_RAIDS = 8;
export const MAX_SECTIONS = 40;
export const MAX_ITEMS = 40;
export const MAX_TEXT = 300;
export const MAX_LINKS = 6;

export interface TrialItem {
  id: string;
  text: string;
  /** null: always counts. 'bonus': never needed. Anything else: the role it applies to. */
  tag: string | null;
}

export interface TrialSection {
  id: string;
  name: string;
  items: TrialItem[];
}

export interface TrialRaid {
  id: string;
  name: string;
  required: boolean;
  sections: TrialSection[];
}

export interface TrialSheet {
  on: boolean;
  title: string;
  /** Shown to applicants above the sheet: how to book a trial raid, what to record. */
  intro: string;
  /** Apply to every raid ("General standards"). */
  general: TrialItem[];
  raids: TrialRaid[];
}

/**
 * Who may read a clan's trial sheet (api/clans/[slug]/trial GET, app/clans/trial/[slug]), held to the
 * same bar as starting one (the POST): a clan hidden by the platform, or one the person may not
 * address at all (members-only, no tie to it: lib/clanAddress), is answered as if it did not exist; a
 * person banned from the clan is told it takes no trials. A public clan's sheet stays readable to
 * anyone, signed in or not: the recruiting box links visitors to it.
 */
export type TrialGate = 'hidden' | 'closed' | 'open';

export function trialGate(opts: { platformHidden: boolean; mayAddress: boolean; banned: boolean }): TrialGate {
  if (opts.platformHidden || !opts.mayAddress) return 'hidden';
  if (opts.banned) return 'closed';
  return 'open';
}

export const EMPTY_SHEET: TrialSheet = { on: false, title: 'Trial', intro: '', general: [], raids: [] };

export type Grade = 'done' | 'missed' | 'na';
export type Way = 'staff' | 'recording';

/** What the applicant chose for one raid. */
export interface RaidEntry {
  way: Way;
  links: string[];
}

// ── Cleaning ────────────────────────────────────────────────────────────────────────────────────

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const id = (v: unknown, fallback: string) => {
  const s = typeof v === 'string' ? v.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) : '';
  return s || fallback;
};

function cleanTag(v: unknown): string | null {
  const t = str(v, 30);
  if (!t) return null;
  return /^bonus$/i.test(t) ? 'bonus' : t;
}

function cleanItems(raw: unknown, prefix: string, used: Set<string>): TrialItem[] {
  return (Array.isArray(raw) ? raw : [])
    .map((x, i) => {
      const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
      const text = str(o.text, MAX_TEXT);
      if (!text) return null;
      let itemId = id(o.id, `${prefix}${i}`);
      while (used.has(itemId)) itemId += 'x';
      used.add(itemId);
      return { id: itemId, text, tag: cleanTag(o.tag) };
    })
    .filter((x): x is TrialItem => !!x)
    .slice(0, MAX_ITEMS);
}

/** A sheet from anything (a staff save, the stored setting). Ids are kept, so grades survive edits. */
export function cleanSheet(raw: unknown): TrialSheet {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const used = new Set<string>();
  const raids: TrialRaid[] = (Array.isArray(o.raids) ? o.raids : [])
    .map((r, ri) => {
      const ro = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
      const name = str(ro.name, 80);
      if (!name) return null;
      const sections = (Array.isArray(ro.sections) ? ro.sections : [])
        .map((s, si) => {
          const so = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
          const items = cleanItems(so.items, `r${ri}s${si}i`, used);
          return items.length ? { id: id(so.id, `r${ri}s${si}`), name: str(so.name, 80) || 'Checklist', items } : null;
        })
        .filter((x): x is TrialSection => !!x)
        .slice(0, MAX_SECTIONS);
      return sections.length ? { id: id(ro.id, `r${ri}`), name, required: ro.required !== false, sections } : null;
    })
    .filter((x): x is TrialRaid => !!x)
    .slice(0, MAX_RAIDS);
  return {
    on: o.on === true && raids.length > 0,
    title: str(o.title, 80) || 'Trial',
    intro: typeof o.intro === 'string' ? o.intro.trim().slice(0, 1500) : '',
    general: cleanItems(o.general, 'g', used),
    raids,
  };
}

export function parseSheetSetting(raw: string | null | undefined): TrialSheet {
  try {
    return cleanSheet(JSON.parse(raw ?? ''));
  } catch {
    return EMPTY_SHEET;
  }
}

// ── Reading a pasted sheet ───────────────────────────────────────────────────────────────────────

/** Lines that are table headers, legends or dividers in a pasted sheet, never content. */
const NOISE = /^(\/\/+|room|boss|boss \/ phase|phase|trialist checklist|checklist|role\s+only if.*|bonus\s+nice to have.*|-+|=+)$/i;
const GENERAL = /^general( standards)?$/i;

/**
 * A tag at the end of a line, after two or more spaces (or a tab): "Run Ice Demons ...  Prep".
 * Returns [text, tag].
 */
function splitTag(line: string): [string, string | null] {
  const m = line.match(/^(.*?\S)(?:\s{2,}|\t+)([A-Za-z][A-Za-z ]{0,20})$/);
  if (!m) return [line, null];
  const tag = m[2].trim();
  return [m[1].trim(), /^if on role$/i.test(tag) ? 'Role' : /^bonus$/i.test(tag) ? 'bonus' : tag];
}

/**
 * Turn a pasted checklist into a sheet. Two forms:
 *   - Marked: "# Raid", "## Room", "- item" (and "[Bonus]" / "[Prep]" at the end of an item).
 *   - As copied from a doc: a raid is a line followed by a "Room"/"Boss" header row, or a line that
 *     names a raid it knows; a room is a short line (a few words, no tag) followed by items.
 * Staff check and fix the result in the editor before saving, so this guesses and never fails.
 */
export function parsePastedSheet(text: string, knownRaids: string[] = DEFAULT_RAIDS): TrialSheet {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/ /g, ' ').replace(/\s+$/, ''))
    .filter((l) => l.trim());
  const marked = lines.some((l) => /^#{1,2}\s/.test(l.trim()));
  const raids: { name: string; sections: { name: string; items: { text: string; tag: string | null }[] }[] }[] = [];
  const general: { text: string; tag: string | null }[] = [];
  // Kept in an object: the helpers below change it, and a plain `let` would be narrowed past that.
  const st: { mode: 'none' | 'general' | 'raid' } = { mode: 'none' };
  let raid: (typeof raids)[number] | null = null;
  let section: (typeof raids)[number]['sections'][number] | null = null;
  const known = new Set(knownRaids.map((r) => r.toLowerCase()));

  const startRaid = (name: string) => {
    raid = { name, sections: [] };
    raids.push(raid);
    section = null;
    st.mode = 'raid';
  };
  const addItem = (t: string, tag: string | null) => {
    if (st.mode === 'general' || st.mode === 'none') {
      general.push({ text: t, tag });
      st.mode = st.mode === 'none' ? 'general' : st.mode;
      return;
    }
    if (!section) {
      section = { name: 'Checklist', items: [] };
      raid!.sections.push(section);
    }
    section.items.push({ text: t, tag });
  };

  // A raid starts at line j: a name it knows, or a line followed by a header row ("Room", "Boss / Phase").
  const raidAt = (j: number) => {
    const l = lines[j];
    if (l == null || /\s{2,}|\t/.test(l.trim()) || l.trim().split(/\s+/).length > 6) return false;
    return known.has(l.trim().toLowerCase()) || /^(room|boss|boss \/ phase)$/i.test((lines[j + 1] ?? '').trim());
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (marked) {
      if (/^##\s/.test(raw)) {
        const name = raw.replace(/^##\s+/, '');
        if (st.mode !== 'raid') continue;
        section = { name, items: [] };
        raid!.sections.push(section);
      } else if (/^#\s/.test(raw)) {
        const name = raw.replace(/^#\s+/, '');
        if (GENERAL.test(name)) {
          st.mode = 'general';
          raid = null;
        } else startRaid(name);
      } else {
        const body = raw.replace(/^[-*•]\s*/, '');
        const m = body.match(/^(.*?)\s*\[([^\]]{1,20})\]$/);
        addItem(m ? m[1] : body, m ? (/^bonus$/i.test(m[2]) ? 'bonus' : m[2]) : null);
      }
      continue;
    }
    if (NOISE.test(raw)) continue;
    if (GENERAL.test(raw)) {
      st.mode = 'general';
      raid = null;
      continue;
    }
    const next = (lines[i + 1] ?? '').trim();
    if (raidAt(i)) {
      // The sheet's title line names every raid ("Chambers of Xeric · Theatre of Blood · ..."): skip.
      if (/[·|,]/.test(raw) && !known.has(raw.toLowerCase())) continue;
      startRaid(raw);
      continue;
    }
    // The sheet's own title lines, before anything else: "Trialist Raid Checklist", "CoX · ToB · ...".
    if (st.mode === 'none' && (i === 0 || /\s[·|]\s/.test(raw)) && !/\s{2,}|\t/.test(lines[i])) continue;
    const [t, tag] = splitTag(lines[i].trim());
    // A room: a short line with no tag, in a raid, followed by something. Never straight after a room
    // name (a room has at least one item), so "Crabs" then "Complete 55-second crabs" reads right.
    const words = t.split(/\s+/).length;
    const afterRoom = !!section && (section as { items: unknown[] }).items.length === 0;
    if (st.mode === 'raid' && !tag && !afterRoom && words <= 3 && !/[.:;!?]$/.test(t) && next && !NOISE.test(next) && !raidAt(i + 1) && !/^\d/.test(t)) {
      section = { name: t, items: [] };
      raid!.sections.push(section);
      continue;
    }
    addItem(t, tag);
  }

  return cleanSheet({
    on: false,
    title: 'Trial',
    intro: '',
    general: general.map((g, i) => ({ id: `g${i}`, ...g })),
    raids: (raids as { name: string; sections: { name: string; items: { text: string; tag: string | null }[] }[] }[])
      .filter((r) => r.sections.some((s) => s.items.length))
      .map((r, ri) => ({
        id: `r${ri}`,
        name: r.name,
        required: true,
        sections: r.sections
          .filter((s) => s.items.length)
          .map((s, si) => ({ id: `r${ri}s${si}`, name: s.name, items: s.items.map((it, ii) => ({ id: `r${ri}s${si}i${ii}`, ...it })) })),
      })),
  });
}

export const DEFAULT_RAIDS = ['Chambers of Xeric', 'Theatre of Blood', 'Tombs of Amascut', 'The Fractured Archive', 'CoX', 'ToB', 'ToA', 'CM', 'HMT', 'Expert ToA'];

// ── An applicant's entry ─────────────────────────────────────────────────────────────────────────

export function cleanLink(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (s.length > 400) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** The raids an applicant chose, kept to the sheet: every required raid is in, optional ones only if picked. */
export function cleanEntries(raw: unknown, sheet: TrialSheet): Record<string, RaidEntry> {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Record<string, RaidEntry> = {};
  for (const r of sheet.raids) {
    const e = (o[r.id] && typeof o[r.id] === 'object' ? o[r.id] : null) as Record<string, unknown> | null;
    if (!e && !r.required) continue;
    const links = (Array.isArray(e?.links) ? e!.links : []).map(cleanLink).filter((x): x is string => !!x).slice(0, MAX_LINKS);
    out[r.id] = { way: e?.way === 'recording' ? 'recording' : 'staff', links: [...new Set(links)] };
  }
  return out;
}

/** What's still needed before the applicant can send it in, in words. Empty: ready. */
export function entryProblems(entries: Record<string, RaidEntry>, sheet: TrialSheet): string[] {
  const out: string[] = [];
  if (!Object.keys(entries).length) out.push('Pick at least one raid.');
  for (const r of sheet.raids) {
    const e = entries[r.id];
    if (!e) continue;
    if (e.way === 'recording' && !e.links.length) out.push(`Add a recording link for ${r.name}.`);
  }
  return out;
}

// ── Grading ──────────────────────────────────────────────────────────────────────────────────────

export interface TrialTally {
  /** Items that must be done: done / of. */
  done: number;
  of: number;
  missed: number;
  /** Not graded yet. */
  open: number;
  bonus: number;
  /** Every needed item is done (role items may be "not their role"). */
  passes: boolean;
}

/** Items that count for this applicant: general standards plus every raid they're doing. */
export function itemsFor(sheet: TrialSheet, entries: Record<string, RaidEntry>): TrialItem[] {
  const raids = sheet.raids.filter((r) => entries[r.id]);
  return [...(raids.length ? sheet.general : []), ...raids.flatMap((r) => r.sections.flatMap((s) => s.items))];
}

export function tally(sheet: TrialSheet, entries: Record<string, RaidEntry>, grades: Record<string, Grade>): TrialTally {
  const t: TrialTally = { done: 0, of: 0, missed: 0, open: 0, bonus: 0, passes: false };
  for (const it of itemsFor(sheet, entries)) {
    const g = grades[it.id];
    if (it.tag === 'bonus') {
      if (g === 'done') t.bonus += 1;
      continue;
    }
    // A role item marked "not their role" drops out; an untagged one can't.
    if (g === 'na' && it.tag) continue;
    t.of += 1;
    if (g === 'done') t.done += 1;
    else if (g === 'missed') t.missed += 1;
    else t.open += 1;
  }
  t.passes = t.of > 0 && t.done === t.of;
  return t;
}

export function cleanGrades(raw: unknown, sheet: TrialSheet): Record<string, Grade> {
  const ids = new Set([...sheet.general, ...sheet.raids.flatMap((r) => r.sections.flatMap((s) => s.items))].map((i) => i.id));
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Record<string, Grade> = {};
  for (const [k, v] of Object.entries(o)) if (ids.has(k) && (v === 'done' || v === 'missed' || v === 'na')) out[k] = v;
  return out;
}
