// POST /api/plugin/event: one raw event per occurrence, from Anvil Reel today and the Anvil plugin
// later. Pure: no database.
//
// The plugin says what happened, never what it means: kind, ids, amounts, where and when. The site
// fans it out (lib/momentsIngest): the clan feed and chat feed for the kinds the feed keeps, and clips
// for the kinds the player ticks. A report the other plugin already made is dropped (lib/eventClaims).
//
// Body: { events: [event, ...] }, at most 25. An event:
//   key      the plugin's own id for this occurrence (a retry resends it), at most 64 chars   required
//   kind     see EVENT_KINDS                                                                    required
//   at       ISO time it happened                                                              required
//   itemId, itemName, quantity, valueGp     drops, pets, log slots
//   npc, npcId, kc                          the boss or monster, and its kill count
//   skill, level                            level-ups (every one: the site decides what is news)
//   task, tier                              combat tasks
//   timeMs, pb                              a kill or room time, and whether it was a personal best
//   raid ('cox'|'tob'|'toa'), raidMode, raidLevel, party, room, stage ('room'|'complete')
//   cause                                   what killed the player (a death)
//   victim                                  the player killed (a pk)
//   purple                                  a raid chest held a unique
//   region                                  the map region it happened in
//
// A Reel token's events never grant competition credit (no head-to-head, hunt, streak, tile or seat
// row): they order clips, add to the player's own replay session and reach the chat feed, nothing else
// (lib/momentsIngest `credits`). Discord posts from events are planned, not wired: until the Anvil plugin
// moves to this endpoint it posts itself (/api/plugin/notify, /api/plugin/facts).

import type { ClipKind, ClipMoment } from '@/lib/clipRules';

export const EVENT_KINDS = ['pet', 'drop', 'death', 'ca', 'level', 'clog', 'diary', 'quest', 'pk', 'ally', 'clip', 'kill', 'pb', 'raid', 'wipe', 'chest', 'lootkey'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const MAX_EVENTS = 25;

const str = (v: unknown, max = 80): string | null => {
  if (typeof v !== 'string') return null;
  const s = v
    .replace(/<[^>]*>/g, '')
    .replace(/ /g, ' ')
    .trim();
  return s ? s.slice(0, max) : null;
};
const num = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.floor(v) : null);
const put = (o: Record<string, unknown>, k: string, v: unknown) => {
  if (v != null) o[k] = v;
};

const RAIDS: Record<string, string> = { cox: 'the Chambers of Xeric', tob: 'the Theatre of Blood', toa: 'the Tombs of Amascut' };

