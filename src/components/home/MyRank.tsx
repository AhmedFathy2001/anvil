'use client';

import { useEffect, useState } from 'react';

import { clanFetch } from '@/lib/clanFetch';

interface MyGear {
  lines: { slot: string; items: string[]; rule: string }[];
  allowMissing: number;
  waiting: boolean;
  stamp: { r: string; at: string; via: string; miss: string[] } | null;
  sharing: boolean;
}
interface Need {
  reqId: string;
  type: string;
  gear?: MyGear;
  text: string;
  met: boolean | null;
  have: number;
  need: number;
}
interface MyLadder {
  ladder: string;
  seatId: number;
  rsn: string;
  rank: string | null;
  next: string | null;
  standing: 'ready' | 'staff' | 'almost' | 'none';
  needs: Need[];
  keep: string[];
}

const STANDING: Record<MyLadder['standing'], string> = {
  ready: 'You meet everything. Staff look at it on review day.',
  staff: 'Everything else is done. A staff member checks the rest.',
  almost: 'Nearly there.',
  none: '',
};

/** The member's own rank progress on the clan home: what the next rank needs, ticked off. */
export default function MyRank() {
  const [ladders, setLadders] = useState<MyLadder[] | null>(null);
  const reload = async () => {
    const r = await clanFetch('/api/ranks/me').catch(() => null);
    if (r?.ok) setLadders(((await r.json()) as { ladders: MyLadder[] }).ladders);
  };
  useEffect(() => {
    let live = true;
    clanFetch('/api/ranks/me')
      .then((r) => (r.ok ? (r.json() as Promise<{ ladders: MyLadder[] }>) : null))
      .then((d) => {
        if (live && d) setLadders(d.ladders);
      })
      .catch(() => null);
    return () => {
      live = false;
    };
  }, []);
  if (!ladders?.length) return null;
  const many = new Set(ladders.map((l) => l.rsn)).size > 1;

  return (
    <section className="mb-9">
      <div className="mb-3.5 flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2.5 text-[17px] font-semibold">
          <span className="molten h-5 w-1 shrink-0 rounded-sm" />
          Your rank
        </h2>
        <span className="text-xs text-text-muted">only you see this</span>
      </div>
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        {ladders.map((l) => {
          const done = l.needs.filter((n) => n.met === true).length;
          return (
            <div key={`${l.ladder}|${l.rsn}`} className={`rounded-xl border bg-card-bg p-5 ${l.standing === 'ready' ? 'border-gold/40' : 'border-card-border'}`}>
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-text-muted">
                {l.ladder}
                {many ? `, ${l.rsn}` : ''}
              </span>
              <h3 className="mt-1.5 text-lg font-extrabold">
                {l.next ? (
                  <>
                    {l.rank ?? 'No rank yet'} <span className="text-text-muted">to</span> {l.next}
                  </>
                ) : (
                  l.rank
                )}
              </h3>
              {l.next && (
                <p className="mt-0.5 text-[12.5px] text-text-muted">
                  {done} of {l.needs.length} done. {STANDING[l.standing]}
                </p>
              )}
              {l.needs.length > 0 && (
                <ul className="mt-3 space-y-1.5 text-sm">
                  {l.needs.map((n, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className={`mt-0.5 inline-block h-4 w-4 shrink-0 rounded-full border text-center text-[10px] leading-[14px] ${n.met === true ? 'border-green-500 bg-green-500/20 text-green-400' : n.met === null ? 'border-gold/50 text-gold' : 'border-card-border'}`}>
                        {n.met === true ? '✓' : n.met === null ? '?' : ''}
                      </span>
                      <span className={n.met === true ? 'text-text-muted line-through decoration-text-muted/40' : ''}>
                        {n.text}
                        {n.met === false && n.need > 1 && n.have > 0 && <span className="ml-1 text-xs text-text-muted">({n.have.toLocaleString('en')} now)</span>}
                        {n.met === null && <span className="ml-1 text-xs text-text-muted">(staff check)</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {l.needs
                .filter((n) => n.gear && n.met !== true)
                .map((n) => (
                  <GearStep key={n.reqId} seatId={l.seatId} need={n} onChange={reload} />
                ))}
              {l.keep.length > 0 && (
                <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">
                  To keep {l.rank}: {l.keep.join(', ')}. Checked on review day.
                </p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const RULE_NOTE: Record<string, string> = { can_miss: ' (can be missing)', staff: ' (staff decide if missing)' };

/**
 * The next step for a gear need: the whole list first, then the member's own go-ahead for ONE bank
 * check. Only the outcome is kept, and staff only ever see that.
 */
function GearStep({ seatId, need, onChange }: { seatId: number; need: Need; onChange: () => void }) {
  const g = need.gear!;
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  async function allow(on: boolean) {
    setBusy(true);
    await clanFetch('/api/ranks/gear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seatId, reqId: need.reqId, allow: on }) }).catch(() => null);
    setBusy(false);
    onChange();
  }
  return (
    <div className="mt-3 rounded-lg border border-gold/30 bg-gold/5 p-3 text-sm">
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-gold">Next step: {need.text}</p>
      {g.stamp?.r === 'no' && (
        <p className="mt-1">
          Checked {new Date(g.stamp.at).toLocaleDateString()}: {g.stamp.miss.length ? `not found: ${g.stamp.miss.join(', ')}.` : 'not enough of the list yet.'}
        </p>
      )}
      {g.stamp?.r === 'staff' && <p className="mt-1">Checked {new Date(g.stamp.at).toLocaleDateString()}. A staff member makes the call on the rest.</p>}
      {g.waiting ? (
        <>
          <p className="mt-1">
            Allowed. Open your bank in game with the Anvil plugin running and it’s checked once.
            {!g.sharing && ' Turn on “Share my bank with Anvil for guides” in the plugin’s settings first.'}
          </p>
          <button type="button" disabled={busy} onClick={() => allow(false)} className="mt-2 text-xs text-text-muted hover:text-gold">
            Take it back
          </button>
        </>
      ) : (
        g.stamp?.r !== 'staff' && (
          <>
            <button type="button" onClick={() => setOpen(!open)} className="mt-1 text-xs text-text-muted underline hover:text-gold">
              {open ? 'Hide the list' : 'See everything that’s checked'}
            </button>
            {open && (
              <ul className="mt-2 space-y-1 text-xs">
                {g.lines.map((l, i) => (
                  <li key={i}>
                    <b>{l.slot}:</b> {l.items.join(' or ')}
                    <span className="text-text-muted">{RULE_NOTE[l.rule] ?? ''}</span>
                  </li>
                ))}
                {g.allowMissing > 0 && <li className="text-text-muted">Passes with up to {g.allowMissing} “can be missing” line{g.allowMissing === 1 ? '' : 's'} missing.</li>}
              </ul>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" disabled={busy} onClick={() => allow(true)} className="rounded-lg bg-gold px-3 py-1.5 text-xs font-semibold text-brown-dark disabled:opacity-50">
                {g.stamp ? 'Check again' : 'Allow a bank check'}
              </button>
              <span className="text-xs text-text-muted">
                Anvil reads your bank once, the next time you open it, and keeps only whether it passed. Staff never see your bank. Or send staff a screenshot.
              </span>
            </div>
          </>
        )
      )}
    </div>
  );
}
