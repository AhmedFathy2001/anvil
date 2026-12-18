'use client';

import ChipsInput from '@/components/ChipsInput';
import { useEffect, useRef, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import BetaTag from '@/components/BetaTag';
import CollapsibleSection from '@/components/CollapsibleSection';
import Select from '@/components/Select';
import Input from '@/components/Input';
import LevelRulesEditor from '@/components/LevelRulesEditor';
import type { EmissionSettingsView, EmissionState } from '@/lib/emissionSettings';
import { CA_TIERS, DIARY_TIERS, QUEST_TIERS, NOTIFY_DEFAULTS, DROP_MINIMUMS, PLATFORM_DROP_DEFAULTS, PLATFORM_TIER_DEFAULTS, type NotifyPrefs, type ShotHide } from '@/lib/notifyPrefs';
import type { LevelPostsChoice, MilestoneRules } from '@/lib/levelRules';
import { HOOK_KIND_LABELS } from '@/lib/webhookKinds';
import { useUnsavedChanges, UnsavedIndicator } from '@/components/UnsavedChanges';
import AnnounceKindsEditor from '@/components/AnnounceKindsEditor';
import type { PersonalKinds } from '@/lib/notifyKinds';
import {
  CLIP_KINDS,
  CLIP_KIND_LABELS,
  CLIP_TOP_TIER,
  CLIPS_GUIDE_HREF,
  PER_WINDOW_CONFIRM,
  SOURCE_RECORD_GUIDE_HREF,
  clipLimitsFor,
  clipsPerWindow,
  perWindowNeedsConfirm,
  REPLAY_AFTER,
  REPLAY_BEFORE,
  REPLAY_SOUND_LABELS,
  REPLAY_SOUND_MODES,
  readReplaySoundMode,
  type ClipPrefs,
} from '@/lib/clipRules';
import Slider from '@/components/Slider';
import { CLIP_EXPIRY_GRACE_MS, clipStorageSummary, formatClipBytes } from '@/lib/clipStorageRules';
import ClanLink from '@/components/ClanLink';
import { useDialog } from '@/components/Confirm';
import { Switch } from './_client';
import { SUPPORTER_HREF } from './_ui';
import { HIDE_CHOICES, HIDE_KEYS } from '@/lib/replay3d/privacy';
import { CHAT_KINDS, CHAT_KIND_LABELS, chatShown } from '@/lib/chatShowRules';
import { LIVE_DELAYS, LIVE_VISIBILITIES, LIVE_VISIBILITY_LABELS, delayLabel, readLiveDelay, readLiveVisibility } from '@/lib/liveStreamRules';

const KIND_LABELS: Record<string, string> = HOOK_KIND_LABELS;
const KINDS = Object.keys(KIND_LABELS);

const LEVEL_POSTS_OPTIONS: { value: LevelPostsChoice; label: string }[] = [
  { value: 'clan', label: 'Clan rules' },
  { value: 'ninetyNinesAndMax', label: 'Only 99s & max' },
  { value: 'off', label: 'Off' },
];

const STATE_OPTIONS = [
  { value: 'default', label: 'Default' },
  { value: 'always', label: 'Always announce' },
  { value: 'never', label: 'Never' },
];

/** Shared state for the panels below: each PATCH returns the whole view, so they stay in step. */
function useEmissions(initial: EmissionSettingsView) {
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/profile/emissions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error || 'That didn’t work.');
      else setView(data as EmissionSettingsView);
    } catch {
      setError('Network error.');
    } finally {
      setBusy(false);
    }
  }
  return { view, setView, busy, error, patch };
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-400">{error}</div>
  ) : null;
}

/**
 * "Where do my announcements go" — the account-wide half of lib/emissionRouting, on /settings.
 *
 * The distinction the copy leans on, because it is the one people get wrong: this is about the SOCIAL
 * stuff — drops, pets, deaths, combat achievements. A bingo submission is EVIDENCE and always reaches
 * the clan running the board; nothing here can send it somewhere else or hold it back.
 */
