'use client';

import { useCallback, useEffect, useState } from 'react';

import SideDrawer from '@/app/admin/events/[eventId]/tiles/SideDrawer';
import ClanCrest from '@/components/ClanCrest';
import ClanLink from '@/components/ClanLink';
import NameCharacterInline from '@/components/NameCharacterInline';
import { clanBasePath } from '@/lib/clanScopedPaths';
import MotionImg from '@/components/MotionImg';
import Textarea from '@/components/Textarea';
import type { FitLine } from '@/lib/recruitRules';

/** The clan being asked, with its own look: logo, banner where it chose to crop it, and whether the banner may move. */
export interface AskClan {
  slug: string;
  name: string;
  logoUrl: string | null;
  bannerUrl: string | null;
  bannerPosition: number | null;
  /** An animated banner plays from boost Level 2, as on the clan's home and its Clan Hall card. */
  animatedBanner: boolean;
}

export type AskState = { status: 'open' | 'accepted' | 'declined' | 'withdrawn'; staffReply: string | null } | null;

interface Loaded {
  signedIn: boolean;
  recruiting?: boolean;
  questions: string[];
  characters?: { id: number; rsn: string; typeLabel: string | null; isMain: boolean; checks: FitLine[] }[];
  request?: { status: 'open' | 'accepted' | 'declined' | 'withdrawn'; staffReply: string | null } | null;
}

/**
 * "Ask to join" a recruiting clan (lib/recruit): the person's character as Anvil knows it, its checks
 * against what the clan asks, and the clan's questions. Sent to that clan's staff only.
 */
export default function AskToJoinDrawer({
  clan,
  onClose,
  onChange,
}: {
  clan: AskClan | null;
  onClose: () => void;
  /** The request's new state, so the card behind says "Asked, waiting". */
  onChange: (slug: string, ask: AskState) => void;
}) {
  return (
    <SideDrawer open={!!clan} onClose={onClose} title={clan ? `Ask to join ${clan.name}` : 'Ask to join'} narrow>
      {/* Keyed by clan: a fresh form (and a fresh load) for each one. */}
      {clan && <AskBody key={clan.slug} clan={clan} onClose={onClose} onChange={onChange} />}
    </SideDrawer>
  );
}

