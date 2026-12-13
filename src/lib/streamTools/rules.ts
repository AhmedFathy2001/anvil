import crypto from 'node:crypto';

import { activityKey, type LiveStats } from '@/lib/liveLayer/stats';

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// A streamer's tools on their own platform (canvas boards C2a to C2c): the OBS browser-source overlay,
// the chat commands (!stats, !board, !pb, !anvil) on Twitch and Kick, and the Twitch panel extension.
// The pure half: no database, so tests/stream-tools.test.ts runs it directly. The database half is
// lib/streamTools/db.
//
// STATS. `StreamStats` is this module's own narrow view of a live stream: kills of the boss being
// fought, their average and best fight times, the personal best, and recent drops. The kills come from
// the shared game layer's counters (lib/liveLayer stats, over the stream's stored ticks): real fight
// times from the first hit to the kill, and HP splits against the best kill this stream
// (`killStatsFromLayer`). The game-message tally ("Your Vorkath kill count is: 24.", folded from GAME
// messages as each batch is kept, after the stream's privacy scrub) still gives the kill count, still
// wakes the overlay, and answers for what the layer can't count (raids and minigames, whose kill-count
// line names the activity, not an NPC the streamer hit): `pickKillStats`.
//
// DELAY. The overlay is part of the streamer's own video, so it reads the tally as it stands. Chat
// replies and the Twitch panel are read by viewers beside the video, so they read it as of the
// stream's delay (`statsAsOf(tally, now - delayMs)`): they never say what the picture hasn't shown.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

// ── Overlay layers ──────────────────────────────────────────────────────────────────────────────

export const OVERLAY_LAYERS = ['board', 'ticker', 'splits', 'drop'] as const;
export type OverlayLayer = (typeof OVERLAY_LAYERS)[number];
export type OverlayLayers = Record<OverlayLayer, boolean>;

export const OVERLAY_LAYER_LABELS: Record<OverlayLayer, string> = {
  board: 'Event board',
  ticker: 'Stats ticker',
  splits: 'PB splits',
  drop: 'Recent drop toast',
};

export const OVERLAY_LAYER_HINTS: Record<OverlayLayer, string> = {
  board: 'Your team’s board in a public event you’re playing, top right.',
  ticker: 'Kills, average and best fight time, and drops, along the bottom.',
  splits: 'Your last fight time against your personal best, top left.',
  drop: 'A short toast when you get a notable drop.',
};

export function isOverlayLayer(v: unknown): v is OverlayLayer {
  return typeof v === 'string' && (OVERLAY_LAYERS as readonly string[]).includes(v);
}

/** The stored layers: every layer on unless switched off (the link only exists once they made it). */
export function parseLayers(raw: unknown): OverlayLayers {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = {} as OverlayLayers;
  for (const l of OVERLAY_LAYERS) out[l] = o[l] !== false;
  return out;
}

/**
 * The layers one browser source draws: the stored switches, narrowed by `?layers=board,ticker` when
 * the URL names some (one source per layer, placed separately in OBS). A URL can never turn on a
 * layer the streamer switched off.
 */
export function layersForUrl(stored: OverlayLayers, param: string | null): OverlayLayers {
  if (!param) return stored;
  const picked = new Set(param.split(',').map((s) => s.trim()).filter(isOverlayLayer));
  if (!picked.size) return stored;
  const out = {} as OverlayLayers;
  for (const l of OVERLAY_LAYERS) out[l] = stored[l] && picked.has(l);
  return out;
}

// ── The overlay key ─────────────────────────────────────────────────────────────────────────────

const KEY = /^[A-Za-z0-9_-]{32}$/;

