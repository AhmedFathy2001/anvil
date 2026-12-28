'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { AskBody } from '@/components/AskToJoinDrawer';
import ClanLink from '@/components/ClanLink';
import JoinPathBar from '@/components/JoinPathBar';
import { clanFetch } from '@/lib/clanFetch';
import type { JoinStep } from '@/lib/joining';

import TrialClient from './TrialClient';

const AT: Record<JoinStep, number> = { ask: 0, wait: 0, trial: 1, no: 1, pass: 2, in: 3 };
const BOX = 'rounded-xl border bg-card-bg p-5';
const LINK = 'inline-flex min-h-10 items-center font-semibold text-gold underline underline-offset-2 hover:text-gold-light';

/** The applicant's side of joining: where they are, and the one thing to do next. */
export default function JoinClient({
  clan,
  step,
  rsn,
  passed,
  words,
  onlineAt,
  trials,
  invite,
  events,
  now,
}: {
  clan: { slug: string; name: string; home: string };
  step: JoinStep;
  rsn: string | null;
  /** Through a trial; otherwise staff simply said yes. */
  passed: boolean;
  words: string | null;
  onlineAt: string | null;
  trials: boolean;
  invite: string | null;
  events: { id: number; name: string; href: string }[];
  now: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readTrial, setReadTrial] = useState(false);
  const here = `/clans/join/${clan.slug}`;
  const told = onlineAt != null && now - Date.parse(onlineAt) < 3_600_000;
  const refresh = () => router.refresh();

  async function online() {
    setBusy(true);
    setError(null);
    const res = await clanFetch(`/api/clans/${encodeURIComponent(clan.slug)}/join`, { method: 'POST' }).catch(() => null);
    if (!res?.ok) setError(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That did not send. Try again.');
    refresh();
    setBusy(false);
  }

  const discord = invite && (
    <a href={invite} target="_blank" rel="noopener noreferrer" className={LINK}>
      Open the invite
    </a>
  );

  return (
    <div data-testid="join-page" data-step={step}>
      <p className="text-[14px] text-text-muted">{clan.name}</p>
      <h1 className="mb-5 text-[26px] font-bold leading-tight">Joining the clan</h1>
      <JoinPathBar step={AT[step]} names={['Ask', trials || step === 'trial' || step === 'no' ? 'Trial' : 'They answer', 'Get in', 'In the clan']} />

      <div className="grid gap-4">
        {(step === 'ask' || step === 'wait') && (
          <section className={`${BOX} border-card-border`}>
            <h2 className="mb-3 text-[18px] font-semibold">{step === 'wait' ? 'Sent. Their staff are reading it.' : `Ask to join ${clan.name}`}</h2>
            <AskBody key={step} clan={clan} returnTo={here} onChange={refresh} />
          </section>
        )}
        {(step === 'ask' || step === 'wait') && trials && (
          <section className={`${BOX} border-card-border`}>
            <h2 className="text-[18px] font-semibold">There is a trial</h2>
            <p className="mb-2 mt-1 text-[14px] text-text-muted">See what they look for before you start. You can also send it in from here.</p>
            <button type="button" aria-expanded={readTrial} onClick={() => setReadTrial(!readTrial)} className="min-h-10 rounded-lg border border-card-border px-4 text-[14px] font-semibold hover:border-gold/50 hover:text-gold">
              {readTrial ? 'Hide the trial' : 'See the trial'}
            </button>
            {readTrial && (
              <div className="mt-5 border-t border-card-border pt-5">
                <TrialClient slug={clan.slug} onChange={refresh} />
              </div>
            )}
          </section>
        )}

        {step === 'trial' && discord && (
          <section className={`${BOX} border-card-border`}>
            <h2 className="text-[18px] font-semibold">Join their Discord</h2>
            <p className="mt-1 text-[14px] text-text-muted">That is where you plan the trial with their staff.</p>
            {discord}
          </section>
        )}
        {(step === 'trial' || step === 'no') && <TrialClient slug={clan.slug} onChange={refresh} />}

        {step === 'pass' && (
          <section className={`${BOX} border-gold/40`}>
            <h2 className="text-[22px] font-bold">{passed ? 'You passed. Now get in.' : 'They said yes. Now get in.'}</h2>
            {words && <p className="mt-1.5 text-[15px]">“{words}”</p>}
            <ol className="mt-4 grid list-decimal gap-4 pl-5">
              {invite && (
                <li>
                  <b>Join their Discord</b>
                  <p className="text-[14px] text-text-muted">That is where they plan everything.</p>
                  {discord}
                </li>
              )}
              <li>
                <b>Be online for the in-game invite</b>
                <p className="text-[14px] text-text-muted">Staff add {rsn ?? 'you'} in game. Tell them when you are on.</p>
                <button type="button" disabled={busy} onClick={online} className={`mt-2 min-h-11 rounded-lg px-4 text-[14px] font-semibold disabled:opacity-50 ${told ? 'border border-card-border text-[#86e0b4]' : 'bg-gold text-brown-dark hover:bg-gold-light'}`}>
                  {told ? 'They know you are online' : 'I am online now'}
                </button>
                {error && <p className="mt-1.5 text-[13.5px] text-[#ff9b8f]">{error}</p>}
              </li>
            </ol>
            <p className="mt-4 text-[14px] text-text-muted">Anvil notices by itself when you are in.</p>
          </section>
        )}

        {step === 'in' && (
          <section className={`${BOX} border-gold/40`}>
            <h2 className="text-[22px] font-bold">You are in {clan.name}</h2>
            <p className="mt-1 text-[14px] text-text-muted">{rsn ? `${rsn} is on their member list.` : 'You are on their member list.'}</p>
            {events.map((e) => (
              <div key={e.id} className="mt-3 border-t border-card-border pt-3">
                <b>{e.name} is open for sign-ups</b>
                <p className="text-[14px] text-text-muted">Sign up and it tracks you by itself.</p>
                <ClanLink href={e.href} className={LINK}>
                  See the event
                </ClanLink>
              </div>
            ))}
            <div className="mt-3 border-t border-card-border pt-3">
              <b>Look around</b>
              <p className="text-[14px] text-text-muted">What is on, who is playing, and what each rank needs.</p>
              <ClanLink href={clan.home} className={LINK}>
                Open the clan home
              </ClanLink>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
