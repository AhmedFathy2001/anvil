'use client';

import ClanLink from '@/components/ClanLink';
import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import DialogFrame from '@/components/DialogFrame';
import Input from '@/components/Input';
import Select from '@/components/Select';
import Textarea from '@/components/Textarea';
import ImageUpload from '@/components/ImageUpload';
import DateTimePicker from '@/components/DateTimePicker';
import type { GoalLine } from '@/lib/goalBoardView';
import type { ViewerState } from '@/lib/goalViewers';
import { CALL_LEAD_MS, MAX_CHEER } from '@/lib/goalViewerRules';
import { GOAL_ADD_KINDS, GOAL_RAIDS, shortGp, type GoalAddKind } from '@/lib/goalEditorRules';

export interface GoalOptions {
  skills: string[];
  bosses: { key: string; label: string }[];
  caTiers: string[];
  clogPages: string[];
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The goals as item slots. A finished goal lights up in a gold frame; an unfinished one shows its
 * progress along the slot's floor. Anyone clicks a slot to join in (call it as the next one done, cheer it
 * once done: lib/goalViewers); the owner's pencil edits it, and an empty slot at the end adds one.
 */
export default function GoalGrid({
  boardId,
  goals,
  versus,
  canEdit,
  locked,
  options,
  viewers,
  signedIn,
  loginHref,
  invite,
}: {
  boardId: number;
  goals: GoalLine[];
  versus: boolean;
  canEdit: boolean;
  /** A started head-to-head race: its goals are fixed. */
  locked: boolean;
  options: GoalOptions;
  viewers: ViewerState;
  signedIn: boolean;
  loginHref: string;
  /** The owner lets the one-time "make a board of your own" line show after a viewer's call. */
  invite: boolean;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | 'add' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function call(method: 'POST' | 'PATCH' | 'DELETE', body?: object, query = '') {
    const res = await fetch(`/api/goals/boards/${boardId}/goals${query}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data: { error?: string } = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? 'That didn’t work. Try again.');
  }

  async function act(key: number, body: Record<string, unknown>) {
    await run(key, async () => {
      const res = await fetch(`/api/goals/boards/${boardId}/viewers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const data: { error?: string } = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'That didn’t work. Try again.');
    });
  }

  async function run(key: number | 'add', fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const editable = canEdit && !locked;
  const editingGoal = goals.find((g) => g.tileId === editing) ?? null;
  const openGoal = goals.find((g) => g.tileId === open) ?? null;
  const popup = !!openGoal || (editable && (!!editingGoal || adding));
  const closePopup = () => (setOpen(null), setEditing(null), setAdding(false), setError(null));
  const totalCalls = goals.reduce((n, g) => n + (g.done ? 0 : viewers.calls[g.tileId] ?? 0), 0);

  return (
    <div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
        {goals.map((g) => (
          <li key={g.tileId}>
            <GoalSlot
              goal={g}
              versus={versus}
              busy={busy === g.tileId}
              selected={editing === g.tileId || open === g.tileId}
              calls={viewers.calls[g.tileId] ?? 0}
              pick={viewers.pick?.tileId === g.tileId}
              totalCalls={totalCalls}
              onOpen={() => (closePopup(), setOpen(g.tileId))}
              onToggle={canEdit && g.manual && !versus ? () => run(g.tileId, () => call('PATCH', { tileId: g.tileId, done: !g.done })) : undefined}
              onEdit={editable ? () => (closePopup(), setEditing(g.tileId)) : undefined}
            />
          </li>
        ))}
        {editable && (
          <li>
            <button
              type="button"
              onClick={() => (closePopup(), setAdding(true))}
              aria-haspopup="dialog"
              className={`flex aspect-square w-full flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed transition-colors ${
                adding ? 'border-gold/60 text-gold' : 'border-white/10 text-text-muted hover:border-gold/50 hover:text-gold'
              }`}
            >
              <span className="text-3xl leading-none" aria-hidden>
                +
              </span>
              <span className="text-sm font-semibold">Add a goal</span>
            </button>
          </li>
        )}
      </ul>
      {openGoal && !editingGoal && (
        <GoalPopup key={`open-${openGoal.tileId}`} label={openGoal.label} error={error} onClose={closePopup}>
          {(close) => (
            <GoalPanel
              goal={openGoal}
              viewers={viewers}
              signedIn={signedIn}
              loginHref={loginHref}
              isOwner={canEdit}
              invite={invite}
              busy={busy === openGoal.tileId}
              onAct={(body) => act(openGoal.tileId, { tileId: openGoal.tileId, ...body })}
              onEdit={editable ? () => (setOpen(null), setEditing(openGoal.tileId)) : undefined}
              onClose={close}
            />
          )}
        </GoalPopup>
      )}
      {editable && editingGoal && (
        <GoalPopup key={`edit-${editingGoal.tileId}`} label={`Edit ${editingGoal.label}`} error={error} guard onClose={closePopup}>
          {(close) => (
            <EditGoal
              goal={editingGoal}
              options={options}
              busy={busy === editingGoal.tileId}
              onCancel={close}
              onSave={(body) =>
                run(editingGoal.tileId, async () => {
                  await call('PATCH', { tileId: editingGoal.tileId, ...body });
                  setEditing(null);
                })
              }
              onRemove={() =>
                run(editingGoal.tileId, async () => {
                  await call('DELETE', undefined, `?tileId=${editingGoal.tileId}`);
                  setEditing(null);
                })
              }
            />
          )}
        </GoalPopup>
      )}
      {editable && adding && (
        <GoalPopup key="add" label="Add a goal" error={error} guard onClose={closePopup}>
          {(close) => (
            <>
              <p className="mb-4 text-[16px] font-semibold">Add a goal</p>
              <AddGoal
                withDate
                options={options}
                busy={busy === 'add'}
                onCancel={close}
                onAdd={(body) =>
                  run('add', async () => {
                    await call('POST', body);
                    setAdding(false);
                  })
                }
              />
            </>
          )}
        </GoalPopup>
      )}
      {goals.length === 0 && !editable && <p className="text-sm text-text-muted">No goals yet.</p>}
      {error && !popup && <p className="mt-3 text-sm text-accent-red">{error}</p>}
    </div>
  );
}

