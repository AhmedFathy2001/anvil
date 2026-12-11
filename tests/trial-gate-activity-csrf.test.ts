// Who may read a clan's trial sheet (lib/clanTrials trialGate), and which writes the middleware
// refuses as cross-site (lib/activityCsrf). Pure: no database.
//
// Run: npx tsx --test tests/trial-gate-activity-csrf.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { trialGate } from '../src/lib/clanTrials.ts';
import { activityOriginFor, writeRefusal, type WriteRequest } from '../src/lib/activityCsrf.ts';

test('trial sheet: same bar as starting a trial', () => {
  assert.equal(trialGate({ platformHidden: false, mayAddress: true, banned: false }), 'open');
  assert.equal(trialGate({ platformHidden: false, mayAddress: false, banned: false }), 'hidden', 'members-only clan, no tie');
  assert.equal(trialGate({ platformHidden: true, mayAddress: true, banned: false }), 'hidden');
  assert.equal(trialGate({ platformHidden: false, mayAddress: true, banned: true }), 'closed', 'banned: no sheet');
  assert.equal(trialGate({ platformHidden: false, mayAddress: false, banned: true }), 'hidden');
});

const OWN = activityOriginFor('123456789012345678');
const base: WriteRequest = {
  method: 'POST',
  origin: null,
  secFetchSite: null,
  host: 'anvilosrs.com',
  forwardedHost: null,
  hasSessionCookie: false,
  ownActivityOrigin: OWN,
};
const req = (over: Partial<WriteRequest>): WriteRequest => ({ ...base, ...over });

test('activity origin needs a real client id', () => {
  assert.equal(OWN, 'https://123456789012345678.discordsays.com');
  assert.equal(activityOriginFor(''), 'none');
  assert.equal(activityOriginFor('abc'), 'none');
  assert.equal(activityOriginFor(undefined), 'none');
});

test('reads are never refused', () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS', 'get']) {
    assert.equal(writeRefusal(req({ method, origin: 'https://evil.example', secFetchSite: 'cross-site', hasSessionCookie: true })), null);
  }
});

test('our Activity writes go through', () => {
  // Sign-in (api/activity/session) carries no cookie yet; later writes carry the SameSite=None one.
  assert.equal(writeRefusal(req({ origin: OWN, secFetchSite: 'same-origin' })), null);
  assert.equal(writeRefusal(req({ origin: OWN, secFetchSite: 'same-origin', hasSessionCookie: true })), null);
  assert.equal(writeRefusal(req({ origin: OWN.toUpperCase(), secFetchSite: null, hasSessionCookie: true })), null);
  // Addressed to the Activity host itself (if the proxy keeps it), from our Activity.
  assert.equal(writeRefusal(req({ origin: OWN, secFetchSite: 'same-origin', host: '123456789012345678.discordsays.com', hasSessionCookie: true })), null);
});

test('another app on discordsays.com is refused, cookie or not', () => {
  for (const hasSessionCookie of [true, false]) {
    assert.ok(writeRefusal(req({ origin: 'https://999999999.discordsays.com', secFetchSite: 'same-site', hasSessionCookie })));
  }
  // With no client id set, no Activity may write at all.
  assert.ok(writeRefusal(req({ origin: OWN, secFetchSite: 'same-origin', ownActivityOrigin: 'none' })));
});

test('writes for the Activity host need our Activity origin', () => {
  const host = '123456789012345678.discordsays.com';
  assert.ok(writeRefusal(req({ host, origin: null, hasSessionCookie: true })), 'missing Origin');
  assert.ok(writeRefusal(req({ host, origin: 'null', hasSessionCookie: true })), 'opaque Origin');
  assert.ok(writeRefusal(req({ host, origin: 'https://evil.example', secFetchSite: 'cross-site' })));
  assert.ok(writeRefusal(req({ forwardedHost: host, origin: 'https://anvilosrs.com', secFetchSite: 'cross-site' })));
  // Our origin, but the browser says the page was not same-origin.
  assert.ok(writeRefusal(req({ origin: OWN, secFetchSite: 'cross-site', hasSessionCookie: true })));
});

test('a signed-in write is never cross-site or opaque', () => {
  // A page nested in some other Activity under discord.com, posting with the partitioned cookie.
  assert.ok(writeRefusal(req({ origin: 'https://evil.example', secFetchSite: 'cross-site', hasSessionCookie: true })));
  // A sandboxed frame.
  assert.ok(writeRefusal(req({ origin: 'null', secFetchSite: 'cross-site', hasSessionCookie: true })));
  assert.ok(writeRefusal(req({ origin: 'null', secFetchSite: null, hasSessionCookie: true })));
  // An older browser without Fetch Metadata: the Origin must be this host.
  assert.ok(writeRefusal(req({ origin: 'https://evil.example', secFetchSite: null, hasSessionCookie: true })));
  assert.equal(writeRefusal(req({ origin: 'https://anvilosrs.com', secFetchSite: null, hasSessionCookie: true })), null);
  assert.equal(writeRefusal(req({ origin: 'https://anvilosrs.com', secFetchSite: null, host: '127.0.0.1:3000', forwardedHost: 'anvilosrs.com', hasSessionCookie: true })), null);
});

test('the ordinary site keeps working', () => {
  assert.equal(writeRefusal(req({ origin: 'https://anvilosrs.com', secFetchSite: 'same-origin', hasSessionCookie: true })), null);
  assert.equal(writeRefusal(req({ origin: 'https://anvilosrs.com', secFetchSite: 'same-site', hasSessionCookie: true })), null);
  assert.equal(writeRefusal(req({ origin: 'http://localhost:3000', secFetchSite: 'same-origin', host: 'localhost:3000', hasSessionCookie: true })), null);
  // Webhooks, the plugin, the bot: no cookie, no browser headers, left to their routes.
  assert.equal(writeRefusal(req({})), null);
  assert.equal(writeRefusal(req({ origin: 'https://discord.com', secFetchSite: 'cross-site' })), null);
  // Non-browser client with a cookie and no Origin: nothing a browser could forge.
  assert.equal(writeRefusal(req({ hasSessionCookie: true })), null);
});
