'use client';

import { useEffect, useMemo, useState } from 'react';
import ClanLink from '@/components/ClanLink';
import ChipsInput from '@/components/ChipsInput';
import DateTimePicker from '@/components/DateTimePicker';
import Input from '@/components/Input';
import { clanFetch, clanUrl } from '@/lib/clanFetch';
import type { TileCsvRow } from '@/lib/csvTiles';
import { territoryStarterRows } from '@/lib/gameModes/territoryStarter';
import {
  LENGTHS,
  clanSlugFrom,
  nextSaturdayNoon,
  quickCreateBody,
  quickFormat,
  setForYou,
  type LengthKey,
  type QuickFormat,
  type QuickKind,
  type WhoKey,
} from '@/lib/quickCreate';
import EntryGatePicker from '@/components/EntryGatePicker';
import Switch from '@/components/Switch';
import type { EntryGates, GateOptions } from '@/lib/entryGates';

/**
 * New event in three questions: what are we playing, when, and who's playing. Everything else is set
 * for you (lib/quickCreate) and said in plain words before you create it; the full wizard
 * (/admin/events/new) and the event's own tabs are where every other choice lives.
 */

interface Starter {
  boardId: number | null;
  title: string | null;
  rows: TileCsvRow[];
}

type StartKey = 'saturday' | 'pick' | 'later';

function starterUrl(f: QuickFormat): string | null {
  const s = f.starter;
  if (!s || s.kind === 'territory') return null;
  if (s.kind === 'count') return `/api/admin/library/starter?count=${s.count}`;
  return `/api/admin/library/starter?format=${s.kind === 'race' ? 'tilerace' : 'bingo'}&size=${s.size}`;
}

function starterNeed(f: QuickFormat): number {
  const s = f.starter;
  if (!s) return 0;
  if (s.kind === 'grid') return s.size * s.size;
  if (s.kind === 'race') return s.size;
  if (s.kind === 'count') return s.count;
  return territoryStarterRows().length;
}

function Question({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h2 className="flex items-baseline gap-2.5">
        <span className="display text-2xl font-bold text-gold">{n}</span>
        <span className="text-base font-extrabold">{title}</span>
      </h2>
      {children}
    </section>
  );
}

function Pill({ on, onClick, children, disabled }: { on: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={`min-h-[44px] rounded-lg border px-3.5 text-sm transition-colors disabled:opacity-50 ${
        on ? 'border-gold bg-gold/10 font-bold text-gold-light' : 'border-card-border hover:border-gold/40'
      }`}
    >
      {children}
    </button>
  );
}

