'use client';

import { useEffect, useMemo, useState } from 'react';
import { avatarUrl } from '@/lib/discord-oauth';
import Input from '@/components/Input';
import { clanFetch } from '@/lib/clanFetch';
import { validRsn } from '@/lib/rsnRules';

export interface PickableMember {
  id: number;
  rsn: string;
  /** A guest's seat (api/admin/clan/active-members): hidden unless the Guests filter is on. */
  isGuest?: boolean;
  rank: string | null;
  isPrimary: boolean;
  verifiedAt: string | null;
  verificationMethod: string | null;
  // On the plugin (live overlay available). False = tracked via hiscores only.
  hasPlugin?: boolean;
  provisional: boolean;
  lastSeenInClan: string | null;
  user: {
    id: number;
    displayName: string | null;
    discordId: string | null;
    discordUsername: string | null;
    discordAvatar: string | null;
  } | null;
  enrolledPlayerId: number | null;
  // The team the enrolled player sits on (null = in the draft pool, not yet on a team).
  enrolledTeamId: number | null;
}

interface CommonProps {
  eventId?: number;
  /**
   * The team being filled, when there is one.
   *
   * On a co-hosted board a visiting clan's team carries its own clan, and its roster is the one to
   * pick from — not the host's. Without this the picker always asked the clan in the URL, so filling
   * a co-host's team offered the wrong clan's members and usually none at all.
   */
  teamId?: number;
  // When true, Discord-linked members get prioritized at the top and grey-out hint for unlinked.
  preferLinked?: boolean;
  emptyState?: string;
  /**
   * Re-fetch the roster whenever this changes. The enrolled / on-a-team flags come from the server,
   * so a parent that enrols or places players while the picker stays mounted passes something that
   * moves with its player list (a signature of ids + teams) — otherwise the picker keeps offering
   * people as "in pool" who were just put on a team, or hides ones who were just removed.
   */
  refreshKey?: string | number;
  /**
   * Captain picking: user id -> the OTHER team in this event they already captain. Those rows are
   * greyed out — one person captains one team per event, and the API refuses a second with a 409.
   */
  captainsElsewhere?: ReadonlyMap<number, string>;
}

interface SingleProps extends CommonProps {
  mode: 'single';
  value: number | null;
  // Second arg is the picked member object (or null on clear) — convenience for consumers
  // that need fields beyond the id (e.g. team captain assignment needs `user.id`).
  onChange: (memberId: number | null, member: PickableMember | null) => void;
  // When true, reject members without a linked Discord user (captain seats need this).
  requireDiscordUser?: boolean;
  // Tooltip shown on rows disabled by requireDiscordUser. Defaults to the captain-seat
  // wording, the original consumer of this flag.
  requireDiscordUserHint?: string;
}

interface MultiProps extends CommonProps {
  mode: 'multi';
  value: number[];
  onChange: (memberIds: number[], members: PickableMember[]) => void;
  disableEnrolled?: boolean; // grey out members already enrolled in this event
  /**
   * Offer the searched name itself, for someone who is not on the roster. One box does both, and
   * adding by name is its own press: a second box beside the search got half-typed searches ("Dre",
   * looking for Drenvox) added as new players.
   */
  onAddName?: (name: string) => void;
}

type Props = SingleProps | MultiProps;

