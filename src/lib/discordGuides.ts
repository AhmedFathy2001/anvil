// /setup — the setup guides, in Discord. The whole guide is a web page (rich figures, notes, nested
// callouts) that an embed can't reproduce, so this does PARTIAL rendering + a link: the overview
// lists the guide's steps, and `/setup topic:plugin step:5` shows that one step's text with a deep
// link straight to it on the site. Both in the reader's language — the CONTENT comes from the guide
// i18n dictionary (already 15 languages), and only the small chrome here lives in the Discord dict.
//
// A "step" is a numbered SECTION of a guide (its `<Section id n>` on the page). The order and the
// anchor ids live on the page components; GUIDE_OUTLINES mirrors that order so a step number resolves
// to the same section a reader would scroll to, and the deep link uses the same #anchor.

import { EMBED_COLOR, LIMIT, clamp, statField } from '@/lib/discordEmbeds';
import { fmt } from '@/lib/discordI18n';
import { getDict, guideHref, type GuidePage } from '@/app/guide/_i18n';
import type { ClanCommandCtx, ClanResult } from '@/lib/discordClanCommands';
import { GUIDE_NEED_ENTRIES, NEED_GROUPS } from '@/lib/tileRequirements';

interface GuideOutline {
  /** Top-level key in the guide dictionary (getDict()[ns]). */
  ns: string;
  /** The web page slug, for guideHref. */
  page: GuidePage;
  /** Section anchor ids IN PAGE ORDER — mirrors each page's own <Section> list. Step n = sections[n-1]. */
  sections: string[];
  /** Where an anchor id and its dictionary key differ (the coffer's `#in` is `coffer.inbound`). */
  keys?: Record<string, string>;
  /**
   * Sections come from the tile-requirements registry (lib/tileRequirements), not the dictionary —
   * the /guide/tiles page renders the same entries. English in every language, like the page.
   */
  registry?: boolean;
}

/** One /guide/tiles section as a dictionary-shaped entry: its group title, and one line per entry. */
export function tileRulesSection(id: string): { title: string; body: string[] } | undefined {
  const group = NEED_GROUPS.find((g) => g.key === id);
  if (!group) return undefined;
  const body = GUIDE_NEED_ENTRIES.filter((e) => e.group === group.key).map((e) => `**${e.title}**: ${e.text}`);
  return { title: group.title, body };
}

/** The dictionary entry for one section, following an anchor → key rename where there is one. */
function sectionDict(g: Record<string, unknown>, outline: GuideOutline, id: string): Record<string, unknown> | undefined {
  if (outline.registry) return tileRulesSection(id);
  return g[outline.keys?.[id] ?? id] as Record<string, unknown> | undefined;
}

