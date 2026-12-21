'use client';

import ClanLink from '@/components/ClanLink';
import { clanBasePath } from '@/lib/clanScopedPaths';

import { useEffect, useState } from 'react';
import Select from '@/components/Select';
import LocalTime from '@/components/LocalTime';
import Textarea from '@/components/Textarea';
import CopyLinkButton from '@/components/CopyLinkButton';
import { KIND_LABEL, type FeedbackDetails, type FeedbackKind } from '@/lib/feedbackForms';
import { contextTags, parseJsonArray, parseJsonObject, type RespondentContext } from '@/lib/platformSurvey';

interface Item {
  id: number;
  kind: string;
  subject: string;
  body: string;
  status: string;
  contact: string | null;
  pageUrl: string | null;
  adminNotes: string | null;
  details: string | null;
  attachments: string | null;
  clientInfo: string | null;
  context: string | null;
  votes: number;
  /** Which clan it came from — the column that makes a platform-wide list readable. Null from the apex. */
  clanName: string | null;
  clanSlug: string | null;
  clanKind?: string | null;
  createdAt: string;
  reporter: string | null;
}

const STATUS_OPTS = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
];
const STATUS_CLS: Record<string, string> = {
  open: 'bg-gold/15 text-gold',
  in_progress: 'bg-blue-500/15 text-blue-400',
  resolved: 'bg-accent-green/15 text-accent-green-light',
  closed: 'bg-brown-light text-text-muted',
};
const KIND_CLS: Record<string, string> = {
  bug: 'border-accent-red/40 text-accent-red',
  feedback: 'border-gold/40 text-gold',
  feature: 'border-blue-400/40 text-blue-300',
  plugin: 'border-purple-400/40 text-purple-300',
};

// Requests for a plugin replays should support (/replays/plugins) land here as kind 'plugin'. They
// are not a feedback form, so they are not in FEEDBACK_KINDS, but they need a filter of their own:
// without one "Everything" counted them and every other chip read 0.
type KindFilter = 'all' | FeedbackKind | 'plugin';
const FILTERS: readonly KindFilter[] = ['all', 'bug', 'feedback', 'feature', 'plugin'];
const FILTER_LABEL: Record<KindFilter, string> = { all: 'Everything', bug: 'Bug reports', feedback: 'Feedback', feature: 'Feature requests', plugin: 'Plugin requests' };
const TAG_LABEL: Record<string, string> = { ...KIND_LABEL, plugin: 'Plugin request' };

const LINKS = [
  { path: '/feedback/bug', label: 'Bug report' },
  { path: '/feedback/general', label: 'Feedback' },
  { path: '/feedback/feature', label: 'Feature request' },
];

