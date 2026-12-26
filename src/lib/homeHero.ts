// What the signed-in home leads with: one thing, and the one button for it. Everything it does not pick
// stays in its own list further down, and what it does pick leaves that list. Pure.

import type { ApexHomeView, ClanCard, LiveItem, OpenSignup } from './apexHome';
import type { Arena } from './apexHomeSignals';
import type { PlayerStanding } from './clanLeaderboard';

export type HomeHero =
  /** A competition they are in: their place, and who is around it. */
  | { kind: 'arena'; arena: Arena }
  | { kind: 'event'; clan: ClanCard; live: LiveItem }
  | { kind: 'signup'; signup: OpenSignup }
  /** Nothing on: their week on the Hall of Records, with a clan of theirs to plan something for. */
  | { kind: 'standing'; standing: PlayerStanding; plan: ClanCard | null }
  | { kind: 'plan'; clan: ClanCard };

const at = (iso: string | null) => {
  const t = iso ? Date.parse(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`) : NaN;
  return Number.isFinite(t) ? t : Infinity;
};

/** Clans they run with nothing going on. */
export const idleClans = (view: ApexHomeView) => view.clans.filter((c) => c.staff && c.live.length === 0);

export function pickHero(view: ApexHomeView, s: { arena: Arena | null; standing: PlayerStanding | null }): HomeHero | null {
  if (s.arena) return { kind: 'arena', arena: s.arena };
  const events = view.clans
    .flatMap((clan) => clan.live.filter((l) => l.kind === 'event').map((live) => ({ clan, live })))
    .sort((a, b) => at(a.live.endDate) - at(b.live.endDate));
  const mine = events.find((e) => e.live.playing);
  if (mine) return { kind: 'event', ...mine };
  const signup = [...view.openSignups].sort((a, b) => Math.min(at(a.deadline), at(a.startDate)) - Math.min(at(b.deadline), at(b.startDate)))[0];
  if (signup) return { kind: 'signup', signup };
  if (events[0]) return { kind: 'event', ...events[0] };
  const plan = idleClans(view)[0] ?? null;
  if (s.standing) return { kind: 'standing', standing: s.standing, plan };
  return plan && { kind: 'plan', clan: plan };
}

/** The lists under the hero, without what the hero already says. */
export function restOf(view: ApexHomeView, hero: HomeHero | null) {
  const shown = (c: ClanCard, l: LiveItem) =>
    (hero?.kind === 'arena' && l.kind === 'weekly' && l.id === hero.arena.competitionId) ||
    (hero?.kind === 'event' && l.kind === 'event' && l.id === hero.live.id && c.id === hero.clan.id);
  const heroClan = hero?.kind === 'plan' ? hero.clan.id : hero?.kind === 'standing' ? hero.plan?.id : undefined;
  return {
    // What they are in comes first, then what ends soonest.
    live: view.clans
      .flatMap((clan) => clan.live.filter((l) => !shown(clan, l)).map((live) => ({ clan, live })))
      .sort((a, b) => Number(!!b.live.playing) - Number(!!a.live.playing) || at(a.live.endDate) - at(b.live.endDate)),
    signups: view.openSignups.filter((x) => !(hero?.kind === 'signup' && hero.signup.eventId === x.eventId)),
    idle: idleClans(view).filter((c) => c.id !== heroClan),
  };
}

/** Time left in its biggest unit: { n: 2, unit: 'days' }. Null when there is no end, or it has passed. */
export function timeLeft(end: string | null, now = Date.now()): { n: number; unit: string } | null {
  const ms = at(end) - now;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const hours = Math.floor(ms / 3_600_000);
  const [n, one] = hours >= 24 ? [Math.floor(hours / 24), 'day'] : hours >= 1 ? [hours, 'hour'] : [Math.max(1, Math.floor(ms / 60_000)), 'minute'];
  return { n, unit: n === 1 ? one : `${one}s` };
}

/** "2 days left", or '' with no end. */
export function leftWords(end: string | null, now = Date.now()): string {
  const t = timeLeft(end, now);
  return t ? `${t.n} ${t.unit} left` : '';
}

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}
