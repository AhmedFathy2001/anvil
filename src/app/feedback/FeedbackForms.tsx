'use client';

import { useEffect, useRef, useState } from 'react';
import { clanFetch } from '@/lib/clanFetch';
import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import Textarea from '@/components/Textarea';
import {
  BUG_AREAS,
  BUG_FREQUENCIES,
  FEATURE_AUDIENCES,
  FEATURE_IMPACTS,
  FEEDBACK_MOODS,
  FEEDBACK_TOPICS,
  MAX_ATTACHMENTS,
  MAX_STEPS,
  RECOMMEND_CHOICES,
  type FeedbackKind,
} from '@/lib/feedbackForms';

// The three feedback forms (lib/feedbackForms). Tap-first: most answers are a chip, writing is
// optional except the one line that says what it is about.

const chipOn = 'border-gold bg-gold/15 text-gold-light';
const chipOff = 'border-card-border bg-card-bg text-text-muted hover:border-gold/40';

function Chips({
  options,
  value,
  onToggle,
  round = false,
}: {
  options: readonly string[];
  value: string[];
  onToggle: (v: string) => void;
  round?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={value.includes(o)}
          onClick={() => onToggle(o)}
          className={`min-h-10 px-3.5 text-sm font-medium border transition-colors ${round ? 'rounded-full' : 'rounded-lg'} ${value.includes(o) ? chipOn : chipOff}`}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

function Field({ label, hint, required, htmlFor, children }: { label: string; hint?: string; required?: boolean; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <label htmlFor={htmlFor} className="block text-sm font-semibold">
        {label}
        {required && <span className="text-accent-red"> *</span>}
        {hint && <span className="ml-1.5 font-normal text-text-dim">{hint}</span>}
      </label>
      {children}
    </div>
  );
}

/** Screenshots: drop, paste (Ctrl+V anywhere on the page) or browse. Uploaded straight away. */
function ImageDrop({ urls, setUrls }: { urls: string[]; setUrls: (u: string[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const urlsRef = useRef(urls);
  useEffect(() => {
    urlsRef.current = urls;
  }, [urls]);

  async function add(files: File[]) {
    const room = MAX_ATTACHMENTS - urlsRef.current.length;
    const take = files.filter((f) => f.type.startsWith('image/')).slice(0, Math.max(0, room));
    if (!take.length) {
      if (files.length) setErr(room <= 0 ? `Up to ${MAX_ATTACHMENTS} images.` : 'Images only.');
      return;
    }
    setBusy(true);
    setErr('');
    const got: string[] = [];
    for (const f of take) {
      const fd = new FormData();
      fd.append('file', f);
      const res = await clanFetch('/api/feedback/upload', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.url) got.push(data.url);
      else setErr(data.error || 'Could not upload that image.');
    }
    urlsRef.current = [...urlsRef.current, ...got];
    setUrls(urlsRef.current);
    setBusy(false);
  }

  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
      if (files.length) {
        e.preventDefault();
        void add(files);
      }
    }
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void add(Array.from(e.dataTransfer.files));
        }}
        className={`flex flex-col items-center gap-1.5 rounded-xl border-[1.5px] border-dashed p-5 text-center transition-colors ${over ? 'border-gold bg-gold/5' : 'border-tile-border bg-card-bg'}`}
      >
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="text-gold" aria-hidden="true">
          <path d="M4 16l4.6-4.6a2 2 0 012.8 0L16 16M14 14l1.6-1.6a2 2 0 012.8 0L20 14M14 8h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
        <p className="text-sm">
          {busy ? 'Uploading…' : (
            <>
              Drop images here, paste with <b>Ctrl+V</b>, or{' '}
              <button type="button" onClick={() => fileRef.current?.click()} className="text-gold underline-offset-2 hover:underline">
                browse
              </button>
            </>
          )}
        </p>
        <p className="text-xs text-text-dim">PNG, JPG, GIF or WebP. Up to {MAX_ATTACHMENTS}, 8 MB each.</p>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          multiple
          hidden
          onChange={(e) => {
            void add(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
      </div>
      {err && <p className="text-sm text-accent-red">{err}</p>}
      {urls.length > 0 && (
        <div className="flex flex-wrap gap-2.5">
          {urls.map((u) => (
            <div key={u} className="relative h-20 w-32 overflow-hidden rounded-lg border border-card-border bg-tile-bg">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt="Attached screenshot" className="h-full w-full object-cover" />
              <button
                type="button"
                aria-label="Remove image"
                onClick={() => setUrls(urls.filter((x) => x !== u))}
                className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-brown-dark/90 text-text-muted hover:text-foreground"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SignedOutBanner({ returnTo }: { returnTo: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-card-border bg-card-bg px-4 py-3 text-sm text-text-muted">
      <span>You’re not signed in. That’s fine, you can still send this.</span>
      <ClanLink href={`/login?return=${encodeURIComponent(returnTo)}`} className="font-semibold text-gold hover:text-gold-light">
        Sign in with Discord
      </ClanLink>
    </div>
  );
}

function Header({ eyebrow, title, intro }: { eyebrow: string; title: string; intro: string }) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-text-muted">{eyebrow}</p>
      <h1 className="display text-3xl font-semibold text-gold sm:text-4xl">{title}</h1>
      <p className="text-[15px] leading-relaxed text-text-muted">{intro}</p>
    </div>
  );
}

function clientInfo() {
  if (typeof window === 'undefined') return {};
  return {
    screen: `${window.screen.width}x${window.screen.height}`,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    language: navigator.language,
  };
}

/** Send one form; returns an error message or null. */
async function send(kind: FeedbackKind, payload: Record<string, unknown>, from: string | null): Promise<string | null> {
  const res = await clanFetch('/api/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind,
      ...payload,
      pageUrl: from || (typeof document !== 'undefined' ? document.referrer || undefined : undefined),
      clientInfo: clientInfo(),
    }),
  });
  if (res.ok) return null;
  return (await res.json().catch(() => ({}))).error || 'Could not send. Try again.';
}

function Done({ text, onAgain }: { text: string; onAgain: () => void }) {
  return (
    <div className="rounded-xl border border-accent-green/30 bg-accent-green/10 p-8 text-center">
      <p className="mb-1 text-lg font-semibold text-accent-green-light">{text}</p>
      <p className="mb-3 text-sm text-text-muted">Thanks for taking the time.</p>
      <button type="button" onClick={onAgain} className="text-sm text-gold underline-offset-2 hover:underline">
        Send another
      </button>
    </div>
  );
}

function SubmitRow({ busy, label, error }: { busy: boolean; label: string; error: string }) {
  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-accent-red">{error}</p>}
      <button
        type="submit"
        disabled={busy}
        className="h-12 w-full rounded-xl border border-gold/40 bg-gold/20 text-base font-semibold text-gold-light transition-colors hover:bg-gold/30 disabled:opacity-50"
      >
        {busy ? 'Sending…' : label}
      </button>
    </div>
  );
}

/** A field people never see. Bots fill every field; the API drops anything that fills this one. */
function Honeypot({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
      <label>
        Website
        <input tabIndex={-1} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  );
}

function OtherForms({ current }: { current: FeedbackKind }) {
  const links = [
    { kind: 'bug', href: '/feedback/bug', label: 'Report a bug' },
    { kind: 'feedback', href: '/feedback/general', label: 'Send feedback' },
    { kind: 'feature', href: '/feedback/feature', label: 'Request a feature' },
  ].filter((l) => l.kind !== current);
  return (
    <p className="text-center text-sm text-text-dim">
      Something else?{' '}
      {links.map((l, i) => (
        <span key={l.href}>
          {i > 0 && ' or '}
          <ClanLink href={l.href} className="text-gold hover:text-gold-light">
            {l.label}
          </ClanLink>
        </span>
      ))}
      .
    </p>
  );
}

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

interface FormProps {
  signedIn: boolean;
  from: string | null;
}

// ── Bug report ───────────────────────────────────────────────────────────────────────────────────

export function BugForm({ signedIn, from }: FormProps) {
  const [area, setArea] = useState('');
  const [subject, setSubject] = useState('');
  const [steps, setSteps] = useState<string[]>(['']);
  const [expected, setExpected] = useState('');
  const [actual, setActual] = useState('');
  const [frequency, setFrequency] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [contact, setContact] = useState('');
  const [hp, setHp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const stepRefs = useRef<(HTMLInputElement | null)[]>([]);

  function reset() {
    setArea('');
    setSubject('');
    setSteps(['']);
    setExpected('');
    setActual('');
    setFrequency('');
    setImages([]);
    setDone(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!subject.trim()) return setError('Say in a line what went wrong.');
    setBusy(true);
    setError('');
    const err = await send('bug', { subject, details: { area, steps, expected, actual, frequency }, attachments: images, contact, website: hp }, from);
    setBusy(false);
    if (err) setError(err);
    else setDone(true);
  }

  if (done) return <Done text="Bug report sent." onAgain={reset} />;

  return (
    <form onSubmit={submit} className="relative space-y-7">
      {!signedIn && <SignedOutBanner returnTo="/feedback/bug" />}
      <Header eyebrow="Bug report" title="Something broke? Show us." intro="Takes about a minute. We fix what we can reproduce, so steps and a screenshot help most." />

      <Field label="Where did it happen?">
        <Chips options={BUG_AREAS} value={area ? [area] : []} onToggle={(v) => setArea(area === v ? '' : v)} />
      </Field>

      <Field label="What went wrong?" required htmlFor="fb-subject">
        <Input id="fb-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={160} placeholder="e.g. Board tiles don’t update after a drop" className="h-11 rounded-lg text-[15px]" />
      </Field>

      <Field label="Steps to reproduce" hint="One step per line. Enter adds the next.">
        <div className="space-y-1.5">
          {steps.map((s, i) => (
            <div key={i} className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full border border-tile-border bg-tile-bg text-xs font-semibold text-gold">{i + 1}</span>
              <Input
                ref={(el) => {
                  stepRefs.current[i] = el;
                }}
                value={s}
                aria-label={`Step ${i + 1}`}
                placeholder={i === 0 ? 'e.g. Open our clan’s bingo board' : 'Next step…'}
                maxLength={300}
                onChange={(e) => setSteps(steps.map((x, j) => (j === i ? e.target.value : x)))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (s.trim() && i === steps.length - 1 && steps.length < MAX_STEPS) {
                      setSteps([...steps, '']);
                      setTimeout(() => stepRefs.current[i + 1]?.focus(), 0);
                    } else stepRefs.current[i + 1]?.focus();
                  } else if (e.key === 'Backspace' && !s && steps.length > 1) {
                    e.preventDefault();
                    setSteps(steps.filter((_, j) => j !== i));
                    setTimeout(() => stepRefs.current[Math.max(0, i - 1)]?.focus(), 0);
                  }
                }}
                className="h-10 rounded-lg"
              />
            </div>
          ))}
        </div>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="What did you expect?" htmlFor="fb-exp">
          <Textarea id="fb-exp" value={expected} onChange={(e) => setExpected(e.target.value)} maxLength={2000} placeholder="e.g. The tile turns green" className="rounded-lg" />
        </Field>
        <Field label="What happened instead?" htmlFor="fb-act">
          <Textarea id="fb-act" value={actual} onChange={(e) => setActual(e.target.value)} maxLength={2000} placeholder="e.g. Stayed grey until I refreshed" className="rounded-lg" />
        </Field>
      </div>

      <Field label="How often?">
        <div className="grid grid-cols-3 gap-2">
          {BUG_FREQUENCIES.map((f) => (
            <button key={f} type="button" aria-pressed={frequency === f} onClick={() => setFrequency(frequency === f ? '' : f)} className={`min-h-11 rounded-lg border text-sm font-medium transition-colors ${frequency === f ? chipOn : chipOff}`}>
              {f}
            </button>
          ))}
        </div>
      </Field>

      <Field label="Screenshots">
        <ImageDrop urls={images} setUrls={setImages} />
      </Field>

      {!signedIn && (
        <Field label="Discord name" hint="Optional, only if you want a reply" htmlFor="fb-contact">
          <Input id="fb-contact" value={contact} onChange={(e) => setContact(e.target.value)} maxLength={120} placeholder="e.g. zezima" className="h-11 rounded-lg" />
        </Field>
      )}

      <div className="rounded-xl border border-card-border-soft bg-brown-light px-4 py-3 text-sm">
        <p className="mb-1 font-semibold text-text-muted">Sent along automatically</p>
        <p className="leading-relaxed text-text-dim">The page you came from, your browser and screen size, and the site version. Nothing else.</p>
      </div>

      <Honeypot value={hp} onChange={setHp} />
      <SubmitRow busy={busy} label="Send bug report" error={error} />
      <OtherForms current="bug" />
    </form>
  );
}

// ── General feedback ─────────────────────────────────────────────────────────────────────────────

export function GeneralForm({ signedIn, from }: FormProps) {
  const [mood, setMood] = useState(0);
  const [topics, setTopics] = useState<string[]>([]);
  const [works, setWorks] = useState('');
  const [annoys, setAnnoys] = useState('');
  const [recommend, setRecommend] = useState('');
  const [contact, setContact] = useState('');
  const [hp, setHp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!mood && !works.trim() && !annoys.trim() && !topics.length) return setError('Pick how it’s going or write a line.');
    setBusy(true);
    setError('');
    const err = await send('feedback', { details: { mood: mood || undefined, topics, works, annoys, recommend }, contact, website: hp }, from);
    setBusy(false);
    if (err) setError(err);
    else setDone(true);
  }

  if (done)
    return (
      <Done
        text="Feedback sent."
        onAgain={() => {
          setMood(0);
          setTopics([]);
          setWorks('');
          setAnnoys('');
          setRecommend('');
          setDone(false);
        }}
      />
    );

  return (
    <form onSubmit={submit} className="relative space-y-7">
      {!signedIn && <SignedOutBanner returnTo="/feedback/general" />}
      <Header eyebrow="Feedback" title="How’s Anvil treating you?" intro="Tap what fits, write only if you want to. Every answer is read." />

      <Field label="Overall, how’s it going?">
        <div className="grid grid-cols-5 gap-2">
          {FEEDBACK_MOODS.map((m, i) => (
            <button
              key={m}
              type="button"
              aria-pressed={mood === i + 1}
              onClick={() => setMood(mood === i + 1 ? 0 : i + 1)}
              className={`flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-xl border text-xs font-medium transition-colors sm:text-sm ${mood === i + 1 ? chipOn : chipOff}`}
            >
              <b className={`text-xl ${mood === i + 1 ? '' : 'text-foreground'}`}>{i + 1}</b>
              {m}
            </button>
          ))}
        </div>
      </Field>

      <Field label="What’s this about?" hint="Pick any">
        <Chips round options={FEEDBACK_TOPICS} value={topics} onToggle={(v) => setTopics(toggle(topics, v))} />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="What works well?" htmlFor="fb-works">
          <Textarea id="fb-works" rows={4} value={works} onChange={(e) => setWorks(e.target.value)} maxLength={3000} placeholder="Optional" className="rounded-lg" />
        </Field>
        <Field label="What annoys you?" htmlFor="fb-annoys">
          <Textarea id="fb-annoys" rows={4} value={annoys} onChange={(e) => setAnnoys(e.target.value)} maxLength={3000} placeholder="Optional" className="rounded-lg" />
        </Field>
      </div>

      <Field label="Would you tell a clanmate to use Anvil?">
        <div className="grid grid-cols-3 gap-2">
          {RECOMMEND_CHOICES.map((r) => (
            <button key={r} type="button" aria-pressed={recommend === r} onClick={() => setRecommend(recommend === r ? '' : r)} className={`min-h-11 rounded-lg border text-sm font-medium transition-colors ${recommend === r ? chipOn : chipOff}`}>
              {r}
            </button>
          ))}
        </div>
      </Field>

      {!signedIn && (
        <Field label="Discord name" hint="Optional, only if you want a reply" htmlFor="fb-contact">
          <Input id="fb-contact" value={contact} onChange={(e) => setContact(e.target.value)} maxLength={120} placeholder="e.g. zezima" className="h-11 rounded-lg" />
        </Field>
      )}

      <Honeypot value={hp} onChange={setHp} />
      <SubmitRow busy={busy} label="Send feedback" error={error} />
      <OtherForms current="feedback" />
    </form>
  );
}

// ── Feature request ──────────────────────────────────────────────────────────────────────────────

interface Similar {
  id: number;
  subject: string;
  votes: number;
  voted: boolean;
}

export function FeatureForm({ signedIn, from }: FormProps) {
  const [subject, setSubject] = useState('');
  const [today, setToday] = useState('');
  const [impact, setImpact] = useState('');
  const [audience, setAudience] = useState<string[]>([]);
  const [images, setImages] = useState<string[]>([]);
  const [contact, setContact] = useState('');
  const [hp, setHp] = useState('');
  const [similar, setSimilar] = useState<Similar[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<'' | 'sent' | 'voted'>('');

  // Look for close matches as they type, so a duplicate can be a vote instead.
  useEffect(() => {
    if (!signedIn || subject.trim().length < 8) return;
    const t = setTimeout(async () => {
      const res = await clanFetch(`/api/feedback/similar?q=${encodeURIComponent(subject)}`);
      const data = await res.json().catch(() => ({ items: [] }));
      setSimilar(Array.isArray(data.items) ? data.items : []);
    }, 450);
    return () => clearTimeout(t);
  }, [subject, signedIn]);

  async function vote(id: number) {
    const res = await clanFetch(`/api/feedback/${id}/vote`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setError(data.error || 'Could not vote.');
    setSimilar(similar.map((s) => (s.id === id ? { ...s, voted: data.voted, votes: s.votes + (data.voted ? 1 : -1) } : s)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!subject.trim()) return setError('Say what you want to be able to do.');
    setBusy(true);
    setError('');
    const err = await send('feature', { subject, details: { today, impact, audience }, attachments: images, contact, website: hp }, from);
    setBusy(false);
    if (err) setError(err);
    else setDone('sent');
  }

  if (done)
    return (
      <Done
        text={done === 'voted' ? 'Vote counted.' : 'Request sent.'}
        onAgain={() => {
          setSubject('');
          setToday('');
          setImpact('');
          setAudience([]);
          setImages([]);
          setSimilar([]);
          setDone('');
        }}
      />
    );

  return (
    <form onSubmit={submit} className="relative space-y-7">
      {!signedIn && <SignedOutBanner returnTo="/feedback/feature" />}
      <Header eyebrow="Feature request" title="What should Anvil do next?" intro="Tell us the problem, not just the button. It helps us build the right thing." />

      <Field label="I want to…" required htmlFor="fb-want">
        <Input id="fb-want" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={160} placeholder="e.g. move a late sign-up onto a team without redoing the draft" className="h-11 rounded-lg text-[15px]" />
      </Field>

      {signedIn && subject.trim().length >= 8 && similar.length > 0 && (
        <div className="space-y-2.5 rounded-xl border border-tile-border bg-card-bg px-4 py-3.5">
          <p className="text-sm text-text-muted">Others asked for something close. Add your vote instead?</p>
          {similar.map((s) => (
            <div key={s.id} className="flex items-center gap-3">
              <span className="flex-1 text-sm">{s.subject}</span>
              <span className="text-xs text-text-dim">{s.votes === 1 ? '1 vote' : `${s.votes} votes`}</span>
              <button
                type="button"
                aria-pressed={s.voted}
                onClick={() => void vote(s.id)}
                className={`min-h-9 rounded-lg border px-3 text-sm font-medium ${s.voted ? chipOn : 'border-card-border bg-tile-bg text-gold'}`}
              >
                {s.voted ? 'Voted' : 'Me too'}
              </button>
            </div>
          ))}
          {similar.some((s) => s.voted) && (
            <button type="button" onClick={() => setDone('voted')} className="text-sm text-gold underline-offset-2 hover:underline">
              That covers it, I’m done
            </button>
          )}
        </div>
      )}

      <Field label="How do you handle it today?" htmlFor="fb-today">
        <Textarea id="fb-today" value={today} onChange={(e) => setToday(e.target.value)} maxLength={3000} placeholder="Optional" className="rounded-lg" />
      </Field>

      <Field label="How much would it help?">
        <div className="grid grid-cols-3 gap-2">
          {FEATURE_IMPACTS.map((m) => (
            <button
              key={m.value}
              type="button"
              aria-pressed={impact === m.value}
              onClick={() => setImpact(impact === m.value ? '' : m.value)}
              className={`flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-lg border px-1 text-sm font-medium transition-colors ${impact === m.value ? chipOn : `${chipOff} text-foreground`}`}
            >
              {m.value}
              <span className="text-xs font-normal text-text-muted">{m.hint}</span>
            </button>
          ))}
        </div>
      </Field>

      <Field label="Who is it for?" hint="Pick any">
        <Chips round options={FEATURE_AUDIENCES} value={audience} onToggle={(v) => setAudience(toggle(audience, v))} />
      </Field>

      <Field label="A sketch or example" hint="Optional">
        <ImageDrop urls={images} setUrls={setImages} />
      </Field>

      {!signedIn && (
        <Field label="Discord name" hint="Optional, so we can ask follow-ups" htmlFor="fb-contact">
          <Input id="fb-contact" value={contact} onChange={(e) => setContact(e.target.value)} maxLength={120} placeholder="e.g. zezima" className="h-11 rounded-lg" />
        </Field>
      )}

      <Honeypot value={hp} onChange={setHp} />
      <SubmitRow busy={busy} label="Send request" error={error} />
      <OtherForms current="feature" />
    </form>
  );
}
