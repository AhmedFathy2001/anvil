'use client';

import { characterState, mayJoinWith } from '@/lib/characterState';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { BOSSES, SKILLS, SKILL_LABELS, SKILL_ALIASES } from '@/lib/constants';
import type { SignupProfile, HoursRange } from '@/lib/signup';
import { TIMEZONE_OPTIONS } from '@/lib/signup';
import Select from '@/components/Select';
import Input from '@/components/Input';
import Textarea from '@/components/Textarea';
import { clanFetch } from '@/lib/clanFetch';
import ClanLink from '@/components/ClanLink';
import AddCharacterClient from '@/app/profile/AddCharacterClient';
import LinkAccountClient from '@/app/profile/LinkAccountClient';
import NameCharacterInline from '@/components/NameCharacterInline';
import EnterEvent from '@/app/events/[eventId]/EnterEvent';
import SignedUpCard from './SignedUpCard';
import Checkbox, { CheckboxBox } from '@/components/Checkbox';
import Radio from '@/components/Radio';
import { useDialog } from '@/components/Confirm';
import { DEFAULT_SIGNUP_FIELDS, type SignupFields } from '@/lib/eventRules';
import SignupQuestions, { type AnswerValue } from '@/components/SignupQuestions';
import type { SurveyQuestionView } from '@/lib/survey';

interface FeeCollectorOption {
  id: number;
  displayName: string;
  discordUsername: string | null;
  role: string;
}

interface MyAccount {
  id: number;
  rsn: string;
  isPrimary: number;
  verifiedAt: string | null;
  verificationMethod: string | null;
  provisional: number;
}

interface ExistingSignup {
  id: number;
  clanMemberId: number;
  status: string;
  profile: SignupProfile;
  signedUpAt: string;
  updatedAt: string;
  requestedTeamId: number | null;
}

interface FeeRow {
  id: number;
  amount: number;
  status: string;
  collectedByUserId: number | null;
  reportedCollectorUserId: number | null;
  proofBlobUrl: string | null;
  confirmedAt: string | null;
  notes: string | null;
}

interface Props {
  /** Which optional sections this board asks for — see lib/eventRules `signupFields`. */
  fields?: SignupFields;
  /** Ids of the person's accounts the plugin has already reported from, so the form does not tell them to run it. */
  pluginSeenIds?: number[];
  /** The board's own questions, asked after the built-in sections. */
  questions?: SurveyQuestionView[];
  eventId: number;
  event: {
    signupFee: number | null;
    signupOpensAt: string | null;
    signupDeadline: string | null;
    captainSelectionDeadline: string | null;
    startDate: string | null;
  };
  myAccounts: MyAccount[];
  /** Their characters in none of the clans running this (lib/eventSeats): picking one plays it as a guest. */
  otherCharacters?: MyAccount[];
  /** What a guest pays, where the board charges guests differently. */
  guestFee?: number | null;
  /**
   * Whether this person has ANY character on Anvil, seated here or not. With no seat here, it tells
   * "link a character" (none at all) apart from "not on this clan's roster yet" (has some elsewhere).
   */
  hasAnyCharacter?: boolean;
  // How many of their accounts this person may enter (event.maxAccountsPerPerson). 1 = classic.
  maxAccounts: number;
  // clanMemberIds of the accounts they currently have an active sign-up with (pre-checks the picker).
  signedUpMemberIds: number[];
  // Per-account fees (multi-account 'per-account' fee mode). Length ≤ 1 in per-person mode → hidden.
  accountFees: { rsn: string; amount: number; status: string }[];
  existingSignup: ExistingSignup | null;
  fee: FeeRow | null;
  prefillClanMemberId: number | null;
  prefillProfile: SignupProfile;
  /**
   * Pre-ticks read from the entered accounts (lib/capability suggestSignup): bosses they're doing now,
   * non-combat skills they clearly train. Only on a first sign-up for this event; labelled on the form.
   */
  suggested?: { bosses: string[]; skills: string[] };
  windowOpen: boolean;
  windowReason: 'not_open_yet' | 'closed' | 'event_started' | 'off' | null;
  /**
   * Team-choice events (rules.teamChoice): the host built the teams up front and the applicant
   * names the one they're joining. Null on a drafted event, and on an invite (the link already
   * decided). It stays a REQUEST — the host approves it — so the copy never promises a seat.
   */
  teamChoice: {
    teams: { id: number; name: string; color: string; size?: number; full?: boolean }[];
    requestedTeamId: number | null;
    /**
     * 'request' (rules.teamChoice): staff approve the ask. 'pick' (teamPlacement 'pick'): the choice
     * seats them at once, and a full team cannot be picked. 'clan': each clan is a team; only a guest
     * (nobody in `clanSides`) is asked, and staff have the last word.
     */
    mode?: 'request' | 'pick' | 'clan';
    cap?: number | null;
  } | null;
  /** Clan-team boards: the team each of their characters (by seat id) plays for as a member of that clan. */
  clanSides?: Record<number, { id: number; name: string; color: string }> | null;
  /** Where the board places sign-ups (lib/teamPlacement); null on an invite, which already decided. */
  placement?: 'auto' | 'pick' | 'draft' | 'solo' | null;
  /** The team they are already on, if any. */
  seatedTeam?: { id: number; name: string; color: string } | null;
  /**
   * Arrived through a team's invite link (lib/teamInvites). Everything about the form is the same —
   * same questions, same accounts, same fee — but the entry lands on that team, approved, so say so
   * rather than letting someone submit believing they're entering the draft pool.
   */
  invite?: { token: string; teamId: number; teamName: string } | null;
  /** The clan hosting the event, for naming a character inline (null for a creator space's event). */
  host?: { slug: string; name: string; path: string; viewerIsStaff: boolean } | null;
  /** A creator space's event (lib/creatorSpaces): no clan, no member list — just "join". */
  creator?: boolean;
}

const WINDOW_MESSAGES: Record<NonNullable<Props['windowReason']>, string> = {
  not_open_yet: 'Sign-ups are not open yet.',
  closed: 'The sign-up deadline has passed.',
  event_started: 'This event has already started.',
  off: 'This event has no sign-up form: the organisers add the players.',
};

// Tongue-in-cheek clan banter shown next to the hours fields — but it now reacts to what
// they actually type instead of a fixed "kek" line. Nothing is stored or validated; it just
// "diagnoses" their lifestyle from the active hours so the joke lands on their own numbers.

