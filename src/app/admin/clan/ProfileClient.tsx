'use client';

import { useUnsavedChanges, UnsavedIndicator } from '@/components/UnsavedChanges';
import { valuesEqual } from '@/lib/unsavedChanges';
import { useEffect, useState } from 'react';

import { clanFetch } from '@/lib/clanFetch';
import Checkbox from '@/components/Checkbox';
import Input from '@/components/Input';
import Select from '@/components/Select';
import Switch from '@/components/Switch';
import { BOSSES } from '@/lib/constants';
import {
  CLAN_FOCUS,
  FOCUS_LABEL,
  MAX_KC_REQS,
  MAX_QUESTIONS,
  MAX_SKILL_REQS,
  PLAY_TIME_LABEL,
  PLAY_TIMES,
  SKILL_OPTIONS,
  WELCOME_LABEL,
  WELCOME_TYPES,
  skillLabel,
  type ClanFocus,
  type ClanRequirements,
  type WelcomeType,
} from '@/lib/recruitRules';
import ClanCrest from '@/components/ClanCrest';
import ClanLink from '@/components/ClanLink';
import Slider from '@/components/Slider';
import MotionImg from '@/components/MotionImg';
import { boostPerks } from '@/lib/clanBoostRules';

const FOCUS: { value: ClanFocus; label: string }[] = CLAN_FOCUS.map((value) => ({ value, label: FOCUS_LABEL[value] }));
const BOSS_OPTIONS = BOSSES.map((b) => ({ value: b.key, label: b.label, keywords: b.aliases }));
const SKILL_SELECT = SKILL_OPTIONS.map((k) => ({ value: k, label: skillLabel(k) }));

interface Form {
  logoUrl: string | null;
  bannerUrl: string | null;
  bannerPosition: number | null;
  tagline: string;
  description: string;
  focus: ClanFocus[];
  recruiting: boolean;
  openToChallenges: boolean;
  requirements: ClanRequirements;
  welcomeTypes: WelcomeType[];
  joinQuestions: string[];
}

/**
 * The clan's public profile — what a stranger reads at /c/<slug> before joining. Text fields save on a
 * button rather than per keystroke; toggles and focus chips are part of the same saved form so one
 * "Save" covers everything.
 */
