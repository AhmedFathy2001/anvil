import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activityCsv,
  agoLabel,
  daysSince,
  inactivityCounts,
  joinedMs,
  stampMs,
  matchesInactivity,
  memberActivity,
  namesText,
  parseInactivity,
  rowActivity,
  seenSortKey,
} from '../src/lib/rosterActivity.ts';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

test('last played takes the newest of plugin and hiscores, and says which', () => {
  const a = rowActivity({ id: 1, rsn: 'Main', liveStatsAt: ago(10), statsChangedAt: ago(3) });
  assert.equal(a.lastPlayed.source, 'hiscores');
  assert.equal(daysSince(a.lastPlayed.at, NOW), 3);
  assert.equal(daysSince(a.lastPlugin.at, NOW), 10);

  const b = rowActivity({ id: 2, rsn: 'Main', liveStatsAt: ago(2), statsChangedAt: ago(5), unseenPlayAt: ago(5) });
  assert.equal(b.lastPlayed.source, 'plugin');

  const c = rowActivity({ id: 3, rsn: 'Mobile', unseenPlayAt: ago(1) });
  assert.equal(c.lastPlayed.source, 'hiscores');
  assert.equal(c.lastPlugin.at, null);
});

test('no stamp at all is never seen, for both times', () => {
  const a = rowActivity({ id: 1, rsn: 'Ghost' });
  assert.equal(a.lastPlayed.at, null);
  assert.equal(a.lastPlugin.at, null);
  assert.equal(daysSince(a.lastPlayed.at, NOW), null);
});

test('a person takes the newest across their characters on this roster, with the character', () => {
  const m = memberActivity([
    { id: 1, rsn: 'Main', playerId: 7, liveStatsAt: ago(80) },
    { id: 2, rsn: 'Alt', playerId: 7, statsChangedAt: ago(2) },
    { id: 3, rsn: 'Old alt', playerId: 7, leftAt: ago(1), liveStatsAt: ago(0) },
    { id: 4, rsn: 'Stranger', liveStatsAt: ago(40) },
  ]);
  const main = m.get(1)!;
  assert.equal(main.lastPlayed.rsn, 'Alt');
  assert.equal(daysSince(main.lastPlayed.at, NOW), 2);
  // Plugin time is its own newest, from the main; the departed alt lends nothing.
  assert.equal(main.lastPlugin.rsn, 'Main');
  assert.equal(daysSince(main.lastPlugin.at, NOW), 80);
  assert.equal(m.get(2)!.lastPlayed.rsn, 'Alt');
  // A departed row keeps its own times.
  assert.equal(daysSince(m.get(3)!.lastPlayed.at, NOW), 0);
  // Unclaimed characters are on their own.
  assert.equal(m.get(4)!.lastPlayed.rsn, 'Stranger');
});

test('chips are cumulative and never seen is its own bucket', () => {
  assert.equal(matchesInactivity(3, 'active'), true);
  assert.equal(matchesInactivity(7, 'active'), false);
  assert.equal(matchesInactivity(7, '7'), true);
  assert.equal(matchesInactivity(65, '30'), true);
  assert.equal(matchesInactivity(65, '90'), false);
  assert.equal(matchesInactivity(null, '90'), false);
  assert.equal(matchesInactivity(null, 'never'), true);
  assert.equal(matchesInactivity(null, 'any'), true);
  const c = inactivityCounts([0, 6, 7, 20, 45, 100, null]);
  assert.deepEqual(c, { any: 7, active: 2, '7': 4, '14': 3, '30': 2, '60': 1, '90': 1, never: 1 });
});

test('the URL value is checked, anything else is Anyone', () => {
  assert.equal(parseInactivity('30'), '30');
  assert.equal(parseInactivity('never'), 'never');
  assert.equal(parseInactivity('45'), 'any');
  assert.equal(parseInactivity(null), 'any');
});

test('oldest first leads with never seen, then the longest quiet', () => {
  const ats = [NOW - 5, null, NOW - 500, NOW];
  const sorted = [...ats].sort((a, b) => seenSortKey(a) - seenSortKey(b));
  assert.deepEqual(sorted, [null, NOW - 500, NOW - 5, NOW]);
});

test('labels give exact days', () => {
  assert.equal(agoLabel(0), 'today');
  assert.equal(agoLabel(1), 'yesterday');
  assert.equal(agoLabel(43), '43 days ago');
  assert.equal(agoLabel(400), '400 days ago');
});

test('copy names is one per line', () => {
  assert.equal(namesText([{ rsn: 'A b' }, { rsn: 'C' }]), 'A b\nC');
});

test('csv carries both times, never, source, character and join date', () => {
  const m = memberActivity([
    { id: 1, rsn: 'Main', playerId: 7, liveStatsAt: ago(43) },
    { id: 2, rsn: 'Ghost' },
  ]);
  const csv = activityCsv(
    [
      { rsn: 'Main', rank: 'General', role: 'member', joined: Date.parse(ago(100)), activity: m.get(1)! },
      { rsn: 'Ghost', rank: null, activity: m.get(2)! },
    ],
    NOW,
  );
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^"rsn","rank","role","last_played","days_since_played","played_source"/);
  assert.equal(lines[1], `"Main","General","member","${ago(43).slice(0, 10)}","43","plugin","Main","${ago(43).slice(0, 10)}","43","Main","${ago(100).slice(0, 10)}","100"`);
  assert.equal(lines[2], '"Ghost","","","never","","","","never","","","",""');
});

test('database stamps without a zone are read as UTC', () => {
  assert.equal(stampMs('2026-11-01 10:00:00'), Date.parse('2026-11-01T10:00:00Z'));
  assert.equal(stampMs('2026-11-01T10:00:00.000Z'), Date.parse('2026-11-01T10:00:00Z'));
  assert.equal(stampMs('2026-11-01'), Date.parse('2026-11-01'));
  assert.equal(stampMs('nope'), null);
  assert.equal(stampMs(null), null);
});

test('joined is the earlier of the in-game date and the seat', () => {
  assert.equal(joinedMs('2026-11-20 00:00:00', '2025-03-01'), Date.parse('2025-03-01'));
  assert.equal(joinedMs('2026-11-20 00:00:00', null), Date.parse('2026-11-20T00:00:00Z'));
  assert.equal(joinedMs(null, null), null);
});

test('Discord export: title with count, rank and days per member, names escaped, split under the limit', async () => {
  const { discordText, exportCells } = await import('../src/lib/rosterActivity');
  const now = Date.parse('2026-11-29T12:00:00Z');
  const act = (at: number | null) => ({ lastPlayed: { at, source: at == null ? null : 'hiscores', rsn: null }, lastPlugin: { at: null, source: null, rsn: null } });
  const rows = [
    { rsn: 'Zezima', rank: 'Captain', activity: act(now - 43 * 86_400_000) },
    { rsn: '@everyone', rank: null, activity: act(null) },
  ] as never[];
  const [msg] = discordText('Not played in 30+ days', rows, now);
  assert.equal(msg, '**Not played in 30+ days (2)**\nZezima, Captain, 43 days\n\\@everyone, never seen');
  const many = Array.from({ length: 300 }, (_, i) => ({ rsn: `Player${i}`, rank: 'Recruit', activity: act(now - 40 * 86_400_000) })) as never[];
  const parts = discordText('Roster', many, now);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 1900));
  assert.equal(parts.join('\n').split('\n').length, 301, 'every member once, plus the title');
  const cells = exportCells(rows, now);
  assert.ok(cells[0][3] instanceof Date && cells[0][4] === 43);
  assert.equal(cells[1][3], null);
});
