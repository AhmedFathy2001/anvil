// Every Discord destination a clan can configure, as data.
//
// This exists because the same list was written down in three places — the fields the admin page
// renders, the keys `/api/admin/settings` will save, and the keys `/api/admin/discord/webhooks`
// will let the bot create into — and the third one drifted. Adding the coffer channel updated two
// of them, so pasting a URL worked and pressing "Create webhook" answered "Unknown webhook
// setting.": a field that looked configurable and refused to be configured by the one route that
// exists to configure it.
//
// One catalogue, three consumers. A destination added here is rendered, saveable and creatable at
// once, and `tests/webhook-fields.test.ts` fails if a plugin channel is added without a field.
//
// Pure on purpose — both API routes import it, and so does a client component.

/** The sub-tabs the webhooks page is split into. Order is the order they appear in. */
export const WEBHOOK_GROUPS = [
  { id: 'site', label: 'Event & clan posts' },
  { id: 'plugin', label: 'Player highlights' },
  { id: 'filters', label: 'Who gets announced' },
] as const;

export type WebhookGroupId = (typeof WEBHOOK_GROUPS)[number]['id'];

/** A webhook URL destination, a plain text setting, or a boolean — the three shapes on this page. */
export type SettingFieldKind = 'webhook' | 'plain' | 'toggle';

export interface SettingField {
  readonly kind: SettingFieldKind;
  readonly key: string;
  readonly label: string;
  readonly help: string;
  /** `plain` only. */
  readonly placeholder?: string;
  /** `toggle` only: what an UNSET setting means (opt-in by default). */
  readonly defaultOn?: boolean;
}

export interface WebhookSection {
  readonly id: string;
  readonly group: WebhookGroupId;
  readonly title: string;
  readonly blurb: string;
  readonly fields: readonly SettingField[];
}