/**
 * The popup a goal opens in, over the board: looking at it, editing it, or adding one. The overlay
 * scrolls rather than the panel, so a date picker inside is never cut off. `guard` asks before a
 * click outside throws away what was typed.
 */
function GoalPopup({
  label,
  error,
  guard = false,
  onClose,
  children,
}: {
  label: string;
  error: string | null;
  guard?: boolean;
  onClose: () => void;
  children: (close: () => void) => React.ReactNode;
}) {
  const [typed, setTyped] = useState(false);
  return (
    <DialogFrame
      dirty={guard && typed}
      onClose={onClose}
      overlayClassName="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm sm:py-[10vh]"
      panelClassName="relative w-full max-w-xl rounded-2xl border border-gold/25 bg-card-bg p-5 shadow-2xl"
      ariaLabel={label}
    >
      {(close) => (
        <div onInput={() => setTyped(true)}>
          {children(close)}
          {error && (
            <p role="alert" className="mt-3 text-sm text-accent-red">
              {error}
            </p>
          )}
        </div>
      )}
    </DialogFrame>
  );
}

const NUDGE_KEY = 'anvil-goals-make-own-seen';
function nudgeSeen(): boolean {
  try {
    return localStorage.getItem(NUDGE_KEY) === '1';
  } catch {
    return true;
  }
}
function markNudgeSeen() {
  try {
    localStorage.setItem(NUDGE_KEY, '1');
  } catch {
    /* private mode: it just shows again next time */
  }
}

