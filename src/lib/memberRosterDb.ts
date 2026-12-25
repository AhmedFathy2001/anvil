// The reads behind lib/memberRoster: which roster characters belong to one player, and the picture
// each wears. Both for one viewer, so nothing they may not know reaches the page's payload.

import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';

import { db } from '@/db';
import { accountMedia, accounts, players, profileMedia, users } from '@/db/schema';
import type { MemberListRow } from '@/lib/memberProfile';
import { linkAlts } from '@/lib/memberRoster';
import { shownCharacterMedia, type ProfileMediaRowLike } from '@/lib/profileMediaRules';
import { personaCharacterVisible } from '@/lib/rosterVisibility';

export interface RosterPeople {
  /** Second characters by seat (lib/memberRoster linkAlts). */
  alts: Map<number, { of: number; words: string }>;
  /** Pictures by seat, stills only. */
  faces: Map<number, string>;
  /** The viewer's own seats. */
  mine: Set<number>;
}

/**
 * Who is behind these seats. Two characters are said to be one player's to the clan's own people, and
 * to anyone else only when that player links them publicly (the same rule as a profile's "also plays").
 * A picture set for the person, not the character, would give the link away on a list, so an outsider
 * then sees it on their main only.
 */
export async function rosterPeople(
  rows: Pick<MemberListRow, 'id' | 'accountId' | 'rsn' | 'isGuest' | 'overallXp' | 'claimed'>[],
  viewer: { insider: boolean; playerId: number | null },
): Promise<RosterPeople> {
  const accountIds = rows.map((r) => r.accountId);
  if (accountIds.length === 0) return { alts: new Map(), faces: new Map(), mine: new Set() };
  // clan-scope: global -- facts about the characters the caller already read off its own roster.
  const owners = await db
    .select({ accountId: accounts.id, playerId: players.id, isPrimary: accounts.isPrimary, linked: players.linkAccountsPublicly, banned: players.banned })
    .from(accounts)
    .innerJoin(players, eq(players.id, accounts.playerId))
    .where(inArray(accounts.id, accountIds));
  const ownerOf = new Map(owners.map((o) => [o.accountId, o]));

  const people = rows.map((r) => {
    const o = ownerOf.get(r.accountId);
    return {
      id: r.id,
      rsn: r.rsn,
      playerId: o?.playerId ?? null,
      isPrimary: o?.isPrimary === 1,
      isGuest: r.isGuest,
      overallXp: r.overallXp,
      mayLink:
        !!o &&
        (viewer.insider || !!r.claimed) &&
        personaCharacterVisible({ insider: viewer.insider, seatedHere: true, linkable: o.linked && !o.banned }),
    };
  });

  return {
    alts: linkAlts(people),
    faces: await rosterFaces(rows, ownerOf, viewer.insider).catch(() => new Map<number, string>()),
    mine: new Set(viewer.playerId == null ? [] : people.filter((p) => p.playerId === viewer.playerId).map((p) => p.id)),
  };
}

async function rosterFaces(
  rows: Pick<MemberListRow, 'id' | 'accountId' | 'claimed'>[],
  ownerOf: Map<number, { playerId: number; isPrimary: number; linked: boolean; banned: boolean }>,
  insider: boolean,
): Promise<Map<number, string>> {
  const shown = rows.flatMap((r) => {
    const o = ownerOf.get(r.accountId);
    return r.claimed && o && !o.banned ? [{ ...r, ...o }] : [];
  });
  const faces = new Map<number, string>();
  if (shown.length === 0) return faces;
  const [own, personal] = await Promise.all([
    db
      .select({ accountId: accountMedia.accountId, owner: accountMedia.ownerPlayerId, avatarUrl: accountMedia.avatarUrl, avatarStillUrl: accountMedia.avatarStillUrl })
      .from(accountMedia)
      .where(inArray(accountMedia.accountId, shown.map((s) => s.accountId))),
    db
      .select({ playerId: users.playerId, avatarUrl: profileMedia.avatarUrl, avatarStillUrl: profileMedia.avatarStillUrl })
      .from(profileMedia)
      .innerJoin(users, eq(users.id, profileMedia.userId))
      .where(and(isNotNull(users.playerId), inArray(users.playerId, [...new Set(shown.map((s) => s.playerId))])))
      .orderBy(asc(users.id)),
  ]);
  const row = (m: { avatarUrl: string | null; avatarStillUrl: string | null } | undefined): ProfileMediaRowLike | null =>
    m ? { ...m, bannerUrl: null, bannerStillUrl: null, bannerPosition: null } : null;
  for (const s of shown) {
    const character = own.find((m) => m.accountId === s.accountId && m.owner === s.playerId);
    const person = insider || s.linked || s.isPrimary === 1 ? personal.find((m) => m.playerId === s.playerId) : undefined;
    const still = shownCharacterMedia(row(character), row(person), null, { still: true }).avatar?.still;
    if (still) faces.set(s.id, still);
  }
  return faces;
}
