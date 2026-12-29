'use client';

import { useState } from 'react';

import ClanLink from '@/components/ClanLink';
import { useDialog } from '@/components/Confirm';
import GuideLink from '@/components/GuideLink';
import JoinPathBar from '@/components/JoinPathBar';
import Textarea from '@/components/Textarea';
import { DAY_MS, type JoiningRules } from '@/lib/joiningRules';
import type { JoinRow } from '@/lib/joiningRows';

import AnvilReportStatus from '../AnvilReportStatus';
import { Grading } from '../trials/TrialParts';
import { guestResult, type Send } from './answers';
import { agoWords, day, span } from './when';

const BTN = 'min-h-10 rounded-lg px-4 text-[14px] font-semibold transition-colors disabled:opacity-50';
export const GOLD_BTN = `${BTN} bg-gold text-brown-dark hover:bg-gold-light`;
export const PLAIN_BTN = `${BTN} border border-card-border hover:border-gold/50 hover:text-gold`;
export const RED_BTN = `${BTN} border border-card-border text-[#ff9b8f] hover:border-accent-red/50`;

type Tone = 'good' | 'bad' | 'warn' | 'dim';
const TONE: Record<Tone, string> = { good: 'text-[#86e0b4]', bad: 'text-[#ff9b8f]', warn: 'text-gold', dim: 'text-text-muted' };
interface Fact {
  k: string;
  t: React.ReactNode;
  tone: Tone;
}
interface Act {
  label: string;
  go: () => unknown;
  tone?: 'gold' | 'red';
}
/** An action that takes words first: the box opens, and the same button sends it. */
interface Writing {
  label: string;
  hint: string;
  needsWords: boolean;
  tone: 'gold' | 'red';
  send: (words: string) => Promise<boolean>;
}

const JOINING = '/api/admin/clan/joining';
const DM_HINT = 'They read this on Anvil, and in a Discord message if your bot can reach them.';
const WHY_HINT = 'Why, if you want to say. They read it.';

/**
 * One person on Joining: what they want, what Anvil knows, and what staff can do about it. The same
 * panel for every kind; the buttons go to the route that kind has always used.
 */
