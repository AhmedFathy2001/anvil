/**
 * Turns matched credits into the submission bodies the plugin used to POST itself, one per proof or
 * ping, so the submissions route (validation, caps, completions, live push) stays the only writer.
 * Pure — the facts route sends what this returns.
 */
import { RAID_KEY_MODES } from '@/lib/tileConditionsCheck';
import { RUN_DEPTH, isRunId } from '@/lib/tileConditions';
import { RAID_OPTIONS } from '@/lib/tileCreatorConfig';
import { killWantsProof, MAX_PING_AMOUNT, planPings, type Credit, type Fact, type FactBoard } from '@/lib/pluginFacts/match';
import { parseTrialRankTile } from '@/lib/barracudaTrials';

export interface Coop {
  teammates?: string[];
  partySize?: number;
}

export interface PlannedSubmission {
  board: FactBoard;
  body: Record<string, unknown>;
  credit: Credit;
}

const BANNER: Record<Exclude<Credit['kind'], 'tile' | 'raid'>, string> = { drop: 'BINGO DROP', value: 'BINGO VALUE', kill: 'BINGO KILL' };

export function formatGp(gp: number): string {
  if (gp >= 1_000_000) return `${(gp / 1_000_000).toFixed(1)}M gp`;
  if (gp >= 1_000) return `${Math.round(gp / 1_000)}k gp`;
  return `${gp} gp`;
}

/** m:ss, as the game prints a clear time. */
export function clock(sec: number): string {
  const s = sec % 60;
  return `${Math.floor(sec / 60)}:${s < 10 ? '0' : ''}${s}`;
}

function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

/**
 * A `tile` fact's proof banner and submission note: the text the plugin used to write itself for
 * each kind (a gain ping without a screenshot is "counted", its proof "detected").
 */
export function tileText(c: Credit, withImage: boolean): { title: string; detail: string; note: string } {
  const f = c.fact!;
  const row = c.row ?? { tileId: c.tileId, label: c.label };
  const what = f.what ?? '';
  const auto = (s: string) => `[Auto] ${s} — detected by RuneLite plugin`;
  const lvl = f.lvl ? `  level ${f.lvl}` : '';
  const activity = row.activity ?? c.label;
  switch (c.tileKind) {
    case 'gain':
      return {
        title: 'BINGO GAIN',
        detail: `${c.label}  ×${c.amount}  (${c.have}/${c.of})`,
        note: `[Auto] ${c.label} gain(s) ${withImage ? 'detected' : 'counted'} by RuneLite plugin`,
      };
    case 'timed': {
      const t = clock(f.sec ?? 0);
      const trial = f.tr || parseTrialRankTile(row.activity);
      return {
        title: 'BINGO TIMED',
        detail: trial ? `${activity}  ${t}` : `${activity}  ${t}  (cap ${clock(row.thresholdSeconds ?? 0)})${lvl}`,
        note: `[Auto] ${activity} cleared in ${t} by RuneLite plugin`,
      };
    }
    case 'deathless':
      return {
        title: 'BINGO DEATHLESS',
        detail: `${activity}  deathless${(row.partySize ?? 0) > 0 ? `  party ${f.party ?? 0}` : ''}${lvl}  (${c.have}/${c.of})`,
        note: `[Auto] ${activity} deathless run detected by RuneLite plugin`,
      };
    case 'lms': {
      const place = ordinal(f.place ?? 1);
      const kills = `${f.kills ?? 0} ${f.kills === 1 ? 'kill' : 'kills'}`;
      return {
        title: 'BINGO LMS',
        detail: `Placed ${place} — ${kills}  (needs top ${Math.max(1, row.placementCap ?? 1)})`,
        note: auto(`LMS ${place} place, ${kills}`),
      };
    }
    case 'pvp':
      return { title: 'BINGO PVP KILL', detail: `Killed ${what}  (${c.have}/${c.of})`, note: auto(`PvP kill on ${what}`) };
    case 'diary':
      return { title: 'DIARY COMPLETE', detail: `${what} Diary`, note: auto(`${what} diary completed`) };
    case 'ca':
      return { title: 'COMBAT TASK', detail: `${f.tier}: ${what}`, note: auto(`${f.tier} combat task "${what}" completed`) };
    default:
      return f.pg
        ? { title: 'COLLECTION LOG PAGE', detail: what, note: `[Auto] Finished collection log page: ${what}` }
        : { title: 'COLLECTION LOG', detail: what, note: auto(`New collection log slot: ${what}`) };
  }
}

