import { NextResponse } from 'next/server';

import { verifyAdmin, verifyUser } from '@/lib/auth';
import { currentClan } from '@/lib/clanContext';
import { claimWindow, releaseWindow } from '@/lib/crossProcess';
import { seatsEventPlayers } from '@/lib/creatorSpaces';
import { announceNewEvent, bingoChannelReady } from '@/lib/discord';
import { ANNOUNCE_COOLDOWN_MS, eventAnnouncementPayload, joinTarget } from '@/lib/eventAnnounce';
import { eventPageUrl } from '@/lib/eventLinks';
import { EVENT_MODES, modeKeyFor } from '@/lib/eventModes';
import { eventForRequest } from '@/lib/eventScope';
import { refusePractice } from '@/lib/practiceGuard';

/**
 * POST — "Create and post to Discord" (the quick create screen and the full form): one announcement
 * of the event in the clan's event channel, with a Join button (lib/eventAnnounce). Staff only, and
 * once per event every 10 minutes, so a double press or a retry loop can't flood the channel.
 */
export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const id = Number((await params).eventId);
  const event = await eventForRequest(request, id);
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const user = await verifyUser();
  if (!user || !(await verifyAdmin())) return NextResponse.json({ error: 'Only event staff can do that.' }, { status: 403 });

  const clan = await currentClan();
  if (!(await bingoChannelReady(event.clanId))) {
    return NextResponse.json({ error: 'Discord is not connected yet. Connect it under Admin, Integrations, then post from the event.' }, { status: 409 });
  }
  if (!(await claimWindow('event-announce', String(id), ANNOUNCE_COOLDOWN_MS))) {
    return NextResponse.json({ error: 'This event was posted to Discord a few minutes ago. Try again later.' }, { status: 429 });
  }

  const pageUrl = eventPageUrl(id);
  const join = joinTarget({ pageUrl, startIso: event.startDate, nowMs: Date.now(), streamed: seatsEventPlayers(clan, event) });
  const mode = modeKeyFor(event.format, event.scoringMode, event.rules);
  const payload = eventAnnouncementPayload({
    eventName: event.name,
    kindLabel: EVENT_MODES.find((m) => m.key === mode)?.label ?? 'Bingo',
    pageUrl,
    joinUrl: join.url,
    startIso: event.startDate,
    endIso: event.endDate,
    signup: join.signup,
  });
  const sent = await announceNewEvent(event.clanId, id, payload).catch(() => false);
  if (!sent) {
    // Nothing went out, so the 10 minutes don't start: fix the channel and press again.
    await releaseWindow('event-announce', String(id));
    return NextResponse.json({ error: 'The post did not go out. Check the event channel under Admin, Integrations, and that New event posted is switched on.' }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