// `as const` so the keys stay LITERAL: /api/admin/settings types its request body off them, and a
// widened `string[]` would quietly turn that into "any key at all".
export const WEBHOOK_SECTIONS = [
  {
    id: 'master',
    group: 'site',
    title: 'Main channel',
    blurb:
      'The Discord channel Anvil posts events and clan news to: event start and end, the draft, completed tiles, weekly results, sign-up reminders. This one is all most clans need; split posts into their own channels below if you want.',
    fields: [
      {
        kind: 'webhook',
        key: 'discord_webhook_url',
        label: 'Channel',
        help: 'In Discord, open the channel’s settings → Integrations → Webhooks → New Webhook → Copy Webhook URL, and paste it here. A webhook is just a link Anvil uses to post into that one channel.',
      },
    ],
  },
  {
    id: 'separate',
    group: 'site',
    title: 'Separate channels',
    blurb:
      'Optional. Give bingo, weekly and sign-up posts their own channels. Anything left blank posts to the main channel.',
    fields: [
      {
        kind: 'webhook',
        key: 'discord_webhook_bingo',
        label: 'Bingo events channel',
        help: 'Event start/end, draft, blackout, and submission notifications post here.',
      },
      {
        kind: 'webhook',
        key: 'discord_webhook_weekly',
        label: 'SOTW / BOTW channel',
        help: 'Weekly competition posts go here: the start, the daily update, the halfway standings and the results.',
      },
      {
        kind: 'webhook',
        key: 'discord_webhook_clan_events',
        label: 'Clan events channel',
        help: 'Clan events (a boss mass, a hangout): the announcement, a reminder 15 minutes before, and "starting now".',
      },
      {
        kind: 'webhook',
        key: 'discord_webhook_roster',
        label: 'Roster changes channel',
        help: 'Joins, leaves and rank changes from the in-game roster sync. Blank posts them to the main channel.',
      },
      {
        kind: 'webhook',
        key: 'discord_webhook_signups',
        label: 'Sign-up approvals channel',
        help: 'Posts a fee-payment nudge (pinging the member) each time a sign-up is approved.',
      },
      // Opt-in like the coffer channel: release notes only go where a clan asked for them.
      {
        kind: 'webhook',
        key: 'discord_webhook_anvil_updates',
        label: 'Anvil updates channel',
        help: "New Anvil releases (new features, improvements and fixes to the site and the plugin), posted once each when they go live. Nothing posts until you set this. Or follow #anvil-announcements in the Anvil Discord instead.",
      },
      // The only webhook here with no fallback to the announcements channel. The others carry clan
      // news and a general channel is a fine home for them; this is a running commentary on the
      // clan's money, and a clan that has not asked for it should get silence.
      {
        kind: 'webhook',
        key: 'discord_webhook_coffer',
        label: 'Coffer channel (optional)',
        help: "Every movement of the clan's gp — donations reported and approved, prizes owed and paid, adjustments — each with the balance it leaves behind. Unlike the channels above this one has no fallback: leave it blank and nothing about the coffer is posted anywhere.",
      },
      // Opt-in like the coffer: a clan that never set it hears nothing about members' challenges.
      {
        kind: 'webhook',
        key: 'discord_webhook_challenges',
        label: 'Challenges channel (optional)',
        help: 'Head-to-head challenges between your members and players from other clans: a post when one starts and one with the winner. Only challenges both players chose to show publicly. No fallback: leave it blank and nothing is posted.',
      },
    ],
  },
  {
    id: 'cohost',
    group: 'site',
    title: 'Co-hosted boards',
    blurb:
      'Boards your clan plays with another clan post to every clan on them — boards you co-host elsewhere, and your own boards that other clans co-host. Both sides need this set up (or a bingo channel) to see them.',
    fields: [
      {
        kind: 'webhook',
        key: 'discord_webhook_cohost',
        label: 'Co-hosted boards channel',
        help: "Start, end, submissions, completions, reveals and rules for boards shared with another clan. Blank uses your bingo events channel.",
      },
      {
        kind: 'toggle',
        key: 'discord_cohost_posts_enabled',
        label: 'Post co-hosted boards here',
        help: "Off and only your own boards post to your server. The other clan's server is unaffected.",
        defaultOn: true,
      },
    ],
  },
  {
    id: 'plugin-base',
    group: 'plugin',
    title: 'Plugin notifications',
    blurb:
      'One channel for everything the Anvil plugin posts — drops, pets, deaths, CA tiers, levels, quests, diaries, collection log and PvP kills. Set this and you’re done; split whichever ones you want their own channel below. Members fetch these on launch, so remapping takes effect on their next login.',
    fields: [
      {
        kind: 'webhook',
        key: 'webhook_plugin_default',
        label: 'All plugin notifications',
        help: 'Everything the plugin posts goes here unless you give it a channel of its own below.',
      },
    ],
  },
  {
    id: 'plugin-split',
    group: 'plugin',
    title: 'Split plugin channels',
    blurb:
      'Optional. Leave any of these blank and it uses the channel above; with neither set, that kind of post is off.',
    fields: [
      {
        kind: 'webhook',
        key: 'webhook_rare_drops',
        label: 'Rare drops channel',
        help: 'Valuable drops and pets are posted here by the plugin.',
      },
      {
        kind: 'webhook',
        key: 'webhook_pets',
        label: 'Pets channel',
        help: 'Splits pet drops out of the rare-drops channel. Blank keeps them with the drops.',
      },
      {
        kind: 'webhook',
        key: 'webhook_deaths',
        label: 'Deaths channel',
        help: 'Death notifications (and the occasional surprise) are posted here by the plugin.',
      },
      {
        kind: 'webhook',
        key: 'webhook_combat_achievements',
        label: 'Combat achievements channel',
        help: 'CA tier clears (and high-tier task completions) are posted here by the plugin.',
      },
      {
        kind: 'webhook',
        key: 'webhook_levels',
        label: 'Levels channel',
        help: '99s, total-level milestones and maxes. Blank keeps them with combat achievements.',
      },
      {
        kind: 'webhook',
        key: 'webhook_quests',
        label: 'Quests channel',
        help: 'Quest completions, at whatever difficulty each member has chosen to announce. Blank keeps them with combat achievements.',
      },
      {
        kind: 'webhook',
        key: 'webhook_diaries',
        label: 'Achievement diaries channel',
        help: 'Diary tier completions. Blank keeps them with combat achievements.',
      },
      {
        kind: 'webhook',
        key: 'webhook_collection_log',
        label: 'Collection log channel',
        help: 'New collection log slots. Blank keeps them with combat achievements.',
      },
      {
        kind: 'webhook',
        key: 'webhook_pvp_kills',
        label: 'PvP kills channel',
        help: "When 'Notify on PvP kill' is enabled in the plugin, a screenshot of the kill is posted here.",
      },
      {
        kind: 'webhook',
        key: 'webhook_milestones',
        label: 'Milestones & more channel',
        help: 'Slayer tasks, clue scrolls, speedruns, kill counts, BA gambles and your chat patterns, for members who turn them on. Blank keeps them with combat achievements.',
      },
      {
        kind: 'webhook',
        key: 'webhook_clips',
        label: 'Clips channel',
        help: 'Video clips from members who turn Clips on and share them with the clan. Blank posts no clips here; the base channel is never used for them.',
      },
      {
        kind: 'webhook',
        key: 'webhook_leagues',
        label: 'Leagues channel',
        help: 'While a member is on a Leagues world, their notifications go here instead of the channels above. Leave blank to keep them in the normal channels; they are labelled either way. Deadman, hardcore and other game modes each get their own channel on Admin → Discord → Game modes.',
      },
      {
        kind: 'plain',
        key: 'leagues_icon_url',
        label: 'Leagues icon (optional)',
        placeholder: 'https://oldschool.runescape.wiki/images/...',
        help: "Thumbnail on seasonal posts. Left blank, Anvil looks up the current league's logo from the wiki once a day and falls back to the generic Leagues icon if it can't. Set this to pin a specific image.",
      },
    ],
  },
  {
    id: 'audience',
    group: 'filters',
    title: 'Whose activity',
    blurb:
      'Two halves of one question: the first decides whose activity you HEAR about, the second whose activity COUNTS as yours.',
    fields: [
      {
        kind: 'toggle',
        key: 'block_guest_emissions',
        label: 'Only announce your own members',
        help: "Off by default, so a guest who chose to post in clans they guest in has their drops, deaths and combat achievements announced here too (guests are quiet until they turn that on in their own settings). Turn this ON to carry your MEMBERS only, so a visitor guesting for one event doesn't fill your feed with unrelated activity. Bingo submissions from guests always post regardless — this is only about the social notifications. A guest who'd rather stay quiet can silence your clan from their own profile.",
      },
      {
        kind: 'toggle',
        key: 'tag_guest_emissions',
        label: 'Mark guests\' posts with [Guest]',
        help: "Off by default. When on, a drop, death or achievement announced here for somebody who only guests in your clan shows their name as \"Name [Guest]\", so your channel can tell visitors from members at a glance. Your own members' posts are never marked. Has no effect while \"Only announce your own members\" is on, since guests are not announced then.",
      },
      {
        kind: 'toggle',
        key: 'chat_feed_share_guests',
        label: 'Share drops with guests in your clan chat (in game)',
        help: "Off by default. When on, players guesting in your clan's channel right now see your members' notable drops, pets and achievements in their RuneLite chat, and your members see the guests' — the clan broadcast the game only shows your own members. Only people who turned on the Anvil chat feed see it, and only while they're actually in your channel. Each player picks what they see on their Anvil profile.",
      },
      {
        kind: 'toggle',
        key: 'members_count_guests',
        label: "Count guests in your clan's activity",
        help: "Off by default. The Members page headline, the week's podium and your clan hours played and hours bossed are your members' — a guest is somebody we have seen who is not on your roster, and their hours are not your clan's. Turn this on if your regulars never formally join and you want them counted. Guests appear in the member list either way, unless you hide them below.",
      },
      {
        kind: 'toggle',
        key: 'members_hide_guests',
        label: 'Hide guests from the Members page',
        help: "Off by default. When on, the Members page lists your members only: guests are left out of the roster, its counts, the week's leaders and the clan totals, for everyone including your own staff. Nothing else changes: guests still play in events they were entered in, their drops still post where your other switches allow, and Admin → People still lists them.",
      },
    ],
  },
  {
    id: 'hiscores-members',
    group: 'filters',
    title: 'Members not on Anvil yet',
    blurb:
      'Names from your roster read that nobody has claimed. Anvil reads their XP and kills from the official Jagex hiscores, from the day it first sees them. Your clan sees all of it. If your clan is publicly listed, the Hall of Records also ranks them by XP gained. They get no page, search result or link preview until they join.',
    fields: [
      {
        kind: 'toggle',
        key: 'hiscores_members',
        label: 'Read the hiscores for members not on Anvil',
        help: "On by default. Your Members page then shows the whole clan, with their total level, XP and kills from the hiscores. Active names are read first and quiet ones once a week at most. Turn this off and we stop reading them and they come off the Hall of Records; their readings are deleted 30 days after the last one. Staff can also leave one person out from their panel on the Members page.",
        defaultOn: true,
      },
      {
        kind: 'toggle',
        key: 'hiscores_in_competitions',
        label: 'Count them in Skill and Boss of the Week',
        help: "On by default. Members not on Anvil are entered into your weekly competitions and scored from their hiscores readings, marked as hiscores on the standings. Off enters only people on Anvil. Changes who is entered in competitions that start after it. Bingo tiles always need the plugin.",
        defaultOn: true,
      },
    ],
  },
] as const satisfies readonly WebhookSection[];

