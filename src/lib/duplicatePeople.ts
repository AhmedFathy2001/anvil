// People who may be one human stored twice: a roster sync made a person for a character, and the same
// human signed in, or was synced again under a new name, as another. Staff merge them by hand
// (lib/mergePeople); this only points.
//
// The sign is a shared NAME: one person's character, past character name or Discord name is another
// person's. Two logins are never pointed at, because a merge of those is refused.

import { isNotNull } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, players, users } from '@/db/schema';
import { pastNames } from '@/lib/staffAccessRules';

export interface NamedPerson {
  playerId: number;
  label: string;
  hasLogin: boolean;
  names: { name: string; kind: 'character' | 'past' | 'discord' }[];
}

export interface MaybeSame {
  playerId: number;
  label: string;
  why: string;
}

/** A name this many people share says nothing about any of them. */
const TOO_COMMON = 4;
const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const says = { character: 'plays as', past: 'used to play as', discord: 'is on Discord as' } as const;

/** Each person who may be a second copy, with the other one and why. Pure. */
export function maybeSamePeople(people: NamedPerson[]): Map<number, MaybeSame> {
  const byName = new Map<string, { p: NamedPerson; name: string; kind: NamedPerson['names'][number]['kind'] }[]>();
  for (const p of people) {
    const mine = new Set<string>();
    // A character name says more than an old one or a Discord one, so it is the one quoted.
    for (const kind of ['character', 'past', 'discord'] as const) {
      for (const n of p.names) {
        const k = key(n.name);
        if (n.kind !== kind || k.length < 3 || mine.has(k)) continue;
        mine.add(k);
        byName.set(k, [...(byName.get(k) ?? []), { p, name: n.name, kind }]);
      }
    }
  }
  const out = new Map<number, MaybeSame>();
  for (const group of byName.values()) {
    if (group.length < 2 || group.length > TOO_COMMON) continue;
    for (const a of group) {
      if (out.has(a.p.playerId)) continue;
      // Two live characters are two different names in game ("HC Ferry" and "HCFerry"), however alike.
      const b = group.find((x) => x !== a && !(x.p.hasLogin && a.p.hasLogin) && !(x.kind === 'character' && a.kind === 'character'));
      if (b) out.set(a.p.playerId, { playerId: b.p.playerId, label: b.p.label, why: `${b.p.label} ${says[b.kind]} ${b.name}, and this person ${says[a.kind]} ${a.name}.` });
    }
  }
  return out;
}

/** The same, for everybody on Anvil. Two plain reads; staff pages only. */
export async function possibleDuplicates(): Promise<Map<number, MaybeSame>> {
  // clan-scope: global -- one human stored twice is a platform question, whatever clans they are in.
  const [chars, logins, people] = await Promise.all([
    db.select({ playerId: accounts.playerId, rsn: accounts.rsn, previousRsns: accounts.previousRsns }).from(accounts),
    db.select({ playerId: users.playerId, displayName: users.displayName, discordUsername: users.discordUsername }).from(users).where(isNotNull(users.playerId)),
    db.select({ id: players.id, displayName: players.displayName }).from(players),
  ]);
  const by = new Map<number, NamedPerson>(people.map((p) => [p.id, { playerId: p.id, label: p.displayName ?? '', hasLogin: false, names: [] }]));
  for (const c of chars) {
    const p = by.get(c.playerId);
    if (!p) continue;
    p.label ||= c.rsn;
    p.names.push({ name: c.rsn, kind: 'character' }, ...pastNames(c.previousRsns).map((name) => ({ name, kind: 'past' as const })));
  }
  for (const l of logins) {
    const p = by.get(l.playerId!);
    if (!p) continue;
    p.hasLogin = true;
    for (const name of [l.displayName, l.discordUsername]) if (name) p.names.push({ name, kind: 'discord' });
  }
  for (const p of by.values()) p.label ||= `Person #${p.playerId}`;
  return maybeSamePeople([...by.values()]);
}
