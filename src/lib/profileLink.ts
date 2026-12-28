// Where a profile opens, from its URL: ?tab=, ?stat=, ?page= (a log page). Its own module — not the
// client tab component — because the server pages read it from searchParams, and a server component
// can't call into a 'use client' module.

export type ProfileTab = 'stats' | 'skills' | 'bosses' | 'collection' | 'moments';
export type ProfileStatKind = 'skills' | 'bosses' | 'clues' | 'minigames';

/** The URL spelling of each tab — "overview" reads better in a link than the internal "stats". */
export const TAB_SLUG: Record<ProfileTab, string> = {
  stats: 'overview',
  skills: 'skills',
  bosses: 'bosses',
  collection: 'collection',
  moments: 'moments',
};

/**
 * Tabs that were folded into others, so links already out there (the plugin's "See all", Discord
 * posts, bookmarks) still land on the same content.
 */
const OLD_SLUGS: Record<string, ProfileTab> = {
  records: 'moments',
  trophies: 'moments',
  clips: 'moments',
  luck: 'collection',
};

export interface ProfileLinkState {
  tab?: ProfileTab;
  stat?: ProfileStatKind;
  page?: string;
  /** The boss or skill its tab opens on, by stat key. */
  pick?: string;
}

export function profileLinkState(sp: Record<string, string | string[] | undefined>): ProfileLinkState {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? undefined;
  const tabSlug = one(sp.tab);
  const named = (Object.keys(TAB_SLUG) as ProfileTab[]).find((t) => TAB_SLUG[t] === tabSlug) ?? (tabSlug ? OLD_SLUGS[tabSlug] : undefined);
  const rawStat = one(sp.stat);
  const stat = rawStat === 'skills' || rawStat === 'bosses' || rawStat === 'clues' || rawStat === 'minigames' ? rawStat : undefined;
  const page = one(sp.page);
  const boss = one(sp.boss);
  const skill = one(sp.skill);
  // The old Overview listed skills, bosses, clues and minigames under ?stat=; each has a home now.
  const fromStat: ProfileTab | undefined = stat === 'bosses' ? 'bosses' : stat ? 'skills' : undefined;
  return {
    // A log page only lives on the Collection tab, so naming one opens it.
    tab: named ?? (page ? 'collection' : boss ? 'bosses' : skill ? 'skills' : fromStat),
    stat,
    page: page || undefined,
    ...(boss || skill ? { pick: boss || skill } : {}),
  };
}
