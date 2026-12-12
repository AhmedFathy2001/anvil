'use client';

import { useCallback, useEffect, useState } from 'react';

import ChipsInput from '@/components/ChipsInput';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import type { ModPanel } from '@/lib/liveMod';
import { BLOCKED_WORDS_MAX, BLOCKED_WORD_MAX, CHAT_MODE_HINTS, SLOW_MODES, slowLabel, timeLeftLabel, type ChatMode } from '@/lib/liveModRules';
import { agoLabel } from '@/lib/liveViewerRules';

/**
 * The live rail's Moderation tab, for the streamer and their mods (GET/POST /api/live/:key/mod; every
 * act is checked there). Chat settings first (slow mode, who may chat), then who is held back with
 * their time left, the streamer's blocked words and mods, and what was done on this stream.
 */
export default function LiveModPanel({ streamKey, onChanged }: { streamKey: string; onChanged?: () => void }) {
  const [p, setP] = useState<ModPanel | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string[] | null>(null);
  const [pick, setPick] = useState('');

  const load = useCallback(async () => {
    const r = await clanFetch(`/api/live/${streamKey}/mod`, { cache: 'no-store' }).catch(() => null);
    const j = r?.ok ? ((await r.json().catch(() => null)) as ModPanel | null) : null;
    if (j) setP(j);
  }, [streamKey]);

  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (!document.hidden) await load();
      if (!stop) t = setTimeout(loop, 8_000);
    };
    void loop();
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [load]);

  const act = async (body: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    const r = await clanFetch(`/api/live/${streamKey}/mod`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) {
      setErr(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Could not reach Anvil.');
      return false;
    }
    await load();
    onChanged?.();
    return true;
  };

  if (!p) return <p className="px-4 py-6 text-center text-xs text-text-muted">Loading moderation…</p>;
  const owner = p.role === 'owner';
  const draft = words ?? p.settings.words;
  const wordsDirty = words != null && words.join('\n') !== p.settings.words.join('\n');

  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-testid="live-mod">
      {err && (
        <p className="sticky top-0 z-10 border-b border-accent-red/30 bg-brown-dark px-4 py-2 text-xs text-accent-red" role="alert">
          {err}
        </p>
      )}
      <Section title="Chat">
        <Field label="Slow mode" hint={p.settings.slowS ? `Viewers wait ${p.settings.slowS} s between lines. You and your mods don’t.` : 'Viewers can chat as fast as the flood guard lets them.'}>
          <Segmented
            ariaLabel="Slow mode"
            value={String(p.settings.slowS)}
            options={SLOW_MODES.map((s) => ({ value: String(s), label: slowLabel(s) }))}
            disabled={busy}
            onPick={(v) => void act({ action: 'slow', slowS: Number(v) })}
            testid="live-mod-slow"
          />
        </Field>
        <Field label="Who can chat" hint={p.modeChoices.find((c) => c.value === p.settings.mode && c.why)?.why ?? CHAT_MODE_HINTS[p.settings.mode]}>
          <Segmented
            ariaLabel="Who can chat"
            value={p.settings.mode}
            options={p.modeChoices.map((c) => ({ value: c.value, label: c.label, disabled: c.disabled, title: c.why ?? CHAT_MODE_HINTS[c.value as ChatMode] }))}
            disabled={busy}
            onPick={(v) => void act({ action: 'mode', mode: v })}
            testid="live-mod-mode"
          />
        </Field>
      </Section>

      <Section title="Held back" count={p.bans.length}>
        {p.bans.length === 0 ? (
          <Empty>No one is timed out or banned from your chats.</Empty>
        ) : (
          <ul className="divide-y divide-card-border/60" data-testid="live-mod-bans">
            {p.bans.map((b) => (
              <li key={b.userId} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-foreground">{b.name}</span>
                  <span className={`block text-[11px] ${b.kind === 'ban' ? 'text-accent-red/90' : 'text-text-muted'}`}>
                    {b.kind === 'ban' ? 'Banned' : `Timed out, ${timeLeftLabel(b.until, p.now)}`}
                    {b.by ? `, by ${b.by}` : ''}
                  </span>
                </span>
                <SmallButton disabled={busy} onClick={() => void act({ action: 'lift', userId: b.userId })}>
                  {b.kind === 'ban' ? 'Unban' : 'Lift'}
                </SmallButton>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Blocked words" count={p.settings.words.length}>
        {owner ? (
          <>
            <ChipsInput value={draft} onChange={(w) => setWords(w.slice(0, BLOCKED_WORDS_MAX))} maxTagLength={BLOCKED_WORD_MAX} placeholder="Type a word, then Enter" ariaLabel="Blocked words" />
            <div className="mt-2 flex items-center gap-2">
              <p className="flex-1 text-[11px] text-text-muted">
                A line holding any of these, anywhere, isn&rsquo;t sent. {draft.length} of {BLOCKED_WORDS_MAX}.
              </p>
              {wordsDirty && (
                <>
                  <SmallButton disabled={busy} onClick={() => setWords(null)}>
                    Undo
                  </SmallButton>
                  <SmallButton gold disabled={busy} onClick={() => void act({ action: 'words', words: draft }).then((ok) => ok && setWords(null))} testid="live-mod-words-save">
                    Save
                  </SmallButton>
                </>
              )}
            </div>
          </>
        ) : (
          <Empty>{p.settings.words.length ? `${p.settings.words.length} words are blocked. The streamer keeps the list.` : 'The streamer hasn’t blocked any words.'}</Empty>
        )}
      </Section>

      {owner && p.mods && (
        <Section title="Mods" count={p.mods.length}>
          {p.mods.length === 0 ? (
            <Empty>No mods yet. Pick someone who chatted on this stream.</Empty>
          ) : (
            <ul className="divide-y divide-card-border/60" data-testid="live-mod-mods">
              {p.mods.map((m) => (
                <li key={m.userId} className="flex items-center gap-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{m.name}</span>
                  {m.source === 'stream' ? (
                    <SmallButton disabled={busy} onClick={() => void act({ action: 'removeMod', userId: m.userId })}>
                      Remove
                    </SmallButton>
                  ) : (
                    <span className="text-[11px] text-text-muted" title="Staff of your creator space are mods on your streams. Change that in the space’s settings.">
                      Space staff
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex items-center gap-2">
            <Select
              value={pick}
              onChange={setPick}
              options={(p.chatters ?? []).map((c) => ({ value: String(c.userId), label: c.name }))}
              placeholder={p.chatters?.length ? 'Pick from the chat' : 'No one has chatted yet'}
              disabled={busy || !p.chatters?.length}
              ariaLabel="Add a mod"
              className="min-w-0 flex-1"
            />
            <SmallButton gold disabled={busy || !pick} onClick={() => void act({ action: 'addMod', userId: Number(pick) }).then((ok) => ok && setPick(''))} testid="live-mod-add">
              Make mod
            </SmallButton>
          </div>
        </Section>
      )}

      <Section title="Log" last>
        {p.log.length === 0 ? (
          <Empty>Nothing done on this stream yet.</Empty>
        ) : (
          <ol className="space-y-1.5" data-testid="live-mod-log">
            {p.log.map((l) => (
              <li key={l.id} className="grid grid-cols-[3.2rem_1fr] gap-2 text-[12px] leading-snug">
                <span className="font-mono text-[11px] tabular-nums text-text-muted">{agoLabel(Date.parse(l.at), p.now)}</span>
                <span className="text-foreground/85">{l.text}</span>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </div>
  );
}

function Section({ title, count, children, last = false }: { title: string; count?: number; children: React.ReactNode; last?: boolean }) {
  return (
    <section className={`px-4 py-3.5 ${last ? '' : 'border-b border-card-border'}`}>
      <h3 className="mb-2.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-text-muted">
        <span aria-hidden className="h-3 w-0.5 rounded-full bg-gold" />
        {title}
        {count != null && count > 0 && <span className="font-normal tabular-nums tracking-normal text-gold/80">{count}</span>}
      </h3>
      {children}
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="mb-3 last:mb-0">
      <p className="mb-1.5 text-xs text-foreground/90">{label}</p>
      {children}
      <p className="mt-1.5 text-[11px] leading-snug text-text-muted">{hint}</p>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-text-muted">{children}</p>;
}

/** A row of choices, one picked: the Moderation tab's settings. */
export function Segmented({
  value,
  options,
  onPick,
  disabled,
  ariaLabel,
  testid,
}: {
  value: string;
  options: { value: string; label: string; disabled?: boolean; title?: string }[];
  onPick: (v: string) => void;
  disabled?: boolean;
  ariaLabel: string;
  testid?: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="flex rounded-lg border border-card-border bg-black/20 p-0.5" data-testid={testid}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            title={o.title}
            disabled={disabled || o.disabled}
            onClick={() => !on && onPick(o.value)}
            className={`h-7 flex-1 rounded-md px-1.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed ${
              on ? 'bg-gold/20 text-gold shadow-[inset_0_0_0_1px_rgba(212,175,55,0.45)]' : 'text-text-muted hover:text-foreground disabled:opacity-40'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function SmallButton({ children, onClick, disabled, gold = false, testid }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; gold?: boolean; testid?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testid}
      className={`inline-flex h-7 shrink-0 items-center rounded-md border px-2.5 text-[11px] font-semibold disabled:opacity-50 ${
        gold ? 'border-gold/50 text-gold hover:bg-gold/10' : 'border-card-border text-foreground/80 hover:border-gold/50 hover:text-gold'
      }`}
    >
      {children}
    </button>
  );
}
