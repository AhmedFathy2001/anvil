// "Just list my clan": a clan made at /clans/list to be found by recruits, with no roster yet.
//
// It is an ordinary clan from the first moment (same row, same owner), created already recruiting.
// What differs is what Anvil expects of it: no setup wizard on the first visit and no "finish setting
// up" reminder, because loading a roster is the step for running events, which is not why it came.
//
// Pure (no `@/` imports): tests/clan-listing-start.test.ts runs it directly.

import { asFocus, cleanRequirements, cleanWelcomeTypes, type ClanFocus, type ClanRequirements, type WelcomeType } from './recruitRules.ts';
import { checkSettingUrl } from './settingUrls.ts';

/** The clan setting that says a clan came for a listing. Its presence is the whole check. */
export const LISTING_START_SETTING = 'started_as_listing';

export const LISTING_TAGLINE_MAX = 120;
export const LISTING_ABOUT_MAX = 2000;

export interface ClanListing {
  tagline: string;
  description: string | null;
  focus: ClanFocus[];
  welcomeTypes: WelcomeType[];
  requirements: ClanRequirements;
  inviteUrl: string | null;
}

/** The recruiting half of the form, cleaned, or the one thing to fix. The line is all it insists on. */
export function parseClanListing(raw: unknown): { ok: true; listing: ClanListing } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Bad body' };
  const r = raw as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const tagline = text(r.tagline, LISTING_TAGLINE_MAX);
  if (!tagline) return { ok: false, error: 'Write one line about your clan, so players know why to ask.' };
  const invite = checkSettingUrl('discord_invite_url', typeof r.inviteUrl === 'string' ? r.inviteUrl : '');
  if (!invite.ok) return { ok: false, error: invite.error };
  return {
    ok: true,
    listing: {
      tagline,
      description: text(r.description, LISTING_ABOUT_MAX) || null,
      focus: [...new Set(asFocus(r.focus))],
      welcomeTypes: cleanWelcomeTypes(r.welcomeTypes),
      requirements: cleanRequirements(r.requirements),
      inviteUrl: invite.value,
    },
  };
}

/** The owner's notice that somebody asked to join (user_notices.kind, refId = the clan), and where it opens. */
export const RECRUIT_ASK_NOTICE_KIND = 'clan-recruit-ask';
export const RECRUIT_ASK_PATH = '/admin/people/joining#recruits';
