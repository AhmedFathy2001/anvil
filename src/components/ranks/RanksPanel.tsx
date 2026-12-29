'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import { clanRankTitle } from '@/lib/clanRankIcons';
import type { Ladder, Rank } from '@/lib/rankLadders';
import { asksAnything, getsFromBelow, isUnused, mainLadder, needWords, noNeeds, rankRows, withRank, type RankRow } from '@/lib/rankList';
import type { RankRule } from '@/lib/rankRules';

import CheckSettings from './CheckSettings';
import EarnedCard from './EarnedCard';
import MemberLookup from './MemberLookup';
import OtherRankList, { labelsOf } from './OtherRankList';
import RankEditor from './RankEditor';
import { Dim, RankLine, RankTableHead, sentence } from './RankTable';
import { Btn, Card, FieldLabel, Fold, LinkBtn, newId, people, RANKS_API, RULES_API, send, STAFF_LABEL, type LaddersView, type RulesView } from './shared';

/**
 * RANKS: one list of the clan's in-game ranks. Each line says who has the rank, what it gets (a Discord
 * role, a role on Anvil: lib/rankRules) and how to earn it (lib/rankLadders); pressing it edits both.
 * Above it, whoever needs a decision; below it, the settings few clans touch.
 */
export default function RanksPanel() {
  const [rules, setRules] = useState<RulesView | null>(null);
  const [view, setView] = useState<LaddersView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [showEmpty, setShowEmpty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState<Set<number>>(new Set());

  const loadLadders = useCallback(async () => {
    const res = await clanFetch(RANKS_API).catch(() => null);
    if (res?.ok) setView((await res.json()) as LaddersView);
  }, []);
  useEffect(() => {
    let live = true;
    const get = (url: string) => clanFetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(url))));
    Promise.all([get(RULES_API), get(RANKS_API)])
      .then(([r, v]) => {
        if (!live) return;
        setRules(r as RulesView);
        setView(v as LaddersView);
      })
      .catch(() => live && setError('Couldn’t load your ranks. Reload the page to try again.'));
    return () => {
      live = false;
    };
  }, []);

  const main = view ? mainLadder(view.ladders) : null;
  const rows = useMemo(() => (rules && view ? rankRows(rules.order, view.rosterRanks, rules.rules, main, clanRankTitle, rules.complete ? rules.fromGame : undefined) : []), [rules, view, main]);
  if (!rules || !view) return <p className={`text-sm ${error ? 'text-accent-red' : 'text-text-muted'}`}>{error ?? 'Loading…'}</p>;

  // ── Saving ──────────────────────────────────────────────────────────────────────────────────

  async function saveRules(patch: Partial<Pick<RulesView, 'rules' | 'order' | 'remove'>>): Promise<string | null> {
    // The order is saved with every change, so "and above" never depends on a guess.
    const r = await send<RulesView>(RULES_API, 'PUT', { order: rules!.order, ...patch });
    if (r.data) setRules(r.data);
    return r.error ?? null;
  }
  async function saveLadders(ladders: Ladder[], staffChannel = view!.staffChannel): Promise<string | null> {
    const r = await send<{ ladders: Ladder[] }>(RANKS_API, 'PUT', { ladders, staffChannel });
    if (r.data) {
      setView({ ...view!, ladders: r.data.ladders, staffChannel });
      await loadLadders();
    }
    return r.error ?? null;
  }
  const replaceLadder = (id: string, next: Ladder | null) => saveLadders(view.ladders.flatMap((l) => (l.id !== id ? [l] : next ? [next] : [])));
  const saveMain = (next: Ladder) => (main ? replaceLadder(main.id, next) : saveLadders([next, ...view.ladders]));

  async function saveRank(row: RankRow, change: { rules?: RankRule[]; rank?: Pick<Rank, 'needs' | 'keep' | 'staffOnly'> }): Promise<string | null> {
    setNote(null);
    if (change.rules) {
      const failed = await saveRules({ rules: [...rules!.rules.filter((r) => r.rank !== row.key), ...change.rules] });
      if (failed) return failed;
    }
    if (change.rank) {
      const failed = await saveMain(withRank(main, rows, row.key, change.rank, newId));
      if (failed) return change.rules ? `What they get is saved, but how to earn it isn’t: ${failed}` : failed;
    }
    setNote(change.rules ? `${row.name} is saved. Discord roles change the next time the roster syncs.` : `${row.name} is saved.`);
    return null;
  }
  /** A setting that saves as soon as it is picked. */
  async function now(what: Promise<string | null>) {
    setBusy(true);
    setNote(null);
    const failed = await what;
    setError(failed);
    setBusy(false);
    return failed;
  }
  /** A rank the clan no longer has: drop what it gave and what it asked for. */
  async function takeOff(row: RankRow) {
    if (row.rules.length > 0 && (await now(saveRules({ rules: rules!.rules.filter((r) => r.rank !== row.key) })))) return;
    if (row.rank) await now(saveMain(withRank(main, rows, row.key, null, newId)));
  }
  async function move(row: RankRow, dir: -1 | 1) {
    const shown = visible.filter((r) => !r.gone).map((r) => r.key);
    const beside = shown[shown.indexOf(row.key) + dir];
    if (!beside) return;
    const order = rules!.order.filter((k) => k !== row.key);
    order.splice(order.indexOf(beside) + (dir === 1 ? 1 : 0), 0, row.key);
    const failed = await now(saveRules({ order }));
    // What ranks need is checked from the lowest up, so that list follows the new order.
    if (!failed && main) await now(saveMain(withRank(main, rankRows(order, view!.rosterRanks, rules!.rules, main, clanRankTitle), '', null, newId)));
  }
  async function updateRoles() {
    setBusy(true);
    setError(null);
    const r = await send('/api/admin/discord/sync-roles', 'POST', {});
    setBusy(false);
    if (r.error) setError(r.error);
    else setNote('Discord roles are up to date for everyone in the clan.');
  }
  async function approve(s: RulesView['suggestions'][number]) {
    setBusy(true);
    setError(null);
    const r = await send(`/api/admin/users/${s.userId}`, 'PUT', s.suggested === 'editor' ? { canEditTiles: true } : { role: s.suggested });
    setBusy(false);
    if (r.error) return setError(r.error);
    setDismissed((d) => new Set(d).add(s.userId));
    setNote(`${s.name} is now ${STAFF_LABEL[s.suggested]}.`);
  }

  // ── What to show ────────────────────────────────────────────────────────────────────────────

  const nobodyYet = rows.every(isUnused);
  const visible = showEmpty || nobodyYet ? rows : rows.filter((r) => !isUnused(r));
  const hidden = rows.length - rows.filter((r) => !isUnused(r)).length;
  const lowest = [...visible].reverse().find((r) => !r.gone)?.key;
  const placed = new Set(rules.fromGame);
  const labels = labelsOf(view);
  const asking = view.ladders.filter(asksAnything);
  const others = view.ladders.filter((l) => l !== main);
  const pending = rules.suggestions.filter((s) => !dismissed.has(s.userId));
  const roleName = (id: string) => `@${rules.roles.find((r) => r.id === id)?.name ?? 'a role'}`;

  const gets = (row: RankRow) => {
    const parts = row.rules.filter((r) => r.roleId || r.staff !== 'none');
    if (parts.length === 0) return <Dim>{getsFromBelow(rules.rules, rules.order, row.key) ? 'Nothing extra' : 'Nothing'}</Dim>;
    return parts.map((r, i) => (
      <span key={r.id}>
        {i > 0 && ', '}
        {r.roleId && <span className="text-gold">{roleName(r.roleId)}</span>}
        {r.roleId && r.staff !== 'none' && ', '}
        {r.staff !== 'none' && `${STAFF_LABEL[r.staff]} on Anvil`}
        {r.staff !== 'none' && !r.staffAuto && <Dim> (asks you)</Dim>}
        {r.mode === 'eq' && <Dim> (this rank only)</Dim>}
      </span>
    ));
  };
  const earn = (row: RankRow) => {
    const r = row.rank;
    if (r && !r.staffOnly && !noNeeds(r.needs)) return sentence(needWords(r.needs, labels));
    if (row.key === lowest) return <Dim>Everyone starts here</Dim>;
    return <Dim>{r && !r.staffOnly ? 'Nothing needed' : 'Staff decide'}</Dim>;
  };

  return (
    <div id="ranks" data-reveal="top" className="scroll-mt-40 space-y-4">
      {asking.length > 0 && <EarnedCard ladders={asking} view={view} onDecided={loadLadders} />}

      {pending.length > 0 && (
        <Card gold title={`${people(pending.length)} could get a role on Anvil`} side="Because of their rank in game.">
          <ul>
            {pending.map((s) => (
              <li key={s.userId} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-card-border-soft py-2.5 text-sm">
                <b className="w-32 font-semibold">{s.name}</b>
                <span className="min-w-0 flex-1 basis-48">
                  {clanRankTitle(s.rank)} in game, so {STAFF_LABEL[s.suggested]} on Anvil{s.current !== 'none' && <Dim> (now {STAFF_LABEL[s.current]})</Dim>}
                </span>
                <span className="flex gap-2">
                  <Btn tone="gold" disabled={busy} onClick={() => void approve(s)}>Approve</Btn>
                  <Btn onClick={() => setDismissed((d) => new Set(d).add(s.userId))}>Not now</Btn>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Your ranks" side={placed.size > 0 ? 'Same order as in game. Click a rank to change it.' : 'Highest first. Click a rank to change it.'}>
        <span id="rank-rules" className="block scroll-mt-24" />
        {nobodyYet && <p className="mb-3 text-sm text-text-muted">These are the usual ranks. Yours appear here once an admin syncs the roster from RuneLite with the Anvil plugin.</p>}
        <RankTableHead />
        <ul>
          {visible.map((row) => (
            <RankLine
              key={row.key}
              name={row.name}
              icon
              who={row.count === 0 ? 'Nobody' : people(row.count)}
              gets={gets(row)}
              earn={earn(row)}
              open={open === row.key}
              onToggle={() => setOpen(open === row.key ? null : row.key)}
            >
              <RankEditor
                row={row}
                lowest={row.key === lowest}
                rules={rules}
                view={view}
                onSave={(change) => saveRank(row, change)}
                onClose={() => setOpen(null)}
                onMove={placed.has(row.key) || row.gone ? undefined : (d) => void move(row, d)}
                onTakeOff={row.gone ? () => void takeOff(row) : undefined}
              />
            </RankLine>
          ))}
        </ul>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p className="text-[12.5px] text-text-muted">Higher ranks also get what the ranks below them get, unless it says “this rank only”.</p>
          {hidden > 0 && !nobodyYet && <LinkBtn onClick={() => setShowEmpty(!showEmpty)}>{showEmpty ? 'Hide ranks nobody has' : `Show ${hidden} more ${hidden === 1 ? 'rank' : 'ranks'} nobody has`}</LinkBtn>}
        </div>
        {note && (
          <p role="status" className="mt-2 flex flex-wrap items-center gap-x-3 text-[13px] text-accent-green-light">
            {note}
            {note.includes('next time') && <LinkBtn onClick={() => void updateRoles()} disabled={busy}>Update them now</LinkBtn>}
          </p>
        )}
        {error && <p role="alert" className="mt-2 text-[13px] text-accent-red">{error}</p>}
      </Card>

      {others.map((l) => (
        <OtherRankList key={l.id} ladder={l} view={view} onSave={(next) => replaceLadder(l.id, next)} />
      ))}

      <section className="rounded-xl border border-card-border bg-card-bg px-5 py-3">
        <Fold title={<span className="text-sm font-semibold text-foreground">More settings</span>}>
          <div className="space-y-6 pb-2">
            {main && asksAnything(main) && (
              <div>
                <h3 className="mb-2 text-sm font-semibold">Checking who has earned a rank</h3>
                <CheckSettings ladder={main} onSave={(l) => now(saveMain(l))} />
              </div>
            )}
            {asking.length > 0 && (
              <div className="max-w-sm">
                <FieldLabel>Tell staff in Discord after each check</FieldLabel>
                <Select
                  value={view.staffChannel ?? ''}
                  onChange={(v) => void now(saveLadders(view.ladders, v || null))}
                  options={[{ value: '', label: 'Don’t post, I’ll look here' }, ...view.channels.map((c) => ({ value: c.id, label: `#${c.name}${c.parentName ? ` (${c.parentName})` : ''}` }))]}
                  disabled={!view.botReady || busy}
                  ariaLabel="Staff channel"
                />
              </div>
            )}
            {view.ladders.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-semibold">Look up one member</h3>
                <MemberLookup view={view} />
              </div>
            )}
            <div>
              <h3 className="mb-2 text-sm font-semibold">Discord roles</h3>
              <Checkbox checked={rules.remove} disabled={busy} onChange={(remove) => void now(saveRules({ remove }))} label="Take roles back when someone is demoted" description="Unless you let them keep it on that rank." />
              <div className="mt-2.5">
                <Btn onClick={() => void updateRoles()} disabled={busy}>Update everyone’s Discord roles now</Btn>
              </div>
            </div>
            {view.ladders.length < 5 && !others.some((l) => l.kind === 'discord') && (
              <div>
                <h3 className="mb-1 text-sm font-semibold">Ranks that only exist in Discord</h3>
                <p className="mb-2 text-[13px] text-text-muted">Your own ranks next to the in-game ones, like Bronze, Silver and Gold. Anvil gives the role when you approve someone.</p>
                <Btn disabled={busy} onClick={() => void now(saveLadders([...view.ladders, { id: newId(), name: 'Discord ranks', kind: 'discord', ranks: [], reviewDay: 0, reviewHour: 18, auto: false, dropAfter: 2 }]))}>
                  Add Discord ranks
                </Btn>
              </div>
            )}
          </div>
        </Fold>
      </section>
    </div>
  );
}
