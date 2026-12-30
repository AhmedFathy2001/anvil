'use client';

import { useState } from 'react';

import ClanLink from '@/components/ClanLink';
import { clanFetch } from '@/lib/clanFetch';
import type { ClanTeams } from '@/lib/perClanTeams';
import { useClanHref } from '@/lib/useClanPath';
import { SettingRow, Switch } from '../settings/controls';

/**
 * Each clan's team on a co-hosted event: whether players go onto their own clan's team by themselves,
 * and the link to send each clan. The switch is a draft until the panel around it is saved.
 */
export default function ClanTeamsRows({
  eventId,
  teams,
  on,
  onChange,
  onLinked,
}: {
  eventId: number;
  teams: ClanTeams;
  on: boolean;
  onChange: (on: boolean) => void;
  onLinked: () => Promise<void>;
}) {
  const clanHref = useClanHref();
  const [busy, setBusy] = useState<number | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const [shown, setShown] = useState<{ clanId: number; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function copy(clanId: number, path: string) {
    const url = `${window.location.origin}${clanHref(path)}`;
    try {
      await navigator.clipboard.writeText(url);
      setShown(null);
      setCopied(clanId);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setShown({ clanId, url }); // the browser said no: show it to copy by hand
    }
  }

  async function make(clanId: number) {
    setBusy(clanId);
    setError(null);
    const res = await clanFetch(`/api/events/${eventId}/co-hosts/team-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clanId }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => null) : null;
    setBusy(null);
    if (!res?.ok || !data?.url) {
      setError(data?.error ?? 'Could not make the link');
      return;
    }
    await copy(clanId, data.url);
    await onLinked();
  }

  return (
    <>
      <SettingRow
        title="Players go on their own clan’s team"
        hint={
          teams.lockedWhy ??
          (on
            ? 'Once someone is let in, they join their clan’s team. Anyone whose clan isn’t running this waits for you to place them.'
            : 'Off: everyone lands wherever “How teams are made” says, whatever clan they’re in.')
        }
      >
        <Switch on={on} onChange={onChange} label="Players go on their own clan’s team" disabled={!!teams.lockedWhy} />
      </SettingRow>
      <div className="border-t border-card-border px-5 py-4">
        <div className="text-[13px] font-semibold">Team links</div>
        <p className="mb-2 mt-0.5 text-[12px] text-text-muted">
          Send each clan its own link. Whoever opens it signs up straight onto that team, without waiting for your OK.
        </p>
        <ul className="divide-y divide-card-border/60">
          {teams.clans.map((c) => (
            <li key={c.clanId} className="py-2">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{c.name}</div>
                  <div className="text-[11.5px] text-text-muted">
                    {c.teamId == null ? (
                      'No team yet'
                    ) : (
                      <ClanLink href={`/admin/events/${eventId}/teams/${c.teamId}`} className="hover:text-gold hover:underline">
                        {c.players === 1 ? '1 player' : `${c.players} players`}
                      </ClanLink>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => void (c.link ? copy(c.clanId, c.link) : make(c.clanId))}
                  className="shrink-0 rounded-lg border border-card-border px-3 py-1.5 text-[12.5px] transition-colors hover:border-gold/40 hover:text-gold disabled:opacity-50"
                >
                  {busy === c.clanId ? 'Making…' : copied === c.clanId ? 'Copied' : c.link ? 'Copy link' : c.teamId == null ? 'Make team and link' : 'Make link'}
                </button>
              </div>
              {shown?.clanId === c.clanId && <p className="mt-1.5 select-all break-all font-mono text-[11.5px] text-gold">{shown.url}</p>}
            </li>
          ))}
        </ul>
        {error && <p className="mt-2 text-[12.5px] text-accent-red">{error}</p>}
      </div>
    </>
  );
}