export default function JoiningDetail({
  row,
  now,
  busy,
  meUserId,
  trialsOn,
  rules,
  hasInvite,
  send,
  reload,
}: {
  row: JoinRow;
  now: number;
  busy: boolean;
  meUserId: number | null;
  trialsOn: boolean;
  rules: JoiningRules;
  hasInvite: boolean;
  send: Send;
  reload: () => void;
}) {
  const { confirm, notify } = useDialog();
  const [writing, setWriting] = useState<Writing | null>(null);
  const [words, setWords] = useState('');
  const [grading, setGrading] = useState(false);

  const name = row.name;
  const person = (d: { displayName: string | null; discordUsername: string | null } | null) => (d ? `${d.displayName ?? 'Someone'}${d.discordUsername ? ` (@${d.discordUsername})` : ''}` : null);

  let step: number | null = null;
  let long: React.ReactNode = '';
  let after: React.ReactNode = '';
  let face: string | null = null;
  const facts: Fact[] = [];
  const qa: { q: string; a: string }[] = [];
  const acts: Act[] = [];
  const write = (w: Writing) => () => {
    setWriting(w);
    setWords('');
  };
  const path = (accountId: number, action: string, done: string, text?: string) => send(JOINING, { accountId, action, text: text || null }, done);
  const reply = (accountId: number): Act => ({
    label: 'Reply',
    go: write({ label: 'Send reply', hint: DM_HINT, needsWords: true, tone: 'gold', send: (t) => path(accountId, 'reply', `Sent to ${name}.`, t) }),
  });
  const stop = (accountId: number, hint: string): Act => ({
    label: 'Stop here',
    tone: 'red',
    go: write({ label: `Stop for ${name}`, hint, needsWords: false, tone: 'red', send: (t) => path(accountId, 'stop', `Stopped for ${name}.`, t) }),
  });

  switch (row.kind) {
    case 'ask': {
      const a = row.ask;
      const answer = (action: 'accept' | 'decline' | 'reply', text: string | null, done: string) => send('/api/admin/clan/recruits', { id: a.id, action, text }, done);
      step = 0;
      long = `${a.typeLabel ?? 'Account type not known yet'}, asked ${agoWords(a.askedAt, now)} from the Clan Hall or the plugin.`;
      facts.push(a.unproven ? { k: 'Not yet', t: 'They typed this name but have not linked it', tone: 'warn' } : { k: 'Linked', t: 'This is really their character', tone: 'good' });
      for (const c of a.checks) facts.push({ k: c.ok === true ? 'Meets' : c.ok === false ? 'Short' : 'Unknown', t: c.text, tone: c.ok === true ? 'good' : c.ok === false ? 'bad' : 'dim' });
      facts.push({ k: 'Clan', t: a.clansNow === 0 ? 'In no clan now' : a.clansNow === 1 ? 'In 1 other clan' : `In ${a.clansNow} other clans`, tone: 'dim' });
      if (a.staffReply) facts.push({ k: 'You said', t: a.staffReply, tone: 'dim' });
      qa.push(...a.answers);
      if (a.unproven)
        acts.push({
          label: 'Ask them to link it',
          tone: 'gold',
          go: () => answer('reply', `Link ${name} on Anvil first, so we know it is really you. Sign in with the RuneLite plugin while you are logged in, or do the short XP check on the site.`, `${name} was asked to link it.`),
        });
      else acts.push({ label: 'Accept', tone: 'gold', go: () => answer('accept', null, trialsOn ? `${name} is on trial now.` : `${name} accepted.`) });
      acts.push(
        { label: 'Reply', go: write({ label: 'Send reply', hint: DM_HINT, needsWords: true, tone: 'gold', send: (t) => answer('reply', t, `Sent to ${name}.`) }) },
        { label: 'Decline', tone: 'red', go: write({ label: `Decline ${name}`, hint: WHY_HINT, needsWords: false, tone: 'red', send: (t) => answer('decline', t || null, `${name} declined.`) }) },
      );
      const invite = hasInvite && (!trialsOn || rules.invite === 'accept');
      after = a.unproven
        ? 'You can accept once the character is linked. Until then these numbers could belong to anyone.'
        : `Accept ${trialsOn ? `opens their trial${invite ? ' and sends your Discord invite' : ''}` : invite ? 'sends your Discord invite' : 'tells them on Anvil'}. ${hasInvite ? '' : 'Set a Discord invite and it is sent too. '}They count as a member once they are on your in-game member list.`;
      break;
    }
    case 'trial': {
      const t = row.trial;
      step = 1;
      const raids = t.sheet.raids.filter((r) => t.entries[r.id]);
      if (t.status === 'submitted') {
        long = raids.map((r) => `${r.name}: ${t.entries[r.id].way === 'recording' ? 'sent a recording' : 'wants to raid with staff'}`).join('. ') + '.';
        const { done, of, missed, open } = t.tally;
        facts.push({ k: 'Graded', t: open === of ? 'Nothing yet' : `${done} of ${of} done${missed ? `, ${missed} missed` : ''}${open ? `, ${open} to go` : ''}`, tone: open === of ? 'dim' : missed ? 'warn' : 'good' });
        if (t.note && !grading) facts.push({ k: 'They said', t: t.note, tone: 'dim' });
        acts.push({ label: grading ? 'Close the grading' : 'Grade the trial', tone: 'gold', go: () => {
            // The count above is the server's: take it again after grading.
            if (grading) reload();
            setGrading(!grading);
          } }, reply(row.accountId));
        after = 'They see your notes and the result after you decide.';
      } else {
        const reminded = row.note?.remindedAt ?? null;
        long = t.updatedAt ? `Their trial is open. They started choosing ${agoWords(t.updatedAt, now)} and have not sent it in.` : `Their trial opened ${agoWords(t.createdAt, now)}. They have not started it.`;
        if (reminded) facts.push({ k: 'Reminded', t: agoWords(reminded, now), tone: 'dim' });
        if (!reminded || now - Date.parse(reminded) > DAY_MS) acts.push({ label: 'Remind them', tone: 'gold', go: () => path(row.accountId, 'remind', `${name} was reminded.`) });
        acts.push(
          reply(row.accountId),
          {
            label: 'Skip the trial',
            go: async () => {
              if (await confirm({ title: `Let ${name} in without the trial?`, body: 'They are told they are in and move on to the in-game invite.', confirmLabel: 'Skip the trial', tone: 'gold' })) await path(row.accountId, 'skip', `${name} skips the trial.`);
            },
          },
          stop(row.accountId, WHY_HINT),
        );
        after = row.closes ? `With no answer this closes by itself on ${day(row.closes)}. They can ask again.` : 'You see it here as soon as they send it in.';
      }
      break;
    }
    case 'in': {
      const g = row.getIn;
      step = 2;
      long = `${g.passed ? `Passed the ${g.trialTitle && !/^trial$/i.test(g.trialTitle) ? g.trialTitle : 'trial'}` : 'You said yes'} ${agoWords(g.since, now)}. Not in the clan in game yet.`;
      const online = row.note?.onlineAt ?? null;
      if (online && now - Date.parse(online) < 3 * 3_600_000) facts.push({ k: 'Online', t: `Said they are on, ${agoWords(online, now)}`, tone: 'good' });
      facts.push({ k: 'Played', t: g.lastPlayedAt ? agoWords(g.lastPlayedAt, now) : 'Not seen playing yet', tone: g.lastPlayedAt && now - g.lastPlayedAt < DAY_MS ? 'good' : 'dim' });
      if (row.invited && row.note?.invitedAt) facts.push({ k: 'Invited', t: `${agoWords(row.note.invitedAt, now)}${row.note.invitedBy ? ` by ${row.note.invitedBy}` : ''}`, tone: 'good' });
      if (g.words) facts.push({ k: 'You said', t: g.words, tone: 'dim' });
      qa.push(...g.answers);
      acts.push({
        label: 'Copy the name',
        tone: 'gold',
        go: () => navigator.clipboard.writeText(name).then(() => notify(`${name} copied.`), () => notify('Your browser did not allow copying.', 'error')),
      });
      if (!row.invited) acts.push({ label: 'I invited them', go: () => path(row.accountId, 'invited', `${name} marked as invited.`) });
      acts.push(reply(row.accountId), stop(row.accountId, WHY_HINT));
      after = 'Invite them in game. They leave this list by themselves once your in-game member list shows them.';
      break;
    }
    case 'left': {
      const l = row.left;
      const decide = (decision: 'keep' | 'remove', done: string) => send('/api/admin/left-in-game', { seatId: l.seatId, decision }, done);
      long = `${l.rank ? `Was ${l.rank}. ` : ''}Gone from your in-game member list since ${row.at ? day(row.at) : 'recently'}.`;
      if (l.joinedAt && row.at) facts.push({ k: 'Here for', t: span(l.joinedAt.replace(' ', 'T'), row.at), tone: 'dim' });
      acts.push(
        { label: 'Keep as guest', tone: 'gold', go: () => decide('keep', `${name} is a guest now.`) },
        { label: 'Remove', tone: 'red', go: () => decide('remove', `${name} is off the clan.`) },
      );
      after = 'Kicked? Remove. Left on good terms? Keep them as a guest. If they rejoin in game they become a member again either way.';
      break;
    }
    case 'claim': {
      const c = row.claim;
      const who = person(c.requester) ?? 'Someone';
      face = c.requester.avatarUrl;
      long = `${who} wants to link this character.`;
      facts.push({ k: 'Seen', t: `Playing it ${agoWords(row.at, now)}`, tone: 'good' });
      if (c.forwarded) facts.push({ k: 'Anvil', t: c.report ? <AnvilReportStatus report={c.report} /> : 'Waiting for Anvil', tone: 'warn' });
      const act = (action: 'forward' | 'reject') =>
        send(`/api/admin/claim-requests/${c.id}`, { action }, (d) =>
          d.outcome === 'linked'
            ? `${name} is linked. It has only ever been on your roster, so no one else needed to agree.`
            : d.outcome === 'applied'
              ? `${name} is linked. Anvil will double-check it and can undo it if something is wrong.`
              : d.outcome === 'sent'
                ? `Sent to Anvil.${d.why ? ` ${String(d.why)}` : ''}`
                : `${name} was not linked.`,
        );
      if (!c.forwarded)
        acts.push({
          label: 'Yes, that is them',
          tone: 'gold',
          go: async () => {
            if (await confirm({ title: `Link ${name} to ${c.requester.displayName ?? 'this person'}?`, body: `You are saying ${who} on Discord is the player of ${name}. Only confirm if you know them.`, confirmLabel: 'Yes, link it', tone: 'gold' })) await act('forward');
          },
        });
      acts.push({ label: 'Not them', tone: 'red', go: () => act('reject') });
      after = 'If it has only ever been in your clan it is linked straight away. If it is in another clan too, Anvil checks it first. Not sure? Leave it: they can prove it themselves by training a little.';
      break;
    }
    case 'review': {
      const m = row.member;
      face = m.user?.avatarUrl ?? null;
      const who = person(m.user);
      const how = m.verificationMethod === 'manual' && !m.verifiedAt ? 'asked you to confirm it is theirs' : m.verificationMethod === 'plugin_first_use' ? 'was the first to play it with the plugin, so it linked by itself' : m.verificationMethod === 'stat_delta' ? 'linked it by gaining XP on it' : 'linked it';
      long = who ? `${who} ${how}.` : 'Nobody on Anvil is linked to it.';
      if (row.at) facts.push({ k: 'When', t: agoWords(row.at, now), tone: 'dim' });
      if (m.reported) facts.push({ k: 'Anvil', t: m.report ? <AnvilReportStatus report={m.report} /> : 'Waiting for Anvil', tone: 'warn' });
      if (m.notes) qa.push({ q: 'Their note', a: m.notes });
      const act = (action: 'approve' | 'reject' | 'not_member') => send(`/api/admin/verifications/${m.id}`, { action }, (d) => reviewResult(d, name));
      acts.push({ label: 'Approve', tone: 'gold', go: () => act('approve') }, { label: 'Not our member', go: () => act('not_member') });
      if (!m.reported) acts.push({ label: 'Report to Anvil', tone: 'red', go: () => act('reject') });
      after = (
        <>
          They can already play while this waits. Check the Discord name belongs to the character. If it is not theirs, report it: from your owner, about a character only in your clan, that is done straight away. <GuideLink href="/guide/moderator#verify">What to check before you approve</GuideLink>
        </>
      );
      break;
    }
    case 'guest': {
      const g = row.guest;
      long = g.source === 'web' ? 'Asked on the site.' : 'Turned up through the plugin.';
      facts.push({ k: 'Clan', t: g.memberOfAnotherClan ? 'Member of another clan' : 'In no other clan', tone: 'dim' });
      if (g.message) qa.push({ q: 'Message', a: g.message });
      const answer = (decision: 'approve' | 'reject') => send('/api/admin/clan/requests', { ids: [g.id], decision }, (d) => guestResult(d, decision));
      acts.push(
        { label: 'Approve', tone: 'gold', go: () => answer('approve') },
        {
          label: 'Decline',
          tone: 'red',
          go: async () => {
            if (await confirm({ title: `Decline ${name}?`, body: 'They are told no. They can ask again later.', confirmLabel: 'Decline', cancelLabel: 'Keep waiting', tone: 'danger' })) await answer('reject');
          },
        },
      );
      after = 'Guests can join your events that are open to guests.';
      break;
    }
  }

  const note = 'note' in row ? row.note : null;
  const accountId = 'accountId' in row ? row.accountId : null;
  const mine = note?.takenByUserId != null && note.takenByUserId === meUserId;

  return (
    <div data-testid="joining-detail">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="flex min-w-0 items-center gap-2.5 text-[21px] font-bold leading-tight">
          {face && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={face} alt="" width={32} height={32} className="rounded-full" />
          )}
          <span className="min-w-0 break-words">{name}</span>
        </h2>
        {/* clan-prefix: platform -- a character's public page is the apex's. */}
        <ClanLink href={`/p/${encodeURIComponent(name)}`} target="_blank" className="text-[14px] text-gold underline underline-offset-2 hover:text-gold-light">
          Open profile
        </ClanLink>
      </div>
      <p className="mb-4 mt-1 text-[14.5px]">{long}</p>
      {step != null && <JoinPathBar step={step} />}
      {facts.length > 0 && (
        <dl className="mb-4 grid gap-2 text-[14px]">
          {facts.map((f, i) => (
            <div key={i} className="flex gap-3">
              <dt className={`w-[70px] shrink-0 font-semibold ${TONE[f.tone]}`}>{f.k}</dt>
              <dd className="min-w-0 break-words">{f.t}</dd>
            </div>
          ))}
        </dl>
      )}
      {qa.map((q, i) => (
        <div key={i} className="mb-3 text-[14px]">
          <p className="text-[13px] text-text-muted">{q.q}</p>
          <p className="whitespace-pre-wrap break-words">{q.a}</p>
        </div>
      ))}
      {writing ? (
        <div className="mt-2">
          <label className="mb-1.5 block text-[13px] text-text-muted" htmlFor="joining-words">
            {writing.hint}
          </label>
          <Textarea id="joining-words" rows={3} value={words} maxLength={1000} onChange={(e) => setWords(e.target.value)} autoFocus />
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || (writing.needsWords && !words.trim())}
              onClick={async () => {
                if (await writing.send(words.trim())) setWriting(null);
              }}
              className={writing.tone === 'red' ? RED_BTN : GOLD_BTN}
            >
              {writing.label}
            </button>
            <button type="button" onClick={() => setWriting(null)} className="min-h-10 px-3 text-[14px] text-text-muted hover:text-foreground">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          {acts.map((a) => (
            <button key={a.label} type="button" disabled={busy} onClick={() => void a.go()} className={a.tone === 'gold' ? GOLD_BTN : a.tone === 'red' ? RED_BTN : PLAIN_BTN}>
              {a.label}
            </button>
          ))}
        </div>
      )}
      <p className="mt-4 max-w-[62ch] text-[13.5px] leading-relaxed text-text-muted">{after}</p>
      {grading && row.kind === 'trial' && (
        <div className="mt-5 border-t border-card-border pt-5">
          <Grading trial={row.trial} reload={reload} />
        </div>
      )}
      {step != null && accountId != null && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-card-border/70 pt-3 text-[13.5px]">
          <span className="text-text-muted">{mine ? 'You are on this one' : note?.takenBy ? `${note.takenBy} is on this one` : 'Nobody has picked this up'}</span>
          <button type="button" disabled={busy} onClick={() => path(accountId, mine ? 'handback' : 'take', mine ? 'Handed back.' : `You are on ${name}.`)} className="min-h-9 font-semibold text-gold hover:text-gold-light disabled:opacity-50">
            {mine ? 'Hand it back' : 'I will take it'}
          </button>
        </div>
      )}
    </div>
  );
}

function reviewResult(d: Record<string, unknown>, name: string): string {
  if (d.status === 'applied') return 'Taken off them. Anvil will double-check it and can undo it if something is wrong.';
  if (d.status === 'reported') return `Sent to Anvil.${d.why ? ` ${String(d.why)}` : ''}`;
  if (d.status === 'removed') {
    const w = Number(d.withdrawn ?? 0);
    return `${name} is off your clan’s list${w ? `, and ${w === 1 ? 'their sign-up was' : `their ${w} sign-ups were`} withdrawn` : ''}. The character stays with its owner.`;
  }
  const e = (d.entries ?? {}) as { approved?: number; waiting?: number };
  return [
    `${name} confirmed.`,
    e.approved ? (e.approved === 1 ? 'Their invited sign-up is approved and on the team.' : `${e.approved} invited sign-ups are approved and on the team.`) : '',
    e.waiting ? (e.waiting === 1 ? 'One sign-up now waits for the event’s host.' : `${e.waiting} sign-ups now wait for the event’s host.`) : '',
  ]
    .filter(Boolean)
    .join(' ');
}
