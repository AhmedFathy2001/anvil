// The clan fund's pure rules (lib/clanFundRules): the goal is one plan's yearly price, which chip-ins
// count, when the clan gets the plan, and the grace before it drops.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { closingStep, counts, fundCheckoutUrl, fundStep, fundTotals, goalCents, lastPaidEnd, stillRenewingText, totalIn, turnOffPlan, usd, yearlyCents } from '../src/lib/clanFundRules.ts';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-23T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

test('the goal is the picked plan\'s yearly price, never another tier', () => {
  // A year costs ten months: Silver at $6.99 a month is $69.90 a year.
  assert.equal(goalCents('silver'), 6990);
  assert.ok(goalCents('bronze') < goalCents('silver') && goalCents('silver') < goalCents('gold'));
});

test('active counts; cancelling counts until its year runs out; the rest never', () => {
  assert.equal(counts({ status: 'active', cents: 600 }, NOW), true);
  assert.equal(counts({ status: 'cancelling', cents: 600, currentPeriodEnd: iso(NOW + DAY) }, NOW), true);
  assert.equal(counts({ status: 'cancelling', cents: 600, currentPeriodEnd: iso(NOW - DAY) }, NOW), false);
  assert.equal(counts({ status: 'cancelling', cents: 600, currentPeriodEnd: '2026-11-24 00:00:00' }, NOW), true);
  for (const status of ['failed', 'ended', 'refunded']) assert.equal(counts({ status, cents: 600 }, NOW), false, status);
  assert.equal(yearlyCents({ status: 'active', cents: 600, recurrence: 'monthly' }), 7200);
});

test('totals: the payer is not a member, nobody is named, funded at the goal', () => {
  const pledges = [
    { status: 'active', cents: 4000, userId: 1 },
    { status: 'active', cents: 1400, userId: 2 },
    { status: 'refunded', cents: 5000, userId: 3 },
    { status: 'active', cents: 1590, userId: 9, isPayer: true },
  ];
  const t = fundTotals('silver', pledges, NOW);
  assert.deepEqual({ total: t.total, left: t.left, members: t.members, funded: t.funded, pct: t.pct }, { total: 6990, left: 0, members: 2, funded: true, pct: 100 });
  const short = fundTotals('silver', pledges.slice(0, 2), NOW);
  assert.equal(short.funded, false);
  assert.equal(short.left, 1590);
});

test('a week ahead: cancelled chip-ins that run out are left out', () => {
  const pledges = [
    { status: 'active', cents: 6000 },
    { status: 'cancelling', cents: 4000, currentPeriodEnd: iso(NOW + 3 * DAY) },
  ];
  assert.equal(totalIn(pledges, NOW, 7), 6000);
  assert.equal(totalIn(pledges, NOW, 1), 10000);
});

test('the step: grant at the goal, grace when short, drop after it, never over another membership', () => {
  assert.deepEqual(fundStep({ funded: true, granted: false, shortSince: null, blocked: false, now: NOW }), { kind: 'grant' });
  assert.deepEqual(fundStep({ funded: true, granted: true, shortSince: null, blocked: false, now: NOW }), { kind: 'keep' });
  assert.deepEqual(fundStep({ funded: true, granted: true, shortSince: NOW - DAY, blocked: false, now: NOW }), { kind: 'grant' });
  assert.deepEqual(fundStep({ funded: false, granted: false, shortSince: null, blocked: false, now: NOW }), { kind: 'none' });
  assert.deepEqual(fundStep({ funded: false, granted: true, shortSince: null, blocked: false, now: NOW }), { kind: 'short', graceEndsAt: NOW + 7 * DAY });
  assert.deepEqual(fundStep({ funded: false, granted: true, shortSince: NOW - 7 * DAY, blocked: false, now: NOW }), { kind: 'drop' });
  assert.deepEqual(fundStep({ funded: true, granted: false, shortSince: null, blocked: true, now: NOW }), { kind: 'none' });
});

test('checkout carries the clan ref, the person, and cover for the payer', () => {
  assert.equal(fundCheckoutUrl('https://a.gumroad.com/l/clan-fund', 'cref', 'pref', true), 'https://a.gumroad.com/l/clan-fund?ref=cref&payer=pref&cover=1');
  assert.equal(fundCheckoutUrl('https://a.gumroad.com/l/clan-fund', 'cref', null), 'https://a.gumroad.com/l/clan-fund?ref=cref');
  assert.equal(fundCheckoutUrl(null, 'cref', 'p'), null);
  assert.equal(usd(6990), '$69.90');
  assert.equal(usd(600), '$6');
});