/** 24 random bytes as 32 url-safe characters: the overlay URL's whole permission. */
export function newStreamOverlayKey(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function isStreamOverlayKey(v: unknown): v is string {
  return typeof v === 'string' && KEY.test(v);
}

// ── Chat commands ───────────────────────────────────────────────────────────────────────────────

export const STREAM_COMMANDS = ['stats', 'board', 'pb', 'anvil'] as const;
export type StreamCommand = (typeof STREAM_COMMANDS)[number];

/** `!stats`, `!board`, `!pb` or `!anvil` (any case) at the start of a line, alone or followed by text. */
export function parseStreamCommand(text: unknown): StreamCommand | null {
  if (typeof text !== 'string') return null;
  const m = /^!(stats|board|pb|anvil)(?:\s|$)/i.exec(text.trim());
  return m ? (m[1].toLowerCase() as StreamCommand) : null;
}

export const CHAT_PLATFORMS = ['twitch', 'kick'] as const;
export type ChatPlatform = (typeof CHAT_PLATFORMS)[number];

// ── Fight times ─────────────────────────────────────────────────────────────────────────────────

/** "1:24", "1:24.60", "1:02:03" or "45.6" → centiseconds; null when it isn't a time. */
export function parseGameTime(s: string): number | null {
  const m = /^(?:(\d{1,2}):)?(?:(\d{1,2}):)?(\d{1,2})(?:\.(\d{1,2}))?$/.exec(s.trim());
  if (!m) return null;
  const parts = [m[1], m[2]].filter((x): x is string => x != null).map(Number);
  const secs = Number(m[3]);
  const cs = m[4] ? Number(m[4].padEnd(2, '0')) : 0;
  let total = secs;
  if (parts.length === 2) total += parts[0] * 3600 + parts[1] * 60;
  else if (parts.length === 1) total += parts[0] * 60;
  return total * 100 + cs;
}

/** Centiseconds as the game writes a time: "1:24", "1:02:03", with hundredths only when there are any. */
export function formatCentis(c: number | null | undefined): string {
  if (c == null || !Number.isFinite(c) || c < 0) return '-';
  const total = Math.floor(c / 100);
  const cs = Math.round(c % 100);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  const base = h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  return cs ? `${base}.${String(cs).padStart(2, '0')}` : base;
}

/** A signed difference: "-0:04", "+0:01", "0:00". */
export function formatDiff(c: number): string {
  if (c === 0) return '0:00';
  return `${c < 0 ? '-' : '+'}${formatCentis(Math.abs(c))}`;
}

// ── Reading the game messages ───────────────────────────────────────────────────────────────────

const tags = (s: string) => s.replace(/<[^>]{1,40}>/g, '');

/** "Your Vorkath kill count is: 24." (and the raids' "completed … count"), as { boss, kc }. */
export function killCountLine(text: string): { boss: string; kc: number } | null {
  const m = /^Your (?:completed |completion )?(.{2,60}?) (?:(?:kill|completion|success) )?count is:?\s*([\d,]{1,9})\.?$/i.exec(tags(text).trim());
  if (!m) return null;
  const kc = Number(m[2].replace(/,/g, ''));
  return Number.isFinite(kc) && kc > 0 ? { boss: m[1].trim(), kc } : null;
}

/** "Fight duration: 1:24.60 (new personal best)." / "Duration: 1:24. Personal best: 1:20." */
export function durationLine(text: string): { centis: number; newPb: boolean; pb: number | null } | null {
  const t = tags(text).trim();
  const m = /^(?:Fight duration|Duration|Challenge duration|Total completion time|Total duration)\s*:?\s*([\d:.]{2,12}?)\.?(?:\s|$)/i.exec(t);
  if (!m) return null;
  const centis = parseGameTime(m[1].replace(/\.$/, ''));
  if (centis == null) return null;
  const pbm = /Personal best:?\s*([\d:.]{2,12}?)\.?(?:\s|\)|$)/i.exec(t);
  const pb = pbm ? parseGameTime(pbm[1].replace(/\.$/, '')) : null;
  return { centis, newPb: /new personal best/i.test(t), pb };
}

export interface KillEntry {
  /** The tick it was seen on (epoch ms, the stream's own clock). */
  at: number;
  boss: string;
  kc: number;
  /** Fight time, when the game said one. */
  centis: number | null;
  /** The game said this was a new personal best. */
  newPb: boolean;
}

/** The running tally of one live stream, kept in stream_tools.stats. */
export interface StreamTally {
  streamId: number;
  kills: KillEntry[];
}

/** The most kills held: a long grind keeps its recent end, which is all the replies speak of. */
export const TALLY_MAX_KILLS = 400;

/** The game-message lines of one tick: [type, name, text, …] with RuneLite's message types. */
function gameLines(u: Record<string, unknown>): string[] {
  const out: string[] = [];
  const read = (chat: unknown) => {
    if (!Array.isArray(chat)) return;
    for (const l of chat) {
      if (!Array.isArray(l) || typeof l[2] !== 'string') continue;
      // Game messages only: never anything a person typed (public, clan, friends, private, trade).
      if (!isGameType(l[0])) continue;
      out.push(l[2]);
    }
  };
  read(u.chat);
  if (Array.isArray(u.wf)) for (const e of u.wf as unknown[]) if (Array.isArray(e) && e[1] && typeof e[1] === 'object') read((e[1] as Record<string, unknown>).chat);
  return out;
}

