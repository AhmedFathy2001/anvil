// A clip caption line ("✨ Lcl Member received a drop: Twisted bow (1,402,887,221 coins)") split for
// the profile's clip card: what kind of moment, the thing itself as the headline, what happened as
// the line above it, and any coin value. Pure, so the card and its test share it.

export interface CaptionParts {
  /** Short kind label for the chip ("Drop", "Pet"). */
  kind: string;
  /** Chip colour. */
  tone: string;
  /** What happened, without the player's name ("Received a drop"). Null when the line has no split. */
  kicker: string | null;
  /** The thing itself ("Twisted bow"), or the whole line when there is nothing to split on. */
  title: string;
  /** Coins named in the line, when there are any. */
  coins: number | null;
}

const KINDS: [string, string, string][] = [
  ['🐾', 'Pet', '#e879f9'],
  ['✨', 'Drop', '#e8b33a'],
  ['📦', 'Chest', '#e8b33a'],
  ['🗡️', 'PK', '#f87171'],
  ['🪦', 'Ally down', '#a8a29e'],
  ['🎬', 'Clip', '#9ca3af'],
  ['💀', 'Death', '#a8a29e'],
  ['⚔️', 'Combat task', '#41b3d3'],
  ['📈', 'Level', '#4fa96a'],
  ['📖', 'Log slot', '#a9b6ff'],
  ['📜', 'Diary', '#93e3aa'],
  ['🗺️', 'Quest', '#93e3aa'],
];

export function captionParts(line: string, rsn: string | null): CaptionParts {
  let text = line.trim();
  let kind = 'Clip';
  let tone = '#9ca3af';
  for (const [emoji, label, colour] of KINDS) {
    if (text.startsWith(emoji)) {
      text = text.slice(emoji.length).trim();
      kind = label;
      tone = colour;
      break;
    }
  }
  if (rsn && text.toLowerCase().startsWith(`${rsn.toLowerCase()} `)) text = text.slice(rsn.length + 1);
  let coins: number | null = null;
  const money = text.match(/\s*\(([\d,]+) coins\)\s*$/);
  if (money) {
    coins = Number(money[1].replace(/,/g, ''));
    text = text.slice(0, money.index).trim();
  }
  const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
  const at = text.indexOf(': ');
  if (at > 0) return { kind, tone, kicker: cap(text.slice(0, at).trim()), title: text.slice(at + 2).trim(), coins };
  return { kind, tone, kicker: null, title: cap(text), coins };
}

/** "3 hours ago", "2 days ago", then the date. */
export function clipAgo(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (mins < 60) return mins <= 1 ? 'just now' : `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return hours === 1 ? 'an hour ago' : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return days === 1 ? 'yesterday' : `${days} days ago`;
  // Older: "7 Dec", with the year only when it isn't this year ("7 Dec 2025").
  const d = new Date(iso);
  const sameYear = d.getUTCFullYear() === new Date(now).getUTCFullYear();
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC' });
}
