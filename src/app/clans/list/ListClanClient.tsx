'use client';

import { useEffect, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import { LISTING_ABOUT_MAX, LISTING_TAGLINE_MAX } from '@/lib/clanListingStart';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { CLAN_FOCUS, FOCUS_LABEL, WELCOME_LABEL, WELCOME_TYPES, type ClanFocus, type WelcomeType } from '@/lib/recruitRules';

type Check = { ok: boolean; message: string } | null;
interface Trial {
  granted: boolean;
  tierName?: string;
  /** Days it will get at its first roster sync; absent when no trial is waiting. */
  days?: number;
}

const slugFrom = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);

/** The recruiting form and its finished screen. Everything past the first two fields is optional. */
export default function ListClanClient({ apex }: { apex: string }) {
  const [inGameName, setInGameName] = useState('');
  const [ownSlug, setOwnSlug] = useState<string | null>(null);
  const [tagline, setTagline] = useState('');
  const [description, setDescription] = useState('');
  const [inviteUrl, setInviteUrl] = useState('');
  const [focus, setFocus] = useState<ClanFocus[]>([]);
  const [welcomeTypes, setWelcomeTypes] = useState<WelcomeType[]>([]);
  const [minTotal, setMinTotal] = useState('');
  const [region, setRegion] = useState('');
  const [nameCheck, setNameCheck] = useState<Check>(null);
  const [slugCheck, setSlugCheck] = useState<Check>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ slug: string; name: string; trial: Trial | null } | null>(null);

  // The address follows the name until they write their own.
  const slug = ownSlug ?? slugFrom(inGameName);

  // Debounced: each check is a database read. `live` drops an answer about a name since typed over.
  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      const q = new URLSearchParams();
      if (inGameName.trim()) q.set('inGameName', inGameName.trim());
      if (slug) q.set('slug', slug);
      const j = q.size ? await fetch(`/api/clans?${q}`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
      if (!live) return;
      setNameCheck(j?.inGameName ?? null);
      setSlugCheck(j?.slug ?? null);
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [inGameName, slug]);

  // The form is long and the finished screen is short: without this it opens part-way down.
  useEffect(() => {
    if (done) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [done]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const total = Math.floor(Number(minTotal));
      const res = await fetch('/api/clans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '',
          slug,
          inGameName,
          listing: {
            tagline,
            description,
            inviteUrl,
            focus,
            welcomeTypes,
            requirements: { ...(total > 0 ? { minTotal: total } : {}), ...(region.trim() ? { region: region.trim() } : {}) },
          },
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(j.error ?? `Could not list the clan (${res.status})`);
        return;
      }
      setDone({ slug: j.clan?.slug ?? slug, name: j.clan?.name ?? inGameName, trial: j.trial ?? null });
    } catch {
      setError('Could not reach Anvil. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    const home = clanBasePath({ slug: done.slug }); // this page only makes clans
    return (
      <div className="rounded-xl border border-card-border bg-card-bg p-6">
        <h2 className="text-xl font-semibold text-gold">{done.name} is listed.</h2>
        <p className="mt-2 text-sm text-text-muted">
          Players can find it in the Clan Hall and ask to join. Each request shows up in your notices on Anvil, and you answer it on your clan&rsquo;s Joining page.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <ClanLink href={`${home}?as=visitor`} className="rounded-xl bg-gold px-4 py-2.5 text-sm font-semibold text-brown-dark transition-colors hover:bg-gold-light">
            See it as players do
          </ClanLink>
          <ClanLink href={`${home}/admin/clan#clan-recruiting`} className="rounded-xl border border-card-border px-4 py-2.5 text-sm text-text-muted transition-colors hover:border-gold/45">
            Add a logo or change details
          </ClanLink>
        </div>
        <div className="mt-6 border-t border-card-border pt-5">
          <h3 className="text-[15px] font-semibold">When you want to run events</h3>
          <p className="mt-1 text-[13px] text-text-muted">
            Sync your roster from the game. Any rank in the clan can do it, and it also marks the clan as verified, so nobody else can claim the name.
          </p>
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-[13px] text-text-muted">
            <li>Install Anvil from the RuneLite Plugin Hub.</li>
            <li>Sign in with Discord in its side panel.</li>
            <li>Open your clan window in the game and press the Anvil button in its title bar.</li>
          </ol>
          <ClanLink href={`${home}/admin/setup?step=game`} className="mt-3 inline-block text-[13px] text-gold hover:text-gold-light">
            Show me the steps
          </ClanLink>
          {done.trial?.days != null && (
            <p className="mt-3 text-[12.5px] text-text-dim">
              Your first sync starts {done.trial.days} days of {done.trial.tierName} free, no card needed. Until then the clan is on the free plan, and the listing stays up either way.
            </p>
          )}
        </div>
      </div>
    );
  }

  const nameBad = nameCheck != null && !nameCheck.ok;
  const slugBad = slugCheck != null && !slugCheck.ok;
  const label = 'mb-1.5 block text-sm font-medium';
  const optional = <span className="font-normal text-text-dim">(optional)</span>;

  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border border-card-border bg-card-bg p-6">
      <div>
        <label htmlFor="list-name" className={label}>In-game clan name</label>
        <Input id="list-name" value={inGameName} onChange={(e) => setInGameName(e.target.value)} required aria-invalid={nameBad} aria-describedby="list-name-help" />
        <p id="list-name-help" className={`mt-1 text-xs ${nameBad ? 'text-accent-red' : 'text-text-dim'}`}>
          {nameBad ? nameCheck?.message : 'Exactly as it appears in the game.'}
        </p>
      </div>

      <div>
        <label htmlFor="list-tagline" className={label}>Your clan in one line</label>
        <Input
          id="list-tagline"
          value={tagline}
          onChange={(e) => setTagline(e.target.value)}
          maxLength={LISTING_TAGLINE_MAX}
          required
          placeholder="Relaxed PvM clan, raids most evenings, learners welcome."
        />
        <p className="mt-1 text-xs text-text-dim">Shown under your name in the Clan Hall. Up to {LISTING_TAGLINE_MAX} characters.</p>
      </div>

      <div>
        <label htmlFor="list-invite" className={label}>Discord invite {optional}</label>
        <Input id="list-invite" value={inviteUrl} onChange={(e) => setInviteUrl(e.target.value)} placeholder="https://discord.gg/…" />
        <p className="mt-1 text-xs text-text-dim">Shown on your clan page and sent to everyone you accept. Use one that doesn&rsquo;t expire.</p>
      </div>

      <div>
        <label htmlFor="list-about" className={label}>About {optional}</label>
        <textarea
          id="list-about"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={LISTING_ABOUT_MAX}
          rows={4}
          placeholder="Who it's for, and what a week looks like."
          className="w-full rounded border border-card-border bg-brown-dark px-3 py-2 text-sm text-foreground placeholder:text-text-muted/60 focus:border-gold focus:outline-none"
        />
      </div>

      <Chips title={<>What you do {optional}</>} options={CLAN_FOCUS} labels={FOCUS_LABEL} value={focus} onChange={setFocus} />
      <Chips
        title={<>Account types you take {optional}</>}
        options={WELCOME_TYPES}
        labels={WELCOME_LABEL}
        value={welcomeTypes}
        onChange={setWelcomeTypes}
        note={welcomeTypes.length === 0 ? 'None picked: every account type is welcome.' : 'Only these can ask to join.'}
      />

      <div className="grid grid-cols-2 items-end gap-3">
        <div>
          <label htmlFor="list-total" className={label}>Minimum total level {optional}</label>
          <Input id="list-total" value={minTotal} onChange={(e) => setMinTotal(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="any" />
        </div>
        <div>
          <label htmlFor="list-region" className={label}>Region {optional}</label>
          <Input id="list-region" value={region} onChange={(e) => setRegion(e.target.value)} maxLength={40} placeholder="Europe" />
        </div>
      </div>

      <div>
        <label htmlFor="list-slug" className={label}>Page address</label>
        <div className="flex items-center gap-1.5">
          <span className="whitespace-nowrap text-sm text-text-dim">{apex}/c/</span>
          <Input id="list-slug" value={slug} onChange={(e) => setOwnSlug(e.target.value.toLowerCase())} required aria-invalid={slugBad} className="flex-1" />
        </div>
        {slugBad && <p className="mt-1 text-xs text-accent-red">{slugCheck?.message}</p>}
      </div>

      {error && <p role="alert" className="text-sm text-accent-red">{error}</p>}

      <button
        type="submit"
        disabled={busy || nameBad || slugBad || !inGameName.trim() || !tagline.trim() || !slug}
        className="rounded-xl bg-gold px-5 py-2.5 text-sm font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-40"
      >
        {busy ? 'Listing…' : 'List my clan'}
      </button>
      <p className="text-xs text-text-dim">
        Want to run a bingo or a Skill of the Week too?{' '}
        <ClanLink href="/clans/new" className="text-gold hover:text-gold-light">
          Start a clan
        </ClanLink>{' '}
        instead.
      </p>
    </form>
  );
}

function Chips<T extends string>({
  title,
  options,
  labels,
  value,
  onChange,
  note,
}: {
  title: React.ReactNode;
  options: readonly T[];
  labels: Record<T, string>;
  value: T[];
  onChange: (v: T[]) => void;
  note?: string;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{title}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => {
          const on = value.includes(o);
          return (
            <button
              key={o}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(options.filter((x) => (x === o ? !on : value.includes(x))))}
              className={`rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                on ? 'border-gold/60 bg-gold/10 text-gold' : 'border-card-border bg-brown-dark/60 text-text-muted hover:border-gold/30'
              }`}
            >
              {labels[o]}
            </button>
          );
        })}
      </div>
      {note && <p className="mt-1.5 text-xs text-text-dim">{note}</p>}
    </fieldset>
  );
}
