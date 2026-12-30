import type { Metadata } from 'next';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { hosts, events } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { discordStartHref } from '@/lib/discordStart';
import { inviteState } from '@/lib/eventStaffInviteRules';
import { staffInviteByToken, staffInvitePath } from '@/lib/eventStaffInvites';
import TakeJob from './TakeJob';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Help run an event', robots: { index: false, follow: false } };

const JOBS: Record<string, { name: string; does: string }> = {
  editor: { name: 'Board editor', does: 'You build and edit this event\u2019s tiles.' },
  treasurer: { name: 'Board treasurer', does: 'You collect this event\u2019s sign-up fees and pay out its prizes.' },
  settings: { name: 'Settings editor', does: 'You change how this event is set up: its look, dates, sign-ups, teams, rules and chat.' },
};

/** What a board-job link opens (lib/eventStaffInvites): which event, which job, and one button. */
export default async function StaffInvitePage({ params }: { params: Promise<{ eventId: string; token: string }> }) {
  const { eventId, token } = await params;
  const id = parseInt(eventId, 10);
  const invite = Number.isInteger(id) ? await staffInviteByToken(id, token) : null;
  const state = inviteState(invite, new Date().getTime());
  const event = state.ok
    // clan-scope: global -- the token names one event, and holding it is what lets an outsider in.
    ? await db.query.events.findFirst({ where: eq(events.id, id), columns: { name: true, clanId: true } })
    : null;

  if (!state.ok || !invite || !event) {
    return (
      <div className="mx-auto max-w-lg rounded-xl border border-card-border bg-card-bg p-8 text-center">
        <h1 className="mb-2 text-lg font-semibold">This link can&apos;t be used</h1>
        <p className="text-sm text-text-muted">{state.ok ? 'That event is no longer here.' : state.message}</p>
      </div>
    );
  }

  // clan-scope: global -- the event above names its own clan; this is only its name.
  const clan = await db.query.hosts.findFirst({ where: eq(hosts.id, event.clanId), columns: { name: true } });
  const user = await verifyUser();
  const job = JOBS[invite.role] ?? JOBS.editor;
  return (
    <div className="mx-auto max-w-lg rounded-xl border border-card-border bg-card-bg p-6 sm:p-8">
      <p className="text-sm text-text-muted">{clan?.name ?? 'A clan'} asked you to help run</p>
      <h1 className="mt-1 break-words text-2xl font-bold">{event.name}</h1>
      <div className="mt-5 rounded-lg border border-card-border bg-brown-dark/50 p-4">
        <p className="font-semibold text-gold">{job.name}</p>
        <p className="mt-1 text-sm text-text-muted">
          {job.does}{' '}
          Only on this event. You do not join the clan.
        </p>
      </div>
      <div className="mt-5">
        {user && user.userId > 0 ? (
          <TakeJob eventId={id} token={token} />
        ) : (
          // clan-prefix: platform -- the Discord start is the platform's; the return path is this page.
          <a
            href={discordStartHref(staffInvitePath(id, token))}
            className="inline-flex min-h-11 items-center rounded-lg bg-gold px-5 text-sm font-semibold text-brown-dark hover:bg-gold-light"
          >
            Sign in with Discord to accept
          </a>
        )}
      </div>
    </div>
  );
}
