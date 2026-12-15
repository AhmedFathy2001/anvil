import { and, asc, count, desc, eq, isNull, ne, not, notInArray } from 'drizzle-orm';
import { slugIn } from '@/lib/clanSlugLookup';

import { db } from '@/db';
import { accounts, clanMemberships, clanStaff, clans } from '@/db/schema';
import { LAB_CLAN_SLUG } from '@/lib/labRules';
import { clanSeat } from '@/lib/seatScope';

export interface MyClan {
  id: number;
  slug: string;
  name: string;
  /** The clan's own image, or null for the generated crest (components/ClanCrest). */
  logoUrl: string | null;
  /** How they are attached to the roster: a seat of this kind, or none. */
  seat: 'member' | 'guest' | null;
  /** 'clan' | 'creator' (lib/creatorSpaces). A creator space calls its guests "players". */
  clanKind: string;
  /** Whether they hold authority here, which is a separate thing from a seat. */
  staff: boolean;
  /**
   * WHICH authority, when they hold one — 'owner', 'admin', 'moderator', 'treasurer', 'editor'.
   *
   * `staff` alone could not answer "what am I here?", so the switcher fell back to the seat kind and
   * an owner with a roster seat was labelled "member" while the same person in a clan they had not
   * joined was labelled "staff" — two different words for the owner of two clans.
   */
  role: string | null;
}

/**
 * Every clan a person belongs to, by either of the two ways of belonging.
 *
 * The platform had no way to ask this, which is a strange gap for one whose whole premise is that
 * people are in more than one clan. Without it the header could not name your other clans and the
 * apex could not show you yours, so every clan read as a separate site you had wandered into — the
 * isolation was in the shell, not in the data.
 *
 * TWO AXES, deliberately unioned, and the reason this is two queries rather than one clever join.
 * A seat is roster membership; a grant is authority. They come apart routinely: a visiting clan's
 * moderator running a team holds a grant and no seat, and an admin who never joined their own
 * roster is common enough that filtering to seats alone would hide a clan from the person who runs
 * it. Written plainly because a join expressing "either of these, outer, deduplicated" is the kind
 * of query that looks right and quietly returns the wrong set.
 *
 * Ordered by name, so a switcher does not reshuffle between requests.
 */
export async function clansOfPerson(
  playerId: number | null | undefined,
  userId: number | null | undefined,
): Promise<MyClan[]> {
  const byId = new Map<number, MyClan>();

  if (playerId != null) {
    const seats = await db
      .select({ id: clans.id, slug: clans.slug, name: clans.name, logoUrl: clans.logoUrl, clanKind: clans.kind, kind: clanMemberships.kind })
      .from(clanMemberships)
      .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
      .innerJoin(clans, eq(clans.id, clanMemberships.clanId))
      // An event player's seat is not belonging to the clan — it opens one event, not a switcher entry.
      // A friends host (lib/friendEventRules) is no clan of anybody's: it has its own entry (/host/friends).
      .where(and(eq(accounts.playerId, playerId), isNull(clanMemberships.leftAt), not(slugIn(LAB_CLAN_SLUG, 'clan')), notInArray(clans.kind, ['friends', 'goals']), clanSeat()));

    for (const r of seats) {
      const seat = r.kind === 'member' ? 'member' : 'guest';
      const existing = byId.get(r.id);
      // One person can hold several accounts in the same clan. A member seat outranks a guest one.
      if (existing) {
        if (seat === 'member') existing.seat = 'member';
        continue;
      }
      byId.set(r.id, { id: r.id, slug: r.slug, name: r.name, logoUrl: r.logoUrl ?? null, seat, clanKind: r.clanKind, staff: false, role: null });
    }
  }

  if (userId != null) {
    const grants = await db
      .select({ id: clans.id, slug: clans.slug, name: clans.name, logoUrl: clans.logoUrl, clanKind: clans.kind, role: clanStaff.role })
      .from(clanStaff)
      .innerJoin(clans, eq(clans.id, clanStaff.clanId))
      .where(and(eq(clanStaff.userId, userId), not(slugIn(LAB_CLAN_SLUG, 'clan')), notInArray(clans.kind, ['friends', 'goals'])));

    for (const r of grants) {
      const existing = byId.get(r.id);
      if (existing) {
        existing.staff = true;
        existing.role = r.role;
      } else {
        byId.set(r.id, { id: r.id, slug: r.slug, name: r.name, logoUrl: r.logoUrl ?? null, seat: null, clanKind: r.clanKind, staff: true, role: r.role });
      }
    }
  }

  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * How many OSRS accounts this person plays.
 *
 * The shell shows it under their name, which is the one place the person/account distinction is
 * worth stating outright: "Ahmed · 3 characters" says the thing a rail full of clans otherwise
 * implies badly. One indexed count, cheap enough to ask on every render.
 */
export async function characterCount(playerId: number | null | undefined): Promise<number> {
  if (playerId == null) return 0;
  // clan-scope: global -- a person's characters are theirs, not a clan's. That is the whole model.
  const [row] = await db.select({ n: count() }).from(accounts).where(eq(accounts.playerId, playerId));
  return Number(row?.n ?? 0);
}

/**
 * Where "My profile" goes: the person's main character page (/p/<rsn>), or their locker when they
 * have no character yet. Main = the one marked primary, else the first linked.
 */
export async function myProfileHref(playerId: number | null | undefined): Promise<string> {
  if (playerId == null) return '/profile';
  // clan-scope: global -- a person's characters are theirs, not a clan's.
  const [main] = await db
    .select({ rsn: accounts.rsn })
    .from(accounts)
    .where(eq(accounts.playerId, playerId))
    .orderBy(desc(accounts.isPrimary), asc(accounts.id))
    .limit(1);
  return main ? `/p/${encodeURIComponent(main.rsn)}` : '/profile';
}

/**
 * Their characters, main first: the side panel's "you" row says which one is main, and its menu
 * lists them all, each opening that character's page. At most `limit`.
 */
export async function myCharacters(playerId: number | null | undefined, limit = 8): Promise<{ rsn: string; main: boolean }[]> {
  if (playerId == null) return [];
  // clan-scope: global -- a person's characters are theirs, not a clan's.
  const rows = await db
    .select({ rsn: accounts.rsn, isPrimary: accounts.isPrimary })
    .from(accounts)
    .where(eq(accounts.playerId, playerId))
    .orderBy(desc(accounts.isPrimary), asc(accounts.id))
    .limit(limit);
  // "Main" = the one marked primary, else the first linked (the same rule as myProfileHref).
  return rows.map((r, i) => ({ rsn: r.rsn, main: i === 0 }));
}