/** A raid clear's proof banner and note (lib/tileConditions): what was seen, then the tile's count. */
export function raidText(c: Credit): { title: string; detail: string; note: string } {
  const f = c.raid!;
  const run = RAID_KEY_MODES.get(f.key.toLowerCase());
  if (run && isRunId(run.raid)) {
    // A run (lib/runKinds): its time is the game's delve / wave times added up to the tile's depth.
    const word = RUN_DEPTH[run.raid].word;
    const place = RAID_OPTIONS.find((r) => r.id === run.raid)!.label;
    const bits = [f.dl != null ? `${word} ${f.dl}` : null, f.sec != null ? `${f.to != null ? `${word} ${f.to} in ` : ''}${clock(f.sec)}` : null].filter(Boolean);
    return {
      title: 'BINGO RUN',
      detail: `${c.label}  ${bits.join('  ')}${bits.length ? '  ' : ''}(${c.have}/${c.of})`,
      note: `[Auto] ${place}${f.dl != null ? `, reached ${word} ${f.dl}` : ''}${f.sec == null ? '' : f.to != null ? `, ${word} ${f.to} cleared at ${clock(f.sec)} of ${word} time` : `, ${clock(f.sec)} of ${word} time`}, checked and counted by the site from the RuneLite plugin`,
    };
  }
  const bits = [f.sec != null ? clock(f.sec) : null, f.party ? `party ${f.party}` : null, f.lvl != null ? `level ${f.lvl}` : null].filter(Boolean);
  const name = f.key.replace(/\b\w/g, (ch) => ch.toUpperCase());
  return {
    title: 'BINGO RUN',
    detail: `${c.label}  ${bits.join('  ')}${bits.length ? '  ' : ''}(${c.have}/${c.of})`,
    note: `[Auto] ${name} clear${f.sec != null ? ` in ${clock(f.sec)}` : ''} checked and counted by the site from the RuneLite plugin`,
  };
}

/** A raid credit's submission: one clear, with what the plugin saw of its company for a shared raid. */
function raidBody(c: Credit, board: FactBoard, img: string | null, proof: Record<string, unknown> | null, coop: Coop | null, pendingKey: string | null): Record<string, unknown> {
  const f = c.raid!;
  const text = raidText(c);
  const shot = !!img || !!pendingKey;
  const party = Math.max(f.party ?? 0, coop?.partySize ?? 0);
  return {
    tileId: c.tileId,
    teamId: board.teamId,
    creditPlayerId: board.playerId,
    amount: 1,
    note: withInvNote(text.note, c),
    imageUrl: img,
    // The party's ToA reads disagreeing: a flag for staff review (lib/toaPartyReads).
    ...(c.inferred ? { inferred: c.inferred } : {}),
    ...(!img && pendingKey ? { proofKey: pendingKey } : {}),
    ...(f.sec != null ? { durationSeconds: f.sec } : {}),
    ...gearFields(c),
    // "Counted once per raid" (lib/coopRuns): the reports of one raid merge on these.
    ...(coop?.teammates?.length ? { coopGroup: coop.teammates } : {}),
    ...(party > 1 ? { coopPartySize: party } : {}),
    ...(shot && proof ? { proof: { ...proof, title: text.title, detail: text.detail } } : {}),
  };
}

