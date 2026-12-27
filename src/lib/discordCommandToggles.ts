// Slash commands a clan has switched off on its Discord page. Discord registers them once for every
// server (lib/discordCommandSync), so a switched-off command still appears; asking it answers that
// the clan turned it off. Pure.

export const COMMANDS_OFF_KEY = 'discord_commands_off';

/** The commands a clan can switch off, as Discord names them. */
export const TOGGLEABLE_COMMANDS = [
  { name: 'events', label: '/events', help: 'Everything running: boards, weeklies, hunts' },
  { name: 'bingo', label: '/bingo', help: 'The running board, standings, rules, your team' },
  { name: 'stats', label: '/stats', help: 'Any player’s levels, collection log, PBs and luck' },
  { name: 'sotw', label: '/sotw', help: 'Skill of the week standings' },
  { name: 'botw', label: '/botw', help: 'Boss of the week standings' },
  { name: 'eff', label: '/eff', help: 'The efficiency leaderboard' },
  { name: 'coffer', label: '/coffer', help: 'The clan’s gp balance' },
  { name: 'thanks', label: '/thanks', help: 'Thank a member: they get clan points' },
  { name: 'split', label: '/split', help: 'Record a split drop for the others to confirm' },
  { name: 'guide', label: '/guide', help: 'Setup and gear guides' },
  { name: 'setup', label: '/setup', help: 'Step-by-step Anvil setup help' },
] as const;

/**
 * What each command can be asked, as a member types it. The card on the Discord page lists these so
 * an admin can see everything the commands cover; tests/discord-command-toggles.test.ts pins
 * the subcommand names to the registered definitions (lib/discordCommandDefs), so a new subcommand
 * can't ship without a line here. Kept as plain data: the definitions pull in the dictionaries, and
 * this is read by a client component.
 */
export const COMMAND_USES: Record<(typeof TOGGLEABLE_COMMANDS)[number]['name'], { form: string; sub: string | null; help: string }[]> = {
  events: [{ form: '/events [event]', sub: null, help: 'Everything running now, one menu: pick a board or a weekly to see its standings' }],
  bingo: [
    { form: '/bingo board', sub: 'board', help: 'The board that is running right now' },
    { form: '/bingo leaderboard', sub: 'leaderboard', help: 'Team standings' },
    { form: '/bingo me', sub: 'me', help: 'Your team, your tiles, your standing' },
    { form: '/bingo team [name]', sub: 'team', help: 'A team’s card: score, roster, recent tiles. Blank is your own team' },
    { form: '/bingo next', sub: 'next', help: 'The next reveal, mission or deadline' },
    { form: '/bingo rules', sub: 'rules', help: 'How this board works, plus the clan’s house rules' },
    { form: '/bingo apply', sub: 'apply', help: 'How to get in: sign-ups, the fee, and where you stand' },
    { form: '/bingo help', sub: 'help', help: 'What Anvil can tell you in this server' },
  ],
  stats: [
    { form: '/stats profile [player]', sub: 'profile', help: 'Overview: levels, hours, collection log, personal bests' },
    { form: '/stats levels [player]', sub: 'levels', help: 'Skill levels and XP' },
    { form: '/stats efficiency [player]', sub: 'efficiency', help: 'Hours played and hours bossed, and where each comes from' },
    { form: '/stats clog [page] [player]', sub: 'clog', help: 'Collection log overall, or one boss’s page' },
    { form: '/stats pbs [page] [mode] [size] [player]', sub: 'pbs', help: 'Personal bests: all, or one activity' },
    { form: '/stats luck [player]', sub: 'luck', help: 'Drop luck across tracked drops' },
    { form: '/stats collectors', sub: 'collectors', help: 'Clan leaderboard: the top collection logs' },
    { form: '/stats luckboard', sub: 'luckboard', help: 'Clan leaderboard: the driest and the luckiest' },
  ],
  sotw: [{ form: '/sotw', sub: null, help: 'Live standings for the running Skill of the Week' }],
  botw: [{ form: '/botw', sub: null, help: 'Live standings for the running Boss of the Week' }],
  eff: [{ form: '/eff [metric]', sub: null, help: 'The hours played or hours bossed leaderboard, and where you rank' }],
  coffer: [
    { form: '/coffer balance', sub: 'balance', help: 'Balance, top donors and recent movements' },
    { form: '/coffer add <amount> [donor] [note]', sub: 'add', help: 'Add gp. Treasurer, admin or owner only' },
    { form: '/coffer remove <amount> [note]', sub: 'remove', help: 'Remove gp. Treasurer, admin or owner only' },
  ],
  thanks: [{ form: '/thanks <who> [reason]', sub: null, help: 'Thank a member for helping. A few a week, once a week per person' }],
  split: [{ form: '/split <item> <value> <with> [with2..with5] [image]', sub: null, help: 'Record a drop you split; each person presses Got my split. Without a screenshot a moderator checks it too' }],
  guide: [{ form: '/guide <guide>', sub: null, help: 'Post a guide’s summary and link. Start typing its name' }],
  setup: [{ form: '/setup <topic> [step]', sub: null, help: 'A setup guide: the overview, or one step with a link' }],
};

const NAMES = new Set<string>(TOGGLEABLE_COMMANDS.map((c) => c.name));

/**
 * /events took over from /bingo, /sotw and /botw (2026-11-30). A clan that had switched all three off
 * didn't want board or weekly answers in its server, so /events starts off there too. An admin who
 * then turns /events on is remembered by this marker in the stored list, since "off" alone can't say
 * "on despite the other three".
 */
const EVENTS_ON_MARKER = '+events';
const EVENTS_PREDECESSORS = ['bingo', 'sotw', 'botw'] as const;

export function parseCommandsOff(raw: string | null | undefined): Set<string> {
  let v: unknown;
  try {
    v = JSON.parse(raw ?? '[]');
  } catch {
    return new Set();
  }
  if (!Array.isArray(v)) return new Set();
  const off = new Set(v.filter((x): x is string => typeof x === 'string' && NAMES.has(x)));
  if (!v.includes(EVENTS_ON_MARKER) && EVENTS_PREDECESSORS.every((n) => off.has(n))) off.add('events');
  return off;
}

/** What to store for this set of switched-off commands: the set, plus the marker when /events is on despite its predecessors. */
export function storeCommandsOff(off: ReadonlySet<string>): string {
  const list = [...off].filter((n) => NAMES.has(n));
  if (!off.has('events') && EVENTS_PREDECESSORS.every((n) => off.has(n))) list.push(EVENTS_ON_MARKER);
  return JSON.stringify(list);
}