/** The form itself. `returnTo`: it is on a page of its own (app/clans/join), with no drawer around it. */
export function AskBody({
  clan,
  onClose,
  onChange,
  returnTo,
}: {
  clan: Pick<AskClan, 'slug' | 'name'> & Partial<AskClan>;
  onClose?: () => void;
  onChange: (slug: string, ask: AskState) => void;
  returnTo?: string;
}) {
  const back = returnTo ?? `/clans?ask=${clan.slug}`;
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  // Loaded again once they have named a character here, so the form follows without leaving the drawer.
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    fetch(`/api/clans/${encodeURIComponent(clan.slug)}/recruit`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Could not load that clan.'))))
      .then((d: Loaded) => {
        if (!live) return;
        setData(d);
        setPick(d.characters?.find((c) => c.isMain)?.id ?? d.characters?.[0]?.id ?? null);
        setAnswers((had) => d.questions.map((_, i) => had[i] ?? ''));
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [clan.slug, round]);

  async function send() {
    if (pick == null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/clans/${encodeURIComponent(clan.slug)}/recruit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: pick, answers }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error ?? 'That did not send.');
      setData((d) => (d ? { ...d, request: { status: 'open', staffReply: null } } : d));
      onChange(clan.slug, { status: 'open', staffReply: null });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    setBusy(true);
    await fetch(`/api/clans/${encodeURIComponent(clan.slug)}/recruit`, { method: 'DELETE' }).catch(() => null);
    setBusy(false);
    setData((d) => (d ? { ...d, request: null } : d));
    onChange(clan.slug, null);
  }

  const chosen = data?.characters?.find((c) => c.id === pick) ?? null;
  const req = data?.request ?? null;
  const missing = answers.some((a) => !a.trim());

  return (
      <div className={`flex flex-col gap-4 ${returnTo ? '' : 'overflow-y-auto px-5 py-4'}`} data-testid="ask-drawer">
        {/* Who you are asking, as the clan shows itself: its banner and its logo. */}
        {!returnTo && <div className="relative h-20 shrink-0 overflow-hidden rounded-xl border border-card-border bg-background">
          {clan.bannerUrl ? (
            <MotionImg src={clan.bannerUrl} className="h-full w-full object-cover" style={{ objectPosition: `50% ${clan.bannerPosition ?? 50}%` }} still={!clan.animatedBanner} />
          ) : null}
          <div aria-hidden className="absolute inset-0 bg-[linear-gradient(90deg,#141010e6_0%,#14101066_70%,transparent_100%)]" />
          <div className="absolute inset-0 flex items-center gap-3 px-3">
            <ClanCrest name={clan.name} logoUrl={clan.logoUrl ?? null} size={48} rounded="rounded-xl" className="shrink-0 text-base" />
            <span className="min-w-0 truncate text-[15px] font-semibold">{clan.name}</span>
          </div>
        </div>}
        <p className="text-[13px] leading-relaxed text-text-muted">Staff see your character as Anvil knows it. Nothing to screenshot.</p>
        {error && <p className="text-[13px] text-accent-red">{error}</p>}
        {!data && !error && <p className="text-[13px] text-text-muted">Loading…</p>}

        {data && !data.signedIn && (
          <ClanLink href={`/login?return=${encodeURIComponent(back)}`} className="self-start rounded-lg bg-gold px-4 py-2 text-[13px] font-semibold text-brown-dark hover:bg-gold-light">
            Sign in to ask
          </ClanLink>
        )}

        {data?.signedIn && req?.status === 'open' && (
          <div className="rounded-xl border border-card-border bg-brown-dark/50 p-3.5 text-[13px]">
            <p className="font-semibold">Asked, waiting on their staff</p>
            {req.staffReply && <p className="mt-1.5 text-text-muted">They replied: {req.staffReply}</p>}
            <button type="button" disabled={busy} onClick={withdraw} className="mt-2.5 rounded-lg border border-card-border px-3 py-1.5 text-[12.5px] text-text-muted hover:text-foreground disabled:opacity-50">
              Take my request back
            </button>
          </div>
        )}
        {data?.signedIn && req && req.status !== 'open' && (
          <div className="rounded-xl border border-card-border bg-brown-dark/50 p-3.5 text-[13px]">
            <p className="font-semibold">{req.status === 'accepted' ? 'They said yes' : 'They said no this time'}</p>
            {req.staffReply && <p className="mt-1.5 text-text-muted">{req.staffReply}</p>}
            {/* clan-prefix: platform -- a person's own page for a clan they are joining is the apex's. */}
            {!returnTo && <ClanLink href={`/clans/join/${clan.slug}`} className="mt-2 inline-block font-semibold text-gold hover:text-gold-light">See what happens next</ClanLink>}
          </div>
        )}

        {data?.signedIn && !req && data.recruiting === false && <p className="text-[13px] text-text-muted">This clan is not taking members right now.</p>}

        {data?.signedIn && !req && data.recruiting !== false && (
          <>
            {(data.characters ?? []).length === 0 ? (
              <>
                <p className="text-[13px] leading-relaxed text-text-muted">
                  First, which character are you asking with? Name it here and the rest of the form follows.
                </p>
                <NameCharacterInline
                  slug={clan.slug}
                  clanName={clan.name}
                  clanPath={clanBasePath({ slug: clan.slug })}
                  mode="event"
                  signedIn
                  returnPath={back}
                  applyLabel="Continue"
                  onLinked={reload}
                />
              </>
            ) : (
              <>
                {(data.characters ?? []).length > 1 && (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ask with">
                    {(data.characters ?? []).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        aria-pressed={c.id === pick}
                        onClick={() => setPick(c.id)}
                        className={`rounded-full border px-3 py-1 text-[12.5px] ${c.id === pick ? 'border-gold bg-gold/10 font-semibold text-gold' : 'border-card-border text-text-muted hover:text-foreground'}`}
                      >
                        {c.rsn}
                      </button>
                    ))}
                  </div>
                )}
                {chosen && (
                  <div className="flex flex-col gap-2 rounded-xl border border-card-border bg-brown-dark/50 p-3.5">
                    <span className="flex items-center gap-2 text-[13.5px] font-semibold">
                      {chosen.rsn}
                      {chosen.typeLabel && <span className="rounded-md bg-[#3d7fd633] px-2 py-px text-[11.5px] font-medium text-[#8fc0ff]">{chosen.typeLabel}</span>}
                    </span>
                    {chosen.checks.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {chosen.checks.map((c, i) => (
                          <CheckChip key={i} ok={c.ok} text={c.text} />
                        ))}
                      </div>
                    ) : (
                      <span className="text-[12.5px] text-text-muted">This clan asks for nothing in particular.</span>
                    )}
                    {chosen.checks.some((c) => c.ok !== true) && (
                      <span className="text-[12px] text-text-dim">You can still ask. Staff see the same checks and decide.</span>
                    )}
                  </div>
                )}
                {data.questions.map((q, i) => (
                  <label key={i} className="flex flex-col gap-1.5">
                    <span className="text-[12.5px] text-text-muted">{q}</span>
                    <Textarea
                      value={answers[i] ?? ''}
                      onChange={(e) => setAnswers((v) => v.map((x, j) => (j === i ? e.target.value.slice(0, 600) : x)))}
                      rows={2}
                    />
                  </label>
                ))}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy || pick == null || missing}
                    onClick={send}
                    className="rounded-lg bg-gold px-4 py-2 text-[13px] font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
                  >
                    {busy ? 'Sending…' : 'Send to their staff'}
                  </button>
                  {onClose && <button type="button" onClick={onClose} className="rounded-lg border border-card-border px-4 py-2 text-[13px] text-text-muted hover:text-foreground">
                    Cancel
                  </button>}
                </div>
                <p className="text-[12px] leading-relaxed text-text-dim">
                  You get their answer on Anvil, and in a Discord DM when their bot can reach you. One open request per clan.
                </p>
              </>
            )}
          </>
        )}
      </div>
  );
}

export function CheckChip({ ok, text }: { ok: boolean | null; text: string }) {
  const cls = ok === true ? 'bg-[#86e0b41f] text-[#86e0b4]' : ok === false ? 'bg-[#ff9b8f1f] text-[#ff9b8f]' : 'bg-brown-light text-text-muted';
  return (
    <span className={`rounded-md px-2 py-0.5 text-[11.5px] ${cls}`}>
      {ok === true ? '✓ ' : ok === false ? '✕ ' : '? '}
      {text}
    </span>
  );
}
