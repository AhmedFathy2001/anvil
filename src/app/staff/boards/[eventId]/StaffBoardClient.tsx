'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

import { TileConfigDrawer } from '@/app/admin/events/[eventId]/tiles/TilesClient';
import { AuthoringApiContext } from '@/components/AuthoringApi';
import Checkbox from '@/components/Checkbox';
import ClearTileCredits from '@/components/ClearTileCredits';
import { useDialog } from '@/components/Confirm';
import Input from '@/components/Input';
import LocalTime from '@/components/LocalTime';
import NumberInput from '@/components/NumberInput';
import TestInLabButton from '@/components/TestInLabButton';
import TileTargets from '@/components/TileTargets';
import { dropProgressFor } from '@/hooks/useDropProgress';
import { partGoalText } from '@/lib/comboPartGoal';
import type { TierBand } from '@/lib/tileFilter';
import { tileKindBadge } from '@/lib/tileKinds';
import type { Submission, Tile } from '@/lib/types';

interface TeamLite {
  id: number;
  name: string;
  color: string | null;
}

interface DoneLite {
  teamId: number;
  tileId: number;
  completedAt: string | null;
  creditPlayerId: number | null;
}

interface Props {
  event: { id: number; name: string; clanName: string; scoringMode: string | null };
  /** Board cells, combos carrying their parts (lib/combo nestParts). */
  tiles: Tile[];
  teams: TeamLite[];
  completions: DoneLite[];
  credits: Submission[];
  /** Platform 'staff' and up. Support sees everything here and changes nothing. */
  canEdit: boolean;
  canLab: boolean;
  /** Finished and not unlocked by the clan (lib/eventLock): a change needs the override ticked. */
  locked: boolean;
  /** What the clan's own tile editor is opened with on this board (see the admin tiles page). */
  editor: {
    eventStarted: boolean;
    pointsMode: boolean;
    challenge: boolean;
    tierBands: TierBand[];
    teamPlay: boolean;
    missionsAllowed: boolean;
    contestsAllowed: boolean;
    firstAllowed: boolean;
    cofferAvailable: number | null;
  };
}

const SOURCE_LABEL: Record<string, string> = { plugin: 'Plugin', web: 'Website' };

/**
 * The board for platform staff: each tile, every team's progress on it and the credits behind it.
 * Staff can correct a credit's amount, remove one (with a reason), mark a tile done or not done for a
 * team, and open the tile in the clan's own editor. Every change goes through POST
 * /api/staff/boards/<id> or the clan's tiles route, both of which re-check the role and write the
 * change into the clan's audit log; nothing here is trusted for authority.
 */
