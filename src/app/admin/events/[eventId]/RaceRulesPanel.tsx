'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Checkbox from '@/components/Checkbox';
import NumberInput from '@/components/NumberInput';
import { useDialog } from '@/components/Confirm';
import { clanFetch } from '@/lib/clanFetch';
import { cn } from '@/lib/utils';
import { RACE_ROAD_MODES, type RaceRoadMode } from '@/lib/raceRoutes';
import { RACE_EASE_HOURS_MAX, RACE_LIFELINES_MAX, type RaceEaseRule, type RaceHideAhead, type RaceLifelinesRule } from '@/lib/eventRules';
import { Choice } from './tiles/RaceRouteEditor';

/**
 * A tile race's own rules, in the Board & rules drawer (./BoardRules): what happens at a fork, early
 * finishes, easier options and hidden tiles. They sat in four folds under the Edit map; the map now
 * only draws the road. Each one saves the moment it changes, as it did there.
 */
export default function RaceRulesPanel({
  eventId,
  eventStarted,
  raceBank,
  raceRoad,
  raceHideAhead,
  raceEase,
  raceLifelines,
  standingsHidden,
  canChangeStaffHide,
  withEasier,
}: {
  eventId: number;
  eventStarted: boolean;
  raceBank: boolean;
  raceRoad: RaceRoadMode;
  raceHideAhead: RaceHideAhead;
  raceEase: RaceEaseRule | null;
  raceLifelines: RaceLifelinesRule | null;
  standingsHidden: boolean;
  canChangeStaffHide: boolean;
  /** Board tiles with an easier option written on them. */
  withEasier: number;
}) {
  const router = useRouter();
  const { notify } = useDialog();
  const [bank, setBank] = useState(raceBank);
  const [road, setRoad] = useState(raceRoad);
  const [hide, setHide] = useState<RaceHideAhead>(raceHideAhead);

  async function changeRoad(next: RaceRoadMode) {
    if (next === road) return;
    const prev = road;
    setRoad(next);
    const res = await clanFetch(`/api/events/${eventId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: { raceRoad: next } }) });
    if (!res.ok) {
      setRoad(prev);
      const data = await res.json().catch(() => ({}));
      return notify(data.error || 'Could not save that setting.', 'error');
    }
    router.refresh();
  }

  async function changeHide(next: RaceHideAhead) {
    if (next === hide) return;
    const prev = hide;
    setHide(next);
    const res = await clanFetch(`/api/events/${eventId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: { raceHideAhead: next } }) });
    if (!res.ok) {
      setHide(prev);
      const data = await res.json().catch(() => ({}));
      return notify(data.error || 'Could not save that setting.', 'error');
    }
    router.refresh();
  }

  // Easier options (lib/raceEase): saved the moment they change, any time, like the hidden tiles.
  const [ease, setEase] = useState<RaceEaseRule | null>(raceEase);
  const [lifelines, setLifelines] = useState<RaceLifelinesRule | null>(raceLifelines);
  async function saveEase(next: RaceEaseRule | null) {
    const prev = ease;
    setEase(next);
    const res = await clanFetch(`/api/events/${eventId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: { raceEase: next } }) });
    if (!res.ok) {
      setEase(prev);
      const data = await res.json().catch(() => ({}));
      return notify(data.error || 'Could not save that setting.', 'error');
    }
    router.refresh();
  }
  async function saveLifelines(next: RaceLifelinesRule | null) {
    const prev = lifelines;
    setLifelines(next);
    const res = await clanFetch(`/api/events/${eventId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: { raceLifelines: next } }) });
    if (!res.ok) {
      setLifelines(prev);
      const data = await res.json().catch(() => ({}));
      return notify(data.error || 'Could not save that setting.', 'error');
    }
    router.refresh();
  }

  async function toggleBank(on: boolean) {
    setBank(on);
    const res = await clanFetch(`/api/events/${eventId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: { raceBank: on } }) });
    if (!res.ok) {
      setBank(!on);
      const data = await res.json().catch(() => ({}));
      return notify(data.error || 'Could not save that setting.', 'error');
    }
    router.refresh();
  }

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <RaceRuleTitle>At a fork</RaceRuleTitle>
        <div role="radiogroup" aria-label="How a team's road is set at a fork" className="grid gap-2 sm:grid-cols-3">
          {RACE_ROAD_MODES.map((m) => (
            <Choice
              key={m.key}
              name="race-road"
              checked={road === m.key}
              disabled={eventStarted}
              onSelect={() => void changeRoad(m.key)}
              title={m.label}
              body={m.key === 'choose' ? `${m.help} The captain (or team staff; any member if the team has neither) picks; an admin can reset a pick.` : m.help}
            />
          ))}
        </div>
        {eventStarted && <p className="text-[11px] text-text-muted">This can’t change once the event has started.</p>}
        <Checkbox
          checked={bank}
          onChange={(on) => void toggleBank(on)}
          disabled={eventStarted}
          label="Bank early finishes"
          description="Off: only tiles open on a team's road count. On: a valid finish on a tile the team hasn't reached yet is kept, and the tile completes the moment their road reaches it — it never skips ahead or opens anything early."
        />
      </section>

      <section className="space-y-3">
        <RaceRuleTitle>Easier options</RaceRuleTitle>
        <p className="text-xs text-text-muted">
          Open a tile and add an easier option to it: the same task with a smaller number, or a different task. It stays hidden from players until one of the two switches below turns it on. From then on the tile reads “this, or the easier option”: finishing either one finishes the tile, so nothing a team already did is lost.
        </p>
        {(ease || lifelines) && withEasier === 0 && (
          <p className="text-xs text-gold">No tile has an easier option yet, so these switches have nothing to open. Open a tile on the map and choose “Add an easier option”.</p>
        )}
        <Checkbox
          checked={!!ease}
          onChange={(on) => void saveEase(on ? { hours: 24 } : null)}
          label="Get easier over time"
          description="On the event clock, for everyone: after each interval the next step’s easier option opens. Step 1 after one interval, step 2 after two, and so on. A tile with a second easier option opens it one interval after its first."
        />
        {ease && (
          <div className="pl-6 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-text-muted">Every</span>
            <NumberInput
              value={ease.hours}
              min={1}
              max={RACE_EASE_HOURS_MAX}
              fallback={24}
              aria-label="Hours between easing steps"
              className="w-20"
              onChange={(hours) => setEase({ hours })}
              onBlur={() => void saveEase({ hours: Math.min(RACE_EASE_HOURS_MAX, Math.max(1, Math.round(ease.hours))) })}
            />
            <span className="text-text-muted">hours after the race starts</span>
          </div>
        )}
        <Checkbox
          checked={!!lifelines}
          onChange={(on) => void saveLifelines(on ? { count: 3, afterHours: 12, opens: 'first' } : null)}
          label="Lifelines"
          description="Each team gets a few for the whole race. Spending one on a tile they’re stuck on opens that tile’s easier option for that team only. They see what it is only after spending. The captain or team staff spends it; any member on a team with neither."
        />
        {lifelines && (
          <div className="pl-6 space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <NumberInput
                value={lifelines.count}
                min={1}
                max={RACE_LIFELINES_MAX}
                fallback={3}
                aria-label="Lifelines per team"
                className="w-20"
                onChange={(count) => setLifelines({ ...lifelines, count })}
                onBlur={() => void saveLifelines({ ...lifelines, count: Math.min(RACE_LIFELINES_MAX, Math.max(1, Math.round(lifelines.count))) })}
              />
              <span className="text-text-muted">per team, usable on a tile once it has been open to them for</span>
              <NumberInput
                value={lifelines.afterHours}
                min={0}
                max={RACE_EASE_HOURS_MAX}
                fallback={0}
                aria-label="Hours a tile must be open before a lifeline works on it"
                className="w-20"
                onChange={(afterHours) => setLifelines({ ...lifelines, afterHours })}
                onBlur={() => void saveLifelines({ ...lifelines, afterHours: Math.min(RACE_EASE_HOURS_MAX, Math.max(0, Math.round(lifelines.afterHours))) })}
              />
              <span className="text-text-muted">hours (0 = straight away)</span>
            </div>
            <div role="radiogroup" aria-label="What a lifeline opens" className="grid gap-2 sm:grid-cols-2">
              <Choice
                name="race-lifeline-opens"
                checked={lifelines.opens === 'first'}
                onSelect={() => void saveLifelines({ ...lifelines, opens: 'first' })}
                title="The first easier option"
                body="One lifeline opens one easier option. Fits tiles whose options are a ladder: 100 kills, then 50."
              />
              <Choice
                name="race-lifeline-opens"
                checked={lifelines.opens === 'all'}
                onSelect={() => void saveLifelines({ ...lifelines, opens: 'all' })}
                title="Every easier option on the tile"
                body="One lifeline opens all of them and the team does whichever it likes. Fits tiles whose options are different tasks."
              />
            </div>
          </div>
        )}
        <ul className="space-y-1.5 text-xs text-text-muted list-disc pl-4">
          <li>Kills and XP on an easier option count from when the tile opened for the team, so a team already past the easier number finishes the moment it opens.</li>
          <li>Both switches can be on together, and both can be changed while the race is running.</li>
        </ul>
      </section>

      <section className="space-y-3">
        <RaceRuleTitle>Hidden tiles</RaceRuleTitle>
        <Checkbox
          checked={hide !== 'off'}
          onChange={(on) => void changeHide(on ? 'players' : 'off')}
          disabled={hide === 'staff' && !canChangeStaffHide}
          label="Hide every tile but your own road"
          description="Players see only their own road: the tiles their team has done and the ones it can play now. Every other tile, including other roads on the same step, shows as a locked “?” until their team can reach it. Admins and tile editors still see every tile."
        />
        {hide !== 'off' && (
          <div className="pl-6">
            <Checkbox
              checked={hide === 'staff'}
              onChange={(on) => void changeHide(on ? 'staff' : 'players')}
              disabled={!canChangeStaffHide}
              label="Also hide from event staff"
              description={
                canChangeStaffHide
                  ? 'Admins, moderators and team staff see the same locked tiles as players. Only you (the clan owner) and people you give tile editing on this board can see every tile.'
                  : 'Admins, moderators and team staff see the same locked tiles as players. Only the clan owner can change this.'
              }
            />
          </div>
        )}
        <HiddenTilesPreview />
        <ul className="space-y-1.5 text-xs text-text-muted list-disc pl-4">
          <li>The map keeps its shape: locked tiles keep their place and roads, with no name, picture or task.</li>
          <li>Discord: a post that names a tile goes only to that team’s own Discord channel while another team can’t see the tile yet. Shared channels get no tile name.</li>
          <li>The plugin, the website, link previews and stream overlays all show the same locked tiles.</li>
          <li>Once the race ends, every tile shows.</li>
          <li>This hides tiles on Anvil, not in conversation: once a team reaches a tile its players know it, and other teams can hear about it by word of mouth.</li>
          {standingsHidden && <li>“Hide progress until…” is on too: other teams’ progress stays hidden as well, so players only see their own team’s tiles and place until it lifts.</li>}
        </ul>
      </section>
    </div>
  );
}

function RaceRuleTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="text-sm font-semibold text-foreground">{children}</h3>;
}

/** What a player sees with tiles hidden: done, where they are, next, then locked ones. */
function HiddenTilesPreview() {
  const dot = 'w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold border-2';
  const stops: { key: string; cls: string; inner: string; label: string }[] = [
    { key: 'done', cls: 'border-gold bg-gold/20 text-gold', inner: '✓', label: 'Done' },
    { key: 'now', cls: 'border-gold bg-gold text-brown-dark', inner: '✓', label: 'You’re here' },
    { key: 'next', cls: 'border-dashed border-gold text-foreground', inner: 'B', label: 'Next' },
    { key: 'h1', cls: 'border-[#332a22] text-text-muted opacity-70', inner: '?', label: 'Locked' },
    { key: 'h2', cls: 'border-[#332a22] text-text-muted opacity-70', inner: '?', label: 'Locked' },
  ];
  return (
    <div className="rounded-lg border border-card-border bg-[#141010] px-3 py-2.5" aria-label="What a player sees">
      <p className="text-[11px] text-text-muted mb-2">What a player sees</p>
      <div className="flex items-start gap-3 overflow-x-auto">
        {stops.map((st) => (
          <span key={st.key} className="flex flex-col items-center gap-1 shrink-0">
            <span className={cn(dot, st.cls)} aria-hidden>{st.inner}</span>
            <span className="text-[10px] text-text-muted">{st.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