function Details({ kind, d }: { kind: string; d: FeedbackDetails }) {
  const rows: [string, React.ReactNode][] = [];
  if (kind === 'bug') {
    if (d.area) rows.push(['Where', d.area]);
    if (d.frequency) rows.push(['How often', d.frequency]);
    if (d.steps?.length)
      rows.push([
        'Steps',
        <ol key="s" className="list-decimal space-y-0.5 pl-5">
          {d.steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>,
      ]);
    if (d.expected) rows.push(['Expected', d.expected]);
    if (d.actual) rows.push(['Instead', d.actual]);
  } else if (kind === 'feedback') {
    if (d.mood) rows.push(['Overall', `${d.mood} of 5`]);
    if (d.topics?.length) rows.push(['About', d.topics.join(', ')]);
    if (d.works) rows.push(['Works well', d.works]);
    if (d.annoys) rows.push(['Annoying', d.annoys]);
    if (d.recommend) rows.push(['Would recommend', d.recommend]);
  } else {
    if (d.impact) rows.push(['Would help', d.impact]);
    if (d.audience?.length) rows.push(['For', d.audience.join(', ')]);
    if (d.today) rows.push(['Today', d.today]);
  }
  if (!rows.length) return null;
  return (
    <dl className="mt-2 grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-text-dim">{k}</dt>
          <dd className="whitespace-pre-wrap text-text-muted">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function FeedbackClient() {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [kind, setKind] = useState<KindFilter>('all');

  async function load() {
    const res = await fetch('/api/staff/feedback');
    if (res.ok) {
      const data = await res.json();
      setItems(data.items);
    }
    setLoading(false);
  }
  useEffect(() => {
    void load();
  }, []);

  async function patch(id: number, patch: { status?: string; adminNotes?: string }) {
    setItems((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i)));
    await fetch('/api/staff/feedback', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      // The id rides in the BODY now: the route is one platform endpoint rather than a per-row one
      // under a clan, so there is no /[id] segment to carry it.
      body: JSON.stringify({ id, ...patch }),
    });
  }

  if (loading) return <p className="text-text-muted text-sm">Loading…</p>;

  const byStatus = filter === 'open' ? items.filter((i) => i.status === 'open' || i.status === 'in_progress') : items;
  let shown = kind === 'all' ? byStatus : byStatus.filter((i) => i.kind === kind);
  // Feature requests read best by demand.
  if (kind === 'feature' || kind === 'plugin') shown = [...shown].sort((a, b) => b.votes - a.votes);
  const countOf = (k: KindFilter) => (k === 'all' ? byStatus.length : byStatus.filter((i) => i.kind === k).length);

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-card-border bg-card-bg px-4 py-3 text-sm">
        <span className="font-semibold">Links to send</span>
        {LINKS.map((l) => (
          <span key={l.path} className="flex items-center gap-2">
            <span className="text-text-muted">{l.label}</span>
            <CopyLinkButton path={l.path} label="Copy" />
          </span>
        ))}
        <span className="text-xs text-text-dim">Open to anyone, no account needed.</span>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        {FILTERS.filter((k) => k !== 'plugin' || countOf(k) > 0 || kind === k).map((k) => (
          <button
            key={k}
            onClick={() => setKind(k)}
            className={`px-3 py-1.5 text-sm rounded-lg border transition-colors ${
              kind === k ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/40'
            }`}
          >
            {FILTER_LABEL[k]} <span className="text-text-dim">{countOf(k)}</span>
          </button>
        ))}
        <span className="mx-1 h-5 w-px bg-card-border" />
        {(['open', 'all'] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-3 py-1.5 text-sm rounded-lg border transition-colors ${
              filter === f ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/40'
            }`}
          >
            {f === 'open' ? 'Open' : 'Any status'}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="border border-dashed border-card-border rounded-xl p-10 text-center text-text-muted">
          Nothing here, no reports {filter === 'open' ? 'open' : 'yet'}.
        </div>
      ) : (
        <div className="space-y-3">
          {shown.map((i) => {
            const details = parseJsonObject<FeedbackDetails>(i.details);
            const images = parseJsonArray(i.attachments);
            const ctx = parseJsonObject<RespondentContext>(i.context);
            const client = parseJsonObject<Record<string, string>>(i.clientInfo);
            return (
              <div key={i.id} className="border border-card-border rounded-xl bg-card-bg p-4">
                <div className="flex items-start gap-3 flex-wrap">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${KIND_CLS[i.kind] ?? KIND_CLS.feedback}`}>{TAG_LABEL[i.kind] ?? i.kind}</span>
                      <span className="font-semibold">{i.subject}</span>
                      <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${STATUS_CLS[i.status] ?? ''}`}>{i.status.replace('_', ' ')}</span>
                      {(i.kind === 'feature' || i.kind === 'plugin') && <span className="text-xs text-blue-300">{i.votes === 1 ? '1 vote' : `${i.votes} votes`}</span>}
                    </div>
                    <div className="text-xs text-text-muted mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>{i.reporter ?? (i.contact ? `Signed out, Discord: ${i.contact}` : 'Signed out')}</span>
                      {i.clanName && (
                        // ClanLink, not a raw anchor. `/c|s/<slug>` is already a clan's absolute address
                        // so nothing gets prefixed onto it, and going from /staff into a clan CHANGES the
                        // shell, which ClanLink knows to do as a document load.
                        <ClanLink href={clanBasePath({ slug: i.clanSlug!, kind: i.clanKind })} className="text-gold hover:underline">
                          sent from {i.clanName}
                        </ClanLink>
                      )}
                      <LocalTime date={i.createdAt} format="date" />
                      {i.pageUrl && <span className="truncate">came from {i.pageUrl}</span>}
                    </div>
                    {ctx && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {contextTags(ctx).map((t) => (
                          <span key={t} className="rounded-md border border-tile-border bg-tile-bg px-2 py-0.5 text-xs text-text-muted">
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                    {details && Object.keys(details).length > 0 ? (
                      <Details kind={i.kind} d={details} />
                    ) : (
                      <p className="text-sm text-text-muted whitespace-pre-wrap mt-2">{i.body}</p>
                    )}
                    {images.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {images.map((u) => (
                          <a key={u} href={u} target="_blank" rel="noreferrer" className="block h-20 w-32 overflow-hidden rounded-lg border border-card-border hover:border-gold/50">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={u} alt="Attached screenshot" className="h-full w-full object-cover" />
                          </a>
                        ))}
                      </div>
                    )}
                    {client && (
                      <p className="mt-2 text-[11px] text-text-dim">
                        {[client.siteVersion && `v${client.siteVersion}`, client.viewport && `window ${client.viewport}`, client.screen && `screen ${client.screen}`, client.userAgent].filter(Boolean).join(', ')}
                      </p>
                    )}
                    <Textarea
                      defaultValue={i.adminNotes ?? ''}
                      onBlur={(e) => {
                        const v = e.target.value;
                        if (v !== (i.adminNotes ?? '')) patch(i.id, { adminNotes: v });
                      }}
                      rows={2}
                      placeholder="Private notes…"
                      className="mt-3 text-xs"
                    />
                  </div>
                  <div className="w-40 shrink-0">
                    <Select value={i.status} onChange={(v) => patch(i.id, { status: v })} options={STATUS_OPTS} ariaLabel={`Status for ${i.subject}`} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
