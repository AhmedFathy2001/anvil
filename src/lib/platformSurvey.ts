// Anvil's own surveys (platform_surveys): the question types, answer checking, and the results split
// by who answered.
//
// The people answering are signed in, and each response carries a snapshot of who they were on Anvil
// at the time (RespondentContext, built by lib/respondentContext). They never see it; staff read the
// results split by it, so "do hosts find setup quick?" is a filter rather than a guess.
//
// Pure: no database, no `@/` imports.

export const PLATFORM_QUESTION_TYPES = ['agree', 'rating', 'single', 'multi', 'text'] as const;
export type PlatformQuestionType = (typeof PLATFORM_QUESTION_TYPES)[number];
export const QUESTION_TYPE_LABEL: Record<PlatformQuestionType, string> = {
  agree: 'Agree / disagree',
  rating: 'Rating 1–5',
  single: 'Pick one',
  multi: 'Pick several',
  text: 'Written answer',
};

export const SURVEY_STATUSES = ['draft', 'open', 'closed'] as const;
export type SurveyStatus = (typeof SURVEY_STATUSES)[number];

export interface PlatformQuestion {
  id: number;
  type: PlatformQuestionType;
  prompt: string;
  options: string[];
  maxPicks: number | null;
  required: boolean;
}

export type AnswerValue = number | string | string[];
export type AnswerMap = Record<string, AnswerValue>;

export function isQuestionType(v: unknown): v is PlatformQuestionType {
  return typeof v === 'string' && (PLATFORM_QUESTION_TYPES as readonly string[]).includes(v);
}

export function parseJsonArray(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function parseJsonObject<T = Record<string, unknown>>(json: string | null | undefined): T | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as T) : null;
  } catch {
    return null;
  }
}

/** A URL-safe slug from a title: lower case, words joined by '-'. */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function isSurveyOpen(s: { status: string; closesAt: string | null }, now = Date.now()): boolean {
  if (s.status !== 'open') return false;
  if (!s.closesAt) return true;
  const t = Date.parse(s.closesAt);
  return Number.isNaN(t) || t > now;
}

/**
 * Check answers against the questions. Answers are saved as people go, so a partial set is fine;
 * `complete` (pressing Done) is when required questions must be there. Unknown keys and values not
 * among a question's options are dropped rather than refused, so one stale tab cannot wedge a save.
 */
export function cleanAnswers(
  questions: PlatformQuestion[],
  raw: unknown,
  complete: boolean,
): { ok: true; clean: AnswerMap } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Malformed answers' };
  const input = raw as Record<string, unknown>;
  const clean: AnswerMap = {};
  for (const q of questions) {
    const v = input[String(q.id)];
    if (q.type === 'agree' || q.type === 'rating') {
      const n = typeof v === 'number' ? v : Number(v);
      if (Number.isInteger(n) && n >= 1 && n <= 5) clean[q.id] = n;
    } else if (q.type === 'text') {
      if (typeof v === 'string' && v.trim()) clean[q.id] = v.trim().slice(0, 4000);
    } else if (q.type === 'single') {
      if (typeof v === 'string' && q.options.includes(v)) clean[q.id] = v;
    } else {
      const arr = Array.isArray(v) ? v : [];
      let picked = Array.from(new Set(arr.filter((o): o is string => typeof o === 'string' && q.options.includes(o))));
      if (q.maxPicks && q.maxPicks > 0) picked = picked.slice(0, q.maxPicks);
      if (picked.length) clean[q.id] = picked;
    }
    if (complete && q.required && clean[q.id] === undefined) {
      return { ok: false, error: `“${q.prompt}” needs an answer.` };
    }
  }
  return { ok: true, clean };
}

/** How many questions have an answer. */
export function answeredCount(questions: PlatformQuestion[], answers: AnswerMap): number {
  return questions.filter((q) => answers[q.id] !== undefined).length;
}

// ── Who answered ─────────────────────────────────────────────────────────────────────────────────

/** Who someone was on Anvil when they answered or reported. Staff-only. */
export interface RespondentContext {
  clans: { id: number; name: string; role: string }[];
  /** Their highest clan role anywhere: owner > admin > moderator > treasurer > member, or 'none'. */
  topRole: string;
  eventsJoined: number;
  /** 'free' when they have no active Supporter tier. */
  supporterTier: string;
  usesPlugin: boolean;
  accountAgeDays: number;
}

export const ROLE_ORDER = ['owner', 'admin', 'moderator', 'treasurer', 'member'] as const;

export function topRoleOf(roles: string[]): string {
  for (const r of ROLE_ORDER) if (roles.includes(r)) return r;
  return 'none';
}

export const SPLITS = [
  { id: 'everyone', label: 'Everyone' },
  { id: 'clan', label: 'Clan' },
  { id: 'role', label: 'Clan role' },
  { id: 'events', label: 'Events joined' },
  { id: 'tier', label: 'Supporter tier' },
  { id: 'plugin', label: 'Uses plugin' },
  { id: 'age', label: 'Account age' },
] as const;
export type SplitId = (typeof SPLITS)[number]['id'];