/** The submission body for a `tile` credit — what the plugin's own POST carried for that kind. */
function tileBody(c: Credit, board: FactBoard, img: string | null, proof: Record<string, unknown> | null, coop: Coop | null, pendingKey: string | null): Record<string, unknown> {
  const f = c.fact!;
  const shot = !!img || !!pendingKey;
  const legacy = f.note != null;
  const text = legacy ? null : tileText(c, shot);
  const row = c.row;
  const coopNeeded = legacy || (c.tileKind === 'deathless' && ((row?.coopCredit ?? '').toLowerCase() === 'per-kill' || (row?.coopMinMembers ?? 0) > 0));
  return {
    tileId: c.tileId,
    teamId: board.teamId,
    creditPlayerId: board.playerId,
    amount: c.amount,
    note: withInvNote(legacy ? f.note : text!.note, c),
    imageUrl: img,
    ...(!img && pendingKey ? { proofKey: pendingKey } : {}),
    ...(f.sec != null ? { durationSeconds: f.sec } : {}),
    ...gearFields(c),
    ...(f.item != null ? { itemId: f.item } : {}),
    ...(c.inferred || f.inf ? { inferred: c.inferred || f.inf } : {}),
    ...(coopNeeded && coop
      ? {
          ...(coop.teammates?.length ? { coopGroup: coop.teammates } : {}),
          ...((coop.partySize ?? 0) > 1 ? { coopPartySize: coop.partySize } : {}),
        }
      : {}),
    ...(shot && proof ? { proof: text ? { ...proof, title: text.title, detail: text.detail } : proof } : {}),
  };
}

/**
 * A drop's stamp line names the item(s) that dropped, then the tile: "Twisted bow  ×1  for Raids
 * uniques  (2/3)". Unnamed ids (no item data to hand) fall back to the tile alone, as before.
 */
export function dropDetail(c: Credit, nameOf: (id: number) => string | undefined): string {
  const names = [...new Set((c.got ?? []).map(nameOf).filter((n): n is string => !!n))];
  const tail = `×${c.amount}  (${c.have}/${c.of})`;
  if (!names.length) return `${c.label}  ${tail}`;
  const items = names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ');
  return items.toLowerCase() === c.label.toLowerCase() ? `${items}  ${tail}` : `${items}  ${tail}  for ${c.label}`;
}

/** A note with the ToA invocation read behind it appended (lib/toaPartyReads partyNote), within the 500 limit. */
function withInvNote(note: string | null | undefined, c: Credit): string | null | undefined {
  if (!c.invNote) return note;
  return (note ? `${note}${/[.!?]$/.test(note) ? '' : '.'} ${c.invNote}` : c.invNote).slice(0, 500);
}

/** The encounter's gear value and the encounter (lib/gearRules), when the site judged one. */
function gearFields(c: Credit): Record<string, unknown> {
  return { ...(c.gp != null ? { gearValue: c.gp, ...(c.enc ? { encounter: c.enc } : {}) } : {}), ...(c.runFacts ? { runFacts: c.runFacts } : {}) };
}

/** A timed fight on a kill tile (a survival rule, 'longest'): how long it lasted, and how it ended. */
function fightNote(c: Credit, unit: string): string {
  return `[Auto] ${c.label}: ${c.died ? 'died after' : `${unit} after`} ${clock(c.sec ?? 0)} (from your first hit), counted by RuneLite plugin`;
}

function note(c: Credit, unit: string): string {
  if (c.kind === 'value') return `[Auto] loot worth ${formatGp(c.amount)} (${c.label}) counted by RuneLite plugin`;
  if (c.kind === 'kill') return `[Auto] ${c.label} ${unit}(s) counted by RuneLite plugin`;
  return `[Auto] ${c.label} detected by RuneLite plugin`;
}

/**
 * @param img  the batch's screenshot (already uploaded), or null
 * @param proof the client's proof metadata (tz, capturedAt, tick, chat, split); title/detail are set per credit
 * @param units kill tile id → its noun ("kill", "lap")
 * @param pendingKey the batch's screenshot is on its way (lib/proofAfter): every body that would have
 *   carried it carries this key instead, and is filed as if it had it
 * @param nameOf item id → its in-game name, so a drop's stamp names what dropped
 */