export function AnnouncementsGeneral({ initial }: { initial: EmissionSettingsView }) {
  const { view, busy, error, patch } = useEmissions(initial);
  return (
    <div className="grid gap-5">
      <ErrorLine error={error} />
      <Checkbox
        // Shown as "sharing on"; stored as its inverse (users.block_guest_emissions, true = quiet).
        checked={!view.blockGuestEmissions}
        onChange={(v) => patch({ blockGuestEmissions: !v })}
        disabled={busy}
        label="Post my drops and levels in clans where I am a guest"
        description="On unless you turn it off. Covers drops, pets, deaths, levels and achievements. Your own clan always posts, and bingo proofs always reach the board. To allow or mute one clan, use each character's page."
      />
      {/* Level posts in clan channels — stricter-only on top of each clan's own rules. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Level posts in clan channels</p>
          <p className="text-[12px] text-text-muted">
            Your clans decide which level-ups and XP milestones get posted; you can turn yours down, not up.
          </p>
        </div>
        <Select
          value={view.levelPostsClan}
          onChange={(v) => patch({ levelPostsClan: v })}
          options={LEVEL_POSTS_OPTIONS}
          disabled={busy}
          ariaLabel="Level posts in clan channels"
          className="w-48 shrink-0"
        />
      </div>
    </div>
  );
}

/**
 * One character's announcement routing, per clan: guest clans (and clans it was pointed at) with
 * their override, plus "also announce to" one of the person's member clans. Null when there is
 * nothing to choose — a character only in its own clan always announces there.
 */
export function CharacterAnnouncements({ initial, accountId }: { initial: EmissionSettingsView; accountId: number }) {
  const { view, busy, error, patch } = useEmissions(initial);
  const a = view.accounts.find((x) => x.accountId === accountId);
  if (!a) return null;
  const pointable = view.memberClans.filter(
    (mc) => mc.clanId !== a.memberClan?.clanId && !a.clans.some((c) => c.clanId === mc.clanId),
  );
  if (a.clans.length === 0 && pointable.length === 0) {
    return (
      <p className="text-[13px] text-text-muted">
        {a.memberClan ? <>Announces in {a.memberClan.name}, its own clan. Nothing else to choose.</> : <>Not in a clan, so nothing announces anywhere.</>}
      </p>
    );
  }
  return (
    <div className="grid gap-2">
      <ErrorLine error={error} />
      {a.memberClan && (
        <div className="flex items-center justify-between gap-3 text-[13px]">
          <span>
            {a.memberClan.name} <span className="ml-1 text-[11px] text-text-muted">its own clan</span>
          </span>
          <span className="w-44 text-right text-[12px] text-text-muted">Always</span>
        </div>
      )}
      {a.clans.map((c) => (
        <div key={c.clanId} className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate text-[13px]">
            {c.name}
            <span className="ml-1.5 text-[11px] text-text-muted">{c.seat === 'guest' ? 'guest' : 'pointed here'}</span>
          </span>
          <Select
            value={c.state}
            onChange={(v) => patch({ accountId: a.accountId, clanId: c.clanId, state: v as EmissionState })}
            options={STATE_OPTIONS}
            disabled={busy}
            ariaLabel={`Announcements for ${a.rsn} in ${c.name}`}
            className="w-44 shrink-0"
          />
        </div>
      ))}
      {pointable.length > 0 && (
        <div className="mt-1 flex items-center justify-between gap-3">
          <span className="min-w-0 truncate text-[12px] text-text-muted">Also announce to a clan you&rsquo;re a member of:</span>
          <Select
            value=""
            onChange={(v) => v && patch({ accountId: a.accountId, clanId: Number(v), state: 'always' })}
            options={[{ value: '', label: 'Add…' }, ...pointable.map((mc) => ({ value: String(mc.clanId), label: mc.name }))]}
            disabled={busy}
            ariaLabel={`Point ${a.rsn} at a clan you are a member of`}
            className="w-44 shrink-0"
          />
        </div>
      )}
    </div>
  );
}

/** Personal Discord webhooks and the level rules that apply to them. */
export function WebhooksPanel({ initial }: { initial: EmissionSettingsView }) {
  const { view, setView, busy, error, patch } = useEmissions(initial);
  return (
    <div className="grid gap-5">
      <ErrorLine error={error} />
      <WebhookSection view={view} onChange={setView} />
      <PersonalLevelRules
        initial={view.personalLevelRules}
        hasLevelHook={view.webhooks.some((h) => h.kinds.includes('levels'))}
        busy={busy}
        onSave={(rules) => patch({ personalLevelRules: rules })}
      />
    </div>
  );
}

function WebhookSection({
  view,
  onChange,
}: {
  view: EmissionSettingsView;
  onChange: (v: EmissionSettingsView) => void;
}) {
  const [url, setUrl] = useState('');
  const [kinds, setKinds] = useState<Set<string>>(new Set(KINDS));
  const [minValue, setMinValue] = useState('');
  const [minDropRarity, setMinDropRarity] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The list is refreshed from the emissions view; keep a local copy so add/remove feel instant.
  const [hooks, setHooks] = useState(view.webhooks);

  async function add() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/profile/webhooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, kinds: [...kinds], minValue: minValue || null, minDropRarity: minDropRarity || null }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error || 'Could not add that.');
      else {
        setHooks((h) => [...h, data.webhook]);
        onChange({ ...view, webhooks: [...hooks, data.webhook] });
        setUrl('');
        setMinValue('');
        setMinDropRarity('');
      }
    } catch {
      setError('Network error.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number) {
    const res = await fetch(`/api/profile/webhooks/${id}`, { method: 'DELETE' });
    if (res.ok) {
      const next = hooks.filter((h) => h.id !== id);
      setHooks(next);
      onChange({ ...view, webhooks: next });
    }
  }

  return (
    <div>
            <p className="mb-3 mt-0.5 max-w-[70ch] text-[12.5px] text-text-muted">
        Send copies of your notifications to your own Discord channels, independent of any clan. Paste a
        webhook from a channel&rsquo;s Integrations → Webhooks. Pick which kinds post to each one; a drop
        filter you leave blank follows your own drop settings.
      </p>

      {hooks.length > 0 && (
        <ul className="mb-3 grid gap-1.5">
          {hooks.map((h) => (
            <li key={h.id} className="flex items-center justify-between gap-3 rounded-lg border border-card-border/60 bg-brown-dark/30 px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate text-[13px]">{h.label ?? maskUrl(h.url)}</span>
                <span className="block text-[11px] text-text-muted">
                  {h.kinds.map((k) => KIND_LABELS[k] ?? k).join(', ')}
                  {h.minValue != null ? ` · drops ≥ ${h.minValue.toLocaleString()} gp` : ''}
                  {h.minDropRarity != null ? ` · rarer than 1/${h.minDropRarity.toLocaleString()}` : ''}
                  {h.minDropMode ? ` · ${h.minDropMode === 'and' ? 'both' : 'either'}` : ''}
                </span>
                <HookFilters
                  hook={h}
                  onSaved={(next) => {
                    const list = hooks.map((x) => (x.id === h.id ? next : x));
                    setHooks(list);
                    onChange({ ...view, webhooks: list });
                  }}
                />
              </span>
              <button
                type="button"
                onClick={() => remove(h.id)}
                className="shrink-0 rounded-md border border-card-border px-2.5 py-1 text-[12px] text-text-muted transition-colors hover:border-red-500/40 hover:text-red-400"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="grid gap-2.5 rounded-lg border border-card-border/60 bg-brown-dark/30 p-3">
        <Input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://discord.com/api/webhooks/…"
          className="text-xs"
        />
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {KINDS.map((k) => (
            <Checkbox
              key={k}
              checked={kinds.has(k)}
              onChange={(on) =>
                setKinds((prev) => {
                  const next = new Set(prev);
                  if (on) next.add(k);
                  else next.delete(k);
                  return next;
                })
              }
              labelClassName="text-xs"
              label={KIND_LABELS[k]}
            />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-text-muted">Drops worth at least</span>
          <Input
            value={minValue}
            onChange={(e) => setMinValue(e.target.value)}
            inputMode="numeric"
            placeholder="your setting"
            className="w-28 text-xs"
          />
          <span className="text-[12px] text-text-muted">gp, or rarer than 1 in</span>
          <Input
            value={minDropRarity}
            onChange={(e) => setMinDropRarity(e.target.value)}
            inputMode="numeric"
            placeholder="your setting"
            className="w-28 text-xs"
          />
          <button
            type="button"
            onClick={add}
            disabled={busy || !url.trim() || kinds.size === 0}
            className="ml-auto rounded-lg bg-gold px-3.5 py-1.5 text-[13px] font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
          >
            Add webhook
          </button>
        </div>
        {error && <p className="text-[12px] text-red-400">{error}</p>}
      </div>
    </div>
  );
}

/** One webhook's own drop filters. Blank = follow your drop settings above; saved on blur. */
function HookFilters({ hook, onSaved }: { hook: EmissionSettingsView['webhooks'][number]; onSaved: (h: EmissionSettingsView['webhooks'][number]) => void }) {
  const [value, setValue] = useState(hook.minValue != null ? String(hook.minValue) : '');
  const [rarity, setRarity] = useState(hook.minDropRarity != null ? String(hook.minDropRarity) : '');
  const [mode, setMode] = useState<'or' | 'and' | null>(hook.minDropMode);
  const [error, setError] = useState<string | null>(null);
  const clean = (v: string) => v.replace(/[^0-9]/g, '');
  async function save(nextMode: 'or' | 'and' | null = mode) {
    const next = nextMode;
    const minValue = clean(value) || null;
    const minDropRarity = clean(rarity) || null;
    if ((minValue ? Number(minValue) : null) === hook.minValue && (minDropRarity ? Number(minDropRarity) : null) === hook.minDropRarity && next === hook.minDropMode) return;
    const res = await fetch(`/api/profile/webhooks/${hook.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ minValue, minDropRarity, minDropMode: next }),
    });
    if (!res.ok) return setError('Could not save that.');
    setError(null);
    onSaved({ ...hook, minValue: minValue ? Number(minValue) : null, minDropRarity: minDropRarity ? Number(minDropRarity) : null, minDropMode: next });
  }
  return (
    <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
      Drops worth at least
      <Input value={value} onChange={(e) => setValue(e.target.value)} onBlur={() => save()} inputMode="numeric" placeholder="your setting" aria-label="Webhook min drop value" className="w-24 px-2 py-1 text-[11px]" />
      gp · rarer than 1 in
      <Input value={rarity} onChange={(e) => setRarity(e.target.value)} onBlur={() => save()} inputMode="numeric" placeholder="your setting" aria-label="Webhook min drop rarity" className="w-24 px-2 py-1 text-[11px]" />
      <Select
        value={mode ?? 'inherit'}
        onChange={(v) => {
          const m = v === 'and' || v === 'or' ? v : null;
          setMode(m);
          void save(m);
        }}
        options={[
          { value: 'inherit', label: 'Value or rarity: my setting' },
          { value: 'or', label: 'Value or rarity: either' },
          { value: 'and', label: 'Value and rarity: both' },
        ]}
        ariaLabel="Webhook value and rarity"
        className="w-52 shrink-0"
      />
      {error && <span className="text-red-400">{error}</span>}
    </span>
  );
}

/** "Level posts on my webhooks" — the same controls as a clan's, free to be looser than any clan's. */
function PersonalLevelRules({
  initial,
  hasLevelHook,
  busy,
  onSave,
}: {
  initial: MilestoneRules;
  hasLevelHook: boolean;
  busy: boolean;
  onSave: (rules: MilestoneRules) => void;
}) {
  const [rules, setRules] = useState(initial);
  const dirty = JSON.stringify(rules) !== JSON.stringify(initial);
  useUnsavedChanges(dirty);
  return (
    <details className="group/lvl rounded-lg border border-card-border/60 bg-brown-dark/30">
      <summary className="flex cursor-pointer list-none select-none items-center gap-2 px-3.5 py-2.5 text-sm font-medium">
        <span className="text-text-muted transition-transform group-open/lvl:rotate-90" aria-hidden>
          ▸
        </span>
        Level posts on my webhooks
      </summary>
      <div className="grid gap-4 px-3.5 pb-3.5">
        <p className="max-w-[70ch] text-[12px] text-text-muted">
          {hasLevelHook
            ? 'Which level-ups and XP milestones go to your own webhooks that take “Levels & milestones”. Independent of your clans.'
            : 'None of your webhooks takes “Levels & milestones” yet — these apply once one does.'}
        </p>
        <LevelRulesEditor value={rules} onChange={setRules} disabled={busy} />
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onSave(rules)}
            disabled={busy || !dirty}
            className="rounded-lg bg-gold px-3.5 py-1.5 text-[13px] font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
          >
            Save
          </button>
          <UnsavedIndicator dirty={dirty} />
        </div>
      </div>
    </details>
  );
}

/** Show a webhook without its secret token — the id segment is enough to tell two apart. */
function maskUrl(url: string): string {
  const m = /webhooks\/(\d+)\//.exec(url);
  return m ? `Discord webhook …${m[1].slice(-4)}` : 'Discord webhook';
}

/** "Elite" for 'ELITE'; "All" / "Off" as they are. */
const tierWord = (t: string) => t.charAt(0) + t.slice(1).toLowerCase();
const DIARY_OPTIONS = DIARY_TIERS.map((t) => ({ value: t as string, label: t === 'EASY' ? 'Every tier' : `${tierWord(t)} and up` }));
/** The first option of a tier picker: follow the clan's default (or Anvil's), named. '' saves as null. */
const follow = (word: string | undefined, fallback: string) => ({ value: '', label: `Clan default (${tierWord(word ?? fallback)})` });
/** A picker's choices when the clan set that tier: the clan's own and stricter only (the list runs loosest first). */
const fromFloor = <O extends { value: string }>(options: O[], floor: string | undefined, on: boolean | undefined): O[] => {
  const at = on && floor ? options.findIndex((o) => o.value === floor) : -1;
  return at > 0 ? options.slice(at) : options;
};
const CA_OPTIONS = [
  ...CA_TIERS.map((t) => ({ value: t, label: t.charAt(0) + t.slice(1).toLowerCase() })),
  { value: 'OFF', label: 'Off' },
];
const QUEST_OPTIONS = [
  { value: 'ALL', label: 'All' },
  ...QUEST_TIERS.filter((t) => t !== 'ALL').map((t) => ({ value: t, label: t.charAt(0) + t.slice(1).toLowerCase() })),
  { value: 'OFF', label: 'Off' },
];

/** A whole-number field shown with thousands separators; commits on blur or Enter, not per keystroke. */
function CommitNumber({
  value,
  onCommit,
  min,
  disabled,
  ariaLabel,
}: {
  value: number;
  onCommit: (n: number) => void;
  /** Smallest value other than 0 (0 always means off). */
  min: number;
  disabled?: boolean;
  ariaLabel: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  function commit() {
    if (draft === null) return;
    const digits = draft.replace(/[^0-9]/g, '');
    setDraft(null);
    let n = digits === '' ? 0 : Number(digits);
    if (n > 0 && n < min) n = min;
    if (n !== value) onCommit(n);
  }
  return (
    <Input
      value={draft ?? value.toLocaleString('en-US')}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      inputMode="numeric"
      disabled={disabled}
      aria-label={ariaLabel}
      className="w-36 shrink-0 text-right"
    />
  );
}

const formatGp = (n: number) => (n >= 1_000_000 && n % 1_000_000 === 0 ? `${n / 1_000_000}m` : n.toLocaleString('en-US'));

/**
 * A drop threshold that follows the clan's default until the person sets their own. Inheriting is stored
 * as null, so a later change to the clan default still reaches them; "Reset" goes back to it.
 */
function DropThresholdRow({
  title,
  hint,
  custom,
  defaults,
  fallback,
  format,
  min,
  disabled,
  ariaLabel,
  onCommit,
}: {
  title: string;
  hint: string;
  custom: number | null;
  defaults: { rsn: string; clanName: string | null; shown: number }[];
  fallback: number;
  format: (n: number) => string;
  min: number;
  disabled: boolean;
  ariaLabel: string;
  onCommit: (n: number | null) => void;
}) {
  const inGroups = defaults.filter((d) => d.clanName);
  const hasClan = inGroups.length > 0;
  const inherited = defaults[0]?.shown ?? fallback;
  const distinct = new Set(defaults.map((d) => d.shown)).size > 1;
  const resetLabel = hasClan ? 'Reset to clan default' : 'Reset to Anvil default';
  let status: string;
  if (custom != null) status = 'Custom';
  else if (!hasClan) status = `Using Anvil's default: ${format(inherited)}`;
  else if (distinct) status = `Using your clan's default: ${defaults.map((d) => `${d.rsn} ${format(d.shown)}`).join(' · ')}`;
  else status = `Using your clan's default: ${format(inherited)}`;
  return (
    <PrefRow title={title} hint={hint}>
      <div className="flex flex-col items-end gap-1">
        <CommitNumber value={custom ?? inherited} min={min} disabled={disabled} ariaLabel={ariaLabel} onCommit={onCommit} />
        <span className="flex items-center gap-2 text-[11.5px] text-text-muted">
          {status}
          {custom != null && (
            <button type="button" disabled={disabled} onClick={() => onCommit(null)} className="text-gold hover:underline disabled:opacity-50">
              {resetLabel}
            </button>
          )}
        </span>
      </div>
    </PrefRow>
  );
}

/**
 * "Post a drop when it's worth at least X or rarer than 1/Y", with a switch for "and". Follows the clan's
 * choice until the person picks; no clan means "or". Null = inherit, stored as absent.
 */
function DropModeRow({
  custom,
  defaults,
  value,
  rarity,
  disabled,
  onChange,
}: {
  custom: 'or' | 'and' | null;
  defaults: { rsn: string; clanName: string | null; value: number; rarity: number; mode: 'or' | 'and' }[];
  value: number | null;
  rarity: number | null;
  disabled: boolean;
  onChange: (m: 'or' | 'and' | null) => void;
}) {
  const hasClan = defaults.some((d) => d.clanName);
  const inherited = defaults[0]?.mode ?? PLATFORM_DROP_DEFAULTS.mode;
  const mode = custom ?? inherited;
  const v = value ?? defaults[0]?.value ?? PLATFORM_DROP_DEFAULTS.value;
  const r = rarity ?? defaults[0]?.rarity ?? PLATFORM_DROP_DEFAULTS.rarity;
  const gp = v <= 0 ? 'any value (off)' : `worth at least ${formatGp(v)}`;
  const rare = r <= 0 ? 'any rarity (off)' : `rarer than 1/${r.toLocaleString('en-US')}`;
  return (
    <PrefRow
      title="Value and rarity together"
      hint={`Post a drop when it's ${gp} ${mode === 'and' ? 'and' : 'or'} ${rare}.`}
    >
      <div className="flex flex-col items-end gap-1">
        <Checkbox
          checked={mode === 'and'}
          onChange={(on) => onChange(on ? 'and' : 'or')}
          disabled={disabled}
          label="Require both (and)"
          labelClassName="text-xs"
        />
        <span className="flex items-center gap-2 text-[11.5px] text-text-muted">
          {custom != null
            ? 'Custom'
            : hasClan
              ? `Using your clan's choice: ${inherited === 'and' ? 'both' : 'either'}`
              : "Using Anvil's choice: either"}
          {custom != null && (
            <button type="button" disabled={disabled} onClick={() => onChange(null)} className="text-gold hover:underline disabled:opacity-50">
              {hasClan ? 'Reset to clan default' : 'Reset to Anvil default'}
            </button>
          )}
        </span>
      </div>
    </PrefRow>
  );
}

function PrefRow({ title, hint, children, tag }: { title: string; hint: React.ReactNode; children: React.ReactNode; tag?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm font-medium">
          {title}
          {tag}
        </p>
        <p className="text-[12px] text-text-muted">{hint}</p>
      </div>
      {children}
    </div>
  );
}

function PrefGroup({ title, id, summary, children, tag }: { title: string; id?: string; summary?: string; children: React.ReactNode; tag?: React.ReactNode }) {
  // `id` is a /settings search target (lib/memberSettingsIndex); a link to a line inside opens the fold
  // (components/HashReveal). Folded by default: this page was 58 switches in a row.
  return (
    <CollapsibleSection id={id} title={title} summary={summary} tag={tag}>
      <div className="grid gap-4">{children}</div>
    </CollapsibleSection>
  );
}

/** "What your plugin posts" — the switches and floors that used to be RuneLite config items. */
/** `recording`: the recording module is open to them (lib/recordingSwitch); off, the Clips section is left out. */
export function PluginPostsPanel({ initial, recording = true }: { initial: EmissionSettingsView; recording?: boolean }) {
  const { view, busy, error, patch } = useEmissions(initial);
  const p = view.notifyPrefs;
  const save = (change: Partial<NotifyPrefs>) => patch({ notifyPrefs: change });
  // Only the change: the server merges it onto what's stored, so a switch flipped elsewhere meanwhile
  // (the plugin's Start/Stop session) isn't overwritten by this page's older copy.
  const saveClips = (change: Partial<ClipPrefs>) => patch({ notifyPrefs: { clips: change } });
  const { confirm } = useDialog();
  // On asks first (it needs Source Record in OBS); off never does. Cancel leaves it off.
  const savePerWindow = async (next: boolean) => {
    if (perWindowNeedsConfirm(p.clips.perWindow, next)) {
      const c = PER_WINDOW_CONFIRM;
      const ok = await confirm({
        title: c.title,
        body: c.body,
        tone: 'gold',
        confirmLabel: c.confirmLabel,
        cancelLabel: c.cancelLabel,
        details: (
          <>
            <ul className="list-disc space-y-1 ps-5">
              {c.points.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <ClanLink
              href={SOURCE_RECORD_GUIDE_HREF}
              target="_blank"
              rel="noopener"
              className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-gold/50 bg-gold/10 px-3 py-2.5 font-semibold text-gold hover:bg-gold/20 hover:text-gold-light"
            >
              {c.guideLabel}
              <span aria-hidden>&rarr;</span>
            </ClanLink>
          </>
        ),
      });
      if (!ok) return;
    }
    saveClips({ perWindow: next });
  };
  const toggle = (key: 'drops' | 'pets' | 'deaths' | 'pvp' | 'clog' | 'levels' | 'diaries', label: string, description?: string) => (
    <Checkbox checked={p[key]} onChange={(v) => save({ [key]: v })} disabled={busy} label={label} description={description} />
  );
  const hide = (key: keyof ShotHide, label: string, description?: string) => (
    <Checkbox
      checked={p.hide[key]}
      onChange={(v) => save({ hide: { ...p.hide, [key]: v } })}
      disabled={busy}
      label={label}
      description={description}
    />
  );
  const [deathMsg, setDeathMsg] = useState<string | null>(null);
  function commitDeathMsg() {
    if (deathMsg === null) return;
    const next = deathMsg.trim();
    setDeathMsg(null);
    if (next !== p.deathMsg) save({ deathMsg: next || NOTIFY_DEFAULTS.deathMsg });
  }
  return (
    <div className="grid gap-6">
      <p className="max-w-[70ch] text-[12.5px] text-text-muted">
        Your clan&rsquo;s own channel switches still apply on top of these. Changes reach your plugin within about a minute. To pause everything at once, untick <strong>Share clan posts</strong> in the Anvil plugin&rsquo;s RuneLite settings; your choices here stay as they are.
      </p>
      <ErrorLine error={error} />

      <PrefGroup title="Drops & pets" summary="Rare drops, value and rarity floors, loot keys, pets." id="posts-drops">
        {toggle('drops', 'Rare drops', 'Post valuable or very rare drops to the clan drops channel.')}
        <DropThresholdRow
          title="Min drop value"
          hint="Post drops worth at least this, in gp (min 1,000,000; 0 = off)."
          custom={p.dropMin}
          defaults={view.dropDefaults.map((d) => ({ ...d, shown: d.value }))}
          fallback={PLATFORM_DROP_DEFAULTS.value}
          format={formatGp}
          min={DROP_MINIMUMS.value}
          disabled={busy}
          ariaLabel="Min drop value"
          onCommit={(n) => save({ dropMin: n })}
        />
        <DropThresholdRow
          title="Min drop rarity (1 in N)"
          hint="Also post drops rarer than 1 in N whatever their value (min 1000; 0 = off)."
          custom={p.rarity}
          defaults={view.dropDefaults.map((d) => ({ ...d, shown: d.rarity }))}
          fallback={PLATFORM_DROP_DEFAULTS.rarity}
          format={(n) => `1/${n.toLocaleString('en-US')}`}
          min={DROP_MINIMUMS.rarity}
          disabled={busy}
          ariaLabel="Min drop rarity"
          onCommit={(n) => save({ rarity: n })}
        />
        <DropModeRow
          custom={p.dropMode}
          defaults={view.dropDefaults}
          value={p.dropMin}
          rarity={p.rarity}
          disabled={busy}
          onChange={(m) => save({ dropMode: m })}
        />
        <DropThresholdRow
          title="Or post drops worth at least"
          hint="A second rule: drops worth this much post whatever their rarity, even when the rules above ask for both (0 = off). On your clan's channels its own rules apply too, so yours can only post less there."
          custom={p.dropBig}
          defaults={view.dropDefaults.map((d) => ({ ...d, shown: d.big }))}
          fallback={0}
          format={(n) => (n > 0 ? formatGp(n) : 'off')}
          min={1}
          disabled={busy}
          ariaLabel="Post drops worth at least, whatever their rarity"
          onCommit={(n) => save({ dropBig: n })}
        />
        <PrefRow title="Always post these items" hint="On top of your clan's list. These post to your own webhooks only; your clan's channels take its own list.">
          <ChipsInput
            value={p.alwaysItems}
            onChange={(items) => save({ alwaysItems: items })}
            placeholder="Add an item, e.g. Dragon warhammer"
            ariaLabel="Items you always post"
            maxTagLength={60}
            className="w-full sm:w-96"
          />
        </PrefRow>
        <PrefRow title="Loot key value" hint="Post a loot key whose contents total at least this, in gp (0 = off).">
          <CommitNumber value={p.keyMin} min={1} disabled={busy} ariaLabel="Loot key value" onCommit={(n) => save({ keyMin: n })} />
        </PrefRow>
        {toggle('pets', 'Pets', 'Post to the clan drops channel when you get a pet.')}
      </PrefGroup>

      <PrefGroup title="Deaths & PvP" summary="Death posts and PvP kills." id="posts-deaths">
        {toggle('deaths', 'Deaths', 'Post a screenshot to the clan deaths channel when you die.')}
        <PrefRow title="Death message" hint="Use {name} for your RSN.">
          <Input
            value={deathMsg ?? p.deathMsg}
            onChange={(e) => setDeathMsg(e.target.value)}
            onBlur={commitDeathMsg}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            maxLength={200}
            disabled={busy}
            aria-label="Death message"
            className="w-full sm:w-72"
          />
        </PrefRow>
        {toggle('pvp', 'PvP kills', 'Post a screenshot to the clan PvP channel when you kill a player.')}
      </PrefGroup>

      <PrefGroup title="Achievements" summary="Collection log, levels, diaries, combat tasks, quests." id="posts-achievements">
        {toggle('clog', 'Collection log slots', 'Post every new collection-log slot to the clan achievements channel.')}
        {toggle('levels', 'Level milestones', 'Post level milestones (your clan’s rules) to the clan and your own webhooks.')}
        {toggle('diaries', 'Diary completions')}
        <PrefRow title="Diary tier" hint="Post diary completions at or above this tier.">
          <Select
            value={p.diaryTier ?? ''}
            onChange={(v) => save({ diaryTier: (v || null) as NotifyPrefs['diaryTier'] })}
            options={[follow(view.dropDefaults[0]?.diaryTier === 'EASY' ? 'every tier' : view.dropDefaults[0]?.diaryTier, 'every tier'), ...fromFloor(DIARY_OPTIONS, view.dropDefaults[0]?.diaryTier, view.dropDefaults[0]?.floors.diaryTier)]}
            disabled={busy || !p.diaries}
            ariaLabel="Diary tier"
            className="w-48 shrink-0"
          />
        </PrefRow>
        <PrefRow title="Combat task tier" hint="Post combat tasks at or above this tier, plus tier clears; Off posts none. Never looser than your clan’s own tier.">
          <Select
            value={p.ca ?? ''}
            onChange={(v) => save({ ca: (v || null) as NotifyPrefs['ca'] })}
            options={[follow(view.dropDefaults[0]?.ca, PLATFORM_TIER_DEFAULTS.ca), ...fromFloor(CA_OPTIONS, view.dropDefaults[0]?.ca, view.dropDefaults[0]?.floors.ca)]}
            disabled={busy}
            ariaLabel="Combat task tier"
            className="w-48 shrink-0"
          />
        </PrefRow>
        <PrefRow title="Quest tier" hint="Post quests at or above this difficulty; Off posts none. Never looser than your clan’s own tier.">
          <Select
            value={p.quests ?? ''}
            onChange={(v) => save({ quests: (v || null) as NotifyPrefs['quests'] })}
            options={[follow(view.dropDefaults[0]?.quests, PLATFORM_TIER_DEFAULTS.quests), ...fromFloor(QUEST_OPTIONS, view.dropDefaults[0]?.quests, view.dropDefaults[0]?.floors.quests)]}
            disabled={busy}
            ariaLabel="Quest tier"
            className="w-48 shrink-0"
          />
        </PrefRow>
      </PrefGroup>

      <AnnounceKindsEditor mode="personal" value={p.announce} inherited={view.clanKinds} busy={busy} onSave={(a) => save({ announce: a as PersonalKinds })} />

      {recording && (
      <PrefGroup title="Clips" summary={!p.clips.on ? 'Off' : p.clips.obs ? 'On, with OBS video' : 'On'} id="posts-clips" tag={<BetaTag />}>
        <PrefRow
          title="Anvil Reel"
          hint={
            <>
              Clips, recordings, live streams and OBS video come from Anvil Reel, a second RuneLite plugin on the Plugin Hub. Sign in from its side panel and it takes
              everything in this section from here, so there is nothing to paste into it. Without signing in it only saves OBS clips to one Discord webhook of your own.{' '}
              <ClanLink href={CLIPS_GUIDE_HREF} className="text-gold hover:text-gold-light">
                Set up Anvil Reel
              </ClanLink>
            </>
          }
        >
          {null}
        </PrefRow>
        <PrefRow title="Clips" hint="When one of the moments below happens, the site redraws it from your game data as a replay you can watch. Nothing to set up.">
          <Switch checked={p.clips.on} onChange={(v) => saveClips({ on: v })} disabled={busy} label="Clips" />
        </PrefRow>
        <PrefRow
          title="Record video with OBS"
          hint={
            <>
              Anvil Reel also saves a short video from OBS&rsquo;s replay buffer and posts it to Discord. Needs OBS running with its replay buffer and WebSocket server on.{' '}
              <ClanLink href="/reel/obs" className="text-gold hover:text-gold-light">
                Set up OBS step by step
              </ClanLink>
            </>
          }
        >
          <Switch checked={p.clips.obs} onChange={(v) => saveClips({ obs: v })} disabled={busy || !p.clips.on} label="Record video with OBS" />
        </PrefRow>
        <p className="text-[12.5px] text-text-muted">
          Up to {clipsPerWindow(clipLimitsFor(view.clipTier))} clips per 10 minutes.
          {view.clipTier !== CLIP_TOP_TIER && (
            <>
              {' '}
              <ClanLink href={SUPPORTER_HREF} className="text-gold hover:text-gold-light">
                Supporters get more.
              </ClanLink>
            </>
          )}
        </p>
        {(p.clips.obs || view.clipStorage.used > 0 || view.clipStorage.tape > 0) && (
          <ClipStorageBar used={view.clipStorage.used} tape={view.clipStorage.tape} quota={view.clipStorage.quota} topTier={view.clipTier === CLIP_TOP_TIER} />
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {CLIP_KINDS.map((k) => (
            <Checkbox
              key={k}
              checked={p.clips.kinds.includes(k)}
              onChange={(v) => saveClips({ kinds: v ? [...p.clips.kinds, k] : p.clips.kinds.filter((x) => x !== k) })}
              disabled={busy || !p.clips.on}
              label={CLIP_KIND_LABELS[k]}
              description={k === 'drop' ? 'Only drops the clan feed would show.' : k === 'ally' ? 'Someone in your clan or friends list dying near you. A wipe is one clip, and at most one every 2 minutes.' : undefined}
            />
          ))}
        </div>
        <PrefRow
          title="Replay length"
          hint="How much of the moment your scene replays keep: seconds before it, and after it for the aftermath. A clip that also records OBS keeps OBS's own length."
        >
          <ReplayWindow before={p.clips.before} after={p.clips.after} disabled={busy || !p.clips.on} onSave={(v) => saveClips(v)} />
        </PrefRow>
        <PrefRow
          title="Record session"
          hint="Everything you play goes up as one long replay to cut clips from (kept 90 days). Start and Stop it from the You tab in the plugin panel too; a red dot in game shows while it runs."
        >
          <Switch checked={p.clips.session} onChange={(v) => saveClips({ session: v })} disabled={busy || !p.clips.on} label="Record session" />
        </PrefRow>
        <PrefRow title="Record raids" hint="Each ToA, ToB and CoX run records as a session of its own, start to finish.">
          <Switch checked={p.clips.raids} onChange={(v) => saveClips({ raids: v })} disabled={busy || !p.clips.on} label="Record raids" />
        </PrefRow>
        <PrefRow
          title="Long recordings"
          hint="A recording is split into a new session every 6 hours, so nothing is lost. Turn this on for long raids or streams to keep up to 12 hours in one session. Logging out for 10 minutes always starts a new session, and 25 minutes without playing pauses the recording until you play again."
        >
          <Switch checked={p.clips.longSessions} onChange={(v) => saveClips({ longSessions: v })} disabled={busy || !p.clips.on} label="Long recordings" />
        </PrefRow>
        <PrefRow
          title="Who may watch my live streams"
          hint="Go live from the You tab in the plugin panel and others watch your game on Anvil, rebuilt from your game data. Public streams show on your profile, your clan's home and your event's page. My clan only needs them signed in to your clan. A link stream is never listed: only people you give its link can watch. Changes apply to your next stream."
        >
          <Select
            value={p.clips.liveVis}
            onChange={(v) => saveClips({ liveVis: readLiveVisibility(v) })}
            options={LIVE_VISIBILITIES.map((m) => ({ value: m, label: LIVE_VISIBILITY_LABELS[m] }))}
            disabled={busy || !p.clips.on}
            ariaLabel="Who may watch my live streams"
            className="w-48 shrink-0"
          />
        </PrefRow>
        <PrefRow title="Stream delay" hint="How far behind your game viewers are. A delay keeps people from using your stream against you in PvP or a race.">
          <Select
            value={String(p.clips.liveDelay)}
            onChange={(v) => saveClips({ liveDelay: readLiveDelay(Number(v)) })}
            options={LIVE_DELAYS.map((d) => ({ value: String(d), label: delayLabel(d) }))}
            disabled={busy || !p.clips.on}
            ariaLabel="Stream delay"
            className="w-48 shrink-0"
          />
        </PrefRow>
        <PrefRow
          title="Low latency"
          hint="Viewers watch about a second behind your game instead of a few seconds: the plugin sends every game tick, and their buffer grows only if your connection needs it. Only with No delay: a stream delay always wins."
        >
          <Switch
            checked={p.clips.liveLowLatency && p.clips.liveDelay === 0}
            onChange={(v) => saveClips({ liveLowLatency: v })}
            disabled={busy || !p.clips.on || p.clips.liveDelay !== 0}
            label="Low latency"
          />
        </PrefRow>
        <PrefRow title="Also go live when I record" hint="Starting a recording starts a live stream too, and stopping it ends that stream. A stream you started on its own keeps going.">
          <Switch checked={p.clips.liveWithRec} onChange={(v) => saveClips({ liveWithRec: v })} disabled={busy || !p.clips.on} label="Also go live when I record" />
        </PrefRow>
        <PrefRow
          title="Keep a replay of my streams"
          hint="Each stream saves itself as a replay from the start, and your viewers can watch it after it ends. It counts against your recordings' storage. Turn it on or off for one stream from its live page."
        >
          <Switch checked={p.clips.liveKeep} onChange={(v) => saveClips({ liveKeep: v })} disabled={busy || !p.clips.on} label="Keep a replay of my streams" />
        </PrefRow>
        <PrefRow
          title="Keep these from my live viewers"
          hint="Anvil takes these interfaces out of your stream before anyone can watch it. To hide everything for a moment (your bank PIN, a private chat), use Hide screen in the plugin or its hotkey: viewers see Be right back."
        >
          <div className="flex shrink-0 flex-col gap-1.5">
            {HIDE_KEYS.map((k) => (
              <Checkbox
                key={k}
                checked={p.clips.liveHide.includes(k)}
                onChange={(on) => saveClips({ liveHide: on ? [...p.clips.liveHide, k] : p.clips.liveHide.filter((x) => x !== k) })}
                label={HIDE_CHOICES[k].label}
                disabled={busy || !p.clips.on}
              />
            ))}
          </div>
        </PrefRow>
        <PrefRow
          title="What chat shows on stream"
          tag={<BetaTag />}
          hint={`Each kind of chat line, on your live streams and in your recordings and clips. Live starts from what suits ${p.clips.liveVis === 'public' ? 'a public stream' : 'a stream your clan or a link opens'}: clan chat shows on clan and link streams, not public ones. Private messages are the lines as your chat box shows them, never what you are typing. With World Hider on, world numbers stay hidden in every line.`}
        >
          <div className="grid shrink-0 grid-cols-[auto_auto_auto] items-center gap-x-4 gap-y-1.5 text-[13px]">
            <span />
            <span className="text-[12px] text-text-muted">Live</span>
            <span className="text-[12px] text-text-muted">Recordings</span>
            {CHAT_KINDS.map((k) => {
              const live = chatShown(p.clips.liveChat, p.clips.liveVis);
              const rec = chatShown(p.clips.recChat, 'rec');
              return (
                <div key={k} className="contents">
                  <span>{CHAT_KIND_LABELS[k]}</span>
                  <Switch checked={live[k]} onChange={(v) => saveClips({ liveChat: { ...p.clips.liveChat, [k]: v } })} disabled={busy || !p.clips.on} label={`${CHAT_KIND_LABELS[k]} on live streams`} />
                  <Switch checked={rec[k]} onChange={(v) => saveClips({ recChat: { ...p.clips.recChat, [k]: v } })} disabled={busy || !p.clips.on} label={`${CHAT_KIND_LABELS[k]} in recordings`} />
                </div>
              );
            })}
          </div>
        </PrefRow>
        <PrefRow
          title="Sound in my replays"
          hint="Watching on Anvil starts at the volumes you had set in game, muted while your game sound was off. This picks how it plays once a viewer changes their sound, and in videos made from your replays: All game sound plays every sound your replay recorded, As I heard it keeps your music, sound effect and area sound volumes."
        >
          <Select
            value={p.clips.sound}
            onChange={(v) => saveClips({ sound: readReplaySoundMode(v) })}
            options={REPLAY_SOUND_MODES.map((m) => ({ value: m, label: REPLAY_SOUND_LABELS[m] }))}
            disabled={busy || !p.clips.on}
            ariaLabel="Sound in my replays"
            className="w-48 shrink-0"
          />
        </PrefRow>
        <p className="max-w-[70ch] text-[12.5px] text-text-muted">
          Replays capture what your screen showed, including other players&rsquo; chat and names. Private messages are left out unless you show them above, and with the World Hider plugin on your world never is. They stay private to you until you share them. Turn them off in the plugin with its Scene replays switch.
        </p>
        <PrefRow
          title="Share my clips with my clan"
          hint="Posts your OBS videos to your clan's clips channel when it has one. Otherwise they go to your own webhooks that take clips, and with neither they stay on your computer."
        >
          <Switch checked={p.clips.share} onChange={(v) => saveClips({ share: v })} disabled={busy || !p.clips.on || !p.clips.obs} label="Share my clips with my clan" />
        </PrefRow>
        <PrefRow
          title="I play on more than one client"
          hint={
            <>
              OBS records one screen, so a clip could show your other client. Install the free Source Record plugin for OBS (by Exeldro) and each client clips its own window; Anvil sets it up on your RuneLite capture for you. Without it, a client only clips while its window is on screen.{' '}
              <ClanLink href={SOURCE_RECORD_GUIDE_HREF} className="text-gold hover:text-gold-light">
                Install Source Record
              </ClanLink>
            </>
          }
        >
          <Switch checked={p.clips.perWindow} onChange={(v) => void savePerWindow(v)} disabled={busy || !p.clips.on || !p.clips.obs} label="I play on more than one client" />
        </PrefRow>
      </PrefGroup>
      )}

      <PrefGroup title="Drop marker" summary="Point out tracked drops on the floor." id="drop-marker">
        <Checkbox
          checked={p.markDrops}
          onChange={(v) => save({ markDrops: v })}
          disabled={busy}
          label="Mark tracked drops on the floor"
          description="When a drop counts for one of your bingo tiles, the plugin outlines it on the ground and names it for a few seconds, so the proof screenshot shows exactly what dropped."
        />
      </PrefGroup>

      <PrefGroup title="Screenshot privacy" summary="Which chat is left out of screenshots." id="screenshot-privacy">
        <p className="max-w-[70ch] text-[12.5px] text-text-muted">
          Ticked chat is left out of every screenshot your plugin takes, bingo proofs and Discord posts alike. Game messages, broadcasts and Anvil&rsquo;s own lines always stay in.
        </p>
        {hide('pm', 'Private messages', 'Hide the split private-message box and “From / To” lines in the chatbox.')}
        {hide('public', 'Public chat', 'Hide what people around you say.')}
        {hide('clanOthers', 'Clan chat: others’ messages')}
        {hide('clanSelf', 'Clan chat: your own messages')}
        {hide('channel', 'Chat channel', 'Hide friends chat (the chat channel) lines.')}
        {hide('group', 'Group chat', 'Hide your group ironman channel.')}
      </PrefGroup>
    </div>
  );
}

/**
 * Clip storage (lib/clipStorage): the person's kept OBS videos, then their recorded sessions, against
 * their budget, as one bar in two parts. Past it, the oldest unpinned videos expire after a grace (the
 * words say so before it happens); recordings only take the room videos leave, oldest going first.
 */
function ClipStorageBar({ used, tape, quota, topTier }: { used: number; tape: number; quota: number; topTier: boolean }) {
  const s = clipStorageSummary(used, quota);
  const all = clipStorageSummary(used + tape, quota);
  const tapeFill = quota > 0 ? Math.max(0, Math.min(1 - s.fill, tape / quota)) : 0;
  const graceDays = Math.round(CLIP_EXPIRY_GRACE_MS / 86_400_000);
  const tone = s.level === 100 ? 'bg-red-400' : s.level === 80 ? 'bg-amber-400' : 'bg-gold';
  return (
    <div className="rounded-lg border border-card-border bg-brown-dark/40 p-3">
      <div className="flex items-baseline gap-2">
        <span className="text-[13px] font-semibold text-foreground">Clip storage</span>
        <span className="ml-auto font-mono text-[12.5px] text-text-muted">{all.text}</span>
      </div>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-card-border/60"
        role="progressbar"
        aria-label="Clip storage used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(s.fill * 100)}
      >
        <div className="flex h-full">
          <div className={`h-full rounded-l-full ${tone}`} style={{ width: `${Math.max(s.fill > 0 ? 2 : 0, s.fill * 100)}%` }} />
          {tapeFill > 0 && <div className="h-full bg-gold/40" style={{ width: `${Math.max(1, tapeFill * 100)}%` }} />}
        </div>
      </div>
      {tape > 0 && (
        <p className="mt-2 flex items-center gap-3 text-[12px] text-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className={`inline-block h-2 w-2 rounded-full ${tone}`} aria-hidden />
            Clip videos {formatClipBytes(used)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-gold/40" aria-hidden />
            Recordings {formatClipBytes(tape)}
          </span>
        </p>
      )}
      <p className="mt-2 text-[12px] text-text-muted">
        {s.level === 100
          ? `Full. Your oldest unpinned clip videos expire ${graceDays} days after you went over; their cards and replays stay. Pinned clips are never expired.`
          : 'The site keeps your OBS videos so they play here. Pinned clips are never expired.'}
        {tape > 0 && ' Recordings use the room your videos leave; when it runs out, your oldest recordings go first.'}
        {!topTier && (
          <>
            {' '}
            <ClanLink href={SUPPORTER_HREF} className="text-gold hover:text-gold-light">
              Supporters get more room.
            </ClanLink>
          </>
        )}
      </p>
    </div>
  );
}

/** Two sliders for the replay window; saved a moment after the last change, not on every step. */
function ReplayWindow({ before, after, disabled, onSave }: { before: number; after: number; disabled: boolean; onSave: (v: { before: number; after: number }) => void }) {
  const [v, setV] = useState({ before, after });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const change = (next: { before: number; after: number }) => {
    setV(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => onSave(next), 500);
  };
  return (
    <div className="flex w-56 flex-col gap-2 text-[12.5px] text-text-muted">
      <label className="flex flex-col gap-1">
        <span>{v.before} seconds before</span>
        <Slider value={v.before} min={REPLAY_BEFORE.min} max={REPLAY_BEFORE.max} step={1} disabled={disabled} ariaLabel="Seconds before the moment" onChange={(n) => change({ ...v, before: n })} />
      </label>
      <label className="flex flex-col gap-1">
        <span>{v.after} seconds after</span>
        <Slider value={v.after} min={REPLAY_AFTER.min} max={REPLAY_AFTER.max} step={1} disabled={disabled} ariaLabel="Seconds after the moment" onChange={(n) => change({ ...v, after: n })} />
      </label>
    </div>
  );
}
