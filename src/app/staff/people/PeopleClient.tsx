'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import Select from '@/components/Select';
import type { MaybeSame } from '@/lib/duplicatePeople';
import type { PeopleBrowseRow } from '@/lib/platformView';
import { personMessageDraft } from '@/lib/staffMessageText';
import { MessageButton } from '../_components/MessageOwnerButton';
import { BTN, BTN_RED, CARD } from '../_components/ui';
import UrlFilterBar from '../_components/UrlFilterBar';
import MergeButton from './MergeButton';
import SupporterGift from './SupporterGift';
import { usePersonActions } from './usePersonActions';

type Row = PeopleBrowseRow & { maybe: MaybeSame | null };
type Filters = Record<'view' | 'clan' | 'login' | 'accounts' | 'banned' | 'multi' | 'supporter' | 'sort', string>;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const nameOf = (r: Row) => r.name ?? r.characters[0] ?? `Person #${r.playerId}`;
const day = (v: string | null) => (v ? v.slice(0, 10) : 'Never');
const list = (names: string[], n = 3) => (names.length > n ? `${names.slice(0, n).join(', ')} and ${names.length - n} more` : names.join(', '));

function supporterText(s: Row['supporter']): string {
  if (!s) return 'No';
  const how = s.how === 'paid' ? 'paid' : s.how === 'gift' ? 'a gift' : 'a staff gift';
  return `${cap(s.tier)}, ${how}${s.endsAt ? `, ${s.how === 'paid' ? 'renews' : 'ends'} ${s.endsAt.slice(0, 10)}` : ''}`;
}

/** The ready-made views: each sets the filters it needs and clears the other views'. */
const NONE = { view: '', login: '', multi: '', banned: '' };
const VIEWS: { label: string; set: Partial<Filters> }[] = [
  { label: 'Everyone', set: NONE },
  { label: 'New this week', set: { ...NONE, view: 'new' } },
  { label: 'Possible duplicates', set: { ...NONE, view: 'duplicates' } },
  { label: 'No login', set: { ...NONE, login: 'no' } },
  { label: 'In several clans', set: { ...NONE, multi: 'true' } },
  { label: 'Banned', set: { ...NONE, banned: 'yes' } },
];