// Mirrors src/app/guide/_pages/*Guide.tsx section order. The choice values in the command def are
// exactly these keys.
export const GUIDE_OUTLINES: Record<string, GuideOutline> = {
  plugin: { ns: 'plugin', page: 'plugin', sections: ['install', 'connect', 'accounts', 'working', 'bingo', 'notifications', 'screen', 'sync', 'trouble'] },
  discord: { ns: 'discord', page: 'discord', sections: ['bot', 'connect', 'channels', 'roles', 'commands', 'posts', 'drops', 'pools', 'quiet'] },
  board: { ns: 'board', page: 'board', sections: ['kinds', 'pick', 'bulk', 'traps', 'points', 'reveal', 'check', 'library', 'stats', 'race'] },
  clan: { ns: 'clan', page: 'clan', sections: ['before', 'create', 'live', 'setup', 'members', 'first', 'together', 'boosts', 'features'] },
  fees: { ns: 'fees', page: 'fees', sections: ['set', 'collect', 'sign', 'pay', 'disputes'] },
  coffer: { ns: 'coffer', page: 'coffer', sections: ['what', 'in', 'out', 'who', 'short'], keys: { in: 'inbound' } },
  formats: { ns: 'formats', page: 'formats', sections: ['shape', 'reveal', 'scoring', 'missions', 'race', 'choose'] },
  captain: { ns: 'captain', page: 'captain', sections: ['before', 'warroom', 'draft', 'roster', 'during'] },
  admin: { ns: 'admin', page: 'admin', sections: ['access', 'setup', 'channels', 'roster', 'board', 'tiles', 'teams', 'launch', 'after', 'survey'] },
  moderator: { ns: 'moderator', page: 'moderator', sections: ['what', 'queue', 'submissions', 'verify', 'roster', 'startshot', 'judgement'] },
  clanvsclan: { ns: 'clanVsClan', page: 'clan-vs-clan', sections: ['shape', 'team', 'staff', 'link', 'captains', 'player', 'dead', 'cohost'] },
  // Mirrors COMMANDS_SECTIONS in _pages/CommandsGuide.
  commands: { ns: 'commands', page: 'commands', sections: ['using', 'bingo', 'clan', 'options', 'who', 'trouble'] },
  switching: { ns: 'switching', page: 'switching', sections: ['staff', 'player', 'questions'] },
  // Mirror the *_SECTIONS lists in _pages/CreatorsGuide, JoiningStreamGuide and StreamingClansGuide.
  creators: {
    ns: 'creators',
    page: 'creators',
    sections: ['what', 'create', 'first', 'share', 'who', 'approve', 'channels', 'overlay', 'chatjoin', 'page', 'highlights', 'listing', 'plans', 'faq'],
  },
  joining: { ns: 'joiningStream', page: 'joining-a-streamer-event', sections: ['join', 'gated', 'plugin', 'play', 'accounts', 'faq'] },
  streamingclans: { ns: 'streamingClans', page: 'streaming-for-clans', sections: ['on', 'event', 'viewers', 'tools', 'faq'] },
  // Mirror PEOPLE_SECTIONS in _pages/PeopleGuide and STAFF_SECTIONS in _pages/StaffRolesGuide.
  people: { ns: 'people', page: 'people', sections: ['roster', 'filters', 'review', 'policy', 'manual', 'removing', 'faq'] },
  // Mirrors RANKS_SECTIONS in _pages/RanksPointsGuide.
  rankspoints: { ns: 'ranksPoints', page: 'ranks-points', sections: ['which', 'roles', 'order', 'rankups', 'review', 'points', 'faq'] },
  staffroles: { ns: 'staffRoles', page: 'staff-roles', sections: ['roles', 'assign', 'who', 'table', 'event', 'safety', 'log'] },
  // Mirror SUPPORTER_SECTIONS, PANEL_SECTIONS and BOOSTS_SECTIONS in _pages/SupporterGuide,
  // SidePanelGuide and ClanBoostsGuide.
  supporter: { ns: 'supporter', page: 'supporter', sections: ['tiers', 'compare', 'names', 'where', 'profile', 'hosting', 'billing', 'lapse'] },
  sidepanel: { ns: 'sidePanel', page: 'side-panel', sections: ['header', 'clan', 'feed', 'reactions', 'chat', 'you', 'gear', 'settings'] },
  boosts: { ns: 'clanBoosts', page: 'clan-boosts', sections: ['what', 'place', 'levels', 'perks', 'colours', 'staff', 'boosters'] },
  // Mirror the *_SECTIONS lists in _pages/{Profile,Settings,Challenges,ClanHall,GuideLibrary,Weekly,ClanEvents}Guide.
  profile: { ns: 'profile', page: 'profile', sections: ['pages', 'sharing', 'wrapped', 'events', 'compare', 'news'] },
  settings: { ns: 'settings', page: 'settings', sections: ['find', 'posts', 'chat', 'login', 'webhooks', 'privacy', 'look', 'characters', 'claims'] },
  challenges: { ns: 'challenges', page: 'challenges', sections: ['start', 'rules', 'limits', 'friends'] },
  clanhall: { ns: 'clanHall', page: 'clan-hall', sections: ['hall', 'compare', 'board', 'events', 'ghost'] },
  guidelibrary: { ns: 'guideLibrary', page: 'in-game-guides', sections: ['read', 'propose', 'clan'] },
  weekly: { ns: 'weekly', page: 'weekly', sections: ['schedule', 'counting', 'manage', 'prizes', 'players'] },
  // Mirrors TEAM_COMPS_SECTIONS in _pages/TeamCompsGuide.
  luckrecords: { ns: 'luckRecords', page: 'luck-and-records', sections: ['odds', 'luck', 'source', 'records'] },
  // Mirrors CLIPS_SECTIONS in _pages/ClipsGuide.
  clips: { ns: 'clips', page: 'clips', sections: ['what', 'obs', 'clients', 'install', 'trouble'] },
  teamcomps: { ns: 'teamComps', page: 'team-competitions', sections: ['teams', 'clans', 'scoring', 'players', 'faq'] },
  clanevents: { ns: 'clanEvents', page: 'clan-events', sections: ['create', 'discord', 'manage', 'players', 'calendar'] },
  // Mirrors TilesGuide: one section per registry group that has entries.
  tiles: {
    ns: 'tiles',
    page: 'tiles',
    sections: NEED_GROUPS.filter((g) => GUIDE_NEED_ENTRIES.some((e) => e.group === g.key)).map((g) => g.key),
    registry: true,
  },
};

export const GUIDE_TOPICS = Object.keys(GUIDE_OUTLINES);

const asString = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const asStringArray = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null;

/**
 * Turn one guide-copy string into something Discord renders sensibly: fill the placeholders we can
 * (the site URL and clan name), make the guide's relative links absolute so they're clickable, and
 * leave the rest of the inline markup (**bold**, _italic_, `code`) — Discord speaks it already.
 */