export default function StaffBoardClient({ event, tiles, teams, completions, credits, canEdit, canLab, locked, editor }: Props) {
  const router = useRouter();
  const { ask, confirm, notify } = useDialog();
  const [overrideLock, setOverrideLock] = useState(false);
  const [editingTileId, setEditingTileId] = useState<number | null>(null);
  const [clearingTile, setClearingTile] = useState<Tile | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // A change may be made: staff, and either an open event or the override ticked.
  const writable = canEdit && (!locked || overrideLock);

  // Each team's progress, through the same rule the boards draw their bars with (hooks/useDropProgress).
  const progress = useMemo(() => {
    const byTeam = new Map<number, ReturnType<typeof dropProgressFor>>();
    for (const team of teams) {
      byTeam.set(
        team.id,
        dropProgressFor(
          tiles,
          credits.filter((c) => c.teamId === team.id),
          completions.filter((c) => c.teamId === team.id),
          team.id,
        ),
      );
    }
    return byTeam;
  }, [tiles, teams, credits, completions]);
  const done = useMemo(() => new Set(completions.map((c) => `${c.teamId}:${c.tileId}`)), [completions]);

  async function act(key: string, body: Record<string, unknown>, okLine: string): Promise<boolean> {
    setBusy(key);
    try {
      const res = await fetch(`/api/staff/boards/${event.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, overrideLock: locked && overrideLock }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || 'That did not save.', 'error');
        return false;
      }
      notify(okLine);
      router.refresh();
      return true;
    } finally {
      setBusy(null);
    }
  }

  async function setDone(tile: Tile, team: TeamLite, next: boolean) {
    const reason = await ask({
      title: `${next ? 'Mark' : 'Unmark'} ${tile.label} ${next ? 'done' : 'as not done'} for ${team.name}?`,
      body: `${event.clanName}'s admins see this in their audit log, with your name.${next ? ' A new completion is announced in their Discord like any admin’s.' : ''}`,
      label: 'Reason (optional, the clan sees it)',
      confirmLabel: next ? 'Mark done' : 'Mark not done',
      tone: 'gold',
    });
    if (reason === null) return;
    await act(`done:${tile.id}:${team.id}`, { action: 'set-done', tileId: tile.id, teamId: team.id, done: next, reason }, next ? 'Marked done.' : 'Marked not done.');
  }

  async function removeCredit(c: Submission, tileLabel: string) {
    const reason = await ask({
      title: `Remove this credit of ${c.amount} on ${tileLabel}?`,
      body: 'The tile’s completion is worked out again, and the clan’s Discord post for it is marked removed with your name and this reason.',
      label: 'Reason (the clan sees it)',
      required: true,
      multiline: true,
      confirmLabel: 'Remove credit',
      tone: 'danger',
    });
    if (!reason) return;
    await act(`rm:${c.id}`, { action: 'remove', submissionId: c.id, reason }, 'Credit removed.');
  }

  const editingTile = editingTileId != null ? tiles.find((t) => t.id === editingTileId) ?? null : null;

  async function openEditor(tile: Tile) {
    if (editor.eventStarted) {
      const ok = await confirm({
        title: 'Edit a tile on a running board?',
        body: `Players on ${event.clanName}'s board are already working on it. Saved changes show in the clan's tile history and audit log as made by Anvil staff.`,
        confirmLabel: 'Open the editor',
        tone: 'gold',
      });
      if (!ok) return;
    }
    setEditingTileId(tile.id);
  }

  if (tiles.length === 0) {
    return <p className="mt-6 rounded-xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-text-muted">No tiles yet.</p>;
  }

  return (
    <div className="mt-5 space-y-4">
      <div className="rounded-xl border border-card-border bg-card-bg px-4 py-3 text-sm">
        <p className="flex items-center gap-2 font-semibold">
          <span className="h-5 w-1 rounded bg-gold" aria-hidden />
          {canEdit ? 'You can change this board' : 'Read only'}
        </p>
        <p className="mt-1 text-text-muted">
          {canEdit
            ? `Every change goes through ${event.clanName}'s own save path and is written to their audit log and to the staff log, with your name. Their admins see that Anvil staff made it.`
            : 'Support sees progress and credits. Changing them takes the staff role.'}
        </p>
        {canEdit && locked && (
          <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-amber-100">
            <p className="font-semibold">This event has finished and its editing is locked.</p>
            <p className="mt-1 text-xs text-amber-100/80">
              The clan has not unlocked it for corrections. You can override the lock for your own changes; each one is recorded as made on a finished event.
            </p>
            <Checkbox className="mt-2" checked={overrideLock} onChange={setOverrideLock} label="Override the lock for my changes" tone="gold" />
          </div>
        )}
      </div>

      <ol className="space-y-2">
        {tiles.map((t, i) => {
          const badge = tileKindBadge(t);
          const doneCount = teams.filter((team) => done.has(`${team.id}:${t.id}`)).length;
          const partIds = new Set((t.parts ?? []).map((p) => p.id));
          const partLabel = new Map((t.parts ?? []).map((p) => [p.id, p.label]));
          const tileCredits = credits.filter((c) => c.tileId === t.id || partIds.has(c.tileId));
          const itemNames = itemNamesOf(t);
          return (
            <li key={t.id} className="rounded-xl border border-card-border bg-card-bg px-4 py-3">
              <details>
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2">
                  <span className="w-7 text-xs tabular-nums text-text-dim">{i + 1}</span>
                  <span className="min-w-0 break-words font-medium">{t.label}</span>
                  <span className={`rounded px-1.5 py-0.5 text-[11px] ${badge.cls}`}>{badge.label}</span>
                  {!!t.mission && <span className="rounded bg-purple-500/15 px-1.5 py-0.5 text-[11px] text-purple-300">Mission</span>}
                  {editor.pointsMode && <span className="text-xs text-text-muted">{t.points} pts</span>}
                  {t.parts && t.parts.length > 0 && <span className="text-xs text-text-muted">{t.parts.length} parts</span>}
                  {teams.length > 0 && (
                    <span className={`ml-auto text-xs ${doneCount > 0 ? 'text-accent-green-light' : 'text-text-muted'}`}>
                      {doneCount} of {teams.length} {teams.length === 1 ? 'team' : 'teams'} done
                    </span>
                  )}
                </summary>
                <div className="mt-3 space-y-3 text-sm sm:pl-9">
                  {t.description && <p className="whitespace-pre-line text-text-muted">{t.description}</p>}
                  <TileTargets tile={t} />
                  {t.parts && t.parts.length > 0 && (
                    <ul className="space-y-2 border-l border-card-border pl-3">
                      {t.parts.map((p) => (
                        <li key={p.id} className="space-y-1">
                          <p className="flex flex-wrap items-center gap-2">
                            <span>{p.label}</span>
                            <span className={`rounded px-1.5 py-0.5 text-[11px] ${tileKindBadge(p).cls}`}>{tileKindBadge(p).label}</span>
                          </p>
                          {partGoalText(p) && <p className="text-foreground/80">{partGoalText(p)}</p>}
                          <TileTargets tile={p} />
                        </li>
                      ))}
                    </ul>
                  )}
                  {t.easier && t.easier.length > 0 && <p className="text-xs text-text-muted">Easier options: {t.easier.map((e) => e.label).join(', ')}</p>}

                  <div className="flex flex-wrap gap-2">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => void openEditor(t)}
                        disabled={!writable}
                        title={writable ? undefined : 'Tick the lock override above first'}
                        className="min-h-9 rounded-lg border border-gold/40 px-3 text-xs font-medium text-gold transition-colors hover:bg-gold/10 disabled:opacity-40"
                      >
                        Edit tile
                      </button>
                    )}
                    {canEdit && tileCredits.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setClearingTile(t)}
                        disabled={!writable}
                        title={writable ? undefined : 'Tick the lock override above first'}
                        className="min-h-9 rounded-lg border border-red-500/30 px-3 text-xs text-red-300 transition-colors hover:bg-red-500/10 disabled:opacity-40"
                      >
                        Clear credits
                      </button>
                    )}
                    {canLab && <TestInLabButton tileId={t.id} mission={!!t.mission} />}
                  </div>

                  <section>
                    <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
                      <span className="h-4 w-1 rounded bg-gold" aria-hidden />
                      Team progress
                    </h3>
                    {teams.length === 0 ? (
                      <p className="text-xs text-text-muted">No teams yet.</p>
                    ) : (
                      <ul className="space-y-2">
                        {teams.map((team) => {
                          const isDone = done.has(`${team.id}:${t.id}`);
                          const teamCredits = tileCredits.filter((c) => c.teamId === team.id);
                          const p = progress.get(team.id);
                          return (
                            <li key={team.id} className="rounded-lg border border-card-border bg-brown-dark/40 px-3 py-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: team.color || '#c9a227' }} aria-hidden />
                                <span className="min-w-0 break-words font-medium">{team.name}</span>
                                <span className="text-xs text-text-muted">{progressLine(t, p)}</span>
                                <span className={`rounded px-1.5 py-0.5 text-[11px] ${isDone ? 'bg-accent-green/15 text-accent-green-light' : 'bg-white/5 text-text-muted'}`}>
                                  {isDone ? 'Done' : 'Not done'}
                                </span>
                                {canEdit && (
                                  <button
                                    type="button"
                                    disabled={!writable || busy != null}
                                    onClick={() => void setDone(t, team, !isDone)}
                                    className="ml-auto min-h-9 rounded-lg border border-card-border px-3 text-xs text-text-muted transition-colors hover:border-gold/40 hover:text-gold disabled:opacity-40"
                                  >
                                    {busy === `done:${t.id}:${team.id}` ? 'Saving…' : isDone ? 'Mark not done' : 'Mark done'}
                                  </button>
                                )}
                              </div>
                              {perItemLine(t, p) && <p className="mt-1 text-xs text-text-muted">{perItemLine(t, p)}</p>}
                              {teamCredits.length > 0 && (
                                <details className="mt-2">
                                  <summary className="cursor-pointer list-none text-xs text-gold hover:underline">
                                    {teamCredits.length} {teamCredits.length === 1 ? 'credit' : 'credits'}
                                  </summary>
                                  <ul className="mt-2 space-y-2">
                                    {teamCredits.map((c) => (
                                      <CreditRow
                                        key={c.id}
                                        credit={c}
                                        partLabel={partLabel.get(c.tileId) ?? null}
                                        itemName={c.itemId != null ? itemNames.get(c.itemId) ?? null : null}
                                        canEdit={canEdit}
                                        writable={writable}
                                        busy={busy}
                                        onSetAmount={(amount, reason) =>
                                          act(`amt:${c.id}`, { action: 'set-amount', submissionId: c.id, amount, reason }, 'Amount changed.')
                                        }
                                        onRemove={() => void removeCredit(c, partLabel.get(c.tileId) ?? t.label)}
                                      />
                                    ))}
                                  </ul>
                                </details>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                </div>
              </details>
            </li>
          );
        })}
      </ol>

      {clearingTile && (
        // The clan's own clear (lib/tileCreditClear), let in on the apex for staff; written to the
        // clan's audit log and the staff log.
        <ClearTileCredits
          eventId={event.id}
          tile={{ id: clearingTile.id, label: clearingTile.label }}
          extraBody={locked && overrideLock ? { overrideLock: true } : undefined}
          onClose={() => setClearingTile(null)}
          onDone={() => router.refresh()}
        />
      )}

      {editingTile && (
        // The clan's own tile editor, its lookups through /api/library (the apex has no clan's
        // /api/admin), its save through the clan's tiles route, which lets staff in (lib/staffBoardEdit).
        <AuthoringApiContext.Provider value="/api/library">
          <TileConfigDrawer
            key={editingTile.id}
            tile={editingTile}
            eventId={event.id}
            eventStarted={editor.eventStarted}
            challenge={editor.challenge}
            isAdmin
            pointsMode={editor.pointsMode}
            tierBands={editor.tierBands}
            teamPlay={editor.teamPlay}
            missionsAllowed={editor.missionsAllowed && editingTile.easeLevel == null}
            contestsAllowed={editor.contestsAllowed}
            firstAllowed={editor.firstAllowed}
            cofferAvailable={editor.cofferAvailable}
            extraPayload={locked && overrideLock ? { staffLockOverride: true } : undefined}
            onClose={() => setEditingTileId(null)}
            onSaved={() => {
              notify('Tile saved. The clan sees it in their tile history and audit log.');
              setEditingTileId(null);
              router.refresh();
            }}
            onAutoSaved={() => router.refresh()}
            onCreditsCleared={() => router.refresh()}
          />
        </AuthoringApiContext.Provider>
      )}
    </div>
  );
}

/** One credit: who, how much, when, from where, the proof, and (staff) change or remove it. */
function CreditRow({
  credit: c,
  partLabel,
  itemName,
  canEdit,
  writable,
  busy,
  onSetAmount,
  onRemove,
}: {
  credit: Submission;
  partLabel: string | null;
  itemName: string | null;
  canEdit: boolean;
  writable: boolean;
  busy: string | null;
  onSetAmount: (amount: number, reason: string) => Promise<boolean>;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(c.amount);
  const [reason, setReason] = useState('');
  const who = c.creditPlayerName || c.uploaderName || 'No player named';
  const filedBy = c.uploaderName && c.creditPlayerName && c.uploaderName !== c.creditPlayerName ? c.uploaderName : null;

  return (
    <li className="rounded-lg border border-card-border/70 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-medium text-foreground">{who}</span>
        <span className="tabular-nums text-gold">{c.amount.toLocaleString()}</span>
        {itemName && <span className="text-text-muted">{itemName}</span>}
        {partLabel && <span className="text-text-muted">on {partLabel}</span>}
        {c.goal && <span className="text-text-muted">cap counter</span>}
        <LocalTime date={c.createdAt} format="short" className="text-text-muted" />
        <span className="text-text-muted">{c.source ? SOURCE_LABEL[c.source] ?? c.source : 'Source not recorded'}</span>
        {c.imageUrl ? (
          <a href={c.imageUrl} target="_blank" rel="noreferrer" className="text-gold hover:underline">
            Proof
          </a>
        ) : (
          <span className="text-text-muted">No picture</span>
        )}
        {c.flaggedReason && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-200">Flagged</span>}
      </div>
      {filedBy && <p className="mt-1 text-text-muted">Filed by {filedBy}</p>}
      {c.note && <p className="mt-1 whitespace-pre-line break-words text-text-muted">{c.note}</p>}
      {canEdit && !editing && (
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!writable || busy != null}
            onClick={() => {
              setAmount(c.amount);
              setReason('');
              setEditing(true);
            }}
            className="min-h-9 rounded-lg border border-card-border px-3 text-text-muted transition-colors hover:border-gold/40 hover:text-gold disabled:opacity-40"
          >
            Change amount
          </button>
          <button
            type="button"
            disabled={!writable || busy != null}
            onClick={onRemove}
            className="min-h-9 rounded-lg border border-red-500/30 px-3 text-red-300 transition-colors hover:bg-red-500/10 disabled:opacity-40"
          >
            {busy === `rm:${c.id}` ? 'Removing…' : 'Remove'}
          </button>
        </div>
      )}
      {canEdit && editing && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await onSetAmount(amount, reason)) setEditing(false);
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="text-text-muted">Amount</span>
            <NumberInput value={amount} onChange={setAmount} min={1} className="w-28" aria-label="New amount" />
          </label>
          <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
            <span className="text-text-muted">Reason (optional, the clan sees it)</span>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </label>
          <button
            type="submit"
            disabled={!writable || busy != null || amount === c.amount || amount < 1}
            className="min-h-9 rounded-lg bg-gold px-3 font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-40"
          >
            {busy === `amt:${c.id}` ? 'Saving…' : 'Save'}
          </button>
          <button type="button" onClick={() => setEditing(false)} className="min-h-9 rounded-lg border border-card-border px-3 text-text-muted hover:text-foreground">
            Cancel
          </button>
        </form>
      )}
    </li>
  );
}

/** Item names a tile's credits can name, from its item list. */
function itemNamesOf(t: Tile): Map<number, string> {
  const out = new Map<number, string>();
  for (const tile of [t, ...(t.parts ?? [])]) {
    if (!tile.itemRequirements) continue;
    try {
      for (const r of JSON.parse(tile.itemRequirements) as { itemId: number; name: string }[]) out.set(r.itemId, r.name);
    } catch {
      /* not an item list */
    }
  }
  return out;
}

type TeamProgress = ReturnType<typeof dropProgressFor> | undefined;

/** The team's number on this tile, as the board's bar reads it; or how it is counted when it has none. */
function progressLine(t: Tile, p: TeamProgress): string {
  const dp = p?.dropProgress.get(t.id);
  if (dp) return dp.text ?? `${Math.min(dp.current, dp.required).toLocaleString()} of ${dp.required.toLocaleString()}`;
  if (t.trackedStat) return 'Counted from the hiscores';
  return 'Marked by hand';
}

/** Item by item, for a tile that counts named items. */
function perItemLine(t: Tile, p: TeamProgress): string | null {
  const items = p?.perItemProgressMap.get(t.id);
  if (!items || items.length < 2) return null;
  return items.map((r) => `${r.name} ${r.currentAmount}/${r.requiredAmount}`).join(', ');
}