export default function PeopleClient({
  rows,
  total,
  page,
  pages,
  q,
  filters,
  clans,
  canWrite,
  canGrant,
  viewerPlayerId,
}: {
  rows: Row[];
  total: number;
  page: number;
  pages: number;
  q: string;
  filters: Filters;
  clans: { id: number; name: string }[];
  canWrite: boolean;
  canGrant: boolean;
  viewerPlayerId: number | null;
}) {
  const router = useRouter();
  const { busy, ban } = usePersonActions();
  const [picked, setPicked] = useState<number | null>(null);
  const panel = useRef<HTMLElement>(null);
  const sel = rows.find((r) => r.playerId === picked) ?? rows[0] ?? null;

  /** One builder for the views, the filters, the pager and the export, so changing one never drops the rest. */
  function query(next: Partial<Filters> & { page?: number } = {}): string {
    const p = new URLSearchParams();
    const all: Record<string, string | number | undefined> = { q, ...filters, ...next };
    for (const [k, v] of Object.entries(all)) {
      if (!v || (k === 'sort' && v === (all.view === 'new' ? 'newest' : 'connected')) || (k === 'page' && v === 1)) continue;
      p.set(k, String(v));
    }
    return p.toString();
  }
  // A view brings its own order; an order picked by hand stays through the filters, not across views.
  const href = (next: Partial<Filters> & { page?: number } = {}) => `/staff/people?${query('view' in next ? { sort: '', ...next } : next)}`;
  const go = (next: Partial<Filters>) => router.push(href(next)); // clan-prefix: platform -- /staff lives on the apex

  function pick(id: number) {
    setPicked(id);
    // On a phone the panel is under the list, out of sight.
    if (window.matchMedia('(max-width: 1023px)').matches) requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'start' }));
  }

  const onView = (set: Partial<Filters>) => (Object.keys(NONE) as (keyof typeof NONE)[]).every((k) => (set[k] ?? '') === filters[k]);
  const extra = [filters.clan, filters.accounts, filters.supporter, filters.login === 'yes', filters.banned === 'no'].filter(Boolean).length;
  const self = sel != null && sel.playerId === viewerPlayerId;

  return (
    <div>
      <UrlFilterBar placeholder="A person, Discord name or id, #person id, or character, past names too" keep={['view', 'clan', 'login', 'accounts', 'banned', 'multi', 'supporter', 'sort']} />

      <div role="group" aria-label="Who to show" className="mt-3 flex flex-wrap gap-2">
        {VIEWS.map((v) => {
          const on = onView(v.set);
          return (
            <ClanLink
              key={v.label}
              href={href(v.set)}
              aria-current={on ? 'true' : undefined}
              className={`inline-flex min-h-10 items-center rounded-full border px-3 text-sm transition-colors ${on ? 'border-gold/60 bg-gold/10 font-semibold text-gold-light' : 'border-card-border text-gray-300 hover:border-gold/40'}`}
            >
              {v.label}
            </ClanLink>
          );
        })}
      </div>

      <details open={extra > 0} className="mt-3 text-sm">
        <summary className="inline-flex min-h-10 cursor-pointer items-center text-text-muted hover:text-gold">More filters and order{extra ? ` (${extra} on)` : ''}</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          <Select value={filters.clan} onChange={(v) => go({ clan: v })} options={[{ value: '', label: 'Any clan' }, ...clans.map((c) => ({ value: String(c.id), label: c.name }))]} ariaLabel="Clan" className="w-full" />
          <Select
            value={filters.login}
            onChange={(v) => go({ login: v })}
            options={[
              { value: '', label: 'Signed in or not' },
              { value: 'yes', label: 'Has signed in' },
              { value: 'no', label: 'Never signed in' },
            ]}
            ariaLabel="Login"
            className="w-full"
          />
          <Select
            value={filters.accounts}
            onChange={(v) => go({ accounts: v })}
            options={[
              { value: '', label: 'With or without characters' },
              { value: 'yes', label: 'Has characters' },
              { value: 'no', label: 'No characters' },
            ]}
            ariaLabel="Characters"
            className="w-full"
          />
          <Select
            value={filters.banned}
            onChange={(v) => go({ banned: v })}
            options={[
              { value: '', label: 'Banned or not' },
              { value: 'yes', label: 'Banned from Anvil' },
              { value: 'no', label: 'Not banned' },
            ]}
            ariaLabel="Ban"
            className="w-full"
          />
          <Select
            value={filters.supporter}
            onChange={(v) => go({ supporter: v })}
            options={[
              { value: '', label: 'Supporter or not' },
              { value: 'any', label: 'Any Supporter' },
              { value: 'supporter', label: 'Supporter tier' },
              { value: 'champion', label: 'Champion' },
              { value: 'patron', label: 'Patron' },
              { value: 'none', label: 'Not a Supporter' },
            ]}
            ariaLabel="Supporter tier"
            className="w-full"
          />
          <Select
            value={filters.sort}
            onChange={(v) => go({ sort: v })}
            options={[
              { value: 'connected', label: 'Most connected first' },
              { value: 'seen', label: 'Last seen playing first' },
              { value: 'name_asc', label: 'Name A to Z' },
              { value: 'name_desc', label: 'Name Z to A' },
              { value: 'newest', label: 'Newest first' },
              { value: 'oldest', label: 'Oldest first' },
              { value: 'accounts_desc', label: 'Most characters first' },
              { value: 'clans_desc', label: 'Most clans first' },
            ]}
            ariaLabel="Order"
            className="w-full"
          />
        </div>
      </details>

      {!sel ? (
        <p className="mt-4 rounded-xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-text-muted">
          {filters.view === 'duplicates' && !q ? 'Nobody looks like a second copy of somebody else.' : 'Nobody matches. Try another name or view.'}
        </p>
      ) : (
        <div className="mt-4 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="overflow-x-auto overflow-y-hidden rounded-xl border border-card-border bg-card-bg">
            <table className="stack-phone w-full text-left text-sm">
              <thead className="border-b border-card-border text-xs text-text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2.5 font-medium">Person</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Characters</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Clans</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Last seen playing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-card-border">
                {rows.map((r) => (
                  <tr key={r.playerId} className={r.playerId === sel.playerId ? 'bg-gold/[0.07]' : undefined}>
                    <td className="px-3 py-1">
                      <button type="button" aria-pressed={r.playerId === sel.playerId} onClick={() => pick(r.playerId)} className="min-h-10 text-left font-semibold text-gold hover:underline">
                        {nameOf(r)}
                      </button>
                      {r.banned && <span className="block pb-1 text-xs text-red-300">Banned from Anvil</span>}
                    </td>
                    <td data-label="Characters" className="px-3 py-2">
                      {list(r.characters) || <span className="text-text-muted">None</span>}
                      {r.wasCalled.length > 0 && <span className="block text-xs text-text-muted">Was {r.wasCalled.join(', ')}</span>}
                    </td>
                    <td data-label="Clans" className="px-3 py-2">{list(r.clanNames, 2) || <span className="text-text-muted">None</span>}</td>
                    <td data-label="Last seen playing" className="whitespace-nowrap px-3 py-2 text-text-muted">{day(r.lastSeenAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <aside ref={panel} aria-label={nameOf(sel)} className={`${CARD} scroll-mt-20 lg:sticky lg:top-4`}>
            <h2 className="break-words text-xl font-semibold">{nameOf(sel)}</h2>
            <p className="mt-0.5 break-words text-sm text-text-muted">{sel.login ? `Discord: ${sel.login.discordUsername ?? 'name not known'}` : 'Has never signed in'}</p>
            {sel.login && sel.login.platformRole !== 'none' && <p className="mt-1 text-sm text-gold-light">Anvil {sel.login.platformRole}</p>}
            {sel.banned && <p className="mt-2 text-sm text-red-300">Banned from Anvil{sel.bannedReason ? `: ${sel.bannedReason}` : '.'}</p>}
            {sel.maybe && (
              <div className="mt-3 rounded-lg border border-gold/40 p-3 text-sm">
                <p>
                  May be the same person as{' '}
                  <ClanLink href={`/staff/people/${sel.maybe.playerId}`} className="text-gold hover:underline">
                    {sel.maybe.label}
                  </ClanLink>
                  . {sel.maybe.why}
                </p>
                {canWrite && !self && <MergeButton key={sel.playerId} source={sel.playerId} target={sel.maybe.playerId} viewerPlayerId={viewerPlayerId} label="Compare and merge" className={`${BTN} mt-2 w-full`} />}
              </div>
            )}
            <dl className="mt-3 divide-y divide-card-border border-y border-card-border text-sm">
              <Fact k="Characters" v={sel.characters.join(', ') || 'None'} />
              <Fact k="Clans" v={sel.clanNames.join(', ') || 'None'} />
              <Fact k="Supporter" v={supporterText(sel.supporter)} />
              <Fact k="Plugin" v={sel.pluginVersion ? `v${sel.pluginVersion}` : 'Never seen'} />
              <Fact k="Person id" v={`#${sel.playerId}`} />
            </dl>
            <div className="mt-4 flex flex-col gap-2">
              <ClanLink href={`/staff/people/${sel.playerId}`} className={BTN}>
                Open full page
              </ClanLink>
              {canWrite && sel.login && <MessageButton key={`m${sel.playerId}`} url={`/api/staff/people/${sel.playerId}/message`} to={nameOf(sel)} draft={personMessageDraft(nameOf(sel))} label="Message" />}
              {canGrant && sel.login && <SupporterGift key={`g${sel.playerId}`} playerId={sel.playerId} />}
              {canWrite && !self && <MergeButton key={`x${sel.playerId}`} source={sel.playerId} viewerPlayerId={viewerPlayerId} label="Merge into someone" />}
              {canWrite && !self && (
                <button type="button" disabled={busy} onClick={() => void ban({ playerId: sel.playerId, name: nameOf(sel) }, !sel.banned)} className={sel.banned ? BTN : BTN_RED}>
                  {sel.banned ? 'Lift ban' : 'Ban from Anvil'}
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-text-muted">
        <span>
          {total.toLocaleString('en-GB')} {total === 1 ? 'person' : 'people'}
          {pages > 1 ? `, page ${page} of ${pages}` : ''}. Searches are recorded in the operator log.
        </span>
        <span className="flex flex-wrap gap-2">
          {page > 1 && (
            <ClanLink href={href({ page: page - 1 })} className={BTN}>
              Previous
            </ClanLink>
          )}
          {page < pages && (
            <ClanLink href={href({ page: page + 1 })} className={BTN}>
              Next
            </ClanLink>
          )}
          {/* eslint-disable-next-line clan-scope/clan-prefix -- the staff export route on the apex, built here; never a clan path */}
          <a href={`/api/staff/people/export?${query()}`} className={BTN}>
            Download as a spreadsheet
          </a>
        </span>
      </div>
    </div>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-text-muted">{k}</dt>
      <dd className="min-w-0 break-words text-right">{v}</dd>
    </div>
  );
}