export function isSplitId(v: unknown): v is SplitId {
  return typeof v === 'string' && SPLITS.some((s) => s.id === v);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The group(s) one respondent falls in for a split. Clan is the one split where a person can be in
 * several groups at once, since people hold seats in more than one clan.
 */
export function segmentsOf(ctx: RespondentContext | null, split: SplitId): string[] {
  if (split === 'everyone') return ['Everyone'];
  if (!ctx) return ['Unknown'];
  switch (split) {
    case 'clan':
      return ctx.clans.length ? ctx.clans.map((c) => c.name) : ['No clan'];
    case 'role':
      return [ctx.topRole === 'none' ? 'No clan role' : cap(ctx.topRole)];
    case 'events':
      return [ctx.eventsJoined === 0 ? 'No events' : ctx.eventsJoined <= 2 ? '1–2 events' : ctx.eventsJoined <= 9 ? '3–9 events' : '10+ events'];
    case 'tier':
      return [cap(ctx.supporterTier || 'free')];
    case 'plugin':
      return [ctx.usesPlugin ? 'Uses plugin' : 'No plugin'];
    case 'age':
      return [ctx.accountAgeDays < 30 ? 'Under a month' : ctx.accountAgeDays < 180 ? '1–6 months' : 'Over 6 months'];
  }
}

/** Short tags describing a respondent, shown beside their written answers and reports. */
export function contextTags(ctx: RespondentContext | null): string[] {
  if (!ctx) return [];
  const tags: string[] = [];
  if (ctx.clans.length) tags.push(...ctx.clans.slice(0, 2).map((c) => (c.role === 'member' ? c.name : `${c.name} (${c.role})`)));
  else tags.push('No clan');
  if (ctx.clans.length > 2) tags.push(`+${ctx.clans.length - 2} clans`);
  tags.push(ctx.eventsJoined === 1 ? 'Joined 1 event' : `Joined ${ctx.eventsJoined} events`);
  tags.push(cap(ctx.supporterTier || 'free'));
  if (ctx.usesPlugin) tags.push('Plugin');
  return tags;
}

// ── Results ──────────────────────────────────────────────────────────────────────────────────────

export interface ScaleGroup {
  label: string;
  n: number;
  /** Count of each answer 1..5 (index 0 = 1). */
  dist: [number, number, number, number, number];
  mean: number;
}
export interface ChoiceGroup {
  label: string;
  n: number;
  counts: Record<string, number>;
}
export interface TextAnswer {
  text: string;
  tags: string[];
  respondent: string | null;
}

export type QuestionResult =
  | { question: PlatformQuestion; kind: 'scale'; groups: ScaleGroup[] }
  | { question: PlatformQuestion; kind: 'choice'; groups: ChoiceGroup[] }
  | { question: PlatformQuestion; kind: 'text'; answers: TextAnswer[] };

export interface ResponseRow {
  answers: AnswerMap;
  context: RespondentContext | null;
  respondent: string | null;
}

/** Groups in a stable order: largest first, 'Unknown' and 'No …' last. */
function orderGroups<T extends { label: string; n: number }>(groups: T[]): T[] {
  const tail = (l: string) => (l === 'Unknown' || l.startsWith('No ') ? 1 : 0);
  return groups.sort((a, b) => tail(a.label) - tail(b.label) || b.n - a.n || a.label.localeCompare(b.label));
}

export function aggregate(questions: PlatformQuestion[], rows: ResponseRow[], split: SplitId): QuestionResult[] {
  return questions.map((q): QuestionResult => {
    if (q.type === 'text') {
      const answers: TextAnswer[] = [];
      for (const r of rows) {
        const v = r.answers[q.id];
        if (typeof v === 'string' && v) answers.push({ text: v, tags: contextTags(r.context), respondent: r.respondent });
      }
      return { question: q, kind: 'text', answers };
    }
    if (q.type === 'agree' || q.type === 'rating') {
      const by = new Map<string, ScaleGroup>();
      for (const r of rows) {
        const v = r.answers[q.id];
        if (typeof v !== 'number' || v < 1 || v > 5) continue;
        for (const label of segmentsOf(r.context, split)) {
          const g = by.get(label) ?? { label, n: 0, dist: [0, 0, 0, 0, 0], mean: 0 };
          g.n += 1;
          g.dist[v - 1] += 1;
          by.set(label, g);
        }
      }
      const groups = [...by.values()].map((g) => ({ ...g, mean: g.n ? g.dist.reduce((s, c, i) => s + c * (i + 1), 0) / g.n : 0 }));
      return { question: q, kind: 'scale', groups: orderGroups(groups) };
    }
    const by = new Map<string, ChoiceGroup>();
    for (const r of rows) {
      const v = r.answers[q.id];
      const picked = Array.isArray(v) ? v : typeof v === 'string' ? [v] : [];
      if (!picked.length) continue;
      for (const label of segmentsOf(r.context, split)) {
        const g = by.get(label) ?? { label, n: 0, counts: {} };
        g.n += 1;
        for (const o of picked) g.counts[o] = (g.counts[o] ?? 0) + 1;
        by.set(label, g);
      }
    }
    return { question: q, kind: 'choice', groups: orderGroups([...by.values()]) };
  });
}

/** Share of a scale group that agreed (4 or 5), as a whole percent. */
export function agreeShare(g: ScaleGroup): number {
  return g.n ? Math.round(((g.dist[3] + g.dist[4]) / g.n) * 100) : 0;
}

/** Starter questions for a new survey, editable once loaded. */
export const STARTER_QUESTIONS: Omit<PlatformQuestion, 'id'>[] = [
  { type: 'agree', prompt: 'Setting up an event is quick.', options: [], maxPicks: null, required: false },
  { type: 'agree', prompt: 'The plugin credits my drops correctly.', options: [], maxPicks: null, required: false },
  { type: 'agree', prompt: 'I can find my team’s progress easily.', options: [], maxPicks: null, required: false },
  {
    type: 'multi',
    prompt: 'What slows you down most?',
    options: ['Setting up teams', 'Writing tiles', 'Checking proof screenshots', 'Getting people to sign up', 'Discord posts and pings'],
    maxPicks: 2,
    required: false,
  },
  { type: 'text', prompt: 'If you could change one thing, what would it be?', options: [], maxPicks: null, required: false },
];