// Derive a representative active-hours-per-week figure from whatever's filled in: prefer the
// weekly range (upper bound, else lower), otherwise extrapolate from the daily range × 7.
function weeklyActiveHours(dailyMin: string, dailyMax: string, weeklyMin: string, weeklyMax: string): number | null {
  const num = (s: string) => {
    const v = parseFloat(s);
    return Number.isFinite(v) ? v : null;
  };
  const wk = num(weeklyMax) ?? num(weeklyMin);
  if (wk != null) return wk;
  const day = num(dailyMax) ?? num(dailyMin);
  if (day != null) return day * 7;
  return null;
}

// Map active hours/week → an employed / unemployed / no-social-life verdict.
function activityVerdict(hoursPerWeek: number | null): string {
  if (hoursPerWeek == null) return 'Fill in your hours and we’ll diagnose your lifestyle.';
  if (hoursPerWeek <= 0) return 'Zero hours? Bold strategy for a bingo signup.';
  if (hoursPerWeek <= 10) return 'Verdict: employed, well-adjusted, touches grass. Suspicious.';
  if (hoursPerWeek <= 25) return 'Verdict: part-time job, part-time gamer — respectable balance.';
  if (hoursPerWeek <= 45) return 'Verdict: unemployed (allegedly). Plenty of free time.';
  if (hoursPerWeek <= 70) return 'Verdict: no social life detected. Your team thanks you.';
  if (hoursPerWeek <= 112) return 'Verdict: OSRS is your whole personality now. Respect.';
  return 'Verdict: touch grass speedrun any%. Please see sunlight.';
}

// Read one bound of an HoursRange as a form string ('' when absent).
function hoursBound(range: HoursRange | undefined, bound: 'min' | 'max'): string {
  const v = range?.[bound];
  return v === undefined ? '' : String(v);
}

// Build an HoursRange from two form strings, or undefined when both are blank.
// The server sanitizer clamps and normalizes, so we just collect what was typed.
function rangeFromInputs(min: string, max: string): HoursRange | undefined {
  const lo = min === '' ? undefined : Number(min);
  const hi = max === '' ? undefined : Number(max);
  const out: HoursRange = {};
  if (lo !== undefined && Number.isFinite(lo)) out.min = lo;
  if (hi !== undefined && Number.isFinite(hi)) out.max = hi;
  return out.min === undefined && out.max === undefined ? undefined : out;
}

// A labelled min–max number-input pair.
function RangeRow({
  label,
  min,
  max,
  onMin,
  onMax,
  disabled,
  maxVal,
  step,
}: {
  label: string;
  min: string;
  max: string;
  onMin: (v: string) => void;
  onMax: (v: string) => void;
  disabled: boolean;
  maxVal: number;
  step: number;
}) {
  const inputCls =
    'w-full px-2 py-1.5 rounded-lg bg-brown-dark border border-card-border text-sm focus:outline-none focus:border-gold/60';
  return (
    <div className="block">
      <span className="text-xs text-text-muted">{label}</span>
      <div className="flex items-center gap-1.5 mt-1">
        <Input
          type="number"
          min={0}
          max={maxVal}
          step={step}
          value={min}
          onChange={(e) => onMin(e.target.value)}
          disabled={disabled}
          placeholder="min"
          aria-label={`${label} minimum`}
          className={inputCls}
        />
        <span className="text-text-muted text-xs">–</span>
        <Input
          type="number"
          min={0}
          max={maxVal}
          step={step}
          value={max}
          onChange={(e) => onMax(e.target.value)}
          disabled={disabled}
          placeholder="max"
          aria-label={`${label} maximum`}
          className={inputCls}
        />
      </div>
    </div>
  );
}

