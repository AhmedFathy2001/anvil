'use client';

import DialogFrame from '@/components/DialogFrame';
import SignupFeeControls from '@/components/SignupFeeControls';
import type { SurveyQuestionView } from '@/lib/survey';
import { formatHoursRange, type SignupProfile } from '@/lib/signup';
import type { PTPlayer, PTTeam } from './PlayersTeamsClient';

/** The parts of a sign-up row (api/admin/events/[id]/signups) this panel shows. */
export interface DrawerSignup {
  id: number;
  status: string;
  signedUpAt: string;
  account: { id: number; rsn: string };
  guest: boolean | null;
  profile?: SignupProfile;
  requestedTeam: { id: number; name: string; color: string } | null;
  fee: {
    id: number;
    amount: number;
    status: string;
    customAmount?: number | null;
    collectedByUserId: number | null;
    reportedCollectorUserId?: number | null;
    proofBlobUrl?: string | null;
    confirmedAt?: string | null;
    confirmationsCount?: number;
    notes?: string | null;
  } | null;
}

export interface DrawerActions {
  move: (teamId: number | null) => void;
  makeCaptain: (t: PTTeam) => void;
  stopCaptain: (t: PTTeam) => void;
  /** Repairs (they were on the old Teams page): the character's name, and the stats progress counts from. */
  editName: () => void;
  editStartingStats: () => void;
  rereadStats: () => void;
  bench: (on: boolean) => void;
  reset: (how: 'reset' | 'sub-clear' | 'pool' | 'drop') => void;
  approve: () => void;
  reject: () => void;
  /** For a sign-up that was let in but has no player on the board. */
  putOnBoard: () => void;
  removeSignup: () => void;
  reloadSignups: () => void;
}

/**
 * One person on this board, everything about them in one place: their team, what they answered when
 * they signed up, their entry fee, and every change staff can make. Opened by clicking them anywhere
 * on Players & teams, so nothing about a player lives on another page.
 */
