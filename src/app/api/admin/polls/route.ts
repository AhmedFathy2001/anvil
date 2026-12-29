import { getClanFeatures } from '@/lib/clanFeatures';
import { NextResponse } from 'next/server';
import { and, desc, eq, inArray } from 'drizzle-orm';

import { db } from '@/db';
import { clanPolls, weeklyCompetitions } from '@/db/schema';
import { verifyAdminOrModerator, verifyFeeCollector } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { BOSSES, EFFICIENCY_METRICS, RAIDS_ANY_MODE, SKILLS, bossMetricLabel, skillMetricLabel } from '@/lib/constants';
import {
  cleanPollSetup,
  MAX_POLL_HOURS,
  MAX_QUESTION,
  MAX_SERIES,
  parseWinnersPick,
  WINNERS_PICK_KEY,
  MAX_OPTIONS,
  parseOptions,
} from '@/lib/clanPolls';
import { checkHuntOptions, createPoll, currentSetup, EDITABLE, kindOfComp, mixedKinds, maxOptionsFor, parsePickers, parseResult, pollView, POLLS_STAFF_CHANNEL_KEY, openPollTypes, resolveOptions, runChoices, setupFrom } from '@/lib/clanPollsDb';
import { listBotChannels } from '@/lib/discord-broadcast';
import { HCW_COFFER_SETTING_KEY } from '@/lib/competitionGame';
import { getCofferBalance } from '@/lib/coffer';
import { getSetting } from '@/lib/settings';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';

/**
 * Clan polls, for staff (lib/clanPollsDb).
 *   GET          the polls, the winner's-pick settings, channels the bot can post in, the
 *                competitions a result can copy its settings from, the ones it can run again, and every
 *                skill, boss and efficiency race
 *   POST {poll}  start a poll
 * Moderators and admins, like scheduling a competition.
 */
