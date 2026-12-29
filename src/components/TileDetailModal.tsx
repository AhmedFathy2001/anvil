'use client';

import { modeTag } from '@/lib/worldModes';
import DropOdds from '@/components/DropOdds';
import RaceTileDetail, { useRaceProofBlock, type RaceDetailContext } from '@/components/board/RaceTileDetail';
import RaceEaseDetail from '@/components/board/RaceEaseDetail';
import { TileStateBanner } from '@/components/board/TileState';
import { missionTileState } from '@/lib/tileState';
import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import ImageUpload from './ImageUpload';
import LocalTime from '@/components/LocalTime';
import Select from '@/components/Select';
import Input from '@/components/Input';
import NumberInput from '@/components/NumberInput';
import Textarea from '@/components/Textarea';
import { exactTitle, formatNumber } from '@/lib/utils';
import type { Tile, Submission, ItemRequirementProgress } from '@/lib/types';
import ManualOnlyBadge from './ManualOnlyBadge';
import ClanLink from '@/components/ClanLink';
import TileTargets from './TileTargets';
import { winChip } from '@/lib/tileWinWords';
import LapCounterTip from './LapCounterTip';
import TileBeforeYouStart from './TileBeforeYouStart';
import CrowdList from '@/components/eventFrame/CrowdList';
import { outcomeLines } from '@/lib/tileOutcome';
import { statLabel, statUnit, parseJsonArray, howTileCounts, tileKindKey, TILE_KIND_BADGES } from '@/lib/tileKinds';
import { killSourceOf } from '@/lib/killSource';
import { lapUnitNoun } from '@/lib/constants';
import { isIndividualMode } from '@/lib/statTracking';
import { evaluateCollection } from '@/lib/collectionSets';
import { submissionHasProof } from '@/lib/submissionProof';
import { parseTileMissionRules, missionPrizeSummary, placeLabel } from '@/lib/eventRules';
import { formatGp } from '@/lib/adminEventsFormat';
import ProofGallery, { type ProofShot } from './ProofGallery';
import { MomentStreamLinks } from './HighlightsStrip';
import type { ShownHighlight } from '@/lib/highlights/rules';
import { isManualTile } from '@/lib/clogManual';
import { COMING_SOON_NOTE, tileComingSoon } from '@/lib/pluginFeatureGate';
import { useModalA11y } from '@/hooks/useModalA11y';
import { useGuardedClose } from '@/components/UnsavedChanges';
import { useTileArrowKeys, type TileWalk } from '@/hooks/useTileNav';
import TileWalkButtons from '@/components/TileWalkButtons';
import { clanFetch } from '@/lib/clanFetch';
import { clogTileLooseSpec, clogTileSetupNote } from '@/lib/clogTileWords';
import { parseTrialRankTile } from '@/lib/barracudaTrials';
import { comboSentence, comboWeightOf, isComboTile, parseComboRule, scoresPieces } from '@/lib/combo';
import { tileFullPoints } from '@/lib/boardScoring';
import type { ComboView } from '@/lib/comboProgress';
import { partGoalText } from '@/lib/comboPartGoal';
import { mixPartShare, partFigures, partHasCount, partPercent, partUnit } from '@/lib/comboPartView';
import { ProofExtrasEditor, ProofExtrasList, StartShotDraft } from './ProofExtras';
import type { ProofAttachmentInput } from '@/lib/proofAttachments';
import { parseConditions } from '@/lib/tileConditions';
import GearPricesNote from '@/components/board/GearPricesNote';
import { usesGearValue } from '@/lib/gearPrices';
import { normalizeScoreRule, type ScoreRule } from '@/lib/competeScore';
import CompeteStandings from '@/components/board/CompeteStandings';
import StreakBoard from '@/components/board/StreakBoard';
import TileMarks from '@/components/board/TileMarks';

// mm:ss / h:mm:ss / bare-seconds → seconds. Returns null for unparseable input.
function clockToSeconds(value: string): number | null {
  const v = value.trim();
  if (!v) return null;
  if (/^\d+$/.test(v)) return parseInt(v, 10);
  const parts = v.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  const nums = parts.map((p) => parseInt(p, 10));
  return parts.length === 2 ? nums[0] * 60 + nums[1] : nums[0] * 3600 + nums[1] * 60 + nums[2];
}

