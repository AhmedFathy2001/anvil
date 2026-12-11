// Builds the per-event tile-authoring workbook (.xlsx) that the "Download spreadsheet" button
// on the Tiles tab streams down, and parses it back on upload. The round trip is 1:1: download
// the workbook, upload the same file, and nothing changes — the Tiles sheet serializes via the
// same csvTiles cells the importer reads. For drafting elsewhere, upload it to Google Drive and
// open with Google Sheets; when done, upload the .xlsx (or a CSV export of the Tiles tab) back.
//
// Why .xlsx and not just CSV: the workbook carries what a CSV can't — dropdown validation for
// the tricky columns, a full filterable item-name list, the valid skill/boss keys, worked
// examples, and instructions — all of which survive the Google Sheets import. It needs zero
// Google API setup, so it works for every self-host out of the box.
//
// IMPORTANT: only the **Tiles** sheet maps onto tiles on import; the other sheets are helpers
// and are ignored. So examples live on their own sheet, never appended to Tiles, where extra
// rows would become real tiles on a Point Hunt board.
import ExcelJS from 'exceljs';
import type { Event, Tile } from '@/lib/types';
import { TILE_CSV_COLUMNS, tileToCsvCells, parseTileGrid, type ParsedTileCsv } from '@/lib/csvTiles';
import { SKILLS, SKILL_LABELS, BOSSES } from '@/lib/constants';
import { HISCORES_ACTIVITIES } from '@/lib/hiscoresActivities';
import type { MappingItem } from '@/lib/osrsItems';

const GOLD = 'FFC9A24B';
const HEADER_FILL = 'FF2A2118';

const SHEET_TILES = 'Tiles';
const SHEET_KEYS = 'Stat keys';
const SHEET_ITEMS = 'Item list';
const SHEET_EXAMPLES = 'Examples';
const SHEET_HELP = 'How to use';

// How many rows past the existing tiles to pre-wire with dropdowns, so rows the team adds while
// drafting still get the validation helpers. Generous but bounded (importer caps at 1000 tiles).
const VALIDATION_ROWS = 1000;

function styleHeaderRow(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: GOLD } };
  row.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    cell.alignment = { vertical: 'middle' };
  });
}

