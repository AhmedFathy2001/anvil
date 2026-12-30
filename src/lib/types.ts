import type { ComboRule } from '@/lib/combo';
import type { ProofAttachment } from '@/lib/proofAttachments';
import type { MissionReward } from '@/lib/eventRules';
import type { TileConditions } from '@/lib/tileConditions';
// Canonical shared types used across client components

import type { SignupProfile } from '@/lib/signup';
import type { StatContributionSnapshot } from '@/lib/statTracking';
import type { TileEffortConfig } from '@/lib/tileEffortConfig';

export interface Event {
  id: number;
  /** Set while the start waits for everyone's starting stats (lib/startHoldRules). */
  startLinesHeldFrom?: string | null;
  name: string;
  /** Classic grid: the row count. Other formats: the tile count. */
  boardSize: number;
  /** Classic grid columns (0349); null = square. Read through lib/gridDims. */
  boardCols?: number | null;
  createdAt: string;
  draftStatus: string;
  draftOrder: string | null;
  startDate: string | null;
  endDate: string | null;
  startNotified?: number | null;
  endNotified?: number | null;
  draftNotified?: number | null;
  forceEndedAt: string | null;
  originalEndDate: string | null;
  signupFee: number | null;
  guestSignupFee: number | null;
  addedPrizePool?: number | null;
  /** events.signups_enabled (0259): false = no public form; staff add players. */
  signupsEnabled?: boolean;
  signupsAutoApprove?: boolean;
  /** events.practice (0282): a practice board (lib/practice) — authored while it runs, counts for nothing. */
  practice?: boolean;
  signupOpensAt: string | null;
  signupDeadline: string | null;
  paymentDeadline?: string | null;
  captainSelectionDeadline: string | null;
  scoringMode?: string; // 'tiles' (classic) | 'points'
  format?: string; // 'bingo' (grid) | 'tilerace' (ordered linear track)
  discordCategoryId?: string | null; // Discord category holding this event's team channels
  tilesRevealed?: number; // 0 = tiles hidden from non-staff until an admin reveals them; 1 = visible
  /** Optional whole-board reveal before start; null means reveal automatically at event start. */
  tilesRevealAt?: string | null;
  // Multi-account enrollment (see events schema). accountSlotMode drives team-size + MVP rollup.
  maxAccountsPerPerson?: number;
  accountSlotMode?: string; // 'per-person' (N accounts = 1 slot, MVP aggregates) | 'per-account'
  feeMode?: string; // 'per-person' | 'per-account'
  // Per-event game rules JSON (lib/eventRules) — reveal policy + scoring modifiers. Null = classic.
  rules?: string | null;
  /** Square event picture; null = the host clan's logo (lib/eventImage). */
  iconUrl?: string | null;
  /** Wide picture across the top of the event page; null = none. */
  bannerUrl?: string | null;
  bannerPosition?: number | null;
  /** Where a new sign-up lands (lib/teamPlacement): 'auto' | 'pick' | 'draft' | 'solo'. */
  teamPlacement?: string;
  teamFormation?: string;
  /** Auto-balance: how many teams to spread players across. */
  teamCount?: number | null;
  /** Players pick: the most players one team may take. */
  teamCap?: number | null;
}

export interface TileRevealState {
  // Per-tile reveal state (reveal-policy events only — see lib/eventRules; null on classic events).
  revealAt?: string | null; // planned reveal time ('scheduled' policy)
  revealedAt?: string | null; // when the tile actually went live
  closedAt?: string | null; // when a bounty tile was claimed
}

