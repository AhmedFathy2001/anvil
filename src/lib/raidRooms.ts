/**
 * A raid's room times, read from the game's own room lines the plugin sends with a clear (the `rm`
 * of a `raid` fact). The plugin only keeps the lines; the names and times are read here, so a
 * reworded line is fixed on the site.
 *
 *   CoX  "Combat room `Shamans` complete! Duration: 2:43 Total: 9:31"
 *        "Puzzle room `Crabs` complete! Duration: 1:02 Total: 3:15"
 *   ToB  "Wave 'The Maiden of Sugadinti' (Normal Mode) complete! Duration: 1:22.80 Total: 1:22.80"
 *   ToA  "Challenge complete: The Wardens. Duration: 7:05. Total: 34:50"
 *
 * Pure: no database, so the tile editor and tests import it freely.
 */
import type { RaidId } from '@/lib/tileConditions';

export interface RaidRoom {
  id: string;
  label: string;
  /** Lowercased words one of which the line's room name holds. */
  match: string[];
}

/** The rooms a tile can time, per raid, in the order they are met. */
export const RAID_ROOMS: Partial<Record<RaidId, RaidRoom[]>> = {
  cox: [
    { id: 'tekton', label: 'Tekton', match: ['tekton'] },
    { id: 'muttadiles', label: 'Muttadiles', match: ['muttadile'] },
    { id: 'guardians', label: 'Guardians', match: ['guardian'] },
    { id: 'vespula', label: 'Vespula', match: ['vespula'] },
    { id: 'shamans', label: 'Shamans', match: ['shaman'] },
    { id: 'vasa', label: 'Vasa', match: ['vasa'] },
    { id: 'vanguards', label: 'Vanguards', match: ['vanguard'] },
    { id: 'mystics', label: 'Mystics', match: ['mystic'] },
    { id: 'icedemon', label: 'Ice demon', match: ['ice demon'] },
    { id: 'thieving', label: 'Thieving', match: ['thieving'] },
    { id: 'tightrope', label: 'Tightrope', match: ['tightrope'] },
    { id: 'crabs', label: 'Crabs', match: ['crab'] },
  ],
  tob: [
    { id: 'maiden', label: 'Maiden', match: ['maiden', 'sugadinti'] },
    { id: 'bloat', label: 'Bloat', match: ['bloat'] },
    { id: 'nylocas', label: 'Nylocas', match: ['nylocas'] },
    { id: 'sotetseg', label: 'Sotetseg', match: ['sotetseg'] },
    { id: 'xarpus', label: 'Xarpus', match: ['xarpus'] },
    { id: 'verzik', label: 'Verzik', match: ['verzik', 'final challenge'] },
  ],
  toa: [
    { id: 'scabaras', label: 'Scabaras (puzzle)', match: ['scabaras'] },
    { id: 'kephri', label: 'Kephri', match: ['kephri'] },
    { id: 'apmeken', label: 'Apmeken (puzzle)', match: ['apmeken'] },
    { id: 'baba', label: 'Ba-Ba', match: ['ba-ba', 'baba'] },
    { id: 'crondis', label: 'Crondis (puzzle)', match: ['crondis'] },
    { id: 'zebak', label: 'Zebak', match: ['zebak'] },
    { id: 'het', label: 'Het (puzzle)', match: ['het'] },
    { id: 'akkha', label: 'Akkha', match: ['akkha'] },
    { id: 'wardens', label: 'The Wardens', match: ['warden'] },
  ],
};

export const roomsOf = (raid: RaidId): RaidRoom[] => RAID_ROOMS[raid] ?? [];

/** How a room is typed in the raid box (lib/raidQuery): its label in lowercase letters, puzzle note dropped. */
export function roomWord(r: RaidRoom): string {
  return r.label.toLowerCase().replace(/\(.*\)/, '').replace(/^the /, '').replace(/[^a-z ]/g, '').trim();
}

/** The room of this raid a typed word names ("shamans", "ice demon", "maiden", "wardens"), or null. */
export function roomForWord(raid: RaidId, word: string): RaidRoom | null {
  const w = word.toLowerCase().trim();
  return roomsOf(raid).find((r) => r.id === w || roomWord(r) === w || r.match.includes(w)) ?? null;
}

/** True when a typed word names a room of any raid. */
export function isRoomWord(word: string): boolean {
  return (Object.keys(RAID_ROOMS) as RaidId[]).some((raid) => roomForWord(raid, word) != null);
}

export function roomLabel(raid: RaidId, id: string): string {
  return roomsOf(raid).find((r) => r.id === id)?.label ?? id;
}

/** "1:22.80" / "2:43" / "1:02:03" in seconds (parts kept), or null. */
export function clockToSeconds(s: string): number | null {
  const m = /^(?:(\d{1,2}):)?(\d{1,3}):(\d{2})(?:\.(\d{1,2}))?$/.exec(s.trim());
  if (!m) return null;
  const sec = (m[1] ? Number(m[1]) * 3600 : 0) + Number(m[2]) * 60 + Number(m[3]) + (m[4] ? Number(`0.${m[4]}`) : 0);
  return sec > 0 ? sec : null;
}

/** A clock as the game prints it, part seconds and all (a line's tags may leave no space after it). */
const CLOCK = '((?:\\d{1,2}:)?\\d{1,3}:\\d{2}(?:\\.\\d{1,2})?)';

/** The room name a line is about, or null when it is no room line. */
function roomName(line: string): string | null {
  const m =
    /room [`'‘’]([^`'‘’]+)[`'‘’] complete/i.exec(line) ??
    /^wave '([^']+)'.*complete/i.exec(line) ??
    /^challenge complete: (.+?)\.\s*duration/i.exec(line);
  return m ? m[1].toLowerCase() : null;
}

export interface RoomTime {
  room: string;
  sec: number;
}

/**
 * The room times of one raid from the lines sent with its clear. The plugin keeps the last few
 * dozen lines, which can reach back into an earlier raid left unfinished: a running total that goes
 * down starts a new raid, so only the lines after the last such drop are read. A room seen twice
 * keeps its last time.
 */
export function roomTimes(raid: RaidId, lines: readonly string[] | null | undefined): RoomTime[] {
  const rooms = roomsOf(raid);
  if (!rooms.length || !lines?.length) return [];
  let out: RoomTime[] = [];
  let lastTotal = -1;
  for (const line of lines) {
    const name = roomName(line);
    if (!name) continue;
    const sec = clockToSeconds(new RegExp(`duration:?\\s*${CLOCK}`, 'i').exec(line)?.[1] ?? '');
    const total = clockToSeconds(new RegExp(`total:?\\s*${CLOCK}`, 'i').exec(line)?.[1] ?? '');
    if (total != null) {
      if (total < lastTotal) out = [];
      lastTotal = total;
    }
    const room = rooms.find((r) => r.match.some((w) => name.includes(w)));
    if (!room || sec == null) continue;
    out = out.filter((t) => t.room !== room.id);
    out.push({ room: room.id, sec });
  }
  return out;
}
