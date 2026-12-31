'use client';

import type { ReactNode, Ref } from 'react';
import ClanLink from '@/components/ClanLink';

interface Props {
  ref?: Ref<HTMLDivElement>;
  eventId: number;
  /** 'in' = approved, 'waiting' = the hosts still decide, 'held' = staff have to confirm the character first. */
  state: 'in' | 'waiting' | 'held';
  /** What the last press of the save button did, or null on a normal visit. */
  justSaved: 'joined' | 'updated' | null;
  /** The characters they entered. */
  names: string[];
  team: { name: string; color: string } | null;
  /** Not on a team yet: the one they go onto when the hosts say yes, where that is known. */
  heading: { name: string; color: string } | null;
  fee: number | null;
  feeStatus: string | null;
  startDate: string | null;
  deadline: string | null;
  needsPlugin: boolean;
  canChange: boolean;
  formOpen: boolean;
  onChange: () => void;
  onWithdraw: (() => void) | null;
  withdrawing: boolean;
  error: string | null;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * "Am I signed up?", answered first. Once somebody is in, this is the page: who they play as, for which
 * team, and what is left to do. The form they filled in is behind "Change my sign-up".
 */
export default function SignedUpCard({
  ref,
  eventId,
  state,
  justSaved,
  names,
  team,
  heading,
  fee,
  feeStatus,
  startDate,
  deadline,
  needsPlugin,
  canChange,
  formOpen,
  onChange,
  onWithdraw,
  withdrawing,
  error,
}: Props) {
  const isIn = state === 'in';
  const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? 'You');
  const plays = names.length === 1 ? 'is playing' : 'are playing';
  const unpaid = !!fee && (feeStatus == null || feeStatus === 'pending');

  const steps: ReactNode[] = [];
  if (unpaid) steps.push(<>Pay the {fee.toLocaleString()} gp fee in game, then say who you paid below.</>);
  if (needsPlugin) {
    steps.push(
      <>
        Run the Anvil plugin in RuneLite so your drops and levels count by themselves.{' '}
        <ClanLink href="/guide/plugin" className="text-gold hover:underline">
          How to set it up
        </ClanLink>
      </>,
    );
  }

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="status"
      className={`rounded-xl border p-5 outline-none ${
        isIn ? 'border-accent-green/40 bg-accent-green/10' : 'border-gold/40 bg-gold/10'
      }`}
    >
      {justSaved === 'updated' && (
        <p className="mb-3 text-sm font-medium text-accent-green-light">Your changes are saved.</p>
      )}
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border ${
            isIn ? 'border-accent-green/50 text-accent-green-light' : 'border-gold/50 text-gold'
          }`}
        >
          <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            {isIn ? <path d="M4.5 10.5l3.6 3.6 7.4-8" /> : <path d="M10 5.2V10l3 2" />}
          </svg>
        </span>
        <div className="min-w-0">
          <h2 className={`text-xl font-bold ${isIn ? 'text-accent-green-light' : 'text-gold'}`}>
            {isIn ? 'You’re signed up' : 'Sign-up sent'}
          </h2>
          <p className="mt-0.5 break-words text-sm">
            {isIn ? (
              <>
                <strong className="font-semibold">{who}</strong> {plays}
                {team && (
                  <>
                    {' '}for <strong className="font-semibold" style={{ color: team.color }}>{team.name}</strong>
                  </>
                )}
                .
              </>
            ) : state === 'held' ? (
              <>It’s held until this clan’s staff confirm {who} is yours. Signing in to the Anvil plugin on it confirms it at once.</>
            ) : (
              <>
                The hosts still need to approve <strong className="font-semibold">{who}</strong>.
                {heading && (
                  <>
                    {' '}After that you play for <strong className="font-semibold" style={{ color: heading.color }}>{heading.name}</strong>.
                  </>
                )}
              </>
            )}
          </p>
          <p className="mt-1 text-sm text-text-muted" suppressHydrationWarning>
            {startDate ? `Starts ${when(startDate)}.` : 'The hosts will set a start time.'}
            {isIn && !team ? ' Your team shows here once you’re on one.' : ''}
          </p>
        </div>
      </div>

      {steps.length > 0 && (
        <div className="mt-4 border-t border-card-border pt-3">
          <h3 className="text-sm font-semibold">Still to do</h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-text-muted">
            {steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      )}

      {error && <p className="mt-3 text-sm text-red-400">{error}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <ClanLink
          href={`/events/${eventId}`}
          className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark transition-colors hover:bg-gold-light"
        >
          Go to the event
        </ClanLink>
        {!formOpen && (
          <button
            type="button"
            onClick={onChange}
            className="rounded-lg border border-card-border px-4 py-2 text-sm font-medium transition-colors hover:border-gold/40"
          >
            {canChange ? 'Change my sign-up' : 'See my answers'}
          </button>
        )}
        {onWithdraw && (
          <button
            type="button"
            onClick={onWithdraw}
            disabled={withdrawing}
            className="px-3 py-2 text-sm font-medium text-red-400 transition-colors hover:text-red-300 disabled:opacity-50"
          >
            {withdrawing ? 'Withdrawing…' : 'Withdraw'}
          </button>
        )}
      </div>
      {canChange && !formOpen && deadline && (
        <p className="mt-2 text-xs text-text-muted" suppressHydrationWarning>
          You can change this until {when(deadline)}.
        </p>
      )}
    </div>
  );
}
