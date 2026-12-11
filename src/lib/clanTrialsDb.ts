// Trials to join a clan: storage and the steps (rules in lib/clanTrials).
//
// Applicant: start (a draft), choose raids and how (raid with staff / send a recording), send it in.
// Staff: grade each item, add notes, then pass or fail. The applicant is told either way.

import { and, desc, eq, inArray } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanTrials, userNotices } from '@/db/schema';
import { cleanEntries, cleanGrades, entryProblems, parseSheetSetting, tally, trialGate, TRIAL_SHEET_KEY, type Grade, type RaidEntry, type TrialGate, type TrialSheet } from '@/lib/clanTrials';
import { isBannedFromClan } from '@/lib/clanBans';
import { mayAddressClan } from '@/lib/clanAddress';
import { mayJoinWith } from '@/lib/characterState';
import { getSetting, setSetting } from '@/lib/settings';

export async function loadSheet(clanId: number): Promise<TrialSheet> {
  return parseSheetSetting(await getSetting(clanId, TRIAL_SHEET_KEY));
}

/** May this person read this clan's trial sheet (lib/clanTrials trialGate)? Null ids: signed out. */
export async function trialGateFor(
  clan: { id: number; platformHidden: boolean | null },
  person: { playerId: number | null | undefined; userId: number | null | undefined },
): Promise<TrialGate> {
  if (clan.platformHidden) return 'hidden';
  const mayAddress = await mayAddressClan({ clanId: clan.id, playerId: person.playerId ?? null, userId: person.userId ?? null });
  const banned = mayAddress ? await isBannedFromClan(clan.id, person.playerId) : false;
  return trialGate({ platformHidden: false, mayAddress, banned });
}

export async function saveSheet(clanId: number, sheet: TrialSheet): Promise<void> {
  await setSetting(clanId, TRIAL_SHEET_KEY, JSON.stringify(sheet));
}

type Row = typeof clanTrials.$inferSelect;

export interface TrialView {
  id: number;
  status: string;
  rsn: string;
  sheet: TrialSheet;
  entries: Record<string, RaidEntry>;
  note: string | null;
  grades: Record<string, Grade>;
  notes: Record<string, string>;
  createdAt: string;
  submittedAt: string | null;
  decidedAt: string | null;
  decidedNote: string | null;
  tally: ReturnType<typeof tally>;
}