export interface Tile extends TileRevealState {
  id: number;
  eventId: number;
  position: number;
  label: string;
  /** Tile race route (lib/raceRoutes): the tile's step and the next-step tile ids it leads to. */
  raceStep?: number | null;
  raceNext?: number[] | null;
  /** "Hide tiles past the next step" (lib/raceHideAhead): this viewer sees a locked "?" here. */
  raceHidden?: boolean;
  icon?: string | null;
  description?: string | null;
  tileType: string;
  requiredAmount?: number | null;
  trackedStat?: string | null;
  statType?: string | null;
  statGoal?: number | null;
  /** 'gain' (default) | 'milestone' — see db/schema tiles.statBasis. */
  statBasis?: string | null;
  trackingMode?: string | null;
  optional?: number | null;
  /** Hand-marked lottery-ticket tile (recap's Lottery Winner). Cosmetic — never feeds scoring. */
  lottery?: boolean | null;
  // 1 = auto-crediting suppressed for this tile (stats cron / plugin-stats / submission
  // thresholds all skip it); completed manually instead. See tiles.autoTrackDisabled.
  autoTrackDisabled?: number | null;
  trackedItemIds?: string | null;
  itemRequirements?: string | null;
  /** Collection tiles: 'any' (default/null) | 'all' — how the item groups combine. See collectionSets. */
  groupMode?: string | null;
  /** Collection tiles in 'any' mode: sets the tile needs (null = 1). See collectionSets. */
  setsRequired?: number | null;
  /** Drop pools: 'total' (default/null, repeats count) | 'distinct' (different items only). */
  countMode?: string | null;
  /** Drop tiles: most credits a single kill can give (null = uncapped). 1 = count rolls, not items. */
  perKillCap?: number | null;
  /** Kill tiles: 'per-kill' collapses a kill several members were in to one credit (lib/coopRuns). */
  coopCredit?: string | null;
  /** Kill tiles: the kill only counts with at least this many of the team in it (null = no gate). */
  coopMinMembers?: number | null;
  points?: number | null;
  /** JSON balance-only assumptions; never changes what the plugin accepts as completion. */
  /** The tile's own tier (a band key); null = read from its points. */
  tier?: string | null;
  effortConfig?: string | null;
  category?: string | null;
  sourceNpcs?: string | null; // JSON array of source NPC names (drop tiles only)
  targetNpcs?: string | null; // JSON array of target NPC names (kill tiles only)
  timedActivity?: string | null; // activity identifier (timed tiles only)
  timeThresholdSeconds?: number | null; // completion-time cap in seconds (timed tiles only)
  partySize?: number | null; // timed raid tiles — exact party size required (null = any)
  minRaidLevel?: number | null; // ToA timed/deathless tiles — raid level the run must END at (null = any)
  /** JSON TileConditions (lib/tileConditions): raids + per-raid bars, deaths, teammates, start count. */
  conditions?: string | null;
  /** Competitive tile (lib/competeRules): 'most' | 'fastest' | 'cheapest' | 'score' | 'supplies' | 'food'; null = pass/fail. */
  compete?: string | null;
  /** First to finish (0321): only the first team to finish it scores it. Stored 0/1; true/false in the editor. */
  firstOnly?: number | boolean | null;
  /** Point Hunt region unlocks (lib/regionUnlocks): the region set by hand, or null = auto. */
  region?: string | null;
  /** A 'score' tile's weights, JSON (lib/competeScore). */
  scoring?: string | null;
  /** Points by place, JSON ([5,3,1]). */
  places?: string | null;
  partyTeamOnly?: number | null; // deathless tiles — 1 = every player in the raid is on the team
  pvpMinLootValue?: number | null; // pvp tiles — min loot value (gp) a kill must yield (null/0 = none)
  /** Combo PART (lib/combo): the combo this tile is a piece of. Parts are never board cells. */
  parentTileId?: number | null;
  /** Combo tiles: JSON { mode: 'any' | 'all' | 'nOf' | 'mix', n? } (lib/combo). */
  comboRule?: string | null;
  /** Combo PART: its weight in a 'mix' combo (null = 1). */
  comboWeight?: number | null;
  /** Kill/counter tiles: JSON string[] of counters that cap each member's count (lib/tileCaps). */
  capBy?: string | null;
  /** Combo tiles, where the loader attached them: the parts, in order. */
  parts?: Tile[];
  /** An easier option on a race tile (lib/raceEase): 1 = the first, 2 = the next one down. */
  easeLevel?: number | null;
  /** A race tile's easier options, first level first (lib/combo nestParts). */
  easier?: Tile[];
  mission?: number | null; // 1 = a mission tile (hidden until announced mid-event; see tiles.mission)
  rules?: string | null; // per-mission scoring JSON (see tiles.rules / MissionRules); null on normal tiles
  // Optimistic-concurrency stamp (see tiles PUT baseUpdatedAt). Null on legacy rows.
  updatedAt?: string | null;
}

export interface Team {
  id: number;
  eventId: number;
  name: string;
  color: string;
  captainUserId?: number | null;
  // Read-time join of the captain's display name (admin teams page) — not a DB column.
  captainName?: string | null;
  discordRoleId?: string | null;
  discordTextChannelId?: string | null;
  discordVoiceChannelId?: string | null;
}