// Picker that surfaces the active clan roster (sourced from `clan_members` joined with
// `users`). Replaces the legacy "type an RSN" textareas — admins now pick from the live
// synced roster, and the player/captain link is keyed on `clan_member_id`.
//
// Single mode: emits a single id (or null when cleared). Used for team captain.
// Multi mode: emits an array of ids. Used for player pool / participant selection.
export default function ClanMemberPicker(props: Props) {
  const [members, setMembers] = useState<PickableMember[] | null>(null);
  const [search, setSearch] = useState('');
  // Members by default: a clan's roster view also holds every guest let in, which made the list
  // read as "the whole platform". Guests and a plugin-only view are one tap away.
  const [showGuests, setShowGuests] = useState(false);
  const [pluginOnly, setPluginOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams();
    if (props.eventId) params.set('eventId', String(props.eventId));
    if (props.teamId) params.set('teamId', String(props.teamId));
    const qs = params.toString();
    // clanFetch, not fetch. A bare path reaches the route with NO clan, which does not error — it
    // answers about a different clan, or none. This picker had been asking that way since it was
    // written, which on the apex is exactly the "roster is empty" the co-host case complained of.
    clanFetch(`/api/admin/clan/active-members${qs ? `?${qs}` : ''}`)
      .then(async (r) => {
        if (!r.ok) throw new Error('Failed to load roster');
        return r.json();
      })
      .then(setMembers)
      .catch((e) => {
        setError(e instanceof Error ? e.message : 'Network error');
        setMembers([]);
      });
  }, [props.eventId, props.teamId, props.refreshKey]);

  const offersName = props.mode === 'multi' && !!props.onAddName;
  const filtered = useMemo(() => {
    if (!members) return [];
    const q = search.trim().toLowerCase();
    // Someone already here under exactly this name shows whatever the filters say, or adding by name
    // would look like the only way to reach them.
    let list = members.filter((m) => (offersName && !!q && m.rsn.toLowerCase() === q) || (showGuests || !m.isGuest) && (!pluginOnly || m.hasPlugin));
    if (q) {
      list = list.filter((m) => {
        const haystack = `${m.rsn} ${m.user?.displayName ?? ''} ${m.user?.discordUsername ?? ''}`.toLowerCase();
        return haystack.includes(q);
      });
    }
    if (props.preferLinked) {
      list = [...list].sort((a, b) => {
        const al = a.user?.discordId ? 0 : 1;
        const bl = b.user?.discordId ? 0 : 1;
        if (al !== bl) return al - bl;
        return a.rsn.localeCompare(b.rsn);
      });
    }
    return list;
  }, [members, search, props.preferLinked, showGuests, pluginOnly, offersName]);

  if (members === null) {
    return <div className="text-sm text-text-muted py-3 text-center">Loading roster…</div>;
  }

  if (members.length === 0 && !offersName) {
    return (
      <div className="text-sm text-text-muted text-center py-6 border border-dashed border-card-border rounded-lg">
        {props.emptyState ??
          (props.teamId
            ? // A co-host's team asks THAT clan's roster, and the reader may well have no standing
              // there — telling them to run a sync they cannot run is worse than saying nothing.
              'No members to pick from. A visiting clan fills its own team, and its roster is only ' +
              'offered here to its own staff.'
            : 'No active clan members. Run a clan-sync from the plugin to populate the roster.')}
      </div>
    );
  }

  function isSelected(id: number) {
    if (props.mode === 'single') return props.value === id;
    return props.value.includes(id);
  }

  function toggle(id: number) {
    const member = members?.find((m) => m.id === id) ?? null;
    if (props.mode === 'single') {
      if (member?.user && props.captainsElsewhere?.has(member.user.id)) return;
      if (props.requireDiscordUser && member && !member.user?.discordId) {
        // Captain seats are claimed via Discord login, so picking an unlinked member
        // would leave the seat unclaimable. UI flags those rows; this is the safety net.
        return;
      }
      const willClear = props.value === id;
      props.onChange(willClear ? null : id, willClear ? null : member);
    } else {
      const isAdding = !props.value.includes(id);
      const nextIds = isAdding ? [...props.value, id] : props.value.filter((v) => v !== id);
      const nextMembers = members
        ? nextIds.map((mid) => members.find((m) => m.id === mid)).filter((m): m is PickableMember => Boolean(m))
        : [];
      props.onChange(nextIds, nextMembers);
    }
  }

  // The searched text as a name to add: only a possible in-game name that nobody here already has.
  const typed = offersName ? validRsn(search) : null;
  const newName = typed && !members.some((m) => m.rsn.toLowerCase() === typed.toLowerCase()) ? typed : null;
  const addNewName = () => {
    if (!newName || props.mode !== 'multi') return;
    props.onAddName?.(newName);
    setSearch('');
  };

  const selectedCount = props.mode === 'multi' ? props.value.length : props.value != null ? 1 : 0;

  return (
    <div>
      {error && (
        <div className="text-red-400 text-sm mb-2 border border-red-500/30 bg-red-500/10 rounded px-3 py-2">
          {error}
        </div>
      )}
      {/* Phones: the search box takes its own line; beside the chips it shrank to "Search by". */}
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <Input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by RSN, Discord name…"
          className="flex-1 max-sm:basis-full bg-brown-light border border-card-border rounded-md px-3 py-2 text-sm focus:outline-none focus:border-gold"
        />
        <button
          type="button"
          aria-pressed={pluginOnly}
          onClick={() => setPluginOnly((v) => !v)}
          className={`shrink-0 rounded-full border px-2.5 py-1 text-xs ${pluginOnly ? 'border-gold/60 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:text-foreground'}`}
        >
          Plugin only
        </button>
        {members.some((m) => m.isGuest) && (
          <button
            type="button"
            aria-pressed={showGuests}
            onClick={() => setShowGuests((v) => !v)}
            className={`shrink-0 rounded-full border px-2.5 py-1 text-xs ${showGuests ? 'border-gold/60 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:text-foreground'}`}
          >
            Guests ({members.filter((m) => m.isGuest).length})
          </button>
        )}
        <span className="text-xs text-text-muted shrink-0">
          {selectedCount > 0
            ? `${selectedCount} selected`
            : `${filtered.length}/${members.length}`}
        </span>
      </div>
      <ul className="border border-card-border rounded-lg bg-brown-dark/40 max-h-72 overflow-y-auto divide-y divide-card-border">
        {filtered.length === 0 ? (
          <li className="px-3 py-3 text-sm text-text-muted text-center">{newName ? `Nobody on the roster matches “${newName}”.` : members.length === 0 ? 'Nobody on the roster yet. Type a name to add someone.' : 'No matches.'}</li>
        ) : (
          filtered.map((m) => {
            const selected = isSelected(m.id);
            // Already ON a team vs. sitting in the draft pool (a player row, but no team yet).
            const onTeam = m.enrolledPlayerId != null && m.enrolledTeamId != null;
            const inPool = m.enrolledPlayerId != null && m.enrolledTeamId == null;
            // Only block members already on a team (avoids duplicate placement). Pool members stay
            // selectable so an admin can assign them to a team — the API assigns their existing row.
            const enrolled = props.mode === 'multi' && props.disableEnrolled && onTeam;
            const linked = Boolean(m.user?.discordId);
            const requiresLink = props.mode === 'single' && props.requireDiscordUser && !linked;
            const captainOf = (m.user && props.captainsElsewhere?.get(m.user.id)) || null;
            const disabled = enrolled || requiresLink || captainOf != null;
            const avatar = m.user?.discordId ? avatarUrl(m.user.discordId, m.user.discordAvatar) : null;
            const disabledReason = enrolled
              ? 'Already on a team in this event'
              : captainOf
                ? `Already captains ${captainOf} in this event`
                : requiresLink
                ? (props.mode === 'single' && props.requireDiscordUserHint) ||
                  'No Discord login linked — captain access needs a Discord-linked user'
                : '';
            return (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => !disabled && toggle(m.id)}
                  disabled={disabled}
                  className={`w-full flex items-center gap-3 px-3 py-2 text-left transition-colors ${
                    selected
                      ? 'bg-gold/10'
                      : disabled
                        ? 'opacity-50 cursor-not-allowed'
                        : 'hover:bg-brown-light'
                  }`}
                  title={disabledReason}
                >
                  <span
                    className={`w-4 h-4 rounded border ${
                      selected
                        ? 'bg-gold border-gold'
                        : 'border-card-border'
                    } flex items-center justify-center shrink-0`}
                  >
                    {selected && <span className="text-brown-dark text-[10px] font-bold">✓</span>}
                  </span>
                  {avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={avatar} alt="" width={24} height={24} className="rounded-full shrink-0" />
                  ) : (
                    <span className="w-6 h-6 rounded-full bg-gold/20 text-gold text-xs flex items-center justify-center font-semibold shrink-0">
                      {m.rsn.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium truncate flex items-center gap-1.5">
                      {m.rsn}
                      {m.provisional && (
                        <span
                          className="text-[9px] uppercase tracking-wide bg-yellow-500/20 text-yellow-400 px-1 py-0.5 rounded"
                          title="Linked through the plugin but not confirmed by staff yet"
                        >
                          unconfirmed
                        </span>
                      )}
                      {!linked && (
                        <span
                          className="text-[9px] uppercase tracking-wide bg-text-muted/15 text-text-muted px-1 py-0.5 rounded"
                          title="Hasn't signed in to Anvil with Discord yet. They still play and count; they just can't log in to the site as this character."
                        >
                          not signed in
                        </span>
                      )}
                      {m.isPrimary && (
                        <span
                          className="text-[9px] uppercase tracking-wide bg-gold/20 text-gold px-1 py-0.5 rounded"
                          title="This person's primary (main) account"
                        >
                          main
                        </span>
                      )}
                      {m.hasPlugin ? (
                        <span
                          className="text-[9px] uppercase tracking-wide bg-accent-green/15 text-accent-green-light px-1 py-0.5 rounded"
                          title="Runs the Anvil plugin — drops, kills and progress count live"
                        >
                          ✦ plugin
                        </span>
                      ) : (
                        <span
                          className="text-[9px] uppercase tracking-wide bg-text-muted/15 text-text-muted px-1 py-0.5 rounded"
                          title="Not running the Anvil plugin — XP and boss kills still count from the hiscores, drops need a screenshot"
                        >
                          no plugin
                        </span>
                      )}
                    </div>
                    {m.user && (
                      <div className="text-xs text-text-muted truncate">
                        {m.user.displayName}
                        {m.user.discordUsername && ` · @${m.user.discordUsername}`}
                      </div>
                    )}
                  </div>
                  {onTeam && props.mode === 'multi' && props.disableEnrolled && (
                    <span className="text-[10px] text-text-muted shrink-0">on a team</span>
                  )}
                  {inPool && props.mode === 'multi' && props.disableEnrolled && (
                    <span className="text-[10px] text-accent-green-light shrink-0" title="Already in the pool — select to put them on this team">
                      in pool
                    </span>
                  )}
                  {captainOf ? (
                    <span className="text-[10px] text-text-muted shrink-0">captains another team</span>
                  ) : requiresLink ? (
                    <span className="text-[10px] text-text-muted shrink-0">can&apos;t captain yet</span>
                  ) : null}
                </button>
              </li>
            );
          })
        )}
      </ul>
      {newName && (
        <button
          type="button"
          onClick={addNewName}
          className="mt-2 flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-dashed border-card-border px-3 py-2 text-left text-sm hover:border-gold/40 hover:text-gold"
        >
          <span>+ Add “{newName}” as a new guest</span>
          <span className="text-xs text-text-muted">Only for someone who isn&rsquo;t on the roster. Use their full character name.</span>
        </button>
      )}
    </div>
  );
}
