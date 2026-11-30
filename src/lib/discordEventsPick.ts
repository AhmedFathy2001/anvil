// /events: one command for everything a clan has running, boards and weeklies alike.
//
// This file is the pure half: how a running thing is keyed, labelled and packed into Discord
// components, and how a button's custom_id comes back apart. The other half (lib/discordCommands)
// loads what is running and draws each card. No imports, so tests/discord-events.test.ts runs
// without a database.
//
// Every id is self-contained, as the Share buttons already are: Discord hands a component
// interaction its custom_id and nothing else, and a menu that worked before a redeploy must work
// after it.

/** A board event (`e`) or a weekly competition (`w`), by its id: `e:34`, `w:12`. */
export type ActiveKind = 'e' | 'w';

export interface ActiveItem {
  key: string;
  kind: ActiveKind;
  id: number;
  /** What it is, then its name: "SOTW: Woodcutting", "Bingo: Winter Board". */
  label: string;
  /** One short line under the label: "ends in 2 days", "6 teams". */
  detail: string;
}

/** The views a board's card switches between, in button order. Leaderboard first: what people ask. */
export const BOARD_VIEWS = ['leaderboard', 'board', 'me', 'rules', 'next', 'apply'] as const;
export type BoardView = (typeof BOARD_VIEWS)[number];
export const DEFAULT_BOARD_VIEW: BoardView = 'leaderboard';

/** A weekly has one view, its standings. */
export const WEEKLY_VIEW = 'standings';

const SELECT_MAX = 25;
const TEXT_MAX = 100;
const CUSTOM_ID_MAX = 100;

export const eventKey = (kind: ActiveKind, id: number) => `${kind}:${id}`;

/** `e:34` → { kind, id }; anything else → null. */
export function parseEventKey(raw: string | null | undefined): { kind: ActiveKind; id: number } | null {
  const m = /^([ew]):(\d{1,10})$/.exec((raw ?? '').trim());
  if (!m) return null;
  const id = Number(m[2]);
  return Number.isSafeInteger(id) && id > 0 ? { kind: m[1] as ActiveKind, id } : null;
}

// ── custom_ids ────────────────────────────────────────────────────────────────────────────────────
//
//   ev:pick              the menu (the pick rides in `values`)
//   ev:v:<key>:<view>    a view button: rewrite this message with that view
//   ev:s:<key>:<view>    Share: post that view to the channel

const PREFIX = 'ev:';

export const PICK_ID = `${PREFIX}pick`;

const isView = (kind: ActiveKind, view: string) =>
  kind === 'w' ? view === WEEKLY_VIEW : (BOARD_VIEWS as readonly string[]).includes(view);

export function viewId(key: string, view: string): string {
  return `${PREFIX}v:${key}:${view}`.slice(0, CUSTOM_ID_MAX);
}

export function shareEventId(key: string, view: string): string {
  return `${PREFIX}s:${key}:${view}`.slice(0, CUSTOM_ID_MAX);
}

export type EventsComponent =
  | { action: 'pick' }
  | { action: 'view' | 'share'; kind: ActiveKind; id: number; key: string; view: string };

/** An /events component's custom_id, or null when it isn't one (or is malformed). */
export function parseEventsComponent(customId: string): EventsComponent | null {
  if (!customId.startsWith(PREFIX)) return null;
  if (customId === PICK_ID) return { action: 'pick' };
  const m = /^ev:([vs]):([ew]:\d{1,10}):([a-z]+)$/.exec(customId);
  if (!m) return null;
  const parsed = parseEventKey(m[2]);
  if (!parsed || !isView(parsed.kind, m[3])) return null;
  return { action: m[1] === 'v' ? 'view' : 'share', ...parsed, key: m[2], view: m[3] };
}

/** The view a card opens on. */
export const defaultView = (kind: ActiveKind) => (kind === 'w' ? WEEKLY_VIEW : DEFAULT_BOARD_VIEW);

// ── Components ────────────────────────────────────────────────────────────────────────────────────

const cut = (s: string, n = TEXT_MAX) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The menu of what's running; the open one (if any) shown as chosen. Null when there's nothing to pick between. */
export function pickRow(items: readonly ActiveItem[], placeholder: string, current?: string | null) {
  if (items.length < 2) return null;
  return {
    type: 1,
    components: [
      {
        type: 3,
        custom_id: PICK_ID,
        placeholder: cut(placeholder),
        options: items.slice(0, SELECT_MAX).map((it) => ({
          label: cut(it.label),
          value: it.key,
          ...(it.detail ? { description: cut(it.detail) } : {}),
          ...(current === it.key ? { default: true } : {}),
        })),
      },
    ],
  };
}

/** A board's view buttons, the open one highlighted. Five to a row, as Discord allows. */
export function viewRows(key: string, current: string, labels: Record<BoardView, string>) {
  const buttons = BOARD_VIEWS.map((v) => ({
    type: 2,
    style: v === current ? 1 : 2,
    label: labels[v],
    custom_id: viewId(key, v),
  }));
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push({ type: 1, components: buttons.slice(i, i + 5) });
  return rows;
}

// ── Words ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * "ends in 2 days" for a menu line. A menu can't show Discord's live timestamps, so this is plain
 * words, rounded down: "ends in 1 day" at 47 hours is closer to how people read it than "2 days".
 */
export function endsInWords(endMs: number | null, nowMs: number): string {
  if (endMs == null || !Number.isFinite(endMs)) return '';
  const left = endMs - nowMs;
  if (left <= 0) return 'ending now';
  const days = Math.floor(left / 86_400_000);
  if (days >= 1) return `ends in ${days} ${days === 1 ? 'day' : 'days'}`;
  const hours = Math.floor(left / 3_600_000);
  if (hours >= 1) return `ends in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  return 'ends within the hour';
}

/** The type-ahead: what's running whose label matches what's typed, at most 25. */
export function suggestActive(items: readonly ActiveItem[], q: string): { name: string; value: string }[] {
  const needle = q.trim().toLowerCase();
  return items
    .filter((it) => !needle || it.label.toLowerCase().includes(needle))
    .slice(0, SELECT_MAX)
    .map((it) => ({ name: cut(it.detail ? `${it.label}, ${it.detail}` : it.label), value: it.key }));
}

/** Boards first (most recently started first, as given), then weeklies (soonest ending first). */
export function orderActive(boards: readonly ActiveItem[], weeklies: readonly (ActiveItem & { endMs: number | null })[]): ActiveItem[] {
  const weeks = [...weeklies].sort((a, b) => (a.endMs ?? Infinity) - (b.endMs ?? Infinity));
  return [...boards, ...weeks.map((w): ActiveItem => ({ key: w.key, kind: w.kind, id: w.id, label: w.label, detail: w.detail }))];
}