export interface Player {
  id: number;
  eventId: number;
  name: string;
  // Staff screens only (lib/clientRows staffPlayer); board and team screens never receive these.
  discord?: string | null;
  timezone?: string | null;
  teamId: number | null;
  pickNumber: number | null;
  pickedAt: string | null;
  statsSnapshot?: string | null;
  snapshotAt?: string | null;
  cachedStats?: string | null;
  lastStatsFetch?: string | null;
  // Bench / sub-out marker (players.frozenAt). Non-null = the player is frozen: their stat gain is
  // pinned at the sub moment and still counts toward team tiles, but the sweep no longer tracks them.
  frozenAt?: string | null;
  // Frozen sign-up answers for this player's chosen RSN, joined in at read time on the
  // draft surfaces (null when the player has no linked sign-up). See lib/draftProfiles.
  profile?: SignupProfile | null;
  clanMemberId?: number | null; // identity of the account this player row represents
  // Owner (site user) — multi-account: a person's account rows share this, driving the 'per-person'
  // team-size + MVP rollup. Null for guests. Attached at read time (see lib/draftProfiles.attachOwners).
  ownerUserId?: number | null;
}

export interface Completion {
  id: number;
  teamId: number;
  tileId: number;
  completedAt: string;
  /** Player who landed an individually attributable completion; null for team/manual completions. */
  creditPlayerId?: number | null;
  // Frozen per-member KC/XP split for a completed STAT tile (see completions.statContributions). Fed
  // to computeMemberBreakdown so a finished tile's "who got what %" stops drifting. Absent/null for
  // submission-backed / manual tiles and legacy stat completions (breakdown falls back to live gains).
  statContributions?: StatContributionSnapshot | null;
  // Frozen points this completion earned when event rules modified them (first-team bonus, reveal
  // decay — see completions.awardedPoints). Absent/null = score the tile's live weight as always.
  awardedPoints?: number | null;
}

export interface Submission {
  id: number;
  tileId: number;
  teamId: number;
  playerId: number | null;
  creditPlayerId: number | null;
  amount: number;
  imageUrl: string | null;
  note: string | null;
  createdAt: string;
  uploaderName?: string | null;
  creditPlayerName?: string | null;
  itemId?: number | null;
  /** Staff only: an item set credit that names no item (counts toward nothing), and the piece its chat lines name (lib/setCreditItem). */
  unlinkedItem?: boolean;
  suggestedItemId?: number | null;
  durationSeconds?: number | null; // timed-tile clear time in seconds
  /** Why this credit wants a human look: 'no_start_proof' (lib/startProof), or 'inferred_duplicate_pet' /
   * 'inferred_duplicate_scroll' when the plugin worked out an unnamed duplicate from context, or
   * 'unverified_counter' when it counted off an in-game signal nobody has checked yet (lib/gameCounters). */
  flaggedReason?: string | null;
  /** 'plugin' | 'web'; null on rows from before provenance was recorded (lib/proofStamp). */
  source?: string | null;
  /** The game mode it was earned on (lib/worldModes key); null = the main game. */
  worldMode?: string | null;
  /** The frame under a site-drawn stamp, for "Hide stamp". */
  cleanImageUrl?: string | null;
  /** Hiscores footprint verdict (lib/footprint): 'ok' | 'short' | 'dismissed', null = not checked. */
  footprint?: string | null;
  /**
   * What this credits (lib/tileCaps): null = the tile's own count; 'cap:N' = one of a capped tile's cap
   * counters, which never counts toward (or proves) the tile's own progress.
   */
  goal?: string | null;
  /** Extra screenshots and links on this proof (lib/proofAttachments), start shots first. */
  attachments?: ProofAttachment[];
}

export interface ItemRequirement {
  itemId: number;
  name: string;
  requiredAmount: number;
  /** Set name — requirements sharing a group form one set. How the sets COMBINE is the tile's
   *  `groupMode` (lib/collectionSets): 'any' (default) OR-s them (satisfy one set), 'all' AND-s
   *  them (satisfy every set). Absent/null = a classic always-required collection item. */
  group?: string | null;
  /** How many DISTINCT items in this set satisfy it. Absent/null = all of them (a full set);
   *  1 is "any one from this source", which is what makes "one from each boss" expressible. */
  groupRequire?: number | null;
}

export interface ItemRequirementProgress extends ItemRequirement {
  currentAmount: number;
}

