import { listVoiceReports } from '@/lib/voice/voiceStore';
import { VOICE_REPORT_LABELS, TRACK_LABELS, isVoiceKind, type VoiceReportReason } from '@/lib/voice/voiceRules';

import VoiceReportActions from './VoiceReportActions';

export const dynamic = 'force-dynamic';

const reason = (r: string) => VOICE_REPORT_LABELS[r as VoiceReportReason] ?? r;

/**
 * What viewers reported hearing on a replay's voice or a live stream's voice (lib/voice). Staff can
 * listen to the reported stretch, mute or delete the track, or turn the streamer's live voice off.
 * Gated by the /staff layout (support may read; the actions need staff).
 */
export default async function StaffVoiceReportsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const open = (await searchParams).view !== 'done';
  const rows = await listVoiceReports(open);
  return (
    <div>
      <header className="mb-6">
        <h1 className="display text-2xl font-semibold text-gold">Voice reports</h1>
        <p className="mt-1 max-w-[70ch] text-sm text-text-muted">
          What viewers reported hearing in a streamer&rsquo;s mic or PC audio, on a replay or live. Muting a track hides it from everyone but staff; deleting it removes it for good. Turning
          someone&rsquo;s live voice off stops it on any stream at once, until it is turned back on here.
        </p>
      </header>
      <nav className="mb-5 flex gap-2 text-sm">
        <a href={/* clan-prefix: platform -- the staff surface is on the apex */ '/staff/voice-reports'} className={`rounded-lg border px-3 py-1.5 ${open ? 'border-gold/40 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:text-gold'}`}>
          Open
        </a>
        <a href={/* clan-prefix: platform -- the staff surface is on the apex */ '/staff/voice-reports?view=done'} className={`rounded-lg border px-3 py-1.5 ${!open ? 'border-gold/40 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:text-gold'}`}>
          Handled
        </a>
      </nav>
      {rows.length === 0 ? (
        <div className="rounded-xl border border-card-border bg-card-bg p-8 text-center text-sm text-text-muted">{open ? 'No open voice reports.' : 'Nothing handled yet.'}</div>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id} className="rounded-xl border border-card-border bg-card-bg p-4 text-sm" data-testid="voice-report">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-semibold">{reason(r.reason)}</span>
                <span className="text-text-muted">{isVoiceKind(r.kind) ? TRACK_LABELS[r.kind] : r.kind}</span>
                <span className="text-xs text-text-muted">{r.trackId ? `Track ${r.trackId}` : r.streamId ? `Live stream ${r.streamId}` : 'Track gone'}</span>
                <span className="text-xs text-text-dim">Owner {r.ownerId ?? 'gone'}, reported by {r.reporterId ?? 'a deleted account'}</span>
                <span className="ml-auto text-xs text-text-dim">{r.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC</span>
              </div>
              {r.note && <p className="mt-2 whitespace-pre-wrap text-text-muted">{r.note}</p>}
              {r.trackId && (
                <audio controls preload="none" className="mt-3 h-8 w-full max-w-md" src={/* clan-prefix: platform -- the staff surface is on the apex */ `/api/staff/voice-reports/${r.id}/audio`} />
              )}
              {r.outcome ? (
                <>
                  <p className="mt-2 text-xs text-text-muted">Handled: {r.outcome}.</p>
                  {r.outcome === 'blocked' && <VoiceReportActions id={r.id} track={false} owner={false} unblock />}
                </>
              ) : (
                <VoiceReportActions id={r.id} track={r.trackId != null} owner={r.ownerId != null} />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
