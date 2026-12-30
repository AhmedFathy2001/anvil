'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import Checkbox from '@/components/Checkbox';
import ClanLink from '@/components/ClanLink';
import TeamPlacementFields from '@/components/TeamPlacementFields';
import { clanFetch } from '@/lib/clanFetch';
import { DEFAULT_AUTO_TEAM_COUNT, type TeamPlacement } from '@/lib/teamPlacement';
import SettingsCard from './SettingsCard';
import { useSaveBar } from './SaveBar';

/**
 * How teams are made, as the Team step of joining (lib/joinFlow). The same fields and PATCH as the
 * Teams page and the Sign-ups card. Fixed once the board starts or a draft is running: changing it
 * then would move people mid-game.
 */
export default function TeamsMadePanel({
  eventId,
  initial,
  perClan,
  lockedWhy,
  anchored = false,
  limited = false,
}: {
  eventId: number;
  initial: { placement: TeamPlacement; teamCount: number | null; teamCap: number | null; teamChoice: boolean };
  /** Clan against clan: their clan is their team, nothing to choose. */
  perClan: boolean;
  /** Why it can't change right now, or null when it can. */
  lockedWhy: string | null;
  /** Whatever draws it already carries #placement (settings/OneLineSetting). */
  anchored?: boolean;
  /** The viewer has this event's settings, not its Players & teams or co-hosts. */
  limited?: boolean;
}) {
  const router = useRouter();
  const start = { placement: initial.placement, teamCount: initial.teamCount ?? DEFAULT_AUTO_TEAM_COUNT, teamCap: initial.teamCap ?? 0, teamChoice: initial.teamChoice };
  const [v, setV] = useState(start);
  // Asking for a team at sign-up was on the Sign-ups page's card only. It stays editable while the
  // placement is locked, as it was there: it changes the form, not anyone already on a team.
  const choiceOffered = perClan || v.placement === 'draft';
  const [saved, setSaved] = useState(JSON.stringify(start));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = JSON.stringify(v) !== saved;

  async function save(): Promise<boolean> {
    setBusy(true);
    setNote(null);
    const res = await clanFetch(`/api/events/${eventId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        // Only what may change: a locked placement is not resent, and the rules blob is merged
        // (lib/eventRules) only when the switch moved, so other tabs' rules are never overwritten.
        ...(perClan || lockedWhy
          ? {}
          : {
              teamPlacement: v.placement,
              ...(v.placement === 'auto' ? { teamCount: v.teamCount } : {}),
              ...(v.placement === 'pick' ? { teamCap: v.teamCap > 0 ? v.teamCap : null } : {}),
            }),
        ...(v.teamChoice !== JSON.parse(saved).teamChoice ? { rules: { teamChoice: v.teamChoice } } : {}),
      }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) {
      setNote({ ok: false, text: data.error || 'Couldn’t save.' });
      return false;
    }
    setSaved(JSON.stringify(v));
    setNote({ ok: true, text: 'Saved.' });
    router.refresh();
    return true;
  }

  const inBar = useSaveBar('placement', 'How teams are made', dirty, save, () => {
    setV(JSON.parse(saved));
    setNote(null);
  });

  return (
    <SettingsCard
      id={anchored ? undefined : 'placement'}
      title="How teams are made"
      description="Where each player lands once they are in. Captains, moving people and the draft itself are on Players & teams."
      aside={limited ? undefined :
        <ClanLink href={`/admin/events/${eventId}/players`} className="text-[12.5px] text-gold hover:underline">
          Open Players & teams
        </ClanLink>
      }
    >
      {perClan ? (
        <p className="text-sm text-text-muted">
          Clan against clan: each player’s clan is their team.{' '}
          {!limited && (
            <ClanLink href={`/admin/events/${eventId}/settings#cohosts`} className="text-gold hover:underline">
              Change it with the co-hosts
            </ClanLink>
          )}
        </p>
      ) : (
        <>
          {lockedWhy && <p className="mb-3 text-[12.5px] text-text-muted">{lockedWhy}</p>}
          <fieldset disabled={!!lockedWhy || busy} className="disabled:opacity-60">
            <TeamPlacementFields
              placement={v.placement}
              onPlacementChange={(placement) => setV({ ...v, placement })}
              teamCount={v.teamCount}
              onTeamCountChange={(teamCount) => setV({ ...v, teamCount })}
              teamCap={v.teamCap}
              onTeamCapChange={(teamCap) => setV({ ...v, teamCap })}
            />
          </fieldset>
        </>
      )}
      {choiceOffered && (
        <Checkbox
          checked={v.teamChoice}
          onChange={(teamChoice) => setV({ ...v, teamChoice })}
          className="mt-4 rounded-lg border border-card-border bg-brown-dark/40 px-4 py-3"
          label="Players ask for a team when they sign up"
          description="For teams that already exist and aren’t drafted. Each applicant names the team they’re joining, and approving them puts them on it."
        />
      )}
          <div className="mt-4 flex items-center gap-3">
            <button
              type="button"
              hidden={inBar}
              onClick={() => void save()}
              disabled={busy || !dirty}
              className="rounded-lg bg-gold px-4 py-1.5 text-[13px] font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
            {note && <span className={`text-[12.5px] ${note.ok ? 'text-accent-green-light' : 'text-accent-red'}`}>{note.text}</span>}
          </div>
    </SettingsCard>
  );
}
