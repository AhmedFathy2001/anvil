'use client';

import { useEffect, useMemo, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import Input from '@/components/Input';
import Select, { type SelectOption } from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import { LIMIT, MAX_ITEMS, MAX_PANELS, type RolePanel, type RolePanelItem } from '@/lib/rolePanels';

interface View {
  panels: RolePanel[];
  botReady: boolean;
  channels: { id: string; name: string; parentName: string | null }[];
  roles: { id: string; name: string; color: number }[];
}

const API = '/api/admin/discord/role-panels';
const hex = (n: number) => (n ? `#${n.toString(16).padStart(6, '0')}` : undefined);
const tmpId = () => Math.random().toString(36).slice(2, 10);

function blankPanel(): RolePanel {
  return { id: tmpId(), title: 'Pick your pings', body: '', style: 'buttons', pick: 'many', items: [], channelId: null, messageId: null, postedAt: null };
}

function Chip({ on, children, onClick, disabled }: { on: boolean; children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={on}
      onClick={onClick}
      className={`rounded-full border px-3.5 py-1.5 text-sm transition-colors disabled:opacity-50 ${
        on ? 'border-gold bg-gold font-semibold text-brown-dark' : 'border-card-border text-text-muted hover:text-foreground'
      }`}
    >
      {children}
    </button>
  );
}

/**
 * Role panels: posts in Discord with buttons (or a dropdown) members click to give themselves roles.
 * Pick a panel on the left, edit it, Save; then post it to a channel. A posted panel is edited in
 * place on every save, so the post always matches what's here.
 */
export default function RolePanelsPanel() {
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<RolePanel | null>(null);
  const [channelId, setChannelId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await clanFetch(API);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setError(data.error ?? 'Could not load role panels.');
      setView(data);
      if (data.panels?.[0]) pick(data.panels[0]);
    })();
  }, []);

  function pick(p: RolePanel) {
    setDraft(structuredClone(p));
    setChannelId(p.channelId ?? '');
    setError(null);
    setNote(null);
  }

  const saved = view?.panels.find((p) => p.id === draft?.id) ?? null;
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(saved);

  const roleOptions: SelectOption[] = useMemo(
    () => [{ value: '', label: 'Pick a role…' }, ...(view?.roles ?? []).map((r) => ({ value: r.id, label: `@${r.name}`, dot: hex(r.color) }))],
    [view?.roles],
  );
  const channelOptions: SelectOption[] = useMemo(
    () => [{ value: '', label: 'Pick a channel…' }, ...(view?.channels ?? []).map((c) => ({ value: c.id, label: `#${c.name}${c.parentName ? ` (${c.parentName})` : ''}` }))],
    [view?.channels],
  );

  async function call(method: string, body?: unknown, query = ''): Promise<(View & { savedId?: string; warning?: string }) | null> {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await clanFetch(`${API}${query}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'That did not work.');
      setView(data);
      return data;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!draft) return;
    const data = await call('PUT', { panel: draft });
    if (!data) return;
    const fresh = data.panels.find((p) => p.id === (data.savedId ?? draft.id));
    if (fresh) pick(fresh);
    setNote(data.warning ?? (fresh?.messageId ? 'Saved. The post in Discord was updated.' : 'Saved.'));
  }

  async function post() {
    if (!draft) return;
    const data = await call('POST', { id: draft.id, channelId });
    if (!data) return;
    const fresh = data.panels.find((p) => p.id === draft.id);
    if (fresh) pick(fresh);
    setNote('Posted.');
  }

  async function remove() {
    if (!draft) return;
    const data = await call('DELETE', undefined, `?id=${encodeURIComponent(draft.id)}`);
    if (!data) return;
    if (data.panels[0]) pick(data.panels[0]);
    else setDraft(null);
    setNote('Removed, along with its post.');
  }

  function patch(p: Partial<RolePanel>) {
    if (draft) setDraft({ ...draft, ...p });
  }
  function patchItem(id: string, p: Partial<RolePanelItem>) {
    if (draft) setDraft({ ...draft, items: draft.items.map((i) => (i.id === id ? { ...i, ...p } : i)) });
  }

  if (error && !view) return <p className="text-sm text-accent-red">{error}</p>;
  if (!view) return <p className="text-sm text-text-muted">Loading…</p>;
  if (!view.botReady) return <p className="text-sm text-text-muted">Connect the Anvil bot to your server first; panels are posted by the bot.</p>;

  const isNew = !!draft && !saved;

  return (
    <div className="flex flex-wrap gap-5">
      <nav className="flex min-w-[200px] flex-1 basis-[200px] flex-col gap-2" aria-label="Panels">
        {view.panels.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => pick(p)}
            className={`rounded-lg border px-3 py-2.5 text-left text-sm ${p.id === draft?.id ? 'border-gold bg-gold/10' : 'border-card-border hover:border-gold/50'}`}
          >
            <span className="block font-semibold">{p.title}</span>
            <span className="text-[12px] text-text-muted">
              {p.items.length} {p.items.length === 1 ? 'role' : 'roles'}, {p.messageId ? 'posted' : 'not posted'}
            </span>
          </button>
        ))}
        {isNew && (
          <div className="rounded-lg border border-gold bg-gold/10 px-3 py-2.5 text-sm">
            <span className="block font-semibold">{draft?.title || 'New panel'}</span>
            <span className="text-[12px] text-text-muted">not saved yet</span>
          </div>
        )}
        {view.panels.length < MAX_PANELS && !isNew && (
          <button
            type="button"
            onClick={() => pick(blankPanel())}
            className="rounded-lg border border-dashed border-gold/50 px-3 py-2.5 text-left text-sm text-gold-light hover:bg-gold/10"
          >
            + New panel
          </button>
        )}
      </nav>

      {draft ? (
        <div className="flex min-w-0 flex-[999_1_480px] flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-[12px] text-text-muted">
              Title
              <Input value={draft.title} maxLength={LIMIT.title} onChange={(e) => patch({ title: e.target.value })} disabled={busy} />
            </label>
            <div className="flex flex-col gap-1 text-[12px] text-text-muted">
              Shown as
              <div className="flex gap-2">
                <Chip on={draft.style === 'buttons'} onClick={() => patch({ style: 'buttons' })} disabled={busy}>Buttons</Chip>
                <Chip on={draft.style === 'menu'} onClick={() => patch({ style: 'menu' })} disabled={busy}>Dropdown</Chip>
              </div>
            </div>
          </div>
          <label className="flex flex-col gap-1 text-[12px] text-text-muted">
            Text above the choices <span className="text-text-dim">(optional)</span>
            <Input value={draft.body} maxLength={LIMIT.body} onChange={(e) => patch({ body: e.target.value })} placeholder="Choose what Anvil can ping you for." disabled={busy} />
          </label>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-text-muted">Members can pick</span>
            <Chip on={draft.pick === 'many'} onClick={() => patch({ pick: 'many' })} disabled={busy}>Any number</Chip>
            <Chip on={draft.pick === 'one'} onClick={() => patch({ pick: 'one' })} disabled={busy}>Just one</Chip>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-sm font-semibold">Choices</p>
            {draft.items.length === 0 && <p className="text-sm text-text-muted">No choices yet.</p>}
            <ul className="flex flex-col gap-2">
              {draft.items.map((it) => (
                <li key={it.id} className="flex flex-col gap-2 rounded-lg border border-card-border bg-brown-dark p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      className="min-w-[160px] flex-1"
                      value={it.label}
                      maxLength={LIMIT.label}
                      placeholder="Button text"
                      aria-label="Button text"
                      onChange={(e) => patchItem(it.id, { label: e.target.value })}
                      disabled={busy}
                    />
                    <span className="text-sm text-text-muted">gives</span>
                    <Select className="w-52" value={it.roleId} options={roleOptions} onChange={(v) => patchItem(it.id, { roleId: v })} ariaLabel="Discord role" searchable disabled={busy} />
                    <button
                      type="button"
                      aria-label="Remove choice"
                      disabled={busy}
                      onClick={() => patch({ items: draft.items.filter((x) => x.id !== it.id) })}
                      className="h-9 w-9 rounded-md border border-card-border text-text-muted hover:text-accent-red"
                    >
                      ×
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <Checkbox
                      checked={it.membersOnly}
                      disabled={busy}
                      onChange={(membersOnly) => patchItem(it.id, { membersOnly })}
                      label="Clan members only"
                      description="Guests are told to link their account"
                    />
                    {draft.style === 'menu' && (
                      <Input
                        className="min-w-[200px] flex-1 text-sm"
                        value={it.description}
                        maxLength={LIMIT.description}
                        placeholder="Line under it in the list (optional)"
                        aria-label="Description"
                        onChange={(e) => patchItem(it.id, { description: e.target.value })}
                        disabled={busy}
                      />
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {draft.items.length < MAX_ITEMS && (
              <button
                type="button"
                disabled={busy}
                onClick={() => patch({ items: [...draft.items, { id: tmpId(), label: '', roleId: '', membersOnly: false, description: '' }] })}
                className="self-start rounded-lg border border-gold/50 bg-gold/15 px-4 py-2 text-sm font-semibold text-gold-light hover:bg-gold/25 disabled:opacity-50"
              >
                + Add a choice
              </button>
            )}
            {view.roles.length === 0 && (
              <p className="text-[12px] text-text-muted">No roles to offer. Roles with admin powers, and roles role sync already gives out, can’t go on a panel.</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-card-border-soft pt-4">
            <button
              type="button"
              disabled={busy || !dirty}
              onClick={() => void save()}
              className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark disabled:opacity-50"
            >
              {saved?.messageId ? 'Save and update the post' : 'Save'}
            </button>
            {!isNew && (
              <>
                <Select className="w-60" value={channelId} options={channelOptions} onChange={setChannelId} ariaLabel="Channel" searchable disabled={busy} />
                <button
                  type="button"
                  disabled={busy || dirty || !channelId || (saved?.channelId === channelId && !!saved?.messageId) || (saved?.items.length ?? 0) === 0}
                  onClick={() => void post()}
                  className="rounded-lg border border-gold/50 px-4 py-2 text-sm font-semibold text-gold-light hover:bg-gold/15 disabled:opacity-50"
                >
                  {saved?.messageId ? 'Move the post here' : 'Post it'}
                </button>
                <button type="button" disabled={busy} onClick={() => void remove()} className="ml-auto px-2 text-sm text-text-muted hover:text-accent-red">
                  Delete panel
                </button>
              </>
            )}
          </div>
          {dirty && !isNew && <p className="text-[12px] text-text-muted">Save your changes before posting.</p>}
          {note && <p className="text-sm text-gold-light">{note}</p>}
          {error && <p className="text-sm text-accent-red">{error}</p>}
        </div>
      ) : (
        <p className="flex-[999_1_480px] text-sm text-text-muted">No panels yet. Start one on the left.</p>
      )}
    </div>
  );
}