// Widened back to the interface before flattening: the const tuple's per-section literal types make
// flatMap infer a union of tuples rather than one list.
const SECTIONS: readonly WebhookSection[] = WEBHOOK_SECTIONS;

export const ALL_SETTING_FIELDS: readonly SettingField[] = SECTIONS.flatMap((s) => [...s.fields]);

export type WebhookPageSettingKey = (typeof WEBHOOK_SECTIONS)[number]['fields'][number]['key'];

/** Every settings key this page owns — what `/api/admin/settings` must expose to save any of it. */
export const WEBHOOK_PAGE_SETTING_KEYS = ALL_SETTING_FIELDS.map((f) => f.key) as WebhookPageSettingKey[];

/** The subset a bot-created webhook URL may be written to. */
export const WEBHOOK_URL_KEYS = ALL_SETTING_FIELDS.filter((f) => f.kind === 'webhook').map((f) => f.key);

// ── Search ──────────────────────────────────────────────────────────────────────────────────────

/** Lowercased words, punctuation dropped, so "sign-up" finds "sign up" and "SOTW/BOTW" finds sotw. */
export function searchTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean);
}

export const groupLabel = (id: WebhookGroupId): string =>
  WEBHOOK_GROUPS.find((g) => g.id === id)?.label ?? id;

