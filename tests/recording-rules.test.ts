// Who may watch, edit and download a recording, and its versions' rules (lib/recordingRules), pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isCutOf, mayChangeVersion, readRecordingVisibility, recordingPath, recordingRights, versionByline } from '../src/lib/recordingRules.ts';

const rec = (o: Partial<Parameters<typeof recordingRights>[0]> = {}) => ({ ownerId: 1, visibility: 'private' as const, ownerHidden: false, ...o });
const who = (o: Partial<Parameters<typeof recordingRights>[1]> = {}) => ({ userId: null, modRole: null, insider: false, viaCode: false, ...o });

test('owner does everything; mods watch and edit but never own; others only as shared', () => {
  assert.deepEqual(recordingRights(rec(), who({ userId: 1 })), { watch: true, edit: true, owner: true });
  for (const role of ['moderator', 'admin', 'owner']) assert.deepEqual(recordingRights(rec(), who({ userId: 3, modRole: role })), { watch: true, edit: true, owner: false }, role);
  assert.deepEqual(recordingRights(rec(), who({ userId: 3, modRole: 'member' })), { watch: false, edit: false, owner: false });
  assert.equal(recordingRights(rec(), who({ userId: 4 })).watch, false);
  assert.equal(recordingRights(rec(), who({ userId: 4, viaCode: true, insider: true })).watch, false, 'private opens for no code and no clan');
  assert.deepEqual(recordingRights(rec({ visibility: 'public' }), who()), { watch: true, edit: false, owner: false });
  assert.equal(recordingRights(rec({ visibility: 'clan' }), who({ userId: 4 })).watch, false);
  assert.equal(recordingRights(rec({ visibility: 'clan' }), who({ userId: 4, insider: true })).watch, true);
  assert.equal(recordingRights(rec({ visibility: 'link' }), who()).watch, false);
  assert.equal(recordingRights(rec({ visibility: 'link' }), who({ viaCode: true })).watch, true);
  assert.equal(recordingRights(rec({ visibility: 'link' }), who({ insider: true })).watch, false);
});

test('a hidden (banned, erased) owner’s recording: nobody else, mods included', () => {
  const h = rec({ visibility: 'public', ownerHidden: true });
  assert.equal(recordingRights(h, who()).watch, false);
  assert.equal(recordingRights(h, who({ userId: 3, modRole: 'admin' })).edit, false);
  assert.equal(recordingRights(h, who({ userId: 1 })).owner, true);
});

test('versions: the owner changes any, a mod only their own; bylines', () => {
  const owner = { watch: true, edit: true, owner: true };
  const mod = { watch: true, edit: true, owner: false };
  const watcher = { watch: true, edit: false, owner: false };
  assert.ok(mayChangeVersion(owner, 1, 3));
  assert.ok(mayChangeVersion(mod, 3, 3));
  assert.equal(mayChangeVersion(mod, 3, 1), false);
  assert.equal(mayChangeVersion(mod, 3, null), false);
  assert.equal(mayChangeVersion(watcher, 4, 4), false);
  assert.equal(versionByline(3, 1, 3, 'Morwen'), 'you');
  assert.equal(versionByline(3, 1, 1, 'Morwen'), 'Morwen (mod)');
  assert.equal(versionByline(1, 1, 3, 'Tavi'), 'Tavi');
});

test('visibility column, paths and cut keys', () => {
  assert.equal(readRecordingVisibility(null), 'private');
  assert.equal(readRecordingVisibility('nonsense'), 'private');
  assert.equal(readRecordingVisibility('link'), 'link');
  assert.equal(recordingPath(7, 'public', null), '/replay/session/7');
  assert.equal(recordingPath(7, 'link', 'abcdefghjkmnpqrs'), '/replay/session/7?k=abcdefghjkmnpqrs');
  assert.ok(isCutOf(7, 'session:7:123'));
  assert.equal(isCutOf(7, 'session:70:123'), false);
  assert.equal(isCutOf(7, null), false);
});