test('turning off: only cancelled, paid chip-ins left → allowed; anything still renewing → refused with the count', () => {
  const cancelled = { status: 'cancelling', cents: 3000, currentPeriodEnd: iso(NOW + 300 * DAY) };
  // Not paying for the plan: ends at once, paid ones just run out.
  assert.deepEqual(turnOffPlan({ pledges: [cancelled], paysPlan: false, now: NOW }), { kind: 'end' });
  // Paying for it: closes until the last paid one ends.
  const later = { ...cancelled, currentPeriodEnd: iso(NOW + 350 * DAY) };
  assert.deepEqual(turnOffPlan({ pledges: [cancelled, later], paysPlan: true, now: NOW }), { kind: 'close', until: NOW + 350 * DAY });
  // Nothing counts any more: ends at once even if it paid.
  assert.deepEqual(turnOffPlan({ pledges: [{ status: 'ended', cents: 600 }], paysPlan: true, now: NOW }), { kind: 'end' });
  // Still renewing: refused, counted.
  const r = turnOffPlan({ pledges: [cancelled, { status: 'active', cents: 600 }, { status: 'active', cents: 900 }], paysPlan: true, now: NOW });
  assert.deepEqual(r, { kind: 'refuse', renewing: 2 });
  assert.match(stillRenewingText(2), /^2 chip-ins still renew\./);
  assert.match(stillRenewingText(1), /^1 chip-in still renews\./);
  assert.equal(lastPaidEnd([{ status: 'cancelling', cents: 600, currentPeriodEnd: iso(NOW - DAY) }], NOW), null);
});

test('a closing fund keeps the plan until the last paid end, then finishes; a new chip-in never reopens it', () => {
  const until = NOW + 30 * DAY;
  const paid = { status: 'cancelling', cents: 3000, currentPeriodEnd: iso(until) };
  assert.equal(closingStep({ until, pledges: [paid], paysPlan: true, now: NOW }), 'keep');
  assert.equal(closingStep({ until, pledges: [paid], paysPlan: true, now: until }), 'finish');
  // A chip-in bought while closing counts, but the fund still finishes on the day it said.
  const fresh = { status: 'active', cents: 6000 };
  assert.equal(closingStep({ until, pledges: [paid, fresh], paysPlan: true, now: until + DAY }), 'finish');
  // Everything refunded early: finishes at once.
  assert.equal(closingStep({ until, pledges: [{ ...paid, status: 'refunded' }], paysPlan: true, now: NOW }), 'finish');
  // A membership took the plan over: the fund just ends, it never touches that plan.
  assert.equal(closingStep({ until, pledges: [paid], paysPlan: false, now: NOW }), 'finish');
});

test('turning off a fund already short of its goal keeps only the grace it had, never the paid year', () => {
  const cancelled = { status: 'cancelling', cents: 3000, currentPeriodEnd: iso(NOW + 300 * DAY) };
  // Short for 2 days: 5 grace days left, not 300.
  assert.deepEqual(turnOffPlan({ pledges: [cancelled], paysPlan: true, now: NOW, funded: false, shortSince: NOW - 2 * DAY }), { kind: 'close', until: NOW + 5 * DAY });
  // Just fell short (sweep not run yet): a fresh 7-day grace.
  assert.deepEqual(turnOffPlan({ pledges: [cancelled], paysPlan: true, now: NOW, funded: false, shortSince: null }), { kind: 'close', until: NOW + 7 * DAY });
  // Grace already over: ends now.
  assert.deepEqual(turnOffPlan({ pledges: [cancelled], paysPlan: true, now: NOW, funded: false, shortSince: NOW - 8 * DAY }), { kind: 'end' });
  // Closing, then falls short: finishes when the grace runs out.
  assert.equal(closingStep({ until: NOW + 300 * DAY, pledges: [cancelled], paysPlan: true, now: NOW, funded: false, shortSince: NOW - 8 * DAY }), 'finish');
  assert.equal(closingStep({ until: NOW + 300 * DAY, pledges: [cancelled], paysPlan: true, now: NOW, funded: false, shortSince: NOW - 1 * DAY }), 'keep');
});