function secondsToClock(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

// Parse a loot-value entry: "5m", "500k", "2.5m", or plain gp (commas ok). Null if unparseable.
function parseGp(raw: string): number | null {
  const v = raw.trim().toLowerCase().replace(/,/g, '');
  const m = v.match(/^(\d+(?:\.\d+)?)\s*([kmb])?$/);
  if (!m) return null;
  const mult = m[2] === 'b' ? 1_000_000_000 : m[2] === 'm' ? 1_000_000 : m[2] === 'k' ? 1_000 : 1;
  const n = Math.round(parseFloat(m[1]) * mult);
  return Number.isFinite(n) && n >= 1 && n <= 2_147_483_647 ? n : null;
}


interface CompletedByTeam {
  teamId: number;
  teamName: string;
  color: string;
  /** When the team completed it, for the ended-event "how it went" line. */
  completedAt?: string | null;
}

interface TeamPlayer {
  id: number;
  name: string;
}

interface PlayerStatProgress {
  playerId: number;
  playerName: string;
  current: number;
  gained: number;
}

// Per-team stat gains toward a tile's goal — used on the public scoreboard, which has no single-team
// context and instead compares every team on one stat tile (the per-player `statProgress` above is
// for a single team's board). Additive/optional: surfaces that don't pass it render exactly as before.
interface TeamStatProgress {
  teamId: number;
  teamName: string;
  color: string;
  gained: number;
  /** Who on the team got what — shown when the team's row is clicked open. */
  members?: { name: string; gained: number }[];
}

interface Props {
  tile: Tile;
  submissions: Submission[];
  /** Proof is being fetched — show a placeholder rather than "no submissions" while it lands. */
  submissionsLoading?: boolean;
  completedBy: CompletedByTeam[];
  /** The event is over: the dialog says how the tile went and gives no instructions to play. */
  ended?: boolean;
  canSubmit: boolean;
  canManage: boolean;
  canToggle: boolean;
  onSubmit?: (data: { tileId: number; teamId: number; amount: number; imageUrl: string; note: string; creditPlayerId: number | null; durationSeconds?: number; itemId?: number; attachments?: ProofAttachmentInput[] }) => Promise<void>;
  onDelete?: (submissionId: number, reason: string) => Promise<void>;
  /** Staff: a flagged credit checked and fine ("Looks fine" clears the flag). */
  onClearFlag?: (submissionId: number) => Promise<void>;
  /** Staff: each team's progress on this tile ("3/10 kills"), shown on its Mark by hand row. */
  teamProgress?: Record<number, string>;
  /** Staff: change one credit's amount in place (the admin team board passes it). */
  onSetAmount?: (submissionId: number, amount: number) => Promise<void>;
  /** Staff: link an item set credit to the piece it was (the admin team board passes it). */
  onSetItem?: (submissionId: number, itemId: number) => Promise<void>;
  onToggle?: (tileId: number) => Promise<void>;
  /** After a clan admin's "Mark got" / "Mark done" here (TileMarks): fetch the board's credits again. */
  onMarked?: () => void | Promise<void>;
  onClose: () => void;
  eventId: number;
  teamId?: number;
  dropProgress?: { current: number; required: number; text?: string; note?: string; combo?: ComboView };
  /** A COMBO on a many-team view (lib/combo): which teams finished each part, by part id. */
  partCompletedBy?: Record<number, { teamName: string; color: string }[]>;
  perItemProgress?: ItemRequirementProgress[];
  teamPlayers?: TeamPlayer[];
  currentPlayerId?: number;
  statProgress?: PlayerStatProgress[];
  // Public scoreboard only: per-team gains toward this stat tile's goal (all teams compared).
  teamStatProgress?: TeamStatProgress[];
  pointsMode?: boolean;
  // Admin all-teams view: label each submission with its team (submissions can span teams here).
  teamNameById?: Record<number, string>;
  /** A streamed board's clips of this tile (lib/highlights), already filtered to what the viewer may see. */
  highlights?: ShownHighlight[];
  /** Surface-specific content shown first in the body — the team page's planning (claims) section. */
  extra?: ReactNode;
  /** A branching tile race (lib/raceRoutes): the tile's route banner, links and who is on it. */
  race?: RaceDetailContext | null;
  /** Why there is no proof form here, for someone who has no team to file for. */
  noProofReason?: string | null;
  /** Whose proof the list below holds, as a switch (the shared board: your team's, or every team's). */
  proofScope?: ReactNode;
  /**
   * Step to the board's previous / next tile (Left / Right, and the arrows in the header). Pass the
   * object to show the arrows; a missing side is the end of the board.
   */
  nav?: TileWalk;
}

/** Combo parts that take a screenshot of their own (the kinds the submission forms below serve). */
const PART_PROOF_TYPES = new Set(['drop', 'kill', 'lap', 'pvp', 'gain', 'diary', 'ca', 'deathless', 'raid', 'lms', 'clog', 'timed', 'value', 'valuetotal']);

/** Contributor rows shown before "Show all" — enough to see the shape of a board without a wall. */
const CONTRIBUTOR_PREVIEW = 8;

// The Submit button rides the bottom edge of the dialog while its form is on screen, so it is
// always one tap away however long the form is. Bleeds to the form's own edges (its p-3).
const SUBMIT_BAR = 'sticky bottom-0 z-[5] -mx-3 -mb-3 rounded-b-lg border-t border-card-border bg-card-bg px-3 py-3';

/** Why the proof was not sent, right above the button that was pressed: up in the form it was out of
 *  sight, and Submit looked dead. */
function SubmitError({ text }: { text: string }) {
  return text ? <p role="alert" className="mb-2 text-sm text-red-400">{text}</p> : null;
}

/** A scored tile's weights from its stored JSON, or null. */
function scoringOf(raw: string | null | undefined): ScoreRule | null {
  try {
    return raw ? normalizeScoreRule(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export default function TileDetailModal({
  tile,
  submissions,
  submissionsLoading = false,
  completedBy,
  ended = false,
  canSubmit,
  canManage,
  canToggle,
  onSubmit,
  onDelete,
  onSetAmount,
  onClearFlag,
  teamProgress,
  onSetItem,
  onToggle,
  onMarked,
  onClose,
  eventId,
  teamId,
  dropProgress,
  partCompletedBy,
  perItemProgress,
  teamPlayers,
  currentPlayerId,
  statProgress,
  teamStatProgress,
  pointsMode,
  teamNameById,
  extra,
  race,
  highlights,
  noProofReason,
  proofScope,
  nav,
}: Props) {
  // Public board's Team Progress: which team's row is opened into its members.
  const [expandedTeamId, setExpandedTeamId] = useState<number | null>(teamId ?? null);
  const [amount, setAmount] = useState('1');
  const [imageUrls, setImageUrls] = useState<string[]>(['']);
  // Extra screenshots/links on the proof being sent (lib/proofAttachments), and a nudge for the saved
  // start shot to reload once a submit has carried it off.
  const [extras, setExtras] = useState<ProofAttachmentInput[]>([]);
  const [draftKey, setDraftKey] = useState(0);
  const [note, setNote] = useState('');
  // Timed-tile clear time entered as mm:ss.
  const [clearTime, setClearTime] = useState('');
  // Loot-value tile: haul value entered as gp (accepts 5m / 500k / raw).
  const [valueGp, setValueGp] = useState('');
  const [creditPlayerId, setCreditPlayerId] = useState<string>(currentPlayerId ? String(currentPlayerId) : '');
  // Which item in the set a collection submission is for. Required by the API for per-item tiles, so
  // without a picker the submission was rejected 400 and silently dropped.
  const [itemId, setItemId] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [toggling, setToggling] = useState(false);
  // Which proof is open full-size, and the set to arrow through (one contributor's shots).
  const [viewer, setViewer] = useState<{ shots: ProofShot[]; index: number } | null>(null);
  const [showAllContributors, setShowAllContributors] = useState(false);
  const [error, setError] = useState('');
  // A proof counts the moment it lands; staff only look again if it gets flagged. Say so, or the form
  // just clears and the player wonders whether anything happened.
  const [notice, setNotice] = useState('');
  // A refused toggle or delete (say the event finished and editing locked). Thrown by the parent's
  // handler; shown under the buttons so the click doesn't just do nothing.
  const [actionError, setActionError] = useState('');
  // Delete confirmation modal state
  // A combo's part opened for its own screenshot form (the part is a real tile: it takes its own proof).
  const [openPart, setOpenPart] = useState<Tile | null>(null);
  // Staff correcting a credit's amount in place: which earner's credits are open, and the typed numbers.
  const [editAmountsFor, setEditAmountsFor] = useState<string | null>(null);
  const [amountDrafts, setAmountDrafts] = useState<Record<number, string>>({});
  const [savingAmountId, setSavingAmountId] = useState<number | null>(null);
  async function saveAmount(id: number, was: number) {
    const n = parseInt(amountDrafts[id] ?? '', 10);
    if (!onSetAmount || !Number.isInteger(n) || n === was) return;
    if (n < 1) {
      setActionError('An amount must be 1 or more. To take a credit off, use Remove.');
      return;
    }
    setSavingAmountId(id);
    setActionError('');
    try {
      await onSetAmount(id, n);
      setAmountDrafts((d) => {
        const { [id]: _done, ...rest } = d;
        return rest;
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not change that amount.');
    } finally {
      setSavingAmountId(null);
    }
  }
  const [itemDrafts, setItemDrafts] = useState<Record<number, string>>({});
  const [linkingId, setLinkingId] = useState<number | null>(null);
  async function linkItem(id: number, itemId: number) {
    if (!onSetItem || !Number.isInteger(itemId)) return;
    setLinkingId(id);
    setActionError('');
    try {
      await onSetItem(id, itemId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not link that item.');
    } finally {
      setLinkingId(null);
    }
  }
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteSubmissionId, setDeleteSubmissionId] = useState<number | null>(null);
  const [deleteReason, setDeleteReason] = useState('');

  const parsedAmount = parseInt(amount, 10) || 1;

  // Screenshot slots follow the amount ONLY for real item drops (each drop is a distinct loot event
  // you can capture). Kills / gains / completions can't be screenshotted one-by-one, so they keep a
  // single proof screenshot for the whole entered amount.
  useEffect(() => {
    const targetLength = tile.tileType === 'drop' ? Math.max(1, parsedAmount) : 1;
    setImageUrls((prev) => {
      if (prev.length === targetLength) return prev;
      if (prev.length < targetLength) {
        return [...prev, ...Array(targetLength - prev.length).fill('')];
      }
      return prev.slice(0, targetLength);
    });
  }, [parsedAmount, tile.tileType]);

  // Reset form when tile changes or modal opens
  useEffect(() => {
    setAmount('1');
    setImageUrls(['']);
    setNote('');
    setClearTime('');
    setCreditPlayerId(currentPlayerId ? String(currentPlayerId) : '');
    setError('');
    setNotice('');
  }, [tile.id, currentPlayerId]);

  // With a team of one's own in hand, done means done by THAT team: on a board every team shares, a
  // rival's finish must not shut the viewer's proof form or turn "Mark Complete" around.
  const isCompleted = teamId != null ? completedBy.some((c) => c.teamId === teamId) : completedBy.length > 0;
  const statRows = [...(teamStatProgress ?? [])].sort((a, b) => b.gained - a.gained);
  const isDrop = tile.tileType === 'drop';
  const isKill = tile.tileType === 'kill';
  const isLap = tile.tileType === 'lap';
  const isPvp = tile.tileType === 'pvp';
  const isTimed = tile.tileType === 'timed';
  // A mission's gp prizes, read off the tile's own rules. Empty for every normal tile, and for a
  // mission that pays in points alone.
  const missionRules = parseTileMissionRules(tile.rules);
  const missionPrizes = missionPrizeSummary(missionRules);
  // A mission that dropped on a boosted day carries the multiplier with it, so the badge is the
  // truth about this tile rather than a statement about what day it is now.
  const missionBoost = missionRules.multiplier !== 1 ? missionRules.multiplier : null;
  const isDiary = tile.tileType === 'diary';
  const isCa = tile.tileType === 'ca';
  const isGain = tile.tileType === 'gain';
  const isDeathless = tile.tileType === 'deathless';
  // A raid tile (lib/tileConditions) counts clears; the site judges each one the plugin reports.
  const isRaid = tile.tileType === 'raid';
  const isLms = tile.tileType === 'lms';
  const isValue = tile.tileType === 'value' || tile.tileType === 'valuetotal';
  // Collection-log tiles (lib/clogTileWords): a slot upload names its item; a whole-page tile takes a
  // screenshot of the finished page instead (its slots are read off the member's synced log).
  const isClog = tile.tileType === 'clog';
  const clogSpec = isClog ? clogTileLooseSpec(tile) : null;
  const isClogPage = clogSpec?.mode === 'complete';
  const manualOnly = isManualTile(tile);
  // Rules the released plugin can't count yet (lib/pluginFeatureGate).
  const comingSoon = tileComingSoon(tile);
  const howCounts = howTileCounts(tileKindKey(tile), manualOnly);
  const submittedNotice = howCounts.auto
    ? 'Added — it counts now. Staff only step in if something looks off.'
    // "The staff", not "the clan staff": the same modal serves creator spaces, whose host is no clan.
    : 'Added. Your captain or the staff mark the tile done once they’ve seen it.';
  // Count-based tiles share the amount+proof "Add Submission" form. Value tiles use a gp-value form
  // (below); timed uses its own clear-time form; stat/standard have no manual submit.
  const isCount = isDrop || isKill || isLap || isPvp || isGain || isDiary || isCa || isDeathless || isRaid || isLms || isClog;
  // Only real item drops ask for one screenshot per unit; every other count tile takes a SINGLE proof
  // screenshot for the whole entered amount (you can't screenshot 170 kills individually).
  // A drop tile that counts a big stack ("500 Demon tears") is the same: one amount, one screenshot.
  // Whoever manages the board (staff, a captain) enters an amount instead, whatever the goal.
  const perUnitProof = isDrop && (tile.requiredAmount ?? 1) <= 10 && !canManage;
  // Collection tile = a drop tile with per-item requirements. Its submissions must name WHICH item in
  // the set (itemId), so the count form gets an item picker and handleSubmit requires a selection.
  const itemReqs: { itemId: number; name: string }[] = (() => {
    if (!tile.itemRequirements) return [];
    try {
      const parsed = JSON.parse(tile.itemRequirements);
      return Array.isArray(parsed)
        ? parsed.filter((r) => r && typeof r.itemId === 'number').map((r) => ({ itemId: r.itemId, name: r.name ?? `Item ${r.itemId}` }))
        : [];
    } catch {
      return [];
    }
  })();
  const isCollection = isDrop && itemReqs.length > 0;
  const unlinked = isCollection ? submissions.filter((sub) => sub.unlinkedItem) : [];
  // "Different items only" pool: the site needs to know WHICH item, or it can't tell a repeat.
  const isDistinctPool = isDrop && !isCollection && tile.countMode === 'distinct';
  const [poolItems, setPoolItems] = useState<{ itemId: number; name: string }[]>([]);
  useEffect(() => {
    if (!isDistinctPool) return;
    const ids = parseJsonArray<number>(tile.trackedItemIds);
    if (ids.length === 0) return;
    let cancelled = false;
    clanFetch(`/api/items/names?ids=${ids.join(',')}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: { id: number; name: string }[]) => {
        if (!cancelled) setPoolItems(rows.map((r) => ({ itemId: r.id, name: r.name })));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tile.id, isDistinctPool]);
  // Collection-log slots: the items on the tile's pages — or, on an any-page tile, the page picked first.
  const isClogSlots = isClog && !isClogPage;
  const [clogPages, setClogPages] = useState<string[]>([]);
  const [clogPage, setClogPage] = useState('');
  const [clogItems, setClogItems] = useState<{ itemId: number; name: string }[]>([]);
  useEffect(() => {
    if (!isClogSlots || !clogSpec) return;
    let cancelled = false;
    if (clogSpec.itemIds.length > 0) {
      // Chosen items: exactly those, whatever page they came from.
      clanFetch(`/api/clog/pages?ids=${clogSpec.itemIds.join(',')}`)
        .then((r) => (r.ok ? r.json() : { items: [] }))
        .then((d: { items: { id: number; name: string }[] }) => {
          if (!cancelled) setClogItems((d.items ?? []).map((i) => ({ itemId: i.id, name: i.name })));
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }
    const pages = clogSpec.pages.length > 0 ? clogSpec.pages : clogPage ? [clogPage] : [];
    if (clogSpec.pages.length === 0 && clogPages.length === 0) {
      clanFetch('/api/clog/pages')
        .then((r) => (r.ok ? r.json() : { pages: [] }))
        .then((d: { pages: string[] }) => { if (!cancelled) setClogPages(d.pages ?? []); })
        .catch(() => {});
    }
    Promise.all(pages.map((p) => clanFetch(`/api/clog/pages?page=${encodeURIComponent(p)}`).then((r) => (r.ok ? r.json() : { items: [] }))))
      .then((rows: { items: { id: number; name: string }[] }[]) => {
        if (!cancelled) setClogItems(rows.flatMap((r) => r.items ?? []).map((i) => ({ itemId: i.id, name: i.name })));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tile.id, isClogSlots, clogPage]);
  const pickerItems = isCollection ? itemReqs : isDistinctPool ? poolItems : isClogSlots ? clogItems : [];
  const needsItem = isCollection || isDistinctPool || isClogSlots;
  const isStatTile = !!tile.trackedStat;
  // Noun used in the count-based submission form copy ("drop" vs "kill" vs "completion" vs "item").
  const countNoun = isClogPage ? 'page' : isClog ? 'slot' : isKill || isPvp ? 'kill' : isLap ? lapUnitNoun(parseJsonArray<string>(tile.targetNpcs)) : isDiary || isCa ? 'completion' : isGain ? 'item' : isDeathless || isTimed ? 'run' : isRaid ? 'clear' : isLms ? 'game' : 'drop';
  // The same names the board's badges and filters use (lib/tileKinds), bar the Sepulchre's own.
  // Both engines behind "Kills" (hiscores boss tile, plugin kill tile) wear one badge: "Kills · 50".
  // Which engine counts it is the how-it-counts line below.
  const killSource = killSourceOf(tile);
  const killsGoal = killSource === 'hiscores' ? tile.statGoal : killSource === 'plugin' ? tile.requiredAmount : null;
  const kindLabel = isLap && countNoun !== 'lap'
    ? 'Hallowed Sepulchre'
    : killSource && killsGoal
      ? `Kills · ${killsGoal.toLocaleString()}`
      : TILE_KIND_BADGES[tileKindKey(tile)].label;

  // Kill/count tiles land one auto submission per kill (no screenshot), so a 500-kill tile is 500
  // identical rows. List only submissions with real proof (a screenshot or a human note) and roll
  // the bare auto logs up per player into one line. Timed tiles stay individual — each run is a
  // distinct clear time and there are never many.
  const proofSubs = submissions.filter(submissionHasProof);
  const individualSubs = isTimed ? submissions : proofSubs;

  // Proof rows carry only what the gallery needs, so the delete gate looks the original submission
  // back up rather than duplicating (or weakening) canDeleteSubmission's rule.
  const submissionById = new Map(submissions.map((sub) => [sub.id, sub]));
  const canDeleteShot = (id: number) => {
    const sub = submissionById.get(id);
    return sub ? canDeleteSubmission(sub) : false;
  };

  // ONE row per contributor, not one card per submission.
  //
  // A tile on a 40-person clan collects hundreds of submissions, and rendering each as a card with a
  // full-width screenshot made the panel unreadable at about six. The thing a reader actually wants
  // is who contributed and how much; the screenshots are evidence you open when you doubt a number.
  //
  // Auto-logs and proof submissions are merged here for the same reason they were separate before —
  // a kill tile lands one bare log per kill — but split across two lists a player who had both
  // appeared twice with two partial totals. Keyed exactly as the old bare-log rollup was, so the
  // halves can't disagree about who is who.
  const contributors = (() => {
    if (isTimed) return [];
    type Row = {
      key: string;
      teamId: number | null;
      playerName: string | null;
      amount: number;
      autoLogs: number;
      /** Credits that landed without a starting shot on file (lib/startProof) — staff should look. */
      flagged: number;
      /** Each credit behind the total, for staff correcting one in place. */
      subs: { id: number; amount: number; createdAt: string }[];
      /** Game modes these credits were earned on (lib/worldModes keys); empty = all main game. */
      modes: string[];
      shots: ProofShot[];
    };
    const m = new Map<string, Row>();
    for (const sub of submissions) {
      const key = `${sub.teamId ?? ''}|${sub.creditPlayerId ?? sub.creditPlayerName ?? ''}`;
      const row = m.get(key) ?? {
        key,
        teamId: sub.teamId ?? null,
        playerName: sub.creditPlayerName ?? null,
        amount: 0,
        autoLogs: 0,
        flagged: 0,
        subs: [],
        modes: [],
        shots: [],
      };
      row.amount += sub.amount;
      row.subs.push({ id: sub.id, amount: sub.amount, createdAt: sub.createdAt });
      if (sub.worldMode && !row.modes.includes(sub.worldMode)) row.modes.push(sub.worldMode);
      if (sub.flaggedReason) row.flagged += 1;
      if (submissionHasProof(sub)) {
        if (sub.imageUrl) {
          row.shots.push({
            id: sub.id,
            imageUrl: sub.imageUrl,
            cleanImageUrl: sub.cleanImageUrl ?? null,
            credit: sub.creditPlayerName ?? sub.uploaderName ?? null,
            note: sub.note ?? null,
            createdAt: sub.createdAt,
            amountLabel: isValue
              ? `${sub.amount.toLocaleString()} gp`
              : `${sub.amount} ${countNoun}${sub.amount !== 1 ? 's' : ''}`,
          });
        }
      } else {
        row.autoLogs += 1;
      }
      m.set(key, row);
    }
    for (const row of m.values()) {
      // Newest proof first — the most recent evidence is the one being questioned.
      row.shots.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    return [...m.values()].sort((a, b) => b.amount - a.amount);
  })();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onSubmit || !teamId) return;

    // Timed tiles: one screenshot + a clear time. The plugin normally bakes & submits this;
    // the web form is a manual fallback.
    if (isTimed) {
      const img = imageUrls.find((url) => url && url.trim());
      if (!img) {
        setError('Please upload a screenshot of the clear.');
        return;
      }
      const secs = clockToSeconds(clearTime);
      if (secs == null || secs < 1 || secs > 86400) {
        setError('Enter the clear time as mm:ss (e.g. 28:30).');
        return;
      }
      setError('');
      setNotice('');
      setSubmitting(true);
      try {
        await onSubmit({
          tileId: tile.id,
          teamId,
          amount: 1,
          imageUrl: img,
          note,
          creditPlayerId: creditPlayerId ? parseInt(creditPlayerId, 10) : null,
          durationSeconds: secs,
          attachments: extras,
        });
        setImageUrls(['']);
        setExtras([]);
        setNotice(submittedNotice);
        setNote('');
        setClearTime('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not submit. Please try again.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Validate all images are uploaded
    const validImages = imageUrls.filter((url) => url && url.trim());
    // Staff managing the board may add a count with no picture (a correction for something the
    // plugin missed); the server allows it for clan admins only and refuses anyone else.
    const adjusting = validImages.length === 0 && !!canManage;
    if (validImages.length === 0 && !adjusting) {
      setError('Please upload at least one image as evidence');
      return;
    }

    // Real drops want one screenshot per unit; other count tiles take a single proof for the amount.
    if (!adjusting && perUnitProof && parsedAmount > 1 && validImages.length < parsedAmount) {
      setError(`Please upload ${parsedAmount} images (one for each drop)`);
      return;
    }

    // Validate credit player selection
    if (!creditPlayerId) {
      setError(`Please select who got this ${countNoun}`);
      return;
    }

    // Collection tiles track each item in the set separately, so a submission must say which one.
    if (needsItem && !itemId) {
      setError(isCollection ? 'Please choose which item in the set this is for' : 'Please choose which item you got');
      return;
    }
    const submittedItemId = needsItem ? parseInt(itemId, 10) : undefined;

    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      // Submit each image as a separate submission with amount=1
      // Or if only 1 image, submit with the full amount
      if (validImages.length <= 1) {
        await onSubmit({
          tileId: tile.id,
          teamId,
          amount: parsedAmount,
          imageUrl: validImages[0] ?? '',
          note: adjusting && !note.trim() ? 'Added by staff, no screenshot' : note,
          creditPlayerId: parseInt(creditPlayerId, 10),
          itemId: submittedItemId,
          attachments: extras,
        });
      } else {
        // Multiple images = multiple submissions
        for (const url of validImages) {
          await onSubmit({
            tileId: tile.id,
            teamId,
            amount: 1,
            imageUrl: url,
            note,
            creditPlayerId: parseInt(creditPlayerId, 10),
            itemId: submittedItemId,
          });
        }
      }
      setAmount('1');
      setImageUrls(['']);
      setExtras([]);
      setDraftKey((k) => k + 1);
      setNotice(submittedNotice);
      setNote('');
      setCreditPlayerId('');
      setItemId('');
    } catch (err) {
      // Surface a rejected submission instead of silently clearing the form (the old behaviour made a
      // 400 look like success — the collection-tile "submitted but not recorded" bug).
      setError(err instanceof Error ? err.message : 'Could not submit. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function openDeleteModal(submissionId: number) {
    setDeleteSubmissionId(submissionId);
    setDeleteReason('');
    setDeleteModalOpen(true);
  }

  async function confirmDelete() {
    if (!onDelete || !deleteSubmissionId) return;
    if (!deleteReason.trim()) return;
    setDeletingId(deleteSubmissionId);
    setActionError('');
    try {
      await onDelete(deleteSubmissionId, deleteReason.trim());
      setDeleteModalOpen(false);
      setDeleteSubmissionId(null);
      setDeleteReason('');
    } catch (err) {
      setDeleteModalOpen(false);
      setActionError(err instanceof Error ? err.message : 'Could not remove that proof. Please try again.');
    } finally {
      setDeletingId(null);
    }
  }

  function cancelDelete() {
    setDeleteModalOpen(false);
    setDeleteSubmissionId(null);
    setDeleteReason('');
  }

  // Check if user can delete a specific submission
  function canDeleteSubmission(submission: Submission): boolean {
    // If canManage is true (captain/admin), can delete any of the team's submissions. The list can hold
    // every team's proof while the viewer manages just one of them.
    if (canManage) return teamId == null || submission.teamId === teamId;
    // Otherwise, players can only delete their own submissions (where they uploaded it)
    if (currentPlayerId && submission.playerId === currentPlayerId) return true;
    return false;
  }

  // Loot-value tile submit: one gp-valued haul + a proof screenshot. The server decides completion
  // (single-haul: a submission ≥ threshold; total: the sum reaches it), so we just submit the amount.
  async function handleValueSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onSubmit || !teamId) return;
    const gp = parseGp(valueGp);
    if (gp == null) {
      setError('Enter a haul value like 5m, 500k, or 5000000.');
      return;
    }
    const img = imageUrls.find((url) => url && url.trim());
    if (!img) {
      setError('Please upload a screenshot of the loot as evidence.');
      return;
    }
    if (!creditPlayerId) {
      setError('Please select who got this loot.');
      return;
    }
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      await onSubmit({
        tileId: tile.id,
        teamId,
        amount: gp,
        imageUrl: img,
        note,
        creditPlayerId: parseInt(creditPlayerId, 10),
        attachments: extras,
      });
      setValueGp('');
      setImageUrls(['']);
      setExtras([]);
      setNotice(submittedNotice);
      setNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggle() {
    if (!onToggle) return;
    setToggling(true);
    setActionError('');
    try {
      await onToggle(tile.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'That didn’t save. Please try again.');
    } finally {
      setToggling(false);
    }
  }

  // This team's tile is completed although its proofs on file fall short of the count: a captain or
  // staff marked it done. Then there is no "N more needed" and no "0/1".
  const doneShort = isCompleted && teamId != null && !!dropProgress && dropProgress.current < dropProgress.required;
  // Tile race: no proof form on a tile the viewer's team has not reached (the server refuses it too).
  const raceBlock = useRaceProofBlock(race, tile.id, eventId);
  const canFile = canSubmit && raceBlock === null;

  // Escape, the x and a click outside all ask first once a proof is half written (a screenshot
  // attached, a note, a time or a value typed). Cleared again by a successful submit.
  const proofStarted =
    !!note.trim() || !!clearTime.trim() || !!valueGp.trim() || imageUrls.some((u) => !!u.trim()) || extras.length > 0;
  const guardedClose = useGuardedClose(proofStarted, onClose);
  const modalRef = useModalA11y<HTMLDivElement>({ onClose: guardedClose });
  // Left / Right to the board's previous / next tile. A half-written proof asks first, as closing does.
  const noop = useCallback(() => {}, []);
  const guardedPrev = useGuardedClose(proofStarted, nav?.onPrev ?? noop);
  const guardedNext = useGuardedClose(proofStarted, nav?.onNext ?? noop);
  useTileArrowKeys(modalRef, nav?.onPrev ? guardedPrev : undefined, nav?.onNext ? guardedNext : undefined);
  // A new tile starts at its top, not wherever the last one was scrolled to.
  useEffect(() => {
    if (modalRef.current) modalRef.current.scrollTop = 0;
  }, [tile.id, modalRef]);
  const titleId = `tile-modal-title-${tile.id}`;
  // Is there a proof form, and is it scrolled out of sight below? (Drives the jump button.)
  const [proofFormBelow, setProofFormBelow] = useState(false);
  const proofFormWatch = useRef<IntersectionObserver | null>(null);
  const proofFormRef = useCallback(
    (form: HTMLFormElement | null) => {
      proofFormWatch.current?.disconnect();
      proofFormWatch.current = null;
      if (!form) return setProofFormBelow(false);
      // No root: the observer already counts the dialog's own scroll clipping, and this runs before
      // the dialog's ref is set.
      const io = new IntersectionObserver(([entry]) => setProofFormBelow(!entry.isIntersecting && entry.boundingClientRect.top > 0));
      io.observe(form);
      proofFormWatch.current = io;
    },
    [],
  );

  return (
    // Pinned near the top, not centred: a centred box moves every time its content grows (adding a
    // screenshot preview made the whole dialog jump).
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-[5vh]">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={guardedClose}
        aria-hidden="true"
      />
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative bg-card-bg border border-card-border rounded-2xl w-full max-w-lg sm:max-w-2xl lg:max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl focus:outline-none"
      >
        {/* Header */}
        {/* z-10: links in the body with their own stacking (the "Why?" tap area) slid over the title. */}
        <div className="sticky top-0 z-10 bg-card-bg border-b border-card-border p-4 rounded-t-2xl flex items-start justify-between">
          <div className="flex items-start gap-3 min-w-0">
            {tile.icon && (
              <div className="w-10 h-10 flex-shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={tile.icon} alt="" className="w-full h-full object-contain" />
              </div>
            )}
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-bold text-foreground truncate">{tile.label}</h2>
              {tile.description && (
                <p className="text-sm text-text-muted mt-0.5">{tile.description}</p>
              )}
              {isDrop && (
                <DropOdds
                  itemIds={isCollection ? itemReqs.map((r) => r.itemId) : parseJsonArray<number>(tile.trackedItemIds)}
                  names={isCollection ? new Map(itemReqs.map((r) => [r.itemId, r.name])) : undefined}
                />
              )}
              <div className="flex flex-wrap items-center gap-2 mt-1">
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                  isCount
                    ? 'bg-accent-green/20 text-accent-green-light'
                    : isStatTile
                    ? 'bg-blue-500/20 text-blue-400'
                    : 'bg-gold/20 text-gold'
                }`}>
                  {kindLabel}
                </span>
                {manualOnly && <ManualOnlyBadge byStaff={!!tile.autoTrackDisabled} />}
                {comingSoon.length > 0 && (
                  <span
                    className="inline-flex items-center rounded-md border border-sky-400/40 bg-sky-400/10 px-2 py-0.5 text-[11px] font-semibold text-sky-200"
                    title={`Uses ${comingSoon.join(', ')}`}
                  >
                    {COMING_SOON_NOTE}
                  </span>
                )}
                {isStatTile && !killSource && tile.statGoal && (
                  <span className="text-xs text-text-muted">
                    Goal: {tile.statGoal.toLocaleString()} {statUnit(tile.trackedStat, tile.statType)}
                  </span>
                )}
                {(isLap || isPvp) && tile.requiredAmount && (
                  <span className="text-xs text-text-muted">
                    Goal: {tile.requiredAmount.toLocaleString()} {countNoun}{tile.requiredAmount !== 1 ? 's' : ''}
                  </span>
                )}
                {isTimed && parseTrialRankTile(tile.timedActivity) && (
                  <span className="text-xs text-text-muted">
                    Goal: {(tile.requiredAmount ?? 1).toLocaleString()} run{(tile.requiredAmount ?? 1) !== 1 ? 's' : ''} · {tile.timedActivity}
                  </span>
                )}
                {isTimed && tile.timeThresholdSeconds && !parseTrialRankTile(tile.timedActivity) && (
                  <span className="text-xs text-text-muted">
                    Cap: ≤ {secondsToClock(tile.timeThresholdSeconds)}
                    {tile.timedActivity ? ` · ${tile.timedActivity}` : ''}
                  </span>
                )}
                {pointsMode && !tile.optional && !scoresPieces(tile) && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 font-medium">
                    {tile.points ?? 1} pt{(tile.points ?? 1) !== 1 ? 's' : ''}
                  </span>
                )}
                {/* "Score each piece" (lib/combo): every part scores its own points, the tile's own are the set bonus. */}
                {pointsMode && !tile.optional && scoresPieces(tile) && (
                  <>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 font-medium" title="Each piece scores its own points, plus the set bonus when the set is done">
                      {tileFullPoints(tile)} pts in all
                    </span>
                    {(tile.points ?? 0) > 0 && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-gold/20 text-gold font-medium">
                        Set bonus +{tile.points}
                      </span>
                    )}
                  </>
                )}
                {/* How it's won (lib/tileWinWords): Most, Fastest, First to finish… The sentence is under What counts. */}
                {winChip(tile) && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-gold/20 text-gold font-medium">{winChip(tile)}</span>
                )}
                {missionBoost && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-gold/20 text-gold font-medium">
                    {missionBoost}x points
                  </span>
                )}
                {/* What a mission actually pays. Sits next to the points badge because it is the
                    same question — what is this worth — answered in the other currency. */}
                {missionPrizes.map((p) => (
                  <span
                    key={p.place}
                    className="text-xs px-2 py-0.5 rounded-full bg-gold/20 text-gold font-medium"
                    title={`${placeLabel(p.place)} to finish wins ${formatGp(p.gp)} gp from the clan coffer`}
                  >
                    {placeLabel(p.place)}: {formatGp(p.gp)}
                  </span>
                ))}
                {isCompleted && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-accent-green/20 text-accent-green-light font-medium">
                    Completed
                  </span>
                )}
              </div>
              {/* How a player gets this one, in words a phone can show — the ✋ and badge blurbs are hover-only. */}
              {ended ? (
                <div className="text-xs text-text-muted mt-2 space-y-0.5">
                  {outcomeLines(completedBy, (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })).map((l) => (
                    <p key={l}>{l}</p>
                  ))}
                </div>
              ) : (
              <p className="text-xs text-text-muted mt-2">
                <span className={howCounts.auto ? 'text-accent-green-light' : 'text-amber-300'}>
                  {howCounts.auto ? 'Automatic. ' : 'Screenshot. '}
                </span>
                {howCounts.text}
                {howCounts.auto && (
                  <>
                    {' '}
                    <ClanLink href="/guide/plugin" className="text-gold hover:underline">
                      Set up the plugin
                    </ClanLink>
                  </>
                )}
              </p>
              )}
            </div>
          </div>
          <div className="flex flex-shrink-0 items-start ml-2 -mr-1 -mt-1">
            {nav && <TileWalkButtons walk={{ onPrev: nav.onPrev && guardedPrev, onNext: nav.onNext && guardedNext }} />}
            <button
              type="button"
              onClick={guardedClose}
              aria-label="Close dialog"
              className="text-text-muted hover:text-foreground text-xl leading-none p-2"
            >
              &times;
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4">
          {race && <RaceTileDetail ctx={race} tileId={tile.id} />}
          {/* A race tile's easier options and the lifeline button (lib/raceEase), for the viewer's team. */}
          {race && !tile.mission && (
            <RaceEaseDetail
              eventId={eventId}
              teamId={race.viewerTeamId ?? null}
              tileId={tile.id}
              optionDetails={(tile as { easier?: { id: number; description?: string | null }[] }).easier}
            />
          )}
          {tile.mission ? (() => {
            // Missions speak the shared tile-state language (lib/tileState): Locked / Live / Done / Closed / Expired.
            // completedBy is already cut to the viewer's own team behind hidden standings, so a taker is never named there.
            const mine = teamId != null ? completedBy.find((c) => c.teamId === teamId) : undefined;
            const view = missionTileState(
              { revealedAt: tile.revealedAt ?? null, closedAt: tile.closedAt ?? null, expiryHours: missionRules.expiryHours },
              { done: !!mine, doneBy: mine?.teamName ?? null, claimedBy: !mine && completedBy.length ? completedBy[0].teamName : null },
            );
            const title = view.kind === 'open' ? 'Live' : view.kind === 'locked' ? 'Locked' : view.kind === 'closed' ? 'Closed — someone else took it' : view.label;
            return <TileStateBanner view={view} title={title} className="mb-4" />;
          })() : null}
          {extra}
          {/* What the tile tracks — the admin-configured items/NPCs/raid. Item lists are
              suppressed when the per-item progress section below already names them. */}
          <TileTargets tile={tile} hideItems={!!perItemProgress?.length} />
          {usesGearValue({ compete: tile.compete, scoring: scoringOf(tile.scoring), gear: parseConditions(tile.conditions ?? null)?.gear }) && <GearPricesNote eventId={eventId} tileId={tile.id} />}
          <CompeteStandings eventId={eventId} tileId={tile.id} measure={tile.compete} ended={ended} myTeamId={teamId} />
          <StreakBoard tile={tile} submissions={submissions} />

          {/* Course laps only (the Sepulchre prints its own floor lines, no counter to toggle). */}
          {!ended && isLap && countNoun === 'lap' && !manualOnly && <LapCounterTip />}

          {/* What this tile needs from a player and what it can't do (lib/tileRequirements), with the
              viewer's own problems on top ("you haven't synced your collection log yet"). */}
          {!ended && <TileBeforeYouStart tile={tile} eventId={eventId} />}

          {/* A race tile the team has not reached takes no proof: say why instead of a form or a link to one. */}
          {raceBlock && canSubmit && (
            <p className="rounded-lg border border-card-border bg-brown-dark/40 px-3 py-2 text-xs text-text-muted">{raceBlock}</p>
          )}
          {noProofReason && !canSubmit && (
            <p className="rounded-lg border border-card-border bg-brown-dark/40 px-3 py-2 text-xs text-text-muted">{noProofReason}</p>
          )}

          {/* Completion status */}
          {completedBy.length > 0 && (
            <CrowdList rows={completedBy} noun="teams" namesOf={(t) => t.teamName} isMine={(t) => t.teamId === teamId} render={(list) => (
            <div className="flex flex-wrap gap-1.5">
              {list.map((team) => (
                <span
                  key={team.teamId}
                  className="inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-full border"
                  style={{ borderColor: team.color, color: team.color }}
                >
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: team.color }} />
                  {team.teamName}
                </span>
              ))}
            </div>
            )} />
          )}

          {/* COMBO (lib/combo): the rule, then each part with its own progress — every part is tracked
              its own way (hiscores, plugin, screenshots), and the combo is done when the rule is met. */}
          {isComboTile(tile) && (() => {
            const rule = parseComboRule(tile.comboRule);
            const parts = tile.parts ?? [];
            const view = dropProgress?.combo;
            return (
              <div className="space-y-2 rounded-lg border border-gold/20 bg-gold/5 p-3">
                <p className="text-xs font-medium text-gold/90">
                  {comboSentence(rule, parts.map((p) => p.label), isIndividualMode(tile.trackingMode))}
                </p>
                {view && (
                  <div>
                    <div className="flex justify-between text-sm mb-1">
                      <span className="text-text-muted">Progress</span>
                      <span className="font-medium text-accent-green-light">{view.summary}</span>
                    </div>
                    <div className="w-full bg-brown-dark rounded-full h-2 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${Math.min(100, view.share != null ? view.share * 100 : (view.done / Math.max(1, view.needed)) * 100)}%`,
                          background: view.complete ? 'linear-gradient(90deg, #22c55e, #4ade80)' : 'linear-gradient(90deg, #eab308cc, #eab308)',
                        }}
                      />
                    </div>
                  </div>
                )}
                <ul className="space-y-1.5">
                  {parts.map((p, i) => {
                    const st = view?.parts.find((x) => x.id === p.id);
                    const teamsDone = partCompletedBy?.[p.id] ?? [];
                    return (
                      <li key={p.id} className="rounded border border-card-border/60 bg-card-bg/60 px-2 py-1.5">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-text-muted w-4 text-right">{i + 1}</span>
                          <span className={`flex-1 min-w-0 ${st?.state.done ? 'text-accent-green-light' : 'text-foreground'}`}>
                            {p.label}
                            {pointsMode && rule.pieces && !tile.optional && (
                              <span className="ml-1 text-[10px] text-purple-300">+{p.points ?? 0} pts</span>
                            )}
                            {rule.mode === 'mix' && !st && (
                              <span className="ml-1 text-[10px] text-text-muted">worth {Math.round(comboWeightOf(p) * 100)}%</span>
                            )}
                          </span>
                          {/* A manual part (no tracking of its own) is marked done by hand, like a manual tile. */}
                          {canToggle && onToggle && ((p.tileType === 'standard' && !p.trackedStat) || isManualTile(p)) && (
                            <button
                              type="button"
                              onClick={() => onToggle(p.id)}
                              className="text-[11px] text-gold hover:underline"
                            >
                              {st?.state.done ? 'Undo' : 'Mark done'}
                            </button>
                          )}
                          {/* A part that takes screenshots gets the same form its own tile would have. */}
                          {canFile && onSubmit && teamId && !st?.state.done && PART_PROOF_TYPES.has(p.tileType ?? '') && (
                            <button type="button" onClick={() => setOpenPart(p)} className="text-[11px] text-gold hover:underline">
                              Add screenshot
                            </button>
                          )}
                          {/* This part's own proof and credits, whoever is looking (a part that is done has no "Add screenshot"). */}
                          {submissions.some((sub) => sub.tileId === p.id) && (
                            <button type="button" onClick={() => setOpenPart(p)} className="text-[11px] text-gold hover:underline">
                              {/* Count screenshots and notes, not every kill the plugin logged (those roll up inside). */}
                              {(() => {
                                const shots = submissions.filter((sub) => sub.tileId === p.id && submissionHasProof(sub)).length;
                                return shots ? `Proof (${shots})` : 'Log';
                              })()}
                            </button>
                          )}
                          {teamsDone.slice(0, 12).map((t) => (
                            <span key={t.teamName} title={`${t.teamName} did this part`} className="w-2 h-2 rounded-full" style={{ backgroundColor: t.color }} />
                          ))}
                        </div>
                        {/* The part's own progress, as its own tile would show it: a bar and its figures. */}
                        {st && (
                          <div className="pl-6 pt-1">
                            {partHasCount(st.state) && (
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-brown-dark" aria-hidden>
                                <div
                                  className="h-full rounded-full transition-all duration-500"
                                  style={{ width: `${partPercent(st.state)}%`, background: 'linear-gradient(90deg, #eab308cc, #eab308)' }}
                                />
                              </div>
                            )}
                            <p className={`mt-0.5 text-[11px] tabular-nums ${st.state.done ? 'text-accent-green-light' : 'text-text-muted'}`}>
                              {st.state.done ? '✓ ' : ''}{partFigures(st.state, st.unit || partUnit(p))}
                            </p>
                            {rule.mode === 'mix' && <p className="text-[11px] text-gold/80">{mixPartShare(p, st.state)}</p>}
                          </div>
                        )}
                        <div className="pl-6 pt-1 text-[11px] text-text-muted space-y-1">
                          {/* How many: the part's own row says what counts, this says how much of it. */}
                          {partGoalText(p) && <p className="text-foreground/80">{partGoalText(p)}</p>}
                          <TileTargets tile={p} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })()}

          {/* Drop / kill tile progress */}
          {isCount && dropProgress && (
            <div>
              <div className="flex justify-between text-sm mb-1">
                {/* A Solo tile completes on one member's own count, so its bar is the best single
                    member's — labelled, or "12/10" on a tile nobody has finished reads as a bug. */}
                <span className="text-text-muted">
                  Progress
                  {isIndividualMode(tile.trackingMode) && (
                    <span className="text-text-muted/60 ml-1">(best member — solo tile)</span>
                  )}
                </span>
                <span className="font-medium text-accent-green-light">
                  {/* Marked done with fewer proofs on file than the count (a captain or staff ticked
                      it): it is done, so it does not read "0/1" beside "Completed". */}
                  {doneShort ? 'Done' : `${dropProgress.current}/${dropProgress.required}`}
                </span>
              </div>
              <div className="w-full bg-brown-dark rounded-full h-3 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${doneShort ? 100 : Math.min(100, (dropProgress.current / dropProgress.required) * 100)}%`,
                    background: doneShort || dropProgress.current >= dropProgress.required
                      ? 'linear-gradient(90deg, #22c55e, #4ade80)'
                      : 'linear-gradient(90deg, #eab308cc, #eab308)',
                  }}
                />
              </div>

              {/* Per-item breakdown. Items carrying a `group` form sets; the tile's groupMode decides
                  whether satisfying ONE of them finishes the tile or every one must be satisfied,
                  and a set can need only some of its items. Without groups: the classic flat list. */}
              {perItemProgress && perItemProgress.length > 0 && (() => {
                const row = (item: (typeof perItemProgress)[number]) => {
                  const itemComplete = item.currentAmount >= item.requiredAmount;
                  return (
                    <div key={item.itemId} className="flex items-center gap-2 text-xs">
                      <span className={`flex-shrink-0 w-4 text-center ${itemComplete ? 'text-accent-green-light' : 'text-text-muted'}`}>
                        {itemComplete ? '\u2713' : ''}
                      </span>
                      <span className={`flex-1 min-w-0 truncate ${itemComplete ? 'text-accent-green-light' : 'text-foreground'}`}>
                        {item.name}
                      </span>
                      <span className={`font-medium ${itemComplete ? 'text-accent-green-light' : 'text-gold'}`}>
                        {item.currentAmount}/{item.requiredAmount}
                      </span>
                    </div>
                  );
                };
                // Sets and what they mean come from lib/collectionSets, the same rule the server
                // completes on \u2014 including 'all' mode ("one from each source"), where a set can need
                // just some of its items.
                const state = evaluateCollection(perItemProgress, tile.groupMode, tile.setsRequired);
                if (state.groups.length === 0) {
                  return <div className="mt-3 space-y-1.5">{perItemProgress.map(row)}</div>;
                }
                return (
                  <div className="mt-3 space-y-2.5">
                    {/* The rule itself is TileTargets' sentence above; here, just the count. */}
                    {state.mode === 'any' && state.setsRequired > 1 && (
                      <p className="text-[11px] font-semibold text-foreground/80">
                        Sets complete: {Math.min(state.setsDone, state.setsRequired)}/{state.setsRequired}
                      </p>
                    )}
                    {state.ungrouped.length > 0 && (
                      <div>
                        <p className="text-[11px] font-semibold text-text-muted mb-1">Always required</p>
                        <div className="space-y-1.5">{state.ungrouped.map(row)}</div>
                      </div>
                    )}
                    {state.groups.map((set) => (
                      <div key={set.name.toLowerCase()} className={`rounded-lg border px-2.5 py-2 ${set.satisfied ? 'border-accent-green/40 bg-accent-green/10' : 'border-card-border/60'}`}>
                        <p className={`text-[11px] font-semibold mb-1 flex justify-between gap-2 ${set.satisfied ? 'text-accent-green-light' : 'text-foreground/80'}`}>
                          <span>
                            {set.name}
                            {set.satisfied ? ' \u2713' : ''}
                            {set.times > 1 ? ` \u00d7${set.times}` : ''}
                          </span>
                          {/* Only worth saying when the set doesn't need all of its items. */}
                          {set.require < set.items.length && (
                            <span className="text-text-muted font-normal">any {set.require} · {set.met}/{set.require}</span>
                          )}
                        </p>
                        <div className="space-y-1.5">{set.items.map(row)}</div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Stat tile progress */}
          {isStatTile && statProgress && statProgress.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-foreground mb-2">
                Player Progress ({statLabel(tile.trackedStat, tile.statType)})
              </h3>
              {/* Team total */}
              {tile.statGoal && (
                <div className="mb-3 p-2 bg-blue-500/10 border border-blue-500/30 rounded-lg">
                  <div className="flex justify-between text-sm mb-1">
                    <span className="text-text-muted">Team Total</span>
                    <span className="font-medium text-blue-400" title={exactTitle(statProgress.reduce((sum, p) => sum + p.gained, 0), tile.statGoal ?? 0)}>
                      {formatNumber(statProgress.reduce((sum, p) => sum + p.gained, 0))} / {formatNumber(tile.statGoal)}
                    </span>
                  </div>
                  <div className="w-full bg-brown-dark rounded-full h-2.5 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${Math.min(100, (statProgress.reduce((sum, p) => sum + p.gained, 0) / tile.statGoal) * 100)}%`,
                        background: statProgress.reduce((sum, p) => sum + p.gained, 0) >= tile.statGoal
                          ? 'linear-gradient(90deg, #22c55e, #4ade80)'
                          : 'linear-gradient(90deg, #3b82f6cc, #3b82f6)',
                      }}
                    />
                  </div>
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2 max-h-48 sm:max-h-64 overflow-y-auto">
                {statProgress.sort((a, b) => b.gained - a.gained).map((p) => {
                  const goal = tile.statGoal || 0;
                  const percentage = goal > 0 ? Math.min(100, (p.gained / goal) * 100) : 0;
                  const isGoalMet = goal > 0 && p.gained >= goal;
                  return (
                    <div
                      key={p.playerId}
                      className="border border-card-border rounded-lg p-2.5 bg-brown-dark/50"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-sm font-medium text-foreground">{p.playerName}</span>
                        <span className={`text-xs font-medium ${isGoalMet ? 'text-accent-green-light' : 'text-blue-400'}`} title={exactTitle(p.gained)}>
                          +{formatNumber(p.gained)} {statUnit(tile.trackedStat, tile.statType)}
                        </span>
                      </div>
                      {goal > 0 && (
                        <div className="w-full bg-brown-dark rounded-full h-2 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{
                              width: `${percentage}%`,
                              background: isGoalMet
                                ? 'linear-gradient(90deg, #22c55e, #4ade80)'
                                : 'linear-gradient(90deg, #3b82f6cc, #3b82f6)',
                            }}
                          />
                        </div>
                      )}
                      <div className="text-xs text-text-muted mt-1" title={exactTitle(p.current)}>
                        Current: {formatNumber(p.current)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Per-team stat comparison (public scoreboard) — every team's gain toward the goal. */}
          {isStatTile && teamStatProgress && teamStatProgress.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-foreground mb-2">
                Team Progress ({statLabel(tile.trackedStat, tile.statType)})
              </h3>
              <CrowdList rows={statRows} noun="teams" namesOf={(t) => [t.teamName, ...(t.members ?? []).map((m) => m.name)]} isMine={(t) => t.teamId === teamId} render={(list) => (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {list.map((t) => {
                  const goal = tile.statGoal || 0;
                  const percentage = goal > 0 ? Math.min(100, (t.gained / goal) * 100) : 0;
                  const isGoalMet = goal > 0 && t.gained >= goal;
                  const members = t.members ?? [];
                  const open = expandedTeamId === t.teamId;
                  const unit = statUnit(tile.trackedStat, tile.statType);
                  return (
                    <div key={t.teamId} className="border border-card-border rounded-lg p-2.5 bg-brown-dark/50">
                      <button
                        type="button"
                        disabled={members.length === 0}
                        aria-expanded={open}
                        onClick={() => setExpandedTeamId(open ? null : t.teamId)}
                        className="w-full flex items-center justify-between mb-1 text-left disabled:cursor-default"
                        title={members.length ? (open ? 'Hide who got what' : 'Show who got what') : undefined}
                      >
                        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: t.color }} />
                          {t.teamName}
                          {members.length > 0 && <span className="text-[10px] text-text-muted">{open ? '▾' : '▸'} {members.length}</span>}
                        </span>
                        <span className={`text-xs font-medium ${isGoalMet ? 'text-accent-green-light' : 'text-blue-400'}`} title={goal > 0 ? exactTitle(t.gained, goal) : exactTitle(t.gained)}>
                          {formatNumber(t.gained)}{goal > 0 ? ` / ${formatNumber(goal)}` : ''} {unit}
                        </span>
                      </button>
                      {goal > 0 && (
                        <div className="w-full bg-brown-dark rounded-full h-2 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{
                              width: `${percentage}%`,
                              background: isGoalMet
                                ? 'linear-gradient(90deg, #22c55e, #4ade80)'
                                : 'linear-gradient(90deg, #3b82f6cc, #3b82f6)',
                            }}
                          />
                        </div>
                      )}
                      {open && (
                        <ul className="mt-2 space-y-1 border-t border-card-border/60 pt-2">
                          {members.map((m) => (
                            <li key={m.name} className="flex justify-between gap-2 text-xs">
                              <span className="text-foreground/90 truncate">{m.name}</span>
                              <span className="text-text-muted shrink-0" title={exactTitle(m.gained)}>
                                {formatNumber(m.gained)} {unit}
                                {t.gained > 0 && <span className="ml-1 opacity-70">({Math.round((m.gained / t.gained) * 100)}%)</span>}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
              )} />
            </div>
          )}

          {isStatTile
            && (!statProgress || statProgress.length === 0)
            && (!teamStatProgress || teamStatProgress.length === 0)
            && !dropProgress
            // The staff drawer's Teams list already says where each team is.
            && !teamProgress && (
            <div className="text-center py-4 text-text-muted text-sm">
              No stat progress data available yet.
            </div>
          )}

          {/* Timed tile status */}
          {isTimed && (
            <div className={`rounded-lg border p-3 text-sm ${isCompleted ? 'border-accent-green/30 bg-accent-green/10 text-accent-green-light' : 'border-card-border bg-brown-dark/30 text-text-muted'}`}>
              {isCompleted
                ? `Cleared in time — at or under ${tile.timeThresholdSeconds ? secondsToClock(tile.timeThresholdSeconds) : 'the cap'}.`
                : `Clear ${tile.timedActivity || 'the activity'} in ${tile.timeThresholdSeconds ? `≤ ${secondsToClock(tile.timeThresholdSeconds)}` : 'time'} and submit the baked screenshot.`}
            </div>
          )}

          {/* Standard manual toggle (count- and time-based tiles complete via submissions; a combo
              completes from its parts — its manual parts are marked above). */}
          {!isCount && !isTimed && !isComboTile(tile) && canToggle && onToggle && (
            <button
              onClick={handleToggle}
              disabled={toggling}
              className={`w-full py-2 text-sm font-semibold rounded border transition-colors disabled:opacity-50 ${
                isCompleted
                  ? 'bg-red-400/10 border-red-400/30 text-red-400 hover:bg-red-400/20'
                  : 'bg-accent-green/10 border-accent-green/30 text-accent-green-light hover:bg-accent-green/20'
              }`}
            >
              {toggling ? '...' : isCompleted ? 'Mark Incomplete' : 'Mark Complete'}
            </button>
          )}

          {/* Stat tiles auto-complete from hiscores, so there's no manual "Mark Complete" — but a
              manager can REOPEN a completed one that finished off a bad/inflated gain. This deletes the
              completion and its frozen per-member split (the drop-tile equivalent of deleting the
              progress that completed it); the next hiscores sweep re-completes it only if the real team
              total still qualifies. One-way: only shown while completed. */}
          {isStatTile && isCompleted && canManage && onToggle && (
            <button
              onClick={handleToggle}
              disabled={toggling}
              className="w-full py-2 text-sm font-semibold rounded border transition-colors disabled:opacity-50 bg-red-400/10 border-red-400/30 text-red-400 hover:bg-red-400/20"
            >
              {toggling ? '...' : 'Reopen tile (clear completion)'}
            </button>
          )}

          {actionError && <p role="alert" className="text-xs text-red-400">{actionError}</p>}

          {/* Proof still in flight — say so, so an empty modal doesn't read as "no proof exists". */}
          {submissionsLoading && submissions.length === 0 && (
            <p className="text-xs text-text-muted">Loading proof…</p>
          )}

          {/* Item set credits that name no item count toward nothing (filed while the tile was a plain
              drop pool, or by an older plugin). Staff pick the piece; the server re-checks the tile. */}
          {isCollection && canManage && onSetItem && unlinked.length > 0 && (
            <div className="rounded-lg border border-yellow-500/40 bg-yellow-500/10 p-3 text-xs">
              <p className="font-semibold text-yellow-200">
                {unlinked.length === 1 ? '1 credit isn’t' : `${unlinked.length} credits aren’t`} linked to an item in the set, so{' '}
                {unlinked.length === 1 ? 'it doesn’t' : 'they don’t'} count yet.
              </p>
              <p className="mt-1 text-text-muted">Pick which piece each one was. Check the screenshot if unsure.</p>
              <ul className="mt-2 space-y-2">
                {unlinked.map((sub) => {
                  const pick = itemDrafts[sub.id] ?? (sub.suggestedItemId != null ? String(sub.suggestedItemId) : '');
                  return (
                    <li key={sub.id} className="flex flex-wrap items-center gap-2">
                      {sub.imageUrl && (
                        <button
                          type="button"
                          onClick={() => setViewer({ shots: [{ id: sub.id, imageUrl: sub.imageUrl!, cleanImageUrl: sub.cleanImageUrl ?? null, credit: sub.creditPlayerName ?? null, note: sub.note ?? null, createdAt: sub.createdAt, amountLabel: `${sub.amount} ${countNoun}${sub.amount !== 1 ? "s" : ""}` }], index: 0 })}
                          className="rounded border border-card-border overflow-hidden hover:border-gold/60"
                          aria-label="View the screenshot"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={sub.imageUrl} alt="" className="w-10 h-10 object-cover" />
                        </button>
                      )}
                      <span className="text-foreground">
                        {sub.creditPlayerName ?? 'Unattributed'} · {sub.amount} · <LocalTime date={sub.createdAt} format="date" />
                      </span>
                      <div className="min-w-[11rem] flex-1">
                        <Select
                          value={pick}
                          onChange={(v) => setItemDrafts((d) => ({ ...d, [sub.id]: v }))}
                          placeholder="Which item?"
                          ariaLabel="Which item this credit was"
                          options={itemReqs.map((it) => ({ value: String(it.itemId), label: it.name }))}
                        />
                      </div>
                      <button
                        type="button"
                        disabled={!pick || linkingId === sub.id}
                        onClick={() => void linkItem(sub.id, parseInt(pick, 10))}
                        className="rounded border border-gold/50 px-2.5 py-1.5 font-semibold text-gold hover:border-gold disabled:opacity-40"
                      >
                        {linkingId === sub.id ? 'Saving…' : 'Link'}
                      </button>
                      {sub.suggestedItemId != null && itemDrafts[sub.id] == null && (
                        <span className="w-full text-[11px] text-text-muted">Suggested from the screenshot’s chat line.</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {(isCount || isTimed || isValue || isComboTile(tile)) && proofScope && (
            <div>
              {proofScope}
              {!submissionsLoading && submissions.length === 0 && <p className="mt-2 text-sm text-text-muted">No proof here yet.</p>}
            </div>
          )}

          {/* Proof, grouped by who earned it. Timed tiles keep the per-run list — each run is a
              distinct clear time and there are never many of them. */}
          {(isCount || isTimed || isValue) && submissions.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-foreground mb-2">
                {isTimed ? `Runs (${submissions.length})` : `Contributors (${contributors.length})`}
              </h3>

              {isTimed ? (
                <div className="grid gap-2 sm:grid-cols-2 max-h-80 overflow-y-auto">
                  {individualSubs.map((s) => (
                    <div key={s.id} className="border border-card-border rounded-lg p-2.5 bg-brown-dark/50">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        {s.creditPlayerName && (
                          <span className="font-medium text-accent-green-light">{s.creditPlayerName}</span>
                        )}
                        <span className="text-gold font-medium">
                          {s.durationSeconds != null ? secondsToClock(s.durationSeconds) : '—'}
                        </span>
                        <span className="text-text-muted">
                          <LocalTime date={s.createdAt} format="date" />
                        </span>
                        {s.worldMode && (
                          <span title={`Earned on a ${modeTag(s.worldMode)} world`} className="px-1.5 py-0.5 rounded bg-gold/15 text-gold font-medium">
                            {modeTag(s.worldMode)}
                          </span>
                        )}
                        {(s.flaggedReason === 'inferred_duplicate_pet' || s.flaggedReason === 'inferred_duplicate_scroll') && (
                          <span
                            title="A duplicate — the game names no item, so the plugin worked it out from what was just killed or trained. Check the screenshot."
                            className="px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-300 font-medium"
                          >
                            {s.flaggedReason === 'inferred_duplicate_pet' ? 'duplicate pet · check' : 'duplicate scroll · check'}
                          </span>
                        )}
                        {s.flaggedReason === 'unverified_counter' && (
                          <span
                            title="Auto-counted from a new in-game signal — spot-check it."
                            className="px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-300 font-medium"
                          >
                            new counter · check
                          </span>
                        )}
                        {s.flaggedReason === 'big_ping' && (
                          <span
                            title="The plugin claimed more than one burst of kills without a screenshot; only 10 were counted. See the note for the claim."
                            className="px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-300 font-medium"
                          >
                            oversized ping · check
                          </span>
                        )}
                        {s.flaggedReason === 'over_action_max' && (
                          <span
                            title="Counted in full, but it is more than one game's (or one action's) worth for this counter without a screenshot. See the note for the claim."
                            className="px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-300 font-medium"
                          >
                            bigger than one game&apos;s worth · check
                          </span>
                        )}
                        {(s.flaggedReason === 'proof_image_mismatch' || s.flaggedReason === 'captured_before_start' || s.flaggedReason === 'capture_clock_ahead') && (
                          <span
                            title={s.flaggedReason === 'proof_image_mismatch'
                              ? "The screenshot wasn't uploaded by this player's plugin"
                              : "The player's PC clock doesn't fit this event — check the stamp's capture and received times"}
                            className="px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-300 font-medium"
                          >
                            {s.flaggedReason === 'proof_image_mismatch' ? 'screenshot origin · check' : 'capture time · check'}
                          </span>
                        )}
                        {s.flaggedReason === 'footprint_short' && (
                          <span
                            title="Jagex's hiscores don't back this up (KC, XP or count), even after the player logged out"
                            className="px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-300 font-medium"
                          >
                            hiscores · check
                          </span>
                        )}
                        {s.footprint === 'ok' && (
                          <span
                            title="Confirmed: Jagex's hiscores show this after the player logged out"
                            className="px-1.5 py-0.5 rounded bg-green-500/15 text-green-300 font-medium"
                          >
                            hiscores ✓
                          </span>
                        )}
                        {s.flaggedReason === 'clog_unverified_slots' && (
                          <span
                            title="The finished page includes slots that only showed up in a collection log sync, with no unlock message in game — check the screenshot"
                            className="px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-300 font-medium"
                          >
                            synced slots · check
                          </span>
                        )}
                        {s.flaggedReason === 'toa_reads_disagree' && (
                          <span
                            title="The party's reads disagree: invocations changed in the lobby. The note says whose read was used."
                            className="px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-300 font-medium"
                          >
                            invocations changed, check
                          </span>
                        )}
                        {s.flaggedReason === 'toa_unconfirmed' && (
                          <span
                            title="Invocations not confirmed: nobody's read added up to the level the raid started at. The note shows the last set seen."
                            className="px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-300 font-medium"
                          >
                            invocations unconfirmed, check
                          </span>
                        )}
                        {s.flaggedReason === 'no_start_proof' && (
                          <span
                            title="Landed before this player filed their starting shot"
                            className="px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-300 font-medium"
                          >
                            no starting shot
                          </span>
                        )}
                        {s.flaggedReason && onClearFlag && (
                          <button
                            type="button"
                            onClick={() => void onClearFlag(s.id)}
                            className="ml-auto text-accent-green-light hover:underline"
                          >
                            Looks fine
                          </button>
                        )}
                        {canDeleteSubmission(s) && onDelete && (
                          <button
                            onClick={() => openDeleteModal(s.id)}
                            disabled={deletingId === s.id}
                            className={`${s.flaggedReason && onClearFlag ? '' : 'ml-auto '}text-red-400 hover:text-red-300 transition-colors`}
                          >
                            {deletingId === s.id ? '...' : 'Delete'}
                          </button>
                        )}
                      </div>
                      {s.note && <p className="text-xs text-text-muted mt-1">{s.note}</p>}
                      {s.imageUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setViewer({
                              shots: [{
                                id: s.id,
                                imageUrl: s.imageUrl!,
                                cleanImageUrl: s.cleanImageUrl ?? null,
                                credit: s.creditPlayerName ?? null,
                                note: s.note ?? null,
                                createdAt: s.createdAt,
                                amountLabel: null,
                              }],
                              index: 0,
                            })
                          }
                          className="mt-2 block w-full"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={s.imageUrl}
                            alt="Proof"
                            className="w-full max-h-48 object-cover rounded border border-card-border"
                          />
                        </button>
                      )}
                      <ProofExtrasList
                        eventId={eventId}
                        submissionId={s.id}
                        initial={s.attachments ?? []}
                        canAdd={canDeleteSubmission(s) || (currentPlayerId != null && s.creditPlayerId === currentPlayerId)}
                        canRemove={canDeleteSubmission(s)}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  {/* Two across once the dialog is wide: a long contributor list was one tall column. */}
                  <div className="grid gap-2 sm:grid-cols-2">
                    {contributors.slice(0, showAllContributors ? undefined : CONTRIBUTOR_PREVIEW).map((g) => (
                      <div key={g.key} className="border border-card-border rounded-lg p-2.5 bg-brown-dark/50">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          {teamNameById && g.teamId != null && teamNameById[g.teamId] && (
                            <span className="font-semibold px-1.5 py-0.5 rounded bg-brown-light text-foreground/80">
                              {teamNameById[g.teamId]}
                            </span>
                          )}
                          <span className="font-medium text-accent-green-light">
                            {g.playerName ?? 'Unattributed'}
                          </span>
                          <span className="text-gold font-medium">
                            {isValue
                              ? `${g.amount.toLocaleString()} gp`
                              : `${g.amount} ${countNoun}${g.amount !== 1 ? 's' : ''}`}
                          </span>
                          {g.modes.map((m) => (
                            <span key={m} title={`Earned on a ${modeTag(m)} world`} className="px-1.5 py-0.5 rounded bg-gold/15 text-gold font-medium">
                              {modeTag(m)}
                            </span>
                          ))}
                          {g.autoLogs > 0 && (
                            <span className="text-text-muted">
                              · {g.autoLogs} auto log{g.autoLogs !== 1 ? 's' : ''}
                            </span>
                          )}
                          {canManage && onSetAmount && (teamId == null || g.teamId === teamId) && (
                            <button
                              type="button"
                              onClick={() => setEditAmountsFor(editAmountsFor === g.key ? null : g.key)}
                              className="text-[11px] text-gold hover:underline"
                            >
                              {editAmountsFor === g.key ? 'Done' : 'Edit amounts'}
                            </button>
                          )}
                          {g.flagged > 0 && (
                            <span
                              title="Landed before this player filed their starting shot"
                              className="px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-300 font-medium"
                            >
                              {g.flagged} no starting shot
                            </span>
                          )}
                        </div>

                        {/* Staff: each credit behind the total, with its amount editable in place. */}
                        {canManage && onSetAmount && editAmountsFor === g.key && (
                          <ul className="mt-2 space-y-1 border-t border-card-border/60 pt-2">
                            {g.subs.map((sub) => (
                              <li key={sub.id} className="flex items-center gap-2 text-xs">
                                <span className="flex-1 text-text-muted">
                                  <LocalTime date={sub.createdAt} format="date" />
                                </span>
                                <Input
                                  type="number"
                                  min="1"
                                  value={amountDrafts[sub.id] ?? String(sub.amount)}
                                  onChange={(e) => setAmountDrafts((d) => ({ ...d, [sub.id]: e.target.value }))}
                                  aria-label="Amount for this credit"
                                  className="w-24 px-2 py-1 bg-brown-dark border border-card-border rounded text-xs text-foreground"
                                />
                                <button
                                  type="button"
                                  onClick={() => void saveAmount(sub.id, sub.amount)}
                                  disabled={savingAmountId === sub.id || !amountDrafts[sub.id] || parseInt(amountDrafts[sub.id], 10) === sub.amount}
                                  className="rounded border border-gold/40 px-2 py-1 text-[11px] text-gold hover:border-gold disabled:opacity-40"
                                >
                                  {savingAmountId === sub.id ? 'Saving…' : 'Save'}
                                </button>
                                {/* Credits with no screenshot (plugin logs, staff corrections) have no
                                    proof thumbnail to delete from, so removal lives here too. */}
                                {onDelete && canDeleteShot(sub.id) && (
                                  <button
                                    type="button"
                                    onClick={() => openDeleteModal(sub.id)}
                                    disabled={deletingId === sub.id}
                                    className="rounded border border-red-400/40 px-2 py-1 text-[11px] text-red-400 hover:border-red-300 hover:text-red-300 disabled:opacity-40"
                                  >
                                    {deletingId === sub.id ? '…' : 'Remove'}
                                  </button>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}

                        {/* Contact sheet: proof is evidence you open, not a feed you scroll. */}
                        {g.shots.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {g.shots.map((shot, i) => (
                              <button
                                key={shot.id}
                                type="button"
                                onClick={() => setViewer({ shots: g.shots, index: i })}
                                title={shot.note || 'View proof'}
                                className="rounded border border-card-border overflow-hidden hover:border-gold/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold transition-colors"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={shot.imageUrl} alt="" className="w-14 h-14 sm:w-20 sm:h-20 object-cover" />
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Deleting is per-submission, so it lives with the proof it removes — and
                            stays gated by the same rule as before: staff can remove anyone's, a
                            player only their own. */}
                        {onDelete && g.shots.some((shot) => canDeleteShot(shot.id)) && (
                          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                            {g.shots.filter((shot) => canDeleteShot(shot.id)).map((shot) => (
                              <button
                                key={`del-${shot.id}`}
                                onClick={() => openDeleteModal(shot.id)}
                                disabled={deletingId === shot.id}
                                className="text-[10px] text-red-400/80 hover:text-red-300 transition-colors"
                              >
                                {deletingId === shot.id ? '...' : `Delete ${shot.amountLabel ?? 'proof'}`}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {contributors.length > CONTRIBUTOR_PREVIEW && (
                    <button
                      type="button"
                      onClick={() => setShowAllContributors((v) => !v)}
                      className="mt-2 text-xs text-gold hover:underline"
                    >
                      {showAllContributors ? 'Show fewer' : `Show all ${contributors.length} contributors`}
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {/* A clan admin marking progress by hand (an item the plugin cannot credit, the whole tile).
              Renders only for the host clan's admins: the route it reads answers nobody else. */}
          {canManage && (
            <TileMarks key={tile.id} eventId={eventId} tileId={tile.id} tileLabel={tile.label} onlyTeamId={teamId} onChanged={onMarked} progress={teamProgress} />
          )}

          {/* Stream highlights (lib/highlights): this tile finished live on stream — the clip, or the
              stream at that second. Only a streamed board's public page passes these. */}
          {highlights && highlights.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-foreground">On stream</h3>
              <ul className="space-y-1.5">
                {highlights.map((h) => (
                  <li key={h.id} className="flex items-center gap-2 text-xs">
                    <span className="min-w-0 flex-1 truncate text-text-muted">
                      {h.title} <span className="text-text-dim">· {h.channelName}</span>
                    </span>
                    <MomentStreamLinks links={h} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Submit form for drop / kill tiles */}
          {isCount && canFile && onSubmit && teamId && (() => {
            const remaining = dropProgress ? Math.max(0, dropProgress.required - dropProgress.current) : undefined;
            // An item set's progress is SETS done, not drops: no drop count caps one credit's amount.
            const maxAmount = isCollection ? 99 : remaining ?? 99;
            const isComplete = remaining === 0 || doneShort;

            if (isComplete) {
              return (
                <div className="border border-accent-green/30 rounded-lg p-3 bg-accent-green/10 text-center">
                  <p className="text-sm text-accent-green-light font-medium">Tile Complete!</p>
                  <p className="text-xs text-text-muted mt-1">
                    {doneShort ? 'Marked done for your team. Nothing more is needed.' : `All required ${countNoun}s have been submitted.`}
                  </p>
                </div>
              );
            }

            return (
            <form data-proof-form ref={proofFormRef} onSubmit={handleSubmit} className="scroll-mt-40 border border-card-border rounded-lg p-3 bg-brown-dark/30 space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Add Submission</h3>
              {canManage && (
                <p className="text-xs text-text-muted">
                  Correcting a count the plugin missed? A clan admin can submit an amount with no screenshot; it is
                  filed as a staff correction.
                </p>
              )}
              {remaining !== undefined && (
                <p className="text-xs text-yellow-400">
                  {isCollection
                    ? `${remaining} more set${remaining !== 1 ? 's' : ''} to go`
                    : `${remaining} more ${countNoun}${remaining !== 1 ? 's' : ''} needed to complete this tile`}
                </p>
              )}

              {/* Collection-log tiles: what this upload is, and the any-page tile's page picker. */}
              {isClog && clogSpec && (
                <p className="text-xs text-text-muted">
                  {isClogPage
                    ? 'Upload a screenshot of the finished collection log page. Finished pages are read from the player’s synced log; this screenshot is the proof the tile waits for.'
                    : 'One upload per new slot — a screenshot of the “New item added to your collection log” message. Slots already in your log before the event never count.'}
                  {' '}{clogTileSetupNote(clogSpec.mode).split(' — ')[0]}.
                </p>
              )}
              {isClogSlots && clogSpec && clogSpec.pages.length === 0 && clogSpec.itemIds.length === 0 && (
                <div>
                  <label className="block text-xs text-text-muted mb-1">Which collection log page? *</label>
                  <Select
                    value={clogPage}
                    onChange={(v) => { setClogPage(v); setItemId(''); }}
                    placeholder="Select the page..."
                    ariaLabel="Which collection log page"
                    options={clogPages.map((p) => ({ value: p, label: p }))}
                  />
                </div>
              )}
              {/* Collection tiles: which item in the set this submission counts toward (required). */}
              {needsItem && (
                <div>
                  <label className="block text-xs text-text-muted mb-1">{isCollection ? 'Which item in the set? *' : 'Which item? *'}</label>
                  <Select
                    value={itemId}
                    onChange={setItemId}
                    required
                    placeholder="Select the item..."
                    ariaLabel={isCollection ? 'Which item in the set' : 'Which item'}
                    options={pickerItems.map((it) => ({ value: String(it.itemId), label: it.name }))}
                  />
                </div>
              )}

              {/* Who got this drop/kill */}
              <div>
                <label className="block text-xs text-text-muted mb-1">Who got this {countNoun}? *</label>
                <Select
                  value={creditPlayerId}
                  onChange={setCreditPlayerId}
                  required
                  placeholder="Select team member..."
                  ariaLabel="Who got this drop"
                  options={(teamPlayers ?? []).map((p) => ({ value: String(p.id), label: p.name }))}
                />
              </div>

              {/* Amount is only entered by hand for non-per-unit count tiles. For real drops the
                  count follows the number of screenshots you attach (one submission per shot), so
                  there's no separate amount field to keep in sync. */}
              {!perUnitProof && !isClog && (
                <div>
                  <label className="block text-xs text-text-muted mb-1">
                    Amount {remaining !== undefined && !isCollection && <span className="text-yellow-400">(max: {maxAmount})</span>}
                  </label>
                  <NumberInput
                    value={Number(amount) || 1}
                    onChange={(n) => setAmount(String(n))}
                    min={1}
                    max={maxAmount}
                    fallback={1}
                    className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs text-text-muted mb-1">
                  Evidence Screenshot{perUnitProof ? 's' : ''} *
                  {perUnitProof && (
                    <span className="text-yellow-400 ml-1">
                      ({imageUrls.filter((u) => u).length}/{maxAmount})
                    </span>
                  )}
                  {!perUnitProof && parsedAmount > 1 && (
                    <span className="text-text-muted ml-1">(one screenshot is enough)</span>
                  )}
                </label>
                {!perUnitProof ? (
                  <ImageUpload
                    onImageSelected={(url) => setImageUrls([url])}
                    currentUrl={imageUrls[0] || undefined}
                  />
                ) : (
                  <div className="space-y-2">
                    {/* Bulk: pick every drop screenshot in one go — the count follows the images. */}
                    <ImageUpload
                      multiple
                      onImageSelected={() => {}}
                      onImagesSelected={(urls) => {
                        const merged = [...imageUrls.filter(Boolean), ...urls].slice(0, maxAmount);
                        setImageUrls(merged.length ? merged : ['']);
                        setAmount(String(Math.max(1, merged.length)));
                      }}
                    />
                    {imageUrls.filter(Boolean).length > 0 && (
                      <>
                        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                          {imageUrls.filter(Boolean).map((url, i) => (
                            <div key={i} className="relative">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={url} alt={`Drop ${i + 1}`} className="w-full aspect-square object-cover rounded border border-card-border" />
                              <button
                                type="button"
                                onClick={() => {
                                  const next = imageUrls.filter(Boolean).filter((_, idx) => idx !== i);
                                  setImageUrls(next.length ? next : ['']);
                                  setAmount(String(Math.max(1, next.length)));
                                }}
                                className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-red-500 text-white text-xs flex items-center justify-center hover:bg-red-400"
                                aria-label={`Remove drop ${i + 1}`}
                              >
                                ×
                              </button>
                            </div>
                          ))}
                        </div>
                        <p className="text-xs text-text-muted">
                          {imageUrls.filter(Boolean).length} screenshot{imageUrls.filter(Boolean).length !== 1 ? 's' : ''} — one {countNoun} each.
                        </p>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* One proof per screenshot for real drops, so extras only ride on a single-proof tile —
                  the cumulative grinds ("100 golems") that want a start and an end counter. */}
              {!perUnitProof && (
                <>
                  <StartShotDraft eventId={eventId} tileId={tile.id} teamId={teamId} refreshKey={draftKey} />
                  <ProofExtrasEditor value={extras} onChange={setExtras} />
                </>
              )}

              <div>
                <label className="block text-xs text-text-muted mb-1">Note (optional)</label>
                <Input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Optional note..."
                  className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
                />
              </div>

              {notice && !error && <p className="text-xs text-accent-green-light">{notice}</p>}

              <div className={SUBMIT_BAR}>
                <SubmitError text={error} />
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 text-sm font-semibold rounded bg-accent-green/20 border border-accent-green text-accent-green-light hover:bg-accent-green/30 disabled:opacity-50 transition-colors"
                >
                  {submitting ? 'Submitting...' : 'Submit'}
                </button>
              </div>
            </form>
            );
          })()}

          {/* Submit form for timed tiles */}
          {isTimed && canFile && onSubmit && teamId && !isCompleted && (
            <form data-proof-form ref={proofFormRef} onSubmit={handleSubmit} className="scroll-mt-40 border border-card-border rounded-lg p-3 bg-brown-dark/30 space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Submit a Clear</h3>
              <p className="text-xs text-text-muted">
                Normally the plugin bakes &amp; submits this automatically. Use this only as a manual fallback.
              </p>

              <div>
                <label className="block text-xs text-text-muted mb-1">
                  Clear Time *{tile.timeThresholdSeconds ? <span className="text-yellow-400 ml-1">(must be ≤ {secondsToClock(tile.timeThresholdSeconds)})</span> : null}
                </label>
                <Input
                  type="text"
                  value={clearTime}
                  onChange={(e) => setClearTime(e.target.value)}
                  placeholder="mm:ss — e.g. 28:30"
                  className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
                />
              </div>

              {/* Optional credit player */}
              {teamPlayers && teamPlayers.length > 0 && (
                <div>
                  <label className="block text-xs text-text-muted mb-1">Who cleared it? (optional)</label>
                  <Select
                    value={creditPlayerId}
                    onChange={setCreditPlayerId}
                    ariaLabel="Who cleared it"
                    options={[
                      { value: '', label: 'Team clear / unattributed' },
                      ...teamPlayers.map((p) => ({ value: String(p.id), label: p.name })),
                    ]}
                  />
                </div>
              )}

              <div>
                <label className="block text-xs text-text-muted mb-1">Evidence Screenshot *</label>
                <ImageUpload
                  onImageSelected={(url) => setImageUrls([url])}
                  currentUrl={imageUrls[0] || undefined}
                />
              </div>

              <ProofExtrasEditor value={extras} onChange={setExtras} />

              <div>
                <label className="block text-xs text-text-muted mb-1">Note (optional)</label>
                <Input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Optional note..."
                  className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
                />
              </div>

              {notice && !error && <p className="text-xs text-accent-green-light">{notice}</p>}

              <div className={SUBMIT_BAR}>
                <SubmitError text={error} />
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 text-sm font-semibold rounded bg-gold/20 border border-gold text-gold hover:bg-gold/30 disabled:opacity-50 transition-colors"
                >
                  {submitting ? 'Submitting...' : 'Submit Clear'}
                </button>
              </div>
            </form>
          )}

          {/* Submit form for loot-value tiles — a gp-valued haul + one proof screenshot. */}
          {isValue && canFile && onSubmit && teamId && !isCompleted && (
            <form data-proof-form ref={proofFormRef} onSubmit={handleValueSubmit} className="scroll-mt-40 border border-card-border rounded-lg p-3 bg-brown-dark/30 space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Submit Loot Value</h3>
              <p className="text-xs text-text-muted">
                Normally the plugin prices &amp; submits hauls automatically. Use this only as a manual fallback.
              </p>

              <div>
                <label className="block text-xs text-text-muted mb-1">
                  Haul value (gp) *
                  {tile.requiredAmount ? (
                    <span className="text-yellow-400 ml-1">
                      ({tile.tileType === 'valuetotal' ? 'target ' : 'need '}{tile.requiredAmount.toLocaleString()} gp)
                    </span>
                  ) : null}
                </label>
                <Input
                  type="text"
                  value={valueGp}
                  onChange={(e) => setValueGp(e.target.value)}
                  placeholder="e.g. 5m, 500k, 5000000"
                  className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
                />
                <p className="text-[10px] text-text-muted mt-0.5">
                  {tile.tileType === 'valuetotal'
                    ? 'Every submitted haul adds toward the target.'
                    : 'A single haul must meet the target to complete the tile.'}
                </p>
              </div>

              <div>
                <label className="block text-xs text-text-muted mb-1">Who got this loot? *</label>
                <Select
                  value={creditPlayerId}
                  onChange={setCreditPlayerId}
                  required
                  placeholder="Select team member..."
                  ariaLabel="Who got this loot"
                  options={(teamPlayers ?? []).map((p) => ({ value: String(p.id), label: p.name }))}
                />
              </div>

              <div>
                <label className="block text-xs text-text-muted mb-1">Evidence Screenshot *</label>
                <ImageUpload
                  onImageSelected={(url) => setImageUrls([url])}
                  currentUrl={imageUrls[0] || undefined}
                />
              </div>

              <ProofExtrasEditor value={extras} onChange={setExtras} />

              <div>
                <label className="block text-xs text-text-muted mb-1">Note (optional)</label>
                <Input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Optional note..."
                  className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
                />
              </div>

              {notice && !error && <p className="text-xs text-accent-green-light">{notice}</p>}

              <div className={SUBMIT_BAR}>
                <SubmitError text={error} />
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 text-sm font-semibold rounded bg-gold/20 border border-gold text-gold hover:bg-gold/30 disabled:opacity-50 transition-colors"
                >
                  {submitting ? 'Submitting...' : 'Submit Loot Value'}
                </button>
              </div>
            </form>
          )}
        </div>
        {/* The form sits under the progress and the proofs already in, so on a phone it can open
            below the fold. While it is out of sight, one button at the bottom edge goes to it. */}
        {proofFormBelow && (
          <div className="sticky bottom-0 z-10 border-t border-card-border bg-card-bg p-3 rounded-b-2xl">
            <button
              type="button"
              onClick={() => modalRef.current?.querySelector('[data-proof-form]')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="w-full py-2.5 text-sm font-semibold rounded bg-accent-green/20 border border-accent-green text-accent-green-light hover:bg-accent-green/30 transition-colors"
            >
              Add your proof
            </button>
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {deleteModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70" onClick={cancelDelete} />
          <div className="relative bg-card-bg border border-card-border rounded-xl w-full max-w-sm p-4 shadow-2xl">
            <h3 className="text-lg font-bold text-foreground mb-3">Delete this proof for good?</h3>
            <p className="text-sm text-text-muted mb-4">
              This is permanent: the screenshot and its progress come off the tile and can&rsquo;t be
              brought back. The removal and your reason are posted in Discord.
            </p>
            <div className="mb-4">
              <label className="block text-xs text-text-muted mb-1">Reason for deletion *</label>
              <Textarea
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="e.g., Duplicate submission, Wrong tile, etc."
                className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground resize-none"
                rows={2}
                autoFocus
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={cancelDelete}
                className="flex-1 py-2 text-sm font-medium rounded border border-card-border text-text-muted hover:bg-brown-dark transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                disabled={!deleteReason.trim() || deletingId !== null}
                className="flex-1 py-2 text-sm font-semibold rounded bg-red-500/20 border border-red-500 text-red-400 hover:bg-red-500/30 disabled:opacity-50 transition-colors"
              >
                {deletingId !== null ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
      {openPart && (() => {
        const st = dropProgress?.combo?.parts.find((x) => x.id === openPart.id)?.state;
        // A part's state may carry only "done": fall back to the part's own goal and what has been
        // submitted for it, or the form asked for "0/99" screenshots on a one-item part already done.
        const partSubs = submissions.filter((sub) => sub.tileId === openPart.id);
        const partRequired = st?.required ?? openPart.requiredAmount ?? null;
        const partCurrent = st?.current ?? (st?.done && partRequired != null ? partRequired : partSubs.reduce((n, sub) => n + sub.amount, 0));
        return (
          <TileDetailModal
            tile={openPart}
            submissions={partSubs}
            submissionsLoading={submissionsLoading}
            completedBy={[]}
            canSubmit={canSubmit}
            canManage={canManage}
            canToggle={false}
            onSubmit={onSubmit}
            onDelete={onDelete}
            onSetAmount={onSetAmount}
            onSetItem={onSetItem}
            onMarked={onMarked}
            onClose={() => setOpenPart(null)}
            eventId={eventId}
            teamId={teamId}
            dropProgress={partRequired != null ? { current: partCurrent, required: partRequired } : undefined}
            teamPlayers={teamPlayers}
            currentPlayerId={currentPlayerId}
            pointsMode={pointsMode}
            teamNameById={teamNameById}
          />
        );
      })()}
      {viewer && (
        <ProofGallery
          shots={viewer.shots}
          index={viewer.index}
          onIndex={(next) => setViewer((v) => (v ? { ...v, index: next } : v))}
          onClose={() => setViewer(null)}
        />
      )}
    </div>
  );
}
