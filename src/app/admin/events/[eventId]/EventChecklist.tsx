'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import CopyLinkButton from '@/components/CopyLinkButton';
import FinalHourButton from '@/components/FinalHourButton';
import { useDialog } from '@/components/Confirm';
import { beacon } from '@/components/GuidedFlow';
import { revealHash } from '@/components/HashReveal';
import Switch from '@/components/Switch';
import { clanFetch } from '@/lib/clanFetch';
import type { FlowView } from '@/lib/guidedFlow';
import type { EventStage } from '@/lib/eventStage';
import type { Event } from '@/lib/types';
import { useStartNow } from './EventNextStep';

/** Fired on `window` when this card changed who is on which team, so the Teams page reloads its rosters. */
export const TEAMS_CHANGED = 'anvil:teams-changed';

/** Something on the board that needs a look before (or while) it runs. */
export interface ChecklistIssue {
  key: string;
  /** `problem`: it will go wrong as it is. `check`: fine on purpose, worth a second look otherwise. */
  tone: 'problem' | 'check';
  title: string;
  detail: string;
  href: string;
  action: string;
}

/**
 * The event home's one checklist: the next step of running the event, then anything else that is
 * not done or will go wrong, each with one action. Nothing passive gets a row. With nothing to do it
 * shrinks to one quiet line.
 *
 * It replaced two cards that sat on top of each other here: the "Run an event" guide strip and a
 * "Worth checking before the start" list that mostly confirmed things that were fine, plus a row of
 * shortcut buttons. The steps themselves still come from lib/guidedFlows/runEvent, so this card, the
 * readiness gate and the Teams page never disagree about what is next.
 */