export default function SignupForm({
  eventId,
  event,
  myAccounts,
  otherCharacters = [],
  guestFee = null,
  hasAnyCharacter = false,
  maxAccounts,
  signedUpMemberIds,
  accountFees,
  existingSignup,
  fee,
  prefillClanMemberId,
  prefillProfile,
  suggested,
  windowOpen,
  windowReason,
  invite = null,
  teamChoice: teamChoiceProp = null,
  clanSides = null,
  placement = null,
  seatedTeam = null,
  fields = DEFAULT_SIGNUP_FIELDS,
  pluginSeenIds = [],
  questions = [],
  creator = false,
  host = null,
}: Props) {
  const router = useRouter();
  const [requestedTeamId, setRequestedTeamId] = useState<number | null>(teamChoiceProp?.requestedTeamId ?? null);
  const { confirm } = useDialog();
  const verifiedAccounts = useMemo(
    () => {
      const seated = myAccounts.filter((a) => mayJoinWith(a));
      return seated.length > 0 ? [...seated, ...otherCharacters] : seated;
    },
    [myAccounts, otherCharacters],
  );

  // Default selection: the accounts they're already signed up with → prefill-from-prior → first
  // verified account. Filtered to accounts they can actually pick.
  const initialSelected = useMemo(() => {
    const eligible = new Set(verifiedAccounts.map((a) => a.id));
    if (signedUpMemberIds.some((id) => eligible.has(id))) {
      return signedUpMemberIds.filter((id) => eligible.has(id));
    }
    const fallback =
      prefillClanMemberId && eligible.has(prefillClanMemberId)
        ? prefillClanMemberId
        : verifiedAccounts[0]?.id ?? 0;
    return fallback ? [fallback] : [];
  }, [verifiedAccounts, signedUpMemberIds, prefillClanMemberId]);

  const initialProfile = (existingSignup ?? { profile: prefillProfile }).profile;
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set(initialSelected));
  // Seated as a guest a moment ago (the page refreshed under this form): the character that just became
  // available must be the one picked, or the form says "Pick the RSN" about its only option.
  useEffect(() => {
    setSelectedIds((prev) => {
      // A guest pick has a seat of its own once it is signed up, so its old id is gone from the list.
      const kept = [...prev].filter((id) => verifiedAccounts.some((a) => a.id === id));
      if (kept.length === prev.size && prev.size > 0) return prev;
      return kept.length > 0 || initialSelected.length === 0 ? new Set(kept) : new Set(initialSelected);
    });
  }, [initialSelected, verifiedAccounts]);

  // Clan-team boards: the main character's clan settles the team, so there is nothing to ask a member.
  const leadId = verifiedAccounts.find((a) => selectedIds.has(a.id) && a.isPrimary === 1)?.id ?? [...selectedIds][0];
  // What this pick would owe: a guest character pays the guest fee, where there is one.
  const pickFee = leadId != null && leadId < 0 && guestFee != null ? guestFee : event.signupFee;
  const clanSide = leadId != null ? (clanSides?.[leadId] ?? null) : null;
  const teamChoice = teamChoiceProp?.mode === 'clan' && (clanSide || seatedTeam) ? null : teamChoiceProp;

  // Toggle an account. At maxAccounts=1 it behaves like a radio (replace); above that it's a capped
  // multi-select (a checked account always toggles off; an unchecked one adds only while under the cap).
  function toggleAccount(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else if (maxAccounts <= 1) {
        next.clear();
        next.add(id);
      } else if (next.size < maxAccounts) {
        next.add(id);
      }
      return next;
    });
  }
  const [activeDailyMin, setActiveDailyMin] = useState<string>(hoursBound(initialProfile.activeDailyHours, 'min'));
  const [activeDailyMax, setActiveDailyMax] = useState<string>(hoursBound(initialProfile.activeDailyHours, 'max'));
  const [activeWeeklyMin, setActiveWeeklyMin] = useState<string>(hoursBound(initialProfile.activeWeeklyHours, 'min'));
  const [activeWeeklyMax, setActiveWeeklyMax] = useState<string>(hoursBound(initialProfile.activeWeeklyHours, 'max'));
  const [afkDailyMin, setAfkDailyMin] = useState<string>(hoursBound(initialProfile.afkDailyHours, 'min'));
  const [afkDailyMax, setAfkDailyMax] = useState<string>(hoursBound(initialProfile.afkDailyHours, 'max'));
  const [afkWeeklyMin, setAfkWeeklyMin] = useState<string>(hoursBound(initialProfile.afkWeeklyHours, 'min'));
  const [afkWeeklyMax, setAfkWeeklyMax] = useState<string>(hoursBound(initialProfile.afkWeeklyHours, 'max'));
  const [timezone, setTimezone] = useState<string>(initialProfile.timezone ?? '');
  // Their own answers (this sign-up, else their last one) win; suggestions only add to a first sign-up.
  const fromStats = useMemo(
    () => ({
      bosses: new Set(existingSignup ? [] : (suggested?.bosses ?? []).filter((k) => !(prefillProfile.bosses ?? []).includes(k))),
      skills: new Set(existingSignup ? [] : (suggested?.skills ?? []).filter((k) => !(prefillProfile.skills ?? []).includes(k))),
    }),
    [existingSignup, suggested, prefillProfile],
  );
  const [bosses, setBosses] = useState<Set<string>>(
    new Set([...((existingSignup?.profile ?? prefillProfile).bosses ?? []), ...fromStats.bosses]),
  );
  const [skills, setSkills] = useState<Set<string>>(
    new Set([...((existingSignup?.profile ?? prefillProfile).skills ?? []), ...fromStats.skills]),
  );
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>(
    () => (existingSignup?.profile ?? prefillProfile).answers ?? {},
  );
  const [notes, setNotes] = useState<string>(
    (existingSignup?.profile ?? prefillProfile).notes ?? '',
  );
  const [submitting, setSubmitting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bossFilter, setBossFilter] = useState('');
  const [skillFilter, setSkillFilter] = useState('');
  // Signed up: the page is the confirmation, and the form is folded behind "Change my sign-up".
  const signedUp = !!existingSignup && existingSignup.status !== 'withdrawn';
  const [editing, setEditing] = useState(false);
  const [justSaved, setJustSaved] = useState<'joined' | 'updated' | null>(null);
  // The save isn't over until the page has caught up with it, so the button waits for the refresh too.
  const [refreshing, startRefresh] = useTransition();
  const cardRef = useRef<HTMLDivElement>(null);
  const formTopRef = useRef<HTMLDivElement>(null);
  // The save button is at the foot of a long form: bring the answer to them.
  useEffect(() => {
    if (!justSaved || !signedUp) return;
    cardRef.current?.scrollIntoView({ block: 'center' });
    cardRef.current?.focus({ preventScroll: true });
  }, [justSaved, signedUp]);

  // One troll line per event, stable across renders and visitors.
  const trollLine = useMemo(
    () => activityVerdict(weeklyActiveHours(activeDailyMin, activeDailyMax, activeWeeklyMin, activeWeeklyMax)),
    [activeDailyMin, activeDailyMax, activeWeeklyMin, activeWeeklyMax],
  );

  const filteredBosses = useMemo(() => {
    if (!bossFilter.trim()) return BOSSES;
    const q = bossFilter.trim().toLowerCase();
    return BOSSES.filter(
      (b) => b.label.toLowerCase().includes(q) || b.aliases?.some((a) => a.includes(q)),
    );
  }, [bossFilter]);

  const filteredSkills = useMemo(() => {
    const all = SKILLS.filter((s) => s !== 'overall');
    if (!skillFilter.trim()) return all;
    const q = skillFilter.trim().toLowerCase();
    return all.filter(
      (s) => (SKILL_LABELS[s] ?? s).toLowerCase().includes(q) || SKILL_ALIASES[s]?.some((a) => a.includes(q)),
    );
  }, [skillFilter]);

  function toggle(set: Set<string>, value: string, setter: (s: Set<string>) => void) {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setter(next);
  }

  // Bulk select all currently-filtered bosses (so "filter raid → select all" adds just the
  // raids), unioned into whatever's already picked. Clear empties the whole set.
  const selectAllBosses = () =>
    setBosses(new Set([...bosses, ...filteredBosses.map((b) => b.key)]));
  const selectAllSkills = () =>
    setSkills(new Set([...skills, ...filteredSkills]));

  // The optional block is folded until asked for.
  const [detailsOpen, setDetailsOpen] = useState(false);
  const requiredQuestions = questions.filter((q) => q.required);
  const optionalQuestions = questions.filter((q) => !q.required);
  const hasOptional =
    !!(fields.availability || fields.timezone || fields.bosses || fields.skills || fields.notes) || optionalQuestions.length > 0;
  const answeredCount =
    bosses.size + skills.size + (notes.trim() ? 1 : 0) + (timezone ? 1 : 0) + optionalQuestions.filter((q) => answers[String(q.id)] !== undefined).length;
  function changeAnswer(id: number, value: AnswerValue | undefined) {
    setAnswers((prev) => {
      const next = { ...prev };
      // An emptied answer is removed rather than stored as "" — an absent key and a blank
      // string would otherwise be two ways to say the same nothing.
      if (value === undefined) delete next[String(id)];
      else next[String(id)] = value;
      return next;
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (selectedIds.size === 0) {
      setError(maxAccounts > 1 ? 'Pick at least one account to play with.' : 'Pick the RSN you want to play with.');
      return;
    }
    if (teamChoice && teamChoice.mode !== 'clan' && teamChoice.teams.length > 0 && requestedTeamId == null) {
      setError('Pick the team you want to join.');
      return;
    }
    setSubmitting(true);
    try {
      const profile: SignupProfile = {
        activeDailyHours: rangeFromInputs(activeDailyMin, activeDailyMax),
        activeWeeklyHours: rangeFromInputs(activeWeeklyMin, activeWeeklyMax),
        afkDailyHours: rangeFromInputs(afkDailyMin, afkDailyMax),
        afkWeeklyHours: rangeFromInputs(afkWeeklyMin, afkWeeklyMax),
        timezone: timezone || undefined,
        bosses: Array.from(bosses),
        skills: Array.from(skills),
        notes: notes.trim() || undefined,
        answers: Object.keys(answers).length > 0 ? answers : undefined,
      };

      const res = await clanFetch(`/api/events/${eventId}/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clanMemberIds: Array.from(selectedIds),
          profile,
          inviteToken: invite?.token,
          requestedTeamId,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to save sign-up');
      }
      const outcome = signedUp ? 'updated' : 'joined';
      startRefresh(() => {
        setJustSaved(outcome);
        setEditing(false);
        router.refresh();
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save sign-up');
    } finally {
      setSubmitting(false);
    }
  }

  async function withdraw() {
    const ok = await confirm({
      title: 'Withdraw your sign-up?',
      body: `Your place goes back to the ${creator ? 'host' : 'clan'}. You can sign up again any time before the deadline closes.`,
      confirmLabel: 'Withdraw',
    });
    if (!ok) return;
    setWithdrawing(true);
    try {
      const res = await clanFetch(`/api/events/${eventId}/signup`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to withdraw');
      }
      setJustSaved(null);
      setEditing(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to withdraw');
    } finally {
      setWithdrawing(false);
    }
  }

  // No character to sign up with. Fix it HERE rather than sending them to their profile with no way
  // back: linking refreshes this page, and the form appears the moment a character is theirs.
  if (verifiedAccounts.length === 0) {
    if (myAccounts.length > 0) {
      // Seated here, just not checked yet — prove the first one is theirs.
      return (
        <div className="border border-card-border rounded-xl bg-card-bg p-5 space-y-3">
          <h2 className="font-semibold">First, show us {myAccounts[0].rsn} is yours</h2>
          <p className="text-sm text-text-muted">
            One quick XP check: we pick one of your skills, you gain 1,000 XP in it within 30 minutes, and the
            sign-up form appears right here.
          </p>
          <LinkAccountClient initialRsn={myAccounts[0].rsn} />
        </div>
      );
    }
    // A creator space has no member list: their character just isn't in this event yet, and the one
    // join button (EnterEvent, creator mode) is the whole answer.
    if (hasAnyCharacter && creator) {
      return <EnterEvent eventId={eventId} signupFee={event.signupFee} signupsOpen={windowOpen} creator />;
    }
    // Invited to a team: the join card says everything (who, what, one press). No member-list talk.
    if (hasAnyCharacter && invite) {
      return <EnterEvent eventId={eventId} signupFee={event.signupFee} signupsOpen={windowOpen} />;
    }
    if (hasAnyCharacter) {
      return (
        <div className="border border-card-border rounded-xl bg-card-bg p-5 space-y-3">
          <h2 className="font-semibold">You’re not on this clan’s member list yet</h2>
          <p className="text-sm text-text-muted">
            Your character is linked to Anvil, but this clan&rsquo;s member list doesn&rsquo;t have it. If
            you&rsquo;re in the clan in game, ask an admin to sync the member list from the plugin. If
            you&rsquo;re from another clan, you can sign up as a guest right here.
          </p>
          {/* The guest door itself, not a link back to the event page that holds it — that was a loop:
              the event page sent them here, and this sent them back. Joining as a guest refreshes the
              page and the form appears. */}
          <EnterEvent eventId={eventId} signupFee={event.signupFee} signupsOpen={windowOpen} />
        </div>
      );
    }
    return (
      <div className="border border-card-border rounded-xl bg-card-bg p-5 space-y-3">
        {invite && (
          <p className="rounded-lg border border-gold/30 bg-gold/10 px-3 py-2 text-sm font-medium text-gold">
            You&apos;re invited to join <strong>{invite.teamName}</strong>. One thing first:
          </p>
        )}
        <h2 className="font-semibold">{host?.viewerIsStaff ? 'Add your own character' : 'Which character is yours?'}</h2>
        <p className="text-sm text-text-muted">
          {host?.viewerIsStaff
            ? 'You run this event, and you can play in it too. Name your character here and the sign-up form appears.'
            : 'Name your RuneScape character once and the sign-up form appears right here.'}
        </p>
        {host ? (
          // The same box as the clan page's apply step: the name, then how to confirm it. A name on
          // the clan's in-game member list is told the plugin recognises it. The clan's own staff are
          // not offered "ask staff": they would be asking themselves.
          <NameCharacterInline
            slug={host.slug}
            clanName={host.name}
            clanPath={host.path}
            returnPath={host.path}
            mode="event"
            signedIn
            applyLabel="Continue"
            ways={host.viewerIsStaff ? ['plugin', 'xp'] : undefined}
            inviteToken={invite?.token ?? null}
          />
        ) : (
          <AddCharacterClient first />
        )}
      </div>
    );
  }

  // A character still waiting on staff to vouch: the entry is held (pending, no team) until they do.
  const heldSelected = myAccounts.some((a) => (selectedIds.has(a.id) || selectedIds.size === 0) && characterState(a) === 'awaiting-manual');
  const isWithdrawn = existingSignup?.status === 'withdrawn';
  const isLocked = !windowOpen && !isWithdrawn;
  // An invite only has something to say while it would still change where they play.
  const inviteToUse = invite && !(signedUp && seatedTeam?.id === invite.teamId) ? invite : null;
  // On a team already and opening another team's link: the form stays open, since sending it moves them.
  const formOpen = !signedUp || editing || (!!inviteToUse && !isLocked && !justSaved);

  return (
    <form onSubmit={submit} className="space-y-6">
      {signedUp && existingSignup && (
        <SignedUpCard
          ref={cardRef}
          eventId={eventId}
          state={existingSignup.status === 'approved' ? 'in' : heldSelected ? 'held' : 'waiting'}
          justSaved={justSaved}
          names={myAccounts.filter((a) => signedUpMemberIds.includes(a.id)).map((a) => a.rsn)}
          team={seatedTeam}
          heading={
            signedUpMemberIds.map((id) => clanSides?.[id]).find(Boolean) ??
            teamChoiceProp?.teams.find((t) => t.id === existingSignup.requestedTeamId) ??
            null
          }
          fee={event.signupFee}
          feeStatus={fee?.status ?? null}
          startDate={event.startDate}
          deadline={event.signupDeadline}
          needsPlugin={!myAccounts.some((a) => pluginSeenIds.includes(a.id) && signedUpMemberIds.includes(a.id))}
          canChange={!isLocked}
          formOpen={formOpen}
          onChange={() => {
            setJustSaved(null);
            setEditing(true);
            requestAnimationFrame(() => formTopRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
          }}
          onWithdraw={windowOpen ? withdraw : null}
          withdrawing={withdrawing}
          error={formOpen ? null : error}
        />
      )}
      {inviteToUse && (
        <div className="border border-gold/30 bg-gold/10 rounded-xl p-4 text-sm">
          <p className="font-medium text-gold">
            {signedUp ? 'This link moves you to' : 'You’re joining'} <strong>{inviteToUse.teamName}</strong>
            {signedUp ? '.' : ' by invite.'}
          </p>
          <p className="text-text-muted text-xs mt-1">
            {heldSelected
              ? 'Submit as normal. Your place on that team is held until this clan’s staff confirm your character, then you go straight onto it with no host approval. Signing in to the Anvil plugin on that character confirms it at once.'
              : signedUp
                ? `Press Save changes below to switch${seatedTeam ? `. To stay with ${seatedTeam.name}, do nothing` : ' teams'}.`
                : 'Fill this in as normal — you go straight onto that team when you submit, with no waiting on a host to approve you.'}
          </p>
        </div>
      )}
      {formOpen && teamChoice && (
        <div className="border border-card-border rounded-xl p-4 bg-card-bg">
          <h2 className="text-sm font-bold flex items-center gap-2 mb-1">
            <span className="w-1 h-4 bg-gold rounded-full" />
            {teamChoice.mode === 'clan' ? 'Who do you want to play for?' : 'Which team are you joining?'}
          </h2>
          <p className="text-text-muted text-xs mb-3">
            {teamChoice.mode === 'pick'
              ? `Pick the team you want to play on — you go straight onto it.${teamChoice.cap ? ` Each team takes up to ${teamChoice.cap} players.` : ''} You can switch until the event starts.`
              : teamChoice.mode === 'clan'
                ? 'Each clan is a team. Pick one, and staff put you on it when they approve you.'
              : <>This event isn&apos;t drafted — the teams already exist and you apply to one. A host or
            that team&apos;s captain approves you before you&apos;re on the roster.</>}
          </p>
          {teamChoice.teams.length === 0 ? (
            <p className="text-text-muted text-sm">
              No teams have been created yet. Sign up anyway — the host will place you.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {teamChoice.teams.map((t) => {
                const picked = requestedTeamId === t.id;
                // A full team can't take them — unless it is the one they are already on.
                const full = !!t.full && seatedTeam?.id !== t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    disabled={isLocked || (full && !picked)}
                    title={full ? 'This team is full' : undefined}
                    onClick={() => setRequestedTeamId(picked ? null : t.id)}
                    className={`text-sm px-3 py-1.5 rounded-lg border transition-colors disabled:opacity-50 ${
                      picked ? 'font-semibold' : 'border-card-border bg-brown-dark hover:border-gold/40'
                    }`}
                    style={
                      picked
                        ? { color: t.color, borderColor: `${t.color}88`, background: `${t.color}1a` }
                        : undefined
                    }
                    aria-pressed={picked}
                  >
                    {t.name}
                    {teamChoice.mode === 'pick' && t.size != null && (
                      <span className="ml-1.5 text-xs text-text-muted tabular-nums">
                        {teamChoice.cap ? `${t.size}/${teamChoice.cap}` : t.size}
                        {full ? ' · full' : ''}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {formOpen && clanSide && !seatedTeam && (
        <div className="border border-card-border rounded-xl p-4 bg-card-bg text-sm">
          You&rsquo;ll play for <span className="font-semibold" style={{ color: clanSide.color }}>{clanSide.name}</span>, your clan&rsquo;s team.
        </div>
      )}

      {/* Auto-balance / solo (lib/teamPlacement): nothing to choose, so say what will happen. */}
      {!signedUp && (placement === 'auto' || placement === 'solo') && (
        <div className="border border-card-border rounded-xl p-4 bg-card-bg text-sm">
          {seatedTeam ? (
            <p>
              {placement === 'solo' ? 'You play on your own' : 'Your team'}:{' '}
              <span className="font-semibold" style={{ color: seatedTeam.color }}>{seatedTeam.name}</span>
            </p>
          ) : (
            <p className="text-text-muted">
              {placement === 'solo'
                ? 'Everyone plays for themselves in this event. Sign up and you get your own spot on the board, named after your character.'
                : 'Teams are balanced automatically. Sign up and you join the team with the fewest players.'}
            </p>
          )}
        </div>
      )}

      {/* Window banner */}
      {isWithdrawn && (
        <div className="border border-yellow-500/30 bg-yellow-500/10 rounded-xl p-4 text-sm">
          <p className="font-medium text-yellow-300">You withdrew from this event.</p>
          <p className="text-text-muted text-xs mt-1">
            {windowOpen
              ? 'Submit the form to re-join.'
              : 'Sign-ups are closed — contact a moderator if you want back in.'}
          </p>
        </div>
      )}
      {isLocked && (
        <div className="border border-card-border bg-brown-dark rounded-xl p-4 text-sm text-text-muted">
          {windowReason ? WINDOW_MESSAGES[windowReason] : 'Sign-ups are not currently open.'}
        </div>
      )}

      {/* Fee + deadlines summary (the signed-up card carries these once they're in) */}
      {!signedUp && (
      <div className="border border-card-border rounded-xl p-4 bg-card-bg grid sm:grid-cols-3 gap-4 text-xs">
        <div>
          <div className="text-text-muted uppercase tracking-wide">Sign-up fee</div>
          <div className="text-sm font-semibold text-gold mt-1">
            {pickFee ? `${pickFee.toLocaleString()} gp` : 'Free'}
          </div>
        </div>
        <div>
          <div className="text-text-muted uppercase tracking-wide">Sign-up deadline</div>
          <div className="text-sm font-medium mt-1" suppressHydrationWarning>
            {event.signupDeadline
              ? new Date(event.signupDeadline).toLocaleString()
              : 'Open until event starts'}
          </div>
        </div>
        <div>
          <div className="text-text-muted uppercase tracking-wide">Event starts</div>
          <div className="text-sm font-medium mt-1" suppressHydrationWarning>
            {event.startDate ? new Date(event.startDate).toLocaleString() : 'TBD'}
          </div>
        </div>
      </div>

      )}

      {/* WHO TO PAY, BEFORE THEY COMMIT. The payment report below only exists once a sign-up does,
          so somebody deciding whether to enter used to see a price and no one to give it to. */}
      {pickFee && !existingSignup ? (
        <FeeWhoToPay eventId={eventId} teamId={inviteToUse?.teamId ?? clanSide?.id ?? requestedTeamId} inviteToken={inviteToUse?.token ?? null} amount={pickFee} creator={creator} />
      ) : null}

      {/* Per-account fee summary (multi-account 'per-account' fee mode — one fee per entered account). */}
      {accountFees.length > 1 && (
        <div className="border border-card-border rounded-xl p-4 bg-card-bg space-y-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <span className="w-1 h-4 bg-gold rounded-full" />
            Fees, one per account
          </h2>
          <ul className="space-y-1 text-sm">
            {accountFees.map((f, i) => (
              <li key={i} className="flex items-center justify-between gap-2">
                <span className="font-medium">{f.rsn}</span>
                <span className="flex items-center gap-2">
                  <span className="text-gold">{f.amount.toLocaleString()} gp</span>
                  <FeeStatusBadge status={f.status} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Fee status + optional payment report (only if a fee row exists) */}
      {fee && existingSignup && (
        <PaymentReportSection key={seatedTeam?.id ?? existingSignup.requestedTeamId ?? 0} eventId={eventId} fee={fee} isLocked={isLocked} creator={creator} />
      )}

      <div ref={formTopRef} />
      {formOpen && (
      <>
      {/* Account picker — single (radio) at maxAccounts=1, else a capped multi-select. */}
      <fieldset className="border border-card-border rounded-xl p-4 bg-card-bg space-y-3">
        <legend className="px-2 text-sm font-bold text-gold">Playing as</legend>
        <p className="text-xs text-text-muted">
          {maxAccounts > 1
            ? `Pick up to ${maxAccounts} of your linked accounts — they all play on the same team, and every one is tracked. Your answers below apply to all of them.`
            : 'You can only play with one of your linked RuneScape accounts. Stats and tile progress will be tracked from this account only.'}
        </p>
        <div className="space-y-1.5">
          {verifiedAccounts.map((acct) => {
            const checked = selectedIds.has(acct.id);
            const atCap = maxAccounts > 1 && !checked && selectedIds.size >= maxAccounts;
            const disabled = isLocked || atCap;
            return (
              <label
                key={acct.id}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors ${
                  checked
                    ? 'border-gold bg-gold/10'
                    : `border-card-border ${atCap ? 'opacity-50' : 'hover:border-gold/40'}`
                } ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
              >
                {maxAccounts > 1 ? (
                  <CheckboxBox
                    name="account"
                    value={acct.id}
                    checked={checked}
                    onChange={() => toggleAccount(acct.id)}
                    disabled={disabled}
                  />
                ) : (
                  <Radio
                    name="account"
                    value={acct.id}
                    checked={checked}
                    onChange={() => toggleAccount(acct.id)}
                    disabled={disabled}
                  />
                )}
                <span className="font-medium">{acct.rsn}</span>
                {acct.isPrimary === 1 && (
                  <span className="text-[10px] uppercase tracking-wide bg-gold/20 text-gold px-1.5 py-0.5 rounded">
                    primary
                  </span>
                )}
                {acct.id < 0 && (
                  <span className="text-xs text-text-muted">
                    plays as a guest{guestFee != null && guestFee !== event.signupFee ? `, fee ${guestFee.toLocaleString()} gp` : ''}
                  </span>
                )}
                {characterState(acct) === 'awaiting-manual' && (
                  <span className="text-[11px] text-amber-300">
                    waiting for staff to confirm it. You can still sign up
                  </span>
                )}
              </label>
            );
          })}
        </div>
        {maxAccounts > 1 && (
          <p className="text-xs text-text-muted">{selectedIds.size} / {maxAccounts} selected</p>
        )}
      </fieldset>

      {/* The board's own questions that must be answered stay in view. */}
      <SignupQuestions
        questions={requiredQuestions}
        answers={answers}
        disabled={isLocked}
        onChange={changeAnswer}
      />

      {/* EVERYTHING OPTIONAL IS FOLDED. About a hundred checkboxes sat between the person and the one
          button they came for; none of them is needed to be in. They stay one tap away, and anything
          already answered is counted on the button so it is never hidden without a trace. */}
      {hasOptional && (
        <div>
          <button
            type="button"
            onClick={() => setDetailsOpen((v) => !v)}
            aria-expanded={detailsOpen}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-card-border bg-card-bg px-4 py-3 text-left text-sm font-semibold transition-colors hover:border-gold/40"
          >
            <span>
              Add details (optional)
              {answeredCount > 0 && <span className="ml-2 font-normal text-text-muted">{answeredCount} filled in</span>}
            </span>
            <span aria-hidden className="text-text-muted">{detailsOpen ? '−' : '+'}</span>
          </button>
          {detailsOpen && (
            <div className="mt-6 space-y-6">
      {/* Activity. Two different answers shared one box — hours and a timezone — so each is asked
          for on its own now and the box disappears when the board wants neither. */}
      {(fields.availability || fields.timezone) && (
      <fieldset className="border border-card-border rounded-xl p-4 bg-card-bg space-y-3">
        <legend className="px-2 text-sm font-bold text-gold">
          {fields.availability ? 'Activity' : 'Where you are'}
        </legend>
        {fields.availability && (<>
        <p className="text-xs text-text-muted">
          Give a rough range — estimates are fine, and either end can be left blank.
          <span className="text-foreground"> Active</span> = hands-on content;
          <span className="text-foreground"> AFK</span> = afkable content you run in the background.
        </p>
        <p className="text-xs italic text-gold/70">🗿 {trollLine}</p>

        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-foreground/80">Active hours</div>
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3">
            <RangeRow label="Per day" min={activeDailyMin} max={activeDailyMax} onMin={setActiveDailyMin} onMax={setActiveDailyMax} disabled={isLocked} maxVal={24} step={0.5} />
            <RangeRow label="Per week" min={activeWeeklyMin} max={activeWeeklyMax} onMin={setActiveWeeklyMin} onMax={setActiveWeeklyMax} disabled={isLocked} maxVal={168} step={1} />
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-foreground/80">AFK hours</div>
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3">
            <RangeRow label="Per day" min={afkDailyMin} max={afkDailyMax} onMin={setAfkDailyMin} onMax={setAfkDailyMax} disabled={isLocked} maxVal={24} step={0.5} />
            <RangeRow label="Per week" min={afkWeeklyMin} max={afkWeeklyMax} onMin={setAfkWeeklyMin} onMax={setAfkWeeklyMax} disabled={isLocked} maxVal={168} step={1} />
          </div>
        </div>

        </>)}

        {fields.timezone && (
        <label className="block">
          <span className="text-xs text-text-muted">Timezone (optional)</span>
          <div className="mt-1">
            <Select
              value={timezone}
              onChange={(v) => setTimezone(v)}
              disabled={isLocked}
              ariaLabel="Timezone"
              options={[{ value: '', label: '— Not specified —' }, ...TIMEZONE_OPTIONS]}
            />
          </div>
        </label>
        )}
      </fieldset>
      )}

      {/* Bosses */}
      {fields.bosses && (
      <fieldset className="border border-card-border rounded-xl p-4 bg-card-bg space-y-3">
        <legend className="px-2 text-sm font-bold text-gold">Bosses you regularly do</legend>
        <Input
          type="search"
          placeholder="Filter…"
          value={bossFilter}
          onChange={(e) => setBossFilter(e.target.value)}
          disabled={isLocked}
          className="w-full px-2 py-1.5 rounded-lg bg-brown-dark border border-card-border text-sm focus:outline-none focus:border-gold/60"
        />
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={selectAllBosses}
              disabled={isLocked}
              className="text-xs px-2 py-1 rounded border border-card-border hover:border-gold/40 transition-colors disabled:opacity-50"
            >
              {bossFilter.trim() ? 'Select all shown' : 'Select all'}
            </button>
            <button
              type="button"
              onClick={() => setBosses(new Set())}
              disabled={isLocked || bosses.size === 0}
              className="text-xs px-2 py-1 rounded border border-card-border hover:border-gold/40 transition-colors disabled:opacity-50"
            >
              Clear
            </button>
          </div>
          {bosses.size > 0 && (
            <span className="text-xs text-text-muted">{bosses.size} selected</span>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-64 overflow-y-auto pr-1">
          {filteredBosses.map((b) => {
            const checked = bosses.has(b.key);
            return (
              <Checkbox
                key={b.key}
                className={`gap-2 px-2 py-1 rounded transition-colors ${
                  checked ? 'bg-gold/15 text-gold' : 'hover:bg-brown-dark'
                }`}
                checked={checked}
                onChange={() => toggle(bosses, b.key, setBosses)}
                disabled={isLocked}
                labelClassName="truncate text-xs"
                label={
                  fromStats.bosses.has(b.key) && checked ? (
                    <span title="Ticked because you've been doing this lately. Untick it if you won't during the event.">
                      {b.label} <span className="text-[10px] text-text-muted">· from your stats</span>
                    </span>
                  ) : (
                    b.label
                  )
                }
              />
            );
          })}
        </div>
      </fieldset>
      )}

      {/* Skills */}
      {fields.skills && (
      <fieldset className="border border-card-border rounded-xl p-4 bg-card-bg space-y-3">
        <legend className="px-2 text-sm font-bold text-gold">Skills you regularly train</legend>
        <Input
          type="search"
          placeholder="Filter…"
          value={skillFilter}
          onChange={(e) => setSkillFilter(e.target.value)}
          disabled={isLocked}
          className="w-full px-2 py-1.5 rounded-lg bg-brown-dark border border-card-border text-sm focus:outline-none focus:border-gold/60"
        />
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={selectAllSkills}
              disabled={isLocked}
              className="text-xs px-2 py-1 rounded border border-card-border hover:border-gold/40 transition-colors disabled:opacity-50"
            >
              {skillFilter.trim() ? 'Select all shown' : 'Select all'}
            </button>
            <button
              type="button"
              onClick={() => setSkills(new Set())}
              disabled={isLocked || skills.size === 0}
              className="text-xs px-2 py-1 rounded border border-card-border hover:border-gold/40 transition-colors disabled:opacity-50"
            >
              Clear
            </button>
          </div>
          {skills.size > 0 && (
            <span className="text-xs text-text-muted">{skills.size} selected</span>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {filteredSkills.map((s) => {
            const checked = skills.has(s);
            return (
              <Checkbox
                key={s}
                className={`gap-2 px-2 py-1 rounded transition-colors ${
                  checked ? 'bg-gold/15 text-gold' : 'hover:bg-brown-dark'
                }`}
                checked={checked}
                onChange={() => toggle(skills, s, setSkills)}
                disabled={isLocked}
                labelClassName="text-xs"
                label={
                  fromStats.skills.has(s) && checked ? (
                    <span title="Ticked from your XP: well past 99, or trained a lot lately. Untick it if you won't during the event.">
                      {SKILL_LABELS[s] ?? s} <span className="text-[10px] text-text-muted">· from your stats</span>
                    </span>
                  ) : (
                    SKILL_LABELS[s] ?? s
                  )
                }
              />
            );
          })}
        </div>
      </fieldset>
      )}

      {/* Notes */}
      {fields.notes && (
      <fieldset className="border border-card-border rounded-xl p-4 bg-card-bg space-y-3">
        <legend className="px-2 text-sm font-bold text-gold">Anything else for captains?</legend>
        <Textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          disabled={isLocked}
          maxLength={1000}
          rows={4}
          placeholder="Preferred role, time zone quirks, etc."
          className="w-full px-2 py-1.5 rounded-lg bg-brown-dark border border-card-border text-sm focus:outline-none focus:border-gold/60"
        />
        <p className="text-xs text-text-muted text-right">{notes.length}/1000</p>
      </fieldset>
      )}


      <SignupQuestions
        questions={optionalQuestions}
        answers={answers}
        disabled={isLocked}
        onChange={changeAnswer}
      />
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="text-sm text-red-400 border border-red-500/30 bg-red-500/10 rounded-lg p-3">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={submitting || refreshing || isLocked}
          className="text-sm font-medium bg-accent-green/20 text-accent-green-light border border-accent-green/30 px-4 py-2 rounded-lg hover:bg-accent-green/30 transition-colors disabled:opacity-50"
        >
          {submitting || refreshing
            ? 'Saving…'
            : existingSignup && !isWithdrawn
              ? 'Save changes'
              : 'Submit sign-up'}
        </button>
        {signedUp && editing && (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setEditing(false);
              cardRef.current?.scrollIntoView({ block: 'center' });
            }}
            className="text-sm font-medium text-text-muted hover:text-foreground px-3 py-2"
          >
            Cancel
          </button>
        )}
        {!signedUp && (
        <ClanLink
          href={`/events/${eventId}`}
          className="text-sm font-medium text-text-muted hover:text-foreground px-3 py-2"
        >
          Back to event
        </ClanLink>
        )}
      </div>
      </>
      )}
    </form>
  );
}

function PaymentReportSection({
  eventId,
  fee,
  isLocked,
  creator = false,
}: {
  eventId: number;
  fee: FeeRow;
  isLocked: boolean;
  /** A creator space's event: the host and their staff collect, not "the clan staff". */
  creator?: boolean;
}) {
  const [collectors, setCollectors] = useState<FeeCollectorOption[]>([]);
  const [clanName, setClanName] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [reportedId, setReportedId] = useState<number | null>(fee.reportedCollectorUserId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [currentStatus, setCurrentStatus] = useState(fee.status);

  useEffect(() => {
    let cancelled = false;
    clanFetch(`/api/events/${eventId}/signup/report-payment`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        setCollectors(data.collectors ?? []);
        setClanName(data.clanName ?? null);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  async function save(nextId: number | null) {
    setSaving(true);
    setError(null);
    try {
      const res = await clanFetch(`/api/events/${eventId}/signup/report-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ collectorUserId: nextId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to save report');
      }
      const data = await res.json();
      setReportedId(data.fee.reportedCollectorUserId);
      setCurrentStatus(data.fee.status);
      setSavedAt(new Date().toISOString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save report');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border border-card-border rounded-xl p-4 bg-card-bg space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold flex items-center gap-2">
          <span className="w-1 h-4 bg-gold rounded-full" />
          Fee: {fee.amount.toLocaleString()} gp
        </h2>
        <FeeStatusBadge status={currentStatus} />
      </div>

      <div className="rounded-lg bg-blue-500/10 border border-blue-500/25 p-3 text-xs text-blue-300">
        <strong className="font-semibold text-blue-200">How to pay:</strong> trade {fee.amount.toLocaleString()} gp in-game to{' '}
        {creator ? 'the host or one of their staff' : `one of ${clanName ? `${clanName}’s` : 'the clan'} staff`} below. Then pick who you paid here — it&apos;s your proof if anyone asks later.
      </div>

      {!loaded && <p className="text-xs text-text-muted">Loading who collects fees…</p>}

      {loaded && collectors.length === 0 && (
        <p className="text-xs text-text-muted">
          {creator ? 'Ask the host who to pay.' : <>Ask {clanName ? `${clanName}’s` : 'your clan’s'} staff on Discord who to pay.</>}
        </p>
      )}

      {loaded && collectors.length > 0 && (
        <div className="space-y-2">
          <label className="block text-xs text-text-muted">I paid this person</label>
          <Select
            value={reportedId == null ? '' : String(reportedId)}
            onChange={(v) => {
              const next = v === '' ? null : Number(v);
              setReportedId(next);
              save(next);
            }}
            disabled={saving || isLocked}
            ariaLabel="I paid this person"
            options={[
              { value: '', label: 'Nobody yet' },
              ...collectors.map((c) => ({
                value: String(c.id),
                label: `${c.displayName}${c.discordUsername ? ` (@${c.discordUsername})` : ''}, ${c.role}`,
              })),
            ]}
          />
          {currentStatus === 'disputed' && (
            <p className="text-xs text-red-400">
              Heads up: your report doesn&apos;t match who claimed they collected the fee. An
              admin will review.
            </p>
          )}
          {error && <p className="text-xs text-red-400">{error}</p>}
          {savedAt && !error && (
            <p className="text-xs text-accent-green-light">Report updated.</p>
          )}
        </div>
      )}
    </div>
  );
}

function FeeStatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    pending: 'bg-text-muted/15 text-text-muted border-text-muted/25',
    reported: 'bg-blue-500/15 text-blue-400 border-blue-500/25',
    collected: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/25',
    confirmed: 'bg-accent-green/15 text-accent-green-light border-accent-green/25',
    disputed: 'bg-red-500/15 text-red-400 border-red-500/25',
    // Written off when the board closed — see lib/feeConfirmations#closeOutEventFees.
    closed: 'bg-text-muted/10 text-text-muted border-card-border',
  };
  // The stored statuses are bookkeeping words; a player wants to know where their gp stands.
  const label: Record<string, string> = {
    pending: 'Not paid yet',
    reported: 'You said you paid',
    collected: 'Paid, being checked',
    confirmed: 'Paid',
    disputed: 'Needs a look',
    closed: 'Closed',
  };
  const cls = map[status] ?? map.pending;
  return (
    <span className={`text-xs font-medium px-2.5 py-1 rounded-full border ${cls}`}>
      {label[status] ?? status}
    </span>
  );
}

/**
 * "Pay N gp to …", for somebody who has not signed up yet. Reads the same collector list the payment
 * report uses (any signed-in viewer may), and falls back to "the clan's treasurer" when it is empty
 * or will not load.
 */
function FeeWhoToPay({ eventId, teamId, inviteToken, amount, creator = false }: { eventId: number; teamId: number | null; inviteToken: string | null; amount: number; creator?: boolean }) {
  const [names, setNames] = useState<string[] | null>(null);
  const [clanName, setClanName] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const joining = teamId != null ? `?team=${teamId}${inviteToken ? `&invite=${inviteToken}` : ''}` : '';
    clanFetch(`/api/events/${eventId}/signup/report-payment${joining}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { collectors?: FeeCollectorOption[]; clanName?: string | null } | null) => {
        if (!alive) return;
        setNames((d?.collectors ?? []).map((c) => c.displayName));
        setClanName(d?.clanName ?? null);
      })
      .catch(() => alive && setNames([]));
    return () => {
      alive = false;
    };
  }, [eventId, teamId, inviteToken]);

  const who =
    names == null || names.length === 0
      ? creator
        ? 'the host'
        : clanName ? `${clanName}’s treasurer` : 'the clan’s treasurer'
      : names.length <= 3
        ? names.join(', ').replace(/, ([^,]*)$/, ' or $1')
        : `${names.slice(0, 3).join(', ')} or another ${creator ? 'of the host’s staff' : `${clanName ?? 'clan'} admin`}`;
  return (
    <p className="rounded-xl border border-card-border bg-card-bg px-4 py-3 text-xs text-text-muted">
      <strong className="font-semibold text-foreground">Fee:</strong> trade {amount.toLocaleString()} gp in-game to{' '}
      <span className="text-foreground">{who}</span>{clanName && !creator && names && names.length > 0 && names.length <= 3 ? `, from ${clanName}` : ''}. You can report your payment after you sign up.
    </p>
  );
}
