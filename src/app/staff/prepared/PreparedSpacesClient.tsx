'use client';

import { useCallback, useEffect, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import Select from '@/components/Select';
import Textarea from '@/components/Textarea';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { suggestSlug } from '@/lib/creatorSpaces';
import { channelUrl, PLATFORM_LABELS, type HandoverPlatform } from '@/lib/spaceHandoverRules';
import type { HandoverView } from '@/lib/spaceHandovers';

const STATUS_TEXT: Record<string, string> = {
  open: 'Not claimed yet',
  pending: 'Waiting for you',
  claimed: 'Handed over',
  revoked: 'Called off',
};

const btn = 'px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50';
const goldBtn = `${btn} bg-gold text-brown-dark hover:bg-yellow-500`;
const plainBtn = `${btn} border border-card-border text-text-muted hover:text-foreground`;

export default function PreparedSpacesClient({ canWrite }: { canWrite: boolean }) {
  const [rows, setRows] = useState<HandoverView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<Record<number, string>>({});
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [platform, setPlatform] = useState<'' | HandoverPlatform>('twitch');
  const [channel, setChannel] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/staff/prepared');
    const data = await res.json().catch(() => null);
    if (res.ok && data) setRows(data.handovers);
    else setError('Could not load prepared spaces.');
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create() {
    setBusy(true);
    setError(null);
    const res = await fetch('/api/staff/prepared', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, slug: slug || suggestSlug(name), platform: platform || null, channel, note }),
    });
    const data = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) { setError(data?.error ?? 'Could not make the space.'); return; }
    setName(''); setSlug(''); setSlugTouched(false); setChannel(''); setNote('');
    await load();
  }

  async function act(id: number, action: string) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/staff/prepared/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const data = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) { setError(data?.error ?? 'That did not work.'); return; }
    if (action === 'link' && data?.path) setLinks((l) => ({ ...l, [id]: `${window.location.origin}${data.path}` }));
    await load();
  }

  return (
    <div className="space-y-6">
      {error && <p className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}

      {canWrite && (
        <section className="space-y-3 rounded-xl border border-card-border bg-card-bg p-4">
          <h2 className="flex items-center gap-2 font-semibold text-foreground"><span className="h-5 w-1 rounded-full bg-gold" />New prepared space</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-text-muted">Space name
              <Input value={name} onChange={(e) => { setName(e.target.value); if (!slugTouched) setSlug(suggestSlug(e.target.value)); }} placeholder="e.g. Hardcore Worlds goals" />
            </label>
            <label className="text-xs text-text-muted">Address
              <Input value={slug} onChange={(e) => { setSlug(e.target.value); setSlugTouched(true); }} placeholder="hardcore-goals" />
            </label>
            <label className="text-xs text-text-muted">Their channel
              <Select
                value={platform}
                onChange={(v) => setPlatform(v as '' | HandoverPlatform)}
                ariaLabel="Platform"
                options={[
                  { value: 'twitch', label: 'Twitch' },
                  { value: 'kick', label: 'Kick' },
                  { value: 'youtube', label: 'YouTube' },
                  { value: '', label: 'No channel (approve by hand)' },
                ]}
              />
            </label>
            <label className="text-xs text-text-muted">Channel name or link
              <Input value={channel} disabled={!platform} onChange={(e) => setChannel(e.target.value)} placeholder={platform === 'youtube' ? 'Channel link (UC…) proves itself; an @handle needs your approve' : 'e.g. twitch.tv/name'} />
            </label>
          </div>
          <label className="block text-xs text-text-muted">Note for staff (who it is for, how you reached them)
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
          </label>
          <p className="text-xs text-text-muted">Name it after the board, not the person: it is public by link before they say yes.</p>
          <button type="button" className={goldBtn} disabled={busy || !name.trim()} onClick={create}>Make the space</button>
        </section>
      )}

      <section className="space-y-3">
        {rows == null ? (
          <p className="text-sm text-text-muted">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-text-muted">No prepared spaces yet.</p>
        ) : rows.map((h) => (
          <div key={h.id} className="space-y-2 rounded-xl border border-card-border bg-card-bg p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <ClanLink href={clanPathOf({ slug: h.clanSlug, kind: 'creator' })} className="font-semibold text-gold hover:underline">{h.clanName}</ClanLink>
                <span className="ml-2 text-xs text-text-muted">{STATUS_TEXT[h.status] ?? h.status}</span>
              </div>
              <div className="text-xs text-text-muted">
                {h.platform && h.channel
                  ? <a href={/* clan-prefix: platform — an external stream channel */ channelUrl(h.platform, h.channel)} target="_blank" rel="noreferrer" className="hover:underline">{PLATFORM_LABELS[h.platform]}: {h.channel}</a>
                  : 'No channel'}
                {h.preparedBy ? <span className="ml-2">Prepared by {h.preparedBy}</span> : null}
              </div>
            </div>
            {h.note && <p className="text-xs text-text-muted">{h.note}</p>}
            {h.claimant && (
              <p className="text-sm text-foreground">
                {h.status === 'claimed' ? 'Now owned by' : 'Asked for by'} <strong>{h.claimant.name}</strong>
                {h.claimant.discordUsername ? <span className="text-text-muted"> (Discord {h.claimant.discordUsername})</span> : null}
                <span className="block text-xs text-text-muted">
                  Verified links: {[
                    h.claimant.links.twitchLogin && `Twitch ${h.claimant.links.twitchLogin}`,
                    h.claimant.links.kickUsername && `Kick ${h.claimant.links.kickUsername}`,
                    h.claimant.links.youtubeChannelId && `YouTube ${h.claimant.links.youtubeChannelId}`,
                  ].filter(Boolean).join(', ') || 'none'}
                </span>
              </p>
            )}
            {links[h.id] && (
              <div className="rounded-lg border border-gold/40 bg-gold/10 p-2 text-xs">
                <p className="mb-1 text-foreground">Claim link (shown once, works {h.expiresAt ? `until ${h.expiresAt.slice(0, 10)}` : 'for 30 days'}):</p>
                <code className="break-all text-gold">{links[h.id]}</code>
                <button type="button" className={`${plainBtn} ml-2`} onClick={() => navigator.clipboard?.writeText(links[h.id])}>Copy</button>
              </div>
            )}
            {canWrite && (
              <div className="flex flex-wrap gap-2">
                {h.status === 'open' && <button type="button" className={goldBtn} disabled={busy} onClick={() => act(h.id, 'link')}>{h.hasLink ? 'New claim link' : 'Make claim link'}</button>}
                {h.status === 'pending' && <button type="button" className={goldBtn} disabled={busy} onClick={() => act(h.id, 'approve')}>Approve and hand over</button>}
                {h.status === 'pending' && <button type="button" className={plainBtn} disabled={busy} onClick={() => act(h.id, 'decline')}>Turn away</button>}
                {(h.status === 'open' || h.status === 'pending') && <button type="button" className={plainBtn} disabled={busy} onClick={() => act(h.id, 'revoke')}>Call off</button>}
                {h.status === 'revoked' && <button type="button" className={plainBtn} disabled={busy} onClick={() => act(h.id, 'reopen')}>Reopen</button>}
              </div>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
