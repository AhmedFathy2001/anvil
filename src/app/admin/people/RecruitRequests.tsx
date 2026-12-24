'use client';

import { useState } from 'react';

import ClanLink from '@/components/ClanLink';
import Textarea from '@/components/Textarea';
import { clanFetch } from '@/lib/clanFetch';
import type { StaffRecruitRow } from '@/lib/recruit';

/**
 * Players asking to join (lib/recruit), in Joining's "Waiting on you". Each shows the character as
 * Anvil knows it, the checks against this clan's requirements and their answers. Accept sends the
 * clan's Discord invite and opens the trial (when the clan runs them); Reply leaves it open with
 * words they read on Anvil; Decline closes it. They count as a member once they are on the in-game list.
 */
export default function RecruitRequests({
  initial,
  trialsOn,
  hasInvite,
}: {
  initial: StaffRecruitRow[];
  trialsOn: boolean;
  hasInvite: boolean;
}) {
  const [rows, setRows] = useState(initial);
  const [open, setOpen] = useState<{ id: number; mode: 'reply' | 'decline' } | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (rows.length === 0) return null;

  async function act(id: number, action: 'accept' | 'decline' | 'reply', words: string | null) {
    setBusy(id);
    setError(null);
    try {
      const res = await clanFetch('/api/admin/clan/recruits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, text: words }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? 'That did not work');
      if (action === 'reply') setRows((v) => v.map((r) => (r.id === id ? { ...r, staffReply: words } : r)));
      else setRows((v) => v.filter((r) => r.id !== id));
      setOpen(null);
      setText('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const acceptLabel = trialsOn ? 'Accept, start trial' : 'Accept';
  const acceptNote =
    (hasInvite ? 'Accepting sends them your Discord invite' : 'Accepting tells them on Anvil (set a Discord invite and it is sent too)') +
    (trialsOn ? ' and starts the trial you run on Anvil.' : '.');

  return (
    <section className="mb-6 rounded-2xl border border-gold/30 bg-gold/[0.05] p-4">
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <span className="molten h-5 w-1 shrink-0 rounded-sm" />
        <h2 className="text-[15px] font-semibold text-gold">
          Asking to join
          <span className="ml-2 text-[12px] font-normal text-text-muted">{rows.length} waiting</span>
        </h2>
        <span className="ml-auto text-[12px] text-text-dim">From Clan Hall and the plugin&rsquo;s Look up</span>
      </div>
      <ul className="flex flex-col gap-2.5">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 rounded-xl border border-card-border bg-card-bg p-3.5" data-testid="recruit-row">
            <div className="flex flex-wrap items-center gap-2.5">
              {r.profilePath ? (
                // clan-prefix: platform -- a character's public page is the apex's.
                <ClanLink href={r.profilePath} className="text-[14.5px] font-semibold hover:text-gold">
                  {r.rsn}
                </ClanLink>
              ) : (
                <span className="text-[14.5px] font-semibold">{r.rsn}</span>
              )}
              {r.typeLabel && <span className="rounded-md bg-[#3d7fd633] px-2 py-px text-[11.5px] text-[#8fc0ff]">{r.typeLabel}</span>}
              {r.unproven && (
                <span className="rounded-md bg-yellow-500/15 px-2 py-px text-[11.5px] text-yellow-300" title="They typed the name and asked staff to vouch for it. The plugin or an XP check has not confirmed it.">
                  Not confirmed as theirs yet
                </span>
              )}
              <span className="text-[12px] text-text-dim">
                asked {ago(r.askedAt)}, {r.clansNow === 0 ? 'no clan now' : r.clansNow === 1 ? 'in 1 other clan' : `in ${r.clansNow} other clans`}
              </span>
              <span className="ml-auto flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={busy === r.id}
                  onClick={() => act(r.id, 'accept', null)}
                  className="rounded-lg bg-gold px-3 py-1.5 text-[12.5px] font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
                >
                  {acceptLabel}
                </button>
                <button
                  type="button"
                  disabled={busy === r.id}
                  onClick={() => {
                    setOpen(open?.id === r.id && open.mode === 'reply' ? null : { id: r.id, mode: 'reply' });
                    setText('');
                  }}
                  className="rounded-lg border border-card-border px-3 py-1.5 text-[12.5px] transition-colors hover:border-gold/40 disabled:opacity-50"
                >
                  Reply
                </button>
                <button
                  type="button"
                  disabled={busy === r.id}
                  onClick={() => {
                    setOpen(open?.id === r.id && open.mode === 'decline' ? null : { id: r.id, mode: 'decline' });
                    setText('');
                  }}
                  className="rounded-lg border border-card-border px-3 py-1.5 text-[12.5px] text-[#ff9b8f] transition-colors hover:border-accent-red/40 disabled:opacity-50"
                >
                  Decline
                </button>
              </span>
            </div>
            {r.checks.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {r.checks.map((c, i) => (
                  <Check key={i} ok={c.ok} text={c.text} />
                ))}
              </div>
            )}
            {r.answers.length > 0 && (
              <div className="flex flex-col gap-0.5 text-[12.5px]">
                {r.answers.map((a, i) => (
                  <span key={i}>
                    <span className="text-text-dim">{a.q}</span> {a.a}
                  </span>
                ))}
              </div>
            )}
            {r.staffReply && <p className="text-[12.5px] text-text-muted">You replied: {r.staffReply}</p>}
            {open?.id === r.id && (
              <div className="flex flex-col gap-2">
                <Textarea
                  value={text}
                  onChange={(e) => setText(e.target.value.slice(0, 1000))}
                  rows={2}
                  placeholder={open.mode === 'reply' ? 'They read this on Anvil, and in a Discord DM when your bot can reach them.' : 'Why, if you want to say (optional).'}
                  autoFocus
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy === r.id || (open.mode === 'reply' && !text.trim())}
                    onClick={() => act(r.id, open.mode, text.trim() || null)}
                    className={`rounded-lg px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-50 ${open.mode === 'reply' ? 'bg-gold text-brown-dark hover:bg-gold-light' : 'border border-accent-red/40 text-accent-red hover:bg-accent-red/10'}`}
                  >
                    {open.mode === 'reply' ? 'Send reply' : 'Decline'}
                  </button>
                  <button type="button" onClick={() => setOpen(null)} className="rounded-lg border border-card-border px-3 py-1.5 text-[12.5px] text-text-muted">
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="mt-2 text-[13px] text-accent-red">{error}</p>}
      <p className="mt-3 text-[12px] leading-relaxed text-text-dim">
        {acceptNote} They count as a member once they show up on the in-game member list, as today.
      </p>
    </section>
  );
}

function Check({ ok, text }: { ok: boolean | null; text: string }) {
  const cls =
    ok === true ? 'bg-[#86e0b41f] text-[#86e0b4]' : ok === false ? 'bg-[#ff9b8f1f] text-[#ff9b8f]' : 'bg-brown-light text-text-muted';
  return (
    <span className={`rounded-md px-2 py-0.5 text-[11.5px] ${cls}`}>
      {ok === true ? '✓ ' : ok === false ? '✕ ' : '? '}
      {text}
    </span>
  );
}

function ago(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 60_000) return 'just now';
  const m = Math.floor(ms / 60_000);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
