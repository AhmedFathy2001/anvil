'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import RoleSelect from '@/components/RoleSelect';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';

export interface PingValue {
  roleId: string;
  onStart: boolean;
  onEnd: boolean;
  postStart: boolean;
  postEnd: boolean;
}

export const DEFAULT_PING: PingValue = { roleId: '', onStart: false, onEnd: false, postStart: true, postEnd: true };

/** What a choice saves: a ping needs a role and a post to go on. */
export function pingPayload(v: PingValue) {
  return {
    pingRoleId: v.roleId || null,
    pingOnStart: !!v.roleId && v.postStart && v.onStart,
    pingOnEnd: !!v.roleId && v.postEnd && v.onEnd,
    postOnStart: v.postStart,
    postOnEnd: v.postEnd,
  };
}

type PostChoice = 'ping' | 'post' | 'off';
const CHOICES: { value: PostChoice; label: string }[] = [
  { value: 'ping', label: 'Post and ping' },
  { value: 'post', label: 'Post, no ping' },
  { value: 'off', label: "Don't post" },
];
const choiceOf = (post: boolean, ping: boolean): PostChoice => (!post ? 'off' : ping ? 'ping' : 'post');

/**
 * What a competition's start and end each do in Discord: post and ping a role, just post, or nothing.
 * One role serves both. The daily and halfway posts never ping: a role pinged every day stops being read.
 */
export function CompetitionPingFields({ value, onChange, disabled }: { value: PingValue; onChange: (v: PingValue) => void; disabled?: boolean }) {
  const pings = (value.postStart && value.onStart) || (value.postEnd && value.onEnd);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0">
          <span className="mb-1.5 block text-sm font-medium text-foreground/70">Discord post when it starts</span>
          <Select
            value={choiceOf(value.postStart, value.onStart)}
            onChange={(c) => onChange({ ...value, postStart: c !== 'off', onStart: c === 'ping' })}
            options={CHOICES}
            ariaLabel="Discord post when it starts"
            disabled={disabled}
          />
        </div>
        <div className="min-w-0">
          <span className="mb-1.5 block text-sm font-medium text-foreground/70">Discord post when it ends</span>
          <Select
            value={choiceOf(value.postEnd, value.onEnd)}
            onChange={(c) => onChange({ ...value, postEnd: c !== 'off', onEnd: c === 'ping' })}
            options={CHOICES}
            ariaLabel="Discord post when it ends"
            disabled={disabled}
          />
        </div>
      </div>
      {pings && (
        <div className="min-w-0">
          <span className="mb-1.5 block text-sm font-medium text-foreground/70">Role to ping</span>
          <RoleSelect value={value.roleId} onChange={(roleId) => onChange({ ...value, roleId })} noneLabel="Pick a role" ariaLabel="Role to ping" />
          {!value.roleId && <p className="mt-1.5 text-[13px] text-amber-300">Pick a role, or it posts without a ping.</p>}
        </div>
      )}
      <p className="text-xs text-text-muted">The daily and halfway posts have their own switches and never ping. A repeating competition keeps these choices.</p>
    </div>
  );
}

/** The same choice on a competition that exists: its own card and save, like "Which game counts". */
export function WeeklyPingPanel({ competitionId, initial }: { competitionId: number; initial: PingValue }) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const dirty = value.roleId !== saved.roleId || value.onStart !== saved.onStart || value.onEnd !== saved.onEnd || value.postStart !== saved.postStart || value.postEnd !== saved.postEnd;

  async function save() {
    const sent = pingPayload(value);
    setSaving(true);
    setMessage(null);
    try {
      const res = await clanFetch(`/api/admin/weekly/${competitionId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sent),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: 'error', text: data.error || 'Could not save.' });
        return;
      }
      // As it was saved: "Post and ping" with no role picked is a post without a ping.
      const now = { ...value, onStart: sent.pingOnStart, onEnd: sent.pingOnEnd };
      setSaved(now);
      setValue(now);
      setMessage({ type: 'success', text: 'Saved.' });
      router.refresh();
    } catch {
      setMessage({ type: 'error', text: 'Could not save.' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id="weekly-ping" className="scroll-mt-24 rounded-xl border border-card-border bg-card-bg p-5">
      <h2 className="mb-4 flex items-center gap-2 font-semibold">
        <span className="h-5 w-1 rounded-full bg-gold" />
        Discord posts
      </h2>
      <CompetitionPingFields value={value} onChange={setValue} disabled={saving} />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={!dirty || saving}
          className="min-h-10 rounded-lg bg-gold px-4 text-sm font-semibold text-black disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
        {message && <span className={`text-sm ${message.type === 'error' ? 'text-red-400' : 'text-green-400'}`}>{message.text}</span>}
      </div>
    </section>
  );
}
