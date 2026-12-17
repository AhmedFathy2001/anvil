'use client';

import { useEffect, useState } from 'react';

import { clanFetch } from '@/lib/clanFetch';
import Checkbox from '@/components/Checkbox';
import Radio from '@/components/Radio';
import EventOnlyGuests from './EventOnlyGuests';

interface Policy {
  visibility: 'public' | 'members';
  guestPolicy: 'approval' | 'open' | 'closed';
  listed: boolean;
  outsiders: 'event' | 'guest';
  leavers: 'ask' | 'guest' | 'remove';
}

/**
 * The Guests tab. Members come from the in-game clan list and nowhere else, so this is everyone
 * else: who may be a guest, what happens to people from outside who play one event, what happens to
 * people who leave in game, and who can see the clan (lib/guestRules).
 *
 * It began as three decisions about who can reach this clan, in one place.
 *
 * They already existed — as a column, a default and code that read them — with no way to change any
 * of them. A setting nobody can set is worse than one that does not exist: the behaviour is real,
 * somebody eventually notices it, and there is nowhere to go.
 *
 * Written as choices with their consequences spelled out, not as switches. "Members only" and
 * "Closed" are the two that make a clan quieter, and somebody picking them should know what stops
 * working before they find out from a confused member.
 */
export default function PolicyClient() {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    clanFetch('/api/admin/clan/policy')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Could not load'))))
      .then(setPolicy)
      .catch((e: Error) => setError(e.message));
  }, []);

  async function save(patch: Partial<Policy>) {
    if (!policy) return;
    const next = { ...policy, ...patch };
    setPolicy(next);
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await clanFetch('/api/admin/clan/policy', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? 'Could not save');
      }
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (error && !policy) {
    return <p className="rounded-xl border border-accent-red/40 bg-accent-red/10 p-4 text-sm">{error}</p>;
  }
  if (!policy) {
    return <p className="text-sm text-text-muted">Loading…</p>;
  }

  return (
    <div className="flex flex-col gap-8">
      <Group
        id="access-guests"
        title="Who can be a guest"
        lede="Members come from your in-game clan list. Guests are everyone else who plays with the clan: friends, regulars, people from other clans."
      >
        <Choice
          name="guestPolicy"
          value={policy.guestPolicy}
          onChange={(v) => save({ guestPolicy: v as Policy['guestPolicy'] })}
          options={[
            { value: 'open', label: 'Anyone', hint: 'Turning up is enough. Good for an open clan, noisy otherwise.' },
            {
              value: 'approval',
              label: 'Ask first',
              hint: 'Requests show under “Asking to join” at the top of the Roster tab, and nobody plays until you say yes.',
            },
            {
              value: 'closed',
              label: 'Nobody',
              hint: 'Only your own members play. People from outside can’t enter your events or ask to.',
            },
          ]}
        />
      </Group>

      <Group
        id="access-outsiders"
        title="Outsiders in your events"
        lede="Somebody from outside who plays one of your events. Their results stay on the event and their own profile either way."
      >
        <Choice
          name="outsiders"
          value={policy.outsiders}
          onChange={(v) => save({ outsiders: v as Policy['outsiders'] })}
          options={[
            {
              value: 'event',
              label: 'Just that event',
              hint: 'They play it, and they’re gone from the clan when it ends. They show under Event players, where Make guest keeps one.',
            },
            {
              value: 'guest',
              label: 'Keep them as guests',
              hint: 'Everyone who plays one of your events stays on as a guest until you end it.',
            },
          ]}
        />
      </Group>

      <Group
        id="access-leavers"
        title="When someone leaves the clan in game"
        lede="The game doesn’t tell Anvil whether they left or were kicked, so you choose. Rejoining in game always makes them a member again."
      >
        <Choice
          name="leavers"
          value={policy.leavers}
          onChange={(v) => save({ leavers: v as Policy['leavers'] })}
          options={[
            {
              value: 'ask',
              label: 'Ask us each time',
              hint: 'They wait under Left in game on Needs review. Kicked? Remove. Left on good terms? Keep as guest.',
            },
            { value: 'guest', label: 'Keep them as a guest', hint: 'Their stats and history stay. They lose member-only things.' },
            { value: 'remove', label: 'Remove them', hint: 'Off the clan on Anvil too. Playing with the plugin later doesn’t bring them back.' },
          ]}
        />
      </Group>

      <Group
        id="access-visibility"
        title="Who can see this clan"
        lede="Boards, roster and records. Most clans paste the board link into Discord, so this is public by default."
      >
        <Choice
          name="visibility"
          value={policy.visibility}
          onChange={(v) => save({ visibility: v as Policy['visibility'] })}
          options={[
            {
              value: 'public',
              label: 'Anyone',
              hint: 'A link to a board works for whoever you send it to, signed in or not.',
            },
            {
              value: 'members',
              label: 'Members only',
              hint: 'Everyone else gets the clan’s card and an invitation to apply. Your own members and staff are unaffected.',
            },
          ]}
        />
      </Group>

      <Group
        id="access-listing"
        title="Listing"
        lede="Whether this clan appears where people go looking for one."
      >
        <Checkbox
          className="rounded-xl border border-card-border bg-card-bg p-4 transition-colors hover:border-gold/40"
          checked={policy.listed}
          onChange={(listed) => save({ listed })}
          labelClassName="block text-[14.5px] font-medium"
          label="List in the Clan Hall"
          description={
            <span className="mt-0.5 block text-[13px] text-text-muted">
              The public list of clans on Anvil. Leaving it off doesn&apos;t make your clan private — links you
              share still work if the setting above allows it.
            </span>
          }
        />
      </Group>

      <EventOnlyGuests />

      <div className="flex h-5 items-center gap-3 text-[13px]">
        {saving && <span className="text-text-muted">Saving…</span>}
        {!saving && saved && <span className="text-accent-green-light">Saved</span>}
        {error && <span className="text-accent-red">{error}</span>}
      </div>
    </div>
  );
}

function Group({
  id,
  title,
  lede,
  children,
}: {
  id?: string;
  title: string;
  lede: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24">
      <div className="mb-1.5 flex items-center gap-2.5">
        <span className="molten h-5 w-1 shrink-0 rounded-sm" />
        <h2 className="text-[16.5px] font-semibold">{title}</h2>
      </div>
      <p className="mb-3.5 ml-4 max-w-[62ch] text-[13.5px] text-text-muted">{lede}</p>
      {children}
    </section>
  );
}

function Choice({
  name,
  value,
  onChange,
  options,
}: {
  name: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string; hint: string }[];
}) {
  return (
    <div className="flex flex-col gap-2">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <label
            key={o.value}
            className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
              active ? 'border-gold/50 bg-gold/[0.06]' : 'border-card-border bg-card-bg hover:border-gold/30'
            }`}
          >
            <Radio
              name={name}
              checked={active}
              onChange={() => onChange(o.value)}
              className="mt-0.5"
            />
            <span>
              <span className={`block text-[14.5px] font-medium ${active ? 'text-gold' : ''}`}>
                {o.label}
              </span>
              <span className="mt-0.5 block text-[13px] text-text-muted">{o.hint}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}
