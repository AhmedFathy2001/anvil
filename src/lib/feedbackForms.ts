// The three feedback forms: a bug report, general feedback, and a feature request.
//
// Each has its own address (/feedback/bug, /feedback/general, /feedback/feature) so a link can be sent
// for one form alone, and each is open to anyone: a signed-out sender may leave a Discord name if they
// want a reply. What a form asks lives here, once, so the page, the API and the staff inbox agree on
// the choices and on what a valid submission is.
//
// Pure: no database, no `@/` imports.

export const FEEDBACK_KINDS = ['bug', 'feedback', 'feature'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

/** The address segment of each form. 'general' reads better in a link than 'feedback/feedback'. */
export const FORM_SLUGS: Record<string, FeedbackKind> = { bug: 'bug', general: 'feedback', feature: 'feature' };
export const KIND_SLUG: Record<FeedbackKind, string> = { bug: 'bug', feedback: 'general', feature: 'feature' };
export const KIND_LABEL: Record<FeedbackKind, string> = { bug: 'Bug report', feedback: 'Feedback', feature: 'Feature request' };

export function isFeedbackKind(v: unknown): v is FeedbackKind {
  return typeof v === 'string' && (FEEDBACK_KINDS as readonly string[]).includes(v);
}

export const BUG_AREAS = ['Bingo board', 'Sign-ups', 'Plugin', 'Discord bot', 'Profile', 'Clan admin', 'Billing', 'Something else'] as const;
export const BUG_FREQUENCIES = ['Once', 'Sometimes', 'Every time'] as const;
export const FEEDBACK_MOODS = ['Rough', 'Meh', 'Okay', 'Good', 'Love it'] as const;
export const FEEDBACK_TOPICS = ['Bingo events', 'Sign-ups', 'RuneLite plugin', 'Discord bot', 'Clan admin', 'Profile', 'Supporter perks', 'Speed'] as const;
export const RECOMMEND_CHOICES = ['Not yet', 'Maybe', 'Already have'] as const;
export const FEATURE_IMPACTS = [
  { value: 'Nice to have', hint: 'I’d use it sometimes' },
  { value: 'A lot', hint: 'I’d use it every event' },
  { value: 'Dealbreaker', hint: 'I need it to keep using Anvil' },
] as const;
export const FEATURE_AUDIENCES = ['Just me', 'Players', 'Event hosts', 'Clan admins', 'Streamers'] as const;

export const MAX_ATTACHMENTS = 5;
export const MAX_STEPS = 15;

/** The structured part of a submission, stored as `feedback.details`. Every field optional. */
export interface FeedbackDetails {
  area?: string;
  steps?: string[];
  expected?: string;
  actual?: string;
  frequency?: string;
  mood?: number;
  topics?: string[];
  works?: string;
  annoys?: string;
  recommend?: string;
  today?: string;
  impact?: string;
  audience?: string[];
}

export interface CleanFeedback {
  kind: FeedbackKind;
  subject: string;
  /** A plain-text rendering of everything sent, so the row reads on its own anywhere it is shown. */
  body: string;
  details: FeedbackDetails;
  attachments: string[];
  contact: string | null;
  pageUrl: string | null;
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pick = <T extends string>(v: unknown, from: readonly T[]): T | undefined =>
  typeof v === 'string' && (from as readonly string[]).includes(v) ? (v as T) : undefined;
const pickMany = (v: unknown, from: readonly string[]): string[] =>
  Array.isArray(v) ? Array.from(new Set(v.filter((x): x is string => typeof x === 'string' && from.includes(x)))) : [];

/**
 * Check and tidy one submission. `isOwnMedia` says whether an attachment URL is one this site stored;
 * anything else is dropped, so a row can never point staff at an arbitrary address.
 */
export function cleanFeedback(
  raw: Record<string, unknown>,
  isOwnMedia: (url: string) => boolean,
): { ok: true; value: CleanFeedback } | { ok: false; error: string } {
  const kind: FeedbackKind = isFeedbackKind(raw.kind) ? raw.kind : 'bug';
  const d: Record<string, unknown> = raw.details && typeof raw.details === 'object' ? (raw.details as Record<string, unknown>) : {};
  const details: FeedbackDetails = {};
  const lines: string[] = [];
  let subject = str(raw.subject, 160);

  if (kind === 'bug') {
    details.area = pick(d.area, BUG_AREAS);
    details.steps = (Array.isArray(d.steps) ? d.steps : []).map((s) => str(s, 300)).filter(Boolean).slice(0, MAX_STEPS);
    details.expected = str(d.expected, 2000) || undefined;
    details.actual = str(d.actual, 2000) || undefined;
    details.frequency = pick(d.frequency, BUG_FREQUENCIES);
    if (!subject) return { ok: false, error: 'Say in a line what went wrong.' };
    if (details.area) lines.push(`Where: ${details.area}`);
    if (details.steps.length) lines.push('Steps:', ...details.steps.map((s, i) => `${i + 1}. ${s}`));
    if (details.expected) lines.push(`Expected: ${details.expected}`);
    if (details.actual) lines.push(`Instead: ${details.actual}`);
    if (details.frequency) lines.push(`How often: ${details.frequency}`);
  } else if (kind === 'feedback') {
    const mood = Number(d.mood);
    details.mood = Number.isInteger(mood) && mood >= 1 && mood <= 5 ? mood : undefined;
    details.topics = pickMany(d.topics, FEEDBACK_TOPICS);
    details.works = str(d.works, 3000) || undefined;
    details.annoys = str(d.annoys, 3000) || undefined;
    details.recommend = pick(d.recommend, RECOMMEND_CHOICES);
    if (!details.mood && !details.works && !details.annoys && !details.topics.length) {
      return { ok: false, error: 'Pick how it’s going or write a line, so there’s something to read.' };
    }
    if (!subject) {
      subject = details.annoys || details.works || (details.mood ? `Overall: ${FEEDBACK_MOODS[details.mood - 1]}` : 'Feedback');
      subject = subject.slice(0, 160);
    }
    if (details.mood) lines.push(`Overall: ${details.mood}/5 (${FEEDBACK_MOODS[details.mood - 1]})`);
    if (details.topics.length) lines.push(`About: ${details.topics.join(', ')}`);
    if (details.works) lines.push(`Works well: ${details.works}`);
    if (details.annoys) lines.push(`Annoying: ${details.annoys}`);
    if (details.recommend) lines.push(`Would recommend: ${details.recommend}`);
  } else {
    details.today = str(d.today, 3000) || undefined;
    details.impact = pick(d.impact, FEATURE_IMPACTS.map((i) => i.value));
    details.audience = pickMany(d.audience, FEATURE_AUDIENCES);
    if (!subject) return { ok: false, error: 'Say what you want to be able to do.' };
    if (details.today) lines.push(`Today: ${details.today}`);
    if (details.impact) lines.push(`Would help: ${details.impact}`);
    if (details.audience.length) lines.push(`For: ${details.audience.join(', ')}`);
  }

  const extra = str(raw.body, 5000);
  if (extra) lines.push(extra);

  const attachments = (Array.isArray(raw.attachments) ? raw.attachments : [])
    .filter((u): u is string => typeof u === 'string' && u.length < 600 && isOwnMedia(u))
    .slice(0, MAX_ATTACHMENTS);

  // Drop empty keys so the stored JSON says only what was answered.
  for (const k of Object.keys(details) as (keyof FeedbackDetails)[]) {
    const v = details[k];
    if (v === undefined || (Array.isArray(v) && v.length === 0)) delete details[k];
  }

  return {
    ok: true,
    value: {
      kind,
      subject,
      body: lines.join('\n') || subject,
      details,
      attachments,
      contact: str(raw.contact, 120) || null,
      pageUrl: str(raw.pageUrl, 300) || null,
    },
  };
}

/** Words worth matching when looking for feature requests like the one being typed. */
export function similarityTerms(text: string): string[] {
  const STOP = new Set(['the', 'a', 'an', 'to', 'and', 'or', 'of', 'in', 'on', 'for', 'with', 'be', 'it', 'is', 'my', 'i', 'want', 'able', 'can', 'could', 'would', 'like', 'add', 'make', 'when', 'without', 'from', 'that', 'this', 'so']);
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return Array.from(new Set(words.filter((w) => w.length >= 3 && !STOP.has(w)))).slice(0, 6);
}