export default function PlayerDrawer({
  player,
  signup,
  teams,
  captainOf,
  questions,
  started,
  drafting,
  locked,
  busy,
  viewer,
  actions,
  onClose,
}: {
  player: PTPlayer | null;
  signup: DrawerSignup | null;
  teams: PTTeam[];
  captainOf: PTTeam | null;
  questions: SurveyQuestionView[];
  started: boolean;
  drafting: boolean;
  locked: boolean;
  busy: boolean;
  viewer: { role: string; id: number; confirmationsRequired: number };
  actions: DrawerActions;
  onClose: () => void;
}) {
  const name = player?.name ?? signup?.account.rsn ?? '';
  const team = player?.teamId != null ? teams.find((t) => t.id === player.teamId) ?? null : null;
  const can = !locked && !busy;
  const btn = 'rounded-lg border border-card-border px-3 py-1.5 text-xs hover:border-gold/40 hover:text-gold disabled:opacity-40 disabled:hover:border-card-border disabled:hover:text-inherit';
  const danger = 'rounded-lg border border-card-border px-3 py-1.5 text-xs hover:border-red-400/50 hover:text-red-300 disabled:opacity-40';
  const p = signup?.profile;
  const answered = questions.filter((q) => {
    const a = p?.answers?.[String(q.id)];
    return a != null && !(Array.isArray(a) && a.length === 0);
  });
  const facts: [string, string | null | undefined][] = p
    ? [
        ['Active a day', formatHoursRange(p.activeDailyHours)],
        ['Active a week', formatHoursRange(p.activeWeeklyHours)],
        ['AFK a day', formatHoursRange(p.afkDailyHours)],
        ['Timezone', p.timezone],
      ]
    : [];

  return (
    <DialogFrame
      dirty={false}
      onClose={onClose}
      ariaLabel={name}
      overlayClassName="fixed inset-0 z-[60] flex justify-end bg-black/50"
      panelClassName="flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-card-border bg-card-bg shadow-2xl"
    >
      {(close) => (
        <>
          <header className="sticky top-0 z-10 flex items-start gap-3 border-b border-card-border bg-card-bg px-5 py-4">
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-lg font-semibold">{name}</h2>
              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-text-muted">
                {team ? (
                  <>
                    <span className="h-2 w-2 rounded-full" style={{ background: team.color }} />
                    {team.name}
                  </>
                ) : player ? (
                  'No team yet'
                ) : signup?.status === 'approved' ? (
                  'Signed up, not on the board'
                ) : (
                  'Waiting for an OK'
                )}
                {captainOf && <span className="rounded-full border border-gold/40 px-1.5 text-gold">Captain of {captainOf.name}</span>}
                {player?.benched && <span>Benched</span>}
                {signup?.guest && <span>Guest</span>}
              </p>
            </div>
            <button type="button" onClick={close} aria-label="Close" className="rounded-md px-2 py-1 text-text-muted hover:text-foreground">
              ✕
            </button>
          </header>

          <div className="flex flex-col gap-6 px-5 py-5">
            {signup?.status === 'pending' && (
              <section className="rounded-xl border border-gold/40 bg-gold/5 p-4">
                <p className="text-sm">
                  Signed up and waiting for an OK.{signup.requestedTeam ? ` Wants ${signup.requestedTeam.name}.` : ''}
                </p>
                <div className="mt-3 flex gap-2">
                  <button type="button" disabled={!can} onClick={actions.approve} className="rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-600 disabled:opacity-50">
                    Let in
                  </button>
                  <button type="button" disabled={!can} onClick={actions.reject} className={danger}>
                    Say no
                  </button>
                </div>
              </section>
            )}

            {!player && signup?.status === 'approved' && !locked && (
              <section className="flex flex-col gap-2">
                <Row label="Put them on the board" blurb="They were let in, but they are not playing yet." onClick={actions.putOnBoard} disabled={!can || drafting} cls={btn} />
                <Row label="Remove from the event" blurb="Closes their sign-up." onClick={actions.removeSignup} disabled={!can} cls={danger} />
              </section>
            )}

            {player && (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-dim">Team</h3>
                {drafting ? (
                  <p className="text-sm text-text-muted">Teams change through the draft while it is on.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {teams
                      .filter((t) => !t.outRound)
                      .map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          disabled={!can || t.id === player.teamId}
                          onClick={() => actions.move(t.id)}
                          className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${t.id === player.teamId ? 'border-gold/50 bg-gold/10 text-gold' : 'border-card-border hover:border-gold/40'} disabled:cursor-default`}
                        >
                          <span className="h-2 w-2 rounded-full" style={{ background: t.color }} />
                          {t.name}
                        </button>
                      ))}
                    {player.teamId != null && !captainOf && (
                      <button type="button" disabled={!can} onClick={() => actions.move(null)} className={btn}>
                        No team
                      </button>
                    )}
                  </div>
                )}
                {!drafting && (
                  <div className="mt-3">
                    {player.userId == null ? (
                      <p className="text-xs text-text-muted">To captain a team they need to sign in to Anvil once.</p>
                    ) : team && team.captainUserId !== player.userId ? (
                      <button type="button" disabled={!can} onClick={() => actions.makeCaptain(team)} className={btn}>
                        Make captain of {team.name}
                      </button>
                    ) : captainOf ? (
                      <button type="button" disabled={!can} onClick={() => actions.stopCaptain(captainOf)} className={btn}>
                        No longer captain
                      </button>
                    ) : null}
                  </div>
                )}
              </section>
            )}

            {(facts.some(([, v]) => v) || answered.length > 0 || p?.notes) && (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-dim">What they said when signing up</h3>
                {facts.some(([, v]) => v) && (
                  <dl className="mb-3 grid grid-cols-2 gap-2">
                    {facts
                      .filter(([, v]) => v)
                      .map(([k, v]) => (
                        <div key={k} className="rounded-lg border border-card-border px-3 py-2">
                          <dt className="text-[11px] text-text-dim">{k}</dt>
                          <dd className="text-sm">{v}</dd>
                        </div>
                      ))}
                  </dl>
                )}
                <div className="flex flex-col gap-3">
                  {answered.map((q) => {
                    const a = p!.answers![String(q.id)];
                    return (
                      <div key={q.id}>
                        <div className="text-xs text-text-muted">{q.prompt}</div>
                        <p className="mt-0.5 whitespace-pre-wrap text-sm">{Array.isArray(a) ? a.join(', ') : q.type === 'rating' ? `${a} of 5` : String(a)}</p>
                      </div>
                    );
                  })}
                  {p?.notes && (
                    <div>
                      <div className="text-xs text-text-muted">Notes</div>
                      <p className="mt-0.5 whitespace-pre-wrap text-sm">{p.notes}</p>
                    </div>
                  )}
                </div>
              </section>
            )}

            {signup?.fee && (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-dim">Entry fee</h3>
                <SignupFeeControls
                  fee={signup.fee as never}
                  viewerRole={viewer.role}
                  viewerId={viewer.id}
                  confirmationsRequired={viewer.confirmationsRequired}
                  onChanged={actions.reloadSignups}
                />
              </section>
            )}

            {player && !locked && (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-dim">Fix a mistake</h3>
                <div className="flex flex-col gap-2">
                  <Row label="Name or Discord" blurb="A renamed character, or the wrong account linked." onClick={actions.editName} disabled={!can} cls={btn} />
                  {started && player.teamId != null && (
                    <>
                      <Row label="Starting stats" blurb="Progress counts from these. Set them by hand." onClick={actions.editStartingStats} disabled={!can} cls={btn} />
                      <Row label="Re-read from hiscores" blurb="Take their stats as they are now and count from there." onClick={actions.rereadStats} disabled={!can} cls={btn} />
                    </>
                  )}
                </div>
              </section>
            )}

            {player && !locked && (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-dim">{started ? 'During the event' : 'Take them off'}</h3>
                <div className="flex flex-col gap-2">
                  {started && (
                    <Row
                      label={player.benched ? 'Back in' : 'Bench, keep their points'}
                      blurb={player.benched ? 'They count again from now.' : 'What they have done still counts for the team. Nothing new counts until they are back.'}
                      onClick={() => actions.bench(!player.benched)}
                      disabled={!can}
                      cls={btn}
                    />
                  )}
                  {started && (
                    <Row label="Bench and clear their points" blurb="Their tiles reopen and their proofs stop counting. Cannot be undone." onClick={() => actions.reset('sub-clear')} disabled={!can} cls={danger} />
                  )}
                  {started && (
                    <Row label="Start them from zero" blurb="Same as above, but they stay in and keep playing." onClick={() => actions.reset('reset')} disabled={!can} cls={danger} />
                  )}
                  <Row
                    label={started ? 'Off the team' : 'Back to waiting for a team'}
                    blurb={started ? 'Their points are cleared and they wait without a team.' : 'They stay on the board without a team.'}
                    onClick={() => (started ? actions.reset('pool') : actions.move(null))}
                    disabled={!can || player.teamId == null || !!captainOf}
                    cls={danger}
                  />
                  <Row label="Remove from the event" blurb={started ? 'Gone from the board, with their points.' : 'Gone from the board.'} onClick={() => actions.reset('drop')} disabled={!can} cls={danger} />
                </div>
              </section>
            )}
          </div>
        </>
      )}
    </DialogFrame>
  );
}

function Row({ label, blurb, onClick, disabled, cls }: { label: string; blurb: string; onClick: () => void; disabled: boolean; cls: string }) {
  return (
    <div className="flex items-center gap-3">
      <button type="button" disabled={disabled} onClick={onClick} className={`${cls} shrink-0`}>
        {label}
      </button>
      <span className="text-xs text-text-muted">{blurb}</span>
    </div>
  );
}
