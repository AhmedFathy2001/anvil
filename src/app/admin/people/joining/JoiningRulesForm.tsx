'use client';

import { useEffect, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import { useDialog } from '@/components/Confirm';
import { clanFetch } from '@/lib/clanFetch';
import type { JoiningRules } from '@/lib/joiningRules';

import EventOnlyGuests from '../access/EventOnlyGuests';

interface Policy {
  guestPolicy: 'approval' | 'open' | 'closed';
  listed: boolean;
  outsiders: 'event' | 'guest';
  leavers: 'ask' | 'guest' | 'remove';
}

/**
 * The rules for getting in, admins only: who may be a guest, what happens to outsiders and leavers
 * (lib/guestRules), whether the clan is listed, and how joining runs (lib/joiningRules). Each saves as
 * it is picked, and the line under a rule says what the picked choice does.
 */
export default function JoiningRulesForm({ initial, sheet, hasInvite, onSaved }: { initial: JoiningRules; sheet: { on: boolean; raids: string[] }; hasInvite: boolean; onSaved: () => void }) {
  const { notify } = useDialog();
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [rules, setRules] = useState(initial);
  const [trials, setTrials] = useState(sheet.on);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    clanFetch('/api/admin/clan/policy')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Could not load the rules.'))))
      .then((p: Policy) => {
        setPolicy(p);
        // The settings search links to one rule: these rows only exist now.
        requestAnimationFrame(() => document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: 'center' }));
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  async function patch(url: string, body: unknown, undo: () => void) {
    const res = await clanFetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (res?.ok) {
      notify('Saved.');
      onSaved();
      return;
    }
    undo();
    notify(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That did not save.', 'error');
  }
  const setP = (x: Partial<Policy>) => {
    const was = policy;
    setPolicy((p) => (p ? { ...p, ...x } : p));
    void patch('/api/admin/clan/policy', x, () => setPolicy(was));
  };
  const setR = (x: Partial<JoiningRules>) => {
    const was = rules;
    setRules({ ...rules, ...x });
    void patch('/api/admin/clan/joining', x, () => setRules(was));
  };

  if (error) return <p className="rounded-xl border border-accent-red/40 bg-accent-red/10 p-4 text-sm">{error}</p>;
  if (!policy) return <p className="text-sm text-text-muted">Loading…</p>;
  const hasSheet = sheet.raids.length > 0;

  return (
    <div className="flex max-w-[960px] flex-col gap-8" id="guests">
      <div className="overflow-hidden rounded-xl border border-card-border bg-card-bg">
        <Rule
          id="access-guests"
          title="Who can be a guest"
          hint={{ open: 'Turning up is enough. Good for an open clan, noisy otherwise.', approval: 'They wait here until you say yes.', closed: 'Only your own members play. Nobody from outside can enter your events or ask to.' }[policy.guestPolicy]}
          value={policy.guestPolicy}
          options={[['open', 'Anyone'], ['approval', 'Ask first'], ['closed', 'Nobody']]}
          onPick={(guestPolicy) => setP({ guestPolicy })}
        />
        <Rule
          id="access-outsiders"
          title="Outsiders who play one event"
          hint={{ event: 'They play it, then show under Event players, where you can make one a guest.', guest: 'They stay on as guests until you end it.' }[policy.outsiders]}
          value={policy.outsiders}
          options={[['event', 'Just that event'], ['guest', 'Keep as guests']]}
          onPick={(outsiders) => setP({ outsiders })}
        />
        <Rule
          id="access-leavers"
          title="When someone leaves in game"
          hint={{ ask: 'The game does not say if they were kicked, so you decide each time.', guest: 'They keep their history but lose member-only things.', remove: 'They come off the clan on Anvil too, until they rejoin in game.' }[policy.leavers]}
          value={policy.leavers}
          options={[['ask', 'Ask us'], ['guest', 'Keep as guest'], ['remove', 'Remove']]}
          onPick={(leavers) => setP({ leavers })}
        />
        <Rule
          id="access-listing"
          title="List in the Clan Hall"
          hint={policy.listed ? 'People looking for a clan can find yours.' : 'Your clan is not private: links you share still work.'}
          value={policy.listed}
          options={[[true, 'Listed'], [false, 'Not listed']]}
          onPick={(listed) => setP({ listed })}
        />
        <Rule
          id="access-trials"
          title="Trials for new people"
          hint={!hasSheet ? 'Write the checklist below first.' : trials ? 'Accepting someone opens their trial.' : 'Accepting someone means they are in, once you invite them in game.'}
          value={trials}
          disabled={!hasSheet}
          options={[[true, 'On'], [false, 'Off']]}
          onPick={(on) => {
            setTrials(on);
            void patch('/api/admin/clan/joining', { trials: on }, () => setTrials(!on));
          }}
        />
        {trials && (
          <>
            <Rule
              title="Send your Discord invite"
              hint={!hasInvite ? 'You have not set a Discord invite yet, so none is sent.' : rules.invite === 'accept' ? 'So you can plan the trial there.' : 'Nobody joins your Discord before they pass.'}
              value={rules.invite}
              options={[['accept', 'When you accept'], ['pass', 'When they pass']]}
              onPick={(invite) => setR({ invite })}
            />
            <Rule
              title="Trying a trial again"
              hint={{ now: 'They can start over right after “not this time”.', '2w': 'Counted from the day you decided. You can let someone in sooner.', staff: 'You open it for them, under On trial.' }[rules.retry]}
              value={rules.retry}
              options={[['now', 'Right away'], ['2w', 'After 2 weeks'], ['staff', 'When you say so']]}
              onPick={(retry) => setR({ retry })}
            />
            <Rule
              title="No answer from them"
              hint={rules.closeAfter ? 'A trial nobody touches closes by itself, and they can ask again.' : 'An open trial waits for as long as it takes.'}
              value={rules.closeAfter}
              options={[[7, '7 days'], [14, '14 days'], [30, '30 days'], [0, 'Never']]}
              onPick={(closeAfter) => setR({ closeAfter })}
            />
          </>
        )}
        <Row title="Trial checklist" hint={hasSheet ? `${sheet.raids.join(', ')}. Applicants fill it in from your clan page.` : 'What you look for in an applicant. They see it before they start.'}>
          <ClanLink href="/admin/people/joining/trials" className="text-[14px] text-gold underline underline-offset-2 hover:text-gold-light">
            {hasSheet ? 'Edit the checklist' : 'Write the checklist'}
          </ClanLink>
        </Row>
        <Row title="Requirements and join questions" hint="What people must have, and what they answer when they ask to join.">
          <ClanLink href="/admin/clan#clan-recruiting" className="text-[14px] text-gold underline underline-offset-2 hover:text-gold-light">
            Edit on the clan profile
          </ClanLink>
        </Row>
      </div>
      <EventOnlyGuests />
    </div>
  );
}

function Row({ id, title, hint, children }: { id?: string; title: string; hint: string; children: React.ReactNode }) {
  return (
    <div id={id} className="flex scroll-mt-24 flex-wrap items-center gap-x-6 gap-y-2.5 border-b border-card-border/70 px-4 py-4 last:border-b-0">
      <div className="min-w-0 flex-[1_1_260px]">
        <h3 className="text-[15px] font-semibold">{title}</h3>
        <p className="mt-0.5 text-[13.5px] text-text-muted">{hint}</p>
      </div>
      {children}
    </div>
  );
}

function Rule<T extends string | number | boolean>({ id, title, hint, value, options, onPick, disabled }: { id?: string; title: string; hint: string; value: T; options: [T, string][]; onPick: (v: T) => void; disabled?: boolean }) {
  return (
    <Row id={id} title={title} hint={hint}>
      <div role="radiogroup" aria-label={title} className="flex flex-wrap gap-1.5">
        {options.map(([v, label]) => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={v === value}
            disabled={disabled}
            onClick={() => v !== value && onPick(v)}
            className={`min-h-10 rounded-lg border px-3.5 text-[14px] font-medium transition-colors disabled:opacity-50 ${v === value ? 'border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/40 hover:text-foreground'}`}
          >
            {label}
          </button>
        ))}
      </div>
    </Row>
  );
}