/** A goal's icon: game sprites drawn crisp, a picture smooth. */
function GoalArt({ goal, className }: { goal: Pick<GoalLine, 'icon' | 'label' | 'done' | 'percent'>; className: string }) {
  if (!goal.icon) {
    return (
      <span className={`display font-semibold ${goal.done ? 'text-gold' : 'text-white/25'}`} aria-hidden>
        {goal.label.trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- wiki sprites and uploads through our cache
    <img
      src={goal.icon}
      alt=""
      loading="lazy"
      className={`${className} object-contain drop-shadow-[0_3px_3px_rgba(0,0,0,0.85)] ${goal.icon.startsWith('/img/') ? '[image-rendering:pixelated]' : 'rounded-md'} ${
        goal.done || goal.percent > 0 ? '' : 'opacity-85 saturate-[0.7]'
      }`}
    />
  );
}

/** A small icon well, for the header's shelf and the edit panel. */
export function GoalIcon({ goal, size = 'md' }: { goal: Pick<GoalLine, 'icon' | 'label' | 'done' | 'percent'>; size?: 'sm' | 'md' }) {
  const box = size === 'sm' ? 'h-9 w-9 rounded-md text-base' : 'h-14 w-14 rounded-lg text-2xl';
  return (
    <span
      className={`relative flex shrink-0 items-center justify-center overflow-hidden border ${box} ${
        goal.done ? 'border-gold/70 bg-[radial-gradient(circle_at_50%_45%,rgba(212,160,23,0.28),rgba(30,22,12,0.95)_72%)]' : 'border-white/[0.07] bg-[#120e0a]'
      }`}
    >
      <GoalArt goal={goal} className="h-[72%] w-[72%]" />
    </span>
  );
}

/**
 * One goal as a slot on the board: the item in a dark well, a gold frame and glow once it's done,
 * how far along it is as a bar on the slot's floor, and its name and figures underneath.
 */
function GoalSlot({
  goal,
  versus,
  busy,
  selected,
  calls,
  pick,
  totalCalls,
  onOpen,
  onToggle,
  onEdit,
}: {
  goal: GoalLine;
  versus: boolean;
  busy: boolean;
  selected: boolean;
  /** Viewers calling it as the next goal done. */
  calls: number;
  /** Chat's call: the most called goal. */
  pick: boolean;
  /** Open calls across the board, for this goal's share of chat. */
  totalCalls: number;
  onOpen: () => void;
  onToggle?: () => void;
  onEdit?: () => void;
}) {
  const share = totalCalls > 0 ? Math.round((calls / totalCalls) * 100) : 0;
  const bars = versus ? goal.sides : [{ teamId: 0, name: '', percent: goal.percent, color: null as string | null, done: goal.done, text: goal.text }];
  return (
    <div className="group">
      <div
        className={`relative flex aspect-square items-center justify-center overflow-hidden rounded-xl border transition-colors ${
          goal.done
            ? 'border-gold/70 bg-[radial-gradient(circle_at_50%_42%,rgba(212,160,23,0.22),rgba(24,18,10,0.96)_70%)] shadow-[0_0_0_1px_rgba(212,160,23,0.3),0_0_28px_-6px_rgba(212,160,23,0.6)]'
            : `bg-[radial-gradient(circle_at_50%_40%,rgba(255,255,255,0.045),rgba(0,0,0,0)_65%),#16110c] shadow-[inset_0_3px_10px_rgba(0,0,0,0.7)] ${selected ? 'border-gold/60' : pick ? 'border-[#e2683c]/70' : 'border-white/[0.07] group-hover:border-white/15'}`
        }`}
      >
        <button type="button" onClick={onOpen} aria-label={`${goal.label}: join in`} aria-haspopup="dialog" className="absolute inset-0 z-0 cursor-pointer rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" />
        <GoalArt goal={goal} className="pointer-events-none h-[56%] w-[56%] text-4xl" />
        {pick && !goal.done && (
          <span className="pointer-events-none absolute inset-x-0 top-0 bg-[#e2683c] py-0.5 text-center text-[11px] font-bold text-white">Chat&apos;s call</span>
        )}
        {calls > 0 && !goal.done && (
          <span className="pointer-events-none absolute bottom-5 right-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-gold" title={`${calls} calling it`}>
            {calls} calling it
            {share > 0 && <span className="ml-1 font-normal text-text-muted">{share}%</span>}
          </span>
        )}
        {goal.done ? (
          <span className="pointer-events-none absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-gold text-brown-dark" aria-label="Done">
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden>
              <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        ) : (
          !versus &&
          goal.percent > 0 && <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-gold">{goal.percent}%</span>
        )}
        {!goal.done && (
          <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 space-y-1">
            {bars.map((s) => (
              <div key={s.teamId} className="h-1.5 overflow-hidden rounded-full bg-black/60">
                <div className="h-full rounded-full" style={{ width: `${Math.max(s.percent, 0)}%`, background: s.color ?? '#d4a017' }} />
              </div>
            ))}
          </div>
        )}
        {onEdit && (
          <button
            type="button"
            aria-label={`Edit ${goal.label}`}
            onClick={onEdit}
            className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md bg-black/60 text-text-muted opacity-0 transition-opacity hover:text-gold focus:opacity-100 group-hover:opacity-100 max-md:opacity-100"
          >
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden>
              <path d="M10.5 2.5l3 3L6 13H3v-3z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
          </button>
        )}
      </div>
      <p className={`mt-2 text-[14px] font-semibold leading-snug ${goal.done ? 'text-gold' : 'text-foreground'}`} title={goal.description ?? undefined}>
        {goal.label}
      </p>
      {versus ? (
        <div className="mt-0.5 space-y-0.5">
          {goal.sides.map((s) => (
            <p key={s.teamId} className="text-[12px] tabular-nums text-text-muted">
              <span style={{ color: s.color ?? undefined }}>{s.name}</span> {s.done ? 'done' : s.text || 'not yet'}
            </p>
          ))}
        </div>
      ) : (
        <p className="mt-0.5 flex items-baseline gap-2 text-[12px] tabular-nums text-text-muted">
          <span>{goal.done ? (goal.doneOn ? `Done ${goal.doneOn}` : 'Done') : goal.text || 'Not yet'}</span>
          {goal.dueText && <span className={goal.dueText.startsWith('Was') ? 'text-accent-red/80' : 'text-text-dim'}>{goal.dueText}</span>}
          {onEdit && !goal.done && !goal.due && (
            <button type="button" onClick={onEdit} aria-label={`Set a date for ${goal.label}`} className="text-text-dim hover:text-gold">
              Set a date
            </button>
          )}
          {onToggle && (
            <button type="button" disabled={busy} onClick={onToggle} className="font-semibold text-gold hover:text-gold-light disabled:opacity-60">
              {goal.done ? 'Undo' : 'Mark done'}
            </button>
          )}
        </p>
      )}
      <ReqLines reqs={goal.reqs} />
    </div>
  );
}

/** The levels a goal's item needs, each with the character's level (lib/goalLevelReqs). Shown only. */
function ReqLines({ reqs, className = 'mt-1' }: { reqs: GoalLine['reqs']; className?: string }) {
  if (reqs.length === 0) return null;
  return (
    <ul className={`${className} space-y-0.5 text-[11.5px] tabular-nums`} aria-label="Levels it needs">
      {reqs.map((r) => (
        <li key={r.skill} className={r.met ? 'text-accent-green-light' : 'text-text-dim'}>
          {r.text}
        </li>
      ))}
    </ul>
  );
}

/**
 * A goal, opened: what it is, and the viewers' side of it. Before it's done: call it, the one you
 * think gets finished next. Once done: who called it, and the cheers.
 */
function GoalPanel({
  goal,
  viewers,
  signedIn,
  loginHref,
  isOwner,
  invite,
  busy,
  onAct,
  onEdit,
  onClose,
}: {
  goal: GoalLine;
  viewers: ViewerState;
  signedIn: boolean;
  loginHref: string;
  isOwner: boolean;
  invite: boolean;
  busy: boolean;
  onAct: (body: Record<string, unknown>) => void;
  onEdit?: () => void;
  onClose: () => void;
}) {
  const mine = viewers.mine;
  const called = mine?.call === goal.tileId;
  const cheers = viewers.cheers.filter((c) => c.tileId === goal.tileId);
  const [cheer, setCheer] = useState('');
  // "Make your own board": once per viewer, right after their first call, never again.
  const [nudge, setNudgeState] = useState(false);
  const setNudge = (on: boolean) => {
    setNudgeState(on);
    if (on) markNudgeSeen();
  };
  const calls = viewers.calls[goal.tileId] ?? 0;
  const right = viewers.calledRight[goal.tileId] ?? 0;
  const choice = (on: boolean) =>
    `w-full max-w-md rounded-xl border px-4 py-3 text-left transition-colors disabled:opacity-60 ${on ? 'border-gold bg-gold/[0.12] text-gold' : 'border-card-border hover:border-gold/50'}`;
  return (
    <section aria-label={goal.label}>
      <div className="flex items-start gap-3">
        <GoalIcon goal={goal} />
        <div className="min-w-0 flex-1">
          <p className={`text-[16px] font-semibold ${goal.done ? 'text-gold' : ''}`}>{goal.label}</p>
          <p className="text-[13px] text-text-muted">
            {goal.done ? (goal.doneOn ? `Done ${goal.doneOn}` : 'Done') : goal.text || 'Not started yet'}
            {goal.dueText && <span className="ml-2">{goal.dueText}</span>}
          </p>
          <ReqLines reqs={goal.reqs} className="mt-1.5 text-[13px]" />
          {goal.description && <p className="mt-1.5 max-w-[60ch] text-[14px] text-text-muted">{goal.description}</p>}
        </div>
        <button type="button" onClick={onClose} className="text-sm text-text-muted hover:text-gold">
          Close
        </button>
      </div>

      {!goal.done ? (
        <div className="mt-4">
          {signedIn ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (!called && !isOwner && invite && !nudgeSeen()) setNudge(true);
                onAct({ action: called ? 'uncall' : 'call' });
              }}
              className={choice(called)}
              aria-pressed={called}
            >
              <span className="flex items-center justify-between gap-4">
                <span className="text-[16px] font-bold">{called ? 'Your call' : 'Call it'}</span>
                <span className="text-[12px] tabular-nums text-text-muted">{calls === 1 ? '1 person calling it' : `${calls} people calling it`}</span>
              </span>
              <span className="mt-1 block text-[13px] font-normal text-text-muted">
                {called ? 'You’re calling this one. Tap again to take it back.' : 'Lock in the goal you think gets finished next. Get it right and you’re on the board.'}
              </span>
            </button>
          ) : (
            <a href={loginHref} /* clan-prefix: platform -- the apex sign-in */ className="inline-block rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-brown-dark hover:bg-gold-light">
              Sign in to call it
            </a>
          )}
          {nudge && called && (
            <div className="mt-3 flex max-w-xl flex-wrap items-center gap-3 rounded-xl border border-dashed border-gold/35 px-4 py-3 text-[13px] text-text-muted">
              <span className="min-w-0 flex-1 basis-64">
                <span className="font-semibold text-foreground">Locked in.</span> Want a board like this for your own account? It&apos;s free and signs in with Discord.
              </span>
              <ClanLink href="/goals" className="font-semibold text-gold hover:text-gold-light">
                Make my board
              </ClanLink>
              <button type="button" onClick={() => setNudge(false)} className="rounded-lg border border-card-border px-2.5 py-1 text-[12px] hover:border-gold/45">
                Not now
              </button>
            </div>
          )}
          <p className="mt-2 max-w-[62ch] text-[12px] text-text-dim">
            One call per board. Switching restarts your clock, and a call made less than {CALL_LEAD_MS / 60_000} minutes before the finish doesn&apos;t count.
          </p>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {right > 0 && (
            <p className="text-[13px] font-semibold text-gold">
              {right === 1 ? '1 person called it.' : `${right} people called it.`}
            </p>
          )}
          {cheers.length > 0 && (
            <ul className="space-y-2">
              {cheers.map((c) => (
                <li key={c.id} className={`flex items-baseline gap-2 text-[14px] ${c.hidden ? 'opacity-50' : ''}`}>
                  <span className="font-semibold text-gold">{c.name}</span>
                  <span className="min-w-0 flex-1 break-words">{c.body}</span>
                  {isOwner && (
                    <button type="button" disabled={busy} onClick={() => onAct({ action: c.hidden ? 'show-cheer' : 'hide-cheer', cheerId: c.id })} className="text-[12px] text-text-dim hover:text-accent-red">
                      {c.hidden ? 'Show' : 'Hide'}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {signedIn ? (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (cheer.trim()) {
                  onAct({ action: 'cheer', body: cheer });
                  setCheer('');
                }
              }}
            >
              <Input value={cheer} maxLength={MAX_CHEER} onChange={(e) => setCheer(e.target.value)} placeholder={mine?.cheered.includes(goal.tileId) ? 'Change your cheer' : 'Cheer it'} className="flex-1" aria-label="Your cheer" />
              <button type="submit" disabled={busy || !cheer.trim()} className="rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50">
                Send
              </button>
            </form>
          ) : (
            <a href={loginHref} /* clan-prefix: platform -- the apex sign-in */ className="text-sm font-semibold text-gold hover:text-gold-light">
              Sign in to cheer it
            </a>
          )}
        </div>
      )}

      {onEdit && (
        <button type="button" onClick={onEdit} className="mt-4 text-sm font-semibold text-text-muted hover:text-gold">
          Edit this goal
        </button>
      )}
    </section>
  );
}

/** The goal being edited, in the popup: rename it, change its number, or remove it. */
function EditGoal({
  goal,
  busy,
  onCancel,
  onSave,
  onRemove,
  options,
}: {
  goal: GoalLine;
  busy: boolean;
  onCancel: () => void;
  onSave: (body: { label: string; amount?: string; description: string; icon?: string | null; due: string | null; retrack?: object; reqs?: { skill: string; level: number }[] | null }) => void;
  onRemove: () => void;
  options: GoalOptions;
}) {
  // An item goal's number is edited with its items (below), not as a plain amount.
  const unit = goal.items ? undefined : goal.amount?.unit;
  const [due, setDue] = useState(goal.due ?? '');
  const [items, setItems] = useState(goal.items ?? []);
  const [match, setMatch] = useState<'any' | 'all'>(goal.itemMatch ?? 'any');
  const [count, setCount] = useState(String(goal.itemCount ?? 1));
  // "Change what it counts": the add form, its answer replacing what this goal tracks.
  const [retracking, setRetracking] = useState(false);
  const itemsChanged =
    !!goal.items &&
    (match !== goal.itemMatch || String(goal.itemCount ?? 1) !== count || items.map((i) => i.id).join() !== goal.items.map((i) => i.id).join());
  const today = new Date().toISOString().slice(0, 10);
  const [name, setName] = useState(goal.label);
  const [about, setAbout] = useState(goal.description ?? '');
  // undefined = leave the picture as it is; a URL = the owner's upload; null = back to the item's art.
  const [picture, setPicture] = useState<string | null | undefined>(undefined);
  const [amount, setAmount] = useState(goal.amount ? (goal.amount.unit === 'gp' ? shortGp(goal.amount.amount) : String(goal.amount.amount)) : '');
  // Level lines (lib/goalLevelReqs): sent only when changed, so a retrack's own fill isn't overwritten.
  const [reqs, setReqs] = useState(goal.reqs.map((r) => ({ skill: r.skill, level: r.level })));
  const reqsChanged = reqs.map((r) => `${r.skill}:${r.level}`).join() !== goal.reqs.map((r) => `${r.skill}:${r.level}`).join();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          label: name,
          description: about,
          due: due || null,
          ...(unit ? { amount } : {}),
          ...(picture !== undefined ? { icon: picture } : {}),
          ...(reqsChanged ? { reqs: reqs.length ? reqs : null } : {}),
          ...(itemsChanged
            ? { retrack: { kind: 'item', itemIds: items.map((i) => i.id), itemNames: items.map((i) => i.name), target: count || '1', match, label: name } }
            : {}),
        });
      }}
    >
      <div className="flex items-center gap-3">
        <GoalIcon goal={goal} />
        <div className="min-w-0">
          <p className="text-[15px] font-semibold">Edit goal</p>
          <p className={`text-[12.5px] ${goal.manual ? 'text-text-muted' : 'text-accent-green-light'}`}>
            {goal.tracks}{' '}
            <button type="button" onClick={() => setRetracking((r) => !r)} aria-expanded={retracking} className="font-semibold text-gold underline-offset-2 hover:underline">
              {retracking ? 'Keep it as it is' : 'Change what it counts'}
            </button>
          </p>
        </div>
      </div>
      {retracking && (
        <AddGoal
          options={options}
          busy={busy}
          initialLabel={name}
          nested
          submitLabel="Count this instead"
          note="The goal keeps its date, description and picture, and starts counting again from now."
          onCancel={() => setRetracking(false)}
          onAdd={(body) => onSave({ label: name, description: about, due: due || null, retrack: body })}
        />
      )}
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="text-[13px] font-medium">Name</span>
          <Input className="mt-1" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        {unit && (
          <label className="block">
            <span className="text-[13px] font-medium">{unit === 'level' ? 'Level' : unit === 'kills' ? 'Kills' : unit === 'gp' ? 'Worth' : 'How many'}</span>
            <Input
              className="mt-1"
              value={amount}
              inputMode={unit === 'gp' ? 'text' : 'numeric'}
              onChange={(e) => setAmount(unit === 'gp' ? e.target.value.replace(/[^\d.,kmbKMB]/g, '') : e.target.value.replace(/[^\d,]/g, ''))}
            />
          </label>
        )}
        {goal.items && !retracking && (
          <>
            <div className="sm:col-span-2">
              <span className="text-[13px] font-medium">Items</span>
              <ItemPicker items={items} onChange={setItems} />
              {items.length > 1 && <MatchToggle match={match} onChange={setMatch} />}
            </div>
            <label className="block">
              <span className="text-[13px] font-medium">{match === 'all' && items.length > 1 ? 'How many of each' : 'How many'}</span>
              <Input className="mt-1" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/[^\d]/g, ''))} placeholder="1" />
            </label>
          </>
        )}
        <label className="block">
          <span className="text-[13px] font-medium">Finish by (optional)</span>
          <div className="mt-1">
            <DateTimePicker dateOnly value={due} onChange={setDue} min={goal.due && goal.due < today ? goal.due : today} placeholder="No date" ariaLabel="Finish by" />
          </div>
          {due && (
            <button type="button" onClick={() => setDue('')} className="mt-1 text-[12px] text-text-dim hover:text-gold">
              No date
            </button>
          )}
        </label>
        <div className="sm:col-span-2">
          <span className="text-[13px] font-medium">Levels it needs (optional)</span>
          <p className="text-[12px] text-text-dim">Shown under the goal with your level beside each. The goal still finishes on its own.</p>
          <ReqEditor reqs={reqs} skills={options.skills} onChange={setReqs} />
        </div>
        <label className="block sm:col-span-2">
          <span className="text-[13px] font-medium">Description (optional)</span>
          <Textarea className="mt-1" rows={2} maxLength={300} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="Why it matters, or the rules you set yourself" />
        </label>
        <div className="sm:col-span-2">
          <span className="text-[13px] font-medium">Picture</span>
          <p className="text-[12px] text-text-dim">Upload one of your own instead of the item&apos;s art: a screenshot, a meme, anything.</p>
          <div className="mt-2">
            <ImageUpload currentUrl={picture ?? (goal.customIcon ? goal.icon ?? undefined : undefined)} onImageSelected={(url) => setPicture(url)} />
          </div>
          {(goal.customIcon || picture) && picture !== null && (
            <button type="button" onClick={() => setPicture(null)} className="mt-2 text-[12px] font-semibold text-text-muted hover:text-gold">
              Use the item&apos;s own art instead
            </button>
          )}
          {picture === null && <p className="mt-2 text-[12px] text-text-muted">The item&apos;s own art comes back when you save.</p>}
        </div>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy || !name.trim() || (!!goal.items && items.length === 0)} className="rounded-xl bg-gold px-5 py-2.5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50">
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={onCancel} className="text-sm text-text-muted hover:text-gold">
          Cancel
        </button>
        <button type="button" disabled={busy} onClick={onRemove} className="ml-auto text-sm font-semibold text-accent-red/80 hover:text-accent-red">
          Remove goal
        </button>
      </div>
    </form>
  );
}

function AddGoal({
  options,
  busy,
  onCancel,
  onAdd,
  initialLabel = '',
  submitLabel = 'Add goal',
  note,
  withDate = false,
  nested = false,
}: {
  options: GoalOptions;
  busy: boolean;
  onCancel: () => void;
  onAdd: (body: object) => void;
  /** Changing an existing goal: it keeps its name unless this is cleared. */
  initialLabel?: string;
  submitLabel?: string;
  note?: string;
  /** Ask for the goal's own finish-by date. Off where the form around this one already does. */
  withDate?: boolean;
  /** Inside the edit form: its own box, to tell the two apart. */
  nested?: boolean;
}) {
  const [match, setMatch] = useState<'any' | 'all'>('any');
  const [kind, setKind] = useState<GoalAddKind>('level');
  const [metric, setMetric] = useState('overall');
  const [target, setTarget] = useState('');
  const [depth, setDepth] = useState('');
  const [label, setLabel] = useState(initialLabel);
  const [items, setItems] = useState<{ id: number; name: string }[]>([]);
  const [due, setDue] = useState('');

  const metricOptions = useMemo(() => {
    if (kind === 'level') return [{ value: 'overall', label: 'Total level' }, ...options.skills.filter((s) => s !== 'overall').map((s) => ({ value: s, label: cap(s) }))];
    if (kind === 'kc') return options.bosses.map((b) => ({ value: b.key, label: b.label }));
    if (kind === 'ca') return options.caTiers.map((t) => ({ value: t, label: t }));
    if (kind === 'clog') return options.clogPages.map((p) => ({ value: p, label: p }));
    if (kind === 'raid') return GOAL_RAIDS.map((r) => ({ value: r.id, label: r.label }));
    return [];
  }, [kind, options]);

  function pick(k: GoalAddKind) {
    setKind(k);
    setTarget('');
    setDepth('');
    setItems([]);
    setMetric(
      k === 'level' ? 'overall' : k === 'kc' ? options.bosses[0]?.key ?? '' : k === 'ca' ? 'Elite' : k === 'clog' ? options.clogPages[0] ?? '' : k === 'raid' ? 'cox' : '',
    );
  }

  const needsTarget = kind === 'level' || kind === 'kc' || kind === 'pvp' || kind === 'pk' || kind === 'bank';
  const raid = kind === 'raid' ? GOAL_RAIDS.find((r) => r.id === metric) : undefined;
  const ready =
    kind === 'custom'
      ? label.trim() !== ''
      : kind === 'item'
        ? items.length > 0
        : kind === 'pvp' || kind === 'pk' || kind === 'bank'
          ? target.trim() !== ''
          : needsTarget
            ? metric !== '' && target.trim() !== ''
            : metric !== '';
  const gp = kind === 'pk' || kind === 'bank';

  return (
    <div className={nested ? 'mt-5 rounded-xl border border-gold/25 p-4' : ''}>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Kind of goal">
        {GOAL_ADD_KINDS.map((k) => (
          <button
            key={k.key}
            type="button"
            role="radio"
            aria-checked={kind === k.key}
            title={k.hint}
            onClick={() => pick(k.key)}
            className={`rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors ${
              kind === k.key ? 'border-gold bg-gold/15 text-gold' : 'border-card-border text-text-muted hover:border-gold/40'
            }`}
          >
            {k.label}
          </button>
        ))}
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {metricOptions.length > 0 && (
          <label className="block">
            <span className="text-[13px] font-medium">{kind === 'level' ? 'Skill' : kind === 'kc' ? 'Boss' : kind === 'ca' ? 'Tier' : kind === 'raid' ? 'Raid' : 'Page'}</span>
            <div className="mt-1">
              <Select value={metric} onChange={setMetric} options={metricOptions} ariaLabel="What for" />
            </div>
          </label>
        )}
        {needsTarget && (
          <label className="block">
            <span className="text-[13px] font-medium">
              {kind === 'level' ? (metric === 'overall' ? 'Total level' : 'Level') : kind === 'pk' ? 'Loot worth' : kind === 'bank' ? 'Bank worth' : 'Kills'}
            </span>
            <Input
              className="mt-1"
              inputMode={gp ? 'text' : 'numeric'}
              value={target}
              onChange={(e) => setTarget(gp ? e.target.value.replace(/[^\d.,kmbKMB]/g, '') : e.target.value.replace(/[^\d,]/g, ''))}
              placeholder={kind === 'level' ? (metric === 'overall' ? '1500' : '99') : kind === 'pk' ? '10m' : kind === 'bank' ? '1b' : kind === 'pvp' ? '50' : '500'}
            />
          </label>
        )}
        {kind === 'raid' && (
          <>
            {raid?.depth && (
              <label className="block">
                <span className="text-[13px] font-medium">{raid.depth.word === 'invocation' ? 'Invocation (optional)' : `${raid.depth.word.charAt(0).toUpperCase()}${raid.depth.word.slice(1)} (optional)`}</span>
                <Input
                  className="mt-1"
                  inputMode="numeric"
                  value={depth}
                  onChange={(e) => setDepth(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder={raid.depth.word === 'invocation' ? '500' : String(raid.depth.max)}
                />
              </label>
            )}
            <label className="block">
              <span className="text-[13px] font-medium">How many times</span>
              <Input className="mt-1" inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value.replace(/[^\d,]/g, ''))} placeholder="1" />
            </label>
          </>
        )}
        {kind === 'item' && (
          <>
            <div className="sm:col-span-2">
              <span className="text-[13px] font-medium">Items</span>
              <ItemPicker items={items} onChange={setItems} />
              {items.length > 1 && <MatchToggle match={match} onChange={setMatch} />}
            </div>
            <label className="block">
              <span className="text-[13px] font-medium">How many</span>
              <Input className="mt-1" inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value.replace(/[^\d,]/g, ''))} placeholder="1" />
            </label>
          </>
        )}
        <label className={`block ${kind === 'custom' ? 'sm:col-span-2' : ''}`}>
          <span className="text-[13px] font-medium">{kind === 'custom' ? 'The goal' : 'Name (optional)'}</span>
          <Input className="mt-1" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} placeholder={kind === 'custom' ? 'Grow the hair back' : 'Leave blank to name it for you'} />
        </label>
        {withDate && (
          <label className="block">
            <span className="text-[13px] font-medium">Finish by (optional)</span>
            <div className="mt-1">
              <DateTimePicker dateOnly value={due} onChange={setDue} min={new Date().toISOString().slice(0, 10)} placeholder="No date" ariaLabel="Finish by" />
            </div>
          </label>
        )}
      </div>

      {note && <p className="mt-4 text-[12.5px] text-text-muted">{note}</p>}
      <div className="mt-5 flex items-center gap-3">
        <button
          type="button"
          disabled={!ready || busy}
          onClick={() =>
            onAdd({
              kind,
              metric,
              target: kind === 'item' || kind === 'raid' ? target || '1' : target,
              depth,
              itemIds: items.map((i) => i.id),
              itemNames: items.map((i) => i.name),
              match,
              label,
              ...(withDate ? { due: due || null } : {}),
            })
          }
          className="rounded-xl bg-gold px-5 py-2.5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50"
        >
          {busy ? 'Saving…' : submitLabel}
        </button>
        <button type="button" onClick={onCancel} className="text-sm text-text-muted hover:text-gold">
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Pick items by name: the chosen ones as chips (click to drop one), a search below. */
function ReqEditor({
  reqs,
  skills,
  onChange,
}: {
  reqs: { skill: string; level: number }[];
  skills: string[];
  onChange: (next: { skill: string; level: number }[]) => void;
}) {
  const free = skills.filter((s) => s !== 'overall' && !reqs.some((r) => r.skill === s));
  const [skill, setSkill] = useState('');
  const [level, setLevel] = useState('');
  const n = Number(level);
  const ok = !!skill && free.includes(skill) && Number.isInteger(n) && n >= 2 && n <= 99;
  return (
    <div className="mt-2 space-y-2">
      {reqs.map((r) => (
        <div key={r.skill} className="flex items-center gap-3 text-[13px]">
          <span className="min-w-28">{cap(r.skill)}</span>
          <span className="tabular-nums text-text-muted">{r.level}</span>
          <button type="button" onClick={() => onChange(reqs.filter((x) => x.skill !== r.skill))} className="text-[12px] font-semibold text-text-muted hover:text-accent-red">
            Remove
          </button>
        </div>
      ))}
      {reqs.length < 6 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-44">
            <Select value={skill} onChange={setSkill} options={free.map((s) => ({ value: s, label: cap(s) }))} placeholder="Skill" ariaLabel="Skill" />
          </div>
          <Input className="w-20" inputMode="numeric" value={level} placeholder="Level" aria-label="Level" onChange={(e) => setLevel(e.target.value.replace(/[^\d]/g, '').slice(0, 2))} />
          <button
            type="button"
            disabled={!ok}
            onClick={() => {
              onChange([...reqs, { skill, level: n }]);
              setSkill('');
              setLevel('');
            }}
            className="rounded-lg border border-card-border px-3 py-1.5 text-[13px] font-semibold hover:border-gold/60 disabled:opacity-50"
          >
            Add level
          </button>
        </div>
      )}
    </div>
  );
}

function ItemPicker({ items, onChange }: { items: { id: number; name: string }[]; onChange: (next: { id: number; name: string }[]) => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ id: number; name: string }[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function search(q: string) {
    setQuery(q);
    if (timer.current) clearTimeout(timer.current);
    if (q.trim().length < 2) return setResults([]);
    timer.current = setTimeout(async () => {
      const res = await fetch(`/api/gear/items-search?q=${encodeURIComponent(q.trim())}`).catch(() => null);
      const data: { items?: { id: number; name: string }[] } = res ? await res.json().catch(() => ({})) : {};
      setResults((data.items ?? []).filter((r) => !items.some((i) => i.id === r.id)).slice(0, 8));
    }, 250);
  }

  return (
    <>
      {items.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {items.map((i) => (
            <button
              key={i.id}
              type="button"
              onClick={() => onChange(items.filter((x) => x.id !== i.id))}
              className="rounded-full border border-gold/40 bg-gold/10 px-2.5 py-1 text-[13px] text-gold hover:border-accent-red hover:text-accent-red"
              aria-label={`Remove ${i.name}`}
            >
              {i.name} ×
            </button>
          ))}
        </div>
      )}
      <Input className="mt-1.5" value={query} onChange={(e) => search(e.target.value)} placeholder="Search for an item" />
      {results.length > 0 && (
        <ul className="mt-1 overflow-hidden rounded-lg border border-card-border">
          {results.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => {
                  onChange([...items, r]);
                  setResults([]);
                  setQuery('');
                }}
                className="w-full px-3 py-2 text-left text-sm hover:bg-white/5"
              >
                {r.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** For two or more items: whether one of them does it, or it takes every one. */
function MatchToggle({ match, onChange }: { match: 'any' | 'all'; onChange: (m: 'any' | 'all') => void }) {
  const opt = (m: 'any' | 'all', text: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={match === m}
      onClick={() => onChange(m)}
      className={`rounded-full border px-3 py-1 text-[13px] font-semibold transition-colors ${match === m ? 'border-gold bg-gold/15 text-gold' : 'border-card-border text-text-muted hover:border-gold/40'}`}
    >
      {text}
    </button>
  );
  return (
    <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Which items it needs">
      {opt('any', 'Any one of them')}
      {opt('all', 'All of them')}
    </div>
  );
}
