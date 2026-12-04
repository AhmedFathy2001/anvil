// Platform staff correcting a clan's board from /staff/boards/<id>, the pure half (lib/staffBoardEdit
// does the reads and writes). No database import, so the rules are testable without Postgres.
//
// WHO. Platform 'staff' and up change things; 'support' looks (progress, credits) and changes
// nothing — the same split every /staff surface keeps (lib/platformAccess CAN_WRITE). A clan role
// grants nothing here, and a platform role grants nothing on a clan's own pages: this is the one
// place a platform operator writes to a clan's board, and every write leaves two trails — the staff
// access log (/staff/audit) and the clan's own (its audit log, the credit's note, the tile history,
// the event's Discord) — so the clan can always see that Anvil staff changed something, and what.

import { hasPlatformRole } from '@/lib/clanRoles';

/** May this platform role change a clan's board? Support reads only. */
export function canEditClanBoard(platformRole: string | null | undefined): boolean {
  return hasPlatformRole(platformRole, 'staff');
}

/** May this platform role open the board's progress at all? */
export function canViewClanBoard(platformRole: string | null | undefined): boolean {
  return hasPlatformRole(platformRole, 'support');
}

// ── The finished-event lock (lib/eventLock) ──────────────────────────────────────────────────────

/**
 * 'open': not locked, go ahead. 'blocked': the event is finished and locked, and the request did not
 * say it means to override — the UI shows the warning and asks. 'overridden': locked, and staff
 * confirmed; the change goes through and the override is written into both trails.
 */
export type StaffLockDecision = 'open' | 'blocked' | 'overridden';

export function staffLockDecision(locked: boolean, override: unknown): StaffLockDecision {
  if (!locked) return 'open';
  return override === true ? 'overridden' : 'blocked';
}

export const STAFF_LOCK_ERROR =
  'This event has finished and its clan has not unlocked editing. Confirm the override to change it anyway: the clan sees that Anvil staff changed a finished event.';

// ── Input ────────────────────────────────────────────────────────────────────────────────────────

export const REASON_MAX = 300;
/** A removal says why: it is posted to the clan's Discord and kept in its audit log. */
export const REMOVE_REASON_MIN = 3;
const AMOUNT_MAX = 2_147_483_647;

export type StaffBoardAction =
  | { action: 'set-amount'; submissionId: number; amount: number; reason: string | null; overrideLock: boolean }
  | { action: 'remove'; submissionId: number; reason: string; overrideLock: boolean }
  | { action: 'set-done'; tileId: number; teamId: number; done: boolean; reason: string | null; overrideLock: boolean };

export type ParsedAction = { ok: true; value: StaffBoardAction } | { ok: false; error: string };

function positiveId(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
}

function reasonOf(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim().replace(/\s+/g, ' ');
  return t ? t.slice(0, REASON_MAX) : null;
}

/** A request body as one of the three changes, or the reason it is none of them. */
export function parseStaffBoardAction(body: unknown): ParsedAction {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Bad body' };
  const b = body as Record<string, unknown>;
  const overrideLock = b.overrideLock === true;
  const reason = reasonOf(b.reason);
  switch (b.action) {
    case 'set-amount': {
      const submissionId = positiveId(b.submissionId);
      if (!submissionId) return { ok: false, error: 'submissionId must be a credit id' };
      const amount = b.amount;
      if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > AMOUNT_MAX) {
        return { ok: false, error: 'amount must be a whole number of at least 1' };
      }
      return { ok: true, value: { action: 'set-amount', submissionId, amount, reason, overrideLock } };
    }
    case 'remove': {
      const submissionId = positiveId(b.submissionId);
      if (!submissionId) return { ok: false, error: 'submissionId must be a credit id' };
      if (!reason || reason.length < REMOVE_REASON_MIN) return { ok: false, error: 'Say why it is removed: the clan reads it' };
      return { ok: true, value: { action: 'remove', submissionId, reason, overrideLock } };
    }
    case 'set-done': {
      const tileId = positiveId(b.tileId);
      const teamId = positiveId(b.teamId);
      if (!tileId || !teamId) return { ok: false, error: 'tileId and teamId are required' };
      if (typeof b.done !== 'boolean') return { ok: false, error: 'done must be true or false' };
      return { ok: true, value: { action: 'set-done', tileId, teamId, done: b.done, reason, overrideLock } };
    }
    default:
      return { ok: false, error: "Expected action 'set-amount', 'remove' or 'set-done'" };
  }
}

// ── The words both trails carry ──────────────────────────────────────────────────────────────────

/** How a platform operator is named to the clan: their name, and that they are Anvil staff. */
export function staffSignature(name: string | null | undefined): string {
  const n = (name ?? '').trim();
  return n ? `${n} (Anvil staff)` : 'Anvil staff';
}

/** One change in words, for the staff log's term and the clan audit's note. */
export function describeStaffChange(
  c:
    | { kind: 'amount'; team: string; tile: string; before: number; after: number }
    | { kind: 'remove'; team: string; tile: string; amount: number; player: string | null }
    | { kind: 'done'; team: string; tile: string; done: boolean }
    | { kind: 'tile'; tile: string; changes: { label: string; from: unknown; to: unknown }[] }
    | { kind: 'parts'; tile: string; added: string[]; removed: string[] },
  opts: { reason?: string | null; lockOverridden?: boolean } = {},
): string {
  let line: string;
  switch (c.kind) {
    case 'amount':
      line = `${c.team}, ${c.tile}: credit amount ${c.before} → ${c.after}`;
      break;
    case 'remove':
      line = `${c.team}, ${c.tile}: removed a credit of ${c.amount}${c.player ? ` for ${c.player}` : ''}`;
      break;
    case 'done':
      line = `${c.team}, ${c.tile}: marked ${c.done ? 'done' : 'not done'}`;
      break;
    case 'tile':
      line = `Tile ${c.tile}: ${c.changes.length ? c.changes.map((x) => `${x.label} ${shortValue(x.from)} → ${shortValue(x.to)}`).join('; ') : 'saved, nothing changed'}`;
      break;
    case 'parts': {
      const said = [
        c.added.length ? `added part${c.added.length > 1 ? 's' : ''} ${c.added.join(', ')}` : '',
        c.removed.length ? `removed part${c.removed.length > 1 ? 's' : ''} ${c.removed.join(', ')}` : '',
      ].filter(Boolean);
      line = `Tile ${c.tile}: ${said.length ? said.join('; ') : 'parts unchanged'}`;
      break;
    }
  }
  if (opts.lockOverridden) line += ' (finished event, lock overridden)';
  if (opts.reason) line += `. Reason: ${opts.reason}`;
  return line;
}

/** A field value short enough for one log line. */
export function shortValue(v: unknown): string {
  if (v == null || v === '') return 'none';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 40 ? `${s.slice(0, 39)}…` : s;
}