export default function EventChecklist({
  view,
  event,
  stage,
  tileCount,
  issues,
  discordReady,
  onEventChange,
}: {
  /** The "Run an event" flow, or null where it doesn't apply (a friends event). */
  view: FlowView | null;
  event: Event;
  stage: EventStage;
  tileCount: number;
  issues: ChecklistIssue[];
  /** The clan has a bingo channel to post to, so the Discord test is offered. */
  discordReady: boolean;
  onEventChange: (e: Event) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { confirm } = useDialog();
  const starter = useStartNow(event.id, onEventChange);
  // Start now was pressed (or the start time came) and the starting stats are still being read
  // (lib/startHoldRules): say so, and look again until it is live.
  const holding = stage === 'build' && !!event.startLinesHeldFrom;
  useEffect(() => {
    if (!holding) return;
    const every = setInterval(() => router.refresh(), 5_000);
    return () => clearInterval(every);
  }, [holding, router]);
  const [teaming, setTeaming] = useState(false);
  const [error, setError] = useState('');
  // The reveal row stays after it is switched on here, so the switch doesn't vanish under the cursor.
  const [revealTouched, setRevealTouched] = useState(false);
  const [savingReveal, setSavingReveal] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testStatus, setTestStatus] = useState('');

  const build = stage === 'build';
  const cur = view && !view.complete ? view.current : null;
  const ready = build && cur?.key === 'start' && !cur.blocked;
  // A running event with nothing flagged: the standings and activity under it are the news.
  const idle = !!cur?.idle && !cur.blocked;
  const revealed = !!event.tilesRevealed;
  const showReveal = build && tileCount > 0 && (!revealed || revealTouched);
  const usesSignups = event.signupsEnabled !== false;
  const primaryCopies = cur?.action.kind === 'copy';

  // "Team everyone up": seat the pool the way the board's Team placement seats a sign-up. The same
  // request the Teams page's own button sends; that page reloads its rosters on TEAMS_CHANGED.
  async function teamUp() {
    setTeaming(true);
    setError('');
    try {
      const res = await clanFetch(`/api/admin/events/${event.id}/place-pool`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ placement: 'as-set' }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) setError(d.error || 'Could not team everyone up.');
      else if (!d.placed) setError('Nobody is waiting for a team. People who signed up are added once their sign-up is approved.');
      else {
        window.dispatchEvent(new Event(TEAMS_CHANGED));
        router.refresh();
      }
    } catch {
      setError('Could not reach Anvil. Check your connection and try again.');
    } finally {
      setTeaming(false);
    }
  }

  async function setReveal(next: boolean) {
    // Showing the board is public: members can read it, and the reveal is posted. Hiding it is not.
    if (
      next &&
      !(await confirm({
        title: 'Show the board to members now?',
        body: discordReady
          ? 'Members can read every tile before the start, and the board is posted in your Discord.'
          : 'Members can read every tile before the start.',
        confirmLabel: 'Show it',
        tone: 'gold',
      }))
    ) {
      return;
    }
    setSavingReveal(true);
    setError('');
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // Hiding cancels a scheduled reveal too, or the lifecycle tick would open it again within a
        // minute (the same body the Settings page sends).
        body: JSON.stringify({ tilesRevealed: next, ...(!next && event.tilesRevealAt ? { tilesRevealAt: null } : {}) }),
      });
      if (res.ok) {
        setRevealTouched(true);
        onEventChange(await res.json());
      } else {
        setError((await res.json().catch(() => ({}))).error || 'Could not change who can see the board.');
      }
    } finally {
      setSavingReveal(false);
    }
  }

  async function testReveal() {
    setTesting(true);
    setTestStatus('');
    try {
      const res = await clanFetch(`/api/admin/events/${event.id}/test-board-reveal`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      setTestStatus(res.ok ? 'Test posted to your bingo channel. Members still see nothing.' : data.error || 'Could not post the test.');
    } finally {
      setTesting(false);
    }
  }

  const shortcuts = build
    ? [
        // Ready to go, the sign-up link has done its job: the useful post now is the countdown.
        ready && discordReady && !!event.startDate ? (
          <FinalHourButton key="soon" eventId={event.id} className={QUIET_BTN} />
        ) : (
          usesSignups && !primaryCopies && (
            <CopyLinkButton key="copy" path={`/events/${event.id}/signup`} label="Copy sign-up link" className={QUIET_BTN} />
          )
        ),
        discordReady && tileCount > 0 && (
          <button key="test" type="button" onClick={testReveal} disabled={testing} className={QUIET_BTN}>
            {testing ? 'Posting…' : 'Test the board post in Discord'}
          </button>
        ),
      ].filter(Boolean)
    : [];

  if (holding) {
    return (
      <section aria-label="Next up" className="overflow-hidden rounded-xl border border-gold/30 bg-card-bg">
        <ul>
          <Row
            tone="next"
            title="Starting"
            detail="Reading everyone’s starting stats. It goes live by itself, usually within a minute and five at most. You can leave this page."
            action={<span role="status" className="text-sm text-gold">Reading stats…</span>}
          />
        </ul>
      </section>
    );
  }

  const hasRows = (!!cur && !idle) || issues.length > 0 || showReveal;
  if (!hasRows && shortcuts.length === 0) {
    return idle && cur ? <QuietLine>{cur.sentence}</QuietLine> : null;
  }

  // The step's button: where it goes, or what it does here.
  const link = cur?.blocked ? cur.blocked.fix : cur?.action.kind === 'link' ? cur.action : null;
  const onStep = () => view && cur && beacon('step', view.key, cur.key);
  let stepAction: React.ReactNode = null;
  if (cur && link) {
    stepAction = (
      <ClanLink
        href={link.anchor ? `${link.href}#${link.anchor}` : link.href}
        className={PRIMARY_BTN}
        onClick={() => {
          onStep();
          if (link.anchor && samePage(pathname, link.href)) revealHash(`#${link.anchor}`);
        }}
      >
        {link.label}
      </ClanLink>
    );
  } else if (cur?.action.kind === 'copy') {
    stepAction = (
      <span onClickCapture={onStep}>
        <CopyLinkButton path={cur.action.path} label={cur.action.label} className={PRIMARY_BTN} />
      </span>
    );
  } else if (cur?.action.kind === 'custom') {
    const id = cur.action.id;
    const busy = starter.starting || teaming;
    stepAction = (
      <button
        type="button"
        disabled={busy}
        className={PRIMARY_BTN}
        onClick={() => {
          onStep();
          if (id === 'start') void starter.start();
          if (id === 'team-up') void teamUp();
        }}
      >
        {busy ? 'Working…' : cur.action.label}
      </button>
    );
  }

  const failure = error || starter.error;

  return (
    <section aria-label="Next up" className="overflow-hidden rounded-xl border border-gold/30 bg-card-bg">
      <ul className="divide-y divide-card-border/70">
        {cur && !idle && (
          <Row
            tone={ready ? 'ready' : cur.blocked ? 'problem' : 'next'}
            title={ready ? 'Ready to start' : cur.title}
            detail={
              ready
                ? event.startDate
                  ? 'It opens by itself at the start time, or start it now.'
                  : 'Set a start time, or start it now.'
                : cur.blocked
                  ? cur.blocked.reason
                  : cur.sentence
            }
            aside={
              !ready && view ? (
                <span className="whitespace-nowrap">
                  Step {view.stepNumber} of {view.total}
                  {cur.guideHref && (
                    <>
                      {', '}
                      <ClanLink href={cur.guideHref} className="text-gold hover:text-gold-light">
                        how this works
                      </ClanLink>
                    </>
                  )}
                </span>
              ) : null
            }
            action={stepAction}
          />
        )}
        {issues.map((i) => (
          <Row
            key={i.key}
            tone={i.tone}
            title={i.title}
            detail={i.detail}
            action={
              <ClanLink href={i.href} className={QUIET_BTN}>
                {i.action}
              </ClanLink>
            }
          />
        ))}
        {showReveal && (
          <Row
            tone={revealed ? 'ready' : 'check'}
            title={revealed ? 'Members can see the tiles' : 'Tiles are hidden from members'}
            detail={
              revealed
                ? 'They can read the board before the start.'
                : event.tilesRevealAt
                  ? 'They are shown at the time set under Settings, Board.'
                  : 'They are shown when the event starts. Switch on to let members read them early.'
            }
            action={
              <Switch checked={revealed} disabled={savingReveal} onChange={setReveal} className="min-h-11 px-1 text-sm">
                Show to members
              </Switch>
            }
          />
        )}
      </ul>
      {(shortcuts.length > 0 || failure || testStatus) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-card-border/70 bg-black/10 px-5 py-3">
          {shortcuts}
          {testStatus && <span className="text-xs text-text-muted">{testStatus}</span>}
          {failure && (
            <p role="alert" className="w-full text-sm text-red-400">
              {failure}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

const PRIMARY_BTN = 'molten-btn inline-flex min-h-11 items-center !px-4 !py-2 text-sm';
const QUIET_BTN =
  'inline-flex min-h-11 items-center rounded-lg border border-card-border px-3 text-sm text-text-muted transition-colors hover:border-gold/50 hover:text-gold disabled:opacity-50';

type Tone = 'next' | 'problem' | 'check' | 'ready';

function Row({
  tone,
  title,
  detail,
  aside,
  action,
}: {
  tone: Tone;
  title: string;
  detail: string;
  aside?: React.ReactNode;
  action: React.ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
      <span aria-hidden className={`mt-0.5 h-2.5 w-2.5 shrink-0 self-start rounded-full ${DOT[tone]}`} />
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className={`text-sm font-semibold ${tone === 'problem' ? 'text-amber-300' : ''}`}>{title}</h2>
          {aside && <span className="text-xs text-text-muted">{aside}</span>}
        </div>
        <p className="mt-0.5 max-w-[68ch] text-[13px] leading-relaxed text-text-muted">{detail}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </li>
  );
}

const DOT: Record<Tone, string> = {
  next: 'bg-gold',
  problem: 'bg-amber-400',
  check: 'border border-text-muted/60',
  ready: 'bg-accent-green',
};

function QuietLine({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2.5 text-sm text-text-muted">
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-accent-green" />
      {children}
    </p>
  );
}

/** Is the address bar already on `href` (which carries no clan prefix, while the address may)? */
function samePage(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  const here = pathname.replace(/\/$/, '');
  const there = href.split('?')[0].replace(/\/$/, '');
  return there === '' ? here === '' : here.endsWith(there);
}
