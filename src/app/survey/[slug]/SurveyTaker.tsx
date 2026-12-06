'use client';

import { useEffect, useRef, useState } from 'react';
import Textarea from '@/components/Textarea';
import { answeredCount, type AnswerMap, type AnswerValue, type PlatformQuestion } from '@/lib/platformSurvey';

interface Props {
  slug: string;
  title: string;
  intro: string | null;
  questions: PlatformQuestion[];
  initialAnswers: AnswerMap;
  completed: boolean;
  open: boolean;
  preview: boolean;
  who: string;
}

// Answering one of Anvil's surveys. Every tap saves (debounced), so closing the tab halfway loses
// nothing; Done marks it finished. Big tap targets: most people open this from a Discord link on a
// phone.
export default function SurveyTaker({ slug, title, intro, questions, initialAnswers, completed, open, preview, who }: Props) {
  const [answers, setAnswers] = useState<AnswerMap>(initialAnswers);
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = useState('');
  const [done, setDone] = useState(completed);
  const dirty = useRef(false);
  const latest = useRef(answers);
  useEffect(() => {
    latest.current = answers;
  }, [answers]);
  const canSave = open && !preview;

  async function save(complete: boolean): Promise<boolean> {
    if (!canSave) return true;
    setSaving('saving');
    const res = await fetch(`/api/surveys/${encodeURIComponent(slug)}/respond`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers: latest.current, complete }),
    });
    if (res.ok) {
      setSaving('saved');
      return true;
    }
    setSaving('error');
    setError((await res.json().catch(() => ({}))).error || 'Could not save. Check your connection.');
    return false;
  }

  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(() => void save(false), 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers]);

  function set(q: PlatformQuestion, v: AnswerValue | undefined) {
    dirty.current = true;
    setError('');
    setAnswers((a) => {
      const next = { ...a };
      if (v === undefined || (Array.isArray(v) && v.length === 0) || v === '') delete next[q.id];
      else next[q.id] = v;
      return next;
    });
  }

  function toggleMulti(q: PlatformQuestion, o: string) {
    const cur = Array.isArray(answers[q.id]) ? (answers[q.id] as string[]) : [];
    if (cur.includes(o)) return set(q, cur.filter((x) => x !== o));
    const next = [...cur, o];
    // At the limit, the oldest pick makes room for the new one.
    set(q, q.maxPicks && next.length > q.maxPicks ? next.slice(-q.maxPicks) : next);
  }

  async function finish() {
    setError('');
    const missing = questions.find((q) => q.required && answers[q.id] === undefined);
    if (missing) return setError(`“${missing.prompt}” needs an answer.`);
    if (await save(true)) setDone(true);
  }

  const answered = answeredCount(questions, answers);
  const pct = questions.length ? Math.round((answered / questions.length) * 100) : 0;

  if (done && canSave) {
    return (
      <div className="rounded-xl border border-accent-green/30 bg-accent-green/10 p-8 text-center">
        <p className="display mb-1 text-2xl font-semibold text-accent-green-light">Thank you</p>
        <p className="mb-4 text-sm text-text-muted">Your answers are in. They shape what we build next.</p>
        <button type="button" onClick={() => setDone(false)} className="text-sm text-gold underline-offset-2 hover:underline">
          Change my answers
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="sticky top-0 z-10 -mx-4 mb-5 border-b border-card-border-soft bg-background/95 px-4 pb-2.5 pt-3 backdrop-blur">
        <div className="mb-2 flex justify-between text-xs text-text-muted">
          <span className="truncate pr-3">{title}</span>
          <span className="flex-none">
            {answered} of {questions.length} answered
            {saving === 'saving' ? ', saving…' : saving === 'saved' ? ', saved' : ''}
          </span>
        </div>
        <div className="h-1 rounded bg-card-border-soft">
          <div className="h-1 rounded bg-gold transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="space-y-5">
        <div className="space-y-1.5">
          {preview && <p className="rounded-lg border border-gold/30 bg-gold/10 px-3 py-2 text-sm text-gold">Draft preview. Only staff can see this, and nothing is saved.</p>}
          {!open && !preview && <p className="rounded-lg border border-card-border bg-card-bg px-3 py-2 text-sm text-text-muted">This survey is closed. Thanks for looking.</p>}
          <h1 className="display text-3xl font-semibold leading-tight text-gold">{title}</h1>
          {intro && <p className="whitespace-pre-line text-sm leading-relaxed text-text-muted">{intro}</p>}
          <p className="text-xs text-text-dim">
            Answering as {who}. Every tap saves.{' '}
            {/* Signing out is the platform's, and a real navigation. */}
            <a href={`/api/auth/logout?return=${encodeURIComponent(`/survey/${slug}`)}`} /* clan-prefix: platform */ className="text-gold hover:text-gold-light">
              Not you?
            </a>
          </p>
        </div>

        {questions.map((q) => (
          <fieldset key={q.id} disabled={!canSave && !preview} className="space-y-3 rounded-xl border border-card-border bg-card-bg p-4">
            <legend className="float-left mb-3 w-full text-[15px] leading-snug">
              {q.prompt}
              {q.required && <span className="text-accent-red"> *</span>}
              {q.type === 'multi' && q.maxPicks ? <span className="text-text-dim"> Pick up to {q.maxPicks}</span> : q.type === 'multi' ? <span className="text-text-dim"> Pick any</span> : null}
            </legend>

            {(q.type === 'agree' || q.type === 'rating') && (
              <div className="clear-both">
                <div className="grid grid-cols-5 gap-1.5">
                  {[1, 2, 3, 4, 5].map((n) => {
                    const on = answers[q.id] === n;
                    return (
                      <button
                        key={n}
                        type="button"
                        aria-pressed={on}
                        aria-label={`${n} of 5`}
                        onClick={() => set(q, on ? undefined : n)}
                        className={`h-11 rounded-lg border text-[15px] font-semibold transition-colors ${on ? 'border-gold bg-gold text-background' : 'border-tile-border bg-tile-bg text-text-muted hover:border-gold/40'}`}
                      >
                        {n}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-1.5 flex justify-between text-[11px] text-text-muted">
                  <span>{q.type === 'agree' ? 'Disagree' : 'Poor'}</span>
                  <span>{q.type === 'agree' ? 'Agree' : 'Great'}</span>
                </div>
              </div>
            )}

            {(q.type === 'single' || q.type === 'multi') && (
              <div className="clear-both flex flex-col gap-1.5">
                {q.options.map((o) => {
                  const on = q.type === 'single' ? answers[q.id] === o : Array.isArray(answers[q.id]) && (answers[q.id] as string[]).includes(o);
                  return (
                    <button
                      key={o}
                      type="button"
                      aria-pressed={on}
                      onClick={() => (q.type === 'single' ? set(q, on ? undefined : o) : toggleMulti(q, o))}
                      className={`min-h-11 rounded-lg border px-3 text-left text-sm font-medium transition-colors ${on ? 'border-gold bg-gold/15 text-gold-light' : 'border-card-border bg-tile-bg hover:border-gold/40'}`}
                    >
                      {o}
                    </button>
                  );
                })}
              </div>
            )}

            {q.type === 'text' && (
              <Textarea
                aria-label={q.prompt}
                rows={3}
                maxLength={4000}
                placeholder={q.required ? '' : 'Optional'}
                value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''}
                onChange={(e) => set(q, e.target.value)}
                className="clear-both rounded-lg"
              />
            )}
          </fieldset>
        ))}

        {error && <p className="text-sm text-accent-red">{error}</p>}
        {canSave && (
          <button type="button" onClick={() => void finish()} className="h-12 w-full rounded-xl bg-gold text-base font-semibold text-background transition-colors hover:bg-gold-light">
            Done
          </button>
        )}
      </div>
    </div>
  );
}