/**
 * Everything a field can be searched BY: its label and help, its section and tab, and its settings
 * key. The key matters more than it looks — the plugin docs and the wire format talk about
 * `webhook_rare_drops`, so somebody arriving from either will type that.
 */
function haystackOf(section: WebhookSection, field: SettingField): string[] {
  return searchTokens(
    `${field.label} ${field.help} ${field.key} ${section.title} ${section.blurb} ${groupLabel(section.group)}`,
  );
}

export interface FieldMatch {
  section: WebhookSection;
  field: SettingField;
}

const hitsAll = (terms: string[], words: string[]) => terms.every((t) => words.some((w) => w.startsWith(t)));

/**
 * How well a field answers the query. Matching on help text is generous on purpose — the pets field
 * says it splits out of the rare-drops channel, so a search for "rare drops" reaches it, which is
 * useful — but the field actually NAMED by the query has to come first, or the generosity buries
 * the answer under its own cross-references.
 */
function scoreOf(field: SettingField, terms: string[]): number {
  return (
    (hitsAll(terms, searchTokens(field.key)) ? 100 : 0) +
    (hitsAll(terms, searchTokens(field.label)) ? 50 : 0)
  );
}

/**
 * Fields matching every word of the query, across all tabs, best first.
 *
 * Every term has to hit, so extra words narrow instead of widen. Prefix rather than exact, so a
 * search is useful while it is still being typed: "coff" finds the coffer channel and "drop" finds
 * drops. An empty query matches nothing rather than everything — the caller shows its tabs instead.
 */
export function searchFields(query: string): FieldMatch[] {
  const terms = searchTokens(query);
  if (terms.length === 0) return [];
  const out: (FieldMatch & { score: number })[] = [];
  for (const section of SECTIONS) {
    for (const field of section.fields) {
      if (hitsAll(terms, haystackOf(section, field))) {
        out.push({ section, field, score: scoreOf(field, terms) });
      }
    }
  }
  // Stable: equal scores keep catalogue order, which is the order the page reads in.
  return out
    .map((m, i) => ({ m, i }))
    .sort((a, b) => b.m.score - a.m.score || a.i - b.i)
    .map(({ m }) => ({ section: m.section, field: m.field }));
}