/** m:ss.t (or h:mm:ss.t), the way the game writes a time. */
export function fmtTime(ms: number): string {
  const t = Math.round(ms / 100);
  const tenths = t % 10;
  const s = Math.floor(t / 10);
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}.${tenths}` : `${m}:${ss}.${tenths}`;
}

/** The body → its events, or why it's refused. */
export function readEvents(body: unknown): { events: Record<string, unknown>[] } | { error: string } {
  const events = (body as { events?: unknown } | null)?.events;
  if (!Array.isArray(events)) return { error: 'events[] required' };
  if (events.length > MAX_EVENTS) return { error: `At most ${MAX_EVENTS} events per push` };
  return { events: events.filter((e): e is Record<string, unknown> => !!e && typeof e === 'object' && (EVENT_KINDS as readonly string[]).includes(String((e as { kind?: unknown }).kind))) };
}

/**
 * An event as /api/plugin/moments names a report, for the kinds the feed and the clip rules already
 * read; null for the clip-only kinds of Reel's own (see clipOnlyMoments).
 */
export function eventAsMoment(e: Record<string, unknown>): Record<string, unknown> | null {
  const kind = String(e.kind);
  const key = str(e.key, 64);
  if (!key) return null;
  const o: Record<string, unknown> = { kind, key, at: e.at };
  const raid = typeof e.raid === 'string' && RAIDS[e.raid] ? e.raid : null;
  switch (kind) {
    case 'pet':
      put(o, 'itemName', str(e.itemName));
      put(o, 'source', str(e.npc));
      put(o, 'kc', num(e.kc, 1_000_000));
      break;
    case 'drop':
      put(o, 'itemId', num(e.itemId, 100_000_000));
      put(o, 'itemName', str(e.itemName));
      o.quantity = num(e.quantity, 100_000_000) ?? 1;
      put(o, 'valueGp', num(e.valueGp, 1_000_000_000_000));
      put(o, 'source', str(e.npc));
      // A raid's or a chest's loot is the plugin's 'event' loot (lib/clipRules: the Chest loot tick box).
      o.sourceKind = raid ? 'event' : 'npc';
      break;
    case 'death':
      put(o, 'source', str(e.cause));
      put(o, 'raid', raid);
      break;
    case 'ca':
      put(o, 'taskName', str(e.task));
      put(o, 'tier', str(e.tier, 16));
      break;
    case 'level':
      put(o, 'itemName', str(e.skill, 24));
      o.quantity = num(e.level, 200) ?? 0;
      break;
    case 'clog':
    case 'quest':
      put(o, 'itemName', str(e.itemName));
      break;
    case 'diary':
      put(o, 'itemName', str(e.itemName));
      put(o, 'tier', str(e.tier, 16));
      break;
    case 'pk':
    case 'clip':
    case 'ally':
      put(o, 'source', str(e.victim ?? e.npc ?? e.source));
      put(o, 'sourceKind', str(e.sourceKind, 16));
      put(o, 'raid', raid);
      break;
    default:
      return null;
  }
  // Where it happened, for analytics (lib/momentPlace reads these).
  put(o, 'region', num(e.region, 1 << 16));
  if (raid) {
    put(o, 'raidMode', str(e.raidMode, 16));
    put(o, 'raidLevel', num(e.raidLevel, 1000));
    put(o, 'party', num(e.party, 100));
  }
  return o;
}

/** Reel's own clip-only kinds as clip moments: boss kills, personal bests, raid rooms and completions, wipes, purple chests, opened loot keys. */
export function clipOnlyMoments(events: Record<string, unknown>[]): ClipMoment[] {
  const out: ClipMoment[] = [];
  for (const e of events) {
    const key = str(e.key, 64);
    const at = typeof e.at === 'string' ? Date.parse(e.at) : NaN;
    if (!key || !Number.isFinite(at)) continue;
    const npc = str(e.npc, 40);
    const time = num(e.timeMs, 24 * 3600_000);
    const raid = typeof e.raid === 'string' ? RAIDS[e.raid] : undefined;
    let kind: ClipKind;
    let text: string;
    switch (e.kind) {
      case 'kill':
        if (!npc) continue;
        kind = 'kill';
        text = `killed ${npc}${num(e.kc, 1_000_000) ? ` (kill ${num(e.kc, 1_000_000)})` : ''}`;
        break;
      case 'pb':
        if (!npc || time == null) continue;
        kind = 'pb';
        text = `set a personal best at ${npc}: ${fmtTime(time)}`;
        break;
      case 'raid': {
        const room = str(e.room, 40);
        kind = 'raid';
        if (e.stage === 'complete' && raid) text = `completed ${raid}${time != null ? ` in ${fmtTime(time)}` : ''}`;
        else if (room) text = `cleared ${room}${time != null ? ` in ${fmtTime(time)}` : ''}`;
        else continue;
        break;
      }
      case 'wipe':
        kind = 'raid';
        text = raid ? `wiped in ${raid}` : 'wiped';
        break;
      case 'chest':
        if (e.purple !== true) continue;
        kind = 'chest';
        text = raid ? `opened a purple in ${raid}` : 'opened a purple';
        break;
      case 'lootkey': {
        // The game's broadcast "Name has opened a loot key worth N coins!"; its number can come blank. Clipped
        // only over the person's loot key value (lib/momentsIngest clipReply), so a key with no value never is.
        const gp = num(e.valueGp, 1_000_000_000_000);
        kind = 'lootkey';
        text = gp != null ? `opened a loot key worth ${gp.toLocaleString('en-US')} coins` : 'opened a loot key';
        out.push({ key, kind, text, at, eventId: null, ...(gp != null ? { valueGp: gp } : {}) });
        continue;
      }
      default:
        continue;
    }
    out.push({ key, kind, text, at, eventId: null });
  }
  return out;
}