export default function ProfileClient({ clanName = 'Clan' }: { clanName?: string }) {
  const [form, setForm] = useState<Form | null>(null);
  // The clan's boost level (lib/clanBoosts): an animated banner only plays from Level 2.
  const [boostLevel, setBoostLevel] = useState(0);
  const [savedForm, setSavedForm] = useState<Form | null>(null); // last loaded/saved values
  const dirty = !!form && !!savedForm && !valuesEqual(form, savedForm);
  useUnsavedChanges(dirty);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    clanFetch('/api/admin/clan/profile')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Could not load'))))
      .then((d) => {
        setBoostLevel(Number(d.boostLevel) || 0);
        const loaded: Form = {
          logoUrl: d.logoUrl ?? null,
          bannerUrl: d.bannerUrl ?? null,
          bannerPosition: d.bannerPosition ?? null,
          tagline: d.tagline ?? '',
          description: d.description ?? '',
          focus: Array.isArray(d.focus) ? d.focus : [],
          recruiting: !!d.recruiting,
          openToChallenges: !!d.openToChallenges,
          requirements: d.requirements ?? {},
          welcomeTypes: Array.isArray(d.welcomeTypes) ? d.welcomeTypes : [],
          joinQuestions: Array.isArray(d.joinQuestions) ? d.joinQuestions : [],
        };
        setForm(loaded);
        setSavedForm(loaded);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  function set<K extends keyof Form>(key: K, value: Form[K]) {
    setForm((f) => (f ? { ...f, [key]: value } : f));
    setSaved(false);
  }
  function setReq<K extends keyof ClanRequirements>(key: K, value: ClanRequirements[K] | undefined) {
    setForm((f) => {
      if (!f) return f;
      const requirements = { ...f.requirements };
      if (value === undefined || value === '' || (typeof value === 'number' && !Number.isFinite(value)) || (Array.isArray(value) && value.length === 0)) delete requirements[key];
      else requirements[key] = value;
      return { ...f, requirements };
    });
    setSaved(false);
  }

  async function save() {
    if (!form) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await clanFetch('/api/admin/clan/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? 'Could not save');
      }
      setSaved(true);
      setSavedForm(form);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (error && !form) return <p className="rounded-xl border border-accent-red/40 bg-accent-red/10 p-4 text-sm">{error}</p>;
  if (!form) return <p className="text-sm text-text-muted">Loading…</p>;

  const numOrUndef = (v: string) => (v.trim() === '' ? undefined : Math.max(0, Math.floor(Number(v) || 0)));

  return (
    // Each group is a card like the page's others (Name, Colours): same width, same header.
    <div className="flex flex-col gap-6">
      <Group
        id="clan-image"
        title="Your clan's image"
        lede="Shown wherever your clan appears — your page, the directory, the switcher. Square works best, and an animated GIF or WebP stays animated; every clan has a generated crest until it has one of these."
      >
        <LogoField
          value={form.logoUrl}
          name={clanName}
          onChange={(url) => set('logoUrl', url)}
        />
      </Group>

      <Group
        id="clan-banner"
        title="Banner"
        lede="Optional. Wide, 3:1 (e.g. 1500×500), across the top of your clan's page and behind its link previews. An animated one plays once members boost the clan to Level 2."
      >
        <div className="max-w-2xl">
        <BannerField
          animates={boostPerks(boostLevel).animatedBanner}
          value={form.bannerUrl}
          position={form.bannerPosition ?? 50}
          onChange={(url) => {
            set('bannerUrl', url);
            // A new picture starts centred; the old one's focus meant nothing to it.
            set('bannerPosition', null);
          }}
          onPosition={(pos) => set('bannerPosition', pos === 50 ? null : pos)}
        />
        </div>
      </Group>

      <Group id="clan-hook" title="The hook" lede="One line under your name, and a longer introduction. This is the first thing a stranger reads.">
        <label className="text-[13px] font-medium text-text-muted">Tagline</label>
        <Input
          value={form.tagline}
          onChange={(e) => set('tagline', e.target.value.slice(0, 120))}
          placeholder="Slow gains, good company."
          className="mt-1"
        />
        <label className="mt-4 block text-[13px] font-medium text-text-muted">About</label>
        <textarea
          value={form.description}
          onChange={(e) => set('description', e.target.value.slice(0, 2000))}
          placeholder="What your clan is, who it's for, what a week looks like…"
          rows={5}
          className="mt-1 w-full rounded border border-card-border bg-brown-dark px-3 py-2 text-sm text-foreground placeholder:text-text-muted/60 focus:border-gold/50 focus:outline-none"
        />
      </Group>

      <Group id="clan-tags" title="What you're about" lede="Pick the tags that fit — most clans are two or three.">
        <div className="flex flex-wrap gap-2">
          {FOCUS.map((f) => {
            const on = form.focus.includes(f.value);
            return (
              <button
                key={f.value}
                type="button"
                onClick={() => set('focus', on ? form.focus.filter((x) => x !== f.value) : [...form.focus, f.value])}
                className={`rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                  on ? 'border-gold/60 bg-gold/10 text-gold' : 'border-card-border bg-brown-dark/60 text-text-muted hover:border-gold/30'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </Group>

      <Group
        id="clan-recruiting"
        title="Recruiting"
        lede="Who you take and what you ask. It shows on your clan home and on Clan Hall, where players filter by it and ask to join. Anvil checks your requirements against their character, and their requests land in Members, Joining."
      >
        <div className="flex flex-col gap-5">
          <Switch checked={form.recruiting} onChange={(v) => set('recruiting', v)}>
            <span className="text-[14px] font-medium">Taking members: people can ask to join</span>
          </Switch>
          <p className="-mt-3 ml-1 text-[12.5px] text-text-muted">
            Guests for your events are a separate setting, on{' '}
            <ClanLink href="/admin/people/joining#guests" className="text-gold underline underline-offset-2 hover:text-gold-light">Guests</ClanLink>.
          </p>

          <div>
            <p className="mb-1.5 text-[13px] font-medium text-text-muted">Account types welcome</p>
            <div className="flex flex-wrap gap-2">
              {WELCOME_TYPES.map((t) => {
                const on = form.welcomeTypes.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set('welcomeTypes', on ? form.welcomeTypes.filter((x) => x !== t) : WELCOME_TYPES.filter((x) => x === t || form.welcomeTypes.includes(x)))}
                    className={`rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                      on ? 'border-gold/60 bg-gold/10 text-gold' : 'border-card-border bg-brown-dark/60 text-text-muted hover:border-gold/30'
                    }`}
                  >
                    {WELCOME_LABEL[t]}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[12.5px] text-text-dim">
              {form.welcomeTypes.length === 0 ? 'None picked: every account type is welcome.' : 'Only these can ask to join.'}
            </p>
          </div>

          <div>
            <p className="mb-1.5 text-[13px] font-medium text-text-muted">Requirements (Anvil checks these against their character)</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[12.5px] text-text-muted">Total level</label>
                <Input value={form.requirements.minTotal?.toString() ?? ''} onChange={(e) => setReq('minTotal', numOrUndef(e.target.value))} inputMode="numeric" placeholder="any" className="mt-1" />
              </div>
              <div>
                <label className="text-[12.5px] text-text-muted">Hours played</label>
                <Input value={form.requirements.minEhp?.toString() ?? ''} onChange={(e) => setReq('minEhp', numOrUndef(e.target.value))} inputMode="numeric" placeholder="any" className="mt-1" />
              </div>
            </div>
            {(form.requirements.skills ?? []).map((r, i) => (
              <div key={`s${i}`} className="mt-2 flex items-center gap-2">
                <Select
                  value={r.skill}
                  onChange={(v) => setReq('skills', (form.requirements.skills ?? []).map((x, j) => (j === i ? { ...x, skill: v } : x)))}
                  options={SKILL_SELECT}
                  ariaLabel="Skill"
                  className="flex-1"
                />
                <Input
                  value={String(r.min)}
                  onChange={(e) => setReq('skills', (form.requirements.skills ?? []).map((x, j) => (j === i ? { ...x, min: Math.min(99, numOrUndef(e.target.value) ?? 1) } : x)))}
                  inputMode="numeric"
                  aria-label="Level"
                  className="w-24"
                />
                <RemoveButton onClick={() => setReq('skills', (form.requirements.skills ?? []).filter((_, j) => j !== i))} />
              </div>
            ))}
            {(form.requirements.kc ?? []).map((r, i) => (
              <div key={`k${i}`} className="mt-2 flex items-center gap-2">
                <Select
                  value={r.boss}
                  onChange={(v) => setReq('kc', (form.requirements.kc ?? []).map((x, j) => (j === i ? { ...x, boss: v } : x)))}
                  options={BOSS_OPTIONS}
                  searchable
                  ariaLabel="Boss"
                  className="flex-1"
                />
                <Input
                  value={String(r.min)}
                  onChange={(e) => setReq('kc', (form.requirements.kc ?? []).map((x, j) => (j === i ? { ...x, min: numOrUndef(e.target.value) ?? 1 } : x)))}
                  inputMode="numeric"
                  aria-label="Kills"
                  className="w-24"
                />
                <RemoveButton onClick={() => setReq('kc', (form.requirements.kc ?? []).filter((_, j) => j !== i))} />
              </div>
            ))}
            <div className="mt-2 flex flex-wrap gap-4 text-[13px]">
              {(form.requirements.skills ?? []).length < MAX_SKILL_REQS && (
                <button type="button" className="text-gold hover:text-gold-light" onClick={() => setReq('skills', [...(form.requirements.skills ?? []), { skill: 'slayer', min: 70 }])}>
                  + Add a skill level
                </button>
              )}
              {(form.requirements.kc ?? []).length < MAX_KC_REQS && (
                <button type="button" className="text-gold hover:text-gold-light" onClick={() => setReq('kc', [...(form.requirements.kc ?? []), { boss: 'chambersOfXeric', min: 50 }])}>
                  + Add a kill count
                </button>
              )}
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-[13px] font-medium text-text-muted">Questions (up to {MAX_QUESTIONS})</p>
            {form.joinQuestions.map((q, i) => (
              <div key={i} className="mb-2 flex items-center gap-2">
                <Input
                  value={q}
                  onChange={(e) => set('joinQuestions', form.joinQuestions.map((x, j) => (j === i ? e.target.value.slice(0, 140) : x)))}
                  placeholder="What do you want from a clan?"
                  className="flex-1"
                />
                <RemoveButton onClick={() => set('joinQuestions', form.joinQuestions.filter((_, j) => j !== i))} />
              </div>
            ))}
            {form.joinQuestions.length < MAX_QUESTIONS && (
              <button type="button" className="text-[13px] text-gold hover:text-gold-light" onClick={() => set('joinQuestions', [...form.joinQuestions, ''])}>
                + Add a question
              </button>
            )}
          </div>

          <div>
            <p className="mb-1.5 text-[13px] font-medium text-text-muted">When you play most</p>
            <div className="flex flex-wrap gap-2">
              {PLAY_TIMES.map((t) => {
                const plays = form.requirements.plays ?? [];
                const on = plays.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setReq('plays', on ? plays.filter((x) => x !== t) : PLAY_TIMES.filter((x) => x === t || plays.includes(x)))}
                    className={`rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                      on ? 'border-gold/60 bg-gold/10 text-gold' : 'border-card-border bg-brown-dark/60 text-text-muted hover:border-gold/30'
                    }`}
                  >
                    {PLAY_TIME_LABEL[t]}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <label className="text-[12.5px] text-text-muted">Region</label>
                <Input value={form.requirements.region ?? ''} onChange={(e) => setReq('region', e.target.value.slice(0, 40) || undefined)} placeholder="Europe" className="mt-1" />
              </div>
              <div>
                <label className="text-[12.5px] text-text-muted">Timezone</label>
                <Input value={form.requirements.timezone ?? ''} onChange={(e) => setReq('timezone', e.target.value.slice(0, 40) || undefined)} placeholder="UTC+1" className="mt-1" />
              </div>
            </div>
          </div>
        </div>
      </Group>

      <Group id="clan-discovery" title="Challenges" lede="Whether other clans can challenge you.">
        <Checkbox
          className="rounded-xl border border-card-border bg-brown-dark/60 p-3.5 transition-colors hover:border-gold/40"
          checked={form.openToChallenges}
          onChange={(v) => set('openToChallenges', v)}
          labelClassName="block text-[14px] font-medium"
          label="Open to challenges"
          description={<span className="mt-0.5 block text-[13px] text-text-muted">Other clans can invite you to co-hosted events.</span>}
        />
      </Group>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="rounded-lg bg-gold px-4 py-2 text-[13.5px] font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save profile'}
        </button>
        <UnsavedIndicator dirty={dirty && !saving} />
        {!saving && saved && !dirty && <span className="text-[13px] text-accent-green-light">Saved</span>}
        {error && <span className="text-[13px] text-accent-red">{error}</span>}
      </div>
    </div>
  );
}

function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Remove" className="shrink-0 rounded-md border border-card-border px-2.5 py-1.5 text-[13px] text-text-muted transition-colors hover:border-accent-red/40 hover:text-accent-red">
      Remove
    </button>
  );
}

function Group({ id, title, lede, children }: { id?: string; title: string; lede: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 rounded-xl border border-card-border bg-card-bg p-5">
      <h2 className="mb-1 flex items-center gap-2 text-lg font-bold">
        <span className="h-5 w-1 rounded-full bg-gold" />
        {title}
      </h2>
      <p className="mb-4 max-w-[70ch] text-sm text-text-muted">{lede}</p>
      {children}
    </section>
  );
}

/**
 * Pick an image, see it immediately, or take it off again.
 *
 * The upload happens on choose rather than on Save, because a file input that appears to do nothing
 * until a separate button is pressed is the shape people press twice. What Save writes is the URL
 * the upload returned — so a half-finished edit leaves an orphan in the bucket and nothing worse.
 */
function useImageUpload(onChange: (url: string | null) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const res = await clanFetch('/api/upload', { method: 'POST', body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        setError(data.error ?? 'That upload did not work.');
        return;
      }
      onChange(data.url);
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, upload };
}

/** The hidden file input behind a "Choose an image" button. */
function ImagePicker({ busy, has, upload }: { busy: boolean; has: boolean; upload: (file: File) => Promise<void> }) {
  return (
    <label className="inline-flex cursor-pointer items-center rounded-lg border border-card-border px-3 py-1.5 text-sm transition-colors hover:border-gold/45">
      <input
        type="file"
        accept="image/*"
        className="hidden"
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Cleared so choosing the same file twice still fires a change — the ordinary way
          // somebody retries after a failed upload.
          e.target.value = '';
          if (file) void upload(file);
        }}
      />
      {busy ? 'Uploading…' : has ? 'Replace image' : 'Choose an image'}
    </label>
  );
}

/**
 * The preview is the real crest component, so what is shown here is exactly what the rest of the
 * site will render, fallback included.
 */
function LogoField({
  value,
  name,
  onChange,
}: {
  value: string | null;
  name: string;
  onChange: (url: string | null) => void;
}) {
  const { busy, error, upload } = useImageUpload(onChange);

  return (
    <div>
      <div className="flex items-center gap-4">
        <ClanCrest name={name} logoUrl={value} size={64} rounded="rounded-2xl" className="text-xl" />
        <div className="flex flex-col gap-2">
          <ImagePicker busy={busy} has={!!value} upload={upload} />
          {value && (
            <button
              type="button"
              onClick={() => onChange(null)}
              className="text-left text-[13px] text-text-dim underline-offset-4 hover:text-gold hover:underline"
            >
              Remove — go back to the generated crest
            </button>
          )}
        </div>
      </div>
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      <p className="mt-2 text-[12.5px] text-text-dim">Saved with the rest of this page.</p>
    </div>
  );
}

/**
 * The banner, previewed in the exact 3:1 frame the clan page uses — a 3:1 image fits whole; anything
 * taller is cropped, and the slider picks which part stays. Saved with the rest of the page.
 */
function BannerField({
  animates,
  value,
  position,
  onChange,
  onPosition,
}: {
  /** Boost Level 2+: an animated banner plays; below, everywhere shows its first frame (so does this preview). */
  animates: boolean;
  value: string | null;
  position: number;
  onChange: (url: string | null) => void;
  onPosition: (pos: number) => void;
}) {
  const { busy, error, upload } = useImageUpload(onChange);

  return (
    <div>
      <div className="mb-2 flex items-stretch gap-3">
        <div className="aspect-[3/1] min-w-0 flex-1 overflow-hidden rounded-lg border border-card-border bg-gradient-to-r from-gold/15 via-card-bg to-gold/10">
          {value && <MotionImg src={value} className="h-full w-full object-cover" style={{ objectPosition: `50% ${position}%` }} still={!animates} />}
        </div>
        {value && (
          <div className="flex flex-col items-center gap-1 text-[10px] text-text-muted">
            <span>Top</span>
            <Slider
              orientation="vertical"
              min={0}
              max={100}
              value={position}
              onChange={onPosition}
              ariaLabel="Which part of the banner shows"
              className="flex-1"
            />
            <span>Bottom</span>
          </div>
        )}
      </div>
      <div className="flex items-center gap-3">
        <ImagePicker busy={busy} has={!!value} upload={upload} />
        {value && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="text-[13px] text-text-dim underline-offset-4 hover:text-gold hover:underline"
          >
            Remove
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      <p className="mt-2 text-[12.5px] text-text-dim">
        Saved with the rest of this page.{' '}
        {animates ? (
          'Animated banners play: your clan is boosted to Level 2.'
        ) : (
          <>
            An animated banner animates at Boost Level 2; until then your page, Clan Hall card and embed show its first frame.{' '}
            <ClanLink href="/admin/clan/boosts" className="text-gold hover:text-gold-light">
              Boosts →
            </ClanLink>
          </>
        )}
      </p>
    </div>
  );
}