function renderCopy(raw: string, origin: string | null, clanName: string): string {
  let out = raw
    .replaceAll('{origin}', origin ?? '')
    .replaceAll('{apex}', origin ?? '')
    .replaceAll('{clanName}', clanName);
  // [text](/relative) → [text](https://origin/relative); a relative href doesn't link in Discord.
  if (origin) out = out.replace(/\[([^\]]+)\]\((\/[^)]*)\)/g, `[$1](${origin}$2)`);
  // A remaining relative link with no origin: keep the words, drop the dead href.
  out = out.replace(/\[([^\]]+)\]\((\/[^)]*)\)/g, '$1');
  return out;
}

/** The visible text of one section: its `body` paragraphs, or its `intro` followed by any question
 *  rows as "**question**: answer". */
function sectionBody(section: Record<string, unknown>, origin: string | null, clanName: string): string {
  const body = asStringArray(section.body);
  const rows = Array.isArray(section.rows)
    ? (section.rows as { term?: unknown; body?: unknown }[])
        .filter((r) => typeof r?.term === 'string' && typeof r?.body === 'string')
        .map((r) => `**${r.term}**: ${r.body}`)
    : [];
  const text = body ? body.join('\n\n') : [asString(section.intro), ...rows].filter(Boolean).join('\n\n');
  return text ? renderCopy(text, origin, clanName) : '';
}

/** Absolute URL to a guide page (or one of its steps), in the reader's language. Null without an origin. */
function guideUrl(origin: string | null, locale: string, page: GuidePage, anchor?: string): string | null {
  if (!origin) return null;
  return `${origin}${guideHref(locale, page)}${anchor ? `#${anchor}` : ''}`;
}

/** The one clan-command handler for /guide. */
export async function guideCommand(ctx: ClanCommandCtx): Promise<ClanResult> {
  const { t, clan } = ctx;
  const topic = typeof ctx.options.topic === 'string' ? ctx.options.topic : '';
  const outline = GUIDE_OUTLINES[topic];
  if (!outline) return { text: t.guide.notFound };

  // The guide dictionary shares the Discord locale codes, so the resolved code maps straight across;
  // getDict fills anything untranslated from English.
  const dict = (await getDict(ctx.locale)) as unknown as Record<string, Record<string, unknown>>;
  const g = dict[outline.ns] ?? {};
  const guideTitle = asString(g.title) ?? topic;
  const total = outline.sections.length;

  const stepOpt = ctx.options.step;
  const stepNum = typeof stepOpt === 'number' ? stepOpt : typeof stepOpt === 'string' ? parseInt(stepOpt, 10) : NaN;
  const wantsStep = Number.isFinite(stepNum);

  // ── A specific step ──────────────────────────────────────────────────────────────────────────
  if (wantsStep) {
    if (stepNum < 1 || stepNum > total) {
      return { text: fmt(t.guide.noSuchStep, { total }) };
    }
    const id = outline.sections[stepNum - 1];
    const section = sectionDict(g, outline, id) ?? {};
    const sectionTitle = asString(section.title) ?? id;
    const url = guideUrl(clan.origin, ctx.locale, outline.page, id);

    const body: string[] = [];
    const copy = sectionBody(section, clan.origin, clan.name);
    if (copy) body.push(copy);
    if (url) body.push('', fmt(t.guide.openStep, { url }));
    body.push('', `-# ${clamp(guideTitle, 80)}`);

    return {
      embeds: [
        {
          title: clamp(`📖 ${fmt(t.guide.stepTitle, { n: stepNum, total, title: sectionTitle })}`, LIMIT.title),
          url: url ?? undefined,
          description: clamp(body.join('\n'), LIMIT.description),
          color: EMBED_COLOR.blue,
          author: { name: clamp(clan.name, LIMIT.author), url: clan.origin ?? undefined },
        },
      ],
      shareable: true,
    };
  }

  // ── The overview: the dek, then every step by number ───────────────────────────────────────────
  const url = guideUrl(clan.origin, ctx.locale, outline.page);
  const body: string[] = [];
  const dek = asString(g.dek);
  if (dek) body.push(renderCopy(dek, clan.origin, clan.name));
  body.push(
    '',
    t.guide.stepsHeading,
    ...outline.sections.map((id, i) => {
      const title = asString(sectionDict(g, outline, id)?.title) ?? id;
      return `**${i + 1}.** ${clamp(title, 80)}`;
    }),
  );
  if (url) body.push('', fmt(t.guide.readFull, { url }));
  body.push('', fmt(t.guide.jumpHint, { topic }));

  return {
    embeds: [
      {
        title: clamp(`📖 ${guideTitle}`, LIMIT.title),
        url: url ?? undefined,
        description: clamp(body.join('\n'), LIMIT.description),
        color: EMBED_COLOR.gold,
        author: { name: clamp(clan.name, LIMIT.author), url: clan.origin ?? undefined },
        fields: [statField(t.guide.stepsField, total)],
      },
    ],
    shareable: true,
  };
}
