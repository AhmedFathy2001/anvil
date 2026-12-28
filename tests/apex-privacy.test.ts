// What the public apex may say about a person.
//
// Three rules, and each failed silently before it was written down:
//
//   /profile is PRIVATE. It is yours, signed in, and it is the one page the Discord display name
//   belongs on.
//
//   /p/<rsn> and /u/<id> are PUBLIC and carry NO Discord identity. They used to: players.display_name
//   is the Discord display name in all but name — every path that creates a person from a login
//   seeds it from there, and on the real data it matched users.display_name for every row that had
//   one — and it was rendered as "played by <name>" on the character page and as the <h1> and the
//   <title> of the person page.
//
//   A public character is not a linked one. Every character is public on its own; saying that two
//   of them belong to one human is the disclosure people are most likely to want kept, so it waits
//   for players.link_accounts_publicly.
//
// These are assertions about what is ABSENT, which is why they need a test: a page that leaks looks
// exactly like a page that does not, and the leak is only visible to someone who knows the value is
// a Discord name.
//
// Run: npm run test:apexprivacy

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('apex-privacy');

let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let P: typeof import('../src/lib/apexProfiles.ts');

let personId: number;
const DISCORD_NAME = 'AhmedOnDiscord';

before(async () => {
  await resetDatabase(DB);
  const { db, pool: p, schema: s } = await loadDb();
  pool = p;
  P = await import('../src/lib/apexProfiles.ts');

  // A person whose display_name is a Discord handle — which is what the real column holds.
  const [person] = await db.insert(s.players).values({ displayName: DISCORD_NAME }).returning();
  personId = person.id;

  // Claimed: a person on Anvil. A character nobody claimed has no public page at all (below).
  const claimedAt = '2026-11-01T00:00:00.000Z';
  await db.insert(s.accounts).values([
    { playerId: personId, rsn: 'Main Guy', rsnNormalized: 'main guy', isPrimary: 1, claimedAt },
    { playerId: personId, rsn: 'Quiet Iron', rsnNormalized: 'quiet iron', claimedAt },
    { playerId: personId, rsn: 'Alt Guy', rsnNormalized: 'alt guy', claimedAt },
  ]);
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

async function setLinking(on: boolean) {
  const { db, schema: s } = await loadDb();
  await db.update(s.players).set({ linkAccountsPublicly: on }).where(eq(s.players.id, personId));
}

// ── Linking is its own decision ───────────────────────────────────────────────────────────────

test('two public characters do not publish that they are one person', async () => {
  await setLinking(false);
  assert.equal(await P.apexPerson(personId), null, 'no person page without linking');
});

test('and the character page does not name their owner either', async () => {
  await setLinking(false);
  const c = await P.apexCharacter('Main Guy');
  assert.ok(c, 'the character itself is still public');
  assert.equal(c!.owner, null, 'but nothing says whose it is');
});

test('turning linking on is what publishes the connection', async () => {
  await setLinking(true);
  const person = await P.apexPerson(personId);
  assert.ok(person);
  assert.deepEqual(person!.characters.map((c) => c.rsn).sort(), ['Alt Guy', 'Main Guy', 'Quiet Iron']);
});

// ── No Discord identity, ever ─────────────────────────────────────────────────────────────────

test('the person is named by their primary RSN, not their Discord name', async () => {
  await setLinking(true);
  const person = await P.apexPerson(personId);
  assert.equal(person!.label, 'Main Guy', 'isPrimary wins the label');
  assert.equal(
    JSON.stringify(person).includes(DISCORD_NAME),
    false,
    'the Discord display name must not appear anywhere in the payload',
  );
});

test('nor is it hiding in the character payload', async () => {
  await setLinking(true);
  const c = await P.apexCharacter('Main Guy');
  assert.equal(JSON.stringify(c).includes(DISCORD_NAME), false);
});

test('the owner line names a DIFFERENT character, never the one being read', async () => {
  await setLinking(true);

  // This assertion used to read `owner?.label === 'Main Guy'` on the 'Main Guy' page — it encoded
  // the bug. The label was the person's PRIMARY RSN, which is just first in the list and is
  // very often the character you are looking at, so the page said "Main Guy · also plays Main Guy".
  const main = await P.apexCharacter('Main Guy');
  assert.equal(main!.owner?.label, 'Alt Guy', 'their other character, by name');

  // And it works from the other side, which a "hide it when the names match" patch would not have:
  // there the label is still chosen without reference to the page you are on.
  const alt = await P.apexCharacter('Alt Guy');
  assert.equal(alt!.owner?.label, 'Main Guy');
});

test('somebody with ONE character has no owner line at all', async () => {
  // No "also", and the person page behind the link would list only the character you are reading.
  const { db, schema: s } = await loadDb();
  const [solo] = await db.insert(s.players).values({ displayName: 'SoloOnDiscord', linkAccountsPublicly: true }).returning();
  await db.insert(s.accounts).values({ playerId: solo.id, rsn: 'Only One', rsnNormalized: 'only one', isPrimary: 1, claimedAt: '2026-11-01T00:00:00.000Z' });

  const c = await P.apexCharacter('Only One');
  assert.equal(c!.owner, null, 'no other character to name, so no line');
});

test('a person with no characters has no page, linked or not', async () => {
  const { db, schema: s } = await loadDb();
  const [ghost] = await db
    .insert(s.players)
    .values({ displayName: 'GhostOnDiscord', linkAccountsPublicly: true })
    .returning();
  assert.equal(await P.apexPerson(ghost.id), null);
});

test('a platform-banned person is not published', async () => {
  const { db, schema: s } = await loadDb();
  await db.update(s.players).set({ banned: true }).where(eq(s.players.id, personId));
  assert.equal(await P.apexPerson(personId), null);
  const c = await P.apexCharacter('Main Guy');
  assert.equal(c?.owner ?? null, null, 'and no longer named as anyone’s owner');
  await db.update(s.players).set({ banned: false }).where(eq(s.players.id, personId));
});

// ── The pages themselves ──────────────────────────────────────────────────────────────────────

test('no public apex page reads players.displayName', () => {
  // A source check, because the value is only wrong in CONTEXT: displayName is correct on /profile
  // and a leak on /u/ and /p/, and no type distinguishes them. Comments are stripped first so the
  // notes explaining why it is absent do not read as a use of it.
  for (const f of ['src/app/u/[id]/page.tsx', 'src/app/p/[rsn]/page.tsx', 'src/components/character/CharacterProfile.tsx']) {
    const src = readFileSync(join(process.cwd(), f), 'utf-8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
    assert.equal(src.includes('displayName'), false, `${f} must not render a Discord-derived name`);
  }
});

test('/profile refuses a signed-out visitor, and sends them back where they were', () => {
  // The private half of the rule. It is a redirect rather than a 404 because the page exists and is
  // theirs — they just have to say who they are.
  const src = readFileSync(join(process.cwd(), 'src/app/profile/page.tsx'), 'utf-8');
  assert.match(src, /redirect\(`\/login\?return=\$\{encodeURIComponent\(back\)\}`\)/);

  // AND THE RETURN IS NOT HARDCODED. It used to be the literal '/login?return=/profile', which is
  // the apex person page — so anyone following a link to their CLAN locker while signed out logged
  // in and silently landed somewhere else. This asserts the property rather than the old string,
  // which is what the previous version of this test pinned in place.
  assert.doesNotMatch(src, /return=\/profile'/, 'the return must follow the clan, not a constant');
  assert.match(src, /const back = clan \? clanPathOf\(clan, '\/profile'\) : '\/profile'/);
});

// ── Not on Anvil yet ──────────────────────────────────────────────────────────────────────────

test('a roster name nobody claimed is answered from the live hiscores, not from here (lib/apexProfiles)', async () => {
  const { db, schema: s } = await loadDb();
  const [stranger] = await db.insert(s.players).values({ displayName: null }).returning();
  await db.insert(s.accounts).values({ playerId: stranger.id, rsn: 'Elvarg Slayer', rsnNormalized: 'elvarg slayer' });
  assert.equal(await P.apexCharacter('Elvarg Slayer', null), null, 'unclaimed: the caller reads the hiscores');
  await db.update(s.accounts).set({ claimedAt: '2026-12-16T10:00:00.000Z' }).where(eq(s.accounts.rsnNormalized, 'elvarg slayer'));
  assert.ok(await P.apexCharacter('Elvarg Slayer', null), 'claimed: public like any character on Anvil');
});