/** RuneLite's GAMEMESSAGE (0), SPAM (105) and the boss/activity messages the game sends as game text. */
function isGameType(t: unknown): boolean {
  if (typeof t !== 'number') return false;
  // Anything a person says: public, private, friends, clan, GIM, trade (lib/chatShowRules chatKindOf).
  const said = new Set([1, 2, 3, 5, 6, 7, 9, 11, 41, 43, 44, 46, 90, 91, 101, 102, 103, 104, 109, 110, 111, 112, -1]);
  return !said.has(t);
}

/**
 * Fold one batch's frames into the tally. A kill is its boss and kill count, so the same line seen
 * on many ticks (the chat box is redrawn) counts once; its fight time is the duration line beside it.
 * A different stream starts a new tally.
 */
export function foldFrames(prev: StreamTally | null, streamId: number, frames: unknown[]): { tally: StreamTally; changed: boolean } {
  const tally: StreamTally = prev && prev.streamId === streamId ? { streamId, kills: [...prev.kills] } : { streamId, kills: [] };
  let changed = !prev || prev.streamId !== streamId;
  const seen = new Set(tally.kills.map((k) => `${k.boss.toLowerCase()}#${k.kc}`));
  for (const f of frames) {
    if (!Array.isArray(f) || typeof f[0] !== 'number') continue;
    const u = f[5];
    if (!u || typeof u !== 'object' || Array.isArray(u)) continue;
    const lines = gameLines(u as Record<string, unknown>);
    for (let i = 0; i < lines.length; i++) {
      const k = killCountLine(lines[i]);
      if (!k) continue;
      const id = `${k.boss.toLowerCase()}#${k.kc}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const near = [lines[i + 1], lines[i - 1], lines[i + 2]].map((l) => (l ? durationLine(l) : null)).find((d) => d != null) ?? null;
      tally.kills.push({ at: f[0] as number, boss: k.boss, kc: k.kc, centis: near?.centis ?? null, newPb: !!near?.newPb });
      changed = true;
    }
  }
  if (tally.kills.length > TALLY_MAX_KILLS) tally.kills = tally.kills.slice(-TALLY_MAX_KILLS);
  return { tally, changed };
}

/** A stored tally, or null when it isn't one. */
export function readTally(raw: unknown): StreamTally | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as { streamId?: unknown; kills?: unknown };
  if (!Number.isInteger(o.streamId) || !Array.isArray(o.kills)) return null;
  const kills = (o.kills as unknown[]).filter(
    (k): k is KillEntry => !!k && typeof k === 'object' && typeof (k as KillEntry).at === 'number' && typeof (k as KillEntry).boss === 'string' && Number.isInteger((k as KillEntry).kc),
  );
  return { streamId: o.streamId as number, kills };
}

// ── The summary ─────────────────────────────────────────────────────────────────────────────────

export interface KillStats {
  boss: string;
  kills: number;
  avgCentis: number | null;
  bestCentis: number | null;
  lastCentis: number | null;
  lastKc: number;
  /** The newest kill's HP splits (centiseconds from its first hit) against the best kill this stream; from the layer only. */
  splits?: { label: string; now: number | null; best: number | null }[];
}

/** The kills of the boss fought most recently, as of `asOfMs`: never a kill after it. */
export function statsAsOf(tally: StreamTally | null, asOfMs: number): KillStats | null {
  if (!tally) return null;
  const kills = tally.kills.filter((k) => k.at <= asOfMs);
  if (!kills.length) return null;
  const boss = kills[kills.length - 1].boss;
  const mine = kills.filter((k) => k.boss.toLowerCase() === boss.toLowerCase());
  const times = mine.map((k) => k.centis).filter((c): c is number => c != null);
  const last = mine[mine.length - 1];
  return {
    boss,
    kills: mine.length,
    // Whole seconds: an average to the hundredth is noise on a stream.
    avgCentis: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length / 100) * 100 : null,
    bestCentis: times.length ? Math.min(...times) : null,
    lastCentis: last.centis,
    lastKc: last.kc,
  };
}

const toCentis = (ms: number | null | undefined): number | null => (ms == null || !Number.isFinite(ms) ? null : Math.round(ms / 10));

/** The layer's counted fights (lib/liveLayer summarize) as KillStats: real kill times from the tick tape. */
export function killStatsFromLayer(stats: LiveStats | null, kc: number | null): KillStats | null {
  const f = stats?.focus;
  const boss = f?.name?.replace(/<[^>]*>/g, '').trim();
  if (!f || !boss) return null;
  return {
    boss,
    kills: f.kills,
    // Whole seconds, as the tally's average.
    avgCentis: Math.round(f.averageMs / 1000) * 100,
    bestCentis: toCentis(f.bestMs),
    lastCentis: toCentis(f.recent[f.recent.length - 1]),
    lastKc: kc ?? 0,
    splits: f.splits.map((r) => ({ label: r.label, now: toCentis(r.now), best: toCentis(r.best) })),
  };
}

/**
 * Which kills the tools speak of. The layer's (real times, splits) when it counted the boss the game's
 * own kill-count line last named, or when there is no such line; else the tally's (a raid or a
 * minigame: its line names the activity). The kill count is the game's own, when it named that boss.
 */
export function pickKillStats(layer: LiveStats | null, tally: KillStats | null): KillStats | null {
  const f = layer?.focus;
  if (f && (!tally || activityKey(f.name) === activityKey(tally.boss))) return killStatsFromLayer(layer, tally?.lastKc ?? null);
  return tally ?? killStatsFromLayer(layer, null);
}

export interface DropLine {
  name: string;
  itemId: number | null;
  valueGp: number | null;
  at: number;
}

export interface BoardSummary {
  event: string;
  team: string;
  color: string;
  done: number;
  total: number;
  /** The board, as the public overlay draws it: each cell's label, icon and whether this team has it. */
  cells: { label: string; icon: string | null; done: boolean }[];
  cols: number;
  /** The event's public page, for !board. */
  url: string;
}

/** Everything the overlay, the chat replies and the Twitch panel draw. */
export interface StreamStats {
  name: string;
  live: boolean;
  kills: KillStats | null;
  /** The streamer's personal best for that boss, from their Anvil PBs. */
  pbCentis: number | null;
  drops: DropLine[];
  board: BoardSummary | null;
  /** Their public Anvil page. */
  pageUrl: string;
  /** Their live stream on Anvil, when it is public; null otherwise. */
  watchUrl: string | null;
}

// ── Chat replies ────────────────────────────────────────────────────────────────────────────────

/** A reply is one line, at most this long (Twitch's and Kick's chat caps are 500). */
export const REPLY_MAX = 480;

function line(s: string): string {
  const flat = s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > REPLY_MAX ? `${flat.slice(0, REPLY_MAX - 1)}…` : flat;
}

/** What the bot says to a command: one line, built only from the summary it is given. */
export function replyFor(cmd: StreamCommand, s: StreamStats): string {
  const name = s.name;
  if (cmd === 'anvil') return line(s.watchUrl ? `Watch ${name} in 3D on Anvil: ${s.watchUrl}` : `${name} on Anvil: ${s.pageUrl}`);
  if (cmd === 'board') {
    if (!s.board) return line(`${name} isn’t on a public event board right now. ${s.pageUrl}`);
    return line(`${s.board.team} has ${s.board.done} of ${s.board.total} in ${s.board.event}. Board: ${s.board.url}`);
  }
  if (cmd === 'pb') {
    const boss = s.kills?.boss;
    if (!boss) return line(s.pbCentis != null ? `${name}’s personal best: ${formatCentis(s.pbCentis)}.` : `No boss fought yet this stream.`);
    return line(s.pbCentis != null ? `${name}’s ${boss} personal best: ${formatCentis(s.pbCentis)}.` : `No ${boss} personal best on Anvil yet.`);
  }
  if (!s.live) return line(`${name} isn’t live on Anvil right now. ${s.pageUrl}`);
  const k = s.kills;
  if (!k) return line(`No kills yet this stream.`);
  const parts = [`${name}: ${k.kills} ${k.boss} kill${k.kills === 1 ? '' : 's'} this stream`];
  if (k.avgCentis != null) parts.push(`average ${formatCentis(k.avgCentis)}`);
  if (k.bestCentis != null) parts.push(`best ${formatCentis(k.bestCentis)}`);
  let out = `${parts.join(', ')}.`;
  if (k.lastCentis != null && s.pbCentis != null) out += ` Last kill ${formatDiff(k.lastCentis - s.pbCentis)} against PB.`;
  return line(out);
}

/** Per channel and command: one answer per this long, however many ask. */
export const COMMAND_COOLDOWN_MS = 15_000;

// ── The overlay's payload ───────────────────────────────────────────────────────────────────────

export interface OverlayPayload {
  layers: OverlayLayers;
  live: boolean;
  /** A chat command is on, so the ticker may say "!stats in chat". */
  chat?: boolean;
  /** Ticker. */
  ticker?: { kills: number; boss: string | null; avg: string | null; best: string | null; drops: string[] };
  /** PB splits: the last fight against the personal best. */
  splits?: { boss: string; last: string | null; vs?: string; rows: { label: string; now: string; pb: string; diff: string | null; ahead: boolean | null }[] } | null;
  /** The newest drop, for the toast (the page shows each one once). */
  drop?: { id: string; name: string; icon: string | null } | null;
  board?: BoardSummary | null;
}

/**
 * The overlay's payload: only the layers this browser source draws, and nothing a switched-off layer
 * would need. `icon(itemId)` makes an item's same-origin icon path.
 */
export function overlayPayload(s: StreamStats, layers: OverlayLayers, icon: (itemId: number) => string | null): OverlayPayload {
  const out: OverlayPayload = { layers, live: s.live };
  const k = s.kills;
  if (layers.ticker) {
    out.ticker = {
      kills: k?.kills ?? 0,
      boss: k?.boss ?? null,
      avg: k?.avgCentis != null ? formatCentis(k.avgCentis) : null,
      best: k?.bestCentis != null ? formatCentis(k.bestCentis) : null,
      drops: s.drops.slice(0, 2).map((d) => d.name),
    };
  }
  if (layers.splits) {
    if (!k) out.splits = null;
    else {
      const pb = s.pbCentis;
      const row = (label: string, c: number | null) => ({
        label,
        now: formatCentis(c),
        pb: formatCentis(pb),
        diff: c != null && pb != null ? formatDiff(c - pb) : null,
        ahead: c != null && pb != null ? c <= pb : null,
      });
      const last = k.lastCentis != null ? formatCentis(k.lastCentis) : null;
      // The layer's HP splits of the newest kill against the best kill this stream, when it timed them.
      const phases = (k.splits ?? []).filter((r) => r.now != null);
      if (phases.length >= 2) {
        const rows = phases.map((r) => ({
          label: r.label,
          now: formatCentis(r.now),
          pb: formatCentis(r.best),
          diff: r.now != null && r.best != null ? formatDiff(r.now - r.best) : null,
          ahead: r.now != null && r.best != null ? r.now <= r.best : null,
        }));
        if (pb != null) rows.push(row('Kill vs PB', k.lastCentis));
        out.splits = { boss: k.boss, last, vs: 'Best', rows };
      } else out.splits = { boss: k.boss, last, rows: [row('Last kill', k.lastCentis), row('Best today', k.bestCentis), row('Average', k.avgCentis)] };
    }
  }
  if (layers.drop) {
    const d = s.drops[0];
    out.drop = d ? { id: `${d.name}#${d.at}`, name: d.name, icon: d.itemId != null ? icon(d.itemId) : null } : null;
  }
  if (layers.board) out.board = s.board;
  return out;
}

// ── The Twitch panel's payload ──────────────────────────────────────────────────────────────────

export interface PanelPayload {
  name: string;
  live: boolean;
  splits: OverlayPayload['splits'];
  kills: { boss: string; kills: number; avg: string | null; best: string | null } | null;
  board: BoardSummary | null;
  /** "Watch on Anvil": their public live stream, else their page. The no-link build never shows it. */
  link: string;
}

/** What the panel under the Twitch video draws (canvas board C2a), from the delayed summary. */
export function panelPayload(s: StreamStats): PanelPayload {
  const splits = overlayPayload(s, { board: false, ticker: false, splits: true, drop: false }, () => null).splits ?? null;
  const k = s.kills;
  return {
    name: s.name,
    live: s.live,
    splits,
    kills: k ? { boss: k.boss, kills: k.kills, avg: k.avgCentis != null ? formatCentis(k.avgCentis) : null, best: k.bestCentis != null ? formatCentis(k.bestCentis) : null } : null,
    board: s.board,
    link: s.watchUrl ?? s.pageUrl,
  };
}
