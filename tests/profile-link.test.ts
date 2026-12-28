import { test } from 'node:test';
import assert from 'node:assert/strict';

import { profileLinkState } from '../src/lib/profileLink.ts';

test('a display-case collection page opens the Collection tab, with or without an explicit tab', () => {
  assert.deepEqual(profileLinkState({ tab: 'collection', page: 'Chambers of Xeric' }), {
    tab: 'collection',
    stat: undefined,
    page: 'Chambers of Xeric',
  });
  assert.deepEqual(profileLinkState({ page: 'Chambers of Xeric' }), {
    tab: 'collection',
    stat: undefined,
    page: 'Chambers of Xeric',
  });
});

test('unknown tabs cannot override a collection page destination', () => {
  assert.deepEqual(profileLinkState({ tab: 'nope', page: ['Zulrah', 'Other'] }), {
    tab: 'collection',
    stat: undefined,
    page: 'Zulrah',
  });
});

test('folded tabs keep their old links working', () => {
  assert.equal(profileLinkState({ tab: 'records' }).tab, 'moments');
  assert.equal(profileLinkState({ tab: 'trophies' }).tab, 'moments');
  assert.equal(profileLinkState({ tab: 'clips' }).tab, 'moments');
  assert.equal(profileLinkState({ tab: 'luck' }).tab, 'collection');
  assert.equal(profileLinkState({ tab: 'overview' }).tab, 'stats');
});

test('an old stat link opens the tab that now holds it', () => {
  assert.equal(profileLinkState({ stat: 'bosses' }).tab, 'bosses');
  assert.equal(profileLinkState({ stat: 'clues' }).tab, 'skills');
  assert.equal(profileLinkState({ tab: 'overview', stat: 'bosses' }).tab, 'stats');
});

test('a link to one boss or skill opens its tab on it', () => {
  assert.deepEqual(profileLinkState({ tab: 'bosses', boss: 'vorkath' }), { tab: 'bosses', stat: undefined, page: undefined, pick: 'vorkath' });
  assert.equal(profileLinkState({ skill: 'slayer' }).tab, 'skills');
  assert.equal(profileLinkState({ skill: 'slayer' }).pick, 'slayer');
});