export function planSubmissions(
  credits: Credit[],
  boardOf: (c: Credit) => FactBoard | null,
  img: string | null,
  proof: Record<string, unknown> | null,
  coop: Coop | null,
  units: Map<number, string> = new Map(),
  pendingKey: string | null = null,
  nameOf: (id: number) => string | undefined = () => undefined,
): PlannedSubmission[] {
  const out: PlannedSubmission[] = [];
  const shot = !!img || !!pendingKey;
  for (const c of credits) {
    const board = boardOf(c);
    if (!board) continue;
    if (c.kind === 'tile') {
      out.push({ board, credit: c, body: tileBody(c, board, img, proof, coop, pendingKey) });
      continue;
    }
    if (c.kind === 'raid') {
      out.push({ board, credit: c, body: raidBody(c, board, img, proof, coop, pendingKey) });
      continue;
    }
    const unit = units.get(c.tileId) ?? 'kill';
    const base: Record<string, unknown> = {
      tileId: c.tileId,
      teamId: board.teamId,
      creditPlayerId: board.playerId,
      note: withInvNote(c.sec != null ? fightNote(c, unit) : note(c, unit), c),
      ...(c.sec != null && c.sec > 0 ? { durationSeconds: c.sec } : {}),
      ...(c.itemId != null ? { itemId: c.itemId } : {}),
      ...(c.inferred ? { inferred: c.inferred } : {}),
      ...gearFields(c),
      ...(c.kind === 'kill' && c.coop && coop
        ? {
            ...(coop.teammates?.length ? { coopGroup: coop.teammates } : {}),
            ...((coop.partySize ?? 0) > 1 ? { coopPartySize: coop.partySize } : {}),
          }
        : {}),
    };
    const detail =
      c.kind === 'value' ? `${c.label}  ${formatGp(c.amount)}` : c.kind === 'drop' ? dropDetail(c, nameOf) : `${c.label}  ×${c.amount}  (${c.have}/${c.of})`;
    const withProof = (amount: number) => ({
      ...base,
      amount,
      imageUrl: img,
      ...(!img && pendingKey ? { proofKey: pendingKey } : {}),
      ...(proof ? { proof: { ...proof, title: BANNER[c.kind as keyof typeof BANNER], detail } } : {}),
    });
    if (c.kind !== 'kill') {
      out.push({ board, credit: c, body: withProof(c.amount) });
      continue;
    }
    if (shot && killWantsProof(c)) {
      out.push({ board, credit: c, body: withProof(c.amount) });
      continue;
    }
    // Count-only pings. Without the screenshot a proof would have wanted, split into ≤10s rather
    // than lose the count (the site flags an oversized ping; a refused one would be gone).
    const pings = planPings(c.parts ?? [c.amount], c.amount, c.pingMax) ?? chunk(c.amount, MAX_PING_AMOUNT);
    for (const amount of pings) out.push({ board, credit: c, body: { ...base, amount, imageUrl: null } });
  }
  return out;
}

function chunk(total: number, size: number): number[] {
  const out: number[] = [];
  for (let left = total; left > 0; left -= size) out.push(Math.min(size, left));
  return out;
}

/** How one credit's filing went: in, refused for good (a 4xx), or failed for a passing reason. */
export type Outcome = 'ok' | 'refused' | 'retry';

/** A credit's outcome from its submissions': in if any landed, else retry if any failed for a passing reason. */
export function creditOutcome(plans: Outcome[]): Outcome {
  return plans.includes('ok') ? 'ok' : plans.includes('retry') ? 'retry' : 'refused';
}

/**
 * The facts the plugin must send again: each fact one of whose credits failed for a passing reason
 * (a 5xx, a throw, a rate limit, or never sent), with the tiles it did land on or was refused by in
 * `done`, so the re-send files only what failed and never credits a tile twice. A credit with no
 * outcome (no board to file on) is not retried: nothing about it would change.
 */
export function retryFacts(facts: Fact[], credits: Credit[], outcome: (c: Credit) => Outcome | undefined): Fact[] {
  const retry = new Set<number>();
  const done = new Map<number, Set<number>>();
  for (const c of credits) {
    const o = outcome(c);
    if (!o) continue;
    for (const i of c.fi ?? []) {
      if (o === 'retry') retry.add(i);
      else {
        if (!done.has(i)) done.set(i, new Set());
        done.get(i)!.add(c.tileId);
      }
    }
  }
  return [...retry].sort((a, b) => a - b).map((i) => {
    const d = new Set([...(facts[i].done ?? []), ...(done.get(i) ?? [])]);
    return d.size ? { ...facts[i], done: [...d] } : facts[i];
  });
}