function view(r: Row, rsn: string, liveSheet: TrialSheet): TrialView {
  // A draft follows the clan's sheet as it is now; once sent in, it keeps the copy it was sent with.
  const sheet = r.status === 'draft' || !r.sheet ? liveSheet : parseSheetSetting(JSON.stringify(r.sheet));
  const entries = cleanEntries(r.entries, sheet);
  const grades = cleanGrades(r.grades, sheet);
  const notes = Object.fromEntries(Object.entries((r.notes ?? {}) as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  return {
    id: r.id,
    status: r.status,
    rsn,
    sheet,
    entries,
    note: r.note,
    grades,
    notes,
    createdAt: r.createdAt.toISOString(),
    submittedAt: r.submittedAt?.toISOString() ?? null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decidedNote: r.decidedNote,
    tally: tally(sheet, entries, grades),
  };
}

/**
 * The person's characters that may take a trial: their own, and come in by a real path (the plugin,
 * the XP check, or waiting on staff review), the same bar as applying (lib/characterState).
 */
export async function trialCharacters(playerId: number): Promise<{ id: number; rsn: string }[]> {
  const rows = await db.select().from(accounts).where(eq(accounts.playerId, playerId));
  return rows.filter((a) => mayJoinWith(a)).map((a) => ({ id: a.id, rsn: a.rsn }));
}

/** The applicant's latest trial with this clan, for each character that may take one. */
export async function myTrials(clanId: number, playerId: number): Promise<{ accountId: number; rsn: string; trial: TrialView | null }[]> {
  const accs = await trialCharacters(playerId);
  if (!accs.length) return [];
  const rows = await db
    .select()
    .from(clanTrials)
    .where(and(eq(clanTrials.clanId, clanId), inArray(clanTrials.accountId, accs.map((a) => a.id))))
    .orderBy(desc(clanTrials.createdAt));
  const sheet = await loadSheet(clanId);
  return accs.map((a) => {
    const r = rows.find((x) => x.accountId === a.id);
    return { accountId: a.id, rsn: a.rsn, trial: r ? view(r, a.rsn, sheet) : null };
  });
}

/** The applicant's live trial for this character, started if there isn't one. Their own characters only (the caller checks). */
export async function startTrial(clanId: number, accountId: number, userId: number): Promise<number> {
  const [live] = await db
    .select({ id: clanTrials.id })
    .from(clanTrials)
    .where(and(eq(clanTrials.clanId, clanId), eq(clanTrials.accountId, accountId), inArray(clanTrials.status, ['draft', 'submitted'])))
    .limit(1);
  if (live) return live.id;
  const [made] = await db.insert(clanTrials).values({ clanId, accountId, userId }).onConflictDoNothing().returning({ id: clanTrials.id });
  if (made) return made.id;
  const [again] = await db
    .select({ id: clanTrials.id })
    .from(clanTrials)
    .where(and(eq(clanTrials.clanId, clanId), eq(clanTrials.accountId, accountId), inArray(clanTrials.status, ['draft', 'submitted'])))
    .limit(1);
  return again.id;
}

/**
 * The applicant changes their draft, or sends it in (`submit`). Returns what's still missing when it
 * can't be sent yet. Only a draft can change.
 */
export async function saveDraft(
  clanId: number,
  trialId: number,
  accountIds: number[],
  input: { entries: unknown; note: unknown; submit: boolean },
): Promise<{ ok: true } | { ok: false; problems: string[] }> {
  const [r] = await db
    .select()
    .from(clanTrials)
    .where(and(eq(clanTrials.id, trialId), eq(clanTrials.clanId, clanId), inArray(clanTrials.accountId, accountIds.concat(-1))))
    .limit(1);
  if (!r || r.status !== 'draft') return { ok: false, problems: ['This trial can’t be changed now.'] };
  const sheet = await loadSheet(clanId);
  if (!sheet.on) return { ok: false, problems: ['This clan isn’t taking trials right now.'] };
  const entries = cleanEntries(input.entries, sheet);
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 1000) || null : null;
  if (input.submit) {
    const problems = entryProblems(entries, sheet);
    if (problems.length) return { ok: false, problems };
  }
  await db
    .update(clanTrials)
    .set({
      entries,
      note,
      ...(input.submit ? { status: 'submitted', submittedAt: new Date(), sheet } : {}),
    })
    .where(and(eq(clanTrials.id, r.id), eq(clanTrials.status, 'draft')));
  return { ok: true };
}

/** The applicant takes it back: a draft, or one sent in that staff haven't decided. */
export async function withdrawTrial(clanId: number, trialId: number, accountIds: number[]): Promise<boolean> {
  const done = await db
    .update(clanTrials)
    .set({ status: 'withdrawn', decidedAt: new Date() })
    .where(and(eq(clanTrials.id, trialId), eq(clanTrials.clanId, clanId), inArray(clanTrials.accountId, accountIds.concat(-1)), inArray(clanTrials.status, ['draft', 'submitted'])))
    .returning({ id: clanTrials.id });
  return done.length > 0;
}

// ── Staff ───────────────────────────────────────────────────────────────────────────────────────

export async function waitingCount(clanId: number): Promise<number> {
  const rows = await db.select({ id: clanTrials.id }).from(clanTrials).where(and(eq(clanTrials.clanId, clanId), eq(clanTrials.status, 'submitted')));
  return rows.length;
}

/** Sent-in trials first, then the last 30 decided. */
export async function staffList(clanId: number): Promise<TrialView[]> {
  const sheet = await loadSheet(clanId);
  const rows = await db
    .select({ t: clanTrials, rsn: accounts.rsn })
    .from(clanTrials)
    .innerJoin(accounts, eq(accounts.id, clanTrials.accountId))
    .where(and(eq(clanTrials.clanId, clanId), inArray(clanTrials.status, ['submitted', 'passed', 'failed'])))
    .orderBy(desc(clanTrials.submittedAt))
    .limit(80);
  const waiting = rows.filter((r) => r.t.status === 'submitted');
  const decided = rows.filter((r) => r.t.status !== 'submitted').slice(0, 30);
  return [...waiting, ...decided].map((r) => view(r.t, r.rsn, sheet));
}

/** Staff grade items and write room notes, while it waits. Partial: only what's sent changes. */
export async function gradeTrial(clanId: number, trialId: number, userId: number, input: { grades?: unknown; notes?: unknown }): Promise<boolean> {
  const [r] = await db.select().from(clanTrials).where(and(eq(clanTrials.id, trialId), eq(clanTrials.clanId, clanId))).limit(1);
  if (!r || r.status !== 'submitted') return false;
  const sheet = parseSheetSetting(JSON.stringify(r.sheet));
  const grades = { ...cleanGrades(r.grades, sheet), ...cleanGrades(input.grades, sheet) };
  // A grade sent as null clears it.
  for (const [k, v] of Object.entries((input.grades ?? {}) as Record<string, unknown>)) if (v === null) delete grades[k];
  const notes = { ...((r.notes ?? {}) as Record<string, string>) };
  for (const [k, v] of Object.entries((input.notes && typeof input.notes === 'object' ? input.notes : {}) as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) notes[k.slice(0, 40)] = v.trim().slice(0, 500);
    else delete notes[k];
  }
  await db.update(clanTrials).set({ grades, notes, gradedByUserId: userId }).where(eq(clanTrials.id, r.id));
  return true;
}

/** Pass or fail. The applicant gets a notice with staff's words. */
export async function decideTrial(clanId: number, clanName: string, trialId: number, userId: number, result: 'passed' | 'failed', note: unknown): Promise<boolean> {
  const words = typeof note === 'string' ? note.trim().slice(0, 1000) || null : null;
  const [done] = await db
    .update(clanTrials)
    .set({ status: result, decidedAt: new Date(), decidedByUserId: userId, decidedNote: words })
    .where(and(eq(clanTrials.id, trialId), eq(clanTrials.clanId, clanId), eq(clanTrials.status, 'submitted')))
    .returning({ userId: clanTrials.userId });
  if (!done) return false;
  if (done.userId) {
    await db
      .insert(userNotices)
      .values({
        userId: done.userId,
        kind: 'clan-trial',
        refId: trialId,
        title: result === 'passed' ? `You passed your ${clanName} trial` : `Your ${clanName} trial: not this time`,
        body: (words ? `${words}\n\n` : '') + (result === 'passed' ? 'Staff will get you into the clan in game.' : 'You can see how each room went on the clan’s trial page, and try again later.'),
        createdAt: new Date().toISOString(),
      })
      .catch(() => null);
  }
  return true;
}