export interface TileConfig {
  /** The picture the host picked for the tile (one of our cached asset paths); null/absent = automatic. */
  icon?: string | null;
  label: string;
  description: string | null;
  tileType: string;
  requiredAmount: number | null;
  trackedStat: string | null;
  statType: string | null;
  statGoal: number | null;
  /** 'gain' (default) | 'milestone' — whether statGoal is an in-event gain or a lifetime threshold. */
  statBasis?: string | null;
  trackingMode: string;
  optional: boolean;
  /** Hand-marked lottery-ticket tile — see tiles.lottery. Optional so older callers needn't pass it. */
  lottery?: boolean;
  // Admin flag: when true, the site won't auto-credit this tile — it's completed manually.
  autoTrackDisabled: boolean;
  trackedItemIds: number[] | null;
  itemRequirements: ItemRequirement[] | null;
  /** Collection tiles: 'any' (default) | 'all' — how the item sets combine (lib/collectionSets). */
  groupMode?: string | null;
  /** Collection tiles in 'any' mode: sets the tile needs (null = 1). See collectionSets. */
  setsRequired?: number | null;
  /** Drop pools: 'total' (default/null, repeats count) | 'distinct' (different items only). */
  countMode?: string | null;
  /** Drop tiles: most credits a single kill can give (null = uncapped). 1 = count rolls, not items. */
  perKillCap?: number | null;
  /** Kill tiles: 'per-kill' collapses a kill several members were in to one credit (lib/coopRuns). */
  coopCredit?: string | null;
  /** Kill tiles: the kill only counts with at least this many of the team in it (null = no gate). */
  coopMinMembers?: number | null;
  points: number;
  /** Kill/counter tiles: counters whose per-member totals cap the count (lib/tileCaps). */
  capBy?: string[] | null;
  /** Combo tiles: the rule over the parts (lib/combo). */
  comboRule?: ComboRule | null;
  /** Combo PART: its weight in a 'mix' combo (null/absent = 1). */
  comboWeight?: number | null;
  /**
   * Combo tiles: the parts, each an ordinary tile config (any kind). `id` names an existing part; a
   * part without one is created on save. Sent to the tiles PUT as `parts`.
   */
  parts?: ComboPartConfig[] | null;
  /** Balance-only assumptions; stored as JSON on a board tile. */
  /** The tile's own tier (a band key); null = read from its points. */
  tier?: string | null;
  effortConfig?: TileEffortConfig | null;
  category: string | null;
  // Specific source NPC names a drop must come from (e.g. ["Tekton"]). null = any source.
  sourceNpcs: string[] | null;
  // Kill tiles: NPC names whose kills count (e.g. ["Chicken"]). null for non-kill tiles.
  targetNpcs: string[] | null;
  // Timed tiles: activity to time + completion-time cap in seconds. null for non-timed tiles.
  timedActivity: string | null;
  timeThresholdSeconds: number | null;
  // Timed raid tiles: require exactly this many players in the raid instance. null = any.
  partySize?: number | null;
  // ToA timed/deathless tiles: the raid level the run must END at (after any failed timer). null = any.
  minRaidLevel?: number | null;
  // Raid / kill / drop / log tiles: conditions judged on the site (lib/tileConditions). null = none.
  conditions?: TileConditions | null;
  // Competitive tile (lib/competeRules): 'most' | 'fastest' | 'cheapest' | 'score' | 'supplies' | 'food'. null = pass/fail.
  compete?: string | null;
  /** First to finish (0321): only the first team to finish it scores it. Stored 0/1; true/false in the editor. */
  firstOnly?: number | boolean | null;
  // A 'score' tile's weights (lib/competeScore ScoreRule). null otherwise.
  scoring?: unknown;
  // Points by place on a points board ([5,3,1]). null: the leader alone scores.
  places?: number[] | null;
  // Coin prizes by place from the clan coffer (lib/challengePrizes). null: none.
  placePrize?: { gp: number[]; hold: boolean } | null;
  // Deathless tiles: every player in the raid must be on the team.
  partyTeamOnly?: boolean | null;
  // PvP tiles: minimum loot value (gp) a kill must yield to count. null/0 = no minimum.
  pvpMinLootValue?: number | null;
  // MISSION tiles: hidden until announced mid-event, with their own scoring. `mission` flags it;
  // `missionRules` holds lockout / first-clear bonus / decay / auto-expiry (null on a normal tile).
  mission?: boolean;
  missionRules?: TileMissionRules | null;
  updatedAt?: string | null;
}

// Per-mission scoring the tile editor sends (serialized into tiles.rules server-side). Mirrors
// lib/eventRules MissionRules. Decay/bonus only bite in a points event; lockout works anywhere.
export interface TileMissionRules {
  lockout: boolean;
  firstBonus: number;
  decay: { targetPct: number; hours: number } | null;
  expiryHours: number | null;
  /** The placement ladder: what each finishing position wins, in points and in coffer gp. */
  reward: MissionReward | null;
  /** Show it as "Locked" (name only) before it drops; off = hidden until its drop. */
  showLocked?: boolean;
}

export interface PlayerGain {
  playerId: number;
  playerName: string;
  gained: number;
  current: number;
}

/** One part of a combo as the editor / tile creator hold it: a tile's kind config + its label. */
export type ComboPartConfig = Partial<TileConfig> & { id?: number; label: string };