export async function GET() {
  if (!(await verifyAdminOrModerator())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const clan = await requireClan();
  const [rows, channels, cfgRaw, staffChannel, comps, runs, types, maxInDiscord, hcw, mainPot, hcwPot] = await Promise.all([
    db.select().from(clanPolls).where(eq(clanPolls.clanId, clan.id)).orderBy(desc(clanPolls.id)).limit(25),
    listBotChannels(clan.id).catch(() => ({ enabled: false, channels: [] })),
    getSetting(clan.id, WINNERS_PICK_KEY),
    getSetting(clan.id, POLLS_STAFF_CHANNEL_KEY),
    db
      .select()
      .from(weeklyCompetitions)
      .where(eq(weeklyCompetitions.clanId, clan.id))
      .orderBy(desc(weeklyCompetitions.id))
      .limit(30),
    runChoices(clan.id),
    openPollTypes(clan.id),
    maxOptionsFor(clan.id, 'any'),
    getSetting(clan.id, HCW_COFFER_SETTING_KEY),
    getCofferBalance(clan.id, 'gp'),
    getCofferBalance(clan.id, 'hcw'),
  ]);
  const madeIds = [...new Set(rows.flatMap((r) => parseResult(r.result).made ?? []))];
  const made = madeIds.length
    ? await db
        .select({ id: weeklyCompetitions.id, title: weeklyCompetitions.title, startDate: weeklyCompetitions.startDate, endDate: weeklyCompetitions.endDate })
        .from(weeklyCompetitions)
        .where(and(eq(weeklyCompetitions.clanId, clan.id), inArray(weeklyCompetitions.id, madeIds)))
    : [];
  const polls = await Promise.all(
    rows.map(async (r) => ({
      ...(await pollView(r, null)),
      make: r.make,
      /** What staff may still change on it: every option as kept, and the event the winner becomes. */
      edit: EDITABLE.includes(r.status) ? { options: parseOptions(r.options), setup: mixedKinds(r) ? null : await currentSetup(r), rename: !r.messageId || r.discordButtons } : null,
      roundKind: parseResult(r.result).kind ?? null,
      resultMode: r.resultMode,
      topN: r.topN,
      startAt: r.startAt,
      pickers: parsePickers(r.pickers).length,
      channelId: r.channelId,
      made: made.filter((c) => parseResult(r.result).made?.includes(c.id)),
    })),
  );
  return NextResponse.json({
    polls,
    winnersPick: parseWinnersPick(cfgRaw),
    staffChannel,
    botReady: channels.enabled,
    channels: channels.channels,
    competitions: comps.map((c) => ({ id: c.id, title: c.title, type: c.type, kind: kindOfComp(c), startDate: c.startDate, endDate: c.endDate, setup: setupFrom(c) })),
    /** What an option may be here: 'rush' and 'hunt' too, set up in the poll. */
    types: [...types],
    money: !!(await verifyFeeCollector()),
    pots: { hcwCoffer: hcw === '1', mainAvailable: mainPot.available, hcwAvailable: hcwPot.available },
    runs,
    maxOptions: MAX_OPTIONS,
    maxInDiscord,
    metrics: [
      ...SKILLS.filter((s) => s !== 'overall').map((s) => ({ type: 'skill', metric: s, label: skillMetricLabel(s) })),
      ...RAIDS_ANY_MODE.map((r) => ({ type: 'boss', metric: r.key, label: r.label })),
      ...BOSSES.map((b) => ({ type: 'boss', metric: b.key, label: bossMetricLabel(b.key) })),
      ...EFFICIENCY_METRICS.map((m) => ({ type: 'efficiency', metric: m.key, label: m.label })),
    ].filter((m) => types.has(m.type)),
  });
}

export async function POST(request: Request) {
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  const user = await verifyAdminOrModerator();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const clan = await requireClan();
  if (!(await getClanFeatures(clan.id)).on('weekly')) {
    return NextResponse.json({ error: 'Skill & Boss of the Week is switched off for this clan, and a poll sets one up. An admin can switch it back on under Features.' }, { status: 403 });
  }
  const b = await request.json().catch(() => null);
  if (!b || typeof b !== 'object') return NextResponse.json({ error: 'Bad request' }, { status: 400 });

  const question = typeof b.question === 'string' ? b.question.trim().slice(0, MAX_QUESTION) : '';
  if (!question) return NextResponse.json({ error: 'Ask a question.' }, { status: 400 });
  // Prizes and fees spend the coffer: only a treasurer's or admin's poll carries them.
  const copyMoney = !!(await verifyFeeCollector());
  const checked = checkHuntOptions(b.options, copyMoney);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
  const options = await resolveOptions(clan.id, checked.options, undefined, () => copyMoney);
  if (options.length < 2) return NextResponse.json({ error: 'Give it at least two options.' }, { status: 400 });
  const hours = Number(b.hours);
  if (!Number.isFinite(hours) || hours < 1 || hours > MAX_POLL_HOURS) return NextResponse.json({ error: `A poll runs 1 to ${MAX_POLL_HOURS} hours.` }, { status: 400 });

  let channelId: string | null = null;
  if (typeof b.channelId === 'string' && b.channelId) {
    const { channels } = await listBotChannels(clan.id).catch(() => ({ channels: [] as { id: string }[] }));
    if (!channels.some((c) => c.id === b.channelId)) return NextResponse.json({ error: 'Anvil’s bot can’t post in that channel.' }, { status: 400 });
    channelId = b.channelId;
  }
  const most = await maxOptionsFor(clan.id, channelId);
  if (options.length > most) {
    return NextResponse.json({ error: `Your clan’s own bot posts Discord’s built-in poll, which takes ${most} options at most. Remove some, or run this one on the site only.` }, { status: 400 });
  }
  const resultMode = b.resultMode === 'series' ? 'series' : 'winner';
  const topN = Math.max(2, Math.min(MAX_SERIES, Math.round(Number(b.topN) || 2), options.length));
  const startAt = typeof b.startAt === 'string' && Number.isFinite(Date.parse(b.startAt)) ? new Date(b.startAt).toISOString() : null;
  const setup = cleanPollSetup(b.setup);
  if (!copyMoney && (setup.prizes.length > 0 || setup.entryFee)) {
    return NextResponse.json({ error: 'Only a treasurer or admin can set prizes or an entry fee. Take them off, or ask one of them to start the poll.' }, { status: 403 });
  }

  const poll = await createPoll({
    clanId: clan.id,
    question,
    options,
    multi: b.multi === true,
    hours,
    channelId,
    resultMode,
    topN,
    make: b.make === 'ask' ? 'ask' : 'auto',
    startAt,
    setup,
    lengthDays: Math.max(1, Math.ceil(setup.hours / 24)),
    templateCompetitionId: null,
    rosterOnly: b.rosterOnly !== false,
    copyMoney,
    createdById: user.userId,
  });
  return NextResponse.json({ ok: true, id: poll.id, posted: !!(await db.query.clanPolls.findFirst({ where: and(eq(clanPolls.id, poll.id), eq(clanPolls.clanId, clan.id)) }))?.messageId });
}