export default function FirstEventClient({
  suggestedName,
  first,
  creator = false,
  friends = null,
  offered,
  discordReady = false,
}: {
  suggestedName: string;
  first: boolean;
  /** A creator space: offer "Who can join?" (lib/entryGates); no clan v clan. */
  creator?: boolean;
  /** A Supporter's friends host (lib/friendEventRules): private, invite link only, capped by their tier. */
  friends?: { playersCap: number; tierName: string } | null;
  /** The kinds this clan has switched on (Admin, Features), by wizard key. */
  offered: string[];
  /** The clan's event channel is set (lib/discord bingoChannelReady): offer "Create and post to Discord". */
  discordReady?: boolean;
}) {
  // A friends event is a small private board: the three simple kinds. Everywhere else, the eight a
  // clan runs most, solo added for a creator space (a stream plays everyone for themselves).
  const kinds = useMemo(() => {
    const keep: QuickKind[] = friends
      ? ['classic', 'solo', 'race']
      : creator
        ? ['classic', 'solo', 'leagues', 'race', 'challenge', 'battleship', 'elimination', 'luckydraw']
        : ['classic', 'leagues', 'race', 'challenge', 'battleship', 'territory', 'elimination', 'luckydraw'];
    return keep.map(quickFormat).filter((f) => offered.includes(f.wizard));
  }, [friends, creator, offered]);

  // "Who can join?" for a creator space. Options load only there.
  const [gates, setGates] = useState<EntryGates | null>(null);
  const [gateOpts, setGateOpts] = useState<GateOptions | null>(null);
  const [gateNote, setGateNote] = useState<string | null>(null);
  useEffect(() => {
    if (!creator) return;
    let live = true;
    clanFetch('/api/admin/creator/gates')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: GateOptions | null) => live && d && setGateOpts(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [creator]);

  const [name, setName] = useState(suggestedName);
  // Until the host types their own, the name follows the kind: "Iron Wolves Battleship #4".
  const [nameTouched, setNameTouched] = useState(false);
  const [pick, setPick] = useState<QuickKind>(kinds[0]?.key ?? 'classic');
  const f = quickFormat(pick);
  const [startKey, setStartKey] = useState<StartKey>('saturday');
  const [pickedStart, setPickedStart] = useState('');
  const [lengthKey, setLengthKey] = useState<LengthKey>(f.lengths[0]);
  const [who, setWho] = useState<WhoKey>(creator ? 'anyone' : 'clan');
  const [clanLinks, setClanLinks] = useState<string[]>([]);
  const [useStarter, setUseStarter] = useState(true);
  const [starters, setStarters] = useState<Partial<Record<QuickKind, Starter | 'none'>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<number | null>(null);
  const [invitePath, setInvitePath] = useState<string | null>(null);
  const [filled, setFilled] = useState(false);
  const [takesSignups, setTakesSignups] = useState(false);
  const [uninvited, setUninvited] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  // "Create and post to Discord": on by default where there is a channel to post to. A friends
  // event is private (invite link only), so it never posts.
  const canPost = discordReady && !friends;
  const [postToDiscord, setPostToDiscord] = useState(true);
  const [posted, setPosted] = useState<'yes' | string | null>(null);

  // Worked out in the browser, so the day and the time are the host's own (not the server's zone).
  const [saturday, setSaturday] = useState<Date | null>(null);
  useEffect(() => {
    setSaturday(nextSaturdayNoon(new Date()));
  }, []);
  const startIso = startKey === 'saturday' ? saturday?.toISOString() ?? '' : startKey === 'pick' ? pickedStart : '';
  const lengthHours = startIso ? LENGTHS[lengthKey].hours : null;
  const starter = f.starter?.kind === 'territory' ? ({ boardId: null, title: null, rows: territoryStarterRows() } as Starter) : starters[pick];
  const hasStarter = !!f.starter && starter !== 'none';
  const slugs = clanLinks.map(clanSlugFrom).filter((s): s is string => !!s);
  const badLinks = clanLinks.filter((l) => !clanSlugFrom(l));

  const choose = (k: QuickKind) => {
    setPick(k);
    const next = quickFormat(k);
    if (!next.lengths.includes(lengthKey)) setLengthKey(next.lengths[0]);
    if (next.solo && who === 'clans') setWho('clan');
    if (!nameTouched && /\bBingo\b/.test(suggestedName)) setName(suggestedName.replace(/\bBingo\b/, next.key === 'classic' || next.solo ? 'Bingo' : next.name));
  };

  // Ready-made tiles for the picked kind, fetched once per kind.
  useEffect(() => {
    const url = starterUrl(f);
    if (!url || starters[pick]) return;
    let live = true;
    const need = starterNeed(f);
    clanFetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Starter | null) => {
        if (!live) return;
        const ok = d && Array.isArray(d.rows) && d.rows.length === need;
        setStarters((m) => ({ ...m, [pick]: ok ? d : 'none' }));
      })
      .catch(() => live && setStarters((m) => ({ ...m, [pick]: 'none' })));
    return () => {
      live = false;
    };
  }, [pick, f, starters]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (startKey === 'pick' && !pickedStart) {
      setError('Pick a start date, or choose another start.');
      return;
    }
    if (who === 'clans' && slugs.length === 0) {
      setError('Paste at least one clan link, or pick another answer to "Who\'s playing?".');
      return;
    }
    const tiles = useStarter && starter && starter !== 'none' ? starter : null;
    setBusy(true);
    setError(null);
    try {
      const res = await clanFetch('/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          quickCreateBody({
            f,
            name,
            who: friends || creator ? 'clan' : who,
            startIso: startIso || null,
            lengthHours,
            tileLabels: tiles ? tiles.rows.map((r) => r.label ?? '') : null,
            friends: !!friends,
          }),
        ),
      });
      const data: { id?: number; error?: string; invitePath?: string } = await res.json().catch(() => ({}));
      if (!res.ok || !data.id) {
        setError(data.error || 'That didn’t work. Try again.');
        return;
      }
      // Tracking config rides in through the shared importer (the create API only speaks labels),
      // exactly like the full wizard. A failed import still leaves a named board, never a lost event.
      if (tiles) {
        await clanFetch(`/api/events/${data.id}/tiles/import`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rows: tiles.rows }),
        }).catch(() => {});
        // Territory war: every region's pool filled for the whole war (Edit tiles can do it again).
        if (f.starter?.kind === 'territory') {
          await clanFetch(`/api/events/${data.id}/territory`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'fill-pools', mode: 'fill' }),
          }).catch(() => {});
        }
        if (tiles.boardId != null) {
          await clanFetch(`/api/admin/library/boards/${tiles.boardId}/use`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ eventId: data.id }),
          }).catch(() => {});
        }
      }
      // Us against other clans: each pasted clan gets its invite. Never fatal; the ones that didn't go
      // out are named on the next screen, and Settings, Who can play retries them.
      const failed: string[] = [];
      if (who === 'clans' && !friends && !creator) {
        for (const clanSlug of slugs) {
          const r = await clanFetch(`/api/events/${data.id}/co-hosts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clanSlug }),
          }).catch(() => null);
          if (!r?.ok) failed.push(clanSlug);
        }
      }
      // Who can join rides on its own route (checked against the space's Twitch and Discord there).
      if (gates) {
        const g = await clanFetch(`/api/events/${data.id}/gate`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gates }),
        }).catch(() => null);
        if (!g?.ok) {
          const d = await g?.json().catch(() => null);
          setGateNote(`${d?.error ?? 'Who can join wasn’t saved.'} Anyone can join for now. Change it in the event’s settings.`);
        }
      }
      // The announcement goes out last, once the tiles, invites and gates are in. Never fatal: the
      // event exists either way, and the next screen says what happened.
      if (canPost && postToDiscord) {
        const p = await clanFetch(`/api/events/${data.id}/announce`, { method: 'POST' }).catch(() => null);
        const d = p ? await p.json().catch(() => ({})) : {};
        setPosted(p?.ok ? 'yes' : (d.error ?? 'The Discord post did not go out. Post it from the event later.'));
      }
      setCreated(data.id);
      setInvitePath(data.invitePath ?? null);
      setFilled(Boolean(tiles));
      setUninvited(failed);
      setTakesSignups(Boolean(startIso) && new Date(startIso).getTime() > Date.now());
    } finally {
      setBusy(false);
    }
  }

  if (created != null) {
    // THE LINK PEOPLE ARE SENT. A friends event's is its private invite (/f/<token>, on the apex). A
    // clan event still ahead of its start takes sign-ups, so its link is the sign-up page. A creator
    // space joins from the event page itself, and an event with no start ahead gets the page.
    const signupLink = !invitePath && !creator && takesSignups;
    const link = invitePath
      ? `${window.location.origin}${invitePath}`
      : `${window.location.origin}${clanUrl(signupLink ? `/events/${created}/signup` : `/events/${created}`)}`;
    return (
      <div className="mx-auto max-w-xl py-6">
        <div className="rounded-2xl border border-gold/30 bg-card-bg p-6 text-center sm:p-8">
          <h1 className="display text-3xl font-semibold">Your event is ready</h1>
          <p className="mt-2 text-text-muted">
            {friends
              ? 'Send this link to your friends. Only people with it can join.'
              : signupLink
                ? 'Send this link to the people you want in. It signs them in and takes them to the sign-up.'
                : creator
                  ? 'Share this link on stream or in Discord.'
                  : 'Sign-ups open once the event has a start date still ahead of it. Until then, this is the page to share.'}
          </p>
          {posted === 'yes' && <p className="mt-2 text-sm text-accent-green-light">Posted to your clan&rsquo;s Discord with a Join button.</p>}
          {posted && posted !== 'yes' && <p className="mt-2 text-sm text-accent-red">{posted}</p>}
          {gateNote && <p className="mt-2 text-sm text-accent-red">{gateNote}</p>}
          {uninvited.length > 0 && (
            <p className="mt-2 text-sm text-accent-red">
              These clans weren&rsquo;t invited: {uninvited.join(', ')}. Try again from the event&rsquo;s Settings, Who can play.
            </p>
          )}
          <p className="mt-4 break-all rounded-lg bg-brown-dark px-3 py-2 font-mono text-sm text-foreground">{link}</p>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
            className="mt-5 min-h-[44px] w-full rounded-xl bg-gold px-6 py-4 text-lg font-semibold text-brown-dark transition-colors hover:bg-gold-light"
          >
            {copied ? 'Copied!' : friends ? 'Copy invite link' : signupLink ? 'Copy the sign-up link' : 'Copy the event link'}
          </button>
        </div>
        <div className="mt-4 flex flex-wrap justify-center gap-x-6 gap-y-1 text-[13px] text-text-dim">
          <ClanLink href={`/events/${created}`} className="inline-flex min-h-[44px] items-center hover:text-gold">
            Open the event page
          </ClanLink>
          <ClanLink href={`/admin/events/${created}`} className="inline-flex min-h-[44px] items-center hover:text-gold">
            {filled ? 'Change your tiles' : 'Fill in your tiles'}
          </ClanLink>
        </div>
      </div>
    );
  }

  const chips = setForYou(f, friends || creator ? 'clan' : who, lengthHours);
  const askWho = !friends;
  const whoOptions: [WhoKey, string, string][] = creator
    ? [['anyone', 'Anyone', 'Viewers join with one tap. Set who can join below.']]
    : [
        ['clan', 'Our clan', f.solo ? 'Members join with one tap' : 'Members join with one tap, teams split evenly'],
        ...(f.solo ? [] : [['clans', 'Us against other clans', 'Paste their clan links, one team per clan'] as [WhoKey, string, string]]),
        ['anyone', 'Anyone', 'Listed publicly, strangers join with one tap'],
      ];

  return (
    <form onSubmit={create} className="mx-auto max-w-5xl space-y-6 py-2">
      <header className="space-y-1.5">
        <h1 className="display text-3xl font-semibold sm:text-4xl">
          {friends ? 'New friends event' : first ? 'Create your first event' : 'New event'}
        </h1>
        <p className="text-text-muted">
          {friends
            ? `Private, by invite link only. As a ${friends.tierName} you can have up to ${friends.playersCap} players across friends events that run at the same time.`
            : 'Three questions. Everything else is set for you and can change later.'}
        </p>
      </header>

      <Question n={1} title="What are we playing?">
        <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2 lg:grid-cols-4">
          {kinds.map((k) => {
            const on = pick === k.key;
            return (
              <button
                key={k.key}
                type="button"
                aria-pressed={on}
                onClick={() => choose(k.key)}
                className={`flex min-h-[44px] flex-col gap-1 rounded-xl p-3.5 text-left transition-colors ${
                  on ? 'border-2 border-gold bg-gold/10' : 'border border-card-border bg-card-bg hover:border-gold/40'
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className={`text-[15px] font-extrabold ${on ? 'text-gold-light' : ''}`}>{k.name}</span>
                  {k.isNew && <span className="rounded bg-gold px-1.5 py-px text-[10px] font-extrabold text-brown-dark">NEW</span>}
                </span>
                <span className="text-sm leading-snug text-[#d8cbb3]">{k.line}</span>
              </button>
            );
          })}
        </div>
        {!friends && (
          <ClanLink href="/admin/events/new" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-gold hover:text-gold-light">
            See every kind of event
          </ClanLink>
        )}
      </Question>

      <div className={`grid gap-6 ${askWho ? 'md:grid-cols-2' : ''}`}>
        <Question n={2} title="When?">
          <div className="space-y-3 rounded-xl border border-card-border bg-card-bg p-3.5">
            <div className="flex flex-wrap gap-2">
              <Pill on={startKey === 'saturday'} onClick={() => setStartKey('saturday')}>
                {saturday
                  ? `Next Saturday, ${saturday.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${saturday.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
                  : 'Next Saturday 12:00'}
              </Pill>
              <Pill on={startKey === 'pick'} onClick={() => setStartKey('pick')}>Pick a date</Pill>
              <Pill on={startKey === 'later'} onClick={() => setStartKey('later')}>I&rsquo;ll start it myself</Pill>
            </div>
            {startKey === 'pick' && (
              <DateTimePicker value={pickedStart} onChange={setPickedStart} ariaLabel="Start date and time" placeholder="Pick the start" />
            )}
            {startKey !== 'later' && (
              <div className="flex flex-wrap gap-2">
                {f.lengths.map((l) => (
                  <Pill key={l} on={lengthKey === l} onClick={() => setLengthKey(l)}>{LENGTHS[l].label}</Pill>
                ))}
              </div>
            )}
            <p className="text-xs text-text-muted">
              {startKey === 'later'
                ? 'No dates yet: start it from the event page when you are ready.'
                : f.key === 'elimination'
                  ? 'Elimination runs its rounds: they are sized to fill the length you pick.'
                  : `Lengths that suit ${f.name.toLowerCase()} come first.`}
            </p>
          </div>
        </Question>

        {askWho && (
          <Question n={3} title="Who's playing?">
            <div className="space-y-2 rounded-xl border border-card-border bg-card-bg p-3.5">
              {whoOptions.map(([key, title, line]) => {
                const on = who === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setWho(key)}
                    className={`block min-h-[44px] w-full rounded-lg border px-3 py-2.5 text-left text-sm ${on ? 'border-gold bg-gold/10' : 'border-card-border hover:border-gold/40'}`}
                  >
                    <strong className={on ? 'text-gold-light' : ''}>{title}</strong>
                    <span className={on ? 'text-[#d8cbb3]' : 'text-text-muted'}> {line}</span>
                  </button>
                );
              })}
              {who === 'clans' && !creator && (
                <div className="space-y-1 pt-1">
                  <ChipsInput value={clanLinks} onChange={setClanLinks} ariaLabel="Clan links" placeholder="Paste a clan link and press Enter" maxTagLength={200} />
                  <p className="text-xs text-text-muted">
                    {badLinks.length
                      ? `Not a clan link: ${badLinks.join(', ')}.`
                      : 'Each clan gets an invite and fields one team; only invited clans see it. Paste a link like anvilosrs.com/c/their-clan, or the part after /c/.'}
                  </p>
                </div>
              )}
              {creator && gateOpts && <EntryGatePicker value={gates} onChange={setGates} options={gateOpts} />}
            </div>
          </Question>
        )}
      </div>

      <section className="space-y-4 rounded-2xl border border-[#5a4526] bg-card-bg p-4 sm:p-5">
        <div className="space-y-2">
          <h2 className="text-[15px] font-extrabold">Set for you</h2>
          <ul className="flex flex-wrap gap-1.5">
            {(hasStarter && !useStarter ? [`${starterNeed(f)} blank tiles for you to fill in`, ...chips.slice(1)] : chips).map((c) => (
              <li key={c} className="rounded-full border border-card-border bg-brown-dark/60 px-2.5 py-1 text-xs text-[#d8cbb3]">{c}</li>
            ))}
          </ul>
          {f.starter && f.starter.kind !== 'territory' && (
            <p className="text-xs text-text-muted">
              {starter === undefined
                ? 'Picking ready-made tiles...'
                : starter === 'none'
                  ? 'No ready-made tiles for this one yet, so the board starts blank.'
                  : useStarter
                    ? `${starter.title ? `${starter.title}: ` : ''}${starter.rows.slice(0, 3).map((r) => r.label).join(', ')}${starter.rows.length > 3 ? `, and ${starter.rows.length - 3} more` : ''}. `
                    : 'Blank tiles: you write every one. '}
              {starter && starter !== 'none' && (
                <button type="button" onClick={() => setUseStarter(!useStarter)} className="inline-flex min-h-[44px] items-center font-semibold text-gold hover:text-gold-light">
                  {useStarter ? 'Start blank instead' : 'Use the ready-made tiles'}
                </button>
              )}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label htmlFor="ev-name" className="mb-1 block text-sm font-medium">Name</label>
            <Input id="ev-name" value={name} onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }} required maxLength={100} className="min-h-[44px] rounded-xl px-4 text-base" />
          </div>
          <button
            type="submit"
            disabled={busy || !name.trim() || (useStarter && !!f.starter && starter === undefined)}
            className="min-h-[48px] rounded-xl bg-gold px-6 text-base font-extrabold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
          >
            {busy ? 'Creating...' : canPost && postToDiscord ? 'Create and post to Discord' : 'Create event'}
          </button>
        </div>
        {canPost ? (
          <Switch checked={postToDiscord} onChange={setPostToDiscord} className="min-h-[44px] text-sm">
            Post it to your clan&rsquo;s Discord with a Join button
          </Switch>
        ) : (
          !friends && (
            <p className="text-xs text-text-muted">
              Want it posted in Discord with a Join button?{' '}
              <ClanLink href="/admin/integrations" className="font-semibold text-gold hover:text-gold-light">
                Connect Discord under Integrations
              </ClanLink>
              , then create it here.
            </p>
          )
        )}
        {error && <p className="text-sm text-accent-red">{error}</p>}
      </section>

      <p className="text-xs text-text-muted">
        After creating, you get the link to share. Every admin tab is still there for anyone who wants to tweak, and{' '}
        <ClanLink href={`/admin/events/new?format=${f.wizard}`} className="font-semibold text-gold hover:text-gold-light">
          the full form
        </ClanLink>{' '}
        has every option up front.
      </p>
    </form>
  );
}
