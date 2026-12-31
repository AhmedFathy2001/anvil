'use client';

// What the polls screens share (PollsAdmin, WinnersPickAdmin): the shapes the API answers with, and a few fields.

import ClanLink from '@/components/ClanLink';
import type { Metric, Run } from '@/components/PollOptionPicker';
import Select, { type SelectOption } from '@/components/Select';
import type { PollOption, PollSetup, WeeklyKind, WinnersPickConfig } from '@/lib/clanPolls';

export interface AdminPoll {
  id: number;
  kind: string;
  status: string;
  question: string;
  options: { id: string; label: string; icon: string | null; votes: number }[];
  closesAt: string | null;
  pickBy: string | null;
  voters: number;
  result: { chosen?: string[]; tied?: string[]; made?: number[]; by?: string };
  make: string;
  startAt: string | null;
  /** What staff may still change; null once something has been set up from it. */
  edit: { options: PollOption[]; setup: PollSetup | null; rename: boolean } | null;
  roundKind: WeeklyKind | null;
  resultMode: string;
  topN: number;
  pickers: number;
  onDiscord: boolean;
  createdAt: string;
  made: { id: number; title: string; startDate: string; endDate: string }[];
}
export interface Voters {
  voters: { key: string; name: string; via: 'site' | 'discord'; at: string; counts: boolean; byName: boolean; options: string[] }[];
  members: number;
}
export interface View {
  polls: AdminPoll[];
  winnersPick: WinnersPickConfig;
  staffChannel: string | null;
  botReady: boolean;
  channels: { id: string; name: string; parentName: string | null }[];
  competitions: { id: number; title: string; type: string; kind: WeeklyKind | null; startDate: string; endDate: string; setup: PollSetup }[];
  /** What an option may be, 'rush' and 'hunt' included. */
  types: string[];
  /** This person may promise prizes and fees. */
  money: boolean;
  pots: { hcwCoffer: boolean; mainAvailable: number; hcwAvailable: number };
  metrics: Metric[];
  runs: Run[];
  maxOptions: number;
  /** Fewer for a clan whose own bot posts Discord's built-in poll. */
  maxInDiscord: number;
}

export const API = '/api/admin/polls';
export const JSON_HEADERS = { 'Content-Type': 'application/json' };

export const HOURS: SelectOption[] = [12, 24, 48, 72, 120, 168].map((h) => ({ value: String(h), label: h < 48 ? `${h} hours` : `${h / 24} days` }));

/** Which channel a poll is posted in; without one to offer, why, and where to fix it. */
export function ChannelField({ label, view, value, onChange, none = 'Site only' }: { label: string; view: View; value: string; onChange: (v: string) => void; none?: string }) {
  if (view.botReady && view.channels.length > 0) {
    return (
      <label className="block">
        <span className="mb-1 block text-xs text-text-muted">{label}</span>
        <Select value={value} onChange={onChange} options={[{ value: '', label: none }, ...view.channels.map((c) => ({ value: c.id, label: `#${c.name}${c.parentName ? ` (${c.parentName})` : ''}` }))]} />
      </label>
    );
  }
  return (
    <div>
      <span className="mb-1 block text-xs text-text-muted">{label}</span>
      <p className="text-sm">
        {none}. <span className="text-text-muted">{view.botReady ? 'Anvil’s bot can’t post in any of your channels yet.' : 'Your Discord server isn’t connected to Anvil’s bot yet.'}</span>{' '}
        <ClanLink href="/admin/discord" className="text-gold hover:text-gold-light">
          {view.botReady ? 'Check the bot' : 'Connect it'}
        </ClanLink>
      </p>
    </div>
  );
}


/** A titled part of a form. */
export function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-card-border bg-card-bg p-5">
      <h3 className="mb-4 text-[15px] font-bold">{title}</h3>
      {children}
    </section>
  );
}
