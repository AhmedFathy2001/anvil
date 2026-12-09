import type { ReactNode } from 'react';

import ClanLink from '@/components/ClanLink';
import type { LockerConnection, LockerLiveEvent, LockerLiveWeekly, LockerSignup } from '@/lib/profileLocker';
import TimeLeft from './TimeLeft';

/**
 * What only the owner sees, under their characters in the hero: is the plugin talking to us, and
 * what is running for them right now (their boards, weeklies, open sign-ups), one pill each. Things
 * waiting on them in settings follow as one line each.
 */
export default function OwnerStrip({
  connection,
  events,
  weeklies,
  signups,
  notices,
  nowMs,
}: {
  connection: LockerConnection;
  events: LockerLiveEvent[];
  weeklies: LockerLiveWeekly[];
  signups: LockerSignup[];
  notices: { key: string; href: string; text: ReactNode; action: string }[];
  /** The request's clock, read once on the server. */
  nowMs: number;
}) {
  const pill = 'inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-1 text-xs transition-colors';
  return (
    <div className="mt-3 border-t border-white/10 pt-3">
      <div className="flex flex-wrap items-center gap-2">
        {connection.connected ? (
          <span className={`${pill} border-accent-green/30 bg-accent-green/10 text-accent-green-light`}>
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent-green-light" />
            Plugin connected
            {connection.lastPingAt && (
              <span className="text-text-muted">
                last ping {ago(connection.lastPingAt, nowMs)}
                {connection.lastPingRsn ? ` from ${connection.lastPingRsn}` : ''}
              </span>
            )}
          </span>
        ) : (
          <ClanLink href="/settings/plugin" className={`${pill} border-gold/40 bg-gold/10 text-gold hover:border-gold`}>
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-gold" />
            Plugin not connected, set it up
          </ClanLink>
        )}

        {events.map((e) => (
          <ClanLink key={`e${e.eventId}`} href={`/events/${e.eventId}`} className={`${pill} border-orange-400/35 bg-orange-400/10 text-foreground hover:border-orange-400/70`}>
            {e.team && <span aria-hidden className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: e.team.color }} />}
            <span className="truncate font-semibold">{e.name}</span>
            {e.status === 'live' && e.rank && (
              <span className="text-text-muted">
                #{e.rank} of {e.teamsTotal}
              </span>
            )}
            {e.status === 'upcoming' ? (
              <TimeLeft until={e.startDate} prefix="starts in" suffix="" className="font-mono text-text-muted" />
            ) : (
              <TimeLeft until={e.endDate} className="font-mono font-bold text-orange-400" />
            )}
          </ClanLink>
        ))}

        {weeklies.map((w) => (
          <ClanLink key={`w${w.id}`} href={`/weekly/${w.id}`} className={`${pill} border-gold/30 bg-gold/[0.07] text-foreground hover:border-gold/60`}>
            <span className="truncate font-semibold">{w.title}</span>
            <span className="text-text-muted">{w.rank ? `#${w.rank} of ${w.entrants}` : 'entered'}</span>
          </ClanLink>
        ))}

        {signups.map((s) => (
          <ClanLink key={`s${s.eventId}`} href={`/events/${s.eventId}`} className={`${pill} border-sky-400/30 bg-sky-400/10 text-foreground hover:border-sky-400/60`}>
            <span className="truncate font-semibold">{s.name}</span>
            <span className="text-text-muted">{s.myStatus ? 'signed up' : 'sign-ups open'}</span>
          </ClanLink>
        ))}
      </div>

      {notices.length > 0 && (
        <div className="mt-2.5 grid gap-1.5">
          {notices.map((n) => (
            <ClanLink
              key={n.key}
              href={n.href}
              className="flex items-center gap-2 rounded-lg border border-gold/35 bg-gold/[0.06] px-3 py-2 text-[13px] hover:border-gold/60"
            >
              <span>{n.text}</span>
              <span className="ml-auto shrink-0 text-gold">{n.action}</span>
            </ClanLink>
          ))}
        </div>
      )}
    </div>
  );
}

function ago(iso: string, nowMs: number): string {
  const ms = nowMs - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 60_000) return 'just now';
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