/** Build the tile-authoring workbook for an event and return it as a Buffer. */
export async function buildTileSpreadsheet(opts: {
  event: Pick<Event, 'name'>;
  tiles: Tile[];
  items: MappingItem[];
}): Promise<Buffer> {
  const { event, tiles, items } = opts;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Anvil';
  wb.created = new Date(0); // deterministic — avoids noisy metadata churn

  // -- Stat keys (dropdown source for trackedStat + a readable reference) --------------------
  const keys = wb.addWorksheet(SHEET_KEYS);
  keys.columns = [
    { header: 'Stat key (paste into trackedStat)', width: 34 },
    { header: 'statType', width: 12 },
    { header: 'Display name', width: 26 },
  ];
  for (const k of SKILLS) keys.addRow([k, 'skill', SKILL_LABELS[k] ?? k]);
  for (const b of BOSSES) keys.addRow([b.key, 'boss', b.label]);
  // The non-boss hiscores counters are just as trackable and far less discoverable, so they're
  // listed here rather than left for someone to guess.
  for (const a of HISCORES_ACTIVITIES) keys.addRow([a.key, 'boss', a.label]);
  const keyCount = SKILLS.length + BOSSES.length + HISCORES_ACTIVITIES.length;
  styleHeaderRow(keys.getRow(1));
  keys.views = [{ state: 'frozen', ySplit: 1 }];
  keys.autoFilter = 'A1:C1';

  // -- Tiles (the only sheet that's imported) -----------------------------------------------
  const ws = wb.addWorksheet(SHEET_TILES);
  ws.columns = TILE_CSV_COLUMNS.map((c) => ({
    header: c,
    width: c === 'label' ? 30 : c === 'description' ? 40 : c === 'items' ? 46 : c === 'targetNpcs' ? 24 : 15,
  }));
  styleHeaderRow(ws.getRow(1));
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  // Bake in the event's current tiles (in board order), so the team edits in place.
  for (const t of tiles) ws.addRow(tileToCsvCells(t));

  // Dropdowns on the fiddly columns. Column letters follow TILE_CSV_COLUMNS order:
  //   C=type  F=optional  H=trackedStat  I=statType  Q=groupMode  R=perKillCap  S=coopCredit
  //   U=mission. exceljs sets validation pre-wire a generous row range; lenient (allowBlank, no
  //   hard error) so pasting still works.
  //
  // The letters were one behind: `revealAt` was inserted at O and the three trailing dropdowns kept
  // their old cells, so "any/all" was offered on `items` and "per-member/per-kill" on `perKillCap`.
  // Harmless enough to go unnoticed — the validation is lenient and imports never read it — but it
  // put the wrong menu on three columns of every sheet the site hands out.
  const listValidation = (formulae: string[]): ExcelJS.DataValidation => ({
    type: 'list',
    allowBlank: true,
    formulae,
    showErrorMessage: false,
  });
  const lastRow = VALIDATION_ROWS + 1;
  for (let r = 2; r <= lastRow; r++) {
    ws.getCell(`C${r}`).dataValidation = listValidation(['"standard,kills,drop,kill,lap,gain,timed,raid,deathless,diary,ca,lms,value,valuetotal"']);
    ws.getCell(`F${r}`).dataValidation = listValidation(['"true,false"']);
    ws.getCell(`I${r}`).dataValidation = listValidation(['"skill,boss"']);
    ws.getCell(`Q${r}`).dataValidation = listValidation(['"any,all"']);
    ws.getCell(`R${r}`).dataValidation = listValidation(['"1"']);
    ws.getCell(`S${r}`).dataValidation = listValidation(['"per-member,per-kill"']);
    ws.getCell(`U${r}`).dataValidation = listValidation(['"true,false"']);
    ws.getCell(`H${r}`).dataValidation = listValidation([`'${SHEET_KEYS}'!$A$2:$A$${keyCount + 1}`]);
  }

  // -- Examples (one worked row per tile kind; copy A:S into the Tiles sheet) ----------------
  const ex = wb.addWorksheet(SHEET_EXAMPLES);
  ex.columns = [...TILE_CSV_COLUMNS.map((c) => ({ header: c, width: c === 'items' ? 46 : 16 })), { header: 'What it does', width: 50 }];
  styleHeaderRow(ex.getRow(1));
  ex.views = [{ state: 'frozen', ySplit: 1 }];
  const example = (cells: Partial<Record<(typeof TILE_CSV_COLUMNS)[number], string | number>>, note: string) => {
    const row = TILE_CSV_COLUMNS.map((c) => cells[c] ?? '');
    ex.addRow([...row, note]);
  };
  example({ label: 'Get a fire cape screenshot', type: 'standard', points: 5, category: 'Misc' },
    'Manual tile — staff approve it by hand. No auto-tracking.');
  example({ label: '10M Mining XP', type: 'standard', points: 10, category: 'Skilling', trackedStat: 'mining', statType: 'skill', statGoal: 10000000 },
    'Skill goal: type stays "standard"; trackedStat + statType=skill + statGoal (XP) drive it.');
  example({ label: '50 GWD boss kills', type: 'kills', points: 8, category: 'GWD', requiredAmount: 50,
      targetNpcs: "General Graardor|Kree'Arra|Commander Zilyana|K'ril Tsutsaroth" },
    'KILLS: monsters in targetNpcs, requiredAmount = kills. All on the hiscores → counted from the hiscores; any monster off them → the plugin counts all of it.');
  example({ label: '50 Zulrah KC', type: 'standard', points: 8, category: 'Zulrah', trackedStat: 'zulrah', statType: 'boss', statGoal: 50 },
    'The same as an explicit hiscores tile (what a download writes): type "standard"; trackedStat + statType=boss + statGoal.');
  example({ label: 'Any Bandos unique', type: 'drop', points: 15, category: 'GWD', requiredAmount: 3, items: 'Bandos chestplate; Bandos tassets; Bandos boots; Bandos hilt' },
    'Drop POOL: requiredAmount set → any listed item counts toward the total (here, any 3).');
  example({ label: 'Full Bandos set', type: 'drop', points: 25, category: 'GWD', items: 'Bandos chestplate:1; Bandos tassets:1; Bandos boots:1' },
    'COLLECTION: no requiredAmount → each item needs its own count; completes when all are met.');
  example({ label: 'A unique from each DT2 boss', type: 'drop', points: 40, category: 'DT2', groupMode: 'all',
      items: 'Eye of the duke:1@Duke/1; Magus vestige:1@Duke/1; Virtus mask:1@Leviathan/1; Venator vestige:1@Leviathan/1' },
    'ONE FROM EACH SOURCE: @Set/1 = any 1 item from that set; groupMode=all = every set must be satisfied.');
  example({ label: 'Any one Barrows set', type: 'drop', points: 20, category: 'Barrows',
      items: "Dharok's helm:1@Dharok; Dharok's greataxe:1@Dharok; Guthan's helm:1@Guthan; Guthan's warspear:1@Guthan" },
    'ANY ONE SET (default): @Set groups are alternatives — complete one in full; pieces never mix.');
  example({ label: '3 unique rolls from Vardorvis', type: 'drop', points: 25, category: 'DT2', requiredAmount: 3, perKillCap: 1,
      items: 'Virtus mask; Virtus robe top; Virtus robe bottom; Chromium ingot; Ultor vestige; Executioner\u2019s axe head' },
    'ROLLS, not items: the boss\u2019s whole unique table + perKillCap=1, so one kill counts once however much it drops.');
  example({ label: '5 CoX raids with 2+ teammates', type: 'kill', points: 30, category: 'Raids', requiredAmount: 5,
      targetNpcs: 'Chambers of Xeric', coopCredit: 'per-kill', coopMinMembers: 3 },
    'SHARED KILLS: per-kill counts one raid once however many members were in it; coopMinMembers=3 means it only counts with 3 of your team there.');
  example({ label: 'Kill 100 cows', type: 'kill', points: 3, category: 'Skilling', requiredAmount: 100, targetNpcs: 'Cow|Cow calf' },
    'An explicit plugin kill tile (what a download writes for one): targetNpcs comma- or pipe-separated; requiredAmount = kills.');
  example({ label: '100 Ardougne laps', type: 'lap', points: 12, category: 'Skilling', requiredAmount: 100,
      targetNpcs: 'Ardougne Rooftop|Prifddinas Agility Course' },
    'Agility laps: course name(s) EXACTLY as the in-game lap counter spells them; requiredAmount = laps. Only laps run during the event count.');
  example({ label: 'Clear Sepulchre floor 5 ten times', type: 'lap', points: 30, category: 'Skilling', requiredAmount: 10,
      targetNpcs: 'Hallowed Sepulchre Floor 5' },
    'Sepulchre: same tile kind. "Hallowed Sepulchre" = any floor (a full 1-5 run ticks it 5x), "Floor N" = that floor, "Grand Hallowed Coffin" = complete runs.');
  example({ label: 'Sub-30 Inferno', type: 'timed', points: 50, category: 'Inferno', timedActivity: 'Inferno', timeThresholdSeconds: 1800 },
    'Timed clear: complete the activity under the cap (1800s = 30:00).');
  example({ label: 'Fast ToB', type: 'raid', points: 30, category: 'Raids', requiredAmount: 1,
      conditions: 'tob trio under 15:30 or tob 5 man under 13:45' },
    'RAID with party sizes: either bar counts. conditions is read like the raid box: "toa 300+ solo under 19:00", "cox cm 5 man", "5 tob hm deathless".');
  example({ label: 'Delve 8 in 7 minutes', type: 'raid', points: 30, category: 'Doom', requiredAmount: 1,
      conditions: 'doom delve 8 under 7:00' },
    'RUN: depth reached in one run, optionally within a time. "doom delve 30", "colosseum wave 12 under 18:00", "inferno under 58:00".');
  example({ label: 'Any Master combat task', type: 'ca', points: 20, category: 'PvM', requiredAmount: 1, targetNpcs: 'Any Master' },
    'Combat Achievement: task names or "Any <Tier>" wildcards, PIPE-separated only (names contain commas).');
  example({ label: 'Kill 3 rival team members', type: 'pvp', points: 15, category: 'Wilderness', requiredAmount: 3, targetNpcs: 'team:other' },
    'PvP kill: "any" = any player, "team:other" = any rival team member, or "rsn:<name>" bounties. Wilderness/PvP worlds only.');

  // -- Item list (full, filterable; copy exact names into the items cell) --------------------
  const il = wb.addWorksheet(SHEET_ITEMS);
  il.columns = [
    { header: 'Item name (use EXACT spelling)', width: 44 },
    { header: 'ID (optional — pin with Name#id)', width: 30 },
  ];
  styleHeaderRow(il.getRow(1));
  il.views = [{ state: 'frozen', ySplit: 1 }];
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name));
  for (const it of sorted) il.addRow([it.name, it.id]);
  il.autoFilter = `A1:B1`;

  // -- How to use ---------------------------------------------------------------------------
  const help = wb.addWorksheet(SHEET_HELP);
  help.columns = [{ header: 'How to use this spreadsheet', width: 110 }];
  styleHeaderRow(help.getRow(1));
  const lines = [
    `Event: ${event.name}`,
    '',
    'WORKFLOW',
    '  Tip: the site\'s Edit tiles page is collaborative (live edits, per-tile locks) — for most drafting you',
    '  can skip this file entirely and build the board together right on the page. This spreadsheet is',
    '  best for seeding a board in bulk or drafting away from the site.',
    '  1. Draft on the "Tiles" tab — either in Excel, or upload to Google Drive and "Open with',
    '     Google Sheets" to work on it together.',
    '  2. When done: Admin → your event → Edit tiles → Upload CSV / Excel — upload this .xlsx directly',
    '     (only the Tiles sheet is read). From Google Sheets, File → Download → .xlsx or a CSV of the',
    '     Tiles tab both work.',
    '  3. Uploading an unchanged file changes nothing — the sheet and the board stay 1:1.',
    '',
    'THE TILES TAB',
    '  • One row per tile. Row order = tile order (row 2 → tile #1, row 3 → tile #2, …).',
    '  • Rows that line up with existing tiles UPDATE them; on Point Hunt / Tile-race boards, extra rows',
    '    beyond the current count CREATE new tiles (before the event starts, up to 1000).',
    '  • A blank label auto-fills as "Tile N".',
    '  • Only the Tiles tab is imported — the other tabs (Examples, Item list, Stat keys) are helpers.',
    '',
    'COLUMNS',
    '  • type — one of standard / drop / kill / lap / timed / raid / diary / ca (dropdown; advanced boards',
    '    can also use lms / value / valuetotal). SKILL & BOSS goals are NOT a type:',
    '    leave type = standard and fill trackedStat + statType + statGoal instead.',
    '  • points — score weight (Point Hunt). category — free-text grouping (e.g. Zulrah, GWD, Skilling).',
    '  • optional — true/false; optional tiles don\'t count toward the total.',
    '  • requiredAmount — drop tiles (items needed), kill tiles (kills needed) OR lap tiles (laps',
    '    needed). Leave blank otherwise.',
    '  • trackedStat — a skill or boss, by NAME or key (e.g. Mining, Zulrah). statType (skill/boss) is',
    '    auto-detected when left blank, so usually you only need trackedStat + statGoal.',
    '  • statGoal / requiredAmount — plain numbers, or shorthand like 10m, 1.5k, 2b.',
    '  • targetNpcs — kill tiles: NPC name(s), COMMA or pipe separated, e.g. Cow, Cow calf.',
    '    lap tiles: agility course name(s) as the in-game lap counter spells them, e.g.',
    '    Ardougne Rooftop | Gnome Stronghold Agility (near-misses are auto-corrected on import).',
    '    Sepulchre tiles use the same column: Hallowed Sepulchre (any floor), Hallowed Sepulchre',
    '    Floor 1..5, or Grand Hallowed Coffin (complete runs). One 1-to-5 run = five floors.',
    '    diary tiles: "<Area> <Tier>" selectors ("Any Elite"). ca tiles: Combat Achievement task',
    '    names or "Any <Tier>" wildcards, PIPE-separated ONLY (task names can contain commas).',
    '    pvp tiles: any (any player), team:other (any rival team member), or rsn:<name> bounty entries.',
    '  • timedActivity / timeThresholdSeconds — timed tiles only; time as mm:ss (30:00), seconds (1800), or 30m.',
    '  • conditions — raid and run tiles: the raids or runs that count, in words. Raids read like the',
    '    raid box: "tob trio under 15:30 or tob 5 man under 13:45", "toa 300+ solo", "cox cm 5 man".',
    '    Runs: "doom delve 8 under 7:00", "colosseum wave 12", "inferno under 58:00". Several are',
    '    joined with "or" or commas, and any one of them counts. type can stay blank (it becomes raid);',
    '    requiredAmount = clears needed (blank = 1). Rules words can\'t say come down as JSON: leave them.',
    '  • revealAt — Showdown boards only (scheduled reveals): when this tile goes live, e.g. 2026-08-01 19:00',
    '    (your local time; stored as UTC). Blank = stays hidden until you set a time. Other boards ignore it.',
    '',
    'THE items CELL (drop / collection tiles)',
    '  • Format: Name:count; Name2:count2  — entries are SEMICOLON-separated, :count is optional (def 1).',
    '  • Use exact in-game item NAMES (resolved to IDs automatically on import — see the "Item list" tab).',
    '    You can also pin an exact id with Name#id (e.g. Pet zilyana#12651) or use a bare id (12651).',
    '  • WITH requiredAmount → a pool (any listed item counts). WITHOUT it → a collection (one of each).',
    '',
    'GOTCHAS',
    '  • Item names must match exactly or the whole import fails (it lists the bad names — just fix them).',
    '  • items uses semicolons; targetNpcs accepts commas or pipes (quote a cell that contains commas).',
    '  • Collection tiles (items WITHOUT requiredAmount) compute their total from the item counts —',
    '    leave requiredAmount blank for them; filling it turns the tile into a pool ("any N of these").',
    '  • Classic N×N bingo grids are a fixed size — extra rows are ignored. Use a Point Hunt board to grow.',
    '  • Before the event starts you can change everything; after it starts label/type/items lock.',
  ];
  for (const l of lines) help.addRow([l]);
  help.getColumn(1).alignment = { wrapText: false };

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

/**
 * Parse an uploaded tile workbook (.xlsx) into the same typed rows the CSV path produces, so
 * the downloaded spreadsheet can be uploaded straight back — no export-to-CSV step. Reads ONLY
 * the "Tiles" sheet (falling back to the first sheet if it was renamed); the helper sheets
 * (Examples, Item list, Stat keys, How to use) are ignored by design.
 */
export async function parseTileWorkbook(data: Buffer): Promise<ParsedTileCsv> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data as unknown as ExcelJS.Buffer);
  } catch {
    return { rows: [], labels: [], error: 'Could not read the file as an Excel workbook (.xlsx).' };
  }
  const ws = wb.getWorksheet(SHEET_TILES) ?? wb.worksheets[0];
  if (!ws) {
    return { rows: [], labels: [], error: 'The workbook has no sheets.' };
  }
  const grid: string[][] = [];
  // includeEmpty:false skips blank rows (e.g. the pre-wired validation rows), matching the CSV
  // parser's blank-line handling; cell.text renders numbers/booleans/formula results as strings.
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cells[col - 1] = cell.text != null ? String(cell.text) : '';
    });
    grid.push(Array.from(cells, (c) => c ?? ''));
  });
  return parseTileGrid(grid);
}
