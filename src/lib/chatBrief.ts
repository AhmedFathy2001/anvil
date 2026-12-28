// The login brief: one or two chat lines the plugin prints once per login, so somebody who never
// opens the side panel still hears where they stand. Pure — app/api/plugin/brief gathers the facts.
//
//   Bingo X is live: your team is 2nd of 5, 3 tiles nearly done · SOTW Mining: 9th, 1.2M XP to 8th
//
// Everyone gets bingo + weekly; Champions choose what goes in (lib/chatLook effectiveBrief).

import type { BriefItem, Tone } from '@/lib/chatFeedRules';

export interface BriefLine {
  tone: Tone;
  text: string;
}

export interface BriefFacts {
  /** `solo`: a players board — the rank is yours, `teams` counts players. */
  bingo: { name: string; rank: number | null; teams: number; nearly: string[]; solo?: boolean } | null;
  /** The character's OTHER live boards (the config's `boards`, minus the one in `bingo`); rank is null where hidden. */
  others?: { name: string; rank: number | null; of: number; done: number; total: number; points: boolean }[];
  weeklies: { label: string; unit: 'XP' | 'KC' | 'h' | 'drops' | 'points'; rank: number | null; gained: number; ahead: number | null }[];
  clanEvents: { title: string; startsInMin: number }[];
  goal: { text: string; pct: number } | null;
  /** The weekly activity streak's line (lib/activityStreak streakBriefLine), when there is one. */
  streak?: string | null;
}

const ord = (n: number) => {
  const v = n % 100;
  return `${n}${['th', 'st', 'nd', 'rd'][(v - 20) % 10] ?? ['th', 'st', 'nd', 'rd'][v] ?? 'th'}`;
};

export function amount(n: number, unit: 'XP' | 'KC' | 'h' | 'drops' | 'points'): string {
  if (unit === 'points') return `${Math.round(n).toLocaleString('en-US')} ${Math.round(n) === 1 ? 'point' : 'points'}`;
  if (unit === 'drops') return `${Math.round(n).toLocaleString('en-US')} ${Math.round(n) === 1 ? 'drop' : 'drops'}`;
  if (unit === 'h') return `${(n / 1000).toFixed(1)}h`;
  if (unit === 'KC') return `${Math.round(n).toLocaleString('en-US')} KC`;
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1))}M XP`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K XP`;
  return `${Math.round(n)} XP`;
}

function when(min: number): string {
  if (min <= 0) return 'on now';
  if (min < 60) return `in ${min}m`;
  return `in ${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ''}`;
}

/** At most this long per line: the chatbox wraps past it and a brief that wraps reads as a wall. */
const MAX_LINE = 150;

export function composeBrief(items: BriefItem[], f: BriefFacts): BriefLine[] {
  const first: string[] = [];
  const second: string[] = [];
  let tone: Tone = 'info';
  const want = new Set(items);

  if (want.has('bingo') && f.bingo) {
    const b = f.bingo;
    const parts = [b.rank != null ? `${b.solo ? 'you’re' : 'your team is'} ${ord(b.rank)}${b.teams > 1 ? ` of ${b.teams}` : ''}` : null];
    if (b.nearly.length) parts.push(`${b.nearly.length} tile${b.nearly.length === 1 ? '' : 's'} nearly done`);
    if (!f.others?.length) first.push(`${b.name} is live${parts.some(Boolean) ? `: ${parts.filter(Boolean).join(', ')}` : ''}`);
    if (b.nearly.length) tone = 'near';
  }
  if (want.has('bingo') && f.others?.length) {
    // Several boards: one compact line, "3 boards live: Lab 185th/201 · Side 5/9 tiles · Chat 1/9 tiles".
    const entry = (n: string, rank: number | null, of: number, done: number, total: number, points: boolean) => {
      const name = n.length > 22 ? `${n.slice(0, 21)}…` : n;
      return rank != null ? `${name} ${ord(rank)}${of > 1 ? `/${of}` : ''}` : total > 0 ? `${name} ${done}/${total}${points ? ' pts' : ' tiles'}` : name;
    };
    const all = [
      ...(f.bingo ? [entry(f.bingo.name, f.bingo.rank, f.bingo.teams, 0, 0, false)] : []),
      ...f.others.map((o) => entry(o.name, o.rank, o.of, o.done, o.total, o.points)),
    ];
    const shown = all.slice(0, 4);
    const rest = all.length - shown.length;
    first.push(`${all.length} boards live: ${shown.join(' · ')}${rest > 0 ? ` · +${rest} more` : ''}`);
  }
  if (want.has('weekly')) {
    for (const w of f.weeklies.slice(0, 2)) {
      if (w.rank == null) first.push(`${w.label}: not on the board yet`);
      else if (w.gained <= 0) first.push(`${w.label}: ${ord(w.rank)} with ${amount(0, w.unit)}`);
      else if (w.rank === 1) first.push(`${w.label}: leading with ${amount(w.gained, w.unit)}`);
      else first.push(`${w.label}: ${ord(w.rank)}${w.ahead != null ? `, ${amount(Math.max(1, w.ahead - w.gained), w.unit)} to ${ord(w.rank - 1)}` : ''}`);
    }
  }
  // The streak leads the second line: it's the one thing here about the player, not an event.
  if (want.has('streak') && f.streak) second.push(f.streak);
  if (want.has('tiles') && f.bingo?.nearly.length) second.push(`Nearly done: ${f.bingo.nearly.slice(0, 3).join(', ')}`);
  if (want.has('clanEvents')) for (const e of f.clanEvents.slice(0, 2)) second.push(`${e.title} ${when(e.startsInMin)}`);
  if (want.has('goals') && f.goal) second.push(`Goal: ${f.goal.text} (${Math.round(f.goal.pct)}%)`);

  const fit = (parts: string[]) => {
    let line = '';
    for (const p of parts) {
      const next = line ? `${line} · ${p}` : p;
      if (next.length > MAX_LINE) break;
      line = next;
    }
    return line;
  };
  const out: BriefLine[] = [];
  const a = fit(first);
  const b = fit(second);
  if (a) out.push({ tone, text: a });
  if (b) out.push({ tone: 'info', text: b });
  return out;
}

/** "in 2d 19h", for something days away. */
function until(ms: number): string {
  const min = Math.max(1, Math.floor(ms / 60_000));
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d${h % 24 ? ` ${h % 24}h` : ''}`;
}

/**
 * The line about a clan vote the player can still make: the soonest to close they haven't voted in.
 * Said at every login until they vote or it closes, so nobody who voted hears it again.
 */
export function pollBriefLine(polls: { question: string; closesAt: string | null; mine: string[] }[], now: number): BriefLine | null {
  const open = polls.filter((p) => p.mine.length === 0 && p.closesAt && Date.parse(p.closesAt) > now);
  const p = open[0];
  if (!p) return null;
  const more = open.length > 1 ? ` (and ${open.length - 1} more)` : '';
  const tail = `${more} Closes in ${until(Date.parse(p.closesAt!) - now)}. Vote in the Anvil panel’s Clan tab.`;
  const head = 'Clan vote: ';
  const room = MAX_LINE - head.length - tail.length;
  const q = p.question.trim().length > room ? `${p.question.trim().slice(0, room - 1).trimEnd()}…` : p.question.trim();
  return { tone: 'warn', text: `${head}${q}${/[?!.…]$/.test(q) ? '' : '.'}${tail}` };
}
