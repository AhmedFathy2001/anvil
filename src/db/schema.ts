import {
  pgTable,
  customType,
  pgView,
  text,
  integer,
  bigint,
  bigserial,
  serial,
  smallint,
  boolean,
  real,
  doublePrecision,
  jsonb,
  timestamp,
  uniqueIndex,
  unique,
  index,
  primaryKey,
  check,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type { ClanEventChannels, PickedChannel } from '../lib/clanEventChannels';
import type { PostSelection } from '../lib/guideSelection';
import { sql } from 'drizzle-orm';

/**
 * A clan. The tenant row — one deployment now serves many of these.
 *
 * Resolved from the request's Host header against this table as a CLOSED SET: `slug` matches a
 * subdomain label, `customDomain` matches a whole host, and a host matching neither is a 404 with no
 * fallback. That is what keeps Host-based routing safe — the header is never trusted, only ever used
 * as a lookup key, and every absolute URL the app builds comes from the row it found rather than
 * from the header itself (see lib/request-origin).
 *
 * Per-clan CONFIG deliberately does not live here. It stays in `settings`, now keyed (clan_id, key),
 * because it is a sprawl of ~40 optional keys that would make this a wide table of mostly nulls.
 * What lives here is only what identifies and gates a clan.
 */
export const hosts = pgTable('hosts', {
  id: serial('id').primaryKey(),
  // Subdomain label: <slug>.anvilosrs.com. Lowercase, url-safe; the clan's stable address.
  slug: text('slug').notNull(),
  // A whole host the clan points at us via CNAME. Null = subdomain only.
  customDomain: text('custom_domain'),
  // Display name, shown on the site and in Discord posts. Need not match the in-game clan name.
  name: text('name').notNull(),
  // What this space IS. 'clan' — an in-game OSRS clan (every row from before 0187, and the default).
  // 'creator' — a streamer's space for hosting events with NO in-game clan behind it: no in-game
  // name, no roster sync, no weeklies; players arrive as guests of its events. See lib/creatorSpaces.
  // 'friends' — a Supporter's HIDDEN host for small private events with friends (lib/friendEvents):
  // one per person, created on first use, never listed anywhere (platform-hidden, members-only), its
  // events invite-only. Caps come from the owner's Supporter tier, never a plan (lib/friendEventRules).
  // 'goals' — one RS character's HIDDEN host for its goals boards (lib/goalBoards), hidden like a
  // friends host; its boards are shown on their own /goals pages.
  kind: text('kind').notNull().default('clan'),
  // The clan's own image, shown wherever a crest is (components/ClanCrest). Null means the generated
  // crest, which every clan has from the moment it exists — so this is an upgrade, never a hole.
  //
  // A COLUMN RATHER THAN A SETTING, because the directory renders every clan at once and reads
  // `clans` directly: as a setting it would be a second left join on every listing, for a value that
  // belongs to the clan as plainly as its name does.
  logoUrl: text('logo_url'),
  // The clan's wide banner (3:1, e.g. 1500×500), across the top of its public page and behind its
  // link card. Optional with no fallback image: a clan without one gets the tinted strip it always
  // had. Like the logo it may be animated (the upload route keeps every frame). bannerPosition is the
  // vertical focus, 0 (top) – 100 (bottom), for an off-shape upload; null centres it — the same pair
  // events carry.
  bannerUrl: text('banner_url'),
  bannerPosition: integer('banner_position'),
  // Its own colours (lib/artPalette, "Colours" in settings). accentColor is the one an admin picked,
  // #rrggbb; null means Anvil gold everywhere, as before. artPalette is { from, colors }: the swatches
  // pulled from the logo and banner, and the two urls they came from, so a new upload re-picks them.
  accentColor: text('accent_color'),
  artPalette: jsonb('art_palette'),
  // active = serving. suspended = resolves but refuses writes (non-payment, abuse review).
  // archived = read-only history, kept so links and profiles don't rot.
  status: text('status').notNull().default('active'),
  // Entitlement tier. Gates the bot-backed features and the stat-sweep cadence, so a free clan
  // cannot consume the shared Discord and Jagex budgets the paid ones fund.
  // A creator space holds an id from its own catalogue ('creator_free' …, lib/creatorCatalog) — it
  // must be given one explicitly, since the default is a clan tier (`clans_plan_matches_kind`).
  plan: text('plan').notNull().default('free'),
  // Max active roster members for the plan; mirrors what MEMBER_CAP carried per container.
  memberCap: integer('member_cap'),
  // How this clan admits someone it does not already have.
  //   approval — a request lands for staff to accept or reject; no seat until they do (default)
  //   open     — anyone who turns up becomes a guest
  //   closed   — no guests, no requests
  // Default approval because membership is GRANTED, never assumed, and the paths that used to mint
  // a guest seat did it silently — anyone who logged in once appeared on a roster nobody agreed to.
  guestPolicy: text('guest_policy').notNull().default('approval'),
  // "Streaming" (lib/creatorSpaces streamsEvents): a clan's own events may be opened to viewers, gated
  // on its Twitch / Kick / YouTube channel; viewers join as EVENT players, never guests. Off = the
  // clan works exactly as before. Meaningless on a creator space, which always streams.
  streaming: boolean('streaming').notNull().default(false),
  // Stream highlights (lib/highlights). Auto-clip: clip big moments on the space's own connected
  // channel while it is live (ON by default; it only acts once a channel is connected). Promo: Anvil
  // may feature those clips in its own promotion (OFF until the host says yes).
  highlightsAutoClip: boolean('highlights_auto_clip').notNull().default(true),
  highlightsPromo: boolean('highlights_promo').notNull().default(false),
  // May somebody with no seat here READ this clan?
  //   public  — anyone can look at the boards and the roster (default, and what every clan has
  //             always done: the habit is to paste the board link into Discord)
  //   members — only people who hold a seat or a grant. No clan can choose this any more: it is for
  //             the hidden hosts (goals boards, friends events, the tile lab)
  //
  // SEPARATE FROM `events.visibility`, which is a different question wearing a similar word. That
  // one asks which CLANS an event belongs to — ours, an invited one, or anybody's — and is about
  // cross-clan play. This one asks whether strangers may read the clan at all. Conflating them is
  // what made every board 404 for signed-out visitors: `events.visibility` defaults to 'clan', and
  // 'clan' was read as "holds a seat", so an ordinary event became invisible to the public.
  visibility: text('visibility').notNull().default('public'),

  // ── Public profile — the clan's home for strangers ────────────────────────────────────────
  // A short hook under the name; a longer "about" for the profile body.
  tagline: text('tagline'),
  description: text('description'),
  // What the clan is about — a JSON array of tags from {pvm, skilling, pvp, social, ironman}. An
  // array, not one enum, because a clan is usually two of these (the profile shows both).
  focus: jsonb('focus').notNull().default([]),
  // HIDDEN BY THE PLATFORM, overriding the clan's own choices: off every public listing (lib/clanListing)
  // and no Discord card for outsiders (lib/clanHall), whatever `visibility` and `public_showcase` say.
  // Set from /staff/clans and logged in the clan's own audit log. The tile-lab clan is born with it.
  platformHidden: boolean('platform_hidden').notNull().default(false),
  // NOTE: "listed" (appears in directory + leaderboard) stays the `public_showcase` SETTING for now,
  // set from the Access tab (api/admin/clan/policy). Promoting it to a column here would mean two
  // sources of truth until every public_showcase reader is migrated — a separate, careful pass.

  // ── Billing ───────────────────────────────────────────────────────────────────────────────
  // These lived in the control plane's own database, which existed to know which CONTAINER belonged
  // to which subscription. There are no containers, so the subscription belongs on the clan.
  //
  // Note what `status` does NOT do here: under freemium a clan exists from the moment it is created,
  // on the free tier, so paying changes `plan` (what it may do) rather than `status` (whether it
  // serves at all). The control plane needed awaiting_payment/provisioning precisely because a clan
  // did not exist until it was paid for. Refunds and disputes still touch status — those are the
  // cases where a clan should stop serving.
  contactEmail: text('contact_email'),
  gumroadSaleId: text('gumroad_sale_id'),
  gumroadSubscriptionId: text('gumroad_subscription_id'),
  gumroadProductId: text('gumroad_product_id'),
  gumroadProductPermalink: text('gumroad_product_permalink'),
  // The correlation token appended to the checkout URL and echoed back by Gumroad — how a payment
  // finds the clan that started it.
  gumroadRef: text('gumroad_ref'),
  // Who started the membership paying for `plan` (lib/planPayers): the owner, or a staff member the
  // owner let pay (clan_staff.can_pay_plan). Display and notices only: what the clan is entitled to is
  // still `plan`. Null = not known (a purchase from before this, or a checkout without the payer ref).
  planPaidByUserId: integer('plan_paid_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  // Where the owner said they found Anvil, asked once on /clans/new (lib/foundVia FOUND_VIA). NULL =
  // skipped or created before the question. `foundViaNote` is their free text for 'other'.
  foundVia: text('found_via'),
  foundViaNote: text('found_via_note'),
  trialEndsAt: text('trial_ends_at'),
  currentPeriodEnd: text('current_period_end'),
  // Cancelled but still inside the paid term. Gumroad keeps serving it, so we do too: dropping them
  // to free the moment they cancel takes away time they already paid for.
  cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
  // Clan tenure (drizzle/0254, lib/clanTenure): when the current unbroken PAID run began, and when it
  // last dropped to free (a return within the grace keeps the run).
  paidSince: text('paid_since'),
  paidEndedAt: text('paid_ended_at'),

  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  // A slug is unique PER ADDRESS NAMESPACE, not globally (drizzle/0260): clans (and friends hosts)
  // live at /c/<slug>, creator spaces at /s/<slug>, so a streamer's space no longer squats the slug a
  // real in-game clan of the same name wants. Every lookup by slug has to say which namespace it means
  // (lib/clanContext resolveClanBySlug).
  uniqueIndex('clans_namespace_slug_unique').on(
    sql`(case when ${table.kind} = 'creator' then 'creator' else 'clan' end)`,
    table.slug,
  ),
  uniqueIndex('clans_custom_domain_unique').on(table.customDomain),
  index('clans_status_idx').on(table.status),
  // One subscription is one clan. Two clans claiming the same paid subscription is a billing bug
  // that should be impossible rather than merely unlikely.
  uniqueIndex('clans_gumroad_subscription_unique').on(table.gumroadSubscriptionId),
  uniqueIndex('clans_gumroad_ref_unique').on(table.gumroadRef),
  // A creator space is billed from the creator catalogue (lib/creatorCatalog, ids 'creator_…') and a
  // clan from the clan ladder (lib/plans), never the other way round (migration 0203).
  check('clans_plan_matches_kind', sql`(${table.kind} = 'creator') = (left(${table.plan}, 8) = 'creator_')`),
]);

/**
 * What only a real in-game clan has, one row per host of kind 'clan' (made with it by a trigger,
 * drizzle/0406). A read that means CLANS joins this table; one that means "whoever runs this board"
 * reads `hosts` alone. The database table is `clan_details`.
 */
export const clans = pgTable('clan_details', {
  id: integer('host_id').primaryKey().references((): AnyPgColumn => hosts.id, { onDelete: 'cascade' }),
  // The exact OSRS clan name — the only thing tying this site to a real clan in the game.
  //
  // THE one place it lives. It used to be here AND in a `clan_ingame_name` setting, with the
  // roster-sync gate reading only the setting, so a clan created through the newer flow (which
  // writes this column) had no gate at all and would accept any roster pushed at it.
  inGameName: text('in_game_name'),
  // When somebody proved this clan is that clan, by pushing its roster from an account holding an
  // owner-tier rank in it. NULL is the normal state for a new clan and is not a fault: an unverified
  // clan runs boards, guests and events perfectly well. What it cannot do is sync a roster or enter
  // a cross-clan leaderboard, because both are claims about a real clan that nobody has checked.
  ingameNameVerifiedAt: text('ingame_name_verified_at'),
  // The account that proved it, so a dispute has something to point at besides a timestamp.
  ingameNameClaimedByAccountId: integer('ingame_name_claimed_by_account_id').references(() => accounts.id, {
    onDelete: 'set null',
  }),
  // The two discovery switches: taking members / open to being challenged.
  recruiting: boolean('recruiting').notNull().default(false),
  openToChallenges: boolean('open_to_challenges').notNull().default(false),
  // What a recruit needs, as JSON (lib/recruitRules ClanRequirements): { minTotal?, minEhp?, region?,
  // timezone?, plays?: ('mornings'|'evenings'|'weekends')[], kc?: [{boss, min}], skills?: [{skill, min}] }.
  requirements: jsonb('requirements').notNull().default({}),
  // Recruiting (lib/recruitRules): which account types the clan takes, from
  // {mains, ironman, hardcore, ultimate, group}. Empty = every type is welcome.
  welcomeTypes: jsonb('welcome_types').notNull().default([]),
  // Up to five questions a player answers when they ask to join (clan_recruit_requests.answers).
  joinQuestions: jsonb('join_questions').notNull().default([]),
  // The clan fund (lib/clanFund): the plan the owner started a fund for ('bronze' | 'silver' | 'gold',
  // null = no fund). Its goal is that plan's yearly price; members chip in with yearly memberships
  // (clan_fund_pledges). `fundFunded` = the plan in `plan` is the fund's doing (so a lapse of an old
  // membership never takes it away); `fundShortSince` starts the 7-day grace when the fund falls short.
  fundPlan: text('fund_plan'),
  fundFunded: boolean('fund_funded').notNull().default(false),
  fundShortSince: text('fund_short_since'),
  // A fund the owner turned off while it paid for the plan (lib/clanFundRules turnOffPlan): when the
  // last paid chip-in runs out. Collection is closed; the plan stays until then, then goes to free.
  fundClosingAt: text('fund_closing_at'),
  // The fund's own checkout token (lib/clanFund), never the plan's `gumroadRef`: the fund page is shown
  // to members, and the plan webhook refuses a sale carrying it.
  fundRef: text('fund_ref'),
}, (table) => [
  // One VERIFIED clan per in-game name, case-insensitively. First claim wins; a second is refused
  // and sent to a human. Partial, so unverified clans may hold any placeholder — they have proved
  // nothing, so they reserve nothing.
  uniqueIndex('clan_details_verified_ingame_name_unique')
    .on(sql`lower(${table.inGameName})`)
    .where(sql`ingame_name_verified_at is not null`),
  // One clan per in-game name FULL STOP, verified or not — trimmed as well as lowercased, since
  // "The AFK Spot" and "The Afk Spot " are one clan in game.
  //
  // The partial index above left a window this closes: two UNVERIFIED clans could both hold a name,
  // and nothing told either of them until one tried to verify. That is not a naming race, it is two
  // sites claiming to be the same real clan — and roster sync gates on this value, so a member list
  // reported by that clan matches both. It happened: "the afk spot" was held twice on production.
  uniqueIndex('clan_details_ingame_name_unique')
    .on(sql`lower(trim(${table.inGameName}))`)
    .where(sql`in_game_name is not null and trim(in_game_name) <> ''`),
  uniqueIndex('clan_details_fund_ref_unique').on(table.fundRef),
]);

/** A Supporter's host for private events with friends (lib/friendEvents): whose it is. */
export const friendsHosts = pgTable('friends_hosts', {
  hostId: integer('host_id').primaryKey().references((): AnyPgColumn => hosts.id, { onDelete: 'cascade' }),
  // The Supporter whose tier caps its events. Null once they erased their account: it stays for the friends.
  ownerUserId: integer('owner_user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
}, (table) => [uniqueIndex('friends_hosts_owner_unique').on(table.ownerUserId)]);

/** One character's goals boards (lib/goalBoards). Deleting the character removes the host (a trigger). */
export const goalsHosts = pgTable('goals_hosts', {
  hostId: integer('host_id').primaryKey().references((): AnyPgColumn => hosts.id, { onDelete: 'cascade' }),
  accountId: integer('account_id').notNull().references((): AnyPgColumn => accounts.id, { onDelete: 'cascade' }),
  /** Its quick-add board (lib/goals); unset until the first simple goal. */
  defaultEventId: integer('default_event_id'),
}, (table) => [uniqueIndex('goals_hosts_account_unique').on(table.accountId)]);

/**
 * Who holds authority in a clan, and how much.
 *
 * The row IS the grant: no row means no authority in that clan, whatever the person holds elsewhere.
 * One person legitimately appears here for several clans with different roles — admin of their own,
 * moderator of a friend's — which is exactly what a column on `users` could not express.
 *
 * Roles: owner > admin > treasurer > moderator > member. Treasurer and moderator are mod-tier with
 * one extra capability each; `canEditTiles` rides on top of any of them rather than being a role, so
 * "a moderator who builds boards" is a checkbox instead of a new combination.
 *
 * Two invariants keep this from being an escalation ladder, enforced in lib/clanRoles:
 *   - nobody may grant a role at or above their own
 *   - nobody may modify someone at or above their own grade
 * Without those, a moderator who can edit staff is one request away from being an admin.
 */
/**
 * Addresses a clan has given up — by moving to a new slug, or by being deleted. Never handed to
 * another clan: old links, shared Discord posts and plugins still configured with /c/<old> would
 * otherwise land on whoever claimed it next. A renamed clan's old slug keeps resolving to it
 * (clanId set); a deleted clan's stays reserved with clanId null.
 */
export const retiredClanSlugs = pgTable('retired_clan_slugs', {
  slug: text('slug').notNull(),
  // The namespace it was retired from: 'clan' (/c/) or 'creator' (/s/). A clan giving up /c/x says
  // nothing about the space at /s/x.
  kind: text('kind').notNull().default('clan'),
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'set null' }),
  retiredAt: text('retired_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (t) => [primaryKey({ columns: [t.kind, t.slug] })]);

export const clanStaff = pgTable('clan_staff', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // 'owner' | 'admin' | 'treasurer' | 'moderator' | 'member'
  role: text('role').notNull().default('member'),
  // Tile authoring as a capability, orthogonal to the tier above.
  canEditTiles: boolean('can_edit_tiles').notNull().default(false),
  // 'all' | 'assigned' — reach of that capability; 'assigned' means only boards they hold an
  // event_editors grant for.
  editorScope: text('editor_scope').notNull().default('all'),
  // 'all' = treasurer of this whole clan; 'assigned' = only boards they were named on. Beta put the
  // equivalent on `users`, which would make somebody a scoped treasurer everywhere at once — the
  // exact shape the per-clan grant exists to prevent.
  treasurerScope: text('treasurer_scope').notNull().default('all'),
  // Guide authoring (lib/guides): write this clan's guides, copy from the Anvil library, post them to
  // Discord. Another capability on top of the tier, like canEditTiles — admins hold it implicitly, and
  // a plain member may hold it too (lib/adminAccess then confines them to /admin/guides).
  canEditGuides: boolean('can_edit_guides').notNull().default(false),
  // May start a new event (POST /api/events). Counts only beside canEditTiles, so whoever makes a board can
  // build it; running it (settings, teams, sign-ups) stays with admins. Admins hold it implicitly.
  canCreateEvents: boolean('can_create_events').notNull().default(false),
  // May change any of this clan's events' settings (lib/eventSettingsAccess says which): never its money,
  // co-hosts, staff jobs, type or end. Admins hold it implicitly; one event alone is event_editors 'settings'.
  canEditSettings: boolean('can_edit_settings').notNull().default(false),
  // The owner let this admin, treasurer or moderator pay for the clan's plan (lib/planPayers): they
  // see the buy buttons and the membership they start is theirs. Only the owner sets it; it means
  // nothing on a member row or once the role drops below moderator.
  canPayPlan: boolean('can_pay_plan').notNull().default(false),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  // One grant per person per clan; a second would make "what is their role here?" ambiguous.
  uniqueIndex('clan_staff_clan_user_unique').on(table.clanId, table.userId),
  index('clan_staff_user_idx').on(table.userId),
  index('clan_staff_clan_role_idx').on(table.clanId, table.role),
]);


// ── Identity: person, account, membership ────────────────────────────────────────────────────
//
// Three levels, because OSRS has three. A PERSON owns one or more ACCOUNTS (a main and alts), and
// each account can sit on a different clan's ROSTER. `clan_members` collapsed all three into one row
// per clan, which is why the same human in two clans was two unrelated rows with nothing joining
// them — and why there could be no cross-clan profile, no "clans you play in", no guest applications.

/**
 * A person. Exists whether or not they have ever logged in.
 *
 * An unclaimed roster entry gets one of these too, so every account has an owner from the moment it
 * is seen; claiming later merges people rather than inventing one. That is what makes
 * `player_event_facts.personKey` — today a synthesized string ('u<id>' > 'm<id>' > 'n<rsn>') — a
 * real foreign key.
 */
export const players = pgTable('players', {
  id: serial('id').primaryKey(),
  // Best known name for the human: their Discord display name, else their main's RSN.
  //
  // INTERNAL ONLY. In practice this IS the Discord display name — every path that creates a person
  // from a login seeds it from there (lib/roster, lib/discord-login), and on the real data it is
  // identical to users.display_name for every row that has one. So it must never reach a public
  // page: the apex identifies a person by their primary RSN, which is a name they chose, not one
  // Discord chose for them.
  displayName: text('display_name'),
  /**
   * May the apex show that these characters belong to one person?
   *
   * Off by default. Every character is public on its own; linking says two RSNs are the same
   * human, which is the fact someone is most likely to want kept — a main and an ironman can each
   * be public without their owner wanting them connected.
   */
  linkAccountsPublicly: boolean('link_accounts_publicly').notNull().default(false),
  /**
   * Show public boards from OTHER clans on their apex home ("Open to everyone"). On by default — it
   * is how a player finds a challenge outside their own clans — and one click to turn off there.
   */
  discoverEvents: boolean('discover_events').notNull().default(true),
  // PLATFORM ban — barred everywhere. A clan barring someone is clan_bans, a different thing
  // entirely; a clan admin must be structurally unable to reach this.
  banned: boolean('banned').notNull().default(false),
  bannedAt: text('banned_at'),
  bannedReason: text('banned_reason'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
});

/**
 * An OSRS account. GLOBAL — one row per account across the whole platform, not per clan.
 *
 * This is where `rsn_normalized` and `account_hash` uniqueness finally means what it says. On
 * clan_members those constraints were global only by accident of one-clan-per-database, and had to
 * be relaxed to (clan, rsn) once several clans shared one — which is a weaker rule than the truth.
 * An RSN identifies exactly one account in the game; here it does the same.
 *
 * Hiscores state lives here rather than on the person, because Jagex tracks accounts. A person's
 * profile aggregates across theirs.
 */
export const accounts = pgTable('accounts', {
  id: serial('id').primaryKey(),
  playerId: integer('player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
  rsn: text('rsn').notNull(),
  rsnNormalized: text('rsn_normalized').notNull(),
  /** ISO time the account's records were seeded from daily history (lib/records). Null = not yet. */
  recordsBackfilledAt: text('records_backfilled_at'),
  // Jagex's stable per-account id from the client. Survives renames, which is why it outranks the
  // RSN when resolving who is playing — but it comes from a client we do not control, so it anchors
  // rather than proves.
  accountHash: text('account_hash'),
  // Which Discord user this RSN belongs to, arrived at by name-matching the guild. WEAKER than
  // users.discordId, which is a proven OAuth link — this is a cache, and the only handle there is on
  // a member who has never signed in. Readers should prefer the account's player and fall back here.
  discordId: text('discord_id'),
  // WHERE THAT STORED ID CAME FROM (drizzle/0265, lib/discordRoleSafety DiscordIdSource):
  //   'login' | 'signup' | 'plugin'  copied from a source the database can prove
  //   'admin'                         a clan admin linked the member by hand (who / when / which clan below)
  //   'name'                          a nickname match
  //   null                            unknown: stored before this was recorded
  // With a clan's nickname matching off, role sync trusts a stored id only when it is 'admin' AND
  // was made by that same clan. Every writer of discordId sets this (lib/discordLink).
  discordIdSource: text('discord_id_source'),
  discordIdLinkedByUserId: integer('discord_id_linked_by_user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
  discordIdLinkedAt: text('discord_id_linked_at'),
  // A character is one row for every clan that seats it, so a hand link names the clan that made it
  // and is trusted there only: one clan's admin must not decide who earns roles in another's server.
  discordIdLinkedClanId: integer('discord_id_linked_clan_id').references((): AnyPgColumn => hosts.id, { onDelete: 'set null' }),
  // 'active' | 'unranked' | 'banned' | 'archived' — drives whether the hiscores sweep polls it.
  // Jagex-side health, not a clan's opinion: 'banned' here means Jagex banned the account. Being
  // barred from a clan is a property of that clan's membership, and lives there.
  status: text('status').notNull().default('active'),
  statusLastChecked: text('status_last_checked'),
  // When a character that had hiscores numbers stopped being found there (lib/offHiscores).
  offHiscoresAt: text('off_hiscores_at'),
  // JSON array of historical RSNs, appended whenever a rename is detected.
  previousRsns: text('previous_rsns'),
  // The person's "main" among their accounts.
  isPrimary: integer('is_primary').default(0).notNull(),
  // This character's Supporter name look (lib/supporterStyle). NULL inherits the owning login's
  // legacy/default style; one stop is static, 2–4 are a Patron gradient.
  supporterStyle: text('supporter_style'),

  // ── Proof of ownership ───────────────────────────────────────────────────────────────────
  // Global, because it is a fact about the account and not about any clan: proving ownership once
  // proves it everywhere, and nobody should have to re-prove the same RSN per clan.
  verifiedAt: text('verified_at'),
  verificationMethod: text('verification_method'), // 'plugin' | 'stat_delta' | 'manual'
  verifiedByUserId: integer('verified_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  // On the watchlist: matched by a signal weak enough to be coincidence, awaiting a mod's confirm.
  provisional: integer('provisional').default(0).notNull(),
  // Left behind by "Delete me" (lib/erasePerson): no public page while it stays unclaimed
  // (lib/erasedCharacters). Its clans keep the name on their records.
  erasedAt: text('erased_at'),
  claimedAt: text('claimed_at'),
  // Unused: hiscores are public, so nobody is left out of reading them. Drop it in a later migration.
  hiscoresOptOutAt: text('hiscores_opt_out_at'),
  // When somebody first looked this name up while it was not on Anvil (lib/trackedNames): the sweep
  // reads it from then on, with or without a clan.
  trackedAt: text('tracked_at'),

  // ── Game mode ────────────────────────────────────────────────────────────────────────────
  // 'normal' | 'ironman' | 'hardcore' | 'ultimate' | 'group' | 'hardcore_group' | 'unranked_group'.
  // Reported by the plugin from the in-game ironman varbit (lib/accountType) — the hiscores cannot
  // tell the group modes apart. NOT max-merged like progress: a mode goes down (de-ironing, a
  // hardcore death), so the latest report wins. Null until a plugin has said.
  accountType: text('account_type'),
  accountTypeAt: text('account_type_at'),
  /**
   * When Forge last walked the hiscores mode tables for this account (lib/forgeFetchQueue). Set even
   * when the walk settles on "regular or group — can't tell", which leaves accountType null.
   */
  accountTypeProbedAt: text('account_type_probed_at'),
  /**
   * When the plugin first reported this character from a Hardcore World; null while it plays the main
   * game (lib/hardcoreHome). Beside accountType and not a value of it: these are regular accounts, and
   * hours, roles and recruiting all read accountType as an ironman mode.
   */
  hardcoreWorldsAt: text('hardcore_worlds_at'),

  // ── Hiscores state ───────────────────────────────────────────────────────────────────────
  // Here rather than on the roster seat because Jagex tracks accounts, not memberships. One row per
  // account is what lets the sweep poll a person in three clans ONCE instead of three times — the
  // poll budget is the scarce resource, so this is the whole reason the split is worth doing.
  liveStats: text('live_stats'),
  liveStatsAt: text('live_stats_at'), // last push timestamp (staleness / observability)
  liveStatKeyTimes: text('live_stat_key_times'),
  // bigint, not integer: a maxed account carries ~4.6 BILLION total XP and int4 tops out at
  // 2,147,483,647. The driver rejects the value while encoding, so the whole write fails rather
  // than truncating — which for the sweep means the account is retried and fails forever, on
  // precisely the accounts belonging to a clan's best players. `mode: 'number'` keeps it a JS
  // number (4.6e9 is far inside Number.MAX_SAFE_INTEGER), so nothing downstream has to change.
  statsOverallXp: bigint('stats_overall_xp', { mode: 'number' }), // last observed total XP — the change detector
  statsMissStreak: integer('stats_miss_streak').notNull().default(0),
  statsNextDueAt: text('stats_next_due_at'),   // null = due now
  // When the sweep last asked the hiscores about this account. Lets a plugin-pushing account be
  // reconciled every ~6h instead of every tick (lib/pollLadder sweepDue), and polled once as soon as
  // its pushes stop — logout, mobile play, a client that died mid-race.
  statsPolledAt: text('stats_polled_at'),
  // When the sweep last saw this account's hiscores MOVE (any XP or kill count), ISO. "Last played"
  // for someone the plugin never hears from — mobile, another client, the plugin off. 0290.
  statsChangedAt: text('stats_changed_at'),
  // When the sweep last saw gains the plugin had NOT already pushed (lib/liveHistory overlay): play
  // away from the plugin. Beside liveStatsAt it tells "stopped using the plugin" from "plays on
  // mobile too" (lib/pluginDropoff). 0290.
  unseenPlayAt: text('unseen_play_at'),
  // The compact activity map derived from the last snapshot — a few hundred bytes, read by the member
  // directory. The snapshot ITSELF is not here: see accountStatSnapshots.
  statsActivities: text('stats_activities'),

  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('accounts_rsn_normalized_unique').on(table.rsnNormalized),
  uniqueIndex('accounts_account_hash_unique').on(table.accountHash),
  index('accounts_player_idx').on(table.playerId),
  // NOT `stats_next_due_at`, deliberately (drizzle/0087). The sweep writes that column on every poll,
  // and an update to an INDEXED column can never be HOT — so indexing it made each poll insert an
  // entry into all six of this table's indexes, on the widest row in the database. Nothing needed it
  // indexed: the sweep loads its candidates by seat and decides due-ness in JS (api/cron/stats), and
  // the only query the old index served filters on `status` alone.
  index('accounts_status_idx').on(table.status),
  check('accounts_discord_id_source_check', sql`${table.discordIdSource} IS NULL OR ${table.discordIdSource} IN ('admin', 'name', 'login', 'signup', 'plugin')`),
]);

/**
 * The last hiscores snapshot we fetched for an account — the whole page, as JSON.
 *
 * ITS OWN TABLE BECAUSE OF ITS SIZE AND WHO REWRITES IT. At ~1.6 KB it was three quarters of the
 * `accounts` row, and the sweep updates that row every time it polls somebody — the miss streak and
 * the next-due stamp move whether or not the member gained anything. Postgres rewrites the whole
 * tuple for any update, so a blob almost nothing reads was being copied on every poll of every
 * account. Split out, the sweep's bookkeeping rewrites ~500 bytes and this is touched only when the
 * snapshot actually changed (drizzle/0088).
 *
 * One row per account, created on first sighting. The `clan_roster` view LEFT JOINs it and still
 * exposes `stats_last_snapshot`, so every reader that goes through the roster is unaffected.
 */
export const accountStatSnapshots = pgTable('account_stat_snapshots', {
  accountId: integer('account_id')
    .primaryKey()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  /** JSON: `{ skills: {...}, bosses: {...} }` — the shape lib/hiscores returns. */
  snapshot: text('snapshot'),
});

/**
 * An in-game OSRS clan, as the characters in it describe it — whether or not that clan uses Anvil.
 *
 * A "ghost" clan: nobody created it, nobody owns it, and it grants nothing. It exists because a
 * player's plugin said "I'm in Iron Foundry, rank Dragonstone", the way a profile page shows a
 * player's clan. Built member by member from each player's OWN row (lib/gameClans) — never from a
 * roster push, so it only ever holds what Anvil users said about themselves.
 *
 * NOT MEMBERSHIP. Seats, staff and access come from clan_roster / clan_staff and nothing here moves
 * them (see roster-membership rules in lib/homeClan). A ghost clan that matches a verified
 * `clan_details.in_game_name` is that Anvil clan — resolved at read time on the name key rather than stored,
 * so a verification, a release or a rename can never leave a stale link behind.
 */
export const gameClans = pgTable('game_clans', {
  id: serial('id').primaryKey(),
  /** lib/gameClans gameClanKey: lowercased, trimmed, whitespace collapsed. The identity. */
  nameKey: text('name_key').notNull(),
  /** As the game last spelled it. */
  name: text('name').notNull(),
  firstSeenAt: text('first_seen_at').notNull(),
  lastSeenAt: text('last_seen_at').notNull(),
}, (table) => [
  uniqueIndex('game_clans_name_key_unique').on(table.nameKey),
]);

/**
 * Which in-game clan a character is in, as its own plugin last reported. One row per account.
 *
 * `gameClanId` NULL means the plugin looked and saw no clan — kept as a row rather than deleted so
 * the owner's `hidden` choice survives leaving and joining clans.
 */
export const accountGameClans = pgTable('account_game_clans', {
  accountId: integer('account_id')
    .primaryKey()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  gameClanId: integer('game_clan_id').references(() => gameClans.id, { onDelete: 'set null' }),
  /** The game's numeric ClanRank (-1 guest … 126 owner, 127 Jagex mod). */
  rank: integer('rank'),
  /** The clan's own name for that rank ("Dragonstone", "Recruit") — what players recognise. */
  title: text('title'),
  /** When the game says they joined (ClanMember.getJoinDate), as YYYY-MM-DD. */
  joinedOn: text('joined_on'),
  /** Last time the plugin confirmed this. Throttled to once a day when nothing changed. */
  observedAt: text('observed_at').notNull(),
}, (table) => [
  index('account_game_clans_clan_idx').on(table.gameClanId),
]);

/**
 * An account's place on a clan's roster. The JOIN that makes someone a member of somewhere.
 *
 * MEMBERSHIP IS GRANTED, NEVER ASSUMED. Logging in makes a person a user of the platform and nothing
 * more; no row here appears because someone signed in. A row is written by exactly three things:
 * the in-game roster sync seeing the RSN, an admin adding them, or an approved guest application.
 *
 * `kind` carries that distinction structurally instead of leaving it to a flag:
 *   member — on the clan's in-game roster. Only the roster sync or an admin may set this.
 *   guest  — allowed to take part without being in the clan in game. What a cross-clan event, or a
 *            friend playing one bingo, actually is.
 *   event  — a viewer who joined ONE streamed event (a creator space's, or a clan's with Streaming
 *            on). Opens that event (`eventId`) and nothing else; never on the roster, the guest list
 *            or the member count. Closes when the event ends; the row stays as the record.
 *
 * Per ACCOUNT rather than per person, because an in-game roster lists RSNs: a main and an alt both
 * in the clan are two roster rows, which is what the clan itself sees.
 */
export const clanMemberships = pgTable('clan_memberships', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  // 'member' | 'guest' | 'event' — see above. Never inferred from activity.
  kind: text('kind').notNull().default('guest'),
  // In-game clan rank title, as the roster reported it.
  rank: text('rank'),
  // How this row came to exist, so "why is this person here?" is answerable: 'roster' | 'admin' |
  // 'application'. Deliberately not free-form.
  source: text('source').notNull().default('roster'),
  joinedAt: text('joined_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  // Soft-left: the roster stopped listing them. Kept so their history in this clan survives.
  leftAt: text('left_at'),
  // Bumped on each roster sync that lists this RSN. Per seat: presence on THIS clan's roster.
  lastSeenInClan: text('last_seen_in_clan'),
  // When the account joined the clan IN GAME ('YYYY-MM-DD'), from the roster sync's join dates
  // (lib/clanJoinDate). Distinct from joinedAt, which is when Anvil first saw the seat.
  ingameJoinedOn: text('ingame_joined_on'),
  // This clan's private note about this seat.
  notes: text('notes'),
  // A clan role waiting on a mod's approval before it applies: 'admin' | 'moderator' | null.
  pendingRole: text('pending_role'),
  // An EVENT seat's one event (kind = 'event', lib/eventPlayers): the only event it opens. Null on
  // member and guest seats. SET NULL if the event is deleted, which leaves a closed record behind.
  eventId: integer('event_id').references((): AnyPgColumn => events.id, { onDelete: 'set null' }),
}, (table) => [
  // One member/guest seat per account per clan. Event seats are one per account per EVENT (below), so
  // a viewer in two of a streamer's events holds two seats and neither opens the other.
  uniqueIndex('clan_memberships_clan_account_unique').on(table.clanId, table.accountId).where(sql`kind <> 'event'`),
  uniqueIndex('clan_memberships_event_seat_unique').on(table.clanId, table.accountId, table.eventId).where(sql`kind = 'event'`),
  index('clan_memberships_event_idx').on(table.eventId).where(sql`event_id is not null`),
  // One MEMBER seat per account, across every clan: OSRS lets an account be in exactly one clan, so
  // the site should not be able to say otherwise. Guest seats stay unlimited — guesting is not
  // membership. Partial on kind+left_at, so departures and guests do not collide.
  uniqueIndex('clan_memberships_one_member_seat')
    .on(table.accountId)
    .where(sql`kind = 'member' and left_at is null`),
  index('clan_memberships_clan_kind_idx').on(table.clanId, table.kind),
  index('clan_memberships_account_idx').on(table.accountId),
]);

export const events = pgTable('events', {
  id: serial('id').primaryKey(),
  // The clan that owns this row. Added by the multi-clan conversion; every query on this table
  // must be scoped by it.
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  // Who may SEE this event, and who may ENTER it. Two questions because they are two questions: a
  // public board with approval entry is the ordinary cross-clan case — anyone can look, the host
  // decides who plays.
  //   clan    — this clan's, as every event was until now (default)
  //   invited — only invited clans and people; the clan-versus-clan primitive
  //   public  — anybody may look
  visibility: text('visibility').notNull().default('clan'),
  //   open     — sign up and you are in (default, and what every existing event does)
  //   approval — the host says yes first
  entry: text('entry').notNull().default('open'),
  // Creator spaces only (lib/entryGates): who may join, as JSON `{"anyOf":[…]}` — the host's Twitch
  // followers/subscribers, a role in their Discord server, its boosters. Null = anyone.
  entryGates: text('entry_gates'),
  // A STREAMING clan's event (hosts.streaming): may viewers join it, as event players past
  // `entryGates`? False = members only (the default, and every clan event before 0205). Ignored on a
  // clan without Streaming, and on a creator space (whose events are always for viewers).
  openToViewers: boolean('open_to_viewers').notNull().default(false),
  // The in-game chat feed for everyone on this board (lib/chatFeed): every team's notable drops and
  // tile completions in each participant's RuneLite chat. Off by default — it shows each team what the
  // others are getting, so it is the host's call. Never on for another team while standings are hidden.
  chatFeed: boolean('chat_feed').notNull().default(false),
  // The event chat in the plugin's Feed tab (lib/eventChat): one private channel for this board's
  // participants. On by default for boards made since 0323 (boards before it kept what they had);
  // the host turns it off on Settings › Chat, and `chatPaused` makes it read-only at once (a spam wave,
  // a raid). Staff can switch every event chat off (platform setting event_chat_enabled). A practice
  // board is made with it off (lib/practice).
  chatEnabled: boolean('chat_enabled').notNull().default(true),
  chatPaused: boolean('chat_paused').notNull().default(false),
  // Advertise this board on the apex home's "Open to everyone" feed. SEPARATE from visibility: a
  // public board is readable by link; this is the host also asking for strangers to be pointed at
  // it. Only honoured while the board is public and its clan is listed (lib/apexHome). Off by default.
  advertised: boolean('advertised').notNull().default(false),
  // A FRIENDS event's invite link (lib/friendEvents, /f/<token>): unguessable, the only way in. Null
  // on every other event. Pressing it records an event_invites row for the person, which is what
  // lets them see and enter an `invited` event — nothing else about access is new.
  inviteToken: text('invite_token'),
  // HOW TEAMS FORM, when more than one clan is on the board.
  //   'draft'    — one pool of everybody from every invited clan, captains pick across them. The
  //                only shape that existed before, and the right one for a social cross-clan event.
  //   'per_clan' — each invited clan is one team. No draft: your seat decides your team, which is
  //                what a rivalry means. See teams.clanId.
  teamFormation: text('team_formation').notNull().default('draft'),
  // WHERE A NEW SIGN-UP LANDS (lib/teamPlacement), on a board that is not per_clan:
  //   'draft' — the pool, for the host or captains to place (the column default, and what every
  //             event made before 0188 keeps)
  //   'auto'  — auto-balance onto the team with the fewest players (what POST /api/events defaults to)
  //   'pick'  — the player chooses one of the host's teams on the sign-up form
  //   'solo'  — every player is their own team
  teamPlacement: text('team_placement').notNull().default('draft'),
  // Auto-balance: how many teams to spread players across (made on demand). Null = the teams the
  // host built, or lib/teamPlacement's default when there are none.
  teamCount: integer('team_count'),
  // Players pick: the most players one team may take. Null = no limit.
  teamCap: integer('team_cap'),
  // Classic grid: the ROW count (and the column count too while board_cols is null). Other formats:
  // the tile count. See lib/gridDims.
  boardSize: integer('board_size').notNull(),
  // Classic grid columns (0349). Null = square (cols = board_size). Read it through lib/gridDims.
  boardCols: integer('board_cols'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  draftStatus: text('draft_status').default('none').notNull(),
  draftOrder: text('draft_order'),
  startDate: text('start_date'),
  endDate: text('end_date'),
  startNotified: integer('start_notified').default(0),
  endNotified: integer('end_notified').default(0),
  /** When every player had a hiscores read after the end and its stat tiles were credited (lib/statsSweep):
   *  the end post waits for it, or for 2 hours past the end (lib/eventLifecycle). */
  finalReadsAt: text('final_reads_at'),
  /** When the players' plugin readings were captured as at the end (event_participants.end_live). */
  endLiveAt: text('end_live_at'),
  // Set once when the "start held" warning is posted (scheduled start reached while the event
  // wasn't startable — draft mid-way / no teams assigned; see lib/eventReadiness). The lifecycle
  // cron keeps nudging startDate forward while blocked, but warns exactly once. Cleared whenever
  // an admin edits startDate so a rescheduled start can warn again.
  startHoldNotified: integer('start_hold_notified').default(0),
  /** A start waiting on everyone's starting stats: when it was first due (lib/eventLifecycle). Null when not held. */
  startLinesHeldFrom: text('start_lines_held_from'),
  // Latch for the one-off "halfway report" post (awards so far), so concurrent ticks post it once.
  halfwayNotified: boolean('halfway_notified').notNull().default(false),
  // Set once when the draft-complete roster is posted to Discord, so the pick auto-complete
  // and the manual "End draft" action can't both fire the same embed (idempotency). Cleared
  // by a draft reset. `resend-roster` intentionally bypasses it.
  draftNotified: integer('draft_notified').default(0),
  // Set once when the "Draft started" embed is posted to Discord (draft `start` action), so a
  // retried request or a start-from-paused can't double-post it. Cleared by a draft reset.
  draftStartNotified: integer('draft_start_notified').default(0),
  forceEndedAt: text('force_ended_at'),
  /**
   * When this event's proof images were deleted under the 90-day retention (lib/eventMediaRetention).
   * Everything else about the event is kept; the image URLs now point at /proof-expired.svg.
   */
  mediaPurgedAt: text('media_purged_at'),
  /** When the owner and admins were first reminded the images will be deleted (lib/eventMediaNotice). */
  mediaPurgeNoticeAt: text('media_purge_notice_at'),
  /** When the last reminder went out, a few days before. */
  mediaPurgeFinalNoticeAt: text('media_purge_final_notice_at'),
  originalEndDate: text('original_end_date'),
  // Sign-up flow. signupFee is in gp; null = free event. Deadlines are ISO UTC strings;
  // null = signups open as soon as the event exists / no captain-selection cutoff.
  signupFee: bigint('signup_fee', { mode: 'number' }),
  // What a GUEST pays instead — an entrant with no member seat in the host or an accepted co-host
  // clan (lib/entryFee). Null = guests pay signupFee like everyone else.
  guestSignupFee: bigint('guest_signup_fee', { mode: 'number' }),
  // Host-added bonus to the prize pool, in gp; null = nothing added. The displayed
  // total pool is this plus signupFee × (count of approved signups) — see lib/prizePool.ts.
  addedPrizePool: bigint('added_prize_pool', { mode: 'number' }),
  signupOpensAt: text('signup_opens_at'),
  signupDeadline: text('signup_deadline'),
  // Off = no public sign-up form; staff add players (by hand, Add them all, or autoEnroll). 0259.
  signupsEnabled: boolean('signups_enabled').notNull().default(true),
  // "Straight in": a sign-up is approved as it is made, no staff OK (as an invite link does). 0344.
  signupsAutoApprove: boolean('signups_auto_approve').notNull().default(false),
  // "Keep adding new plugin members": autoEnrollActivePluginMembers' placement, re-run by the cron
  // until the event starts (lib/enroll autoEnrollTick). Null = off. 0259.
  autoEnroll: text('auto_enroll'),
  // The host's "also after the event starts" for the above: the cron keeps adding until the END. 0261.
  autoEnrollLate: boolean('auto_enroll_late').notNull().default(false),
  // Grace cutoff for paying the fee. While unpassed, players may keep editing their
  // sign-up answers (and pay) even after signupDeadline / event start. Null = no grace;
  // editing then follows the normal sign-up window. See lib/signup.ts signupEditState.
  paymentDeadline: text('payment_deadline'),
  captainSelectionDeadline: text('captain_selection_deadline'),
  // Scoring mode. 'tiles' (default, classic) = a team's score is the count of
  // completed required tiles. 'points' (Leagues/Grid-Master style) = each tile
  // carries a `points` weight and a team's score is the sum of those weights for
  // the tiles it has completed. Completion mechanics are identical in both modes;
  // only how standings are tallied/displayed differs.
  scoringMode: text('scoring_mode').default('tiles').notNull(),
  // Board layout / event format, orthogonal to scoringMode:
  //   'bingo'    = a square N×N grid of tiles (classic) — or the Leagues-style points
  //                accordion when scoringMode='points'.
  //   'tilerace' = an ordered linear track; teams race along the tile sequence and the
  //                furthest-reached tile is each team's position.
  // The RuneLite plugin's Anvil clog tab branches its in-game view on this column.
  format: text('format').default('bingo').notNull(),
  // Discord team-channel provisioning (bot-driven, see lib/discord-teams.ts). The
  // category channel that holds every team's locked text + voice channels for this
  // event. Null = not yet provisioned. Cleared on teardown.
  discordCategoryId: text('discord_category_id'),
  // WHERE THIS EVENT'S DISCORD LIVES (lib/eventDiscord). 'own' = the host's bound server, via
  // lib/discord-teams as before. 'joint' = a separate event server holding one role per team plus
  // shared text/voice, with each clan's private planning channels in that clan's OWN server.
  // 'single' = one server (new or either clan's) holds roles, shared channels AND per-team planning.
  // joint/single are only offered on co-hosted events.
  discordLayout: text('discord_layout').notNull().default('own'),
  // The event server for joint/single, and the clan whose bot drives it (its admin proved Manage
  // Server there). Shared category + channels are recorded here; per-team ones in teamDiscordResources.
  eventGuildId: text('event_guild_id'),
  eventGuildClanId: integer('event_guild_clan_id').references(() => hosts.id, { onDelete: 'set null' }),
  eventGuildCategoryId: text('event_guild_category_id'),
  eventGuildTextChannelId: text('event_guild_text_channel_id'),
  eventGuildVoiceChannelId: text('event_guild_voice_channel_id'),
  // JSON (lib/eventDiscordExisting Kept): which of the ids above, and team roles, were in the server
  // before Anvil, so are never renamed or deleted; and what Anvil let the teams into there.
  eventGuildKept: text('event_guild_kept'),
  // The event's own picture (lib/eventImage). iconUrl is square — cards, the header, Discord — and
  // falls back to the host clan's logo, then the generated crest. bannerUrl is wide — the top of the
  // event page and its link preview. Both are our own uploaded media; null = not set.
  iconUrl: text('icon_url'),
  bannerUrl: text('banner_url'),
  // Which part of the banner shows when the frame crops it: the vertical focus, 0 (top) – 100
  // (bottom). NULL = centred. Only matters for uploads that aren't 3:1.
  bannerPosition: integer('banner_position'),
  // Member-facing tile visibility. 0 = tiles are hidden from non-staff: the web board
  // renders a "tiles not revealed yet" placeholder and the plugin returns empty tile
  // lists. 1 = revealed to everyone. Admin-only toggle on the event Overview tab. New
  // events start hidden so tiles can be authored privately; staff (admin/treasurer/
  // moderator) always see the board regardless. Existing events were backfilled to 1
  // so their current (visible) behavior is preserved.
  tilesRevealed: integer('tiles_revealed').default(0).notNull(),
  // Optional whole-board reveal before the event starts. The minute lifecycle tick flips
  // `tilesRevealed` when this instant arrives; null keeps the normal fallback where both the
  // scheduled-start path and Start Now reveal/arm the board at the start moment. This is the
  // master visibility gate only — staggered reveal policies and mission tiles still retain their
  // per-tile gates after the board is armed.
  tilesRevealAt: text('tiles_reveal_at'),
  // Tile race timed easing (events.rules.raceEase, lib/raceEase): the last easing tick whose "this
  // step just got easier" post went out, so the minute tick announces each one once. 0 = none yet.
  raceEaseTick: integer('race_ease_tick').default(0).notNull(),
  // Multi-account enrollment (all of a person's picked accounts land on ONE team). Set at create.
  //   maxAccountsPerPerson — how many of their linked accounts a person may enter for THIS event.
  //     1 (default) = classic one-account-per-person; existing events keep exactly that behaviour.
  //   accountSlotMode — how a person's N accounts count for team size, board balance AND the MVP
  //     rollup: 'per-person' (N accounts = 1 slot; MVP aggregates the person) or 'per-account'
  //     (N accounts = N slots; MVP lists each account). Moot while maxAccountsPerPerson = 1.
  //   feeMode — 'per-person' (one fee per person) or 'per-account' (a fee per entered account).
  // Scoring is unaffected: each account is its own `players` row, so drop/kill/stat tiles already
  // credit the team per account (team stat tiles sum; individual-mode tiles take the best account).
  maxAccountsPerPerson: integer('max_accounts_per_person').default(1).notNull(),
  accountSlotMode: text('account_slot_mode').default('per-person').notNull(),
  feeMode: text('fee_mode').default('per-person').notNull(),
  // Co-hosted events: who holds the money. 'host-holds' (default, and every single-clan event) = the
  // host collects all fees and pays all winners; 'each-settles' = each clan collects its own members'
  // fees and pays its own; 'clans-collect-host-pays' = clans collect and remit to the host pot, host
  // pays winners. See lib/coHost + lib/prizePool.
  cashPolicy: text('cash_policy').default('host-holds').notNull(),
  // Set when the payout summary (winners + amounts) is posted to the bingo Discord webhook.
  // Guards the auto-announce (fired once every payout is marked paid) from double-posting; the
  // manual "Announce" button re-stamps it. Null = not yet announced. See lib/discord notifyPayout.
  payoutsAnnouncedAt: text('payouts_announced_at'),
  // The prize-per-placement structure, as a JSON array of gp amounts indexed by place
  // (`[firstPlaceGp, secondPlaceGp, …]`). Set on the Payouts tab independently of generating the
  // per-player payout rows, shown on the public event page, and used as the reward per place when
  // payouts are generated (manually or auto-generated at event end). Null = not configured yet.
  placementPrizes: text('placement_prizes'),
  // The same structure as a SHARE of the pool: JSON array of percentages by place. When set it
  // wins over the fixed amounts above, and every advertised prize is derived from the live pool —
  // so a board whose pool grows with each approved entry advertises prizes that grow with it,
  // instead of a number frozen at whatever the pool was the day the host typed it in.
  placementSplitPct: text('placement_split_pct'),
  // Optional per-event game rules as JSON (see lib/eventRules.ts EventRules). Adds a third axis on
  // top of (format, scoringMode): HOW tiles become playable and how points are awarded —
  //   revealPolicy: 'all' (default; every tile visible once tilesRevealed flips) | 'scheduled'
  //     (per-tile revealAt times) | 'interval' (a timed random/sequential draw) | 'bounty'
  //     (exactly one open tile; first completion closes it and draws the next),
  //   plus firstBonus / decay / lockout scoring modifiers.
  // NULL = classic behaviour everywhere; parseEventRules(null) returns the defaults.
  rules: text('rules'),
  // The board's own rules, in the host's words (markdown). Blank → the host clan's house rules
  // (settings.board_rules). Distinct from `rules` above, which is game CONFIGURATION, not prose. Read
  // through lib/eventRulebook so every surface — the event page, /bingo rules in any clan on the
  // board, the rules post — shows the same text.
  rulebook: text('rulebook'),
  // Optional host-edited body for the FIRST Discord rules embed. Null keeps the live message
  // generated from this event's mechanics; a value freezes the prefilled draft the host edited.
  // The separate `rulebook` above remains the house-rules/addendum embed.
  rulesMessage: text('rules_message'),
  // Discord webhook messages are editable when addressed through the webhook that created them.
  // One shared event fans out to several clans, so retain one message snowflake per clan id. If a
  // destination webhook changes, editing returns 404 and the post flow replaces this id safely.
  rulesMessageIds: jsonb('rules_message_ids').$type<Record<string, string>>().notNull().default({}),
  // This event's Discord choices on top of the clan's defaults: per-post on/off/ping, its own
  // channel, a pause, what co-hosts may show, team-channel and role timing. Empty = follow the clan.
  // Read and written through lib/discordPostPolicy parseEventDiscordPrefs.
  discordPrefs: jsonb('discord_prefs').$type<Record<string, unknown>>().notNull().default({}),
  // How far the end-of-event Discord cleanup (lib/eventDiscordCleanup) has got, so each step runs
  // once: null = nothing yet · 'roles' = player role taken back · 'all' = team channels and roles gone.
  discordCleanup: text('discord_cleanup'),
  // Post-finish edit lock override. Finished events (past endDate / force-ended) refuse every
  // event-content mutation (teams, players, draft, tiles, completions, submissions — see
  // lib/eventLock.ts). Setting this ISO stamp re-opens editing for corrections; clearing it locks
  // again. NULL = locked once finished (the default for every event).
  editUnlockedAt: text('edit_unlocked_at'),
  // STARTING SHOT (lib/startProof) — drawn exactly once, inside the start transaction, when
  // `rules.startProof` is set. `startProofLocation` is where everyone must be standing for their
  // proof screenshot; `startProofDrawnAt` is both the "the draw has happened" latch and the salt
  // every per-player keyword is HMAC'd over — so no keyword exists, for anyone, until start.
  // NULL/NULL on every event that doesn't require a starting shot.
  startProofLocation: text('start_proof_location'),
  startProofDrawnAt: text('start_proof_drawn_at'),
  // The drawn spot as game coordinates, frozen at the draw so a later edit to the location pool
  // can't move the goalposts under shots already filed. NULL when the drawn entry was label-only
  // (a place nobody pinned on the map) — then position simply isn't checked.
  startProofX: integer('start_proof_x'),
  startProofY: integer('start_proof_y'),
  startProofRadius: integer('start_proof_radius'),
  // The Anvil board library entry this event was started from (lib/libraryBoards), if any. Lets the
  // host offer their changes back as a suggestion on an Anvil board, and counts how often a board is
  // used. Never followed: an event's tiles are its own from the moment it's created.
  libraryBoardId: integer('library_board_id').references((): AnyPgColumn => libraryBoards.id, { onDelete: 'set null' }),
  // A PRACTICE BOARD (lib/practice, migration 0282): a short test board a clan admin runs on real
  // characters to watch tiles, popups and posts work before a real event. It counts for nothing:
  // no listing, feed, points, recap, award or clan channel may ever take it (lib/practiceScope
  // notPractice is the filter). Its own settings — the test webhook — live in practice_boards.
  practice: boolean('practice').notNull().default(false),
  // WHO RUNS THIS BOARD (lib/boardOwner, migration 0381). Whoever made it, unless handed over; null on
  // older boards, where the clan's owner stands in. The clan's owner can always take a board over.
  ownerUserId: integer('owner_user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
  // The fairness switch: only the board's owner, the clan's owner and the people named on this board
  // run it. Other staff (who may be playing) get the member's view: no Manage, no Edit, no hidden tiles.
  ownerOnly: boolean('owner_only').notNull().default(false),
  // A goals board shown on Anvil (lib/goalListing, migration 0414): who turned it on; null = by link only.
  goalListedBy: integer('goal_listed_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
}, (table) => [
  // The public events directory (lib/eventsDirectoryDb, migration 0201): partial, advertised rows only.
  index('events_advertised_start_idx').on(table.startDate).where(sql`${table.advertised} = true`),
  uniqueIndex('events_invite_token_unique').on(table.inviteToken).where(sql`invite_token is not null`),
  index('events_practice_clan_idx').on(table.clanId).where(sql`practice = true`),
]);

/**
 * A practice board's own settings (lib/practice, migration 0282). Its own table rather than columns on
 * `events` for the overlay key's reason: whole event rows are read and handed on, and the test webhook
 * URL must ride along into none of those answers.
 */
export const practiceBoards = pgTable('practice_boards', {
  eventId: integer('event_id').primaryKey().references(() => events.id, { onDelete: 'cascade' }),
  // The clan it runs in — always the event's own clan; kept so every read can be clan-scoped.
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  // The board its tiles were copied from, when they were. Shown, never followed.
  sourceEventId: integer('source_event_id').references((): AnyPgColumn => events.id, { onDelete: 'set null' }),
  // The ONLY Discord destination this board ever has. Null = no posts at all.
  webhookUrl: text('webhook_url'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('practice_boards_clan_idx').on(t.clanId),
]);

/**
 * STREAM OVERLAY (lib/overlay, migration 0193): the unguessable key in an event's OBS overlay URL.
 *
 * Its own table, not a column on `events`, ON PURPOSE: plenty of code reads whole event rows and
 * hands them on (`select().from(events)` → JSON), and a key living on that row would ride along into
 * every one of those answers. Here it is only ever read by the overlay routes. No row = no overlay
 * link; "Reset link" replaces the key, which kills every URL made from the old one.
 */
export const eventOverlays = pgTable('event_overlays', {
  eventId: integer('event_id').primaryKey().references(() => events.id, { onDelete: 'cascade' }),
  key: text('key').notNull().unique('event_overlays_key_unique'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const tiles = pgTable('tiles', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  label: text('label').notNull(),
  icon: text('icon'),
  description: text('description'),
  tileType: text('tile_type').default('standard').notNull(),
  requiredAmount: integer('required_amount'),
  trackedStat: text('tracked_stat'),
  statType: text('stat_type'),
  statGoal: integer('stat_goal'),
  // What `statGoal` is measured against.
  //   'gain'      (default) — progress made DURING the event: current − baseline. Every stat tile
  //               worked this way before milestones existed, so the default keeps them identical.
  //   'milestone' — a LIFETIME total reached during the event: complete when the member's baseline
  //               was below the goal AND their absolute total is now at or above it. That gate is
  //               what makes "get your first Quiver" expressible — a member who already had one has
  //               baseline >= goal and can never complete it, while a teammate who hasn't still can.
  //               Always evaluated PER MEMBER whatever `trackingMode` says: summing lifetime totals
  //               across a team is meaningless (0 + 5 + 200 clears a goal of 1 for the wrong
  //               reason). See lib/statTracking.milestoneState.
  statBasis: text('stat_basis').default('gain').notNull(),
  // 'team' (default) = every member's progress sums toward the goal; 'individual' ('solo' is the
  // legacy spelling of the same thing) = ONE member has to reach it alone. Honoured for hiscores
  // stat tiles (lib/statTracking) and for submission-backed count tiles (lib/countProgress), which
  // then measure the best single member rather than the team sum. Only the kinds whose editor shows
  // the Team/Solo control ever store anything but 'team'.
  trackingMode: text('tracking_mode').default('team').notNull(),
  optional: integer('optional').default(0),
  // Hand-marked "lottery ticket" tile — a pure-RNG jackpot the host wants celebrated on its own (the
  // recap's Lottery Winner award). Set by an admin, never inferred: the balance engine's computed
  // lottery class leans on drop-rate data that is shaky for raids and slayer-shared drops.
  lottery: boolean('lottery').notNull().default(false),
  // Admin kill-switch for a single tile's automatic crediting. When set (1), the site stops
  // auto-completing this tile: the hiscores stats cron, the plugin-pushed stat route, and the
  // submission threshold check all skip it — a captain/admin completes it manually instead.
  // For when a tile's auto-tracking is broken/unreliable. Unlike the tile KIND, this stays
  // editable mid-event so a live board can be fixed without a plugin release. Submissions and
  // hiscores polling still happen (evidence keeps flowing); only the auto-credit is suppressed.
  autoTrackDisabled: integer('auto_track_disabled').default(0).notNull(),
  trackedItemIds: text('tracked_item_ids'), // JSON array of OSRS item IDs for RuneLite plugin, e.g. '[13576]'
  // JSON array of per-item requirements, e.g. [{"itemId":25859,"name":"Enhanced weapon seed","requiredAmount":1}].
  // A row may carry `group` (set name) and `groupRequire` (how many distinct items in that set count
  // as satisfying it; absent = all of them) — see lib/collectionSets for what the two mean together.
  itemRequirements: text('item_requirements'),
  // How a collection tile's groups combine (lib/collectionSets). NULL/'any' = the OR-ed reading every
  // pre-existing collection has: satisfy ONE set. 'all' = AND-ed, every set must be satisfied — which
  // with groupRequire=1 per set is "one of many from EACH source" (a unique from each DT2 boss).
  groupMode: text('group_mode'),
  // Collection tiles in 'any' mode: how many sets the tile needs (NULL = 1, the historical "one set").
  // Sets are counted across groups and a group can count more than once — 2 is "Ahrim's + Dharok's,
  // or Ahrim's twice" — but pieces never mix between sets (lib/collectionSets setTimes).
  setsRequired: integer('sets_required'),
  // Plain drop pools: how drops count toward requiredAmount. NULL/'total' = every drop counts,
  // repeats included (the historical behaviour); 'distinct' = only DIFFERENT items count, so
  // "3 different uniques" can't be finished by one item dropping three times.
  countMode: text('count_mode'),
  // DROP tiles: the most this tile can be credited from a SINGLE kill, however many tracked items
  // that kill dropped or how big the stack was. NULL = uncapped (every drop counts, the historical
  // behaviour). 1 is "one credit per kill" — what makes a tile count ROLLS of a unique table rather
  // than items, since a kill that hands you a vestige and an ingot rolled once as far as the board is
  // concerned. Enforced by the plugin, which is the only thing that can see a kill boundary; manual
  // and admin submissions are unaffected.
  perKillCap: integer('per_kill_cap'),
  // KILL tiles: how much a kill several members were in is worth to the team. NULL/'per-member' =
  // every member who reported it credits (the historical behaviour — a 2-man Yama gives 2 KC, a
  // 20-man raid gives 20). 'per-kill' collapses the reports of ONE kill into one credit; the site
  // correlates them (lib/coopRuns) rather than trusting any single client to stay quiet.
  coopCredit: text('coop_credit'),
  // KILL tiles: the kill only counts when at least this many of the team were in it — "complete N
  // raids with 3+ teammates". NULL/0 = no requirement. Counted from members who reported the kill
  // plus roster members they NAMED, never from the raid party size (20 in a CoX party is not 20
  // teammates), so the gate errs toward not crediting.
  coopMinMembers: integer('coop_min_members'),
  // JSON array of accepted loot sources for this tile. NULL = accept any source
  // (back-compat). Possible values: "npc" (mob kills), "event" (raid/barrows/wt
  // chests, clue caskets, implings — generic LootReceived), "pvp" (PK loot piles
  // + loot keys). e.g. '["npc","event"]' for "from CoX or any NPC, not PvP"
  // or '["pvp"]' for a PK-only tile.
  acceptedSources: text('accepted_sources'),
  // JSON array of specific NPC/source NAMES this drop tile must come from, e.g.
  // '["Tekton"]' for "onyx, but only from Tekton". NULL = any source (subject to
  // acceptedSources category filtering). Matched case-insensitively against the loot
  // source name the RuneLite plugin reports. Drop tiles only. Important for Leagues-style
  // boards where the same item is obtainable from many places but only one should count.
  sourceNpcs: text('source_npcs'),
  // KILL tiles (tile_type='kill'). JSON array of NPC names the RuneLite plugin counts
  // kills for — e.g. '["Chicken"]' or '["Cow","Cow calf"]' for "kill any of these".
  // Matched case-insensitively against the NPC the plugin reports on death. These NPCs
  // need NOT be on the OSRS hiscores (that's the whole point — chickens, cows, etc.).
  // The kill count needed is stored in `requiredAmount`; `trackingMode` decides whether
  // kills accumulate across the team or any single member's kills count. NULL for non-kill tiles.
  // Reused per-tileType (like diary/CA selectors): PVP tiles (tile_type='pvp') store
  // '["team:other"]' (any rival team member counts) or '["rsn:<name>", ...]' bounties here.
  targetNpcs: text('target_npcs'),
  // TIMED tiles (tile_type='timed'). Free-text activity identifier the plugin maps to an
  // internal timer — e.g. "Inferno", "Chambers of Xeric", "Fortis Colosseum", or a boss
  // name. The plugin times a clear (region-enter → boss-death/completion) and bakes the
  // duration onto the screenshot. NULL for non-timed tiles.
  timedActivity: text('timed_activity'),
  // TIMED tiles. The completion-time cap in seconds. The tile completes when a submission
  // reports a duration ≤ this value (pass/fail, not a leaderboard). NULL for non-timed tiles.
  timeThresholdSeconds: integer('time_threshold_seconds'),
  // TIMED raid tiles — require exactly this many players in the raid instance (NULL = any).
  // Deathless and drop tiles keep their party gates in the overloaded timeThresholdSeconds
  // column (plugin back-compat); timed tiles can't reuse it since it already holds the cap.
  partySize: integer('party_size'),
  // ToA raid tiles (timed / deathless): the run only counts when the raid ENDS at this raid level or
  // higher — read at the chest, after a failed time-limit invocation has lowered it on entering
  // the chest room. NULL = any level. Ignored for the other raids, which have no raid level.
  minRaidLevel: integer('min_raid_level'),
  // DEATHLESS tiles: 1 = every player in the raid must be on the tile's team (an outsider in the
  // party voids the run). Judged by the plugin, which sees the party; coopMinMembers can still ask
  // for "at least N teammates" instead. NULL/0 = anyone may be in the party.
  partyTeamOnly: integer('party_team_only'),
  // Tile conditions (lib/tileConditions), JSON: a RAID tile's raid picks and their bars, and the
  // tile-wide rules (nobody dies, teammates inside, the count when the event started, a ToA level for
  // a drop). Judged on the site from the plugin's facts. NULL = none.
  conditions: text('conditions'),
  // COMPETITIVE tiles (lib/competeRules): 'most' | 'fastest' | 'cheapest' | 'teamgear' and more. The tile never completes
  // during the event; the team with the best result holds it, and when the event ends it completes for
  // them alone (lib/competeSettle). NULL = an ordinary pass/fail tile.
  compete: text('compete'),
  // A 'score' competitive tile's weights (lib/competeScore ScoreRule), JSON. NULL otherwise.
  scoring: text('scoring'),
  // A competitive tile on a POINTS board can pay by place: JSON points per place, best first ([5,3,1]).
  // NULL: only the leader scores, the tile's own points.
  places: text('places'),
  // PVP tiles (tile_type='pvp'). Minimum loot value in gp a kill must yield to count toward the
  // tile — an anti-farm floor so killing naked alts/teammates doesn't credit. NULL/0 = no minimum
  // (every attributed kill counts, matching legacy behaviour and still crediting loot-key kills).
  // When > 0 the plugin defers the credit until it prices the kill's loot and only counts kills
  // worth at least this much — so a positive floor cannot credit loot-key / no-loot kills. A gp
  // value (not seconds) so it needs its own column rather than reusing timeThresholdSeconds.
  pvpMinLootValue: integer('pvp_min_loot_value'),
  // KILL tiles (tile_type='kill'): how kill progress posts to Discord. 'milestones' = at 25/50/75% and
  // on completion (goals of 4 or less: completion only) — lib/killSource.killMilestoneToPost.
  // NULL = the legacy every-window progress post. The migration that added this (0141) left every
  // EXISTING row NULL and only then set the default, so tiles on boards that were already running keep
  // posting exactly as before, while every tile created afterwards — by any write path — gets
  // milestones. Never backfill it: that would change posting on events already under way.
  killPosts: text('kill_posts').default('milestones'),
  // Where each player stood on this tile's stat when it was ANNOUNCED mid-event (missions), so it
  // counts only what's done after the announce — not KC banked between the event start and the drop.
  // JSON { [participantId]: { g: gain so far, l: lifetime } }; NULL = count from the event baseline.
  revealStats: text('reveal_stats'),
  // COMBO tiles (lib/combo): a tile made of PARTS, each an ordinary tile of any kind. A part is a real
  // tile row whose `parentTileId` names its combo; it keeps its own engine (hiscores, plugin crediting,
  // submissions, completions) but is NOT a board cell — never laid out, counted or scored on its own
  // (lib/combo isPart; SQL: lib/comboSql boardTileWhere). The parent (tileType 'combo') completes for a
  // team when its parts' completions satisfy `comboRule`. Cascade: deleting a combo removes its parts.
  parentTileId: integer('parent_tile_id').references((): AnyPgColumn => tiles.id, { onDelete: 'cascade' }),
  // The combo's rule, on the parent only: JSON { mode: 'any' | 'all' | 'nOf' | 'mix', n?: number }. NULL elsewhere.
  comboRule: text('combo_rule'),
  // A PART's weight in a 'mix' combo (lib/combo): a whole part is worth this share of the combo
  // (1 = all of it; 0.5 = halfway). NULL = 1. Ignored by every other rule.
  comboWeight: real('combo_weight'),
  // A kill/counter tile's per-member CAP (lib/tileCaps): JSON string[] of counters. What a member's
  // count credits is min(their own count, their total of each cap counter) — "100 searches paid for
  // with energy earned during the event" = min(searches, elemental, catalytic). Cap counters are
  // tracked through virtual plugin entries and stored as submissions with goal 'cap:N'. NULL = uncapped.
  capBy: text('cap_by'),
  // Free-text grouping label (e.g. "Zulrah", "Slayer", "Skilling", "GWD") used to
  // filter tasks by boss/skill/category in the RuneLite plugin's collection-log tab.
  // NULL = uncategorised.
  category: text('category'),
  // POINT HUNT REGION UNLOCKS (events.rules.regionUnlocks, lib/regionUnlocks): the region this tile
  // belongs to, set by hand in the tile drawer: a territory region key (lib/gameModes/territoryMap) or
  // 'anywhere'. NULL = auto, read from the tile's boss / raid / activity (autoRegion), Anywhere when
  // nothing maps. Ignored on a board without region unlocks.
  region: text('region'),
  // Point weight for this tile in a 'points'-scoring event (ignored when the
  // event's scoringMode is 'tiles'). Harder tiles carry more points. Defaults to
  // 1 so a points event behaves like a tile-count event until weights are set.
  points: integer('points').default(1).notNull(),
  // How hard the tile is: a tier band key (lib/tileFilter), apart from what it pays. NULL, or a key the
  // clan has since removed, reads the tier from the points (lib/boardScoring tierKeyOf).
  tier: text('tier'),
  // Balance-auditor assumptions only: skill premium and optional raid mode / personal unique
  // denominator / expected completion time. This never changes completion or plugin matching.
  effortConfig: text('effort_config'),
  // Optimistic-concurrency stamp: bumped on every config edit (PUT/import). The editor
  // sends the value it loaded as `baseUpdatedAt`; a mismatch means someone else saved in
  // between and the write is rejected (409) instead of silently clobbering theirs.
  // Nullable: legacy rows have no stamp until their first post-migration edit.
  updatedAt: text('updated_at'),
  // Per-tile reveal state — only meaningful when the event's rules.revealPolicy != 'all'
  // (see lib/eventRules.ts); NULL on classic events. All ISO UTC strings.
  //   revealAt   — the PLANNED reveal time ('scheduled' policy; admin-set on the Tiles tab).
  //   revealedAt — when the tile actually went live (stamped by the reveal engine — scheduled
  //                due-times, interval/bounty draws). A tile is member-visible iff this is set.
  //   closedAt   — when a 'bounty' tile was claimed (first completion) and stopped accepting
  //                further completions. Closed tiles stay visible on the board.
  revealAt: text('reveal_at'),
  revealedAt: text('revealed_at'),
  closedAt: text('closed_at'),
  // A goals board's own finish-by date for this one goal ('YYYY-MM-DD'), set by its owner or a
  // helper. Shown only; nothing closes on it. Null on every bingo tile.
  goalDue: text('goal_due'),
  // A goals board's level requirements for this goal's item (lib/goalLevelReqs), JSON
  // [{skill, level}]. Shown under the goal only; nothing waits on them. Null on every bingo tile.
  goalReqs: text('goal_reqs'),
  // MISSION tiles (DMM-All-Stars-style objectives dropped mid-event). A mission is hidden until
  // ANNOUNCED (which stamps revealedAt, the decay anchor) — independent of the board's revealPolicy,
  // so a classic bingo can still drop missions while its normal tiles stay visible. Announced from
  // their own pool (event rules.mission: manual / interval / scheduled, random or in order); each
  // mission carries its own scoring in `rules` and can auto-expire.
  mission: integer('mission').default(0).notNull(),
  // Per-MISSION scoring JSON (null on normal tiles): { lockout?, firstBonus?, decay?:{targetPct,hours},
  // expiryHours? } — parsed by lib/eventRules.parseTileMissionRules and merged over the event rules in
  // the completion gate. Decay/first-bonus only bite in a points-scoring event; lockout works anywhere.
  rules: text('rules'),
  // FIRST TO FINISH (0321): only the first team to finish this tile scores it; the completion gate
  // (lib/completionGate) refuses later teams. 0 = every team that finishes it gets it. Never with a
  // contest (compete), which already has one winner at the end.
  firstOnly: integer('first_only').default(0).notNull(),
  // TILE RACE ROUTES (lib/raceRoutes). The step this board tile sits on (0 = a start) and the tile
  // ids on step+1 it leads to. Both null on every tile = the classic straight line (position order).
  raceStep: integer('race_step'),
  raceNext: jsonb('race_next').$type<number[]>(),
  // TILE RACE EASIER OPTIONS (lib/raceEase). Set only on a child row (`parentTileId` = the board tile
  // it eases): 1 = the first easier option, 2 = the next one down… Such a row is an ordinary tile of
  // any kind except a combo, hidden from a team and unable to credit until it is LIVE for that team
  // (timed easing, or a lifeline the team spent). Finishing a live one finishes its board tile.
  // NULL on every other tile, combo parts included: `parentTileId` + NULL here = a combo's part.
  easeLevel: integer('ease_level'),
}, (table) => [
  index('tiles_event_id_idx').on(table.eventId),
  index('tiles_parent_tile_id_idx').on(table.parentTileId),
]);

// Advisory per-tile edit locks: opening the tile editor acquires one (TTL + heartbeat),
// so a second admin opening the same tile is warned who's already in it. Purely advisory —
// the hard guard against clobbering is tiles.updatedAt above. Expired rows are reaped on
// the next acquire attempt; tile deletion cascades the lock away.
export const tileLocks = pgTable('tile_locks', {
  tileId: integer('tile_id').primaryKey().references(() => tiles.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull(),
  username: text('username').notNull(),
  acquiredAt: text('acquired_at').notNull(),
  expiresAt: text('expires_at').notNull(),
});

// Append-only history of tile config changes: who created / updated / deleted / imported /
// reordered tiles on an event's board, and what changed. Scoped by `eventId` so the event's
// Tiles tab can render a timeline. `tileId` is a plain int (NOT an FK) so a row survives the
// tile being deleted; `tileLabel` snapshots the name so the history stays readable afterwards.
// Mirrors the clan_audit_log conventions (free-text action, JSON old/new snapshots, actor).
export const tileAuditLog = pgTable('tile_audit_log', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  tileId: integer('tile_id'), // no FK — history outlives the tile it describes
  tileLabel: text('tile_label'), // label snapshot at the time of the change
  // What happened: 'created' | 'updated' | 'deleted' | 'duplicated' | 'imported' | 'reordered'.
  action: text('action').notNull(),
  // For 'updated': JSON array of { field, label, from, to } for each changed column.
  changedFields: text('changed_fields'),
  // JSON field snapshots: newValue for created, oldValue for deleted, summary counts for import.
  oldValue: text('old_value'),
  newValue: text('new_value'),
  actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  occurredAt: text('occurred_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('tile_audit_log_event_id_idx').on(table.eventId),
  index('tile_audit_log_occurred_at_idx').on(table.occurredAt),
  index('tile_audit_log_tile_id_idx').on(table.tileId),
]);

export const teams = pgTable('teams', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  color: text('color').notNull(),
  // Captains are Discord-linked users — `captainUserId` references `users.id` and is the
  // sole captain identifier. The legacy `captain_password` column was retired once
  // Discord login became required to participate; the column stays in DDL only so the retirement
  // never needed a data migration, but no code reads or writes it.
  captainPassword: text('captain_password'),
  captainUserId: integer('captain_user_id').references(() => users.id, { onDelete: 'set null' }),
  // WHICH CLAN THIS TEAM IS, on a per_clan event. Null on every drafted team — a drafted team is
  // deliberately nobody's clan, even when it happens to be drawn from one. Unique per event, so a
  // clan cannot end up as two teams on one board through a double-accept.
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'set null' }),
  // Discord team-channel provisioning (bot-driven, see lib/discord-teams.ts). The
  // dedicated role gating this team's locked channels, plus the channels themselves.
  // All null until provisioned; cleared on teardown. The role is what contestants on
  // this team are given so they can see/join the team's text + voice channels.
  discordRoleId: text('discord_role_id'),
  discordTextChannelId: text('discord_text_channel_id'),
  discordVoiceChannelId: text('discord_voice_channel_id'),
}, (table) => [
  index('teams_event_id_idx').on(table.eventId),
  index('teams_captain_user_id_idx').on(table.captainUserId),
]);

// One row per (team, open KC/XP tile): each member's gain at the last completion check and the window
// their latest increase happened in (lib/overshoot). It is what lets a completion take the kills past
// the goal off whoever crossed the line rather than everyone — or split them among those whose windows
// overlap, when the order can't be known. Deleted once the tile completes; nothing reads it after.
export const statTileProgress = pgTable('stat_tile_progress', {
  id: serial('id').primaryKey(),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  tileId: integer('tile_id').notNull().references(() => tiles.id, { onDelete: 'cascade' }),
  // lib/overshoot Ledger: { [playerId]: { g, base, from, to, seen } }, times in epoch millis.
  data: text('data').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => [
  uniqueIndex('stat_tile_progress_team_tile_unique').on(table.teamId, table.tileId),
]);

export const completions = pgTable('completions', {
  id: serial('id').primaryKey(),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  tileId: integer('tile_id').notNull().references(() => tiles.id, { onDelete: 'cascade' }),
  completedAt: text('completed_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  // The player who finished it: a stat tile (boss KC / skilling) that completed via the hiscores
  // sweep or a live push and so has NO submission to attribute, or a Solo count tile, where one
  // member reaching the count alone IS the completion (lib/countProgress). NULL for team-total
  // tiles and admin manual completions — the activity feed attributes those from the latest
  // submission instead. Lets the feed read "Kayle completed 500 Zulrah KC", not "Team …".
  creditPlayerId: integer('credit_player_id').references(() => eventParticipants.id, { onDelete: 'set null' }),
  // Frozen per-member KC/XP split, captured at the instant a STAT tile completes. JSON:
  // {"goal":500,"total":512,"split":[{"playerId":12,"gained":300},{"playerId":34,"gained":212}]}.
  // Locks "who contributed what %" to completion time — the underlying hiscores stat keeps climbing
  // afterwards, but a finished tile's attribution (and its display) must not drift. NULL for
  // submission-backed / manual / non-stat completions (those already have stable per-submission
  // amounts) and for legacy stat completions that predate this column (reads fall back to live).
  statContributions: text('stat_contributions'),
  // Points this completion actually earned, FROZEN at completion time — only stamped on
  // points-mode events whose rules add per-completion modifiers (first-team bonus, reveal
  // decay). NULL = no modifier applied; standings fall back to the tile's live weight, which
  // keeps legacy events (and admin mid-event point re-tuning) exactly as they were.
  awardedPoints: integer('awarded_points'),
  // Credited by a hiscores read AFTER the event ended (lib/statsSweep settling pass): how long after the
  // end that read was taken, ms. NULL for every completion made while the event ran. completed_at stays
  // the real time; standings still count it as inside the event. For staff to audit late credits.
  finalReadLagMs: integer('final_read_lag_ms'),
}, (table) => [
  uniqueIndex('team_tile_unique').on(table.teamId, table.tileId),
  index('completions_tile_id_idx').on(table.tileId),
  index('completions_team_id_idx').on(table.teamId),
]);

// TILE RACE "Bank early finishes" (events.rules.raceBank, lib/raceRoutesDb): a valid finish on a race
// tile the team hasn't reached yet, kept until the route reaches it — then it becomes a completion
// and this row goes. Never consulted with the rule off.
export const raceBankedCredits = pgTable('race_banked_credits', {
  id: serial('id').primaryKey(),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  tileId: integer('tile_id').notNull().references(() => tiles.id, { onDelete: 'cascade' }),
  creditPlayerId: integer('credit_player_id').references(() => eventParticipants.id, { onDelete: 'set null' }),
  bankedAt: text('banked_at').notNull(),
}, (table) => [
  uniqueIndex('race_banked_credits_team_tile_unique').on(table.teamId, table.tileId),
]);

// TILE RACE "Lifelines" (events.rules.raceLifelines, lib/raceEase): one row per lifeline a team spent,
// on the board tile it spent it on. Turns that tile's easier option(s) on for that team. One per tile
// per team; only an admin removes one (which gives the lifeline back).
export const raceLifelines = pgTable('race_lifelines', {
  id: serial('id').primaryKey(),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  tileId: integer('tile_id').notNull().references(() => tiles.id, { onDelete: 'cascade' }),
  usedByUserId: integer('used_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  usedAt: text('used_at').notNull(),
}, (table) => [
  uniqueIndex('race_lifelines_team_tile_unique').on(table.teamId, table.tileId),
]);

// TILE RACE "Choose and lock in" (events.rules.raceRoad = 'choose', lib/raceRoutes): the tile a team
// picked at a fork, one per step. Final once made; only an admin removes one.
export const raceRoadPicks = pgTable('race_road_picks', {
  id: serial('id').primaryKey(),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  step: integer('step').notNull(),
  tileId: integer('tile_id').notNull().references(() => tiles.id, { onDelete: 'cascade' }),
  pickedByUserId: integer('picked_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  pickedAt: text('picked_at').notNull(),
}, (table) => [
  uniqueIndex('race_road_picks_team_step_unique').on(table.teamId, table.step),
]);

// ── GAME MODES (lib/gameModes): battleship, territory war, elimination. Each is a rules key on the
// event (rules.battleship / rules.territory / rules.elimination); these tables hold what happens while
// one runs. Every row belongs to one event, and cascades away with it.

// A team member backing an idea for the team: a battleship square to fire at ('target'), a fleet
// layout ('layout'), a territory region to attack ('focus') or a knocked-out player to draft ('pick').
// One row per backer, so the count of rows is the support. The captain decides (game_mode_choices).
export const gameModeSuggestions = pgTable('game_mode_suggestions', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  // What is suggested, as text: a tile id, a region key, a participant id, a layout JSON.
  subject: text('subject').notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull(),
}, (table) => [
  uniqueIndex('game_mode_suggestions_unique').on(table.teamId, table.kind, table.subject, table.userId),
  index('game_mode_suggestions_event_idx').on(table.eventId),
]);

// A team's decision: a battleship call ('call', subject = tile id), the territory focus ('focus',
// subject = region key), a draft pick ('pick', subject = participant id). `auto` = the site made it
// because nobody did (the most-backed suggestion after the wait). `resolvedAt` = used up: a call that
// fired, a pick that joined. A dropped call is deleted, not resolved.
export const gameModeChoices = pgTable('game_mode_choices', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  subject: text('subject').notNull(),
  chosenByUserId: integer('chosen_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  auto: boolean('auto').notNull().default(false),
  chosenAt: text('chosen_at').notNull(),
  resolvedAt: text('resolved_at'),
}, (table) => [
  uniqueIndex('game_mode_choices_unique').on(table.teamId, table.kind, table.subject),
  index('game_mode_choices_event_idx').on(table.eventId),
]);

// BATTLESHIP: a team's hidden fleet. `ships` = [{ len, cell, vertical }], `cell` the top-left square's
// index on the N×N board (row * N + col). Locked once the event starts (lockedAt).
export const battleshipFleets = pgTable('battleship_fleets', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  ships: jsonb('ships').$type<{ len: number; cell: number; vertical: boolean }[]>().notNull(),
  placedByUserId: integer('placed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  // True when the site laid it out (one-tap random, or nobody placed it by the start).
  random: boolean('random').notNull().default(false),
  placedAt: text('placed_at').notNull(),
  lockedAt: text('locked_at'),
}, (table) => [
  uniqueIndex('battleship_fleets_team_unique').on(table.teamId),
  index('battleship_fleets_event_idx').on(table.eventId),
]);

// BATTLESHIP: one shot's result against one rival fleet. A finished (fired) square shoots at every
// rival, so one completion writes a row per rival team. result: 'hit' | 'miss' | 'sunk' (the hit that
// sank a ship). `repairedAt`: the target team finished that square itself afterwards and patched it.
export const battleshipShots = pgTable('battleship_shots', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  shooterTeamId: integer('shooter_team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  targetTeamId: integer('target_team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  tileId: integer('tile_id').notNull().references(() => tiles.id, { onDelete: 'cascade' }),
  cell: integer('cell').notNull(),
  result: text('result').notNull(),
  // 'shot' = a finished square; 'strike' = a power-up's splash; 'sonar' = a ping (result hit/miss = ship near).
  via: text('via').notNull().default('shot'),
  firedAt: text('fired_at').notNull(),
  repairedAt: text('repaired_at'),
}, (table) => [
  uniqueIndex('battleship_shots_unique').on(table.shooterTeamId, table.targetTeamId, table.cell, table.via),
  index('battleship_shots_event_idx').on(table.eventId),
]);

// TERRITORY WAR: each team's home region, dealt at random (or picked) before the start.
export const territoryHomes = pgTable('territory_homes', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  regionKey: text('region_key').notNull(),
  pickedByUserId: integer('picked_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  pickedAt: text('picked_at').notNull(),
}, (table) => [
  uniqueIndex('territory_homes_team_unique').on(table.teamId),
  uniqueIndex('territory_homes_region_unique').on(table.eventId, table.regionKey),
]);

// TERRITORY WAR: who held which region, when. The open row (toAt null) is the holder now; the
// closed ones are the history the hourly points are worked out from.
export const territoryHolds = pgTable('territory_holds', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  regionKey: text('region_key').notNull(),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  fromAt: text('from_at').notNull(),
  toAt: text('to_at'),
}, (table) => [
  index('territory_holds_event_idx').on(table.eventId, table.regionKey),
]);

// ELIMINATION: a team knocked out at the end of a round. `undoneAt`: staff took the cut back.
export const eliminationCuts = pgTable('elimination_cuts', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  round: integer('round').notNull(),
  // Where the team finished the round it went out in (1 = top of that round).
  place: integer('place').notNull(),
  cutAt: text('cut_at').notNull(),
  undoneAt: text('undone_at'),
}, (table) => [
  index('elimination_cuts_event_idx').on(table.eventId),
]);

// ELIMINATION: a knocked-out player moving to a surviving team. Kept so a cut can be undone and the
// recap can say who played for the most squads.
export const eliminationMoves = pgTable('elimination_moves', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  participantId: integer('participant_id').notNull().references(() => eventParticipants.id, { onDelete: 'cascade' }),
  fromTeamId: integer('from_team_id').references(() => teams.id, { onDelete: 'set null' }),
  toTeamId: integer('to_team_id').references(() => teams.id, { onDelete: 'set null' }),
  round: integer('round').notNull(),
  movedAt: text('moved_at').notNull(),
  undoneAt: text('undone_at'),
}, (table) => [
  index('elimination_moves_event_idx').on(table.eventId),
]);

// SHORTCUTS AND SKULLS (lib/gameModes/snakes): where each team stands on the road. `step` 0 is the
// start, before the first roll; `arrivedAt` is when the team reached the step it is on (the stuck
// timer and the captain's roll window count from it). The last roll is kept so the board can play
// the move. Which shortcuts and skulls a team used lives in game_mode_log (kinds 'shortcut',
// 'knocked', 'saved', subject = the jump's step), so the log is the one record of a jump's uses.
export const snakesTeams = pgTable('snakes_teams', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  step: integer('step').notNull().default(0),
  rings: integer('rings').notNull().default(0),
  arrivedAt: text('arrived_at').notNull(),
  finishedAt: text('finished_at'),
  // 1 = first over the line.
  place: integer('place'),
  lastRoll: integer('last_roll'),
  lastFrom: integer('last_from'),
  // Where the die put the team, before a shortcut or skull moved it.
  lastLanded: integer('last_landed'),
  lastJumpFrom: integer('last_jump_from'),
  lastAt: text('last_at'),
}, (table) => [
  uniqueIndex('snakes_teams_team_unique').on(table.teamId),
  index('snakes_teams_event_idx').on(table.eventId),
]);

// POINT HUNT REGION UNLOCKS (events.rules.regionUnlocks, lib/regionUnlocks): the regions a team has
// opened. One row per (team, region); permanent once picked. The starting region is a row too when
// teams pick it; under "Everyone starts in Misthalin" Misthalin is implied and never stored.
export const eventTeamRegions = pgTable('event_team_regions', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  region: text('region').notNull(),
  unlockedAt: text('unlocked_at').notNull(),
  pickedBy: integer('picked_by').references(() => users.id, { onDelete: 'set null' }),
}, (table) => [
  uniqueIndex('event_team_regions_team_region_unique').on(table.teamId, table.region),
  index('event_team_regions_event_idx').on(table.eventId),
]);

// What happened in a game mode, for the board's feed, Discord and the recap: a shot, a sink, a
// capture, a cut. `kind` names it; the ids say who and where; `text` is the sentence as posted.
export const gameModeLog = pgTable('game_mode_log', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
  otherTeamId: integer('other_team_id').references(() => teams.id, { onDelete: 'set null' }),
  tileId: integer('tile_id').references(() => tiles.id, { onDelete: 'set null' }),
  subject: text('subject'),
  text: text('text').notNull(),
  at: text('at').notNull(),
}, (table) => [
  index('game_mode_log_event_idx').on(table.eventId, table.at),
]);

export const eventParticipants = pgTable('event_participants', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  // clanMemberId is the source of truth for identity; `name` is kept as a per-event
  // display override (useful if an RSN changes mid-event). New enrollments should
  // always supply clanMemberId; legacy rows have it backfilled.
  clanMemberId: integer('clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  // THE ACCOUNT — which is what actually identifies somebody on a board.
  //
  // `clanMemberId` is a SEAT, meaning (clan, account), and that was a faithful proxy for the person
  // while one deployment served one clan: an account had exactly one seat, so seat and account were
  // the same fact wearing two names. Cross-clan play separates them. The same account holds a member
  // seat in its own clan AND a guest seat in the host clan, so the two doors onto a co-hosted board —
  // entering it yourself, and a co-host's staff rostering their own members — hand out two DIFFERENT
  // seat ids for one human. Every de-duplication check keyed on the seat, so both doors could seat
  // the same person twice: doubled stat gains, two rows on the roster, two fees owed.
  //
  // The account is the unit that must not appear twice, and the partial unique index below is what
  // makes that true rather than merely intended — nine separate code paths insert into this table,
  // and a rule enforced in nine places is a rule waiting to be forgotten in a tenth.
  //
  // Nullable for the same reason `clan_member_id` is: a participant outlives the seat it came from,
  // and a row can exist before any seat does. NULLs are exempt from the index, which is what the
  // `where` clause buys — one unseated row does not block the next.
  accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  discord: text('discord'),
  timezone: text('timezone'),
  teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
  pickNumber: integer('pick_number'),
  pickedAt: text('picked_at'),
  statsSnapshot: text('stats_snapshot'),
  snapshotAt: text('snapshot_at'),
  playerToken: text('player_token'),
  cachedStats: text('cached_stats'),
  lastStatsFetch: text('last_stats_fetch'),
  /** When this player was read from the hiscores AFTER the event ended (the settling pass), ISO. */
  finalReadAt: text('final_read_at'),
  /** The plugin's live readings as they stood at the end (lib/finalReadGate liveAtEnd), JSON, captured
   *  within a minute of it by the lifecycle tick: what a late final read gives way to. */
  endLive: text('end_live'),
  // Real-time boss KC pushed by the plugin, as a flat JSON map of hiscores boss key -> absolute
  // count ({"zulrah":1250}). Separate from cachedStats so the hourly hiscores cron never clobbers
  // it; reads take max(cachedStats, pluginStats) per key, and the cron prunes an entry once
  // hiscores catches up. Lets boss-KC tiles complete instantly instead of waiting on hiscores lag.
  pluginStats: text('plugin_stats'),
  // Bench / sub-out. When set, the player is frozen: the hiscores sweep stops fetching them and their
  // stat gain is pinned to `frozenStats` (below) instead of climbing off live hiscores/plugin pushes.
  // Their frozen gains STILL count toward team-mode tiles that complete later, and they keep showing in
  // the member breakdown with their locked contribution — a sub-in gets a fresh baseline and stacks on
  // top. NULL = actively tracked. Cleared on unfreeze and on progress-reset.
  frozenAt: text('frozen_at'),
  // Snapshot of `cachedStats` taken at the moment of freeze — the authoritative "current" for a frozen
  // player everywhere gains are computed (cron team-sum seeding, standings, gains API), so their gain =
  // frozenStats − statsSnapshot stays fixed. NULL when not frozen.
  frozenStats: text('frozen_stats'),
  // KC / XP pushed from a GAME-MODE world (lib/worldModes) on a board that counts that mode
  // (rules.worldModes): per mode, the first reading after the board started and the highest since
  // (lib/modeStats). Kept on the board row so a separate save never touches the account's overlay,
  // history or weekly competitions. NULL = no mode readings.
  modeStats: text('mode_stats'),
  // Personal bests as they stood BEFORE the event (lib/footprintCheck), captured once early on so a
  // PB beaten during the event still has its old value to be compared against. JSON
  // {"<hiscores key>|<team size>": centiseconds}; '{}' = captured, none. NULL = not captured yet.
  pbBaseline: text('pb_baseline'),
  // Fun end-of-event "recap" counters, pushed by the plugin as ABSOLUTE per-event totals and max-merged
  // (idempotent — a retry / client restart can't double-count). `deaths` = the player's own deaths this
  // event; `lootGpGained` = GE value of ALL loot the plugin saw this event (not just value-tile hauls);
  // `pvpKills` = every "You have defeated" the plugin saw this event, so the PKer superlative works
  // even when the board has no pvp tile. Purely cosmetic (superlatives — "Most Deaths", "Loot Lord",
  // "PKer"); never feeds scoring. See lib/eventRecap.
  deaths: integer('deaths').default(0),
  // bigint: an event's loot passes int4's 2.147B for a heavy raider, and the counters push accepts up
  // to a trillion — on int4 the whole UPDATE failed, taking deaths/pvp/minutes down with it.
  lootGpGained: bigint('loot_gp_gained', { mode: 'number' }).default(0),
  pvpKills: integer('pvp_kills').default(0),
  // Same contract, added later: `biggestHit` = hardest single hitsplat landed this event
  // ("Heavy Hitter"); `minutesPlayed` = minutes actually logged in during it, counted from game
  // ticks. Play time is the one that turns every other counter into a rate — "most kills" is
  // usually just "played most". Older plugins never send either; the columns simply stay 0 and
  // their awards are omitted from the recap.
  biggestHit: integer('biggest_hit').default(0),
  minutesPlayed: integer('minutes_played').default(0),
  // Same contract again: combat tasks genuinely completed during the event ("Task Master"). Only
  // first completions count — the plugin gates on the CA points varbit actually rising, so the
  // in-game "Repeat completion" setting can't inflate it.
  caTasks: integer('ca_tasks').default(0),
  // Event staff who also play on a team in this event can hide the other teams' chat channels
  // (lib/eventChat chatAccess ownTeamOnly): they read and post in their own team's channel only,
  // like any player. Kept on every seat the person holds on the board, and read as "any seat".
  ownTeamChatOnly: boolean('own_team_chat_only').notNull().default(false),
}, (table) => [
  uniqueIndex('player_token_unique').on(table.playerToken),
  // One row per account per event. See the accountId column above for why the seat could not carry
  // this. Partial, so any number of rows that have no account yet can coexist.
  uniqueIndex('event_participants_event_account_unique')
    .on(table.eventId, table.accountId)
    .where(sql`account_id is not null`),
  index('players_event_id_idx').on(table.eventId),
  index('players_event_team_idx').on(table.eventId, table.teamId),
  index('players_team_id_idx').on(table.teamId),
  index('players_clan_member_id_idx').on(table.clanMemberId),
]);

export const submissions = pgTable('submissions', {
  id: serial('id').primaryKey(),
  tileId: integer('tile_id').notNull().references(() => tiles.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  playerId: integer('player_id').references(() => eventParticipants.id, { onDelete: 'set null' }),
  creditPlayerId: integer('credit_player_id').references(() => eventParticipants.id, { onDelete: 'set null' }),
  amount: integer('amount').default(1).notNull(),
  imageUrl: text('image_url'),
  note: text('note'),
  itemId: integer('item_id'), // which specific tracked item this submission is for (per-item tracking)
  // TIMED-tile submissions only: the measured completion time in seconds, as reported
  // (and baked onto the screenshot) by the plugin. NULL for drop/kill submissions. The
  // tile completes when any submission's durationSeconds ≤ tile.timeThresholdSeconds.
  durationSeconds: integer('duration_seconds'),
  // The encounter's gear value in gp (lib/gearRules gearValue), for a 'cheapest' competitive tile.
  // NULL when the plugin sent no encounter.
  gearValue: bigint('gear_value', { mode: 'number' }),
  // The encounter as the plugin reported it (lib/gearRules Encounter), JSON, for staff to check.
  encounter: text('encounter'),
  // What this run brings to a competitive score (lib/competeScore RunFacts), JSON: time, gear, healing,
  // doses, deaths, raid level, party, scale, the challenge target. NULL on anything else.
  runFacts: text('run_facts'),
  // What the submitting client could see of its company at kill time, for shared-kill correlation
  // (lib/coopRuns). `coopGroup` is a JSON array of lowercased roster RSNs it saw — reliable for a
  // single-arena boss, empty inside raids where the party splits across rooms; `coopPartySize` is
  // the instance/raid party headcount, which is reliable exactly where the names aren't. Both NULL
  // on manual/web submissions and on anything an older plugin sent.
  coopGroup: text('coop_group'),
  coopPartySize: integer('coop_party_size'),
  // Why this credit wants a human look. Currently only 'no_start_proof' (lib/startProof): the event
  // requires a starting shot and this player hadn't uploaded one when the credit landed. The
  // submission still counts — flagging is deliberately softer than refusing, since the drop really
  // happened and refusing would lose it. NULL on everything unremarkable.
  flaggedReason: text('flagged_reason'),
  // PROVENANCE (lib/proofStamp). 'plugin' when the request carried a plugin token, 'web' otherwise,
  // NULL on rows from before this existed. A token proves WHO sent it, never what software — the
  // plugin is public, so this is a label, not a guarantee.
  source: text('source'),
  // The game mode it was earned on (lib/worldModes key: 'hardcore', 'leagues', …), on a board that
  // counts that mode. NULL = the main game, a web upload, or a row from before this existed.
  worldMode: text('world_mode'),
  // A plugin proof that arrived CLEAN: the site baked the banner itself and `imageUrl` is that
  // stamped copy; this is the untouched frame, for "Hide stamp". NULL when the plugin baked its own.
  cleanImageUrl: text('clean_image_url'),
  // sha256 of the clean image bytes as stored (proof_uploads), so a swapped file is detectable.
  imageSha256: text('image_sha256'),
  // What the stamp was drawn from, as JSON: the client's claims (title, timezone, capture time,
  // filtered game lines) plus the server's own received time. Client fields are self-reported.
  proofFacts: text('proof_facts'),
  // The hiscores footprint verdict (lib/footprint): 'ok' (a settled hiscores read covers this
  // credit), 'short' (it doesn't — flagged footprint_short), 'dismissed' (staff looked and cleared
  // it; the check never re-raises it). NULL = not checkable yet, or nothing to check.
  footprint: text('footprint'),
  // What this row credits (lib/tileCaps). NULL = the tile's own count — every ordinary row. 'cap:0',
  // 'cap:1'… = one of the tile's CAP counters by index (energy behind "searches paid for with event
  // energy"). A row with a goal NEVER counts toward the tile's own requirement and never proves it.
  goal: text('goal'),
  // CREDIT FIRST, PROOF AFTER (lib/proofAfter). A plugin credit filed before its screenshot: the key
  // the upload names it by (POST /api/plugin/facts/proof), the ISO moment it is reversed if none came,
  // and what the stamp and Discord post will be drawn from (JSON). All NULL once attached, and on
  // every row that never waited.
  proofKey: text('proof_key'),
  proofDueAt: text('proof_due_at'),
  proofPending: text('proof_pending'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('submissions_tile_id_idx').on(table.tileId),
  index('submissions_team_id_idx').on(table.teamId),
  index('submissions_tile_team_idx').on(table.tileId, table.teamId),
]);

// More proof on one submission: extra screenshots and links (lib/proofAttachments). `imageUrl` on the
// submission stays THE proof every view and Discord post shows; these ride along for the reviewer —
// a starting counter and an ending one, a second angle, a clip. A row with no submission yet is a
// DRAFT: a player saved their starting screenshot on a tile before the grind, and it moves onto the
// submission they send at the end (same tile, team and person). Web only; the plugin sends one frame.
export const submissionAttachments = pgTable('submission_attachments', {
  id: serial('id').primaryKey(),
  submissionId: integer('submission_id').references(() => submissions.id, { onDelete: 'cascade' }),
  tileId: integer('tile_id').notNull().references(() => tiles.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  // Who added it. A draft belongs to this person alone.
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  kind: text('kind').notNull(), // 'image' | 'link'
  url: text('url').notNull(),
  label: text('label'), // 'start' | 'end' | null
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('submission_attachments_submission_idx').on(table.submissionId),
  index('submission_attachments_draft_idx').on(table.tileId, table.teamId, table.userId),
]);

// Per-clan configuration.
//
// The key is unique only WITHIN a clan, so the primary key is the pair. That single change is what
// forces clanId through lib/settings, every settings-backed getter in pluginConfig, and the whole
// Discord notify layer — which is why it landed on its own rather than alongside the clan entity.
export const settings = pgTable('settings', {
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  value: text('value'),
}, (table) => [
  primaryKey({ columns: [table.clanId, table.key] }),
]);

/**
 * Device-code sign-in for the plugin (RFC 8628 shape, home-native — no broker involved). The plugin
 * POSTs /api/plugin/auth/start, opens THIS site's /link-device page in the member's browser (URL
 * pinned plugin-side to the configured home origin), and polls /api/plugin/auth/poll until the
 * logged-in member approves the code — then the poll returns the account token exactly once.
 * Works identically for hosted, self-hosted-networked, and fully-standalone instances.
 */
export const pluginDeviceCodes = pgTable('plugin_device_codes', {
  id: serial('id').primaryKey(),
  // SHA-256 of the long random device_code the plugin holds; the raw value is never stored.
  deviceCodeHash: text('device_code_hash').notNull(),
  // Short human-typeable code shown in the plugin and confirmed on /link-device. Unambiguous
  // alphabet, formatted XXXX-XXXX.
  userCode: text('user_code').notNull(),
  // pending → approved (member confirmed; user_id bound) → redeemed (token issued ONCE, single-use)
  // | denied (member rejected) | expired (TTL elapsed, stamped lazily on poll).
  status: text('status').notNull().default('pending'),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  // Minimum seconds between polls (slow_down pacing if the plugin polls faster).
  interval: integer('interval').notNull().default(5),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  expiresAt: text('expires_at').notNull(),
  lastPolledAt: text('last_polled_at'),
  // drizzle/0363. The plugin that started this sign-in ('anvil' | 'reel'); its token is minted for that plugin.
  client: text('client').notNull().default('anvil'),
}, (t) => [
  uniqueIndex('plugin_device_codes_hash_unique').on(t.deviceCodeHash),
  uniqueIndex('plugin_device_codes_user_code_unique').on(t.userCode),
  index('plugin_device_codes_expires_idx').on(t.expiresAt),
]);

// Tiny fixed-window rate-limit bucket store. Rows are self-garbage-collected
// by an opportunistic DELETE on each write; nothing else needs scheduling.
export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(), // "<scope>:<ident>:<window-start-ms>"
  count: integer('count').default(1).notNull(),
  expiresAt: text('expires_at').notNull(),
}, (table) => [
  index('rate_limits_expires_at_idx').on(table.expiresAt),
]);

// Hiscores lookups for characters Anvil has NO account for — the plugin's Lookup tab on a stranger
// (lib/publicHiscoresCard). Keyed by normalized RSN; deliberately not an `accounts` row, because a
// name someone typed into a search box is not a character anyone registered, and creating one would
// put it into every sweep. 'value' rows live 30 minutes, 'unranked' 24 hours; a transient failure is
// never written, so the next lookup simply tries again.
export const publicHiscoresCache = pgTable('public_hiscores_cache', {
  rsnKey: text('rsn_key').primaryKey(), // normalizeRsn(rsn)
  rsn: text('rsn').notNull(), // as first looked up — the hiscores never tell us the real casing
  outcome: text('outcome').notNull(), // 'value' | 'unranked'
  body: text('body'), // HiscoresSnapshot JSON; null when unranked
  fetchedAt: text('fetched_at').notNull(),
});

// Years of players who aren't on Anvil (lib/outsideYear), shared by every copy of the site for a few hours.
export const outsideYears = pgTable('outside_years', {
  key: text('key').primaryKey(), // "<name>:<year>"
  body: text('body').notNull(), // OutsideYear JSON
  expiresAt: text('expires_at').notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  // The person this login belongs to. A person can hold several OSRS accounts and, eventually,
  // several logins; the login is not the identity. Ids were seeded 1:1 from users, so this is
  // already true — this column makes it something a reader can follow rather than infer.
  playerId: integer('player_id').references(() => players.id, { onDelete: 'set null' }),
  // Dead legacy columns (username + password_hash). Discord OAuth is the only auth path now;
  // these are left in the table to keep migrations cheap. Stop reading/writing them.
  username: text('username').unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash'),
  // DEPRECATED — authority is per clan now and lives in `clan_staff`. Being admin of one clan must
  // confer nothing in another, which a column on the user cannot express: with many clans on one
  // deployment, a global role makes every admin an admin everywhere.
  //
  // Kept (and still backfilled) only so the migration can read it; nothing should gate on it. The
  // column goes when the last reader does.
  role: text('role').notNull().default('member'),
  // Editor reach. Only meaningful for role 'editor':
  //   'all'      — global editor: can author tiles on EVERY event (the classic editor behavior).
  //   'assigned' — board-scoped editor: can author tiles only on events they hold an event_editors
  //                grant for, and only sees those events in the admin list.
  // Defaults to 'all' so every pre-existing editor keeps global reach. Non-editor roles ignore it.
  // A plain member auto-provisioned via a board grant is set to role 'editor' + scope 'assigned';
  // revoking their last grant reverses that back to 'member' + 'all'. See lib/eventEditors.
  editorScope: text('editor_scope').notNull().default('all'),
  // The same shape for MONEY. 'all' = a clan treasurer (every event's fees and payouts); 'assigned'
  // = they only hold per-board treasurer grants, so they reach one board's Sign-ups and Payouts
  // tabs and nothing else. Auto-provisioned by the first grant and reversed by the last revoke,
  // exactly like editorScope. See lib/eventEditors.
    // NOTE: treasurerScope lives on CLAN_STAFF, not here. Beta put it on the user, which in a
    // one-clan deployment was the same thing — on a platform it would make somebody a
    // board-scoped treasurer in every clan at once.
  // Tile authoring as a CAPABILITY rather than a role. `role` is the base tier (member <
  // moderator < treasurer < admin) and this rides on top of any of them, so "a moderator who
  // builds boards" or "a treasurer who does fees AND tiles" is one checkbox instead of a new role
  // per combination. Admins always have it implicitly; per-board `event_editors` grants are the
  // narrower version for someone who should only touch one event.
  //
  // The legacy `editor` role predates this and meant "member with global authoring" — migration
  // 0048 converts those rows, and nothing new should ever write role='editor'.
  canEditTiles: boolean('can_edit_tiles').notNull().default(false),
  // The clan owner — the person who provisioned this instance. Exactly one user has this set.
  // Owner == admin for every permission gate (their role stays 'admin'); the flag only adds
  // *protections*: the owner cannot be demoted or deleted by anyone, and only the owner can
  // transfer ownership. Granted once at genesis to the ADMIN_DISCORD_ID user on a fresh
  // instance; never auto-reassigned afterwards. See transfer-ownership route.
  isOwner: boolean('is_owner').notNull().default(false),
  // PLATFORM authority, entirely separate from any clan role. Deliberately not the same axis:
  //   - a clan role must never grant platform capability, and
  //   - platform staff must never implicitly get clan-admin powers.
  // Being both clan leader and operator is then just one clan_staff row plus this column, rather
  // than a special case anywhere in the code.
  //   none    — everyone
  //   support — read-only across clans, for answering questions
  //   staff   — clan lifecycle: suspend, rename, resolve ownership claims
  //   root    — staff, plus granting platform roles
  platformRole: text('platform_role').notNull().default('none'),
  // Writes the ANVIL GUIDE LIBRARY and nothing else on the platform. Lateral to platformRole rather
  // than a rung on it: someone who writes great raid guides should not thereby be able to suspend a
  // clan. Staff and root hold it implicitly; root alone grants it (/staff/people).
  platformGuideEditor: boolean('platform_guide_editor').notNull().default(false),
  // Bumped to invalidate every live session for this user — a demotion or a ban has to take effect
  // now, not in up to 30 days when the cookie expires. The session carries the value it was minted
  // with; a mismatch is a dead cookie.
  sessionVersion: integer('session_version').notNull().default(0),
  // Site ban. A banned user gets no authenticated session (verifyUser → null) and is refused on
  // Discord login, so they can't act as a member/staff. The owner can never be banned. (Public,
  // logged-out pages stay public — blocking those is an IP/Caddy concern, not this flag.)
  banned: boolean('banned').notNull().default(false),
  bannedAt: text('banned_at'),
  bannedReason: text('banned_reason'),
  bannedByUserId: integer('banned_by_user_id'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  createdBy: integer('created_by'),
  // Discord OAuth identity (the primary login path for non-staff users)
  discordId: text('discord_id').unique(),
  discordUsername: text('discord_username'),
  // Discord's display name as of the last login or daily refresh (users.displayName follows it, else
  // the username: lib/discordNameSync). The clan hall matches Discord's widget names against this and the username.
  discordGlobalName: text('discord_global_name'),
  discordAvatar: text('discord_avatar'),
  /** When the daily refresh last asked Discord for their name and avatar (lib/discordIdentityRefresh). */
  discordAvatarCheckedAt: text('discord_avatar_checked_at'),
  email: text('email'),
  lastLoginAt: text('last_login_at'),
  // Long-lived per-user plugin token. The RuneLite plugin stores this once and uses it
  // across events — the server resolves the active event/team/player row at request
  // time using the user's clan_members + the current in-game RSN sent with each call.
  // Rotated by the user from /profile if leaked. Nullable for legacy users; lazily
  // generated the first time the user opens the plugin section.
  // The plugin's credential, and it identifies a PERSON — not a person on a site.
  //
  // One token, every clan. The plugin sends it to whichever clan's host it is talking to, and the
  // clan comes from that host; the token itself says only who is holding it. That is what lets one
  // client follow someone into a second clan without re-linking, and what makes their history one
  // history rather than one per site.
  //
  // Extra credentials for the same person live in `plugin_links` — device links, and the tokens
  // inherited from separate instances at import. They resolve to the same person, and are meant to
  // be retired once that person's client has been handed this one.
  // RETIRED: never written or read any more — tokens live only as pluginTokenHash. Rows from before
  // still hold a plain value until the follow-up erase migration (shipped one release after 0166, so
  // the older slot mid-switch is already hash-only). Dropping the column is a later contract.
  pluginToken: text('plugin_token'),
  // SHA-256 (hex) of the person's account token — what a request is looked up by. A token is a
  // password: stored in the clear, a database or backup leak handed out every account's plugin access.
  pluginTokenHash: text('plugin_token_hash'),
  // FIRST RUN. Two columns and no step counter, because every step's done-ness is a fact that
  // already exists elsewhere — an accounts row, a live seat, a plugin ping — and storing a number
  // beside those facts would be a second answer free to disagree with them. What is genuinely not
  // derivable is intent: that they are finished, and which steps they chose to pass on.
  //
  // On the login rather than the person: the flow is a login-time experience, the session hands us
  // userId directly, and the token the plugin step gives out lives on this row too. A human with two
  // logins would see it twice, which is the cheaper wrong answer.
  onboardingCompletedAt: text('onboarding_completed_at'),
  /** JSON array of step keys they skipped. Text, so adding a step is not a type change. */
  onboardingSkipped: text('onboarding_skipped').notNull().default('[]'),
  // WHY THEY CAME: 'owner' | 'member' | 'solo' (or null, not asked yet). The third thing that is
  // genuinely not derivable, and the one the flow most needed — on a first login there is nothing to
  // infer it from, which is exactly why the same four steps were shown to a person starting a clan,
  // a person joining one, and a person who wants neither. The steps are the same facts either way;
  // what changes is which is the point, what the clan step OFFERS, and where finishing lands.
  //
  // Not a role and not a permission: it is what somebody said they were here to do, changeable at
  // any time, and nothing reads it but the flow.
  onboardingIntent: text('onboarding_intent'),
  // Guest-emission control, the user side: when true, this person's accounts do NOT broadcast their
  // non-bingo social notifications to clans they only guest in — except a whitelisted (account, clan)
  // in account_clan_emission. Their member clan and bingo evidence are never affected. See
  // lib/emissionRouting.
  // DEFAULT ON: a clan you merely guest in stays quiet until you say otherwise.
  //
  // true = QUIET in guest clans. It DEFAULTS TO TRUE (drizzle/0263): nothing posts in a clan where the
  // person only guests until they switch it on in Settings ("Post my drops and levels in clans where
  // I am a guest" — the UI shows the inverse of this column), or allow one clan from a character's
  // page. The clan's own veto ("Only announce your own members") still wins. History: 0080 quiet,
  // 0086 announce, 0264 quiet again.
  blockGuestEmissions: boolean('block_guest_emissions').notNull().default(false),
  // Level / XP milestone posts (lib/levelRules). On the LOGIN, like the guest toggle above and the
  // personal webhooks, so the choice follows the person into every clan.
  //   level_posts_clan  'clan' | 'ninetyNinesAndMax' | 'off' — what of the clan's level rules this
  //                     person's clan-channel posts follow. Stricter only; 'clan' is the default.
  //   level_rules       JSON MilestoneRules for their OWN webhooks; NULL = the defaults.
  levelPostsClan: text('level_posts_clan').notNull().default('clan'),
  levelRules: text('level_rules'),
  // What this person's plugin posts (lib/notifyPrefs): JSON NotifyPrefs, NULL = never set (the plugin
  // uploads its old RuneLite settings once, then it's edited on /settings).
  notifyPrefs: text('notify_prefs'),
  // Anvil Supporter checkout ref: the `?ref=` token on this person's Supporter checkout link. Gumroad
  // echoes it back on the sale, which is how a purchase finds its buyer. Same job as hosts.gumroadRef,
  // for the personal subscription. Created on first checkout (lib/supporter).
  supporterRef: text('supporter_ref'),
  /** Public invite code for /r/<code> (lib/referrals). Not the checkout ref, which stays private. */
  referralCode: text('referral_code'),
  // How their Supporter name looks (lib/supporterStyle SupporterStyle, JSON): a preset gradient
  // (Champion+) or their own stops (Patron). NULL = the tier's default. Re-checked against the tier
  // in force on every read, so a lapsed Patron's custom colours fall back without a write.
  supporterStyle: text('supporter_style'),
  // Post "<name> became an Anvil <tier>" in the Anvil Discord when their membership starts
  // (lib/anvilDiscord). Default on; a toggle on /profile turns it off.
  announceSupporter: boolean('announce_supporter').notNull().default(true),
  // On the public supporters wall (/supporter, lib/supporterWall) under a verified character. Default on;
  // a toggle in Settings → Supporter takes them off (drizzle/0255).
  supporterWall: boolean('supporter_wall').notNull().default(true),
  // Show their Supporter colours (and a Patron's star) on their characters' names in normal game chat,
  // for other Anvil plugin users (GET /api/plugin/chat-flair). Default on; a toggle turns it off.
  gameChatFlair: boolean('game_chat_flair').notNull().default(true),
  // What the in-game chat feed shows this person (lib/chatFeedRules ChatFeedPrefs, JSON). NULL = the
  // defaults. The plugin holds only the master switch; everything finer lives here.
  chatFeedPrefs: text('chat_feed_prefs'),
  /** The newest release this login was shown in the plugin's login brief (lib/releases). */
  seenReleaseId: integer('seen_release_id'),
  // The one welcome DM from Anvil's bot (lib/welcomeDm): stamped only when it was actually delivered,
  // so someone the bot couldn't reach yet is tried again after they join the Anvil Discord.
  welcomedAt: timestamp('welcomed_at', { withTimezone: true }),
  // Their answer to "DM me important updates?" (lib/welcomeDm): 'yes' | 'no', NULL = never asked or
  // not answered, which counts as no. Only 'yes' ever gets a notice by DM.
  anvilDms: text('anvil_dms'),
  /** Alerts when someone this person follows goes live (lib/liveFollow). On unless they turn it off. */
  liveAlerts: boolean('live_alerts').notNull().default(true),
  // Play a sound when a new notice lands while the site is open (lib/notices). Off by default.
  noticeSound: boolean('notice_sound').notNull().default(false),
  // The newest What's new entry (lib/whatsNew, by id) this person has seen, for the bell (lib/notices).
  // NULL = not set yet: the first bell poll sets it to the newest entry, so nobody gets the back-catalogue.
  whatsNewSeen: text('whats_new_seen'),
}, (table) => [
  uniqueIndex('users_supporter_ref_unique').on(table.supporterRef),
  uniqueIndex('users_referral_code_unique').on(table.referralCode),
  uniqueIndex('users_plugin_token_unique').on(table.pluginToken),
  uniqueIndex('users_plugin_token_hash_unique').on(table.pluginTokenHash),
  index('users_player_idx').on(table.playerId),
]);

// Board-scoped staff grants. A row means `userId` may do ONE job on `eventId` without holding the
// clan-wide role for it — the per-board alternative to 'editor' (authoring) and 'treasurer' (money).
// Enforced by verifyTileEditorForEvent / verifyEventTreasurer (auth.ts) and managed via
// lib/eventEditors. Cascades away with either the event or the user. The table kept its original
// name from when authoring was the only board-scoped job.
export const eventEditors = pgTable('event_editors', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // 'editor' = author this board's tiles. 'treasurer' = collect its fees and run its payouts.
  // One row per (event, user, role): the same person can hold both jobs on one board.
  role: text('role').notNull().default('editor'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  // The admin who granted this (audit only; nullable for system/backfill rows).
  grantedByUserId: integer('granted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
}, (table) => [
  uniqueIndex('event_editors_event_user_role_unique').on(table.eventId, table.userId, table.role),
  index('event_editors_user_idx').on(table.userId),
]);

/**
 * A link that hands ONE board job (event_editors) to whoever the admin sends it to, for a helper who is
 * not in this clan. The people picker only offers the clan's own people, on purpose: an admin must not
 * browse everyone on Anvil. Used once, good for a week, and can be turned off (lib/eventStaffInvites).
 */
export const eventStaffInvites = pgTable('event_staff_invites', {
  id: serial('id').primaryKey(),
  token: text('token').notNull(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  // The job, as event_editors.role: 'editor' | 'treasurer'.
  role: text('role').notNull(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
  usedByUserId: integer('used_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  revokedAt: text('revoked_at'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
}, (table) => [
  uniqueIndex('event_staff_invites_token_unique').on(table.token),
  index('event_staff_invites_event_idx').on(table.eventId),
]);

export const weeklyCompetitions = pgTable('weekly_competitions', {
  id: serial('id').primaryKey(),
  // The clan that owns this row. Added by the multi-clan conversion; every query on this table
  // must be scoped by it.
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  type: text('type').notNull(), // 'skill' | 'boss'
  metric: text('metric').notNull(), // e.g. 'attack', 'zulrah'
  title: text('title').notNull(),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  // Item hunts / Boss Rushes: their drop screenshots go 90 days after the end, owners and admins
  // reminded first (lib/huntMediaRetention, same rules as an event's: lib/eventMediaRetentionRules).
  mediaPurgedAt: text('media_purged_at'),
  mediaPurgeNoticeAt: text('media_purge_notice_at'),
  mediaPurgeFinalNoticeAt: text('media_purge_final_notice_at'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  /** A start waiting on everyone's starting stats: when it was first due (lib/weeklyStart). Null when not held. */
  startHeldFrom: text('start_held_from'),
  createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
  status: text('status').notNull().default('upcoming'), // 'upcoming' | 'active' | 'completed'
  // Whether auto-enrollment sweeps in guests (clan_members.is_guest = 1) alongside full members.
  // Per-competition, set at creation and default ON — a weekly is a clan-wide activity and most
  // clans want everyone on the roster racing. Turn it off for a members-only comp. Supersedes the
  // old clan-wide `weekly_track_guests` setting, which now only seeds the create form's default;
  // competitions that predate this column were backfilled from it (migration 0043).
  includeGuests: integer('include_guests').notNull().default(1),
  /**
   * Coffer prizes for the top finishers, as JSON — see lib/weeklyPrizes.
   *
   * The same ladder shape a mission uses, because it is the same question asked of a different
   * scoreboard: what does first get, what does second get, and what happens when the pot cannot
   * pay. Null on the competitions that are played for the bragging rights, which is most of them.
   */
  prizes: text('prizes'),
  /**
   * Set once, when the prizes for this competition have been reserved against the coffer. The
   * settle pass runs on every tick over every finished competition, and a second pass must not mint
   * a second set of awards — this is the flag that makes it idempotent.
   */
  prizesSettledAt: text('prizes_settled_at'),
  /** When the results were posted. Null on a finished competition still waiting on its final reads
   *  (lib/weeklyFinish settleFinished): results wait until every entrant is read after the end, or 2 hours. */
  resultsPostedAt: text('results_posted_at'),
  /**
   * How the competition is scored (lib/competitionTeams):
   *  - 'solo'  — everyone for themselves, the original SOTW/BOTW;
   *  - 'teams' — participants are split into weekly_competition_teams and team totals are ranked;
   *  - 'clans' — clan vs clan: the host plus every clan that accepted an invite
   *              (weekly_competition_clans) race, and clan totals are ranked.
   * Individual standings still exist in every mode; teams/clans add a ranking on top.
   */
  mode: text('mode').notNull().default('solo'),
  /**
   * Teams mode only: a participant enrolled after the teams were set (a late joiner, or someone the
   * roster sweep picks up mid-week) is dropped into the smallest team. Off leaves them unassigned
   * for an admin to place; unassigned players count individually but for no team.
   */
  teamLateJoin: boolean('team_late_join').notNull().default(true),
  // Stamped once the halfway Discord post (team/clan standings) has gone out — makes it idempotent.
  halfwayPostedAt: text('halfway_posted_at'),
  /**
   * Who from the HOST clan is entered: 'all' (every roster member, swept in automatically — the
   * default) or 'selected' (only the people an admin adds). Each partner clan makes the same choice
   * for its own side on weekly_competition_clans.entrants.
   */
  hostEntrants: text('host_entrants').notNull().default('all'),
  /** Members enter themselves from the competition's page (lib/weeklySignups); used with hostEntrants 'selected'. */
  selfSignup: boolean('self_signup').notNull().default(false),
  /** gp owed by each person who signs up; null = free. */
  entryFee: bigint('entry_fee', { mode: 'number' }),
  /** Settled entry fees go into the clan coffer and are paid out on top of the prize ladder (lib/weeklyPrizes feePlaces). */
  feesToPrizes: boolean('fees_to_prizes').notNull().default(false),
  /** Hold the prizes while anyone in a paying place still owes their entry fee (lib/weeklyPrizeSettle). */
  feeGatesPrize: boolean('fee_gates_prize').notNull().default(true),
  /**
   * Which game counts (lib/competitionGame): 'main' (the main game, the default), 'main+hardcore' (main
   * game and Hardcore Worlds characters together: same rates), or one mode key from lib/worldModes on
   * its own ('hardcore', 'leagues', 'deadman', …): only that mode's worlds and hiscores count.
   */
  countsOn: text('counts_on').notNull().default('main'),
  /** What the prizes are paid in: 'gp' (the main game coffer) or 'hcw' (the clan's Hardcore Worlds coffer). */
  prizeCurrency: text('prize_currency').notNull().default('gp'),
  /** A Discord role the start and/or results post pings (a role id from the clan's server); null = no ping. */
  pingRoleId: text('ping_role_id'),
  pingOnStart: boolean('ping_on_start').notNull().default(false),
  pingOnEnd: boolean('ping_on_end').notNull().default(false),
  /** Whether the host clan's Discord gets the start post and the results post at all. A partner clan always does. */
  postOnStart: boolean('post_on_start').notNull().default(true),
  postOnEnd: boolean('post_on_end').notNull().default(true),
  /**
   * Item hunt only (type 'hunt'): the hunt's rules as JSON, lib/itemHunt HuntConfig. The targets,
   * where each one counts from, the rule, and what the standings show beside the count. `metric`
   * then holds the targets as words. Null on every other kind.
   */
  hunt: text('hunt'),
  /**
   * A run boss (Doom, Sol Heredit, Zuk, Jad) counted by its waves instead of its kills, as JSON
   * (lib/runCount RunCount). Scored from the plugin's run reports, never the hiscores. Null = kills.
   */
  runCount: text('run_count'),
});

/** A team inside a teams-mode weekly competition. Members are weekly_participants.team_id. */
export const weeklyCompetitionTeams = pgTable('weekly_competition_teams', {
  id: serial('id').primaryKey(),
  competitionId: integer('competition_id').notNull().references(() => weeklyCompetitions.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  // Hex colour, e.g. '#d4a017'. Shown as the team's chip on the site and in Discord.
  colour: text('colour').notNull().default('#d4a017'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('weekly_competition_teams_comp_idx').on(table.competitionId),
]);
export type WeeklyCompetitionTeam = typeof weeklyCompetitionTeams.$inferSelect;

/**
 * Clan vs clan: a clan invited into another clan's weekly competition. Same shape and rules as
 * event_cohosts — the host invites by slug, an admin+ (clan_staff) of the INVITED clan accepts or
 * declines. The host clan itself has no row; it is weekly_competitions.clan_id.
 */
export const weeklyCompetitionClans = pgTable('weekly_competition_clans', {
  id: serial('id').primaryKey(),
  competitionId: integer('competition_id').notNull().references(() => weeklyCompetitions.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  // 'pending' | 'accepted' | 'declined'
  status: text('status').notNull().default('pending'),
  // This clan's side: 'all' members (entered automatically once accepted) or 'selected' people its
  // owner/admin picks. Nobody is entered while the invite is pending.
  entrants: text('entrants').notNull().default('all'),
  invitedByUserId: integer('invited_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  decidedAt: text('decided_at'),
}, (table) => [
  uniqueIndex('weekly_competition_clans_comp_clan_unique').on(table.competitionId, table.clanId),
  index('weekly_competition_clans_clan_status_idx').on(table.clanId, table.status),
]);
export type WeeklyCompetitionClan = typeof weeklyCompetitionClans.$inferSelect;

/**
 * Anti-spam: clan `clanId` blocked clan `blockedClanId` (lib/clanBlocks). Every cross-clan invite
 * from the blocked clan — weekly clan-vs-clan and event co-host — is refused silently; the blocker
 * can't invite the blocked clan either until it unblocks.
 */
export const clanBlocks = pgTable('clan_blocks', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  blockedClanId: integer('blocked_clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  blockedByUserId: integer('blocked_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('clan_blocks_pair_unique').on(table.clanId, table.blockedClanId),
  index('clan_blocks_blocked_idx').on(table.blockedClanId),
]);

export const weeklyParticipants = pgTable('weekly_participants', {
  id: serial('id').primaryKey(),
  competitionId: integer('competition_id').notNull().references(() => weeklyCompetitions.id, { onDelete: 'cascade' }),
  // clanMemberId links back to the global roster so leaderboards can deduplicate
  // when an RSN is renamed. Kept nullable to support legacy rows and guest-only participants.
  clanMemberId: integer('clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  rsn: text('rsn').notNull(),
  // Lowercased/whitespace-collapsed copy used for uniqueness. OSRS names are case-insensitive,
  // so two casings of the same name would otherwise create duplicate enrollments.
  rsnNormalized: text('rsn_normalized').notNull(),
  baselineValue: integer('baseline_value'),
  currentValue: integer('current_value'),
  lastUpdated: text('last_updated'),
  // Set when a single stat fetch records an implausibly large jump (XP/KC gained in
  // one tick that exceeds the max plausible rate — see src/lib/gainsValidation.ts).
  // The usual cause is OSRS hiscores flushing a pre-event grind on logout, sweeping
  // pre-comp progress into the gain. Flag persists until an admin corrects the
  // baseline. flagReason carries a human-readable summary for the admin UI tooltip.
  flagged: integer('flagged').notNull().default(0),
  flagReason: text('flag_reason'),
  // Admin override: when 1, keep this participant on the leaderboard even if their clan_member
  // has left the CC. Default 0 means a leaver is dropped from the standings (and the headcount)
  // for the rest of the comp. Lets mods re-include someone who left by accident.
  keepIfLeft: integer('keep_if_left').notNull().default(0),
  // Teams mode: the team this participant scores for (null = unassigned).
  teamId: integer('team_id').references(() => weeklyCompetitionTeams.id, { onDelete: 'set null' }),
  // Clans mode: the clan this participant scores for. Null = the host clan (and always null in
  // solo/teams mode), so every pre-existing row stays correct without a backfill.
  clanId: integer('clan_id').references(() => clans.id, { onDelete: 'cascade' }),
  // When this participant's gain last went UP (not merely re-read). Drives the "who reached the
  // total first" tie-break: a team's total was reached at the latest of its members' gainAt.
  gainAt: text('gain_at'),
  // The player opted out of THIS competition. The row stays (so the roster sweep doesn't put them
  // back) but they are off every board and headcount; opting back in clears it.
  optedOut: boolean('opted_out').notNull().default(false),
  // The hiscores table this character is scored from (lib/modeHiscores names, e.g. 'hardcore_mains');
  // null = the main game's. Set when the character is first read, then fixed for the competition.
  hiscoresTable: text('hiscores_table'),
  // When the character left the save it was scored on (a Hardcore Worlds death: reset or converted to
  // the main game). It keeps what it gained up to then and scores nothing after.
  stoppedAt: text('stopped_at'),
  /**
   * A wave-counted competition (lib/runCount): the game's own lifetime wave counter when this entrant's
   * first run was credited (`start`), and the waves cleared in the runs credited since (`raw`). At the
   * end the waves can't add up to more than the counter rose (lib/weeklyRunCheck).
   */
  runCheck: jsonb('run_check').$type<{ start?: number; raw: number }>(),
  // A sign-up's entry fee (lib/weeklySignups), in an event fee's states (lib/feeRules):
  // null status = no fee; else 'pending' | 'collected' | 'confirmed'.
  enteredByUserId: integer('entered_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  feeAmount: bigint('fee_amount', { mode: 'number' }),
  feeStatus: text('fee_status'),
  feeCollectedByUserId: integer('fee_collected_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  feeCollectedAt: text('fee_collected_at'),
  feeConfirmations: jsonb('fee_confirmations').$type<{ userId: number; at: string }[]>(),
  feeConfirmedByUserId: integer('fee_confirmed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  feeConfirmedAt: text('fee_confirmed_at'),
  /** This fee has been credited to the clan coffer (competition.feesToPrizes), so an undo takes it back out. */
  feeInCoffer: boolean('fee_in_coffer').notNull().default(false),
  // A competition over several bosses or skills: each key's count at the start and now (lib/weeklyMetric
  // effectiveMetricParts). baselineValue/currentValue stay the sums the standings rank by. Null on a
  // single-metric competition, on rows captured before this, and once staff correct a baseline by hand.
  baselineParts: jsonb('baseline_parts').$type<Record<string, number>>(),
  currentParts: jsonb('current_parts').$type<Record<string, number>>(),
  // An item hunt (v2): each row's "Closest to it" stat at the start and now, by "boss:<key>" /
  // "skill:<key>" (lib/itemHunt rowStatKeys), read off the same hiscores reads as the values above
  // (lib/huntRowStats). Null on every other competition and on v1 hunts.
  huntBaseline: jsonb('hunt_baseline').$type<Record<string, number>>(),
  huntCurrent: jsonb('hunt_current').$type<Record<string, number>>(),
  // Boss Rush (an item hunt with rule 'rush', lib/bossRushRules): kills the plugin saw during it, the last
  // count it pushed per boss key ({key: [kc, atMs]}), and deaths at a rush boss (the last one's time
  // so a death reported twice counts once). Zero / null on every other competition.
  rushKc: integer('rush_kc').notNull().default(0),
  // Kills the plugin reported per target name (lib/itemHuntDb creditRushKills).
  rushSeen: jsonb('rush_seen').$type<Record<string, number>>(),
  rushDeaths: integer('rush_deaths').notNull().default(0),
  rushDeathAt: text('rush_death_at'),
  // Points staff added or took off by hand (lib/itemHuntDb adjustRushPoints).
  rushAdjust: integer('rush_adjust').notNull().default(0),
  /** Item hunts and Boss Rushes: each time the seat's value rose, [when (epoch ms), by how much]. What a
   *  rush plays its kills back in order from, so a death only takes what the player had then. */
  valueLog: jsonb('value_log').$type<[number, number][]>(),
  /** The per-boss split as the HISCORES alone show it (no plugin live overlay): what a rush checks plugin kills against. */
  hiscoresParts: jsonb('hiscores_parts').$type<Record<string, number>>(),
  /** When this entrant was read from the hiscores AFTER the competition ended (lib/weeklyFinalRead). */
  finalReadAt: text('final_read_at'),
  // Each raid the plugin saw them finish during the rush, [[key, atMs], ...]: Clan Synergy (lib/bossRushRules rushSynergy).
  rushRaids: jsonb('rush_raids').$type<[string, number][]>(),
  /** Staff corrections to the gain (XP or KC) of a skill or boss week, summed from weekly_corrections
   *  rows still in force (lib/weeklyCorrections). Added on top of current - baseline wherever standings are read. */
  gainAdjust: integer('gain_adjust').notNull().default(0),
}, (table) => [
  index('weekly_participants_team_idx').on(table.teamId),
  uniqueIndex('weekly_participant_unique').on(table.competitionId, table.rsnNormalized),
  index('weekly_participants_comp_id_idx').on(table.competitionId),
  index('weekly_participants_clan_member_id_idx').on(table.clanMemberId),
]);

/**
 * Boss Rush: proof for kills the hiscores cannot vouch for (Tormented Demons, Demonic gorillas): the
 * plugin's screenshot of a player's 1st kill at such a target and every 25th after. Staff look at
 * them beside the count; they score nothing themselves. Purged 90 days after the rush, like the rest.
 */
export const rushKillShots = pgTable('rush_kill_shots', {
  id: serial('id').primaryKey(),
  competitionId: integer('competition_id').notNull().references(() => weeklyCompetitions.id, { onDelete: 'cascade' }),
  participantId: integer('participant_id').notNull().references(() => weeklyParticipants.id, { onDelete: 'cascade' }),
  clanMemberId: integer('clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  target: text('target').notNull(),
  /** Which kill at the target this is (1, 25, 50…), by the plugin's count. */
  killNumber: integer('kill_number').notNull(),
  occurredAt: text('occurred_at').notNull(),
  proofKey: text('proof_key'),
  screenshotUrl: text('screenshot_url'),
  cleanScreenshotUrl: text('clean_screenshot_url'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('rush_kill_shots_comp_idx').on(table.competitionId, table.participantId),
  uniqueIndex('rush_kill_shots_proof_key_unique').on(table.proofKey).where(sql`proof_key is not null`),
]);

/**
 * Boss Rush loot value (lib/bossRushRules loot): one row per drop the plugin priced at a rush target
 * while the rush ran. `gp` is the client's own total; `items` ([id, qty]) come from a plugin that sends
 * them, and are priced here at the market as the rush began. `removedAt`: staff took it out.
 */
export const rushLoot = pgTable('rush_loot', {
  id: serial('id').primaryKey(),
  competitionId: integer('competition_id').notNull().references(() => weeklyCompetitions.id, { onDelete: 'cascade' }),
  participantId: integer('participant_id').notNull().references(() => weeklyParticipants.id, { onDelete: 'cascade' }),
  clanMemberId: integer('clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  source: text('source').notNull(),
  gp: bigint('gp', { mode: 'number' }).notNull(),
  items: jsonb('items').$type<[number, number][]>(),
  occurredAt: text('occurred_at').notNull(),
  removedAt: text('removed_at'),
  /** 'counted' (scores) or 'review' (a big or unverifiable drop waiting for staff). */
  status: text('status').notNull().default('counted'),
  /** Why it was held or trimmed, in words. */
  flagReason: text('flag_reason'),
  /** A raid chest: the time (ms) of the counted completion it belongs to. */
  raidAt: bigint('raid_at', { mode: 'number' }),
  /** A big drop's screenshot, uploaded by the plugin under this key (POST /api/plugin/facts/proof). */
  proofKey: text('proof_key'),
  screenshotUrl: text('screenshot_url'),
  cleanScreenshotUrl: text('clean_screenshot_url'),
  decidedBy: integer('decided_by'),
  decidedAt: text('decided_at'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('rush_loot_comp_idx').on(table.competitionId, table.participantId),
  uniqueIndex('rush_loot_proof_key_unique').on(table.proofKey).where(sql`proof_key is not null`),
]);

/**
 * Boss Rush: a counted death's screenshot, for the player and staff to look back on (a dispute, a
 * laugh). One row per death the rush took points for; the plugin uploads the frame under proof_key
 * (POST /api/plugin/facts/proof). Pictures go 90 days after the rush ends, like a bingo's.
 */
export const rushDeathShots = pgTable('rush_death_shots', {
  id: serial('id').primaryKey(),
  competitionId: integer('competition_id').notNull().references(() => weeklyCompetitions.id, { onDelete: 'cascade' }),
  participantId: integer('participant_id').notNull().references(() => weeklyParticipants.id, { onDelete: 'cascade' }),
  clanMemberId: integer('clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  occurredAt: text('occurred_at').notNull(),
  /** What killed them, when the plugin knew. */
  source: text('source'),
  /** 'poison' | 'venom' when they died poisoned (source is then the likely culprit), else the killer's kind. */
  sourceKind: text('source_kind'),
  proofKey: text('proof_key'),
  screenshotUrl: text('screenshot_url'),
  /** The frame as the plugin took it, before the site drew its stamp (lib/huntStamp). */
  cleanScreenshotUrl: text('clean_screenshot_url'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  /** Staff took this death out (lib/weeklyCorrections); it no longer costs points. Undo clears it. */
  removedAt: text('removed_at'),
}, (table) => [
  index('rush_death_shots_comp_idx').on(table.competitionId, table.participantId),
  uniqueIndex('rush_death_shots_proof_key_unique').on(table.proofKey).where(sql`proof_key is not null`),
]);

/**
 * Staff corrections to a weekly (lib/weeklyCorrections): every one with its reason, who made it, and
 * whether it was undone. Nothing is overwritten: the standings read the rows still in force.
 *   kind 'gain'        a skill or boss week's gain, +/- `delta` (XP or KC)
 *   kind 'kc'          a Boss Rush entrant's kill count, +/- `delta`
 *   kind 'deaths'      a Boss Rush entrant's deaths with no screenshot row, +/- `delta`
 *   kind 'death_shot'  one counted death taken out; `ref` = rush_death_shots.id
 *   kind 'raid_kill'   one raid kill taken out; `ref` = "target|atMs" from rush_raids
 */
export const weeklyCorrections = pgTable('weekly_corrections', {
  id: serial('id').primaryKey(),
  competitionId: integer('competition_id').notNull().references(() => weeklyCompetitions.id, { onDelete: 'cascade' }),
  participantId: integer('participant_id').notNull().references(() => weeklyParticipants.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  ref: text('ref'),
  delta: integer('delta').notNull().default(0),
  reason: text('reason').notNull(),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  undoneAt: text('undone_at'),
  undoneByUserId: integer('undone_by_user_id').references(() => users.id, { onDelete: 'set null' }),
}, (table) => [
  index('weekly_corrections_comp_idx').on(table.competitionId, table.participantId),
]);

/**
 * A drop in an item hunt (lib/itemHunt, lib/itemHuntDb): the hunt's whole scoreboard.
 *
 * Two ways in. A PLUGIN report (origin 'plugin') is counted at once; it is the same report the
 * highlight feed reads, deduped by the client's own key plus the same-drop rule in lib/itemHunt.
 * A MANUAL proof (origin 'manual') is a screenshot with the kill count or XP at the drop: asked for
 * by the member ('pending' until staff decide) or added by staff (counted straight away).
 *
 * Keyed to the participant by name (rsn_normalized, as weekly_participants is) so a guest with no
 * seat can hold one; clan_member_id rides along where there is a seat.
 */
export const huntDrops = pgTable('hunt_drops', {
  id: serial('id').primaryKey(),
  competitionId: integer('competition_id').notNull().references(() => weeklyCompetitions.id, { onDelete: 'cascade' }),
  clanMemberId: integer('clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  rsn: text('rsn').notNull(),
  rsnNormalized: text('rsn_normalized').notNull(),
  /** Null only for a pet the plugin could not name. */
  itemId: integer('item_id'),
  itemName: text('item_name').notNull(),
  quantity: integer('quantity').notNull().default(1),
  source: text('source'),
  /** Kill count at the drop, or XP in stat_skill at the drop. One of them, or neither. */
  kc: integer('kc'),
  xp: bigint('xp', { mode: 'number' }),
  statSkill: text('stat_skill'),
  /** Where that number came from: 'reported' (the plugin), 'site' (our own reading then), 'stated' (a manual proof). */
  statBasis: text('stat_basis'),
  /** Manual proofs: the site's own reading for this character when the proof was sent, for the reviewer. */
  siteKc: integer('site_kc'),
  siteXp: bigint('site_xp', { mode: 'number' }),
  occurredAt: text('occurred_at').notNull(),
  /** 'plugin' | 'manual' */
  origin: text('origin').notNull(),
  /** 'counted' | 'pending' (a member's proof) | 'review' (a plugin report held for staff) | 'rejected' */
  status: text('status').notNull().default('counted'),
  /** Why a plugin report was held for staff (lib/itemHunt dropFlag), in words. */
  flagReason: text('flag_reason'),
  dedupKey: text('dedup_key').notNull(),
  screenshotUrl: text('screenshot_url'),
  /** The frame as the plugin took it, before the site drew its stamp on screenshotUrl (lib/huntStamp). */
  cleanScreenshotUrl: text('clean_screenshot_url'),
  note: text('note'),
  requestedByUserId: integer('requested_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  /** The approver's name as shown then: "manual proof (approved by Olive)". */
  decidedByName: text('decided_by_name'),
  decidedAt: text('decided_at'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  /** When this drop's Discord post was claimed (lib/huntDropPosts): set once, so it is never posted twice. */
  postedAt: text('posted_at'),
  /** That post, so a screenshot that lands later is added to it. */
  discordMessageId: text('discord_message_id'),
  /** Plugin drops: the key its screenshot is uploaded under (POST /api/plugin/facts/proof); a tombstone once used. */
  proofKey: text('proof_key'),
}, (table) => [
  uniqueIndex('hunt_drops_dedup_unique').on(table.competitionId, table.rsnNormalized, table.dedupKey),
  index('hunt_drops_comp_idx').on(table.competitionId, table.status),
  uniqueIndex('hunt_drops_proof_key_unique').on(table.proofKey).where(sql`proof_key is not null`),
]);
export type HuntDropRow = typeof huntDrops.$inferSelect;

/**
 * A clan's roster, reassembled: every seat with the account sitting in it.
 *
 * THE READ MODEL, not a compatibility shim. Roughly eighty files want exactly this join — "who is on
 * this clan's roster, and what do we know about their account" — and writing it out in each of them
 * would be the same query eighty times, with eighty chances to forget the clan filter.
 *
 * Reads come through here. WRITES GO TO THE REAL TABLES: `clanMemberships` for the seat (rank, kind,
 * left_at) and `accounts` for the account (rsn, verification, stat state). Declared `.existing()` so
 * Drizzle treats it as read-only and rejects an insert or update against it at compile time.
 *
 * Two columns clan_members carried are gone on purpose:
 *   is_guest   -> `kind`. An inverted flag is one typo away from granting membership; `kind` says
 *                 what it means in the direction it means it.
 *   discord_id -> join through the account's player. It was a stale denormalised copy that the old
 *                 schema already warned readers off.
 */
export const clanRoster = pgView('clan_roster', {
  // The seat. Same id the fifteen tables carrying clan_member_id have always pointed at.
  id: integer('id').notNull(),
  clanId: integer('clan_id').notNull(),
  accountId: integer('account_id').notNull(),
  // The PERSON who owns this account — null while nobody has claimed it, which is the normal state
  // of a roster entry for someone who has never logged in.
  playerId: integer('player_id'),

  // ── From the account ────────────────────────────────────────────────────────────────────
  rsn: text('rsn').notNull(),
  rsnNormalized: text('rsn_normalized').notNull(),
  accountHash: text('account_hash'),
  // Name-matched Discord id — a cache, subordinate to the account owner's proven OAuth link.
  discordId: text('discord_id'),
  previousRsns: text('previous_rsns'),
  isPrimary: integer('is_primary').notNull(),
  verifiedAt: text('verified_at'),
  verificationMethod: text('verification_method'),
  verifiedByUserId: integer('verified_by_user_id'),
  provisional: integer('provisional').notNull(),
  claimedAt: text('claimed_at'),
  status: text('status').notNull(),
  statusLastChecked: text('status_last_checked'),
  liveStats: text('live_stats'),
  liveStatsAt: text('live_stats_at'),
  liveStatKeyTimes: text('live_stat_key_times'),
  statsOverallXp: bigint('stats_overall_xp', { mode: 'number' }),
  statsMissStreak: integer('stats_miss_streak').notNull(),
  statsNextDueAt: text('stats_next_due_at'),
  // LEFT JOINed from account_stat_snapshots (drizzle/0088), so roster readers see it where it has
  // always been while the sweep stops rewriting it on every poll.
  statsLastSnapshot: text('stats_last_snapshot'),
  statsActivities: text('stats_activities'),

  // ── From the seat ───────────────────────────────────────────────────────────────────────
  kind: text('kind').notNull(),
  rank: text('rank'),
  source: text('source').notNull(),
  joinedAt: text('joined_at').notNull(),
  leftAt: text('left_at'),
  lastSeenInClan: text('last_seen_in_clan'),
  notes: text('notes'),
  pendingRole: text('pending_role'),
  // An event seat's one event (kind = 'event'); null otherwise. Appended to the view by 0205.
  eventId: integer('event_id'),
}).existing();

// Append-only history of what happened to clan_members rows: joined, left, returned,
// renamed, verified, claimed, merged, promoted, demoted. Powers the admin audit view
// and the Discord audit pings.
/**
 * An operator borrowing a clan's authority, for a while, on the record.
 *
 * Platform staff deliberately get NO clan write from being platform staff — that separation is the
 * whole point of the two axes. But an operator sometimes genuinely has to fix a clan's data, and the
 * two alternatives are both worse: give operators a standing clan grant (the conflation we refused),
 * or reach into the database by hand (which leaves no trace the clan can see).
 *
 * So the grant is explicit, narrow, and self-expiring:
 *   - it names a REASON, written into the clan's own audit log at grant time;
 *   - it EXPIRES, so forgetting to hand it back is not a permanent escalation;
 *   - it is capped at 'admin' — never 'owner', because the owner seat is the one thing an operator
 *     must not be able to take;
 *   - it is revocable at any time.
 *
 * VISIBLE TO THE CLAN. The audit entry lands in that clan's log, not in a separate operator log the
 * clan cannot read. An operator acting inside someone's clan without them being able to find out is
 * indistinguishable from a compromise.
 */
export const platformActAs = pgTable('platform_act_as', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  // The operator. A login, not a person: this is a capability exercised through one.
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // Capped at admin by the route that writes it. Stored so a narrower grant stays possible.
  role: text('role').notNull().default('admin'),
  reason: text('reason').notNull(),
  grantedAt: text('granted_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  // The whole point. A row past this is dead, whether or not anyone remembered to revoke it.
  expiresAt: text('expires_at').notNull(),
  revokedAt: text('revoked_at'),
}, (table) => [
  index('platform_act_as_lookup_idx').on(table.userId, table.clanId, table.expiresAt),
]);

/**
 * A clan asking ANVIL to fix a character — the only thing a clan can do about who owns one.
 *
 * Characters belong to people, and people cross clans. A clan admin used to be able to attach a
 * character to someone, take it off them, rename it or merge it, and every one of those wrote the
 * ACCOUNT — so one clan's call changed the person everywhere, in clans that never agreed to it. Clans
 * now manage their roster (seats) and nothing else; anything about the character itself is raised
 * here and decided by platform staff in /staff/reports.
 *
 * `kind`: 'wrong_owner' | 'rename' | 'merge' | 'claim_review' (a plugin/XP link a mod disputes) |
 * 'claim_request' (someone asked the clan to vouch for them) | 'wrong_clan' (the player says their
 * character is a member of the wrong clan; clan_id = the clan they're really in) | 'other'.
 */
export const characterReports = pgTable('character_reports', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  // The clan that raised it — context for staff, never authority over the outcome.
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'set null' }),
  reportedByUserId: integer('reported_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  // For a claim request: the person asking to be given the character.
  claimantPlayerId: integer('claimant_player_id').references(() => players.id, { onDelete: 'set null' }),
  kind: text('kind').notNull().default('other'),
  body: text('body'),
  // For a 'rename': the name the character should take. Staff apply it in one click
  // (lib/characterRename, which also absorbs a duplicate a roster sync made under that name).
  requestedRsn: text('requested_rsn'),
  status: text('status').notNull().default('open'), // 'open' | 'applied' | 'resolved' | 'dismissed' | 'reverted' (lib/characterReports)
  resolution: text('resolution'),
  resolvedByUserId: integer('resolved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  resolvedAt: text('resolved_at'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('character_reports_open_idx').on(table.status, table.createdAt),
  index('character_reports_account_idx').on(table.accountId),
]);

/**
 * A clan barring someone from ITSELF. Not from the platform.
 *
 * These are two different acts and they were one flag. `users.banned` is read by verifyUser, which
 * returns null for it — so the clan-side "ban" button removed the person from EVERY clan on the
 * deployment, and from the platform, on the authority of one clan's moderator. That was fine when a
 * clan owned its whole database; it is a privilege escalation now.
 *
 * So the clan level lives here: no seat, no re-application, no event entry IN THIS CLAN. It says
 * nothing about any other clan, and the person keeps their account, their profile and their history
 * everywhere — including the history they built here, which is theirs and also this clan's record.
 *
 * The platform level stays `players.banned`, set only from /staff. A clan surface that could reach
 * it would be the same bug wearing a different column.
 *
 * KEYED ON THE PERSON, not the account. Someone barred from a clan should not walk back in on an
 * alt — and the person is what the clan actually decided about. `accountId` records which account
 * occasioned it, for the log, and is deliberately not what the check reads.
 */
export const clanBans = pgTable('clan_bans', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  playerId: integer('player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
  // Which of their accounts prompted it. Context, not the key.
  accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  reason: text('reason'),
  bannedByUserId: integer('banned_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  bannedAt: text('banned_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  // Lifted rather than deleted, so "we un-banned them in March" survives as an answer.
  liftedAt: text('lifted_at'),
  liftedByUserId: integer('lifted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
}, (table) => [
  // One live ban per person per clan. Partial, so a lifted ban does not block a later one.
  uniqueIndex('clan_bans_live_unique').on(table.clanId, table.playerId).where(sql`lifted_at is null`),
  index('clan_bans_clan_idx').on(table.clanId),
]);

/**
 * A ban that outlives a deleted account (drizzle/0266, lib/deletedAccountBans).
 *
 * A ban is keyed on the person, and deleting an account deletes the person. What still recognises
 * the same human afterwards is the Discord account they sign in with, so that id is kept here with
 * the ban and NOTHING ELSE about them: no name, no email, no character.
 *
 *   scope 'platform'  that Discord account cannot sign in. clan_id is null.
 *   scope 'clan'      on that account's next sign-in the ban goes back onto the new person as an
 *                     ordinary clan_bans row and this row is deleted. `reason` is the clan's own
 *                     note, with the person's Discord id and name taken out of it.
 *
 * Staff lift one by deleting the row.
 */
export const bannedDiscordIds = pgTable('banned_discord_ids', {
  id: serial('id').primaryKey(),
  discordId: text('discord_id').notNull(),
  scope: text('scope').notNull(),
  clanId: integer('clan_id').references(() => clans.id, { onDelete: 'cascade' }),
  reason: text('reason'),
  bannedAt: text('banned_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  bannedByUserId: integer('banned_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  // One row per (discord_id, scope, clan_id): two partial indexes, because clan_id is null for a
  // platform ban and a plain unique index treats nulls as different.
  uniqueIndex('banned_discord_ids_platform_unique').on(table.discordId).where(sql`scope = 'platform'`),
  uniqueIndex('banned_discord_ids_clan_unique').on(table.discordId, table.clanId).where(sql`scope = 'clan'`),
  index('banned_discord_ids_clan_idx').on(table.clanId),
  check('banned_discord_ids_scope_check', sql`(${table.scope} = 'platform' AND ${table.clanId} IS NULL) OR (${table.scope} = 'clan' AND ${table.clanId} IS NOT NULL)`),
]);

/**
 * Someone asking to guest in a clan.
 *
 * Four paths used to create a guest seat as a side effect — a plugin login, an account link, a
 * verification check, a manual-review request — so turning up once put you on a roster nobody had
 * agreed to. Membership is granted, never assumed, and that has to include the guest tier or the
 * word means nothing.
 *
 * The request names an ACCOUNT, because a person applies with a character and which one matters: it
 * is the name that will appear on the clan's roster. It also carries the PERSON, so a clan ban —
 * which is per person — can refuse the request without the clan having to recognise the alt.
 */
export const clanJoinRequests = pgTable('clan_join_requests', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  playerId: integer('player_id').references(() => players.id, { onDelete: 'set null' }),
  // pending | approved | rejected | withdrawn
  status: text('status').notNull().default('pending'),
  message: text('message'),
  // 'web' | 'plugin' — worth keeping, because a request raised by logging in with the plugin means
  // something different to one someone typed.
  source: text('source').notNull().default('web'),
  requestedAt: text('requested_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  decidedAt: text('decided_at'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  decidedNote: text('decided_note'),
  // Set when the request is to play ONE event (a creator space's `approval` event, lib/eventEntry).
  // Approving it seats them and invites them to that event only. Null = a clan-wide request.
  eventId: integer('event_id').references(() => events.id, { onDelete: 'cascade' }),
}, (table) => [
  // One LIVE request per account per clan (per event, for an event-scoped one). Partial, so a
  // rejected one does not block asking again — people fall out with clans and make up.
  uniqueIndex('clan_join_requests_pending_unique')
    .on(table.clanId, table.accountId, sql`coalesce(${table.eventId}, 0)`)
    .where(sql`status = 'pending'`),
  index('clan_join_requests_clan_status_idx').on(table.clanId, table.status),
]);

/**
 * An invitation to an event.
 *
 * Addressable to a whole CLAN or one PERSON. The clan form is what makes clan-versus-clan work
 * without listing forty names; the person form covers a ringer, a guest caller, a friend.
 *
 * Exactly one of the two is set, enforced by a check constraint — a row naming both would be
 * ambiguous about what was invited, and a row naming neither invites nobody.
 */
export const eventInvites = pgTable('event_invites', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'cascade' }),
  playerId: integer('player_id').references(() => players.id, { onDelete: 'cascade' }),
  invitedByUserId: integer('invited_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  invitedAt: text('invited_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  note: text('note'),
}, (table) => [
  uniqueIndex('event_invites_clan_unique').on(table.eventId, table.clanId).where(sql`clan_id is not null`),
  uniqueIndex('event_invites_player_unique').on(table.eventId, table.playerId).where(sql`player_id is not null`),
]);

/**
 * A CO-HOST: a clan the host invited to help run one event, as a first-class relationship rather than
 * four hand-wired steps (an invite, a team, a clan tag, a staff seat). The host owns the board; a
 * co-host brings its own roster (a team tagged with its clanId) and its own staff (team_staff seats
 * granted to its admins), and holds no authority beyond that team. `teamId` is the team provisioned on
 * accept. Access for a co-host clan's members flows from an accepted row (lib/eventAccess), so no
 * duplicate event_invites row is needed.
 */
export const eventCohosts = pgTable('event_cohosts', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  // 'pending' — invited, not yet answered · 'accepted' — in, team provisioned · 'declined'
  status: text('status').notNull().default('pending'),
  // The team provisioned for this co-host on accept (null while pending / declined).
  teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
  invitedByUserId: integer('invited_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  acceptedByUserId: integer('accepted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  // The host lets this clan's staff (moderator and up, or anyone holding authoring there) work on the
  // board with them — author tiles, from the host's admin. Off by default: on a clan-v-clan board the
  // other side editing the tiles is a fairness question only the host can answer.
  staffCanEditBoard: boolean('staff_can_edit_board').notNull().default(false),
  // The host lets this clan's owner, admins and moderators change the event's settings
  // (lib/eventSettingsAccess). Apart from the tiles above: either, both or neither.
  staffCanEditSettings: boolean('staff_can_edit_settings').notNull().default(false),
  // What this co-host shows of the board in its OWN server (lib/discordPostPolicy
  // parsePartnerDiscordPrefs) — capped by what the host shares. Empty = everything the host shares.
  discordPrefs: jsonb('discord_prefs').$type<Record<string, unknown>>().notNull().default({}),
  // What this co-host may do with the tiles, action by action, and who in it (lib/cohostBoardAccess).
  // Empty = read from staff_can_edit_board, which every write keeps in step.
  boardAccess: jsonb('board_access').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  decidedAt: text('decided_at'),
}, (table) => [
  uniqueIndex('event_cohosts_event_clan_unique').on(table.eventId, table.clanId),
  index('event_cohosts_clan_status_idx').on(table.clanId, table.status),
]);
export type EventCohost = typeof eventCohosts.$inferSelect;

// One row per event per elapsed 24h "event day", written when that day's digest posts. `data` is the
// JSON snapshot of every participant's running counters (plugin deaths/loot/playtime, overall XP,
// per-boss KC) and each team's score + rank at that moment — the next day's digest diffs against
// it, and the end post reads the rank history for the comeback line. The row's existence is also the
// digest's idempotency latch (unique on event + day).
export const eventDaySnapshots = pgTable('event_day_snapshots', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  dayIndex: integer('day_index').notNull(),
  takenAt: text('taken_at').notNull(),
  data: text('data').notNull(),
}, (table) => [
  uniqueIndex('event_day_snapshots_event_day_unique').on(table.eventId, table.dayIndex),
]);

// One row per weekly competition per UTC day (lib/rankMoves): every entrant's rank as the day began,
// written once by the lifecycle tick, so the standings can say "▲3 today". `ranks` is JSON
// { rsnKey: rank } (lib/weeklyRsn), ranked the way the weekly board ranks (gain, then name).
export const weeklyDayRanks = pgTable('weekly_day_ranks', {
  id: serial('id').primaryKey(),
  competitionId: integer('competition_id').notNull().references(() => weeklyCompetitions.id, { onDelete: 'cascade' }),
  day: text('day').notNull(),
  takenAt: text('taken_at').notNull(),
  ranks: text('ranks').notNull(),
  /** `{ rsnKey: gained }` at the same moment (lib/weeklyDaily); null on rows from before it was kept. */
  gains: text('gains'),
}, (table) => [
  uniqueIndex('weekly_day_ranks_comp_day_unique').on(table.competitionId, table.day),
]);

// One row per event per HOUR (lib/eventHourly): each player's gains-so-far as five numbers plus each
// team's score, so the stats page can draw progress through the day. Kept tiny on purpose — see
// lib/eventDay HourSnapshotData. Hour 0 (the start) is all zeroes and never stored.
export const eventHourSnapshots = pgTable('event_hour_snapshots', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  hourIndex: integer('hour_index').notNull(),
  takenAt: text('taken_at').notNull(),
  data: text('data').notNull(),
}, (table) => [
  uniqueIndex('event_hour_snapshots_event_hour_unique').on(table.eventId, table.hourIndex),
]);

export const clanAuditLog = pgTable('clan_audit_log', {
  id: serial('id').primaryKey(),
  // The clan whose log this entry belongs in. Nullable only so the column could be added to existing
  // rows; every writer sets it. Not derivable from clanMemberId, because the entries that matter
  // most here — a role granted, an owner transferred — concern the clan rather than any one seat.
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'cascade' }),
  clanMemberId: integer('clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  eventType: text('event_type').notNull(),
  // Snapshots of relevant fields before/after the event, JSON-encoded. Examples:
  //   renamed: {"rsn":"OldName"}, {"rsn":"NewName"}
  //   verified: null, {"method":"plugin","accountHash":"…"}
  //   merged: {"mergedFromMemberId":42}, {"intoMemberId":17}
  oldValue: text('old_value'),
  newValue: text('new_value'),
  actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  notes: text('notes'),
  occurredAt: text('occurred_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('clan_audit_log_clan_idx').on(table.clanId, table.occurredAt),
  index('clan_audit_log_member_id_idx').on(table.clanMemberId),
  index('clan_audit_log_occurred_at_idx').on(table.occurredAt),
  index('clan_audit_log_event_type_idx').on(table.eventType),
]);

// Stat-delta verification: a Discord-linked user claims an RSN, we snapshot Hiscores XP
// per skill, ask them to gain ≥minDelta XP in any skill within the window, then re-poll.
// On success we mark the corresponding clanMember verified with method='stat_delta'.
export const verificationAttempts = pgTable('verification_attempts', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  rsn: text('rsn').notNull(),
  rsnNormalized: text('rsn_normalized').notNull(),
  // JSON: {"overall": 12345, "attack": 1000, ...}
  baselineSnapshot: text('baseline_snapshot').notNull(),
  minDelta: integer('min_delta').default(1000).notNull(),
  expiresAt: text('expires_at').notNull(),
  completedAt: text('completed_at'),
  succeeded: integer('succeeded').default(0).notNull(),
  failureReason: text('failure_reason'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('verification_attempts_user_id_idx').on(table.userId),
  index('verification_attempts_rsn_normalized_idx').on(table.rsnNormalized),
  index('verification_attempts_expires_at_idx').on(table.expiresAt),
]);

// Opt-in inbox for plugin-detected accounts. When a user authenticates the plugin with
// their Account Token and plays a RuneScape account that isn't yet attributed to anyone,
// the site records a suggestion here (it never auto-claims). The user then Adds (claims +
// verifies the clan_member) or Ignores (status → 'dismissed', so it isn't re-suggested) the
// account from /profile. One row per (user, rsn); accountHash captured when the plugin
// reports it so a proven Add survives a later in-game rename. An established roster account still
// requires the XP check or a moderator; merely reporting its public RSN never claims it.
export const detectedAccounts = pgTable('detected_accounts', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  rsn: text('rsn').notNull(),                       // display casing as last reported in-game
  rsnNormalized: text('rsn_normalized').notNull(),  // lowercased for the per-user uniqueness guard
  accountHash: text('account_hash'),                // stable Jagex id when the plugin reports it
  status: text('status').notNull().default('pending'), // 'pending' | 'dismissed' | 'released' (lib/accountRelease)
  detectedAt: text('detected_at').notNull(),
  lastSeenAt: text('last_seen_at').notNull(),       // bumped each time we see them play it
}, (table) => [
  uniqueIndex('detected_accounts_user_rsn_unique').on(table.userId, table.rsnNormalized),
  index('detected_accounts_user_id_idx').on(table.userId),
  index('detected_accounts_status_idx').on(table.status),
]);

/**
 * A character seen through somebody else's plugin: the account is claimed by one person, and a
 * different login's Account Token just played it. That happens innocently — siblings on one
 * RuneLite, a friend logging in at your PC — and it is also exactly what a wrong link looks like
 * from the other side. Nothing here changes ownership. It lets the owner see "also played from
 * another Anvil account", lets the player's plugin say the account is linked to somebody else
 * instead of tracking nothing in silence, and gives staff the evidence when either side disputes.
 *
 * One row per (account, login); `lastSeenAt` is refreshed at most every few hours (lib/accountSightings)
 * so a shared PC never turns the plugin's 30-second poll into a write.
 */
export const accountSightings = pgTable('account_sightings', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // Did the play carry the hash anchored on the account? Yes = really that character, logged in.
  hashMatched: integer('hash_matched').notNull().default(0),
  firstSeenAt: text('first_seen_at').notNull(),
  lastSeenAt: text('last_seen_at').notNull(),
}, (table) => [
  uniqueIndex('account_sightings_account_user_unique').on(table.accountId, table.userId),
  index('account_sightings_user_idx').on(table.userId),
]);

/**
 * The same sightings, one row per (account, login, UTC day) — what the fair-play check reads, so a
 * sighting counts only on the days it happened (an event window), not whenever the aggregate row
 * above was last touched. Only plays carrying the hash anchored on the account are recorded
 * (`hashMatched` 1; the fair-play check reads nothing else). `lastAt` is refreshed at most hourly.
 */
export const accountSightingDays = pgTable('account_sighting_days', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  day: text('day').notNull(),
  hashMatched: integer('hash_matched').notNull().default(0),
  firstAt: text('first_at').notNull(),
  lastAt: text('last_at').notNull(),
}, (table) => [
  uniqueIndex('account_sighting_days_unique').on(table.accountId, table.userId, table.day),
  index('account_sighting_days_account_day_idx').on(table.accountId, table.day),
]);

/**
 * "This is my account": a login asking for a character somebody else has claimed (lib/ownershipClaims).
 *
 * Nothing the plugin sends is proof (X-Account-Hash is client-supplied), so a claim starts
 * 'verifying': the claimant must pass the same XP-gain check account verification uses
 * (`verificationAttemptId`, verification_attempts). Only then is anybody told, and `mode` is set:
 *   - 'objection': the owner's claim is unverified / provisional and the owner was told in-site
 *     (`ownerNoticeId`, a user_notices row on their login). Unless they object by `deadlineAt`, it moves.
 *   - 'approval': the owner verified it. Only their yes moves it.
 *   - 'staff': the owner can't be told (no login), or said no — Anvil staff decide (`staffReportId`,
 *     a wrong-owner character report).
 * `status`: verifying → open → approved → transferring → transferred, or objected | declined | staff |
 * withdrawn | lapsed | expired. 'approved' waits (a live event holds the character); 'transferring' is
 * the lock one worker holds while it moves it. Every transition is a conditional UPDATE … RETURNING.
 * At most one claim per character is in flight (partial unique index).
 */
export const accountOwnershipClaims = pgTable('account_ownership_claims', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  claimantUserId: integer('claimant_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  claimantPlayerId: integer('claimant_player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
  ownerPlayerId: integer('owner_player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
  mode: text('mode'),
  status: text('status').notNull().default('verifying'),
  verificationAttemptId: integer('verification_attempt_id').references(() => verificationAttempts.id, { onDelete: 'set null' }),
  verifiedAt: text('verified_at'),
  ownerNoticeId: integer('owner_notice_id').references(() => userNotices.id, { onDelete: 'set null' }),
  staffReportId: integer('staff_report_id').references(() => characterReports.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  deadlineAt: text('deadline_at'),
  decidedAt: text('decided_at'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  /** Set while one worker holds the move ('transferring'); a stale one is unlocked by the sweep. */
  transferStartedAt: text('transfer_started_at'),
}, (table) => [
  uniqueIndex('account_ownership_claims_live_unique').on(table.accountId).where(sql`status in ('verifying', 'open', 'approved', 'transferring')`),
  index('account_ownership_claims_claimant_idx').on(table.claimantUserId),
  index('account_ownership_claims_owner_idx').on(table.ownerPlayerId),
]);

/**
 * A notice on the site for one login — the in-site record that somebody was told something (an
 * ownership claim on their character, its outcome). Shown on /settings/characters#claims; `readAt` once seen.
 * A Discord DM may also go out, but this row is what "the owner was told" means.
 */
/**
 * A trial to join a clan (lib/clanTrials): the clan's own checklist, which a staff member grades after
 * raiding with the applicant or watching their recording. Nothing in it is checked automatically.
 *
 * `sheet` is the clan's sheet AS IT WAS when the applicant sent it in, so editing the sheet later
 * never changes what an applicant was asked or how they were graded.
 * status: 'draft' (still choosing) | 'submitted' (waiting for staff) | 'passed' | 'failed' | 'withdrawn'.
 * One live trial (draft or submitted) per account per clan.
 */
export const clanTrials = pgTable('clan_trials', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  status: text('status').notNull().default('draft'),
  sheet: jsonb('sheet'),
  // { [raidId]: { way: 'staff' | 'recording', links: string[] } }
  entries: jsonb('entries').notNull().default({}),
  // From the applicant to staff: when they can raid, anything else.
  note: text('note'),
  // { [itemId]: 'done' | 'missed' | 'na' }, and staff notes per room { [sectionId]: text }.
  grades: jsonb('grades').notNull().default({}),
  notes: jsonb('notes').notNull().default({}),
  gradedByUserId: integer('graded_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  submittedAt: timestamp('submitted_at', { withTimezone: true }),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  // Staff's words to the applicant with the result.
  decidedNote: text('decided_note'),
  // The applicant's last change to their draft: a draft nobody touches closes by itself (lib/joining).
  updatedAt: timestamp('updated_at', { withTimezone: true }),
}, (table) => [
  uniqueIndex('clan_trials_live_unique').on(table.clanId, table.accountId).where(sql`status in ('draft', 'submitted')`),
  index('clan_trials_clan_status_idx').on(table.clanId, table.status),
]);

/**
 * A player asking to JOIN a clan (lib/recruit), from /clans or the plugin's Look up.
 *
 * Not `clan_join_requests`: that one asks for a GUEST SEAT on Anvil and approving it seats them. This
 * one is a person telling a recruiting clan "I want in": staff accept (Discord invite, trial), reply
 * or decline. Being accepted never puts anyone on the roster: membership is still the in-game list.
 *
 * Per PERSON: one open request per person per clan, whichever character they asked with.
 * status: 'open' | 'accepted' | 'declined' | 'withdrawn'. Timestamps are JS ISO strings.
 */
export const clanRecruitRequests = pgTable('clan_recruit_requests', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  playerId: integer('player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
  // The login that asked: notices and a DM go here.
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  // The character they asked with (checked against the clan's requirements).
  accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  // [{ q, a }]: the clan's questions as they were asked, and the answers.
  answers: jsonb('answers').notNull().default([]),
  status: text('status').notNull().default('open'),
  // Staff's words to the applicant (a reply, or with the decision). Shown to them on Anvil.
  staffReply: text('staff_reply'),
  repliedAt: text('replied_at'),
  decidedAt: text('decided_at'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => [
  uniqueIndex('clan_recruit_requests_open_unique').on(table.clanId, table.playerId).where(sql`status = 'open'`),
  index('clan_recruit_requests_clan_status_idx').on(table.clanId, table.status),
  index('clan_recruit_requests_player_idx').on(table.playerId),
]);

/**
 * Someone getting into a clan (lib/joining), one row per character per clan, kept through the whole
 * path (asked, trial, get them in): who on staff has them and what has been done. The ask is
 * `clan_recruit_requests` and the trial `clan_trials`; this only adds what neither can say.
 */
export const clanJoining = pgTable('clan_joining', {
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  takenByUserId: integer('taken_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  remindedAt: timestamp('reminded_at', { withTimezone: true }),
  invitedAt: timestamp('invited_at', { withTimezone: true }),
  invitedByUserId: integer('invited_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  // They pressed "I am online now", so staff can invite them in game.
  onlineAt: timestamp('online_at', { withTimezone: true }),
  // Staff stopped it after a yes or a pass: anything decided before this no longer counts.
  closedAt: timestamp('closed_at', { withTimezone: true }),
  // Staff let them try the trial again before the clan's own rule would.
  retryOk: boolean('retry_ok').notNull().default(false),
}, (table) => [primaryKey({ columns: [table.clanId, table.accountId] })]);

export const userNotices = pgTable('user_notices', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  refId: integer('ref_id'),
  title: text('title').notNull(),
  body: text('body').notNull(),
  createdAt: text('created_at').notNull(),
  readAt: text('read_at'),
}, (table) => [
  index('user_notices_user_idx').on(table.userId, table.readAt),
]);

/**
 * A clan owner handing the clan to one of its admins — a REQUEST with a 3-day hold, like changing a
 * bank PIN (lib/ownershipTransfers). During the hold the owner can cancel, the target can decline,
 * and Anvil staff (who see every pending one in /staff/ownership) can block it. When the hold runs
 * out the lifecycle tick moves ownership with lib/clanOwnership, if the target is still an admin.
 *
 * status: 'pending' | 'cancelled' | 'declined' | 'blocked' | 'completed'. One pending per clan.
 * Timestamps are JS ISO strings (like account_ownership_claims).
 */
export const clanOwnershipTransfers = pgTable('clan_ownership_transfers', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  fromUserId: integer('from_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  toUserId: integer('to_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  status: text('status').notNull().default('pending'),
  requestedAt: text('requested_at').notNull(),
  completesAt: text('completes_at').notNull(),
  /** When it left 'pending', and who moved it (null = the lifecycle tick). */
  decidedAt: text('decided_at'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  /** Why it was blocked / cancelled (a staff note, or the tick's own reason). */
  reason: text('reason'),
  /** Anvil staff looked and let it through: off the staff queue, but the hold still runs. */
  staffClearedAt: text('staff_cleared_at'),
  staffClearedByUserId: integer('staff_cleared_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => [
  uniqueIndex('clan_ownership_transfers_pending_unique').on(table.clanId).where(sql`status = 'pending'`),
  index('clan_ownership_transfers_status_idx').on(table.status, table.completesAt),
  index('clan_ownership_transfers_to_user_idx').on(table.toUserId),
]);

/**
 * A creator space Anvil staff build FOR a creator and hand over (lib/spaceHandovers): the space is
 * made with a staff member as its owner, boards are built in it like any space, and a single-use
 * claim link gives it to the creator. The claim moves ownership at once when the claimant's verified
 * Twitch / Kick / YouTube link is the channel it was prepared for, else it waits for staff to approve
 * the account. No 3-day hold: Anvil is the giver, and the proof or the approval is the check.
 *
 * status: 'open' (no claim yet) | 'pending' (claimed, awaiting staff) | 'claimed' | 'revoked'.
 * Only the claim token's SHA-256 is kept; the link is shown once, when made.
 */
export const spaceHandovers = pgTable('space_handovers', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  preparedByUserId: integer('prepared_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  /** 'twitch' | 'kick' | 'youtube', or null: no channel to prove, staff approve every claim. */
  platform: text('platform'),
  /** The channel as the platform knows it: Twitch login, Kick slug, YouTube @handle or channel id. */
  channel: text('channel'),
  /** Who it is for and why, for staff only. */
  note: text('note'),
  tokenHash: text('token_hash'),
  expiresAt: text('expires_at'),
  status: text('status').notNull().default('open'),
  claimantUserId: integer('claimant_user_id').references(() => users.id, { onDelete: 'set null' }),
  claimedAt: text('claimed_at'),
  decidedAt: text('decided_at'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
}, (table) => [
  uniqueIndex('space_handovers_token_unique').on(table.tokenHash),
  uniqueIndex('space_handovers_live_clan_unique').on(table.clanId).where(sql`status in ('open', 'pending')`),
  index('space_handovers_status_idx').on(table.status),
]);

/**
 * Which Anvil plugin build last played each character (the `X-Anvil-Plugin-Version` header), and when.
 *
 * A sidecar rather than columns on `accounts`: the plugin polls every 30 seconds and the accounts row
 * is the hot, wide one (see write-amplification notes in lib/roster). Written at most every few hours
 * per (account, version) by lib/pluginSeen, read by the tile viewer's "Before you start" checks
 * (lib/tileReadiness) — "your plugin is too old for this tile".
 */
/**
 * Platform staff looking at someone (lib/staffAccess): a clan's roster, a person's page, an RSN search.
 * Read-only views, but views of people, so each is written down: who looked, at what, when. One row
 * per staff member and target per ten minutes. Shown on /staff/audit and, to root, on the person page.
 */
export const staffAccessLog = pgTable('staff_access_log', {
  id: serial('id').primaryKey(),
  actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  /** lib/staffAccessRules STAFF_ACCESS_KINDS */
  kind: text('kind').notNull(),
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'cascade' }),
  playerId: integer('player_id').references(() => players.id, { onDelete: 'cascade' }),
  /** The search typed, for an RSN search. */
  term: text('term'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('staff_access_log_at_idx').on(t.at),
  index('staff_access_log_actor_idx').on(t.actorUserId, t.at),
  index('staff_access_log_player_idx').on(t.playerId, t.at),
]);

/**
 * Anvil staff's own notes about one clan or one person (lib/staffNotes): shown on /staff only. Kept out
 * of clan_audit_log on purpose, because a clan's own staff read that log (drizzle/0413).
 */
export const staffNotes = pgTable('staff_notes', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'cascade' }),
  playerId: integer('player_id').references(() => players.id, { onDelete: 'cascade' }),
  authorUserId: integer('author_user_id').references(() => users.id, { onDelete: 'set null' }),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('staff_notes_clan_idx').on(t.clanId, t.id),
  index('staff_notes_player_idx').on(t.playerId, t.id),
  check('staff_notes_one_target', sql`(${t.clanId} is null) <> (${t.playerId} is null)`),
]);

export const accountPluginSeen = pgTable('account_plugin_seen', {
  accountId: integer('account_id').primaryKey().references(() => accounts.id, { onDelete: 'cascade' }),
  pluginVersion: text('plugin_version').notNull(),
  seenAt: text('seen_at').notNull(),
});

// Long-lived plugin tokens issued to an admin after they've verified via the link flow.
// Distinct from per-event `eventParticipants.playerToken` (which scopes a player to one event/team).
// Used to authenticate admin-only plugin actions (clan-sync, etc). Not RSN-bound — the
// admin can use this token from any in-game character on their account.
export const pluginLinks = pgTable('plugin_links', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // RETIRED: never written (nullable since 0166); old values erased by the follow-up. See users.pluginToken.
  token: text('token'),
  // SHA-256 (hex) of the device token; see users.pluginTokenHash.
  tokenHash: text('token_hash'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  lastUsedAt: text('last_used_at'),
  revokedAt: text('revoked_at'),
  // drizzle/0363. Which plugin this sign-in is for: 'anvil' or 'reel' (lib/pluginClient decides what each may call).
  client: text('client').notNull().default('anvil'),
}, (table) => [
  uniqueIndex('plugin_links_token_unique').on(table.token),
  uniqueIndex('plugin_links_token_hash_unique').on(table.tokenHash),
  index('plugin_links_user_id_idx').on(table.userId),
]);

// Per-event sign-up. One row per (event, user) — a Discord account can only sign up once
// per event but may own multiple roster seats; `clanMemberId` is the single RSN they chose
// to play this event with (the bingo only tracks that account). `profileData` is a frozen
// snapshot of the responses captured at submit time, editable by the user up until
// `events.signupDeadline`. New signups prefill from the user's most recent prior signup so
// they don't re-type unchanged answers.
export const eventSignups = pgTable('event_signups', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  // Nullable: a "guest" sign-up for an in-game roster member who has no linked site user yet
  // (e.g. added by an admin / by name). Linked members carry their user id. A person may now enter up
  // to events.maxAccountsPerPerson accounts, so there's no one-per-user unique any more; dedup is per
  // ACCOUNT via the (eventId, clanMemberId) unique below, which covers guests (NULL userId) too.
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  clanMemberId: integer('clan_member_id').notNull().references(() => clanMemberships.id, { onDelete: 'restrict' }),
  // JSON: { dailyHours, weeklyHours, bosses[], skills[], notes, ...customFields }. One profile PER
  // PERSON: when someone enters several accounts, the answers live on their PRIMARY account's row and
  // the sibling rows carry '{}' — the read-time join backfills them (see lib/draftProfiles).
  profileData: text('profile_data').notNull().default('{}'),
  // pending = awaiting fee/admin review, approved = eligible for draft, rejected = denied,
  // withdrawn = user opted out before the deadline.
  status: text('status').notNull().default('pending'),
  // When set, this approved sign-up does NOT count toward the entry-fee prize pool (lib/prizePool).
  // For non-paying entries — a mid-event sub-in replacing someone who already paid, a comped player,
  // a staff freebie — so swapping the roster doesn't inflate the displayed pool past the real money in.
  excludeFromPrizePool: boolean('exclude_from_prize_pool').notNull().default(false),
  // Which team they asked to join, on an event where the host runs teams by application rather than
  // by draft (rules.teamChoice). It is a REQUEST: approving the sign-up is what puts them on the
  // team. Null on a normal drafted event, and on a sign-up with no preference.
  requestedTeamId: integer('requested_team_id').references(() => teams.id, { onDelete: 'set null' }),
  signedUpAt: text('signed_up_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  // Multi-account: a person (userId) may now enter up to events.maxAccountsPerPerson accounts, so the
  // old one-per-user unique is gone. Dedup is per ACCOUNT instead — one sign-up per (event, clanMember)
  // — which also naturally covers guest rows (userId NULL). The (event, user) lookup stays a plain index.
  uniqueIndex('event_signup_member_unique').on(table.eventId, table.clanMemberId),
  index('event_signup_event_user_idx').on(table.eventId, table.userId),
  index('event_signups_event_id_idx').on(table.eventId),
  index('event_signups_user_id_idx').on(table.userId),
  index('event_signups_clan_member_id_idx').on(table.clanMemberId),
]);

// Sign-up fee tracking. One row per signup. Status flow:
//   pending → reported (player names who they paid) → collected (mod claims + uploads proof)
//   → confirmed (admin clears; proof blob is then deleted to save storage)
// disputed = collector claim and player report disagree; surfaces an admin badge.
export const signupFees = pgTable('signup_fees', {
  id: serial('id').primaryKey(),
  signupId: integer('signup_id').notNull().references(() => eventSignups.id, { onDelete: 'cascade' }),
  amount: bigint('amount', { mode: 'number' }).notNull(),
  // A staff member set this amount by hand (an invite discount, a comp). Fee changes on the event
  // re-price untouched pending rows to the new member/guest fee, and leave these alone.
  customAmount: boolean('custom_amount').notNull().default(false),
  status: text('status').notNull().default('pending'),
  // Mod/admin who claims they collected the fee. Site role (moderator/admin) is what
  // grants this ability — clan rank is irrelevant.
  collectedByUserId: integer('collected_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  collectedAt: text('collected_at'),
  // Player's self-report of who they paid. Used to detect disputes against collectedByUserId.
  reportedCollectorUserId: integer('reported_collector_user_id').references(() => users.id, { onDelete: 'set null' }),
  reportedAt: text('reported_at'),
  // Vercel Blob URL of the proof screenshot. Nulled out after admin confirmation as
  // part of the cleanup-on-confirm flow.
  proofBlobUrl: text('proof_blob_url'),
  confirmedByUserId: integer('confirmed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  confirmedAt: text('confirmed_at'),
  // JSON array of distinct confirmers: [{ userId, at }]. Backs the admin-configurable
  // "require N confirmations" flow — the fee only flips to 'confirmed' (and its proof is
  // deleted) once this reaches the `fee_confirmations_required` setting. confirmedByUserId /
  // confirmedAt keep pointing at the final confirmer for back-compat.
  confirmations: text('confirmations'),
  notes: text('notes'),
}, (table) => [
  uniqueIndex('signup_fees_signup_unique').on(table.signupId),
  index('signup_fees_status_idx').on(table.status),
]);

// Prize payouts to event winners — the outbound mirror of signup_fees. One row per RECIPIENT
// (per-player split: the winning team's prize divides equally across its members, one editable row
// each). Amounts are auto-suggested from the prize pool at generation time, then admin-editable.
// Status flow: pending → paid (a treasurer/admin marks it, optionally attaching a screenshot). When
// every payout for the event is paid, the winners+amounts are announced to the bingo webhook.
export const payouts = pgTable('payouts', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  // Recipient identity. clanMemberId is the stable link (set null if the member is later deleted or
  // for free-form manual rows); `rsn` is the display name captured when the row was created.
  clanMemberId: integer('clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  rsn: text('rsn').notNull(),
  // Which team they won with + finishing place (1 = first). Null for free-form manual entries.
  teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
  teamName: text('team_name'),
  place: integer('place'),
  amount: bigint('amount', { mode: 'number' }).notNull().default(0), // gp
  // pending → paid. Kept as text (not a boolean) for parity with fee statuses and future states.
  status: text('status').notNull().default('pending'),
  // Storage URL of the optional payment-proof screenshot (key prefix `payouts/`). Deleted when the
  // payout is reverted to pending or the row is removed.
  proofBlobUrl: text('proof_blob_url'),
  paidByUserId: integer('paid_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  paidAt: text('paid_at'),
  notes: text('notes'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('payouts_event_id_idx').on(table.eventId),
  index('payouts_status_idx').on(table.status),
  // One auto-generated payout per (event, member). NULL clanMemberId rows (free-form) are exempt —
  // NULLs count as distinct in a unique index — so multiple manual entries are allowed.
  uniqueIndex('payouts_event_member_unique').on(table.eventId, table.clanMemberId),
]);

// User-submitted RSN rename requests, reviewed by a cron pass with an auto-reviewer
// heuristic (negative-gains check + new-name reachability). Covers the
// gap where a user renames in-game but doesn't re-open the plugin — without this, the
// `clan_members` row 404s forever and the user disappears from comps silently.
//
// Lifecycle: pending → approved (clan_member renamed, weekly_participants reconciled)
// or → denied (resolution column has the reason). Re-submissions with the same target
// RSN are allowed once a prior attempt is resolved; a unique partial-style guard is
// enforced at the application layer at submit time.
export const pendingRenames = pgTable('pending_renames', {
  id: serial('id').primaryKey(),
  clanMemberId: integer('clan_member_id').notNull().references(() => clanMemberships.id, { onDelete: 'cascade' }),
  oldRsn: text('old_rsn').notNull(),
  newRsn: text('new_rsn').notNull(),
  oldRsnNormalized: text('old_rsn_normalized').notNull(),
  newRsnNormalized: text('new_rsn_normalized').notNull(),
  // JSON snapshot of the old RSN's hiscores at submission time. The reviewer compares
  // each skill xp against the new-name fetch — any decrease is the canonical
  // "different account took the old name" signal and forces a denial.
  oldSnapshot: text('old_snapshot').notNull(),
  status: text('status').notNull().default('pending'), // 'pending' | 'approved' | 'denied'
  // Human-readable reason filled in when status leaves 'pending'.
  resolution: text('resolution'),
  submittedByUserId: integer('submitted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  reviewedAt: text('reviewed_at'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('pending_renames_status_idx').on(table.status),
  index('pending_renames_member_idx').on(table.clanMemberId),
]);

// Append-only snapshot history. One row per successful hiscores fetch for a clan
// member. Two roles: (1) recompute leaderboards for any comp window without trusting
// the per-comp `currentValue` cache; (2) catch negative-gain anomalies retroactively.
// Payload is JSON to avoid a 200-column table for ~150 members.
export const playerSnapshots = pgTable('player_snapshots', {
  id: serial('id').primaryKey(),
  // The ACCOUNT this describes, not the roster seat. Jagex tracks accounts, and a person in two
  // clans holds one account and two seats — keyed to the seat, they would accumulate two of these.
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  // Competition this snapshot belongs to. Snapshots are scoped to a weekly competition so we
  // keep exactly two per (member, competition): a frozen 'baseline' at event start and a
  // 'current' overwritten every cron tick until the event ends. NULL only for legacy/orphan
  // rows the backfill keeps purely as a member's most-recent stats (rename detection).
  weeklyCompetitionId: integer('weekly_competition_id').references(() => weeklyCompetitions.id, { onDelete: 'cascade' }),
  // 'baseline' (insert-once, frozen at enrollment) | 'current' (upserted each tick).
  kind: text('kind').notNull().default('current'),
  capturedAt: text('captured_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  // JSON: { skills: { attack: {xp,level,rank}, ... }, bosses: { zulrah: {score,rank}, ... } }
  payload: text('payload').notNull(),
  // Denormalized for cheap ORDER BY and the rename detector's "latest overall XP" probe.
  overallXp: bigint('overall_xp', { mode: 'number' }),
}, (table) => [
  index('player_snapshots_member_captured_idx').on(table.accountId, table.capturedAt),
  // One baseline + one current per member per competition. NULLs count as distinct in a unique
  // index, so legacy/orphan rows (NULL competition) never collide here.
  uniqueIndex('player_snapshots_account_comp_kind_idx').on(table.accountId, table.weeklyCompetitionId, table.kind),
]);

// One materialized row per PERSON per finished event — the longitudinal evidence the player
// profile folds over (balance-engine plan). Written once at event end (idempotent re-write on
// demand), backfillable for past events. A person = linked user ('u<id>') > clan member
// ('m<id>') > bare RSN ('n<rsn>') — durable across events, unlike per-event player ids.
export const playerEventFacts = pgTable('player_event_facts', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  personKey: text('person_key').notNull(),
  clanMemberId: integer('clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  rsn: text('rsn').notNull(), // lead-account display name at event time
  accounts: integer('accounts').default(1).notNull(),
  teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
  // Outcome facts (points via the same split the scoreboard/MVP math uses).
  points: real('points').default(0).notNull(),
  tilesContributed: integer('tiles_contributed').default(0).notNull(),
  tilesFinished: integer('tiles_finished').default(0).notNull(),
  submissions: integer('submissions').default(0).notNull(),
  xpGained: integer('xp_gained').default(0).notNull(),
  kcGained: integer('kc_gained').default(0).notNull(),
  deaths: integer('deaths').default(0).notNull(),
  lootGpGained: bigint('loot_gp_gained', { mode: 'number' }).default(0).notNull(),
  pvpKills: integer('pvp_kills').default(0).notNull(),
  // Timeline / reliability. Days are 1-based from event start; lastActiveDay NULL = never active.
  // July lesson: WHEN someone went dark matters as much as whether — a mid-event drop-off on a
  // collapsed team is environmental, not personal.
  activeDays: integer('active_days').default(0).notNull(),
  lastActiveDay: integer('last_active_day'),
  eventDays: integer('event_days'),
  subbedOut: integer('subbed_out').default(0).notNull(),
  // Team context, so the profile fold can discount demoralized-team events: the team's final
  // rank/points next to the winner's lets "gave up once buried" read differently from "no-show".
  teamRank: integer('team_rank'),
  teamsTotal: integer('teams_total'),
  teamPoints: real('team_points'),
  topTeamPoints: real('top_team_points'),
  // Extensible extras (timed PBs, per-domain rates) as JSON — additive without migrations.
  detail: text('detail'),
  computedAt: text('computed_at').notNull(),
}, (table) => [
  uniqueIndex('player_event_facts_event_person_idx').on(table.eventId, table.personKey),
  index('player_event_facts_person_idx').on(table.personKey),
]);

// Short-lived one-time codes an admin generates on the site and pastes into the plugin.
// Plugin exchanges {code, rsn} for a pluginLinks row.
export const pluginLinkCodes = pgTable('plugin_link_codes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  expiresAt: text('expires_at').notNull(),
  consumedAt: text('consumed_at'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('plugin_link_codes_code_unique').on(table.code),
  index('plugin_link_codes_user_id_idx').on(table.userId),
]);

// Server-side debounce buffer for bingo submission notifications. The plugin auto-submits drop/kill
// proof per event, which naively posts one Discord embed per submission — spammy for kill tiles that
// tick once per NPC (a boss with downtime flushes one post per kill). Instead each submission upserts
// a bucket here keyed by (tile, team); a flush — opportunistic on the next request plus a per-minute
// cron backstop — posts ONE merged embed per quiet window, or immediately when a submission completes
// the tile. The submission row itself is always written first, so nothing here is load-bearing: a
// dropped bucket loses a cosmetic post, never progress. Rows are deleted on flush.
export const pendingNotifications = pgTable('pending_notifications', {
  tileId: integer('tile_id').notNull().references(() => tiles.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  // Sum of submission amounts buffered since the last flush (the "+N" in the merged post).
  pendingAmount: integer('pending_amount').notNull().default(0),
  // Latest team total + the tile's required amount, for the "(current/required)" line.
  latestTotal: integer('latest_total'),
  requiredAmount: integer('required_amount'),
  // Latest proof image (count-only kill pings carry none; the completion submission supplies one),
  // plus the latest note and credited player name — names/colours are re-joined at flush time.
  latestImageUrl: text('latest_image_url'),
  latestNote: text('latest_note'),
  latestCreditName: text('latest_credit_name'),
  // 1 once a buffered submission completed the tile — forces an immediate flush.
  completed: integer('completed').notNull().default(0),
  // The submissions buffered into this bucket, so the post it becomes can be found again when one of
  // them is removed (discord_posts.submission_ids).
  submissionIds: jsonb('submission_ids').$type<number[]>().notNull().default([]),
  firstQueuedAt: text('first_queued_at').notNull(),
  lastEventAt: text('last_event_at').notNull(),
}, (table) => [
  primaryKey({ columns: [table.tileId, table.teamId] }),
  index('pending_notifications_last_event_idx').on(table.lastEventAt),
]);

/**
 * Posts that must go out once even across a restart (lib/notifyDedupe): `key` is "<kind>:<user>:<item>",
 * `seen_at` when it last posted. Old rows are swept as it goes.
 */
export const notifySeen = pgTable('notify_seen', {
  key: text('key').primaryKey(),
  seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('notify_seen_at_idx').on(t.seenAt)]);

/**
 * Every board post Anvil sent with a webhook, kept so it can be found, edited or deleted later
 * (lib/discordPosts): a submission post (one or a merged bucket of several), a tile-complete post, a
 * team-win post. One row per destination it went to (host channel, co-host, extra hooks).
 * Only the webhook's public id is kept, never its token: editing or deleting needs the same webhook,
 * so lib/discordPostActions finds its URL again where the token already lives (the clan's channel
 * settings, the event's / co-host's Discord prefs, the event's extra hooks) by matching that id.
 * `clan_id` is the clan whose destination it went to. Nothing here is returned by any API.
 */
export const discordPosts = pgTable('discord_posts', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id'),
  kind: text('kind').notNull(),
  eventId: integer('event_id').references(() => events.id, { onDelete: 'cascade' }),
  tileId: integer('tile_id'),
  teamId: integer('team_id'),
  submissionIds: jsonb('submission_ids').$type<number[]>().notNull().default([]),
  webhookId: text('webhook_id').notNull(),
  messageId: text('message_id').notNull(),
  channelId: text('channel_id'),
  createdAt: text('created_at').notNull(),
  editedAt: text('edited_at'),
  deletedAt: text('deleted_at'),
}, (table) => [
  index('discord_posts_tile_team_idx').on(table.tileId, table.teamId),
  index('discord_posts_event_idx').on(table.eventId),
]);

// Admin-saved event templates. Capturing an existing event's shape (format/scoring/size) plus its
// tiles-as-CSV lets staff re-launch a proven board in one click from the create gallery. `tiles` is
// the canonical tile CSV (same format as the bulk importer) so applying a preset reuses the tested
// import pipeline verbatim.
export const eventPresets = pgTable('event_presets', {
  id: serial('id').primaryKey(),
  // The clan that owns this row. Added by the multi-clan conversion; every query on this table
  // must be scoped by it.
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  format: text('format').notNull(),
  scoringMode: text('scoring_mode').notNull(),
  boardSize: integer('board_size').notNull(),
  // A classic grid's columns, as events.board_cols (0349): null = square.
  boardCols: integer('board_cols'),
  // The event's rules (events.rules) and how its teams are made, so a template comes back as the type
  // it was saved from. Null on templates saved before these existed: format and scoring decide, as then.
  // A territory war's tile ids are the ones in `board`, mapped to the new tiles when it is used.
  rules: text('rules'),
  teamFormation: text('team_formation'),
  teamPlacement: text('team_placement'),
  teamCount: integer('team_count'),
  teamCap: integer('team_cap'),
  tiles: text('tiles'),
  // The tiles in full (lib/tileCopy): combo parts, contests and weights have no spreadsheet column.
  board: text('board'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('event_presets_created_at_idx').on(table.createdAt),
]);

// The clan's reusable task catalogue — individual tiles rather than whole boards (that's
// event_presets above). A board can be GENERATED from it: "8 easy, 10 medium, 5 hard" draws that
// many at random and the create form hands them to the existing tile importer.
//
// Rows arrive two ways and the clan owns both: seeded once from the curated starter pool shipped in
// the repo (data/tile-library.seed.json — `seedKey` records which entry a row came from, so a later
// release can offer the tasks a clan hasn't seen without touching what they edited), or harvested
// off a past board with "Add to library".
//
// `config` is a canonical tile CSV row (lib/csvTiles TileCsvRow) — the same shape the bulk importer
// and templates already speak, so a drawn tile keeps its drop targets, thresholds and item lists
// instead of degrading to a bare label. Tier is NOT stored: it's derived from `points` through the
// clan's own tier_bands at draw time, so retuning the bands re-tiers the catalogue with it.
export const tileLibrary = pgTable('tile_library', {
  id: serial('id').primaryKey(),
  // The clan that owns this row. Added by the multi-clan conversion; every query on this table
  // must be scoped by it.
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  description: text('description'),
  tileType: text('tile_type').default('standard').notNull(),
  points: integer('points').default(0).notNull(),
  category: text('category'),
  /** Full TileCsvRow JSON — everything the importer needs to rebuild the tile. */
  config: text('config').notNull(),
  /** Stable id of the seed entry this row came from; NULL for clan-authored / harvested rows. */
  seedKey: text('seed_key'),
  /** Which board it was harvested from, when it was. Kept for provenance, not enforced. */
  sourceEventId: integer('source_event_id').references(() => events.id, { onDelete: 'set null' }),
  // Imported from the Anvil task library (lib/libraryTasks). Like a guide copy: while
  // `followsSource` is true the row is rewritten whenever Anvil updates the task; the clan's first
  // edit forks it, and later Anvil versions become offers (source_version < the task's version).
  sourceTaskId: integer('source_task_id').references((): AnyPgColumn => libraryTasks.id, { onDelete: 'set null' }),
  sourceVersion: integer('source_version'),
  followsSource: boolean('follows_source').notNull().default(false),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('tile_library_points_idx').on(table.points),
  index('tile_library_category_idx').on(table.category),
  // One row per seed entry — makes "import the starter tasks" idempotent and lets a later release
  // diff what's new without duplicating anything the clan already has.
  // Per CLAN: every clan seeds from the same file, so every clan has a row for the same seed key.
  uniqueIndex('tile_library_clan_seed_key_idx').on(table.clanId, table.seedKey),
]);

// ── The Anvil library ─────────────────────────────────────────────────────────────────────────
// Platform-wide, not per clan: tasks and boards every clan can browse and import. Curated by Anvil
// staff and library editors (lib/guideAccess.canEditLibrary); anyone signed in can suggest a new
// task, a fix to one, or a change to an Anvil board (library_proposals). Community boards are
// published straight from a clan's event, no review.

/** One Anvil task: a fully set-up tile, in the importer's own TileCsvRow shape. */
export const libraryTasks = pgTable('library_tasks', {
  id: serial('id').primaryKey(),
  // Stable across releases and renames — the old seed file's keys carry over.
  key: text('key').notNull(),
  label: text('label').notNull(),
  description: text('description'),
  category: text('category'),
  tileType: text('tile_type').notNull().default('standard'),
  // On Anvil's default scale (troll 0-10, easy 11-99, medium 100-349, hard 350-699, ultra 700+); each
  // clan's own tier bands decide which tier it shows under there.
  points: integer('points').notNull().default(0),
  config: text('config').notNull(),
  // Bumped on every save; a forked clan copy below this has an offer waiting.
  version: integer('version').notNull().default(1),
  archived: boolean('archived').notNull().default(false),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => [
  uniqueIndex('library_tasks_key_idx').on(table.key),
  index('library_tasks_category_idx').on(table.category),
]);

/** A ready-made board. Anvil's own, or a community one a clan published from an event. */
export const libraryBoards = pgTable('library_boards', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  // 'anvil' (staff-curated; changes come through suggestions) | 'community' (a clan's, theirs to edit)
  origin: text('origin').notNull().default('community'),
  // The publishing clan for a community board; null for Anvil's.
  clanId: integer('clan_id').references(() => clans.id, { onDelete: 'cascade' }),
  publishedByUserId: integer('published_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  // lib/eventModes key — classic | leagues | race | showdown | luckydraw | bounty | ladder.
  mode: text('mode').notNull(),
  boardSize: integer('board_size').notNull(),
  // TileCsvRow[] JSON, in board order.
  tiles: text('tiles').notNull(),
  // Who it's for: casual | mid | endgame | mixed.
  audience: text('audience').notNull().default('mixed'),
  // What it's about: pvm, raids, skilling, clues, slayer, pets, ironman, f2p, wilderness, minigames…
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  suggestedDays: integer('suggested_days'),
  teamsMin: integer('teams_min'),
  teamsMax: integer('teams_max'),
  // 'published' | 'hidden' (staff took it down, or the clan unpublished it)
  status: text('status').notNull().default('published'),
  version: integer('version').notNull().default(1),
  useCount: integer('use_count').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => [
  index('library_boards_origin_idx').on(table.origin, table.status),
  index('library_boards_clan_idx').on(table.clanId),
]);

/**
 * A suggestion for the Anvil library, reviewed by staff (lib/libraryProposals):
 *   task-new    — payload is a whole task
 *   task-edit   — payload is the task as the proposer would have it (target_task_id)
 *   board-edit  — payload is the Anvil board's new tiles/meta (target_board_id)
 */
export const libraryProposals = pgTable('library_proposals', {
  id: serial('id').primaryKey(),
  kind: text('kind').notNull(),
  targetTaskId: integer('target_task_id').references(() => libraryTasks.id, { onDelete: 'set null' }),
  targetBoardId: integer('target_board_id').references(() => libraryBoards.id, { onDelete: 'set null' }),
  // The target's version the suggestion was written against — a stale one is flagged in review.
  baseVersion: integer('base_version'),
  payload: text('payload').notNull(),
  note: text('note'),
  proposerUserId: integer('proposer_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').references(() => clans.id, { onDelete: 'set null' }),
  // 'pending' | 'approved' | 'rejected' | 'withdrawn'
  status: text('status').notNull().default('pending'),
  reviewNote: text('review_note'),
  reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  reviewedAt: text('reviewed_at'),
}, (table) => [
  index('library_proposals_status_idx').on(table.status),
  index('library_proposals_proposer_idx').on(table.proposerUserId, table.status),
]);

// User-submitted bug reports & feedback. Triage happens on /staff/feedback. The elevate columns are
// from the retired control plane, where an admin could ELEVATE a report so the operator saw it across
// clans — available on managed hosting only (elevation is disabled on self-hosted instances, which
// have no ANVIL_ADMIN_FEEDBACK_URL configured).
export const feedback = pgTable('feedback', {
  id: serial('id').primaryKey(),
  // The clan that owns this row. Added by the multi-clan conversion; every query on this table
  // must be scoped by it.
  // Null when it was sent from the apex, or by someone with no clan: the forms are open to anyone
  // (drizzle/0323), and a report about Anvil does not need a clan to be worth reading.
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull().default('bug'), // 'bug' | 'feedback' | 'feature' (lib/feedbackForms)
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  // The structured answers of the form it came from (lib/feedbackForms FeedbackDetails): a bug's
  // area, steps, expected/actual and how often; feedback's mood, topics and answers; a feature's
  // workaround, impact and audience. JSON. Null on rows from before 0323.
  details: text('details'),
  // Screenshots the sender attached: JSON string[] of managed media URLs (/api/feedback/upload).
  attachments: text('attachments'),
  // What the browser told us when it was sent: user agent, screen size, site version. JSON.
  clientInfo: text('client_info'),
  // Who the sender was on Anvil when they sent it (lib/respondentContext): their clans and roles,
  // events joined, Supporter tier, plugin use. Staff-only; the sender never sees it. Null for a
  // signed-out sender.
  context: text('context'),
  status: text('status').notNull().default('open'), // 'open' | 'in_progress' | 'resolved' | 'closed'
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  contact: text('contact'), // optional handle/RSN the reporter left
  pageUrl: text('page_url'), // where they were when reporting (context)
  adminNotes: text('admin_notes'),
  elevated: boolean('elevated').notNull().default(false),
  elevatedAt: text('elevated_at'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('feedback_status_idx').on(table.status),
  index('feedback_created_at_idx').on(table.createdAt),
]);

// "Me too" on a feature request: one per person per request, so a duplicate becomes a vote instead
// of a second row.
export const feedbackVotes = pgTable('feedback_votes', {
  id: serial('id').primaryKey(),
  feedbackId: integer('feedback_id').notNull().references(() => feedback.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('feedback_votes_unique').on(table.feedbackId, table.userId),
]);

// ── Platform surveys ─────────────────────────────────────────────────────────────────────────────
// Anvil's own questionnaires, written by platform staff on /staff/surveys and answered at
// /survey/<slug>. Signed-in people only: each response carries a snapshot of who the person was
// (lib/respondentContext) so results can be split by clan, role, events and tier. That snapshot is
// staff-only and never shown to the person answering. Unrelated to the per-event survey tables below.
export const platformSurveys = pgTable('platform_surveys', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  intro: text('intro'),
  // 'draft' (staff only) | 'open' (answerable) | 'closed' (results only)
  status: text('status').notNull().default('draft'),
  // Optional ISO time after which it stops taking answers, even while 'open'.
  closesAt: text('closes_at'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('platform_surveys_slug_unique').on(table.slug),
]);

export const platformSurveyQuestions = pgTable('platform_survey_questions', {
  id: serial('id').primaryKey(),
  surveyId: integer('survey_id').notNull().references(() => platformSurveys.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
  // 'agree' (1–5 disagree→agree) | 'rating' (1–5) | 'single' | 'multi' | 'text' (lib/platformSurvey)
  type: text('type').notNull(),
  prompt: text('prompt').notNull(),
  // JSON string[] for 'single' / 'multi'.
  options: text('options'),
  // 'multi' only: the most a person may pick. Null = no limit.
  maxPicks: integer('max_picks'),
  required: boolean('required').notNull().default(false),
}, (table) => [
  index('platform_survey_questions_survey_idx').on(table.surveyId),
]);

export const platformSurveyResponses = pgTable('platform_survey_responses', {
  id: serial('id').primaryKey(),
  surveyId: integer('survey_id').notNull().references(() => platformSurveys.id, { onDelete: 'cascade' }),
  // The person's own answers: deleted with them.
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // { [questionId]: number | string | string[] }, saved as they go.
  answers: text('answers').notNull(),
  // Who they were when they answered (lib/respondentContext). Staff-only. JSON.
  context: text('context'),
  // Set when they press Done; answers saved before that still count.
  completedAt: text('completed_at'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('platform_survey_responses_unique').on(table.surveyId, table.userId),
]);

// ── Post-event participant surveys ──────────────────────────────────────────────────────────────
// A per-event questionnaire an admin builds (from scratch or by loading a default template) and that
// anyone with an approved sign-up fills out once the event ends. Questions are ordered rows; each
// response stores all its answers as one JSON blob keyed by question id. Responses are attributed to
// the submitting user but STAFF-ONLY (never surfaced publicly). This is unrelated to the app-level
// `feedback` bug/support table above.
export const surveyQuestions = pgTable('survey_questions', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
  /**
   * WHEN this question is asked: 'post' (the survey after the event) or 'signup' (the entry form).
   *
   * The same thing at two moments, not two things. A question on an event has a prompt, a type, an
   * order and whether it is required, and that is as true of "how many hours a week can you play?"
   * as of "how was the board?" — so the builder, the storage and the renderer are shared, and this
   * says which form it belongs to.
   *
   * DEFAULT 'post' so every existing row keeps meaning what it meant. Everything that reads or
   * writes questions MUST filter on it: the builder saves a whole set and deletes what is missing,
   * so an unscoped save would wipe the other form's questions.
   */
  stage: text('stage').notNull().default('post'),
  // 'rating' (1–5 scale), 'text' (free response), 'single' (choose one), 'multi' (choose many).
  type: text('type').notNull().default('text'),
  prompt: text('prompt').notNull(),
  // JSON string[] of choices for 'single' / 'multi'; NULL for 'rating' / 'text'.
  options: text('options'),
  required: boolean('required').notNull().default(false),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('survey_questions_event_stage_idx').on(table.eventId, table.stage),
  index('survey_questions_event_id_idx').on(table.eventId),
]);

export const surveyResponses = pgTable('survey_responses', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  // The participant who submitted (attributed, staff-only). set null on user delete keeps the response
  // in the aggregate counts (just detached). One row per (event, user) — enforced below.
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  // { [questionId]: number | string | string[] } — one blob per submission. Keys map to
  // survey_questions.id; answers for since-deleted questions are ignored when results are rendered.
  answers: text('answers').notNull(),
  submittedAt: text('submitted_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('survey_responses_event_user_unique').on(table.eventId, table.userId),
  index('survey_responses_event_id_idx').on(table.eventId),
]);

// ===========================================================================
/**
 * One compact row per member per day they actually played — the history behind gains-over-time,
 * best-ever records and dated milestones.
 *
 * Deliberately NOT a snapshot archive. Keeping the full skills+bosses payload daily is what grew the
 * old player_snapshots table to 1.2 GB; this stores the totals plus a delta of only what moved, so a
 * day of Zulrah is `{"bosses":{"zulrah":140}}` rather than 3 KB of unchanged numbers. A day nobody
 * played writes nothing at all, and the whole thing costs a clan single-digit MB a year.
 *
 * Written by the stats sweep from the snapshot it already holds — no extra hiscores traffic — and
 * because that read merges the plugin's live overlay, a member running the plugin lands accurate
 * same-session numbers here without any additional push.
 *
 * Records (best day / week / month) are NOT stored: they're a query over these rows, which is at most
 * 365 tiny rows per member. Nothing to maintain incrementally, nothing to drift.
 */
/** The part of a character's year from before our first reading (lib/earlierYear). */
export const earlierYears = pgTable('earlier_years', {
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  year: text('year').notNull(),
  firstDay: text('first_day').notNull(), // our first day in the year when this was fetched: it covers up to then
  body: text('body'), // EarlierYear JSON; null when nobody read them back then
  fetchedAt: text('fetched_at').notNull(),
}, (table) => [primaryKey({ name: 'earlier_years_pk', columns: [table.accountId, table.year] })]);

export const memberDailyStats = pgTable('member_daily_stats', {
  id: serial('id').primaryKey(),
  // The ACCOUNT this describes, not the roster seat. Jagex tracks accounts, and a person in two
  // clans holds one account and two seats — keyed to the seat, they would accumulate two of these.
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  // UTC calendar day, 'YYYY-MM-DD'. UTC because every other date in the app is, and a clan spans zones.
  day: text('day').notNull(),

  // Totals as at the last sweep of that day — the absolute line on a chart.
  overallXp: bigint('overall_xp', { mode: 'number' }).notNull(),
  ehpMilli: integer('ehp_milli').notNull().default(0),
  ehbMilli: integer('ehb_milli').notNull().default(0),

  // What they gained during the day. Stored rather than derived from consecutive rows, because
  // inactive days have no row at all — so "yesterday's row" isn't reliably yesterday.
  xpGained: integer('xp_gained').notNull().default(0),
  ehpMilliGained: integer('ehp_milli_gained').notNull().default(0),
  ehbMilliGained: integer('ehb_milli_gained').notNull().default(0),

  // JSON `{ skills: { slayer: 412000 }, bosses: { zulrah: 140 } }` — ONLY metrics that moved.
  deltas: text('deltas'),
  // Its gains are only this day's share of a late reading (lib/catchUp): nobody saw play on this day.
  // Such a day holds a streak but never grows one (lib/activityStreak).
  estimated: boolean('estimated').notNull().default(false),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('member_daily_stats_account_day_idx').on(table.accountId, table.day),
  index('member_daily_stats_day_idx').on(table.day),
]);

/**
 * Records: an account's best gain per metric (skill XP, boss KC, hours played / bossed) in a
 * calendar day, ISO week, month and year, all UTC. Written only when a best improves — see
 * lib/records. Records start at deploy; there is no backfill from history.
 */
export const accountRecords = pgTable('account_records', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  /** Skill or boss hiscores key, or 'hours_played' / 'hours_bossed'. */
  metric: text('metric').notNull(),
  /** 'day' | 'week' | 'month' | 'year'. */
  period: text('period').notNull(),
  /** Best gain: XP, kills, or hours. */
  value: doublePrecision('value').notNull(),
  /** ISO start of the period the record was set in. */
  startedAt: text('started_at').notNull(),
  /** ISO time of the update that set (or last raised) it. */
  endedAt: text('ended_at').notNull(),
}, (table) => [
  uniqueIndex('account_records_account_metric_period_idx').on(table.accountId, table.metric, table.period),
  index('account_records_metric_period_value_idx').on(table.metric, table.period, table.value),
]);

/**
 * One baseline per account and period: the totals at the start of the current day / week / month /
 * year. Replaced (not appended) when the period rolls over, so this stays at four rows per account.
 * `values` is JSON `{ metric: value }`.
 */
export const accountPeriodBaselines = pgTable('account_period_baselines', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  period: text('period').notNull(),
  periodStart: text('period_start').notNull(),
  values: text('values').notNull(),
}, (table) => [
  uniqueIndex('account_period_baselines_account_period_idx').on(table.accountId, table.period),
]);

/**
 * Dated achievements — a 99, an XP threshold, a boss KC threshold — written the first time we see one
 * crossed. An event log, not a projection: rows are only ever inserted, and only when something
 * actually happened, so the write cost is nil on an ordinary tick.
 *
 * The date is when WE noticed, which for a member on the plugin is minutes and for everyone else is
 * within their polling interval. Recorded as `noticedAt` rather than pretending to be the moment it
 * happened in game.
 */
export const memberMilestones = pgTable('member_milestones', {
  id: serial('id').primaryKey(),
  // The ACCOUNT this describes, not the roster seat. Jagex tracks accounts, and a person in two
  // clans holds one account and two seats — keyed to the seat, they would accumulate two of these.
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  // 'level' (99s) | 'xp' | 'kc' | 'ehb' | 'ehp' | 'total'
  kind: text('kind').notNull(),
  // The skill or boss key it applies to; null for account-wide ones (total level, EHP, EHB).
  metric: text('metric'),
  // The threshold crossed: 99, 50_000_000, 1000 kills…
  threshold: integer('threshold').notNull(),
  noticedAt: text('noticed_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  // NULLS NOT DISTINCT in the database (drizzle/0249) so null-metric kinds dedupe; drizzle's
  // index builder cannot express it, so the migration is the source of truth for that clause.
  uniqueIndex('member_milestones_unique').on(table.accountId, table.kind, table.metric, table.threshold),
  index('member_milestones_member_idx').on(table.accountId, table.noticedAt),
]);

/**
 * A captain's private draft shortlist: who they mean to take, in what order, with their own notes.
 *
 * Private by construction — every read is filtered to the calling captain's own userId, and nothing
 * on any public or admin surface joins it. It exists because a draft is fast and a captain's plan
 * currently lives in a Discord DM or a notepad: by the time they're on the clock, the list they made
 * while scouting is somewhere else. Rows survive the draft (they're a record of intent, and cost
 * nothing) and are keyed on the person, not the account, so an alt row never splits a plan.
 */
export const draftShortlists = pgTable('draft_shortlists', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  // The captain. Not the team: a captain who changes teams keeps their own list, and a team with a
  // new captain doesn't inherit the old one's opinions.
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // lib/playerProfile's personKey — one entry per PERSON, so a two-account player is one line.
  personKey: text('person_key').notNull(),
  // Rank in the list, 0-based and dense after every write. Ties never matter: the client sends the
  // whole order, so there's no drift to reconcile.
  position: integer('position').notNull(),
  // The captain's own note on this person, e.g. "take before pick 22, wants raids".
  note: text('note'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('draft_shortlists_unique').on(table.eventId, table.userId, table.personKey),
  index('draft_shortlists_owner_idx').on(table.eventId, table.userId, table.position),
]);

/**
 * Who uploaded each proof image, and how. /api/upload and the submission are separate requests, so
 * without this a plugin-token submission could point at a picture somebody uploaded through the
 * website. The submission looks its image up here: a plugin proof whose image did not come from the
 * same user's plugin token still counts, but is flagged (lib/proofStamp).
 */
/**
 * Per-player reasons for a staff look during an event (lib/footprint): a first-ever kill of content
 * people buy as a service, more efficient hours in a day than one person plays. Never shown to
 * players, never a verdict. One row per (event, player, kind) — `kind` carries its subject, e.g.
 * 'first_service_kill:tzKalZuk' or 'long_hours:day3' — so a re-run never duplicates one.
 */
export const integritySignals = pgTable('integrity_signals', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  participantId: integer('participant_id').notNull().references(() => eventParticipants.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  /** JSON: what it was measured from, for the staff line. */
  detail: text('detail'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  /** Staff marked it "looks fine". */
  dismissedAt: text('dismissed_at'),
}, (t) => [
  uniqueIndex('integrity_signals_unique').on(t.eventId, t.participantId, t.kind),
]);

/**
 * Which networks a player's plugin reached us from during an event, ONLY on boards whose host turned
 * on rules.sharingChecks (disclosed on the rules card and in the privacy policy). Never an address:
 * `netHash` is an HMAC keyed per event of the IPv4 address or IPv6 /64, so it can be compared within
 * one event and nowhere else. `country` is Cloudflare's two-letter guess. Purged 30 days after the
 * event ends (lib/footprintCheck). Feeds the shared-network, two-countries and added-late signals
 * (lib/sharingRules).
 */
export const integrityNetwork = pgTable('integrity_network', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  participantId: integer('participant_id').notNull().references(() => eventParticipants.id, { onDelete: 'cascade' }),
  netHash: text('net_hash').notNull(),
  country: text('country'),
  firstSeenAt: text('first_seen_at').notNull(),
  lastSeenAt: text('last_seen_at').notNull(),
}, (t) => [
  uniqueIndex('integrity_network_unique').on(t.eventId, t.participantId, t.netHash),
]);

export const proofUploads = pgTable('proof_uploads', {
  url: text('url').primaryKey(),
  sha256: text('sha256').notNull(),
  // 'plugin' | 'web' (who uploaded it) | 'stamp' (the site's own stamped copy of a plugin frame).
  via: text('via').notNull(),
  userId: integer('user_id'),
  // The event this file was filed on (lib/uploadClaims): stamped when a proof, extra or starting shot
  // first names it. The media purge deletes only files claimed by the event being purged, so a URL a
  // client copied from elsewhere can never get someone else's file deleted. NULL = not filed yet.
  eventId: integer('event_id').references(() => events.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('proof_uploads_event_idx').on(table.eventId),
]);

// STARTING SHOT proofs — one row per enrolled player per event (lib/startProof). The image is the
// same managed-media upload every other proof uses (/api/upload → WebP), so a full roster costs
// about as much storage as a handful of drop screenshots.
export const eventStartProofs = pgTable('event_start_proofs', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  // The ENROLMENT, not the person: a two-account player owes a shot per account they entered, which
  // is the point — the gate is per credit, and credits are per player row.
  playerId: integer('player_id').notNull().references(() => eventParticipants.id, { onDelete: 'cascade' }),
  // Denormalised so the admin panel groups by team without a join through eventParticipants.
  teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
  // The account the shot was taken on, as the client saw it. Audit only — the gate keys on playerId.
  rsn: text('rsn'),
  imageUrl: text('image_url').notNull(),
  // 'plugin' = captured by the RuneLite button (authenticated, banner baked in), 'web' = uploaded on
  // the site by hand (desktop or mobile).
  source: text('source').notNull(),
  // What the client says was on screen, and whether the server recomputed it to a match. A plugin
  // capture with keywordOk can be auto-accepted; a hand-typed web one never is (see autoAcceptDecision).
  keyword: text('keyword'),
  keywordOk: boolean('keyword_ok').notNull().default(false),
  // Client-claimed capture time (the plugin's own UTC stamp). Advisory; createdAt is ours.
  capturedAt: text('captured_at'),
  // Where the account stood when the frame was grabbed, as the plugin read it, and how far that is
  // from the drawn spot. NULL on a web upload (a phone can't report a coordinate) and on a
  // label-only draw. `positionOk` is the verdict at file time: 0/1, or NULL for "couldn't tell".
  x: integer('x'),
  y: integer('y'),
  distance: integer('distance'),
  positionOk: boolean('position_ok'),
  // When this game session began, per the client, and how old it therefore was at capture. The
  // point is the LOGOUT before it: hiscores only flush then, so a fresh session means the event's
  // start baseline is honest. NULL when the client didn't report (web upload, older plugin).
  loginAt: text('login_at'),
  sessionMinutes: integer('session_minutes'),
  sessionOk: boolean('session_ok'),
  // pending = on file, awaiting a look; accepted = counted; rejected = player must re-take.
  status: text('status').notNull().default('pending'),
  reviewNote: text('review_note'),
  reviewedBy: integer('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  reviewedAt: text('reviewed_at'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('event_start_proof_player_unique').on(table.eventId, table.playerId),
  index('event_start_proof_event_status_idx').on(table.eventId, table.status),
]);

/**
 * A link that puts whoever opens it straight onto one team (lib/teamInvites).
 *
 * Clan-v-clan is the case this exists for: the visiting side fields its own roster, and collecting
 * a dozen RSNs by hand — then dragging each onto the right team — is work the other clan's own
 * moderator could do in a minute. The link decides ONE thing: which team the resulting sign-up
 * belongs to, and that it needs no approval. It is not a login and not a way around verification —
 * whoever opens it still signs in with Discord and still needs a verified RSN on the roster.
 *
 * Deleted with its team or event; `revokedAt` is the host turning one off without deleting the
 * history of who came through it.
 */
export const teamInvites = pgTable('team_invites', {
  id: serial('id').primaryKey(),
  /** 16 chars of an unambiguous alphabet — see TOKEN_ALPHABET in lib/teamInvites. */
  token: text('token').notNull(),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  /** Denormalised from the team so a link can be refused for the wrong event without a join. */
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  /** How many people may come through it. NULL = no limit. */
  maxUses: integer('max_uses'),
  uses: integer('uses').default(0).notNull(),
  expiresAt: text('expires_at'),
  revokedAt: text('revoked_at'),
  /** Who minted it — an admin, or a captain when the event lets them. */
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('team_invite_token_unique').on(table.token),
  index('team_invite_team_idx').on(table.teamId),
]);

/**
 * Extra people who can run one team, alongside its captain.
 *
 * `teams.captainUserId` is a single column, so a clan-v-clan event where the visiting side's
 * moderator needs to police their own roster had exactly one seat to give — and giving it to them
 * cost the playing captain theirs. Staff are that second seat, and the fifth.
 *
 * Scoped to ONE team on purpose: a staff row grants nothing anywhere else, which is what makes it
 * safe to hand to someone from another clan. What it grants is deliberately short of admin — see
 * lib/teamStaff for the list, and note that subbing a player out mid-event stays with the host.
 */
/**
 * "Can I play this event on my other account?"
 *
 * The repoint itself already exists on both sides — a host admin does it from the sign-ups tab, a
 * delegated team's staff from their team page. What did not exist was a way for the PLAYER to ask.
 * So the request went to Discord, where it competed with everything else in the channel, and the
 * answer was somebody remembering to go and do it. On a paid board with a scoring baseline attached
 * to the character, forgetting is expensive.
 *
 * A REQUEST, NOT A CHANGE. Nothing here moves a roster row. Approving calls the same repoint the
 * approver could already have performed by hand, so this grants no authority that did not exist —
 * it only gives it a queue, a record of who asked and who answered, and somewhere for the asking to
 * be seen (lib/adminAttention).
 *
 * WHO ANSWERS follows the money, and lib/accountChangeRules is the whole of that rule: a clan that
 * collects its members' fees answers its own people, a clan whose members paid into the host's pot
 * does not, and a board may override either way.
 */
export const accountChangeRequests = pgTable('account_change_requests', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  // The roster row being repointed — an event_participants row, which is what the board follows.
  participantId: integer('participant_id').notNull().references(() => eventParticipants.id, { onDelete: 'cascade' }),
  // Who asked. A person, not a seat: they are asking about which of THEIR characters plays.
  requestedByUserId: integer('requested_by_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // The seat they want the board to follow instead. Verified as theirs when the request is made AND
  // again when it is approved — an account can be unlinked in between, and approving a repoint onto
  // somebody else's character is the one thing this must never do.
  // clan_memberships, not clan_roster: the roster is a VIEW (see 0008_roster_is_a_view) and a view
  // cannot be a foreign key target. Every other seat reference in this file already says so.
  toClanMemberId: integer('to_clan_member_id').notNull().references(() => clanMemberships.id, { onDelete: 'cascade' }),
  // What it was pointing at when they asked, so the record still reads after the fact.
  fromClanMemberId: integer('from_clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  /** pending | approved | rejected | withdrawn */
  status: text('status').notNull().default('pending'),
  /** The player's own words. Shown to whoever decides. */
  note: text('note'),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  decidedAt: text('decided_at'),
  /** Why it was refused, shown back to the player — a silent no is the thing Discord already did. */
  decisionNote: text('decision_note'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  // One open ask per roster row. Asking twice is the same ask, and a queue that can hold two
  // contradictory pending requests for one player is one somebody has to reconcile by hand.
  uniqueIndex('account_change_one_open')
    .on(table.participantId)
    .where(sql`status = 'pending'`),
  index('account_change_event_status_idx').on(table.eventId, table.status),
  index('account_change_requester_idx').on(table.requestedByUserId),
]);

export const teamStaff = pgTable('team_staff', {
  id: serial('id').primaryKey(),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // The admin who handed it over — audit only, and nullable so a deleted account doesn't take the
  // grant with it.
  grantedByUserId: integer('granted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  // Free-text for the host: "Ironforge's mod", "runs their side of the 25v25".
  note: text('note'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('team_staff_team_user_unique').on(table.teamId, table.userId),
  index('team_staff_user_idx').on(table.userId),
]);


// ── Profile sync (collection log, personal bests, quests / diaries / combat achievements) ────────
//
// Everything below is a PLAYER fact, not a clan one: a collection log belongs to a person, and the
// only reason these rows hang off clan_members is that today a clan is a database. They're shaped so
// that stays true if it ever isn't — narrow integer rows keyed by id, no catalogue text, and a
// stable account identity on the header so one player's log across several clans can be merged by
// something better than their name.
//
// The catalogue itself (which items are on which page, and how pages group into tabs) ships in the
// repo as src/data/clog.json — 125 pages, 1,712 items. Writing it into every clan's database would
// be a megabyte of duplicated reference data that goes stale on the next game update.
//
// Fed by the plugin: the game only hands the client a collection-log page once it has DRAWN it, so
// this fills in as members open their log rather than arriving whole. `pagesSynced` on the header is
// what lets the UI say "68 of 125" instead of pretending a partial log is a complete one.

/** One row per member: how much of the log we have, and the identity to merge it by later. */
export const memberClog = pgTable('member_clog', {
  // The ACCOUNT this describes, not the roster seat. Jagex tracks accounts, and a person in two
  // clans holds one account and two seats — keyed to the seat, they would accumulate two of these.
  accountId: integer('account_id').primaryKey().references(() => accounts.id, { onDelete: 'cascade' }),
  /** Distinct pages we've ever received for this member, and the catalogue total at sync time. */
  pagesSynced: integer('pages_synced').notNull().default(0),
  pagesTotal: integer('pages_total').notNull().default(0),
  /** Slots filled / slots that exist, summed across synced pages only. */
  obtained: integer('obtained').notNull().default(0),
  total: integer('total').notNull().default(0),
  /**
   * The account hash the plugin authenticated with, denormalized on purpose: it's the key a future
   * identity merge would dedupe on, and it must survive a rename that changes the RSN.
   */
  accountHash: text('account_hash'),
  syncedAt: text('synced_at').notNull(),
  /** Plugin build that last wrote here — the first question when a page reads wrong. */
  pluginVersion: text('plugin_version'),
}, (t) => [index('member_clog_synced_idx').on(t.syncedAt)]);

/**
 * One row per obtained item. ONLY obtained items are stored — the missing half is derivable from the
 * shipped catalogue, and storing it would triple the table to record absence.
 *
 * `pageName` is the log's own entry name ("Chambers of Xeric: Challenge Mode"), which is the join key
 * into clog.json. Kept as text rather than an id because the catalogue is a file, not a table: an id
 * would have to be minted and kept stable across dataset rebuilds, and the name already is.
 */
export const memberClogItems = pgTable('member_clog_items', {
  id: serial('id').primaryKey(),
  // The ACCOUNT this describes, not the roster seat. Jagex tracks accounts, and a person in two
  // clans holds one account and two seats — keyed to the seat, they would accumulate two of these.
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  itemId: integer('item_id').notNull(),
  pageName: text('page_name').notNull(),
  /** How many the log says they've had. At least 1 — a 0 would read as "not obtained". */
  quantity: integer('quantity').notNull().default(1),
  /**
   * When WE first saw it, not when they got it — the log doesn't record that. Null for everything
   * present at the first sync, which is exactly the set whose real date is unknowable.
   */
  firstSeenAt: text('first_seen_at'),
  /**
   * Killcount at the moment the unlock fired, when the plugin caught it live. This is what makes a
   * spoon measurable ("Magic fang at 12 KC"); null for anything that arrived as part of a bulk sync,
   * because the log doesn't say which kill produced it.
   */
  kcAtUnlock: integer('kc_at_unlock'),
}, (t) => [
  uniqueIndex('member_clog_items_unique').on(t.accountId, t.itemId),
  index('member_clog_items_item_idx').on(t.itemId),
  index('member_clog_items_page_idx').on(t.accountId, t.pageName),
]);

/**
 * The counter lines a log page prints under its title ("Abyssal Sire kills: 1,204").
 *
 * Exact, and it covers content the hiscores never lists. Display and luck maths only — crediting a
 * kill tile from this would double-count against the chat line that already credits it.
 */
export const memberClogKc = pgTable('member_clog_kc', {
  id: serial('id').primaryKey(),
  // The ACCOUNT this describes, not the roster seat. Jagex tracks accounts, and a person in two
  // clans holds one account and two seats — keyed to the seat, they would accumulate two of these.
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  pageName: text('page_name').notNull(),
  /** The label as the game prints it — pages count kills, chests, completions, laps. */
  label: text('label').notNull(),
  count: integer('count').notNull(),
}, (t) => [uniqueIndex('member_clog_kc_unique').on(t.accountId, t.pageName, t.label)]);

/**
 * Best times, in CENTISECONDS. The game separates runs by hundredths, so seconds would tie times the
 * game itself doesn't.
 *
 * `teamSize` is part of the key because a solo Chambers PB and a five-man one are different records;
 * null means the activity doesn't have team sizes (or the client didn't say).
 */
/**
 * Account progress the hiscores don't publish: quest points, combat-achievement points and tier,
 * diaries per tier. See lib/memberProgress for the key registry.
 *
 * One row per (member, key) rather than a wide row per member. A login pushes only the keys that
 * actually moved — usually none — so an idle clan writes nothing, and a key added later is a
 * registry entry instead of a migration. Values only ever rise; the ingest max-merges, which makes
 * a re-push idempotent and stops a client that read a varbit before the game populated it from
 * erasing somebody's account.
 */
/**
 * A player's own goals — "99 Slayer", "500 Vorkath", "Barrows log complete" — set from the plugin's
 * You tab. On the ACCOUNT, so they follow the character to any machine and any clan.
 *
 * Only the target is stored. Progress is read at display time from stats the account already has
 * (the player card), so a goal costs no polling and can never drift from the numbers beside it.
 */
export const playerGoals = pgTable('player_goals', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  // 'skill' (target = level) | 'boss' (target = kill count) | 'clog' (target unused: the page complete)
  kind: text('kind').notNull(),
  // Skill key ('slayer'), boss key ('vorkath'), or collection-log page name ('Barrows Chests').
  metric: text('metric').notNull(),
  target: integer('target').notNull(),
  // Optional deadline, 'YYYY-MM-DD' (UTC calendar day). Null = no deadline.
  dueOn: text('due_on'),
  createdAt: text('created_at').notNull(),
}, (t) => [uniqueIndex('player_goals_unique').on(t.accountId, t.kind, t.metric)]);

/**
 * The item-by-item half of a member's progress: which quests, and later which combat tasks — the
 * list a player browses, as opposed to the counters in `member_progress`.
 *
 * One row per (account, category) holding a JSON payload, rather than a row per item: a quest list
 * is ~200 entries that change a handful of times a year, so a row each would be 40,000 rows for a
 * mid-sized clan to say what one 10 kB document says. The payload carries the NAMES as the client
 * knows them, so a quest released next month lists itself without waiting on a dataset here.
 *
 * Keyed on the ACCOUNT, not the seat — same reason as member_progress below. Beta keys this to
 * clan_members, which does not survive the identity split: one person guesting in ten clans would
 * carry ten copies of the same quest list.
 */
export const memberProgressItems = pgTable('member_progress_items', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  /** 'quest' today; 'ca' when the combat-task walk is confirmed against a live client. */
  category: text('category').notNull(),
  /** JSON — see lib/memberProgressItems for the shape and how it's validated. */
  payload: text('payload').notNull(),
  /** Denormalised so a list doesn't have to be parsed to be counted. */
  doneCount: integer('done_count').default(0).notNull(),
  totalCount: integer('total_count').default(0).notNull(),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('member_progress_items_unique').on(table.accountId, table.category),
]);

export const memberProgress = pgTable('member_progress', {
  id: serial('id').primaryKey(),
  // The ACCOUNT this describes, not the roster seat. Jagex tracks accounts, and a person in two
  // clans holds one account and two seats — keyed to the seat, they would accumulate two of these.
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  /** A key from PROGRESS_KEYS — 'questPoints', 'caPoints', 'caTier', 'diaryElite', … */
  key: text('key').notNull(),
  value: integer('value').notNull(),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('member_progress_account_key_unique').on(table.accountId, table.key),
  index('member_progress_key_idx').on(table.key),
]);

export const memberPersonalBests = pgTable('member_personal_bests', {
  id: serial('id').primaryKey(),
  // The ACCOUNT this describes, not the roster seat. Jagex tracks accounts, and a person in two
  // clans holds one account and two seats — keyed to the seat, they would accumulate two of these.
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  /** Lowercased activity name as the game's kill-count line names it. */
  activity: text('activity').notNull(),
  /**
   * 0 means "this activity has no team sizes", NOT null. NULLs count as distinct in a unique
   * index, so a nullable column here would let one member accumulate a new row per push for
   * every activity that doesn't report a size — which is nearly all of them.
   */
  teamSize: integer('team_size').notNull().default(0),
  centis: integer('centis').notNull(),
  achievedAt: text('achieved_at'),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  uniqueIndex('member_pb_unique').on(t.accountId, t.activity, t.teamSize),
  index('member_pb_activity_idx').on(t.activity, t.centis),
]);

/**
 * Something that happened worth telling the clan about — a pet, a unique off the boss everyone is
 * racing, a death to that same boss — filed against whatever was running at the time.
 *
 * WHY A TABLE AND NOT A DISCORD POST. All of this already flies past in a webhook and is gone. The
 * week it belongs to is exactly the context that makes it a story ("Rift guardian, during Runecrafting
 * week, at 41k XP in"), and that context only exists here.
 *
 * NEVER SCORES ANYTHING. Every row is client-reported: the plugin says it saw a drop, and no
 * hiscores read can confirm that. Standings stay on the sweep's numbers; this is the colour around
 * them. Read `lib/moments.ts` before wiring one of these into anything that awards a point.
 *
 * Both scopes are nullable and BOTH may be set: a pet during a Runecrafting SOTW that is also
 * mid-bingo belongs to both, and forcing a choice would lose one of them. A row with neither is
 * never written — nothing was running, so nobody is looking.
 */
export const moments = pgTable('moments', {
  id: serial('id').primaryKey(),
  clanMemberId: integer('clan_member_id').notNull().references(() => clanMemberships.id, { onDelete: 'cascade' }),
  /** Display name at the time. Denormalized so an old moment still reads right after a rename. */
  rsn: text('rsn').notNull(),
  /** 'pet' | 'unique' | 'death' | 'loot' | 'ca' | 'level' | 'clog' | 'diary' | 'quest' — see MomentKind in lib/moments.ts. */
  kind: text('kind').notNull(),
  weeklyCompetitionId: integer('weekly_competition_id').references(() => weeklyCompetitions.id, { onDelete: 'cascade' }),
  eventId: integer('event_id').references(() => events.id, { onDelete: 'cascade' }),
  /**
   * Which side they were on WHEN IT HAPPENED, on a team event.
   *
   * Derivable from players(eventId, clanMemberId) — but only for where they are NOW, which is a
   * different fact: subbing someone across teams mid-event would drag every death they'd already
   * died over to their new side. On a clan-v-clan, "which side" is the entire question, so it's
   * stamped at ingest instead of re-derived at read time. Null on a solo/weekly moment.
   */
  teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
  /** The item, when there is one. Deaths have none; a pet whose name we couldn't resolve has a name only. */
  itemId: integer('item_id'),
  itemName: text('item_name'),
  quantity: integer('quantity').notNull().default(1),
  /** GE value of the item (or the whole haul, for a 'loot' moment), as the client priced it. */
  valueGp: bigint('value_gp', { mode: 'number' }),
  /** What it came from / what killed them — an NPC, a chest, an activity. Null when unknown. */
  source: text('source'),
  /** 'npc' | 'event' | 'pvp' | 'pickpocket' | 'skill' — the plugin's own loot-source taxonomy. */
  sourceKind: text('source_kind'),
  /** Killcount at the moment, when the client knew it. What makes a spoon measurable. */
  kc: integer('kc'),
  // The player's XP in the competition's skill when this landed (a skilling pet in a skill week), from
  // the site's live reading. Null for everything else and for rows from before this was recorded.
  statXp: integer('stat_xp'),
    // Where it happened (lib/momentPlace), for analytics: map region, and inside a raid its mode,
    // Tombs level and party size. Null when the plugin did not say (older clients, non-plugin rows).
    regionId: integer('region_id'),
    raid: text('raid'),
    raidMode: text('raid_mode'),
    raidLevel: integer('raid_level'),
    partySize: integer('party_size'),
  /** 1-in-N, priced HERE from the shipped drop dataset — never trusted from the client. */
  rarityDenominator: integer('rarity_denominator'),
  /**
   * COMBAT TASKS only: which tier it was. Read from our own CA dataset by task name (the client's
   * tier is a fallback for a task added to the game since it was built), and stored rather than
   * re-derived so an old line still reads right after the dataset moves on. NULL on every other kind.
   */
  tier: text('tier'),
  /** Separate-save world this happened on. Null is the main game. Kept out of normal feeds. */
  worldMode: text('world_mode'),
  /** Display label frozen at ingest, including modes discovered from the world-list activity. */
  worldModeLabel: text('world_mode_label'),
  /** When it happened in game (client clock, clamped server-side) vs when we stored it. */
  occurredAt: text('occurred_at').notNull(),
  noticedAt: text('noticed_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  /**
   * The client's own idempotency key for this moment. A pet fires three chat lines and a kill fires
   * two loot events, so the same thing arrives more than once by design — and a retry after a
   * timeout arrives again on purpose. Unique per member, so all of them collapse to one row.
   */
  dedupKey: text('dedup_key').notNull(),
}, (t) => [
  uniqueIndex('moments_member_dedup_idx').on(t.clanMemberId, t.dedupKey),
  index('moments_weekly_idx').on(t.weeklyCompetitionId, t.occurredAt),
  index('moments_event_idx').on(t.eventId, t.occurredAt),
  index('moments_member_idx').on(t.clanMemberId, t.occurredAt),
  index('moments_world_mode_idx').on(t.worldMode, t.occurredAt),
  // The clan-wide rows (no board, no week) by age: what the 30-day achievement sweep reads.
  index('moments_clanwide_idx').on(t.occurredAt).where(sql`event_id is null and weekly_competition_id is null`),
]);

export type MemberClog = typeof memberClog.$inferSelect;
export type MemberClogItem = typeof memberClogItems.$inferSelect;
export type MemberClogKc = typeof memberClogKc.$inferSelect;
export type MemberPersonalBest = typeof memberPersonalBests.$inferSelect;
export type Moment = typeof moments.$inferSelect;


// ── Emission routing (H5) ──────────────────────────────────────────────────────────────────────
// Where a person's social notifications go once one account plays in several clans. The default is
// computed from seats; these rows only hold the deviations. See lib/emissionRouting
// and drizzle/0073 for the model.

export const accountClanEmission = pgTable('account_clan_emission', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  // The override. false silences this clan; true is an explicit opt-in (lib/emissionRouting).
  enabled: boolean('enabled').notNull(),
  updatedAt: text('updated_at')
    .default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`)
    .notNull(),
}, (t) => [uniqueIndex('account_clan_emission_unique').on(t.accountId, t.clanId)]);

export const userWebhooks = pgTable('user_webhooks', {
  id: serial('id').primaryKey(),
  // The PERSON's destination — keyed on the login, so it survives moving between clans.
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  label: text('label'),
  /** JSON array of channel keys this destination wants, e.g. ["rareDrops","deaths"]. */
  kinds: text('kinds').default('[]').notNull(),
  /** LEGACY gp floor (0073), superseded by min_value; no longer read. */
  minRarity: integer('min_rarity'),
  /** Own filter for drops: worth at least this many gp. Null = follow the person's effective value gate. */
  minValue: integer('min_value'),
  /** Own filter for drops: rarer than 1 in N. Null = follow the person's effective rarity gate. */
  minDropRarity: integer('min_drop_rarity'),
  /** Own filter: 'or' | 'and' (both thresholds needed). Null = follow the person's effective choice. */
  minDropMode: text('min_drop_mode'),
  createdAt: text('created_at')
    .default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`)
    .notNull(),
}, (t) => [index('user_webhooks_user_idx').on(t.userId)]);

// Extra destinations for ONE event's posts (lib/eventWebhooks) — on top of the host's bingo channel
// and the co-host fan-out, never instead of them. teamId null = the whole event; set = only that
// team's drops/completions/win (plus any event-wide kinds the hook also asked for).
/**
 * Every message an admin posted through Admin → Post to Discord (lib/discord-broadcast), kept so it
 * can be found, edited and deleted later. `message_ids` are the Discord messages it became (a long
 * post splits), in order. Deleting removes the messages in Discord and stamps `deleted_at`.
 */
export const discordBroadcasts = pgTable('discord_broadcasts', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  channelId: text('channel_id').notNull(),
  messageIds: jsonb('message_ids').$type<string[]>().notNull().default([]),
  title: text('title'),
  body: text('body').notNull(),
  asEmbed: boolean('as_embed').notNull().default(true),
  colorHex: text('color_hex'),
  mentionRoleId: text('mention_role_id'),
  sentByUserId: integer('sent_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  editedAt: timestamp('edited_at', { withTimezone: true }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (table) => [
  index('discord_broadcasts_clan_created_idx').on(table.clanId, table.createdAt),
]);

/**
 * A tile a co-host clan suggests for the host's board (lib/cohostBoardAccess 'suggest'). The host
 * accepts it — which adds it as a tile, or writes it over a placeholder on a fixed grid — or turns
 * it down with a note.
 */
export const tileSuggestions = pgTable('tile_suggestions', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  details: text('details'),
  points: integer('points'),
  // 'pending' | 'accepted' | 'rejected'
  status: text('status').notNull().default('pending'),
  note: text('note'),
  tileId: integer('tile_id').references(() => tiles.id, { onDelete: 'set null' }),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('tile_suggestions_event_status_idx').on(table.eventId, table.status),
]);

export const eventWebhooks = pgTable('event_webhooks', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').references(() => teams.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  label: text('label'),
  /** JSON array of post kinds (lib/eventWebhooks EVENT_POST_KINDS) this hook receives. */
  kinds: text('kinds').default('[]').notNull(),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at')
    .default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`)
    .notNull(),
}, (t) => [index('event_webhooks_event_idx').on(t.eventId)]);

export type EventWebhook = typeof eventWebhooks.$inferSelect;

export type AccountClanEmission = typeof accountClanEmission.$inferSelect;
export type UserWebhook = typeof userWebhooks.$inferSelect;

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// Forge's old outbox — UNUSED, kept so the table's shape stays on record
// ─────────────────────────────────────────────────────────────────────────────────────────────────
//
// Forge used to run its own copy of the sweep and append a line here when a snapshot moved, for
// this app to score. That design is retired: Forge now only fetches what this app queues in
// `hiscores_fetches` (below), and this app applies every result through lib/statsSweep. Nothing
// reads or writes this table any more. Kept in the schema so a generate does not emit a DROP
// for a table that may still hold rows on older databases; drop it deliberately in a later migration.
export type ForgeEventKind = 'snapshot.changed' | 'account.unranked' | 'rsn.changed';
export const forgePlayerEvents = pgTable(
  'forge_player_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    // See ForgeEventKind. Kept as text, not an enum, so Forge can add a kind the Site learns to
    // handle later without a lock-stepped migration on both sides.
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
  },
  (t) => [index('forge_player_events_unconsumed_idx').on(t.id).where(sql`${t.consumedAt} IS NULL`)],
);
export type ForgePlayerEvent = typeof forgePlayerEvents.$inferSelect;

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// The hiscores fetch queue — this app decides, Anvil.Forge fetches (drizzle/0125)
// ─────────────────────────────────────────────────────────────────────────────────────────────────
//
// With STATS_SWEEP_OWNER=forge the sweep (lib/statsSweep) still builds its due list exactly as it
// always has, but instead of calling Jagex it queues a row here. Forge fetches under one global rate
// limit and stores the raw JSON body; the next drain parses it with lib/hiscores and applies it
// through the same code the in-app fetch uses. Forge holds no copy of the sweep's rules, so there is
// nothing for the two to drift apart on.
// 'hardcore' is Hardcore IRONMAN (the account-type probe). The game-mode world tables
// (lib/modeHiscores) have their own names — 'hardcore_mains' is the Hardcore Worlds save.
export type HiscoresFetchMode =
  | 'main'
  | 'ironman'
  | 'hardcore'
  | 'ultimate'
  | 'hardcore_mains'
  | 'seasonal'
  | 'deadman'
  | 'fresh_start'
  | 'tournament';
export type HiscoresFetchOutcome = 'ok' | 'unranked' | 'transient';
export const hiscoresFetches = pgTable(
  'hiscores_fetches',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    rsn: text('rsn').notNull(),
    /** normalizeRsn(rsn): dedupes a request and matches a result back to its work entry. */
    rsnKey: text('rsn_key').notNull(),
    mode: text('mode').$type<HiscoresFetchMode>().notNull().default('main'),
    accountId: integer('account_id'),
    /**
     * -1 = a late joiner waiting on their start line (lib/startingStats; Forge caps it at a fifth of
     * each claim), 0 = a competition is waiting, 1 = roster filler, 2 = background probes. Lower goes
     * first.
     */
    priority: smallint('priority').notNull().default(1),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }),
    outcome: text('outcome').$type<HiscoresFetchOutcome>(),
    /** The raw index_lite.json body; only when outcome = 'ok'. */
    body: text('body'),
    error: text('error'),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('hiscores_fetches_pending_uq').on(t.rsnKey, t.mode).where(sql`${t.fetchedAt} IS NULL`),
    index('hiscores_fetches_claim_idx').on(t.priority, t.requestedAt).where(sql`${t.fetchedAt} IS NULL`),
    index('hiscores_fetches_ready_idx')
      .on(t.fetchedAt)
      .where(sql`${t.fetchedAt} IS NOT NULL AND ${t.consumedAt} IS NULL`),
  ],
);
export type HiscoresFetch = typeof hiscoresFetches.$inferSelect;

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// The clan coffer — one gp ledger per clan
// ─────────────────────────────────────────────────────────────────────────────────────────────────
//
// Clans fund their own events out of a pot: members donate gp in game, staff confirm it, and the
// balance pays out mission prizes (lib/missionAwards) as they are claimed. Every movement is a row
// here — there is no `clans.balance` column, because a cached total is a number that can disagree
// with its own history, and the history is the thing people argue about.
//
// ONE table for the movements below, told apart by `kind`:
//   'donation'   — a member says they handed gp in. POSITIVE, and it counts for NOTHING until staff
//                  approve it: an unapproved donation is a claim, not money.
//   'withdrawal' — a coffer→bank custody transfer the RuneLite plugin saw. NEGATIVE for the audit
//                  trail, but excluded from the available-balance math: banking gp is not spending
//                  it. Named only when the local player's game message agrees.
//   'adjustment' — staff correcting reality (seed the pot, write off gp spent outside Anvil, fix a
//                  typo). Signed either way, counts the moment it is written.
//   'award'      — a mission prize owed to a player. NEGATIVE, written the moment the prize is
//                  claimed ('reserved'), so the same gp cannot be promised to two winners while a
//                  treasurer is still sending the first one. Becomes 'paid' when they send it, or
//                  'cancelled' if the claim is undone — and only then stops holding the money.
//   'refund'     — gp coming back (a cancelled payout that was already sent). POSITIVE.
//
// `amount` is SIGNED and in gp, so the balance is one SUM over the rows that count (lib/coffer
// `settledAmount`). It is a bigint because a clan coffer outgrows int4 — 2.1b gp is a normal number
// in this game, and the overall-xp overflow already taught us that lesson once.
export type CofferKind = 'donation' | 'withdrawal' | 'adjustment' | 'award' | 'pool' | 'refund';
// 'unfunded' is an award that was never reserved because the pot was dry when the prize was claimed.
// It holds no money and never will — it is kept so the ledger can say WHY somebody won a mission and
// took points instead of gp, which is the first question they ask.
export type CofferStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'reserved'
  | 'paid'
  | 'cancelled'
  | 'unfunded';
export const cofferEntries = pgTable('coffer_entries', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  // See CofferKind. Text, not an enum, so a new movement kind is a code change not a migration.
  kind: text('kind').notNull(),
  // Signed gp. Donations/refunds positive, custody transfers/awards negative, adjustments either way.
  amount: bigint('amount', { mode: 'number' }).notNull(),
  // See CofferStatus. Which values are legal depends on the kind (donations sit pending → approved
  // or rejected; awards reserved → paid / cancelled / unfunded; adjustments and refunds land approved).
  status: text('status').notNull().default('pending'),
  // WHO. The member the movement is about — the donor, or the winner owed a prize. Null for a
  // clan-level adjustment that is nobody's in particular. `rsn` is captured at write time so a
  // deleted membership still reads as a name rather than a gap.
  clanMemberId: integer('clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  rsn: text('rsn'),
  // The signed-in person who filed it (a donor reporting their own gift, or the staffer adjusting).
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  // Who moved it out of 'pending'/'reserved' — the approver of a donation, or the treasurer who
  // actually sent a prize. Both live here because both answer the same question: who signed this off.
  settledByUserId: integer('settled_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  settledAt: text('settled_at'),
  // Award rows only: which mission was claimed, by which completion, in which place. `completionId`
  // is the idempotency key — the settle pass runs every minute over the same open missions, and one
  // completion may only ever mint one award (unique index below).
  eventId: integer('event_id').references(() => events.id, { onDelete: 'set null' }),
  tileId: integer('tile_id').references(() => tiles.id, { onDelete: 'set null' }),
  completionId: integer('completion_id').references(() => completions.id, { onDelete: 'cascade' }),
  /**
   * The OTHER thing an award can be for: finishing top of a Skill or Boss of the Week. A mission
   * award is keyed by the completion that claimed it; a weekly has no completion, so the pair
   * (competition, place) is what must be unique instead — see the index below.
   */
  weeklyCompetitionId: integer('weekly_competition_id').references(() => weeklyCompetitions.id, { onDelete: 'set null' }),
  place: integer('place'),
  /**
   * An item hunt BOUNTY award (lib/itemHunt huntBountyClaims): the row's item and which player to get
   * it this pays (1 = the first). `place` is null on these, so they never meet the place prizes'
   * index; (competition, item, item place) is their own.
   */
  itemId: integer('item_id'),
  itemPlace: integer('item_place'),
  // Storage URL of a proof screenshot (donation evidence, or the treasurer's payment shot).
  proofBlobUrl: text('proof_blob_url'),
  /** Which pot: 'gp' (the main game coffer) or 'hcw' (a Hardcore Worlds coffer staff keep by hand). */
  currency: text('currency').notNull().default('gp'),
  note: text('note'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (t) => [
  index('coffer_entries_clan_idx').on(t.clanId),
  index('coffer_entries_clan_status_idx').on(t.clanId, t.status),
  index('coffer_entries_member_idx').on(t.clanMemberId),
  // One award per completion. Partial so the many null completionIds (donations, adjustments) don't
  // collide — NULLs are distinct in a unique index anyway, but the predicate says why.
  uniqueIndex('coffer_entries_completion_unique').on(t.completionId).where(sql`${t.completionId} IS NOT NULL`),
  // One award per (competition, place). A weekly prize has no completion to key on, and the settle
  // pass is allowed to run twice — this is what makes the second run a no-op rather than a payout.
  uniqueIndex('coffer_entries_weekly_place_unique')
    .on(t.weeklyCompetitionId, t.place)
    .where(sql`${t.weeklyCompetitionId} IS NOT NULL`),
  // One award per (competition, bounty item, item place): a second settle pass is a no-op here too.
  uniqueIndex('coffer_entries_weekly_bounty_unique')
    .on(t.weeklyCompetitionId, t.itemId, t.itemPlace)
    .where(sql`${t.weeklyCompetitionId} IS NOT NULL AND ${t.itemId} IS NOT NULL`),
]);
export type CofferEntry = typeof cofferEntries.$inferSelect;

// Last physical balance observed in the OSRS Clan Coffer. This deliberately does not replace the
// ledger above: Anvil's pot can include off-game funds and reserved prizes, while this row answers
// the narrower audit question “what was actually in the in-game coffer when a client last looked?”
export const clanCofferSyncState = pgTable('clan_coffer_sync_state', {
  clanId: integer('clan_id').primaryKey().references(() => clans.id, { onDelete: 'cascade' }),
  balance: bigint('balance', { mode: 'number' }).notNull(),
  observedByClanMemberId: integer('observed_by_clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  observedAt: timestamp('observed_at', { withTimezone: true }).notNull().defaultNow(),
  lastEventKey: text('last_event_key').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
export type ClanCofferSyncState = typeof clanCofferSyncState.$inferSelect;

// Append-only receipt for every accepted observation, including baselines and duplicate observers.
// `(clan,event_key)` is the network retry idempotency boundary; the state row plus advisory lock
// handles distinct clients independently reporting the same physical change.
export const clanCofferSyncEvents = pgTable('clan_coffer_sync_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  eventKey: text('event_key').notNull(),
  kind: text('kind').notNull(),
  outcome: text('outcome').notNull(),
  amount: bigint('amount', { mode: 'number' }).notNull().default(0),
  beforeBalance: bigint('before_balance', { mode: 'number' }).notNull(),
  afterBalance: bigint('after_balance', { mode: 'number' }).notNull(),
  actorConfirmed: boolean('actor_confirmed').notNull().default(false),
  clanMemberId: integer('clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  rsn: text('rsn'),
  cofferEntryId: integer('coffer_entry_id').references(() => cofferEntries.id, { onDelete: 'set null' }),
  pluginVersion: text('plugin_version'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('clan_coffer_sync_events_clan_event_unique').on(t.clanId, t.eventKey),
  index('clan_coffer_sync_events_clan_created_idx').on(t.clanId, t.createdAt),
]);
export type ClanCofferSyncEvent = typeof clanCofferSyncEvents.$inferSelect;

// The clan-chat line every member sees when someone uses the coffer ("Nisbro has deposited 519 coins
// into the coffer."), as reported by the mover's own plugin — one row per movement (lib/cofferBroadcast).
// `reporters` holds the PERSON (players.id) who reported it; a different person's coffer reading of the
// same movement makes it money. (Arrays from when every member's plugin reported every line.)
export const clanCofferBroadcasts = pgTable('clan_coffer_broadcasts', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  actorRsn: text('actor_rsn').notNull(),
  actorKey: text('actor_key').notNull(),
  direction: text('direction').notNull(),
  amount: bigint('amount', { mode: 'number' }).notNull(),
  reporters: integer('reporters').array().notNull().default(sql`'{}'::integer[]`),
  /** The seat the report came from. */
  reporterSeats: integer('reporter_seats').array().notNull().default(sql`'{}'::integer[]`),
  cofferEntryId: integer('coffer_entry_id').references(() => cofferEntries.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('clan_coffer_broadcasts_match_idx').on(t.clanId, t.actorKey, t.createdAt),
]);

// ── What broke, and how often ────────────────────────────────────────────────────────────────────
//
// The platform had no way to learn it was broken. A board that 500s at two in the morning, mid-event,
// was discovered when somebody posted in Discord — the app writes a line to stdout and the line goes
// into a container log nobody reads. (`@vercel/analytics` was the only observability dependency, and
// did nothing at all on a self-hosted box; usage is now first-party — see analyticsEvents.)
//
// AGGREGATED, NOT A LOG. One row per distinct failure (see lib/errorFingerprint), with a count and a
// last-seen. A raw event table would be a second, worse container log: the same broken tile handler
// firing four thousand times overnight is ONE thing to fix, and a digest that says so is readable
// where four thousand rows are not.
//
// Retention is the pruning pass in lib/errorEvents, not a policy document: this table exists to say
// what is wrong NOW, and a failure nobody has seen for a month is either fixed or not worth a row.
export const errorEvents = pgTable('error_events', {
  id: serial('id').primaryKey(),
  // The identity of a FAILURE, not of an occurrence — stable across the many times it happens, and
  // deliberately blind to ids and numbers so "event 5 not found" and "event 91 not found" are one
  // row rather than two hundred.
  fingerprint: text('fingerprint').notNull(),
  // Which clan the request was for. Null for the apex and for anything that failed before a clan
  // could be resolved — both legitimate, and worth telling apart from "every clan".
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  message: text('message').notNull(),
  /** Top frames only, truncated. Enough to find the code; not a place to accumulate megabytes. */
  stack: text('stack'),
  /** Where it happened, with ids stripped the same way the fingerprint strips them. */
  path: text('path'),
  method: text('method'),
  /** Next's own words for the context: 'render' | 'route' | 'action' | 'middleware', and the router. */
  source: text('source'),
  /** The build this happened on, so a fix can be told from a recurrence. */
  release: text('release'),
  count: integer('count').notNull().default(1),
  firstSeenAt: text('first_seen_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  lastSeenAt: text('last_seen_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  /**
   * The count at the last digest. The digest reports the DELTA, so a failure that is still happening
   * keeps being reported and one that stopped goes quiet on its own.
   */
  notifiedCount: integer('notified_count').notNull().default(0),
  notifiedAt: text('notified_at'),
  /** Set by a human on /staff/errors. A resolved row that happens again clears this and re-reports. */
  resolvedAt: text('resolved_at'),
  resolvedByUserId: integer('resolved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
}, (t) => [
  // The upsert key. One row per (failure, clan): the same bug in two clans is usually one bug, but
  // "only this clan" is the single most useful thing to be able to see at a glance.
  //
  // NULLS NOT DISTINCT, and the table does not work without it. `clan_id` is null for every apex
  // failure, and Postgres treats NULLs as distinct in a unique key by default — so the ON CONFLICT
  // in lib/errorEvents would never match, and one broken apex page firing in a loop would insert a
  // fresh row per occurrence instead of incrementing one. That is the exact failure mode this table
  // exists to make readable, reproduced inside the table itself.
  unique('error_events_fingerprint_clan_unique').on(t.fingerprint, t.clanId).nullsNotDistinct(),
  index('error_events_last_seen_idx').on(t.lastSeenAt),
  index('error_events_clan_idx').on(t.clanId),
]);
export type ErrorEvent = typeof errorEvents.$inferSelect;


// ── Guides ───────────────────────────────────────────────────────────────────────────────────
//
// In-game guides (raids, bosses, money makers…) written in Discord's own markdown so the same text
// reads right on the site and in a channel. TWO OWNERS, ONE TABLE:
//
//   clan_id NULL  — the ANVIL LIBRARY. Written by platform guide editors, shown on every clan's
//                   /guides page, always current.
//   clan_id SET   — a clan's own guide: written from scratch, or COPIED from a library guide.
//
// A copy remembers where it came from (source_guide_id) and which library version it matches
// (source_version). While `follows_source` is true the copy has no edits of its own and is kept in
// step automatically — including the Discord messages it was posted as. The first local edit flips
// it off: from then on a library update is an OFFER ("updated — review & sync"), never an overwrite
// of somebody's work. See lib/guides/store.

export const guides = pgTable('guides', {
  id: serial('id').primaryKey(),
  // NULL = the Anvil library. See the note above.
  clanId: integer('clan_id').references(() => clans.id, { onDelete: 'cascade' }),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull().default(''),
  // A guide_categories key — the platform's, or this clan's own (lib/guideCategoryStore).
  category: text('category').notNull().default('general'),
  coverUrl: text('cover_url'),
  // Discord-flavoured markdown. A line holding only `---` starts a new Discord message.
  body: text('body').notNull().default(''),
  // 'draft' | 'published'. Drafts are invisible to members and are never synced to copies.
  status: text('status').notNull().default('draft'),
  // Bumped on every content change. Library versions are what copies compare against.
  version: integer('version').notNull().default(1),
  sortOrder: integer('sort_order').notNull().default(0),
  sourceGuideId: integer('source_guide_id').references((): AnyPgColumn => guides.id, { onDelete: 'set null' }),
  sourceVersion: integer('source_version'),
  followsSource: boolean('follows_source').notNull().default(false),
  // 'guide' | 'route' (a progression route: its body holds a route block, lib/guideRoutes).
  kind: text('kind').notNull().default('guide'),
  // Upkeep: a game update made part of it stale (lib/guideCommunity markStale). Null = current.
  staleNote: text('stale_note'),
  staleAt: text('stale_at'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  publishedAt: text('published_at'),
}, (t) => [
  // NULLS NOT DISTINCT so two library guides cannot share a slug either (clan_id is null for both).
  unique('guides_clan_slug_unique').on(t.clanId, t.slug).nullsNotDistinct(),
  // A clan copies a library guide once; copying again opens the copy it already has.
  uniqueIndex('guides_clan_source_unique').on(t.clanId, t.sourceGuideId).where(sql`source_guide_id is not null`),
  index('guides_source_idx').on(t.sourceGuideId),
]);
export type Guide = typeof guides.$inferSelect;

/** Every saved version of a guide — what the "what changed" view diffs against. */
export const guideRevisions = pgTable('guide_revisions', {
  id: serial('id').primaryKey(),
  guideId: integer('guide_id').notNull().references(() => guides.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull().default(''),
  body: text('body').notNull(),
  // The editor's one-liner ("Updated for the new tbow spec"), shown to clans offered the update.
  note: text('note'),
  editedByUserId: integer('edited_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
}, (t) => [
  uniqueIndex('guide_revisions_guide_version_unique').on(t.guideId, t.version),
]);

/**
 * One posting of a guide to Discord: the channel (or forum thread) and the message ids it became,
 * so an edit to the guide can edit those same messages in place instead of posting it again.
 */
export const guidePosts = pgTable('guide_posts', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  guideId: integer('guide_id').notNull().references(() => guides.id, { onDelete: 'cascade' }),
  // The channel picked: a text/announcement channel, or a forum.
  channelId: text('channel_id').notNull(),
  channelName: text('channel_name'),
  // 'text' | 'forum'
  channelKind: text('channel_kind').notNull().default('text'),
  // For a forum: the post (thread) created for this guide. Messages live in the thread.
  threadId: text('thread_id'),
  messageIds: jsonb('message_ids').$type<string[]>().notNull().default([]),
  // The guide version these messages currently show, and a hash of exactly what was sent, so a
  // save that changes nothing Discord renders costs no API calls.
  postedVersion: integer('posted_version').notNull().default(0),
  contentHash: text('content_hash'),
  // Re-sync the messages whenever the guide changes. Off = a frozen snapshot.
  autoUpdate: boolean('auto_update').notNull().default(true),
  // Anvil created this channel for this one guide (a bulk "channel per guide"): removing the post
  // deletes the channel — the bot holds Manage Channels, having made it.
  ownsChannel: boolean('owns_channel').notNull().default(false),
  // The bulk post this came from (guide_bulk_runs), so a whole run can be undone at once.
  bulkRunId: integer('bulk_run_id'),
  // Which levels and setups this post carries (lib/guideSelection PostSelection). NULL = a post from
  // before selections: the original compact format, so it keeps editing in place unchanged.
  selection: jsonb('selection').$type<PostSelection | null>(),
  lastError: text('last_error'),
  postedByUserId: integer('posted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  index('guide_posts_guide_idx').on(t.guideId),
  index('guide_posts_clan_idx').on(t.clanId),
]);
export type GuidePost = typeof guidePosts.$inferSelect;

/**
 * A guide somebody outside the library team wrote — or an edit they suggest to a library guide —
 * waiting for a platform guide editor to approve it (lib/guideProposals). Approving a NEW guide
 * creates it in the library; approving an EDIT saves it as the library guide's next version, which
 * then reaches clans exactly like any other library update. The proposal row stays as the record of
 * who wrote what and what the reviewer said.
 */
export const guideProposals = pgTable('guide_proposals', {
  id: serial('id').primaryKey(),
  proposerUserId: integer('proposer_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // NULL = a new guide; set = a suggested edit to this library guide.
  targetGuideId: integer('target_guide_id').references(() => guides.id, { onDelete: 'set null' }),
  // The library version the edit was written against — the review shows when the guide has moved on.
  baseVersion: integer('base_version'),
  title: text('title').notNull(),
  summary: text('summary').notNull().default(''),
  category: text('category').notNull().default('general'),
  coverUrl: text('cover_url'),
  body: text('body').notNull().default(''),
  // The proposer's pitch: why, and what changed.
  note: text('note'),
  // 'pending' | 'approved' | 'rejected' | 'withdrawn'
  status: text('status').notNull().default('pending'),
  reviewNote: text('review_note'),
  reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  resultGuideId: integer('result_guide_id').references(() => guides.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  reviewedAt: text('reviewed_at'),
}, (t) => [
  index('guide_proposals_status_idx').on(t.status),
  index('guide_proposals_proposer_idx').on(t.proposerUserId),
]);
export type GuideProposal = typeof guideProposals.$inferSelect;

/**
 * Guide categories. clan_id NULL = the platform's list (every guide can use it; staff manage it at
 * /staff/guides/categories); clan_id set = a clan's own extras, usable only by that clan's guides.
 * Archiving hides a category from pickers without breaking the guides already filed under it.
 */
export const guideCategories = pgTable('guide_categories', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').references(() => clans.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  label: text('label').notNull(),
  icon: text('icon').notNull().default('📖'),
  sortOrder: integer('sort_order').notNull().default(0),
  // Library guides in this category must cover Beginner/Intermediate/Advanced (lib/guideTiers).
  requiresLevels: boolean('requires_levels').notNull().default(true),
  archived: boolean('archived').notNull().default(false),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  unique('guide_categories_clan_key_unique').on(t.clanId, t.key).nullsNotDistinct(),
]);
export type GuideCategoryRow = typeof guideCategories.$inferSelect;

// ── Guide pieces (lib/guidePieces) ───────────────────────────────────────────────────────────
//
// The guide model underneath the piece editor and panel: a library guide is made of small pieces
// (steps, a loadout, what kills you, a kit…) placed by section → role → variant, so a clan can
// change ONE piece and keep following the rest of Anvil's. This replaces, per piece, what a whole
// guide copy does with follows_source: no override = the clan follows Anvil's piece; an override is
// the clan's own, and an Anvil change to that piece afterwards is an offer (anvilChanged), never an
// overwrite. Bodies are validated per kind before they are stored (lib/guidePieces/schema).

/** A piece of an Anvil library guide. Written only by platform guide editors. */
export const guidePieces = pgTable('guide_pieces', {
  id: serial('id').primaryKey(),
  guideId: integer('guide_id').notNull().references(() => guides.id, { onDelete: 'cascade' }),
  // A raid room or boss phase ("akkha", "p2"), or "tactics" for simple content.
  sectionKey: text('section_key').notNull().default('tactics'),
  // '*' = everyone's base; "melee", "ranged"… layer on it.
  roleKey: text('role_key').notNull().default('*'),
  // { level?, account?, teamSize?: {min,max}, raidLevel?: {min,max} }; {} = every player.
  variant: jsonb('variant').$type<Record<string, unknown>>().notNull().default({}),
  // steps | danger | loadout | fallbacks | spec | checks | technique | kit | note
  kind: text('kind').notNull(),
  body: jsonb('body').$type<unknown>().notNull(),
  position: integer('position').notNull().default(0),
  // Bumped on every change to what the piece says; overrides compare against it.
  version: integer('version').notNull().default(1),
  // 'draft' | 'published'
  status: text('status').notNull().default('draft'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  index('guide_pieces_guide_idx').on(t.guideId, t.sectionKey, t.position),
]);
export type GuidePieceRow = typeof guidePieces.$inferSelect;

/**
 * A clan's own version of one Anvil piece (piece_id set: a new body, or hidden), or a piece the clan
 * added (piece_id null: guide/section/role/kind say where it goes). If Anvil deletes a piece a clan
 * overrode, the override keeps its body and becomes the clan's own piece (ON DELETE SET NULL).
 */
export const guidePieceOverrides = pgTable('guide_piece_overrides', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  pieceId: integer('piece_id').references(() => guidePieces.id, { onDelete: 'set null' }),
  // The library guide it belongs to (copied from the piece for an override).
  guideId: integer('guide_id').notNull().references(() => guides.id, { onDelete: 'cascade' }),
  sectionKey: text('section_key').notNull().default('tactics'),
  roleKey: text('role_key').notNull().default('*'),
  variant: jsonb('variant').$type<Record<string, unknown>>().notNull().default({}),
  kind: text('kind').notNull(),
  // Null only while hidden.
  body: jsonb('body').$type<unknown>(),
  hidden: boolean('hidden').notNull().default(false),
  // Null = Anvil's position.
  position: integer('position'),
  // The Anvil piece's version this was written against (null for a clan-added piece).
  basedOnVersion: integer('based_on_version'),
  version: integer('version').notNull().default(1),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  // One override per clan per Anvil piece (clan-added rows have piece_id null and are many).
  unique('guide_piece_overrides_clan_piece_unique').on(t.clanId, t.pieceId),
  index('guide_piece_overrides_clan_guide_idx').on(t.clanId, t.guideId),
  index('guide_piece_overrides_piece_idx').on(t.pieceId),
]);
export type GuidePieceOverrideRow = typeof guidePieceOverrides.$inferSelect;

/**
 * Every saved state of a piece or an override, for history and one-click revert. clan_id null = an
 * Anvil piece's history. Kept when the row it describes goes (the ids are set null).
 */
export const guidePieceRevisions = pgTable('guide_piece_revisions', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').references(() => clans.id, { onDelete: 'cascade' }),
  guideId: integer('guide_id').notNull().references(() => guides.id, { onDelete: 'cascade' }),
  pieceId: integer('piece_id').references(() => guidePieces.id, { onDelete: 'set null' }),
  overrideId: integer('override_id').references(() => guidePieceOverrides.id, { onDelete: 'set null' }),
  version: integer('version').notNull(),
  kind: text('kind').notNull(),
  body: jsonb('body').$type<unknown>(),
  hidden: boolean('hidden').notNull().default(false),
  // section/role/variant/position/status at the time.
  meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
  // 'create' | 'update' | 'hide' | 'show' | 'revert' | 'take-anvil' | 'keep-ours' | 'delete'
  action: text('action').notNull(),
  editedByUserId: integer('edited_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('guide_piece_revisions_piece_idx').on(t.pieceId, t.version),
  index('guide_piece_revisions_override_idx').on(t.overrideId, t.version),
  index('guide_piece_revisions_clan_guide_idx').on(t.clanId, t.guideId),
]);

/**
 * Where a content is in the game: map region ids tied to a trip content key (lib/tripContent) and,
 * when there is one, its library guide. trip_check = closing the bank here runs the pre-trip check
 * (the plugin is handed these ids as `tripRegions`). Seeded with the regions the check shipped with.
 */
export const guideAreas = pgTable('guide_areas', {
  id: serial('id').primaryKey(),
  contentKey: text('content_key').notNull(),
  guideId: integer('guide_id').references(() => guides.id, { onDelete: 'set null' }),
  regionId: integer('region_id').notNull(),
  // "the ToA lobby": said as "picked from the ToA lobby".
  label: text('label').notNull(),
  tripCheck: boolean('trip_check').notNull().default(true),
  // A shared bank (Ferox Enclave): the content is picked only when one of these items is held.
  cues: jsonb('cues').$type<number[]>().notNull().default([]),
  // No bank here: the check runs only when asked for.
  noBank: boolean('no_bank').notNull().default(false),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  // A region picks one content for the check.
  uniqueIndex('guide_areas_trip_region_unique').on(t.regionId).where(sql`trip_check`),
  unique('guide_areas_content_region_unique').on(t.contentKey, t.regionId),
]);
export type GuideAreaRow = typeof guideAreas.$inferSelect;

/**
 * Platform edits to the gear calculator's data, applied on top of the dataset (lib/dps/store):
 *   kind 'item'    — key = item id. `data` holds the fields to add or replace; `hidden` drops it from pickers.
 *   kind 'monster' — key = "Name#Version". Same.
 *   kind 'effect'  — key = a rule id. `data` is an EffectRule (lib/dps/effects): a bonus the engine
 *                    applies on top of its built-in effects, for gear the code doesn't know yet.
 * Deleting a row reverts to the dataset. Platform only — every clan's numbers are the same.
 */
export const gearOverrides = pgTable('gear_overrides', {
  id: serial('id').primaryKey(),
  kind: text('kind').notNull(),
  key: text('key').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  hidden: boolean('hidden').notNull().default(false),
  note: text('note'),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  uniqueIndex('gear_overrides_kind_key_unique').on(t.kind, t.key),
]);
export type GearOverride = typeof gearOverrides.$inferSelect;

/**
 * A refresh of the gear dataset from the wiki, done from /staff instead of a deploy. The newest row
 * replaces the bundled src/data/gear*.json; older rows are kept (a few) so a bad refresh can be
 * rolled back by deleting the newest.
 */
export const gearDatasets = pgTable('gear_datasets', {
  id: serial('id').primaryKey(),
  items: jsonb('items').$type<unknown[]>().notNull(),
  monsters: jsonb('monsters').$type<unknown[]>().notNull(),
  itemCount: integer('item_count').notNull(),
  monsterCount: integer('monster_count').notNull(),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
});

/**
 * One bulk post of guides (lib/guideBulk): what Anvil CREATED in the clan's Discord for it, so the
 * whole thing can be removed in one go — the category, the forum, the channels. Only ids Anvil made
 * are listed; a bulk post into an existing channel creates nothing and is undone post by post.
 */
export const guideBulkRuns = pgTable('guide_bulk_runs', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  // 'channels' | 'forum' | 'existing'
  layout: text('layout').notNull(),
  label: text('label').notNull(),
  categoryId: text('category_id'),
  forumId: text('forum_id'),
  channelIds: jsonb('channel_ids').$type<string[]>().notNull().default([]),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('guide_bulk_runs_clan_idx').on(t.clanId),
]);
export type GuideBulkRun = typeof guideBulkRuns.$inferSelect;

// ── Guides redesign (2026-11): community setups, votes, tips, wanted, credit, routes, items ─────
//
// Everything community belongs to the LIBRARY guide (clan_id NULL on the row): a clan copy shows the
// library's community setups and tips too. A row with clan_id set is that clan's own pinned setup,
// shown only on its copy. lib/guideCommunity is the store.

/** A community piece: a setup on a guide level (live at once), or a suggested route step / edit. */
export const guideContributions = pgTable('guide_contributions', {
  id: serial('id').primaryKey(),
  guideId: integer('guide_id').notNull().references(() => guides.id, { onDelete: 'cascade' }),
  // NULL = community, on the library guide. Set = this clan's own pin (its copy only).
  clanId: integer('clan_id').references(() => clans.id, { onDelete: 'cascade' }),
  // 'setup' | 'step' (a suggested route step) | 'edit' (a suggested change to a step's text)
  kind: text('kind').notNull().default('setup'),
  tier: text('tier'),
  // A GearSetup (setup), a RouteStep + { chapter } (step), or { stepId, text, why } (edit).
  data: jsonb('data').$type<Record<string, unknown>>().notNull(),
  name: text('name').notNull(),
  notes: text('notes'),
  authorUserId: integer('author_user_id').references(() => users.id, { onDelete: 'set null' }),
  // setups: 'live' → 'kept' / 'promoted' / 'hidden'. steps and edits: 'pending' → 'promoted' / 'hidden'.
  status: text('status').notNull().default('live'),
  // The reviewer's tag for credit (lib/guideCredit EditTag) when promoted.
  reviewTag: text('review_tag'),
  reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  reviewedAt: text('reviewed_at'),
  // The Wanted request it filled first, if any (+credit).
  wantedId: integer('wanted_id'),
  firstToWrite: boolean('first_to_write').notNull().default(false),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  index('guide_contributions_guide_idx').on(t.guideId, t.status),
  index('guide_contributions_author_idx').on(t.authorUserId),
]);
export type GuideContribution = typeof guideContributions.$inferSelect;

/**
 * "Used it": one row per person per setup of a library guide. `setup_key` is the setup's key in the
 * gear block, or "c<id>" for a community setup (a promoted one keeps "c<id>" through communityId).
 * source 'manual' = the button (needs kc on the boss); 'auto' = the plugin saw the setup worn there
 * (phase 2). last_used_at moves with each auto sighting: a month's reach is the rows used that month.
 */
export const guideSetupVotes = pgTable('guide_setup_votes', {
  id: serial('id').primaryKey(),
  guideId: integer('guide_id').notNull().references(() => guides.id, { onDelete: 'cascade' }),
  setupKey: text('setup_key').notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  source: text('source').notNull().default('manual'),
  kc: integer('kc').notNull().default(0),
  voterClanId: integer('voter_clan_id'),
  weight: real('weight').notNull().default(0),
  createdAt: text('created_at').notNull(),
  lastUsedAt: text('last_used_at').notNull(),
}, (t) => [
  uniqueIndex('guide_setup_votes_unique').on(t.guideId, t.setupKey, t.userId),
  index('guide_setup_votes_used_idx').on(t.lastUsedAt),
]);

/** A report on a community setup or tip, for the curator queue's Reported tab. */
export const guideReports = pgTable('guide_reports', {
  id: serial('id').primaryKey(),
  contributionId: integer('contribution_id').references(() => guideContributions.id, { onDelete: 'cascade' }),
  tipId: integer('tip_id'),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  reason: text('reason').notNull(),
  createdAt: text('created_at').notNull(),
  resolvedAt: text('resolved_at'),
}, (t) => [
  unique('guide_reports_unique').on(t.contributionId, t.tipId, t.userId).nullsNotDistinct(),
]);

/** Community tips and common mistakes on a guide (optionally one level). Plain text. */
export const guideTips = pgTable('guide_tips', {
  id: serial('id').primaryKey(),
  guideId: integer('guide_id').notNull().references(() => guides.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').references(() => clans.id, { onDelete: 'cascade' }),
  tier: text('tier'),
  // 'tip' | 'mistake'
  kind: text('kind').notNull().default('tip'),
  text: text('text').notNull(),
  authorUserId: integer('author_user_id').references(() => users.id, { onDelete: 'set null' }),
  status: text('status').notNull().default('live'),
  createdAt: text('created_at').notNull(),
}, (t) => [index('guide_tips_guide_idx').on(t.guideId, t.status)]);

/** "Found this useful" on a tip, one per person. */
export const guideTipVotes = pgTable('guide_tip_votes', {
  tipId: integer('tip_id').notNull().references(() => guideTips.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull(),
}, (t) => [primaryKey({ columns: [t.tipId, t.userId] })]);

/** The Wanted board: a gap players asked for (or a stale piece that needs upkeep). */
export const guideWanted = pgTable('guide_wanted', {
  id: serial('id').primaryKey(),
  // NULL = a guide that doesn't exist yet (`topic` names it).
  guideId: integer('guide_id').references(() => guides.id, { onDelete: 'cascade' }),
  topic: text('topic'),
  tier: text('tier'),
  accountType: text('account_type'),
  build: text('build'),
  note: text('note'),
  // 'request' | 'stale'
  reason: text('reason').notNull().default('request'),
  requestedByUserId: integer('requested_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  requesters: integer('requesters').notNull().default(1),
  // 'open' | 'filled' | 'closed'
  status: text('status').notNull().default('open'),
  filledByContributionId: integer('filled_by_contribution_id'),
  filledByUserId: integer('filled_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  filledAt: text('filled_at'),
  createdAt: text('created_at').notNull(),
}, (t) => [index('guide_wanted_status_idx').on(t.status)]);

/** Accepted edits with the reviewer's tag, for credit (lib/guideCredit Edit). */
export const guideEditCredits = pgTable('guide_edit_credits', {
  id: serial('id').primaryKey(),
  guideId: integer('guide_id').notNull().references(() => guides.id, { onDelete: 'cascade' }),
  // The piece it touched: "guide", a setup key, "c<id>", a route step id.
  pieceKey: text('piece_key').notNull().default('guide'),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tag: text('tag').notNull(),
  month: text('month').notNull(),
  // The guide version it produced; a later revert marks it reverted.
  version: integer('version'),
  reverted: boolean('reverted').notNull().default(false),
  // The source the credit came from: one row per approved proposal, one per promoted contribution
  // (unique), so a repeated or racing approval can never credit twice.
  proposalId: integer('proposal_id'),
  contributionId: integer('contribution_id'),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('guide_edit_credits_user_idx').on(t.userId, t.month),
  uniqueIndex('guide_edit_credits_proposal_unique').on(t.proposalId).where(sql`proposal_id is not null`),
  uniqueIndex('guide_edit_credits_contribution_unique').on(t.contributionId).where(sql`contribution_id is not null`),
]);

/** A month's featured writers and the curator-picked reward. Never granted automatically. */
export const guideWriterAwards = pgTable('guide_writer_awards', {
  id: serial('id').primaryKey(),
  month: text('month').notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  credit: real('credit').notNull().default(0),
  featured: boolean('featured').notNull().default(true),
  // The curator's pick for the month's Supporter reward, and when staff granted it (lib/supporterGifts).
  picked: boolean('picked').notNull().default(false),
  rewardGrantedAt: text('reward_granted_at'),
  grantedByUserId: integer('granted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
}, (t) => [uniqueIndex('guide_writer_awards_unique').on(t.month, t.userId)]);

/** A person following a progression route, with the manual steps they ticked. */
export const guideRouteFollows = pgTable('guide_route_follows', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  guideId: integer('guide_id').notNull().references(() => guides.id, { onDelete: 'cascade' }),
  manualDone: jsonb('manual_done').$type<string[]>().notNull().default([]),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [uniqueIndex('guide_route_follows_unique').on(t.userId, t.guideId)]);

/** Guides a person opened lately (the plugin's "Recent guides"). */
export const guideViews = pgTable('guide_views', {
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  guideId: integer('guide_id').notNull().references(() => guides.id, { onDelete: 'cascade' }),
  viewedAt: text('viewed_at').notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.guideId] })]);

/** Items an account chose to skip in setups ('cant_afford' / 'dont_want'). Owner-only. */
export const guideItemSkips = pgTable('guide_item_skips', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  itemId: integer('item_id').notNull(),
  reason: text('reason').notNull().default('cant_afford'),
  createdAt: text('created_at').notNull(),
}, (t) => [uniqueIndex('guide_item_skips_unique').on(t.accountId, t.itemId)]);

/** Per-account guide preferences: the budget cap (gp) over which unowned items count as skipped. */
export const guideViewerPrefs = pgTable('guide_viewer_prefs', {
  accountId: integer('account_id').primaryKey().references(() => accounts.id, { onDelete: 'cascade' }),
  budgetCap: bigint('budget_cap', { mode: 'number' }),
  updatedAt: text('updated_at').notNull(),
});

/**
 * The latest items the plugin read on an account, per container (phase 2: POST /api/plugin/items).
 * The plugin sends; the site never pulls. OWNER-ONLY: read only for the account's own person
 * (lib/playerItems), never shown to clan staff or anyone else. Deleted when sharing is turned off.
 */
export const playerItemSnapshots = pgTable('player_item_snapshots', {
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  // 'bank' | 'inventory' | 'equipment' | 'lootingBag'
  container: text('container').notNull(),
  items: jsonb('items').$type<{ id: number; q?: number }[]>().notNull(),
  /**
   * Only on the container 'state' row (items []): the spellbook, rune pouch and unlocked prayers the
   * plugin read (lib/tripState), for the pre-trip check. Same owner-only rule and deletion as the items.
   */
  state: jsonb('state').$type<Record<string, unknown>>(),
  readAt: text('read_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [primaryKey({ columns: [t.accountId, t.container] })]);

/**
 * A player's own setups for one trip (lib/tripSetups): "Save what you're wearing + inventory as a ToA
 * setup". Several per character and trip, one of them the trip's default; the pre-trip check uses the
 * one picked in the panel, else the default, before any guide's. OWNER-ONLY, like the item snapshots
 * (a shared setup shows only the setup itself, never the bank). `content` is a trip key
 * (lib/tripContent) or "m:<monster>" for one picked by hand. `name` ≤24 characters, set on the site.
 */
export const tripSetups = pgTable('trip_setups', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  content: text('content').notNull(),
  setup: jsonb('setup').$type<Record<string, unknown>>().notNull(),
  name: text('name').notNull().default(''),
  /** A preset tag for the content (lib/tripSetupNames): "Solo", "CM", "Contract 1"; null none. */
  tag: text('tag'),
  isDefault: boolean('is_default').notNull().default(false),
  /** The clan sees it (the setup only). */
  shareClan: boolean('share_clan').notNull().default(false),
  /** The share link's token; null until a link is made. */
  shareToken: text('share_token'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  index('trip_setups_account_content_idx').on(t.accountId, t.content),
  uniqueIndex('trip_setups_default_unique').on(t.accountId, t.content).where(sql`is_default`),
  uniqueIndex('trip_setups_share_token_unique').on(t.shareToken).where(sql`share_token IS NOT NULL`),
]);

/**
 * Per-team Discord resources in servers OTHER than the host's bound one (lib/eventDiscord). The
 * host-only columns on `teams` can't describe a team that has a role in the event server AND a
 * planning channel in its own clan's server, so each (team, server, purpose) is a row here.
 *   purpose 'event'    — the team's role in the event server (plus private channels in 'single' mode,
 *                        or for a drafted team that has no clan server of its own)
 *   purpose 'planning' — the team's private role + text + voice in its clan's own server ('joint')
 * clanId is whose bot created them, and the only clan that may tear them down.
 */
export const teamDiscordResources = pgTable('team_discord_resources', {
  id: serial('id').primaryKey(),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  guildId: text('guild_id').notNull(),
  purpose: text('purpose').notNull(),
  categoryId: text('category_id'),
  roleId: text('role_id'),
  textChannelId: text('text_channel_id'),
  voiceChannelId: text('voice_channel_id'),
}, (t) => [
  uniqueIndex('team_discord_resources_unique').on(t.teamId, t.guildId, t.purpose),
]);
export type TeamDiscordResource = typeof teamDiscordResources.$inferSelect;

/**
 * Getting a rostered player into an event server. One row per (event, server, Discord account).
 *   status  'pending' → 'joined'. Joined is observed, never assumed: a role PUT that Discord accepts.
 *   method  'auto' (guilds.join with the player's own grant) | 'invite' (single-use invite they opened)
 *   joinCode — shown in the bot's DM AND on the player's signed-in event page, so a player can tell a
 *              real Anvil DM from a copycat. The invite itself is never put in a DM.
 */
export const eventDiscordMembers = pgTable('event_discord_members', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
  guildId: text('guild_id').notNull(),
  discordId: text('discord_id').notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  joinCode: text('join_code').notNull(),
  status: text('status').notNull().default('pending'),
  method: text('method'),
  dmStatus: text('dm_status').notNull().default('none'),
  inviteCode: text('invite_code'),
  inviteExpiresAt: text('invite_expires_at'),
  lastCheckedAt: text('last_checked_at'),
  lastError: text('last_error'),
  joinedAt: text('joined_at'),
  // A role that was there before Anvil, given by Anvil to somebody who didn't have it: taken back when
  // the event lets go of the role. Null when they had it already.
  grantedRoleId: text('granted_role_id'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (t) => [
  uniqueIndex('event_discord_members_unique').on(t.eventId, t.guildId, t.discordId),
  index('event_discord_members_status_idx').on(t.status, t.lastCheckedAt),
]);
export type EventDiscordMember = typeof eventDiscordMembers.$inferSelect;

/**
 * A viewer's linked Twitch account (lib/entryGatesDb) — identity only. The viewer's OAuth token is
 * used once to learn who they are and then revoked; nothing else is kept. Unique on the Twitch id so
 * one subscription cannot admit many Anvil logins.
 */
export const userTwitchLinks = pgTable('user_twitch_links', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  twitchUserId: text('twitch_user_id').notNull(),
  twitchLogin: text('twitch_login').notNull(),
  linkedAt: text('linked_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  /** "Clip my stream when I hit a big moment in a streamed event" (lib/highlights). Off by default. */
  clipMyMoments: boolean('clip_my_moments').notNull().default(false),
}, (table) => [
  uniqueIndex('user_twitch_links_twitch_user_unique').on(table.twitchUserId),
]);

/**
 * Which Twitch account passed a Twitch gate into which event, for whom (lib/entryGatesDb
 * claimTwitchForEvent). One Twitch account, one player per event — so a single sub cannot link,
 * join, unlink and relink on another login to let a crowd in. The claim moves only when its holder
 * has no live seat or sign-up left. Discord gates need no equivalent: users.discord_id is the login.
 */
export const eventTwitchClaims = pgTable('event_twitch_claims', {
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  twitchUserId: text('twitch_user_id').notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  claimedAt: text('claimed_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('event_twitch_claims_event_twitch_unique').on(table.eventId, table.twitchUserId),
]);

/**
 * A creator space's Twitch channel, connected by its broadcaster (lib/entryGatesDb). The follower and
 * subscriber checks run on THIS token (moderator:read:followers + channel:read:subscriptions), so a
 * viewer never grants Anvil anything beyond who they are. Tokens are encrypted with lib/secretBox
 * under TWITCH_TOKEN_KEY and never leave the server.
 */
export const clanTwitchChannels = pgTable('clan_twitch_channels', {
  clanId: integer('clan_id').primaryKey().references(() => hosts.id, { onDelete: 'cascade' }),
  twitchUserId: text('twitch_user_id').notNull(),
  twitchLogin: text('twitch_login').notNull(),
  accessToken: text('access_token').notNull(),
  refreshToken: text('refresh_token').notNull(),
  expiresAt: text('expires_at').notNull(),
  scope: text('scope').notNull(),
  /** Twitch broadcaster_type: 'affiliate' | 'partner' | ''. Only affiliates and partners have subscribers. */
  broadcasterType: text('broadcaster_type').notNull().default(''),
  linkedByUserId: integer('linked_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  /** Twitch refused a refresh — the host must connect again; checks fail closed until then. */
  brokenAt: text('broken_at'),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
});

/**
 * A creator space's YouTube channel (lib/gates/youtubeDb), connected by its owner with
 * youtube.readonly. Its token reads the host's live chat for the member gate. Tokens are encrypted
 * with lib/secretBox under YOUTUBE_TOKEN_KEY and never leave the server.
 */
export const clanYoutubeChannels = pgTable('clan_youtube_channels', {
  clanId: integer('clan_id').primaryKey().references(() => hosts.id, { onDelete: 'cascade' }),
  youtubeChannelId: text('youtube_channel_id').notNull(),
  title: text('title').notNull(),
  handle: text('handle'),
  accessToken: text('access_token').notNull(),
  refreshToken: text('refresh_token').notNull(),
  expiresAt: text('expires_at').notNull(),
  scope: text('scope').notNull(),
  linkedByUserId: integer('linked_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  /** Google refused a refresh — the host must connect again; member checks fail closed until then. */
  brokenAt: text('broken_at'),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
});

/**
 * A viewer's linked YouTube channel (lib/gates/youtubeDb) — identity only, proved by a Google sign-in
 * whose token is revoked at once. Unique on the channel: one YouTube channel per Anvil login. The
 * member chat code only counts when typed from this channel.
 */
export const userYoutubeLinks = pgTable('user_youtube_links', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  youtubeChannelId: text('youtube_channel_id').notNull(),
  youtubeTitle: text('youtube_title').notNull(),
  linkedAt: text('linked_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('user_youtube_links_channel_unique').on(table.youtubeChannelId),
]);

/**
 * A point-in-time YouTube proof (lib/gates/youtubeDb): 'sub' — the viewer's own subscriptions,
 * read once on their token (then revoked); 'member' — their chat code seen in the host's live chat
 * from a channel member. Trusted for a day.
 */
export const userYoutubeProofs = pgTable('user_youtube_proofs', {
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  hostChannelId: text('host_channel_id').notNull(),
  kind: text('kind').notNull(),
  youtubeChannelId: text('youtube_channel_id').notNull(),
  youtubeTitle: text('youtube_title').notNull(),
  ok: boolean('ok').notNull(),
  checkedAt: text('checked_at').notNull(),
}, (table) => [
  primaryKey({ name: 'user_youtube_proofs_pk', columns: [table.userId, table.hostChannelId, table.kind] }),
]);


/**
 * A player's OPT-IN Discord grant for `guilds.join` (lib/discordUserTokens). Only written when the
 * player chose "add me automatically"; plain logins never ask for it. Both tokens are encrypted with
 * lib/secretBox under DISCORD_TOKEN_KEY — without that env var nothing is stored and players fall back
 * to the invite flow.
 */
export const userDiscordTokens = pgTable('user_discord_tokens', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  accessToken: text('access_token').notNull(),
  refreshToken: text('refresh_token'),
  expiresAt: text('expires_at').notNull(),
  scope: text('scope').notNull(),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
});

/**
 * "I'm planning to go for this tile" — TEAM-PRIVATE (lib/tileClaims). Only the claimer's own
 * teammates (and their captain/staff) ever read these; no public surface, the pulse, or the plugin's
 * anonymous board touches this table. Keyed on the PERSON's login, not an account, so somebody with
 * two characters on the team is one claimer. Claims on tiles the team has completed are dropped on
 * read rather than deleted, so they come back if a completion is undone.
 */
export const tileClaims = pgTable('tile_claims', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  teamId: integer('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  tileId: integer('tile_id').notNull().references(() => tiles.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  participantId: integer('participant_id').references(() => eventParticipants.id, { onDelete: 'set null' }),
  note: text('note'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (t) => [
  uniqueIndex('tile_claims_team_tile_user_unique').on(t.teamId, t.tileId, t.userId),
  index('tile_claims_team_idx').on(t.teamId),
]);
export type TileClaim = typeof tileClaims.$inferSelect;

/**
 * Clan events: something the clan hosts that nothing tracks — a weekly Nex mass, a skilling
 * hangout, a drop party. A name, when, where; posted to Discord and shown in the plugin's Clan tab.
 * A weekly one is one row: its occurrences are worked out from `startsAt` in `timezone` (lib/clanEvents),
 * so a 20:00 London mass stays at 20:00 London across the clock change.
 */
export const clanEvents = pgTable('clan_events', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  description: text('description'),
  location: text('location'),
  world: integer('world'),
  /** A hiscores boss or skill key for its picture (game ids only — never a URL). */
  icon: text('icon'),
  /** An uploaded picture (our own media only — lib/eventImage), used over `icon` on the site and in Discord. The plugin keeps `icon`. */
  imageUrl: text('image_url'),
  /** Discord channels it points at — chat, guide, voice (lib/clanEventChannels). */
  channels: jsonb('channels').$type<ClanEventChannels>(),
  /** Where its posts go when not the clan's clan-events channel; null = the clan default. */
  postChannel: jsonb('post_channel').$type<PickedChannel>(),
  /** The bot-made webhook in `postChannel`. Server-only: never put it in a view. */
  postWebhookUrl: text('post_webhook_url'),
  host: text('host'),
  /** The first occurrence's start, ISO UTC. */
  startsAt: text('starts_at').notNull(),
  durationMin: integer('duration_min').notNull().default(60),
  /** 'none' | 'weekly' */
  repeat: text('repeat').notNull().default('none'),
  /** A weekly series' last day (ISO UTC); null runs until cancelled. */
  repeatUntil: text('repeat_until'),
  timezone: text('timezone').notNull().default('UTC'),
  /** Ping the clan's member role on the reminder and the start. */
  ping: integer('ping').notNull().default(1),
  cancelledAt: text('cancelled_at'),
  createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  updatedAt: text('updated_at'),
  /** The announcement's message id per webhook URL, edited in place (lib/discord upsert). */
  discordMessageIds: jsonb('discord_message_ids').$type<Record<string, string>>(),
  /** The occurrence (its ISO start) whose 15-minute reminder went out — one per occurrence. */
  remindedFor: text('reminded_for'),
  /** The occurrence whose "starting now" went out. */
  startedFor: text('started_for'),
  /** What it switches on beyond "I'm going" — sign-ups, fee, payouts, survey (lib/clanEventModules). Null is none. */
  modules: jsonb('modules'),
}, (t) => [index('clan_events_clan_idx').on(t.clanId)]);
export type ClanEvent = typeof clanEvents.$inferSelect;

/** "I'm going", per person and per occurrence (a weekly mass asks again each week). */
export const clanEventRsvps = pgTable('clan_event_rsvps', {
  id: serial('id').primaryKey(),
  clanEventId: integer('clan_event_id').notNull().references(() => clanEvents.id, { onDelete: 'cascade' }),
  occurrence: text('occurrence').notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (t) => [uniqueIndex('clan_event_rsvps_unique').on(t.clanEventId, t.occurrence, t.userId)]);

// A clan event's modules (lib/clanEventModules). Their own tables, not the bingo ones: a board's
// sign-up is a draft-pool seat with a team and a prize place, and sharing the rows would have made
// every bingo query remember a null event. Each row carries its clan, and `occurrence` is the key it
// is filed under — a week's ISO start, or 'series'.

/** The host's questions: on the sign-up form, or the survey after. Same shape as survey_questions. */
export const clanEventQuestions = pgTable('clan_event_questions', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  clanEventId: integer('clan_event_id').notNull().references(() => clanEvents.id, { onDelete: 'cascade' }),
  /** 'signup' | 'post' */
  stage: text('stage').notNull(),
  position: integer('position').notNull().default(0),
  type: text('type').notNull().default('text'),
  prompt: text('prompt').notNull(),
  options: text('options'),
  required: boolean('required').notNull().default(false),
}, (t) => [index('clan_event_questions_event_idx').on(t.clanEventId, t.stage)]);

/** A sign-up, and its entry fee when the event charges one (the same states as signup_fees). */
export const clanEventSignups = pgTable('clan_event_signups', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  clanEventId: integer('clan_event_id').notNull().references(() => clanEvents.id, { onDelete: 'cascade' }),
  occurrence: text('occurrence').notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** The account they signed up as, and its name then — a payout needs someone to trade. */
  clanMemberId: integer('clan_member_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  rsn: text('rsn').notNull(),
  answers: jsonb('answers').$type<Record<string, number | string | string[]>>(),
  /** 'pending' | 'approved' | 'rejected' | 'withdrawn' */
  status: text('status').notNull().default('approved'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  updatedAt: text('updated_at'),
  /** Null when no fee; otherwise 'pending' | 'collected' | 'confirmed' | 'disputed' | 'closed' (lib/feeRules). */
  feeAmount: bigint('fee_amount', { mode: 'number' }),
  feeStatus: text('fee_status'),
  collectedByUserId: integer('collected_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  collectedAt: text('collected_at'),
  proofUrl: text('proof_url'),
  confirmations: jsonb('confirmations').$type<{ userId: number; at: string }[]>(),
  confirmedByUserId: integer('confirmed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  confirmedAt: text('confirmed_at'),
  feeNotes: text('fee_notes'),
}, (t) => [
  uniqueIndex('clan_event_signups_unique').on(t.clanEventId, t.occurrence, t.userId),
  index('clan_event_signups_clan_idx').on(t.clanId),
]);

/** A winner the host named, and whether they've been paid. */
export const clanEventPayouts = pgTable('clan_event_payouts', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  clanEventId: integer('clan_event_id').notNull().references(() => clanEvents.id, { onDelete: 'cascade' }),
  occurrence: text('occurrence').notNull(),
  rsn: text('rsn').notNull(),
  amount: bigint('amount', { mode: 'number' }).notNull(),
  /** What it was for — "1st", "biggest drop". */
  note: text('note'),
  /** 'pending' | 'paid' */
  status: text('status').notNull().default('pending'),
  proofUrl: text('proof_url'),
  paidByUserId: integer('paid_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  paidAt: text('paid_at'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (t) => [index('clan_event_payouts_event_idx').on(t.clanEventId, t.occurrence)]);

/** One answer set per person per key. */
export const clanEventSurveyResponses = pgTable('clan_event_survey_responses', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  clanEventId: integer('clan_event_id').notNull().references(() => clanEvents.id, { onDelete: 'cascade' }),
  occurrence: text('occurrence').notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  answers: jsonb('answers').$type<Record<string, number | string | string[]>>().notNull(),
  submittedAt: text('submitted_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (t) => [uniqueIndex('clan_event_survey_unique').on(t.clanEventId, t.occurrence, t.userId)]);

// ── Platform analytics ──────────────────────────────────────────────────────────────────────────
//
// What people do on Anvil, for /staff/analytics: page views, the handful of actions that say a
// feature is in use, and one plugin row per (account, day). First-party and in this database, so the
// rows join to clans and users without an identity bridge to some third-party tool.
//
// NOTHING IDENTIFYING BEYOND OUR OWN IDS. `name`/`path` hold the ROUTE PATTERN
// (`/c/[clan]/events/[eventId]`), never the URL — a raw path carries RSNs and ids, and a table of
// those is a browsing history. No IP, no user agent, no cookie: `session_id` is a random id the tab
// keeps in sessionStorage.
//
// `ts` is the space-separated UTC stamp the SQL defaults write (lib/dbTime), so range filters compare
// like with like. Retention is the prune in lib/analytics (~400 days, so a year-on-year comparison
// still has its year), run from the hourly errors-digest cron.
export const analyticsEvents = pgTable('analytics_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  ts: text('ts').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  /** 'page' | 'action' | 'plugin' — the writers accept nothing else. */
  kind: text('kind').notNull(),
  /** The route pattern for a page; the dotted action name (`event.created`) otherwise. */
  name: text('name').notNull(),
  // Which clan it happened in. Null on the apex. Kept so a clan-scoped view is a WHERE away.
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'set null' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  /** Random per browser tab; ties a visit's page views together without a cookie. Null server-side. */
  sessionId: text('session_id'),
  /** The account a 'plugin' row is about — the per-(account, day) dedup key. */
  accountId: integer('account_id').references(() => accounts.id, { onDelete: 'cascade' }),
  /** Small and bounded by the writer — counts and flags, never free text a person typed. */
  props: jsonb('props').$type<Record<string, string | number | boolean | null>>(),
}, (t) => [
  index('analytics_events_ts_idx').on(t.ts),
  index('analytics_events_kind_name_ts_idx').on(t.kind, t.name, t.ts),
  index('analytics_events_clan_ts_idx').on(t.clanId, t.ts),
]);
export type AnalyticsEvent = typeof analyticsEvents.$inferSelect;

// Where a person first found Anvil, written once when their account is created (lib/analyticsAttribution).
// A readable source key (`google`, `discord`, `ref:<creator>`, `direct`), the standard campaign tags and
// the referrer HOST — never a URL. One row per user; `unknown` when the visit could not be seen
// (browser sent nothing, or the sign-in did not start from a page we counted).
export const userFirstTouch = pgTable('user_first_touch', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  source: text('source').notNull(),
  medium: text('medium'),
  campaign: text('campaign'),
  referrerHost: text('referrer_host'),
  ref: text('ref'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (t) => [index('user_first_touch_source_idx').on(t.source)]);

// ── Tile lab ──────────────────────────────────────────────────────────────────────────────────
// Platform staff test any tile kind against a real account without a real bingo (lib/lab). A lab
// session is an ordinary event owned by the hidden lab clan, so every clan-scoped surface misses it
// by construction; these tables hold what only the lab needs.

// What a character in a live lab session pushed that reaches outside the board — a Discord post, a
// moment, a clog or PB write (lib/lab labDivert). A replayed scenario's push is held back and lands
// only here, so a faked pet line shows up on the lab page rather than in the clan's channel; real play
// is logged here too and then recorded as usual.
export const labLog = pgTable('lab_log', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  /** The plugin route it arrived at, e.g. 'notify'. */
  endpoint: text('endpoint').notNull(),
  /** The body as sent, trimmed by the writer. Never scoring; read only by the lab page. */
  payload: jsonb('payload'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (t) => [
  index('lab_log_event_idx').on(t.eventId, t.id),
]);

// Scripted game events the dev client replays (`::anvil sync` in the plugin's test harness). The
// steps are the harness's own JSON format, stored as sent; the plugin validates them, not us.
export const labScenarios = pgTable('lab_scenarios', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  /** `${name}` placeholders and their defaults, e.g. { "boss": "Vorkath", "kc": "50" }. */
  params: jsonb('params').notNull().default({}),
  steps: jsonb('steps').notNull().default([]),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (t) => [
  uniqueIndex('lab_scenarios_name_unique').on(t.name),
]);

// Replacement regexes for the chat lines the plugin parses, keyed by the plugin's catalog key
// (src/data/chatPatterns.json). When Jagex rewords a line, an override here reaches every plugin on
// its next poll (GET /api/plugin/chat-patterns) — no release. The plugin re-validates each one and
// falls back to its built-in pattern on anything it does not like. No row = the built-in pattern.
export const chatPatternOverrides = pgTable('chat_pattern_overrides', {
  key: text('key').primaryKey(),
  regex: text('regex').notNull(),
  /** Optional literal every matching line contains — the plugin's cheap pre-check before the regex. */
  hint: text('hint'),
  note: text('note'),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
});

// ANVIL SUPPORTER: the personal subscription (lib/supporter). One row per Gumroad membership a person
// has bought. It belongs to the LOGIN, like the plugin token, so it follows them into every clan;
// nothing about it is per clan. A person's effective tier is the best row still in force: 'active', or
// 'cancelling' before its period end (they paid for the term). 'ended' and 'refunded' rows stay as
// history, because "supporter since" counts from the first one.
/**
 * One person's chip-in to a clan fund (lib/clanFund): a Gumroad YEARLY membership on the clan fund
 * product, pay-what-you-want from $6, renewing until they cancel. Counted toward the fund's goal while
 * 'active', and while 'cancelling' until the year it paid for runs out. 'failed' (a renewal Gumroad
 * stopped charging, from the daily check), 'ended' and 'refunded' never count. `isPayer`: the clan's
 * payer covering the rest. `userId` may be null for a chip-in from someone not signed in.
 */
export const clanFundPledges = pgTable('clan_fund_pledges', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  isPayer: boolean('is_payer').notNull().default(false),
  cents: integer('cents').notNull(),
  currency: text('currency'),
  recurrence: text('recurrence'),
  status: text('status').notNull(), // 'active' | 'cancelling' | 'failed' | 'ended' | 'refunded'
  gumroadSubscriptionId: text('gumroad_subscription_id'),
  gumroadSaleId: text('gumroad_sale_id'), // the last applied charge
  // Every charge applied, JSON array of sale ids (the replay latch: no applied sale ever applies again).
  appliedSaleIds: text('applied_sale_ids').notNull().default('[]'),
  currentPeriodEnd: text('current_period_end'),
  startedAt: text('started_at').notNull(),
  cancelledAt: text('cancelled_at'),
  endedAt: text('ended_at'),
  showBadge: boolean('show_badge').notNull().default(false),
}, (table) => [
  uniqueIndex('clan_fund_pledges_sub_unique').on(table.gumroadSubscriptionId),
  index('clan_fund_pledges_clan_idx').on(table.clanId, table.status),
  index('clan_fund_pledges_user_idx').on(table.userId),
]);

export const supporterSubscriptions = pgTable('supporter_subscriptions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tier: text('tier').notNull(),          // 'supporter' | 'champion' | 'patron' (lib/supporterTiers)
  status: text('status').notNull(),      // 'active' | 'cancelling' | 'ended' | 'refunded'
  recurrence: text('recurrence'),        // 'monthly' | 'yearly'
  gumroadSubscriptionId: text('gumroad_subscription_id'),
  gumroadSaleId: text('gumroad_sale_id'), // the last applied charge: the replay latch
  currentPeriodEnd: text('current_period_end'),
  startedAt: text('started_at').notNull(),
  // When the current unbroken PAID run began (drizzle/0253): started_at can't show a resubscribe gap.
  tenureStartedAt: text('tenure_started_at'),
  endedAt: text('ended_at'),
  // When this membership was posted to the Anvil Discord's "new supporters" channel (lib/anvilDiscord),
  // or skipped because the person opted out. Set once: the claim that stops a renewal posting again.
  announcedAt: text('announced_at'),
  // A staff gift (recurrence 'gift') that also gives clan boost slots (drizzle/0219). Paid rows always
  // give slots and invite time never does, so only gifts read it (lib/clanBoostRules slotTier).
  grantsBoostSlots: boolean('grants_boost_slots').notNull().default(false),
  // A gift someone PAID for (recurrence 'gift-paid', lib/supporterGiftPurchase, drizzle/0256): who
  // bought it and how many months. The giver ladder sums gift_months by gifted_by_user_id.
  giftedByUserId: integer('gifted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  giftMonths: integer('gift_months'),
  // Staff "add time" for someone who PAYS for this tier (drizzle/0267, lib/supporterGifts): status
  // 'queued', in force for nobody, and it starts for this many days when their paid membership stops.
  queuedDays: integer('queued_days'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('supporter_subscriptions_gumroad_sub_unique').on(table.gumroadSubscriptionId),
  index('supporter_subscriptions_user_idx').on(table.userId),
  index('supporter_subscriptions_gifted_by_idx').on(table.giftedByUserId),
]);

// A paid gift's checkout (drizzle/0256, lib/supporterGiftPurchase): Gumroad echoes `gift=<token>`
// back on the sale, which names who pays and who receives. Used once.
export const supporterGiftIntents = pgTable('supporter_gift_intents', {
  token: text('token').primaryKey(),
  buyerUserId: integer('buyer_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  recipientUserId: integer('recipient_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // What the buyer picked on our page (drizzle/0257); the sale must be this option.
  tier: text('tier'),
  months: integer('months'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  usedSaleId: text('used_sale_id'),
});

// Gumroad sales the webhook could not attach to anything (drizzle/0228), for staff to attach or
// dismiss on /staff/subscriptions (lib/unmatchedPurchases). A clan/creator plan sale with no known
// checkout ref ('no-ref'), a creator product bought through a clan's checkout or the other way round
// ('cross-catalogue', ref_clan_id = the clan whose checkout it came through), or a Supporter sale
// with no buyer ref ('no-buyer'). One row per sale; later notifications for the same subscription only
// move gumroad_state while the row is open. buyer_email is unverified and staff-only.
export const unmatchedPurchases = pgTable('unmatched_purchases', {
  id: serial('id').primaryKey(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  kind: text('kind').notNull(),          // 'plan' | 'creator' | 'supporter'
  reason: text('reason').notNull(),      // 'no-ref' | 'cross-catalogue' | 'no-buyer'
  gumroadSaleId: text('gumroad_sale_id'),
  gumroadSubscriptionId: text('gumroad_subscription_id'),
  productId: text('product_id'),
  productName: text('product_name'),
  productPermalink: text('product_permalink'),
  tier: text('tier'),                    // as Gumroad named it
  planId: text('plan_id'),               // what we read it as (lib/billingCatalog, lib/supporterTiers); null = unknown
  recurrence: text('recurrence'),
  priceCents: integer('price_cents'),
  currency: text('currency'),
  buyerEmail: text('buyer_email'),
  ref: text('ref'),
  urlParams: jsonb('url_params').$type<Record<string, string>>(),
  freeTrialEndsAt: text('free_trial_ends_at'),
  saleTimestamp: text('sale_timestamp'),
  refClanId: integer('ref_clan_id').references(() => hosts.id, { onDelete: 'set null' }),
  gumroadState: text('gumroad_state').notNull().default('sold'), // lib/unmatchedPurchaseRules GumroadState
  lastEventAt: timestamp('last_event_at', { withTimezone: true }),
  status: text('status').notNull().default('open'), // 'open' | 'attached' | 'dismissed'
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolvedByUserId: integer('resolved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  resolutionNote: text('resolution_note'),
  attachedClanId: integer('attached_clan_id').references(() => hosts.id, { onDelete: 'set null' }),
  attachedUserId: integer('attached_user_id').references(() => users.id, { onDelete: 'set null' }),
}, (table) => [
  uniqueIndex('unmatched_purchases_sale_unique').on(table.gumroadSaleId),
  index('unmatched_purchases_subscription_idx').on(table.gumroadSubscriptionId),
  index('unmatched_purchases_status_idx').on(table.status, table.receivedAt),
  check('unmatched_purchases_kind_check', sql`${table.kind} IN ('plan', 'creator', 'supporter')`),
  check('unmatched_purchases_reason_check', sql`${table.reason} IN ('no-ref', 'cross-catalogue', 'no-buyer')`),
  check('unmatched_purchases_status_check', sql`${table.status} IN ('open', 'attached', 'dismissed')`),
]);

// The in-game Supporter name list's history (lib/chatFlairFeed). Each change to who wears which colours
// is one version: its delta as the plugins get it (`msg`, lib/chatFlairWire) and the owners of the
// names it sets (`owners`, {name: players.id} — never sent), so any app instance can bring its copy
// up to date and a plugin that missed a few can be handed just those. Trimmed below the newest snapshot.
export const chatFlairLog = pgTable('chat_flair_log', {
  version: integer('version').primaryKey(),
  msg: text('msg').notNull(),
  owners: text('owners').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// The whole list at a version (lib/chatFlairFeed), as name → {k: look, p: owner} JSON: where a fresh
// instance starts before replaying the log. Written every so many versions, and after a full rebuild.
export const chatFlairSnapshots = pgTable('chat_flair_snapshots', {
  version: integer('version').primaryKey(),
  state: text('state').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// A referred purchase (lib/referrals). The reward is held until `grant_after`, then granted as a
// supporter_subscriptions row ('granted'); a refund before or after takes it back.
export const referrals = pgTable('referrals', {
  id: serial('id').primaryKey(),
  referrerUserId: integer('referrer_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  referredUserId: integer('referred_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(), // 'supporter'
  gumroadSubscriptionId: text('gumroad_subscription_id'),
  gumroadSaleId: text('gumroad_sale_id'),
  recurrence: text('recurrence'),
  status: text('status').notNull(), // 'held' | 'granting' (in a grant's transaction) | 'granted' | 'revoked'
  rewardMonths: integer('reward_months').notNull(),
  rewardSubscriptionId: integer('reward_subscription_id').references(() => supporterSubscriptions.id, { onDelete: 'set null' }),
  grantAfter: text('grant_after').notNull(),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  uniqueIndex('referrals_one_per_person').on(table.referredUserId, table.kind),
  index('referrals_referrer_idx').on(table.referrerUserId),
  index('referrals_due_idx').on(table.status, table.grantAfter),
]);

// Reactions on a moment from the plugin panel's Recent drops (lib/momentReactions): 'gz' for anyone
// who can see the clan, 'gold' for Anvil Supporters. One of each kind per person per moment.
export const momentReactions = pgTable('moment_reactions', {
  id: serial('id').primaryKey(),
  momentId: integer('moment_id').notNull().references(() => moments.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(), // 'gz' | 'gold'
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [uniqueIndex('moment_reactions_one_each').on(table.momentId, table.userId, table.kind)]);

// A Supporter's boost, placed by hand on a clan through one of their MEMBER seats (lib/clanBoosts,
// drizzle/0218). Visibility only. Shown to the clan as the seat's character, never as the person.
// One row per placement: a move ends the row ('moved') and starts another in the same slot; a remove
// ends it ('removed'). Ended rows stay as history (the "first booster" badge reads them).
export const clanBoosts = pgTable('clan_boosts', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  clanMemberId: integer('clan_member_id').notNull().references(() => clanMemberships.id, { onDelete: 'cascade' }),
  /** The person's slot number, 1–3. One live row per slot (the index below) caps the pool under a double submit. */
  slot: integer('slot').notNull(),
  /** When it was put here: the move cooldown counts from it, and the oldest boosts stay active on a downgrade. */
  placedAt: text('placed_at').notNull(),
  /** The level this placement lifted its clan to, when it did (the "Level-up" badge). */
  levelUp: integer('level_up'),
  endedAt: text('ended_at'),
  /** 'moved' | 'removed'. */
  endReason: text('end_reason'),
  /** A removed row: when its slot may take a new boost (the move cooldown); null = at once. */
  reusableAt: text('reusable_at'),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [
  index('clan_boosts_user_idx').on(table.userId),
  index('clan_boosts_clan_idx').on(table.clanId),
  index('clan_boosts_seat_idx').on(table.clanMemberId),
  uniqueIndex('clan_boosts_live_slot_unique').on(table.userId, table.slot).where(sql`ended_at is null`),
]);

// A clan's boost level as it stands (lib/clanBoosts). `level` is the level in force; `droppedAt` is
// when its counted boosts fell below it, and the clan keeps that level's perks for GRACE_DAYS from
// then (lib/clanBoostRules reconcileLevel). Also the clan's own boost-perk content: the recruiting
// line (Level 2) and its last monthly recruitment post into Anvil's Discord (Level 3).
export const clanBoostState = pgTable('clan_boost_state', {
  clanId: integer('clan_id').primaryKey().references(() => clans.id, { onDelete: 'cascade' }),
  level: integer('level').notNull().default(0),
  droppedAt: text('dropped_at'),
  /** Platform-gifted minimum tier; null means no gift. A null expiry means it is indefinite. */
  giftLevel: integer('gift_level'),
  giftExpiresAt: text('gift_expires_at'),
  giftedBy: integer('gifted_by').references(() => users.id, { onDelete: 'set null' }),
  /** Clan-admin chosen 1–4 colour stops for its boosted name. */
  nameStyle: text('name_style'),
  recruitingLine: text('recruiting_line'),
  lastRecruitPostAt: text('last_recruit_post_at'),
  lastRecruitPostBy: integer('last_recruit_post_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
});

// The event chat (lib/eventChat): what a board's participants said to each other, or to their own
// team (`teamOnly`). A mod's delete keeps the row (so a report can still be read) but stops it being
// served. Rows go some days after the event ends (sweepEventChat).
export const eventChatMessages = pgTable('event_chat_messages', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  /** The sender's team when they said it; null for host staff with no team. */
  teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
  teamOnly: boolean('team_only').notNull().default(false),
  /** Where it was said (lib/eventChatRules ChatChannel): 'all' | 'team:<id>' | 'announce'. */
  channel: text('channel').notNull().default('all'),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** Said by the host's staff: the "Host & mods" filter reads this. */
  fromStaff: boolean('from_staff').notNull().default(false),
  rsn: text('rsn').notNull(),
  body: text('body').notNull(),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  deletedAt: text('deleted_at'),
  deletedBy: integer('deleted_by').references(() => users.id, { onDelete: 'set null' }),
}, (table) => [
  index('event_chat_messages_event_idx').on(table.eventId, table.id),
  index('event_chat_messages_team_idx').on(table.eventId, table.teamId, table.id),
  index('event_chat_messages_channel_idx').on(table.eventId, table.channel, table.id),
]);

// How far each person has read each channel of a board's chat (lib/eventChat markChannelRead): the
// newest line id they had on screen. Unread counts are the lines after it. One row per channel seen.
export const eventChatReads = pgTable('event_chat_reads', {
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  channel: text('channel').notNull(),
  lastId: integer('last_id').notNull().default(0),
}, (table) => [primaryKey({ columns: [table.eventId, table.userId, table.channel] })]);

// Who may not talk in an event's chat (lib/eventChat sanctionChat): a 'timeout' until `until`, or a
// 'ban' until a moderator lifts it (`until` null). One row per person per board; lifting deletes it
// (clan_audit_log keeps the history).
export const eventChatMutes = pgTable('event_chat_mutes', {
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** 'timeout' | 'ban' (lib/eventChatRules ChatSanctionKind). */
  kind: text('kind').notNull().default('ban'),
  /** A timeout's expiry ('YYYY-MM-DD HH:MM:SS' UTC); null for a ban. */
  until: text('until'),
  reason: text('reason'),
  byUserId: integer('by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (table) => [primaryKey({ columns: [table.eventId, table.userId] })]);

// Game-mode event lines (lib/modeLines). Staff patterns that turn a game-mode world's chat line into
// a post ("Relic unlocked: …"), tried before the built-ins, and the queue of lines no pattern knew,
// one row per numbers-blanked template, counted, so the ones worth a pattern rise to the top.
export const modeLinePatterns = pgTable('mode_line_patterns', {
  id: serial('id').primaryKey(),
  /** Null = every game mode. */
  modeKey: text('mode_key'),
  kind: text('kind').notNull(),
  regex: text('regex').notNull(),
  title: text('title').notNull().default(''),
  note: text('note'),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
});

export const modeLineSamples = pgTable('mode_line_samples', {
  id: serial('id').primaryKey(),
  modeKey: text('mode_key').notNull(),
  template: text('template').notNull(),
  /** The most recent real line with this template. */
  sample: text('sample').notNull(),
  count: integer('count').notNull().default(1),
  /** It went out as a generic milestone post (lib/modeLines). */
  autoPosted: boolean('auto_posted').notNull().default(false),
  firstSeen: text('first_seen').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
  lastSeen: text('last_seen').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (t) => [
  uniqueIndex('mode_line_samples_mode_template_unique').on(t.modeKey, t.template),
]);

// Who is sitting in which clan's GUEST channel right now (lib/chatFeed's guest bridge). Reported by the
// plugin when its guest channel changes and refreshed while it stays; a row older than
// GUEST_PRESENCE_TTL_MS is nobody. Never the stored guest seat: that is everyone who ever guested.
export const guestPresence = pgTable('guest_presence', {
  accountId: integer('account_id').primaryKey().references(() => accounts.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('guest_presence_clan_idx').on(t.clanId, t.seenAt)]);

// What Anvil Reel last said about the person's OBS (lib/reelObs): the /reel/obs setup page ticks its
// steps from this while the player follows along. One row per person (one OBS per PC); a row older
// than OBS_STATUS_TTL_MS means Reel isn't running.
export const reelObsStatus = pgTable('reel_obs_status', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  bufferSec: integer('buffer_sec'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// The chat feed's sender-side idempotency: a retried item (same character, same plugin key) goes to
// nobody twice. Swept after a couple of days (lib/chatFeed sweepChatFeed).
// Also where plugin fact ids are remembered (lib/pluginFacts/factIdStore, keys starting `fact:`), so a
// re-sent fact is never credited twice; the same sweep is their two-day retention.
export const feedItems = pgTable('feed_items', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  dedupKey: text('dedup_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('feed_items_account_key_idx').on(t.accountId, t.dedupKey),
  index('feed_items_created_idx').on(t.createdAt),
]);

// A release that shipped to production (lib/releases). The words live in releases/<version>.md; this
// row is the record that it went out, and what the changelog and the plugin's login line read.
export const releases = pgTable('releases', {
  id: serial('id').primaryKey(),
  version: text('version').notNull(),
  title: text('title').notNull(),
  /** The parsed note (lib/releaseNotes ReleaseNote). */
  note: jsonb('note').notNull(),
  pluginVersion: text('plugin_version'),
  publishedAt: text('published_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
}, (t) => [uniqueIndex('releases_version_unique').on(t.version)]);

// Platform-wide settings (`settings` is per clan): the #anvil-announcements webhook, for now.
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: text('value'),
  updatedAt: text('updated_at').default(sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`).notNull(),
});

// ── Kick (creator spaces: entry gates + `!join`; lib/gates/kick*) ─────────────────────────────────

/**
 * A creator space's Kick channel, connected by its broadcaster through Kick OAuth (lib/gates/kickDb).
 * Tokens are encrypted with lib/secretBox under KICK_TOKEN_KEY and never leave the server. Kick's API
 * cannot answer "does X follow/sub to Y", so this row is what webhook facts are recorded against.
 */
export const clanKickChannels = pgTable('clan_kick_channels', {
  clanId: integer('clan_id').primaryKey().references(() => hosts.id, { onDelete: 'cascade' }),
  kickUserId: text('kick_user_id').notNull(),
  kickSlug: text('kick_slug').notNull(),
  accessToken: text('access_token').notNull(),
  refreshToken: text('refresh_token').notNull(),
  expiresAt: text('expires_at').notNull(),
  scope: text('scope').notNull(),
  linkedByUserId: integer('linked_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  brokenAt: text('broken_at'),
  followersOnlyChat: boolean('followers_only_chat').notNull().default(false),
  chatJoin: boolean('chat_join').notNull().default(false),
  connectedAt: text('connected_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => [
  index('clan_kick_channels_kick_user_idx').on(table.kickUserId),
]);

/** A viewer's Kick account, proved by a one-time code typed in a connected channel's chat. */
export const userKickLinks = pgTable('user_kick_links', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  kickUserId: text('kick_user_id').notNull(),
  kickUsername: text('kick_username').notNull(),
  linkedAt: text('linked_at').notNull(),
}, (table) => [
  uniqueIndex('user_kick_links_kick_user_unique').on(table.kickUserId),
]);

/**
 * A person's Medal.tv profile link (lib/connectedAccounts): a plain link they pasted, never verified
 * (Medal has no OAuth and no obtainable API key). verified_at and its verified-only unique index are
 * legacy and never set now, so any number of logins may paste the same profile.
 */
export const userMedalLinks = pgTable('user_medal_links', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  medalUserId: text('medal_user_id'),
  medalUsername: text('medal_username'),
  verifiedAt: text('verified_at'),
  linkedAt: text('linked_at').notNull(),
}, (table) => [
  uniqueIndex('user_medal_links_verified_unique').on(table.medalUserId).where(sql`verified_at is not null`),
]);

/**
 * Per-platform choices for a person's connected accounts (settings > Connected accounts). No row =
 * the default: shown on their profile when the link is verified. Other per-platform settings (stream
 * highlights' "clip my stream") may sit beside this table; this one is only profile display.
 */
export const userConnectedPrefs = pgTable('user_connected_prefs', {
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** 'twitch' | 'youtube' | 'kick' | 'medal' (lib/connectedAccountsRules PLATFORMS). */
  platform: text('platform').notNull(),
  showOnProfile: boolean('show_on_profile').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => [
  primaryKey({ name: 'user_connected_prefs_pk', columns: [table.userId, table.platform] }),
]);

/** One-time Kick link codes (ANVIL-XXXXXX): single use, short-lived, one live code per login. */
export const kickLinkCodes = pgTable('kick_link_codes', {
  code: text('code').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
  /** 'linked' | 'taken' once used. */
  result: text('result'),
  kickUsername: text('kick_username'),
}, (table) => [
  index('kick_link_codes_user_idx').on(table.userId),
]);

/** What Kick told us about one Kick user in one channel (follow event / sub event / sub badge). */
export const kickChannelFacts = pgTable('kick_channel_facts', {
  broadcasterId: text('broadcaster_id').notNull(),
  kickUserId: text('kick_user_id').notNull(),
  followedAt: text('followed_at'),
  subUntil: text('sub_until'),
  updatedAt: text('updated_at').notNull(),
}, (table) => [
  primaryKey({ name: 'kick_channel_facts_pk', columns: [table.broadcasterId, table.kickUserId] }),
]);

/** event_twitch_claims for any platform: one platform account, one player per event. */
export const eventGateClaims = pgTable('event_gate_claims', {
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  platform: text('platform').notNull(),
  platformUserId: text('platform_user_id').notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  claimedAt: text('claimed_at').notNull(),
}, (table) => [
  uniqueIndex('event_gate_claims_unique').on(table.eventId, table.platform, table.platformUserId),
]);

/** Kick webhook message ids already handled — replay/redelivery guard, pruned after a day. */
export const kickWebhookSeen = pgTable('kick_webhook_seen', {
  messageId: text('message_id').primaryKey(),
  seenAt: text('seen_at').notNull(),
});

/** The optional `!join` bot account's rotating Kick token, seeded from KICK_BOT_REFRESH_TOKEN. */
export const kickBotTokens = pgTable('kick_bot_tokens', {
  id: text('id').primaryKey(),
  seedHash: text('seed_hash').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token').notNull(),
  expiresAt: text('expires_at'),
  updatedAt: text('updated_at').notNull(),
});

// ── Anvil Supporter: profile media and the display case (0197) ───────────────────────────────────
// Both belong to the LOGIN, like the subscription, and neither is gated in the data: the tier is
// checked on every read (lib/profileMedia, lib/displayCase), so a lapse needs no write.

/** A person's own avatar and banner. Animated for Champion+; everyone else is shown the still. */
export const profileMedia = pgTable('profile_media', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  /** Animated WebP when the upload moved, else the same as the still. */
  avatarUrl: text('avatar_url'),
  /** Always one frame (the first): lists, reduced motion, and a lapsed tier. */
  avatarStillUrl: text('avatar_still_url'),
  bannerUrl: text('banner_url'),
  bannerStillUrl: text('banner_still_url'),
  /** Vertical focus when the frame crops the banner, 0 (top) – 100 (bottom); null = centred. */
  bannerPosition: integer('banner_position'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A CHARACTER's own avatar and/or banner (0226), replacing the person's (profile_media) on that
 * character's pages only. Each part is independent: a null still URL means "use my default" for that
 * part. Same tier gating on read as profile_media (motion for Champion+, the still otherwise).
 */
export const accountMedia = pgTable('account_media', {
  accountId: integer('account_id').primaryKey().references(() => accounts.id, { onDelete: 'cascade' }),
  avatarUrl: text('avatar_url'),
  avatarStillUrl: text('avatar_still_url'),
  bannerUrl: text('banner_url'),
  bannerStillUrl: text('banner_still_url'),
  bannerPosition: integer('banner_position'),
  /** The person (players.id) who set these. A row whose owner is no longer the character's is ignored:
      a released or re-claimed character never keeps the previous owner's pictures. */
  ownerPlayerId: integer('owner_player_id'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One pinned item in a person's display case. 'clog' points at an obtained collection-log slot
 * (account + item), 'drop' at a drop moment, 'kc' / 'pb' at a kill count or personal best of the
 * character (stat_key; item_id is 0). The owner, the character and the item are re-checked
 * on every read, so a pin to something no longer theirs simply stops showing.
 */
export const displayCaseItems = pgTable('display_case_items', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
  /** 'clog' | 'drop' | 'kc' | 'pb' */
  kind: text('kind').notNull(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  itemId: integer('item_id').notNull(),
  momentId: integer('moment_id').references(() => moments.id, { onDelete: 'cascade' }),
  /** 'kc': hiscores boss key; 'pb': "<teamSize>:<activity>" (lib/displayCaseStats). Null for items. */
  statKey: text('stat_key'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('display_case_items_user_idx').on(t.userId, t.position),
  uniqueIndex('display_case_items_clog_unique').on(t.userId, t.accountId, t.itemId).where(sql`kind = 'clog'`),
  uniqueIndex('display_case_items_drop_unique').on(t.userId, t.momentId).where(sql`kind = 'drop'`),
  uniqueIndex('display_case_items_stat_unique').on(t.userId, t.kind, t.accountId, t.statKey).where(sql`kind in ('kc', 'pb')`),
]);

export type ProfileMedia = typeof profileMedia.$inferSelect;
export type AccountMedia = typeof accountMedia.$inferSelect;
export type DisplayCaseItem = typeof displayCaseItems.$inferSelect;

/**
 * Head-to-head challenges (lib/h2h, rules in lib/h2hRules): one player against another, first to a
 * drop or most kills / XP in a set time. BRAGGING RIGHTS ONLY — there is deliberately no column for
 * a stake, a prize or money, and none may be added.
 *
 * Keyed to CHARACTERS (accounts) for the tracking and to PERSONS (players) for who may act, the cap
 * and the record; a login (users) only sends and answers. The baselines are the effective hiscores
 * snapshot (hiscores raised by the plugin's live push) at acceptance, the same start line a stat tile
 * uses, so only activity after the start counts.
 */
export const h2hChallenges = pgTable('h2h_challenges', {
  id: serial('id').primaryKey(),
  /** 'drop' | 'kc' | 'xp' | 'run'. */
  kind: text('kind').notNull(),
  /** kc: hiscores boss key; xp: skill key; run: the activity; null for a drop race. */
  statKey: text('stat_key'),
  /** drop: JSON `[{ i: itemId, n: name }]`, any one of which wins (the name matches a log unlock). */
  itemIds: text('item_ids'),
  label: text('label').notNull(),
  durationMin: integer('duration_min').notNull(),
  challengerPlayerId: integer('challenger_player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
  challengerAccountId: integer('challenger_account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  challengerUserId: integer('challenger_user_id').references(() => users.id, { onDelete: 'set null' }),
  opponentPlayerId: integer('opponent_player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
  opponentAccountId: integer('opponent_account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  /** 'pending' | 'active' | 'finished' | 'declined' | 'expired' | 'cancelled'. */
  status: text('status').notNull().default('pending'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  respondBy: timestamp('respond_by', { withTimezone: true }).notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  /** Effective hiscores snapshot JSON at the start (kc / xp). Null until one could be read. */
  challengerBaseline: text('challenger_baseline'),
  opponentBaseline: text('opponent_baseline'),
  /** kc / xp: the gain at the last check (frozen at the finish). drop: unused. */
  challengerScore: bigint('challenger_score', { mode: 'number' }).notNull().default(0),
  opponentScore: bigint('opponent_score', { mode: 'number' }).notNull().default(0),
  /** drop: when each side's drop landed (client clock, clamped by the moments route). */
  challengerHitAt: timestamp('challenger_hit_at', { withTimezone: true }),
  opponentHitAt: timestamp('opponent_hit_at', { withTimezone: true }),
  /** 'challenger' | 'opponent' | 'tie' once finished. */
  result: text('result'),
  /** Each side's say on showing the result publicly; it is public only when both said yes. */
  challengerPublic: boolean('challenger_public').notNull().default(false),
  opponentPublic: boolean('opponent_public').notNull().default(false),
  /** An active challenge ends early only when both agree: the person who asked first. */
  cancelRequestedBy: integer('cancel_requested_by').references(() => players.id, { onDelete: 'set null' }),
  /**
   * 'run' (0317): what "best" is, JSON `{ measure: 'fastest' | 'cheapest' | 'score', gear?: GearRules,
   * scoring?: ScoreRule }` (lib/h2hRules H2hRunRule). statKey holds the activity (a timed activity
   * name, or a raid clear key). Null for every other kind.
   */
  rule: text('rule'),
  /** 'run': each side's best so far (seconds, gp or score; lower wins). Null = no run counted yet. */
  challengerBest: doublePrecision('challenger_best'),
  opponentBest: doublePrecision('opponent_best'),
  /** 'run': how that best was set, JSON `{ facts: RunFacts, enc?: Encounter, at }`. */
  challengerBestFacts: text('challenger_best_facts'),
  opponentBestFacts: text('opponent_best_facts'),
}, (t) => [
  index('h2h_challenger_idx').on(t.challengerPlayerId, t.status),
  index('h2h_opponent_idx').on(t.opponentPlayerId, t.status),
  index('h2h_challenger_account_idx').on(t.challengerAccountId, t.status),
  index('h2h_opponent_account_idx').on(t.opponentAccountId, t.status),
  index('h2h_status_idx').on(t.status, t.endsAt),
]);

/** A person's head-to-head settings: turn all invitations away, and people they never want one from. */
export const h2hPrefs = pgTable('h2h_prefs', {
  playerId: integer('player_id').primaryKey().references(() => players.id, { onDelete: 'cascade' }),
  /** Refuse every new invitation. */
  closed: boolean('closed').notNull().default(false),
  /** JSON array of player ids whose invitations are refused. */
  blocked: text('blocked'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── Stream highlights (0206) ─────────────────────────────────────────────────────────────────────

/**
 * A clip and/or VOD timestamp of one beat of a STREAMED event on one channel (lib/highlights). Made by
 * the Anvil bot's own token while the channel is live; the VOD link is resolved later. Shown only once
 * it has a clip or a VOD link, and only where the event (and, behind hidden standings, the team) is
 * the viewer's to see.
 */
export const streamHighlights = pgTable('stream_highlights', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  /** 'moment' | 'tile' | 'board' | 'start' | 'won' | 'h2h'. */
  beat: text('beat').notNull(),
  /** Dedupe key within the event: 'moment:12', 'tile:4:7', 'board', 'start', 'won', 'h2h:9'. */
  refKey: text('ref_key').notNull(),
  /** 'twitch' | 'youtube'. */
  platform: text('platform').notNull(),
  /** 'host' | 'player'. */
  channelOwner: text('channel_owner').notNull(),
  channelId: text('channel_id').notNull(),
  channelName: text('channel_name').notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
  tileId: integer('tile_id').references(() => tiles.id, { onDelete: 'cascade' }),
  momentId: integer('moment_id').references(() => moments.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  /** 'pending' | 'ready' | 'failed' | 'limited' | 'off' | 'none'. */
  clipStatus: text('clip_status').notNull().default('pending'),
  clipId: text('clip_id'),
  clipUrl: text('clip_url'),
  thumbnailUrl: text('thumbnail_url'),
  durationS: real('duration_s'),
  vodUrl: text('vod_url'),
  /** 'pending' | 'ready' | 'none'. */
  vodStatus: text('vod_status').notNull().default('pending'),
  vodAttempts: integer('vod_attempts').notNull().default(0),
  vodNextAt: timestamp('vod_next_at', { withTimezone: true }),
  /** Platform staff took it down from a report (0213). Never rendered again; the host cannot undo it. */
  staffHiddenAt: timestamp('staff_hidden_at', { withTimezone: true }),
  staffHiddenByUserId: integer('staff_hidden_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('stream_highlights_dedupe').on(t.eventId, t.refKey, t.platform, t.channelId),
  index('stream_highlights_event_idx').on(t.eventId, t.occurredAt),
  index('stream_highlights_clan_idx').on(t.clanId, t.occurredAt),
]);
export type StreamHighlight = typeof streamHighlights.$inferSelect;

/** The Anvil bot's Twitch user token as the site holds it, seeded from TWITCH_BOT_REFRESH_TOKEN. */
export const twitchBotTokens = pgTable('twitch_bot_tokens', {
  id: text('id').primaryKey(),
  seedHash: text('seed_hash').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token').notNull(),
  expiresAt: text('expires_at'),
  scope: text('scope').notNull().default(''),
  botUserId: text('bot_user_id'),
  updatedAt: text('updated_at').notNull(),
});

// ── Space pages: creator branding, panels, schedule, featured (0211) ──────────────────────────────
//
// Keyed by clan id, so a Streaming clan could opt in later; today only creator spaces
// (lib/creatorSpaces) can write them (lib/spacePage). The logo and banner stay on `clans`.

/** One row per space that has filled in its page: bio, schedule zone, featured pick, staff hide. */
export const spaceProfiles = pgTable('space_profiles', {
  clanId: integer('clan_id').primaryKey().references(() => hosts.id, { onDelete: 'cascade' }),
  /** Plain text, at most 500 characters. Rendered as text, never HTML. */
  bio: text('bio'),
  /** IANA zone the schedule is written in (the host's). */
  scheduleTz: text('schedule_tz'),
  /** A pinned stream highlight of this space's own. */
  featuredHighlightId: integer('featured_highlight_id').references(() => streamHighlights.id, { onDelete: 'set null' }),
  /** Or a pinned clip link (Twitch, YouTube, Kick or Medal only). */
  featuredClipUrl: text('featured_clip_url'),
  featuredTitle: text('featured_title'),
  /** Platform staff hid this space's promotional content (bio, panels, schedule, featured). */
  hiddenAt: timestamp('hidden_at', { withTimezone: true }),
  hiddenByUserId: integer('hidden_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** An "About" panel, like Twitch's: title, plain-text body, optional still image and https link. */
export const spacePanels = pgTable('space_panels', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  /** Our media host only (an upload through /api/admin/creator/page/media). */
  imageUrl: text('image_url'),
  linkUrl: text('link_url'),
  /** The host hid it. */
  hidden: boolean('hidden').notNull().default(false),
  /** Platform staff hid it; the host cannot undo this. */
  staffHiddenAt: timestamp('staff_hidden_at', { withTimezone: true }),
  staffHiddenByUserId: integer('staff_hidden_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('space_panels_clan_idx').on(t.clanId, t.position)]);
export type SpacePanel = typeof spacePanels.$inferSelect;

/** A weekly stream slot in the host's own zone (space_profiles.schedule_tz). */
export const spaceScheduleSlots = pgTable('space_schedule_slots', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
  /** 0 = Sunday … 6 = Saturday, in the host's zone. */
  weekday: smallint('weekday').notNull(),
  /** Minutes past local midnight in the host's zone. */
  minuteOfDay: integer('minute_of_day').notNull(),
  label: text('label'),
  position: integer('position').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('space_schedule_slots_clan_idx').on(t.clanId)]);

/**
 * Domains a space page may not link to (lib/spacePage): what Jagex's rules forbid promoting (gold and
 * account selling, gambling, bots and unapproved clients, private servers, paid boosting) plus URL
 * shorteners and link hubs that would hide one. A domain blocks itself and every subdomain. Platform
 * staff edit it at /staff/promotions.
 */
export const promoBlockedDomains = pgTable('promo_blocked_domains', {
  id: serial('id').primaryKey(),
  domain: text('domain').notNull(),
  /** 'rwt' | 'gambling' | 'bots' | 'rsps' | 'boosting' | 'phishing' | 'shortener' | 'other'. */
  reason: text('reason').notNull().default('other'),
  addedByUserId: integer('added_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('promo_blocked_domains_domain').on(t.domain)]);

/**
 * A signed-in viewer's report to Anvil staff (lib/platformReports): a creator space or one of its
 * panels (0211), and since 0213 a clan, an event, a player profile or a stream highlight. Named for
 * where it started; it is the platform's one report queue (/staff/promotions).
 */
export const promoReports = pgTable('promo_reports', {
  id: serial('id').primaryKey(),
  /** The clan the reported thing lives under, when it has one (a player profile has none). */
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'cascade' }),
  /** 'space' | 'creator_panel' | 'clan' | 'event' | 'character' | 'person' | 'highlight' (0213). */
  targetType: text('target_type').notNull().default('space'),
  /** The reported thing's id in its own table (lib/platformReportRules REPORT_TARGETS). */
  targetId: integer('target_id'),
  /** The reporter's chosen reason (lib/platformReportRules REPORT_CATEGORIES). */
  category: text('category'),
  /** A creator panel report's panel (0211). Null = the page as a whole (bio, schedule, featured). */
  panelId: integer('panel_id').references(() => spacePanels.id, { onDelete: 'set null' }),
  reporterUserId: integer('reporter_user_id').references(() => users.id, { onDelete: 'set null' }),
  /** The reporter's optional note. */
  reason: text('reason'),
  /** Platform staff's own note. */
  staffNote: text('staff_note'),
  /** What it said when reported, so a later edit cannot erase the evidence. */
  snapshot: text('snapshot').notNull().default(''),
  /** 'open' | 'hidden' | 'dismissed'. */
  status: text('status').notNull().default('open'),
  resolvedByUserId: integer('resolved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('promo_reports_status_idx').on(t.status, t.createdAt), index('promo_reports_target_idx').on(t.targetType, t.targetId, t.status)]);

/**
 * Discord webhook ids platform staff blocked (/staff/webhooks, lib/sharedWebhooks): the send layer
 * refuses them for every clan and saving one is refused. An id only, never a token (drizzle/0237).
 */
export const blockedWebhooks = pgTable('blocked_webhooks', {
  webhookId: text('webhook_id').primaryKey(),
  reason: text('reason'),
  blockedByUserId: integer('blocked_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  blockedAt: timestamp('blocked_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One webhook use as recorded on a finding: which clan, and where in its setup. */
export interface SharedWebhookUse {
  clanId: number;
  where: string;
  /** false = the same id with another (possibly made-up) token: not the shared webhook. */
  tokenMatches?: boolean;
}

/**
 * The same Discord webhook (id AND token) configured by more than one clan (lib/sharedWebhooks), for staff.
 * status: 'open' | 'dismissed' (a legitimate shared setup) | 'blocked'. An open finding that stops
 * being shared is deleted by the next scan.
 */
export const sharedWebhooks = pgTable('shared_webhooks', {
  webhookId: text('webhook_id').primaryKey(),
  clanIds: jsonb('clan_ids').$type<number[]>().notNull().default([]),
  uses: jsonb('uses').$type<SharedWebhookUse[]>().notNull().default([]),
  status: text('status').notNull().default('open'),
  /** Discord confirmed the shared id + token is a real webhook; Block is only offered when true. */
  verified: boolean('verified').notNull().default(false),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
}, (t) => [index('shared_webhooks_status_idx').on(t.status)]);

// OWNER MONEY (lib/money, /staff/money; platform owner only).
//
// billing_ledger: one row per Gumroad notification that carries money or a lifecycle change, written
// by the webhook as it arrives (lib/moneyLedger). Before this table nothing kept an amount: the
// clan and Supporter handlers only changed a plan or a status. Rows older than the table are
// ESTIMATED from the catalogue prices (lib/moneyRules) and marked as such. `fee_cents` stays null
// unless Gumroad sent `gumroad_fee`; a null fee is "not known", never "zero".
export const billingLedger = pgTable('billing_ledger', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  /** 'sale' | 'recurring_charge' | 'refund' | 'dispute' | 'cancellation' | 'subscription_ended' | 'restarted' */
  kind: text('kind').notNull(),
  /** 'supporter' | 'hosted' | 'creator' | 'other' — decided from the product when it arrived. */
  product: text('product').notNull(),
  tier: text('tier'),
  saleId: text('sale_id'),
  subscriptionId: text('subscription_id'),
  amountCents: integer('amount_cents'),
  feeCents: integer('fee_cents'),
  currency: text('currency'),
  recurrence: text('recurrence'),
  /** A partial refund: the amount is the sale's price, not what was given back. */
  partial: boolean('partial').notNull().default(false),
  buyerEmail: text('buyer_email'),
}, (t) => [
  uniqueIndex('billing_ledger_sale_kind_unique').on(t.saleId, t.kind),
  index('billing_ledger_occurred_idx').on(t.occurredAt),
  index('billing_ledger_sub_idx').on(t.subscriptionId, t.occurredAt),
]);

// clan_extra_memberships (drizzle/0267, lib/extraMemberships): a Gumroad membership bought through a
// clan's or creator space's checkout that is NOT the one on its clans row. 'to_cancel' is the older
// membership after an upgrade purchase (it keeps charging until cancelled on Gumroad); 'waiting' is a
// new one Gumroad started with a free trial on a row that has had a membership and still pays for
// another, which takes over at its first real charge. Open while resolved_at is null.
export const clanExtraMemberships = pgTable('clan_extra_memberships', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  gumroadSubscriptionId: text('gumroad_subscription_id').notNull(),
  /** The plan id (the row's own catalogue) this membership pays for. */
  plan: text('plan').notNull(),
  /** 'to_cancel' | 'waiting' */
  state: text('state').notNull(),
  /** waiting: when Gumroad's trial ends and the first charge is due. */
  trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
  /** to_cancel: the last time Gumroad charged it after it was superseded. */
  lastChargedAt: timestamp('last_charged_at', { withTimezone: true }),
  /** to_cancel (drizzle/0268): 'superseded' (the older one after an upgrade) or 'lower_tier' (a lower or equal tier bought while a higher one is live). */
  reason: text('reason'),
  /** to_cancel: Gumroad reported it cancelled; it keeps its paid term, so the row stays open until it ends. */
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  /** to_cancel: when its paid term runs out, as far as we know. */
  periodEndsAt: timestamp('period_ends_at', { withTimezone: true }),
  notedAt: timestamp('noted_at', { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  /** 'cancelled' | 'ended' | 'refunded' | 'applied' | 'restored' | 'dismissed' */
  resolution: text('resolution'),
}, (t) => [
  uniqueIndex('clan_extra_memberships_sub_unique').on(t.gumroadSubscriptionId),
  index('clan_extra_memberships_clan_idx').on(t.clanId),
  check('clan_extra_memberships_state_check', sql`${t.state} IN ('to_cancel', 'waiting')`),
]);

// owner_trials: a free Supporter tier or clan boost level the owner granted for N days. The
// entitlement itself is an ordinary time-limited row (a supporter gift row, or the clan's gift
// level + expiry), so resolution needs no trial-specific code and expiry is enforced at read time.
// This table is the pipeline: who, what, until when, and whether they later bought.
export const ownerTrials = pgTable('owner_trials', {
  id: serial('id').primaryKey(),
  /** 'supporter' | 'boost' | 'plan' (a clan or creator-space plan tier, lib/planTrials) */
  kind: text('kind').notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'cascade' }),
  /** supporter tier id, boost level 1-3 as text, or a plan id of the row's own catalogue. */
  tier: text('tier').notNull(),
  days: integer('days').notNull(),
  note: text('note'),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  /** supporter_subscriptions.id of the gift row that carries the entitlement (supporter trials). */
  entitlementId: integer('entitlement_id'),
  grantedBy: integer('granted_by').references(() => users.id, { onDelete: 'set null' }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revokedBy: integer('revoked_by').references(() => users.id, { onDelete: 'set null' }),
  convertedAt: timestamp('converted_at', { withTimezone: true }),
  /** "Remind me when the trial ends" (drizzle/0267): when they asked, and when the notice went out. */
  remindRequestedAt: timestamp('remind_requested_at', { withTimezone: true }),
  remindedAt: timestamp('reminded_at', { withTimezone: true }),
}, (t) => [
  index('owner_trials_ends_idx').on(t.endsAt),
  index('owner_trials_user_idx').on(t.userId),
  index('owner_trials_clan_idx').on(t.clanId),
  check('owner_trials_one_target', sql`(${t.userId} is null) <> (${t.clanId} is null)`),
]);

/**
 * A notice from Anvil (lib/notices): written on /staff/notices and shown in the site inbox, the plugin
 * panel's "From Anvil" card, the login brief and, for people who said yes, a bot DM.
 * `audience` is 'everyone' | 'admins' | 'supporters' | 'clan:<id>' | 'user:<id>' (lib/noticeRules).
 */
export const platformNotices = pgTable('platform_notices', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  /** Site inbox only: an anvilosrs.com page or a Discord invite (lib/noticeRules safeNoticeLink). Never sent to the plugin. */
  linkUrl: text('link_url'),
  linkLabel: text('link_label'),
  audience: text('audience').notNull(),
  /** Where it shows besides the site inbox. */
  inPlugin: boolean('in_plugin').notNull().default(false),
  inBrief: boolean('in_brief').notNull().default(false),
  byDm: boolean('by_dm').notNull().default(false),
  /** 'info' | 'important': important ones stay pinned at the top until read. */
  level: text('level').notNull().default('info'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  /** Set when the DMs finished going out; counts for the staff list. */
  dmSentAt: timestamp('dm_sent_at', { withTimezone: true }),
  dmSentCount: integer('dm_sent_count').notNull().default(0),
  /** Taken down by staff: hidden everywhere, kept for the record. */
  withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
}, (t) => [index('platform_notices_created_idx').on(t.createdAt)]);

/** One person's state for one notice: read on the site, hidden in the panel, printed in the brief. */
export const platformNoticeReads = pgTable('platform_notice_reads', {
  noticeId: integer('notice_id').notNull().references(() => platformNotices.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  readAt: timestamp('read_at', { withTimezone: true }),
  panelHiddenAt: timestamp('panel_hidden_at', { withTimezone: true }),
  briefedAt: timestamp('briefed_at', { withTimezone: true }),
}, (t) => [primaryKey({ columns: [t.noticeId, t.userId] }), index('platform_notice_reads_user_idx').on(t.userId)]);

/**
 * Discover tips in the plugin panel (lib/discover, lib/discoverRules, drizzle/0371). The tips and
 * when each shows are code (DISCOVER_TIPS); a row here is staff's edit of one (/staff/discover): its
 * words and whether it is on. No row = the tip as written in code.
 */
export const discoverTips = pgTable('discover_tips', {
  key: text('key').primaryKey(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  /** The one how-to line under it ("Search Anvil Reel in the Plugin Hub."); '' = none. */
  how: text('how').notNull().default(''),
  enabled: boolean('enabled').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
});

/** One person's Discover state: tips off, the tips they hid, how far "Next tip" moved, the last nudge. */
export const discoverPrefs = pgTable('discover_prefs', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  off: boolean('off').notNull().default(false),
  /** Tip keys they hid. */
  hidden: jsonb('hidden').$type<string[]>().notNull().default([]),
  /** Added to the day's pick by "Next tip". */
  shift: integer('shift').notNull().default(0),
  /** When a nudge after a moment was first shown (at most one a day, lib/discoverRules). */
  lastNudgeAt: timestamp('last_nudge_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * OBS clips (lib/clipRules, lib/clipStore). The site picks which moments make a clip and hands the
 * plugin a single-use token; the plugin uploads the video with it and the site posts to Discord.
 *
 * The video is NEVER kept. A posted clip is only its Discord reference: which destination posted it
 * (`destKind` 'clan' + the clan setting key, or 'personal' + the user_webhooks id), the webhook id
 * that owns the message, and channel/message ids. Showing it later re-reads the message for a fresh
 * attachment URL. `status` 'kept' = nowhere to post: the site keeps the video on its owner's profile only.
 * 'local' = nowhere to post on a site with no clip storage (and older clips): the plugin keeps the file itself.
 */
export const clips = pgTable('clips', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'set null' }),
  /** sha256 of the upload token; null for a 'local' clip, which has none. */
  tokenHash: text('token_hash').unique(),
  /** The moments the clip shows, anchor first: [{ key, kind, text, at, eventId }]. */
  moments: jsonb('moments').notNull().default([]),
  saveAt: timestamp('save_at', { withTimezone: true }).notNull(),
  /** 'pending' | 'posting' (upload in flight) | 'posted' | 'kept' (on the site only, nowhere to post) | 'local' | 'failed' | 'duplicate' (same file as another clip) | 'replay' (no video) | 'session' (cut from a recorded session, lib/replaySession). */
  status: text('status').notNull().default('pending'),
  /** 'clan' | 'personal', set when posted. */
  destKind: text('dest_kind'),
  /** The clan setting key ('webhook_clips') or the user_webhooks id, as text. */
  destRef: text('dest_ref'),
  webhookId: text('webhook_id'),
  channelId: text('channel_id'),
  messageId: text('message_id'),
  filename: text('filename'),
  /** sha256 of the uploaded file, to spot one OBS save uploaded by two clients. */
  fileHash: text('file_hash'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  // drizzle/0311. A removed clip stays 'posted' (it still counts toward the limit) and leaves every list.
  /** Its Discord message is gone (deleted there, or by its owner here). */
  removedAt: timestamp('removed_at', { withTimezone: true }),
  /** Its owner hid it from their profile and the clan feed; they still see it on their own profile. */
  hiddenAt: timestamp('hidden_at', { withTimezone: true }),
  /** The clan's staff hid it from the clan feed and public profile; its owner can't undo this one. */
  clanHiddenAt: timestamp('clan_hidden_at', { withTimezone: true }),
  clanHiddenBy: integer('clan_hidden_by').references(() => users.id, { onDelete: 'set null' }),
  /** When the sweep last asked Discord whether the message is still there. */
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  // drizzle/0318. The second copy in Anvil's own archive server (lib/clipArchive): played when the
  // clan's or personal copy is gone, deleted with it when the owner deletes the clip.
  archiveWebhookId: text('archive_webhook_id'),
  archiveChannelId: text('archive_channel_id'),
  archiveMessageId: text('archive_message_id'),
  archiveAttachmentId: text('archive_attachment_id'),
  archiveFilename: text('archive_filename'),
  /** Archive posts tried and failed so far; the retry stops after a few. */
  archiveTries: integer('archive_tries').notNull().default(0),
  archiveTriedAt: timestamp('archive_tried_at', { withTimezone: true }),
  /** Pinned by its owner to the top of their profile's clips (drizzle/0332); at most CLIP_PIN_MAX per character. */
  pinnedAt: timestamp('pinned_at', { withTimezone: true }),
  /** The owner's own name for it (CLIP_TITLE_MAX), shown in place of the caption's headline. Null: the caption leads. */
  title: text('title'),
  // drizzle/0335. The video itself, kept in our own object storage (lib/clipVideo): the site's copy is
  // the one its own pages play. Keys are unguessable (clips/<userId>/<random>.mp4), without S3_KEY_PREFIX.
  /** The stored MP4's object key; null when none is held (an older Discord-only clip, or it expired). */
  videoKey: text('video_key'),
  /** Its poster still's object key (JPEG), when one could be cut. */
  posterKey: text('poster_key'),
  /** Bytes held for it (video + poster): what counts toward its owner's storage (lib/clipStorageRules). */
  videoBytes: bigint('video_bytes', { mode: 'number' }),
  videoStoredAt: timestamp('video_stored_at', { withTimezone: true }),
  /** Its video was expired to bring its owner back under their storage; the card and any replay stay. */
  videoExpiredAt: timestamp('video_expired_at', { withTimezone: true }),
  /**
   * drizzle/0364. Which video its Discord post carries: 'obs' (the member's own upload) or 'render' (no
   * OBS clip came in time, or OBS off: posted with its poster still and a "Watch replay" link, lib/clipRenders;
   * a replay video drawn before renders stopped was edited in).
   * Null: posted before this existed (an OBS clip), or not posted.
   */
  postVia: text('post_via'),
  // drizzle/0365. Clips cut from a live stream (lib/liveClips): the streamer owns them (user_id); the
  // viewer who pressed Clip this is credited here and sees it on their own clip board, never edits it.
  /** The viewer who clipped it off the streamer's live stream; null for any other clip (or they left). */
  clippedBy: integer('clipped_by').references(() => users.id, { onDelete: 'set null' }),
  /** The stream it was cut from. */
  streamId: integer('stream_id').references((): AnyPgColumn => replayStreams.id, { onDelete: 'set null' }),
  /** Its short address, /clip/<code> (lib/liveViewerRules isShareCode). */
  shareCode: text('share_code'),
  /** Who may watch it: 'public' | 'clan' | 'link' (its stream's, lib/liveViewerRules clipRights); null: the older clip rules. */
  visibility: text('visibility'),
}, (t) => [
  uniqueIndex('clips_share_code_unique').on(t.shareCode).where(sql`${t.shareCode} is not null`),
  index('clips_clipped_by_idx').on(t.clippedBy, t.createdAt).where(sql`${t.clippedBy} is not null`),
  index('clips_stream_idx').on(t.streamId, t.createdAt).where(sql`${t.streamId} is not null`),
  index('clips_account_save_idx').on(t.accountId, t.saveAt),
  index('clips_user_posted_idx').on(t.userId, t.postedAt),
  index('clips_user_file_idx').on(t.userId, t.fileHash),
  index('clips_user_video_idx').on(t.userId).where(sql`${t.videoKey} is not null`),
]);
export type Clip = typeof clips.$inferSelect;

/** drizzle/0333. Postgres bytea as a Buffer. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/**
 * A clip's scene replay (lib/clipReplay): the plugin's per-tick record of the moment, gzipped JSON.
 * Issued with the clip (one-use token, hash kept), filled when the plugin uploads it.
 */
export const clipReplays = pgTable('clip_replays', {
  clipId: integer('clip_id').primaryKey().references(() => clips.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  data: bytea('data'),
  bytes: integer('bytes'),
  ticks: integer('ticks'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }),
  // drizzle/0385. Its poster: one frame of the game view Anvil Reel took at the moment (lib/clipPoster),
  // re-encoded and kept in the private clips bucket, counted in its owner's clip storage. The Discord post
  // of a clip with no OBS video shows it.
  posterKey: text('poster_key'),
  posterBytes: integer('poster_bytes'),
  /** The clip's Discord message carries the poster (posted with it, or edited in after). */
  posterSentAt: timestamp('poster_sent_at', { withTimezone: true }),
  /** drizzle/0386. 'file': cut from a recording uploaded from a file (lib/replayFileRules), never proof. */
  source: text('source'),
});

/**
 * drizzle/0362. A clip's replay video (lib/clipRenders): an MP4 the render worker draws from the clip's
 * scene replay, kept in the private clips bucket beside the member's OBS clip. One per clip: the job while
 * it waits ('queued') or draws ('rendering'), then 'done' with the stored video, or 'failed'.
 */
export const clipRenders = pgTable(
  'clip_renders',
  {
    id: serial('id').primaryKey(),
    clipId: integer('clip_id').notNull().unique().references(() => clips.id, { onDelete: 'cascade' }),
    /** The clip's owner: whose storage the video counts in. */
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    /** 'queued' | 'rendering' | 'done' | 'failed' (lib/clipRenderRules). */
    status: text('status').notNull().default('queued'),
    /** 'moment' (its scene replay came in) | 'request' (its owner asked from the clip board). */
    reason: text('reason').notNull(),
    /** Lower first: 0 a Discord post waits on it, 1 the clip board only. */
    priority: integer('priority').notNull().default(1),
    /** The stretch of the scene replay drawn, scene ms. */
    fromMs: integer('from_ms').notNull(),
    toMs: integer('to_ms').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    attempts: integer('attempts').notNull().default(0),
    /** sha256 of the worker's claim for its current attempt: only that attempt may read the tape or hand in a video. */
    claimHash: text('claim_hash'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    error: text('error'),
    /** The stored MP4 and poster (clips/<userId>/<random>.mp4 and .jpg), private bucket. */
    videoKey: text('video_key'),
    posterKey: text('poster_key'),
    /** Video + poster bytes: what counts toward its owner's storage. */
    videoBytes: bigint('video_bytes', { mode: 'number' }),
    /** How long the worker took to draw and encode it, ms. */
    renderMs: integer('render_ms'),
    /** The clip's Discord message (post_via 'render') got this video by an edit. */
    attachedAt: timestamp('attached_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('clip_renders_queue_idx').on(t.status, t.priority, t.createdAt), index('clip_renders_user_idx').on(t.userId)],
);
export type ClipRender = typeof clipRenders.$inferSelect;

/**
 * A replay studio sequence (lib/studio/sequence, drizzle/0336): someone's stitched run of segments
 * from their own scene replays, each with its trim, effects, camera and transition, kept so it can be
 * opened and exported again. Private to its owner; `segments` is checked by parseSequence on write.
 */
export const replaySequences = pgTable(
  'replay_sequences',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    aspect: text('aspect').notNull().default('16:9'),
    segments: jsonb('segments').notNull().default([]),
    /** Per-track sound settings: volume, mute and silenced stretches per track (lib/voice/voiceRules readTrackSettings, drizzle/0360). */
    audio: jsonb('audio').notNull().default({}),
    /**
     * A version of this recording (drizzle/0366): edits saved on top of it, never touching it (lib/recordingAccess).
     * `user_id` stays the recording's owner; `made_by` who saved it (the owner or one of their mods).
     */
    sessionId: integer('session_id').references((): AnyPgColumn => replaySessions.id, { onDelete: 'set null' }),
    madeBy: integer('made_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('replay_sequences_user_idx').on(table.userId, table.updatedAt), index('replay_sequences_session_idx').on(table.sessionId)],
);

/**
 * A recorded play session (lib/replaySession, drizzle/0339): the plugin's "Record session" switch, or
 * a raid it recorded on its own, sent up as chunks of scene replay every 45 s. Private to its owner;
 * cut into ordinary clip replays in the studio. Deleted 90 days after it started (clips cut from it stay).
 */
export const replaySessions = pgTable(
  'replay_sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    /** The plugin's own name for it: when it started recording (epoch ms). Unique per person. */
    clientKey: bigint('client_key', { mode: 'number' }).notNull(),
    /** The raid it recorded on its own ('toa', 'toa-entry', 'cox', 'tob', 'tob-entry'); null: the switch. */
    raid: text('raid'),
    /** RuneLite overlays it showed drawn that the site doesn't redraw yet (lib/overlayGaps): the recorder's own note. */
    overlaysMissing: jsonb('overlays_missing').$type<string[]>().notNull().default([]),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    /** The last tick held so far (epoch ms). */
    lastMs: bigint('last_ms', { mode: 'number' }).notNull(),
    chunks: integer('chunks').notNull().default(0),
    ticks: integer('ticks').notNull().default(0),
    /** World Hider as its chunks last said (lib/replay3d/privacy scrubPrivate); null: not yet seen, world numbers scrubbed. */
    worldHider: boolean('world_hider'),
    bytes: integer('bytes').notNull().default(0),
    /** The plugin said it stopped: its last chunk's number (chunks after it are refused). */
    endSeq: integer('end_seq'),
    /**
     * Which session of the plugin's one recording this is (0 the first): a recording rolls into a new
     * one after a logout, at its length cap, or when play starts again after an idle pause
     * (lib/replaySessionRules partVerdict).
     */
    part: integer('part').notNull().default(0),
    /** The last tick the player did something (epoch ms; null: none yet). */
    activeMs: bigint('active_ms', { mode: 'number' }),
    /** Why it stopped before the plugin's last word: 'logout' | 'cap' | 'idle' (paused). */
    closed: text('closed'),
    /**
     * Who else may watch it (drizzle/0366, lib/recordingRules): null private (its owner and their mods),
     * 'public', 'clan' (members of `clan_id`), 'link' (whoever has `share_code`, 16 unguessable letters).
     */
    visibility: text('visibility'),
    shareCode: text('share_code'),
    clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'set null' }),
    /** drizzle/0384. A Reel recording that joined a kept live stream's recording (lib/liveKeep): its plugin start time. */
    reelKey: bigint('reel_key', { mode: 'number' }),
    /**
     * drizzle/0384. Shared by a live stream (lib/liveKeep): anyone but the owner reads only this stretch (epoch ms),
     * the part that was live. Null: all of it (the owner's own share is of the whole recording).
     */
    shareFromMs: bigint('share_from_ms', { mode: 'number' }),
    shareToMs: bigint('share_to_ms', { mode: 'number' }),
    /** drizzle/0384. The owner's title (lib/replayTitleRules); a kept stream's carries the stream's. Null: the default name. */
    title: text('title'),
    /**
     * drizzle/0386. 'file': some of it was uploaded from a file Anvil Reel kept on the player's PC (lib/replayFileImport),
     * shown as "Uploaded from a file" and never counted as proof. Null: all of it came from the recorder.
     */
    source: text('source'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('replay_sessions_user_key_unique').on(t.userId, t.clientKey, t.part),
    index('replay_sessions_reel_key_idx').on(t.userId, t.reelKey).where(sql`reel_key is not null`),
    index('replay_sessions_started_idx').on(t.startedAt),
    uniqueIndex('replay_sessions_share_code_unique').on(t.shareCode).where(sql`share_code is not null`),
  ],
);

/** One chunk of a session: gzipped replay JSON whose first tick carries the whole interface (it plays on its own). */
export const replaySessionChunks = pgTable(
  'replay_session_chunks',
  {
    sessionId: integer('session_id').notNull().references(() => replaySessions.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    fromMs: bigint('from_ms', { mode: 'number' }).notNull(),
    toMs: bigint('to_ms', { mode: 'number' }).notNull(),
    ticks: integer('ticks').notNull(),
    bytes: integer('bytes').notNull(),
    /** The gzipped tape itself, for chunks from before drizzle/0357 (or kept here when there is no private bucket). */
    data: bytea('data'),
    /** Where the tape lives in the private clips bucket (lib/replayTape, drizzle/0357); null: it is in `data`. */
    dataKey: text('data_key'),
    /** Its marked moments (lib/replaySessionRules chunkMoments): [[epoch ms, kind, label, amount]]. */
    moments: jsonb('moments').notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.seq] }),
    index('replay_session_chunks_span_idx').on(t.sessionId, t.fromMs),
    check('replay_session_chunks_tape_held', sql`${t.data} IS NOT NULL OR ${t.dataKey} IS NOT NULL`),
  ],
);

/**
 * Info box images v2 tapes name instead of carrying (lib/reelTape, lib/replayAssets, drizzle/0362): one
 * row and one PNG (private clips bucket, replays/img/<hash>.png, re-encoded by the site) for everybody.
 * `hash` is sha256 over the pixels (lib/reelTape). `userId` is who first sent it (the daily cap). `kept`:
 * a cut clip names it, so the sweep never takes it.
 */
export const replayImages = pgTable(
  'replay_images',
  {
    hash: text('hash').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    bytes: integer('bytes').notNull(),
    kept: boolean('kept').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('replay_images_user_idx').on(t.userId, t.createdAt), index('replay_images_seen_idx').on(t.lastSeenAt)],
);

/**
 * RuneLite plugin settings (`rl`) v2 tapes name by hash instead of carrying (lib/reelTape, drizzle/0362),
 * once a user: the exact JSON the recorder sent, gzipped. `worldHider` as the value says (the privacy scrub).
 */
export const replaySettings = pgTable(
  'replay_settings',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    hash: text('hash').notNull(),
    value: bytea('value').notNull(),
    worldHider: boolean('world_hider'),
    bytes: integer('bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'replay_settings_pk', columns: [t.userId, t.hash] }), index('replay_settings_seen_idx').on(t.lastSeenAt)],
);

/** What the site asked a recorder to upload (`kind` 'img' | 'rl'): the only uploads it takes (lib/replayAssets). */
export const replayAssetWants = pgTable(
  'replay_asset_wants',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    hash: text('hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'replay_asset_wants_pk', columns: [t.userId, t.kind, t.hash] }), index('replay_asset_wants_created_idx').on(t.createdAt)],
);

/**
 * A live stream of scene replay (lib/liveStream, drizzle/0343): the plugin's "Go live", watched on
 * /live/<key> behind the streamer's delay. `key` is the unguessable address; visibility and delay
 * are the streamer's settings when it started. The row stays as a record; its batches are a short ring.
 */
export const replayStreams = pgTable(
  'replay_streams',
  {
    id: serial('id').primaryKey(),
    key: text('key').notNull(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    /** The clan the plugin was in when it went live (clan-only streams are that clan's). */
    clanId: integer('clan_id').references(() => hosts.id, { onDelete: 'set null' }),
    /** The plugin's own name for it: when it went live (epoch ms). Unique per person. */
    clientKey: bigint('client_key', { mode: 'number' }).notNull(),
    /** 'public' | 'clan' | 'link' (lib/liveStreamRules). */
    visibility: text('visibility').notNull(),
    /** World Hider as its batches last said (lib/replay3d/privacy scrubPrivate); null: not yet seen, world numbers scrubbed. */
    worldHider: boolean('world_hider'),
    delayMs: integer('delay_ms').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    /** The first and newest ticks held (epoch ms). */
    firstMs: bigint('first_ms', { mode: 'number' }).notNull(),
    lastMs: bigint('last_ms', { mode: 'number' }).notNull(),
    /** When the last batch came: quiet for LIVE_IDLE_MS and it is over. */
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    /** The most watching at once. */
    peakViewers: integer('peak_viewers').notNull().default(0),
    /** drizzle/0370. The map regions the streamer's Reel reported, with their tick times ([[region, atMs]], the last few); read only as of the delay. */
    activityTrail: jsonb('activity_trail'),
    /** RuneLite overlays this stream showed drawn that the site doesn't redraw yet (lib/overlayGaps): the streamer's own note. */
    overlaysMissing: jsonb('overlays_missing').$type<string[]>().notNull().default([]),
    /** Who ended it from the site: 'streamer' (the host bar) or 'staff' (/staff/live); null when Reel stopped or it went quiet. */
    endedBy: text('ended_by'),
    /** Platform staff took it out of Live now (lib/liveStaff); it keeps running for anyone with the link. */
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    hiddenBy: integer('hidden_by').references(() => users.id, { onDelete: 'set null' }),
    /**
     * "Keep a replay" (lib/liveReplay): the switch. On, the stream saves itself as it runs (lib/liveKeep, the keep
     * columns below) and is shared with the stream's own audience when it ends. `replaySessionId` is the
     * recording it shared, `replayShare` how ('public' | 'clan' | 'link'), so turning it off unshares only what
     * the switch shared.
     */
    publicReplay: boolean('public_replay').notNull().default(false),
    replaySessionId: integer('replay_session_id').references(() => replaySessions.id, { onDelete: 'set null' }),
    replayShare: text('replay_share'),
    /**
     * drizzle/0384. "Keep a replay" saves the stream itself (lib/liveKeep): while `publicReplay` is on, its
     * batches are written as chunks of the streamer's own recording `keepSessionId` (client_key = this row's
     * id). `keepSeq` is the last batch saved (or skipped), `keepChunks` the chunks claimed so far, `keepStop`
     * why saving stopped early ('cap' | 'day' | 'room'), `keepEndedAt` when the end closed it (and shared it).
     */
    keepSessionId: integer('keep_session_id').references(() => replaySessions.id, { onDelete: 'set null' }),
    keepSeq: integer('keep_seq').notNull().default(-1),
    keepChunks: integer('keep_chunks').notNull().default(0),
    keepStop: text('keep_stop'),
    keepEndedAt: timestamp('keep_ended_at', { withTimezone: true }),
    /** drizzle/0384. The first and last tick a kept stream saved (lib/liveKeep): what its recording is shared for. */
    keepFromMs: bigint('keep_from_ms', { mode: 'number' }),
    keepToMs: bigint('keep_to_ms', { mode: 'number' }),
    /** drizzle/0384. The streamer's title for it (lib/replayTitleRules); carried into its kept recording. */
    title: text('title'),
    /**
     * drizzle/0376. The YouTube live video the streamer pasted for this stream (lib/liveLayer/channels): its
     * 11-character id only, embedded beside the Anvil layer. YouTube's API needs app verification, so the
     * streamer tells us which video is live; null shows "Open on YouTube" for a linked channel instead.
     */
    youtubeVideoId: text('youtube_video_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('replay_streams_key_unique').on(t.key),
    uniqueIndex('replay_streams_user_client_unique').on(t.userId, t.clientKey),
    index('replay_streams_live_idx').on(t.endedAt, t.lastSeenAt),
    index('replay_streams_account_idx').on(t.accountId, t.startedAt),
  ],
);

/**
 * Group view (lib/liveGroup, drizzle/0378): streamers who watch as one scene, a raid team or the two sides of a
 * clan-vs-clan. Grouping is explicit: the owner asks ("co-stream with…") and each member accepts; nobody is
 * put in a group by detection. A member's stream is their newest running one, whichever it is.
 */
export const replayStreamGroups = pgTable(
  'replay_stream_groups',
  {
    id: serial('id').primaryKey(),
    /** Its address, /live/group/<key> (22 characters, like a stream's). */
    key: text('key').notNull(),
    ownerUserId: integer('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 'raid' | 'cvc' (lib/liveGroupRules). */
    kind: text('kind').notNull().default('raid'),
    title: text('title').notNull(),
    /** Clan vs clan: the event it is for, when there is one. */
    eventId: integer('event_id').references(() => events.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('replay_stream_groups_key_unique').on(t.key), index('replay_stream_groups_owner_idx').on(t.ownerUserId)],
);

/** Who is in a group: asked by the owner (`invitedBy`), in once they accept (`acceptedAt`). */
export const replayStreamGroupMembers = pgTable(
  'replay_stream_group_members',
  {
    groupId: integer('group_id')
      .notNull()
      .references(() => replayStreamGroups.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Clan vs clan: which side (0 or 1); a raid team is all 0. */
    side: smallint('side').notNull().default(0),
    invitedBy: integer('invited_by').references(() => users.id, { onDelete: 'set null' }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] }), index('replay_stream_group_members_user_idx').on(t.userId)],
);

/**
 * Co-stream signals (drizzle/0382, lib/liveGroupRules signalMatch): the hashes a live stream's tape carried
 * (`grp`, Anvil Reel) and when: 'party' (the hash of a RuneLite party's shared random nonce, never its id) and
 * 'inst' (the hash of the instance's region). Two streams that share one at overlapping times are offered a
 * one-click "Join group with X"; nobody is grouped without saying yes. Never shown to viewers. Goes with the stream.
 */
export const replayStreamSignals = pgTable(
  'replay_stream_signals',
  {
    streamId: integer('stream_id')
      .notNull()
      .references(() => replayStreams.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 'party' | 'inst'. */
    kind: text('kind').notNull(),
    hash: text('hash').notNull(),
    firstMs: bigint('first_ms', { mode: 'number' }).notNull(),
    lastMs: bigint('last_ms', { mode: 'number' }).notNull(),
    /** When the server first saw it (the hourly cap per person: liveGroupRules mayRegisterSignal). */
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.streamId, t.kind, t.hash] }), index('replay_stream_signals_hash_idx').on(t.kind, t.hash), index('replay_stream_signals_user_idx').on(t.userId)],
);

/**
 * Overlays seen but not drawn (lib/overlayGaps, drizzle/0383): per RuneLite overlay id the site doesn't redraw
 * yet, how many people and recordings showed it. Purely a count: no user id. Staff read it (/staff/overlays) to
 * pick the next redraw.
 */
export const replayOverlayGaps = pgTable('replay_overlay_gaps', {
  overlay: text('overlay').primaryKey(),
  users: integer('users').notNull().default(0),
  recordings: integer('recordings').notNull().default(0),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One batch of a live stream: gzipped replay JSON of a few ticks; a key batch's first tick carries the whole interface. */
export const replayStreamBatches = pgTable(
  'replay_stream_batches',
  {
    streamId: integer('stream_id').notNull().references(() => replayStreams.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    fromMs: bigint('from_ms', { mode: 'number' }).notNull(),
    toMs: bigint('to_ms', { mode: 'number' }).notNull(),
    key: boolean('key').notNull().default(false),
    bytes: integer('bytes').notNull(),
    data: bytea('data').notNull(),
    /**
     * drizzle/0384. While the stream is kept (lib/liveKeep): the recording's copy, made from what Reel sent by the
     * recording rules (scrubPrivate, the recording chat rules), a gzipped tape. Cleared once saved.
     */
    rec: bytea('rec'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.streamId, t.seq] }), index('replay_stream_batches_span_idx').on(t.streamId, t.fromMs)],
);

/**
 * A live stream's chat (lib/streamChat, drizzle/0365): what viewers said beside the picture. A mod's
 * delete keeps the row (deleted_at) but stops it being served. Goes with the stream's row (30 days).
 */
export const replayStreamChat = pgTable(
  'replay_stream_chat',
  {
    id: serial('id').primaryKey(),
    streamId: integer('stream_id').notNull().references(() => replayStreams.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    /** Their name when they said it (cleaned like the line). */
    name: text('name').notNull(),
    body: text('body').notNull(),
    /** Said by the streamer or one of their mods. */
    fromMod: boolean('from_mod').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: integer('deleted_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [index('replay_stream_chat_stream_idx').on(t.streamId, t.id)],
);

/** Who may not talk in a streamer's chats (every stream of theirs): a 'timeout' until `until`, or a 'ban'. */
export const replayStreamChatBans = pgTable(
  'replay_stream_chat_bans',
  {
    streamerId: integer('streamer_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    /** 'timeout' | 'ban'. */
    kind: text('kind').notNull().default('ban'),
    until: timestamp('until', { withTimezone: true }),
    byUserId: integer('by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.streamerId, t.userId] })],
);

/**
 * A streamer's chat settings (lib/liveMod, drizzle/0370), across all their streams: slow mode in
 * seconds, who may chat (lib/liveModRules CHAT_MODES) and their blocked words (plain substrings).
 */
export const replayStreamChatSettings = pgTable('replay_stream_chat_settings', {
  streamerId: integer('streamer_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  slowS: integer('slow_s').notNull().default(0),
  mode: text('mode').notNull().default('everyone'),
  words: jsonb('words').$type<string[]>().notNull().default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** People a streamer made mods of their streams from the Moderation tab (beside their creator space's staff). */
export const replayStreamMods = pgTable(
  'replay_stream_mods',
  {
    streamerId: integer('streamer_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    addedBy: integer('added_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.streamerId, t.userId] }), index('replay_stream_mods_user_idx').on(t.userId)],
);

/** What the streamer and their mods did on a stream (lib/liveModRules MOD_LOG_KINDS), shown in its Moderation tab. */
export const replayStreamModLog = pgTable(
  'replay_stream_mod_log',
  {
    id: serial('id').primaryKey(),
    streamId: integer('stream_id').notNull().references(() => replayStreams.id, { onDelete: 'cascade' }),
    streamerId: integer('streamer_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    actorId: integer('actor_id').references(() => users.id, { onDelete: 'set null' }),
    kind: text('kind').notNull(),
    targetId: integer('target_id').references(() => users.id, { onDelete: 'set null' }),
    detail: text('detail'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('replay_stream_mod_log_stream_idx').on(t.streamId, t.id)],
);

/**
 * A poll the streamer or one of their mods asks a live stream's chat (lib/livePolls, drizzle/0379): a
 * question, 2 to 5 answers (`answers`, a JSON array of strings), how long it runs (`endsAt`; null: until
 * they end it), whether it shows on the picture. One open poll per stream (the partial index). Plain
 * votes only: no points, no betting. Kept with the stream's row (30 days) as the result the catch-up shows.
 */
export const livePolls = pgTable(
  'live_polls',
  {
    id: serial('id').primaryKey(),
    streamId: integer('stream_id').notNull().references(() => replayStreams.id, { onDelete: 'cascade' }),
    streamerId: integer('streamer_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    question: text('question').notNull(),
    answers: jsonb('answers').$type<string[]>().notNull(),
    overlay: boolean('overlay').notNull().default(false),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: integer('closed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('live_polls_stream_idx').on(t.streamId, t.id), uniqueIndex('live_polls_one_open').on(t.streamId).where(sql`closed_at is null`)],
);

/** One signed-in account's vote in a live poll (lib/livePolls): one per poll, the first one stands. */
export const livePollVotes = pgTable(
  'live_poll_votes',
  {
    pollId: integer('poll_id').notNull().references(() => livePolls.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    answer: smallint('answer').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.pollId, t.userId] })],
);

/**
 * A viewer's report of a live stream or one of its chat lines, for platform staff (/staff/live). The
 * line is copied in, so the report outlives the stream's 30 days.
 */
export const replayStreamReports = pgTable(
  'replay_stream_reports',
  {
    id: serial('id').primaryKey(),
    streamId: integer('stream_id').references(() => replayStreams.id, { onDelete: 'set null' }),
    streamerId: integer('streamer_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    lineId: integer('line_id').references(() => replayStreamChat.id, { onDelete: 'set null' }),
    lineUserId: integer('line_user_id').references(() => users.id, { onDelete: 'set null' }),
    lineName: text('line_name'),
    lineBody: text('line_body'),
    reporterId: integer('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    /** lib/liveModRules STREAM_REPORT_REASONS */
    reason: text('reason').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** 'dismissed' | 'resolved' | 'ended' | 'hidden' | 'suspended' */
    outcome: text('outcome'),
    staffNote: text('staff_note'),
    handledBy: integer('handled_by').references(() => users.id, { onDelete: 'set null' }),
    handledAt: timestamp('handled_at', { withTimezone: true }),
  },
  (t) => [index('replay_stream_reports_open_idx').on(t.handledAt, t.createdAt), index('replay_stream_reports_stream_idx').on(t.streamId)],
);

/** Platform staff stopped this person going live, until `until` (null: until lifted). Checked when a stream opens. */
export const replayLiveSuspensions = pgTable('replay_live_suspensions', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  until: timestamp('until', { withTimezone: true }),
  reason: text('reason').notNull(),
  byUserId: integer('by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Who is watching a stream now: one row a browser (a random id it keeps), seen within LIVE_VIEWER_TTL_MS. */
export const replayStreamViewers = pgTable(
  'replay_stream_viewers',
  {
    streamId: integer('stream_id').notNull().references(() => replayStreams.id, { onDelete: 'cascade' }),
    viewer: text('viewer').notNull(),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.streamId, t.viewer] })],
);

/**
 * A broadcast page's held leaderboard (lib/broadcast heldValues, drizzle/0376): each time the page sees a
 * streaming entrant's count change it notes the value and when it was seen, so the board can show the
 * count as it stood the stream's delay ago and never run ahead of the picture. Only streamers' rows;
 * a row older than 10 minutes goes once a newer one stands in for it.
 */
export const broadcastSamples = pgTable(
  'broadcast_samples',
  {
    id: serial('id').primaryKey(),
    /** What board: 'weekly:<competition id>'. */
    scope: text('scope').notNull(),
    accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    value: bigint('value', { mode: 'number' }).notNull(),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('broadcast_samples_scope_idx').on(t.scope, t.accountId, t.seenAt)],
);

/**
 * A recorded audio track (lib/voice, drizzle/0360): one source (the streamer's mic, their PC audio)
 * from one run of the voice page, kept as segment objects in the private bucket. Never pre-mixed:
 * each source stays its own track so a clip can be balanced later. Belongs to a recorded session
 * (deleted with it) or, once a stretch is cut, to that clip (its segments copied). A track left with
 * neither is swept with its objects (lib/voice/voiceStore purgeVoice).
 */
export const replayAudioTracks = pgTable(
  'replay_audio_tracks',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    sessionId: integer('session_id').references(() => replaySessions.id, { onDelete: 'set null' }),
    clipId: integer('clip_id').references(() => clips.id, { onDelete: 'set null' }),
    /** 'mic' | 'pc' (lib/voice/voiceRules VOICE_TRACK_KINDS); more kinds may come. */
    kind: text('kind').notNull(),
    label: text('label').notNull(),
    /** 'opus/webm' as recorded. */
    codec: text('codec').notNull(),
    channels: integer('channels').notNull().default(1),
    /** Tape time (epoch ms) it covers, from its segments. */
    firstMs: bigint('first_ms', { mode: 'number' }),
    lastMs: bigint('last_ms', { mode: 'number' }),
    bytes: integer('bytes').notNull().default(0),
    segments: integer('segments').notNull().default(0),
    /** Silenced stretches, tape ms: [[from, to], ...] (the streamer muted it live). */
    mutes: jsonb('mutes').notNull().default([]),
    /** Staff muted it after a report: never served to anyone but staff. */
    staffMutedAt: timestamp('staff_muted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('replay_audio_tracks_session_idx').on(t.sessionId), index('replay_audio_tracks_clip_idx').on(t.clipId), index('replay_audio_tracks_user_idx').on(t.userId)],
);

/** One stored piece of a track: a self-contained Opus/WebM object of a few minutes, and the clock it was placed by. */
export const replayAudioSegments = pgTable(
  'replay_audio_segments',
  {
    trackId: integer('track_id').notNull().references(() => replayAudioTracks.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    /** Tape time of its first and last sample (epoch ms). */
    fromMs: bigint('from_ms', { mode: 'number' }).notNull(),
    toMs: bigint('to_ms', { mode: 'number' }).notNull(),
    bytes: integer('bytes').notNull(),
    /** Object key in the private bucket. */
    objectKey: text('object_key').notNull(),
    /** The page's clock samples while it recorded: [[performance ms, epoch ms], ...] (lib/voice/voiceRules). */
    clock: jsonb('clock').notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.trackId, t.seq] }), index('replay_audio_segments_span_idx').on(t.trackId, t.fromMs)],
);

/** A person's voice choices (lib/voice): the one-time PC audio warning, their PC switch, the public mute, staff's block. */
export const replayVoicePrefs = pgTable('replay_voice_prefs', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  /** They read and accepted the PC audio warning (once, on any device). */
  pcAckAt: timestamp('pc_ack_at', { withTimezone: true }),
  /** Their PC audio switch as they last left it. */
  pcOn: boolean('pc_on').notNull().default(false),
  /** Keep PC audio off public streams and off replays others watch. */
  mutePcPublic: boolean('mute_pc_public').notNull().default(true),
  /** Staff turned their live voice off (a report): the voice page can't go live until lifted. */
  staffBlockedAt: timestamp('staff_blocked_at', { withTimezone: true }),
  staffBlockedBy: integer('staff_blocked_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A viewer's report of what they heard: a recorded track, or a live stream's voice (lib/voice/voiceStore). */
export const replayAudioReports = pgTable(
  'replay_audio_reports',
  {
    id: serial('id').primaryKey(),
    reporterId: integer('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    /** Whose voice it is. */
    ownerId: integer('owner_id').references(() => users.id, { onDelete: 'cascade' }),
    trackId: integer('track_id').references(() => replayAudioTracks.id, { onDelete: 'set null' }),
    streamId: integer('stream_id').references(() => replayStreams.id, { onDelete: 'set null' }),
    /** The track's kind as reported ('mic' | 'pc'). */
    kind: text('kind').notNull(),
    /** Tape time it was heard at (epoch ms), when known. */
    atMs: bigint('at_ms', { mode: 'number' }),
    reason: text('reason').notNull(),
    note: text('note'),
    /** 'muted' | 'deleted' | 'blocked' | 'dismissed' once handled. */
    outcome: text('outcome'),
    handledBy: integer('handled_by').references(() => users.id, { onDelete: 'set null' }),
    handledAt: timestamp('handled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('replay_audio_reports_open_idx').on(t.handledAt, t.createdAt)],
);

/**
 * A person's clip storage standing (lib/clipStorage, drizzle/0335): when they first went over their
 * quota (the 7-day grace before the oldest unpinned videos expire counts from it) and the highest
 * warning already sent (0, 80 or 100), so each crossing is told once.
 */
export const clipStorageState = pgTable('clip_storage_state', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  overSince: timestamp('over_since', { withTimezone: true }),
  notifiedPct: integer('notified_pct').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The market's prices once a day (lib/priceSnapshots), so a gear-budget tile judges every run on the
 * prices as they stood when the tile opened (lib/gearCheck): two players doing the same run a day apart
 * get the same numbers, and a mid-event spike can't fail a run. Taken by the per-minute cron's first
 * tick of each UTC day. `prices` is { itemId: gp } (the mid of the latest high and low, lib/itemPrices).
 * drizzle/0319.
 */
export const itemPriceSnapshots = pgTable('item_price_snapshots', {
  /** The UTC day, 'YYYY-MM-DD'. */
  day: text('day').primaryKey(),
  takenAt: timestamp('taken_at', { withTimezone: true }).notNull().defaultNow(),
  prices: jsonb('prices').$type<Record<string, number>>().notNull(),
}, (t) => [index('item_price_snapshots_taken_idx').on(t.takenAt)]);

/**
 * ToA Invocations-tab reads, pooled per raid (lib/toaPartyReads): one row per character per raid
 * entry, from every ToA fact a current plugin sends (its `enc` i / il / ia / l0 / e0 / pt). A
 * member's run is judged on their own fresh read, else the newest fresh read a teammate in the same
 * party made. Pruned two days after arriving (lib/toaPartyReadsDb pruneToaReads). drizzle/0320.
 */
export const toaPartyReads = pgTable('toa_party_reads', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  /** The character's name when the read came in, and folded (lib/toaPartyReads rsnKey). */
  rsn: text('rsn').notNull(),
  rsnKey: text('rsn_key').notNull(),
  /** Raid entry time, unix seconds; the raid level at entry. */
  e0: bigint('e0', { mode: 'number' }).notNull(),
  l0: integer('l0').notNull(),
  /** The tab's level and the invocations seen on (JSON array); null when the tab was never seen. */
  il: integer('il'),
  invocations: text('invocations'),
  /** Seconds between the last look at the tab and entering; null when it was never seen. */
  ia: integer('ia'),
  /** The names seen in the raid instance, folded, JSON array. */
  party: text('party').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('toa_party_reads_account_e0_idx').on(table.accountId, table.e0),
  index('toa_party_reads_e0_idx').on(table.e0),
  index('toa_party_reads_received_idx').on(table.receivedAt),
]);

// ── Goals boards: the viewers' side (lib/goalViewers) ─────────────────────────────────────────────
// Timestamps use the completions table's own format ('YYYY-MM-DD HH24:MI:SS', UTC), so a call and the
// completion that settles it compare as text.
const utcNow = sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`;

/**
 * A viewer's call of the goal that finishes next. Open until the board's next goal is done; then
 * settled with the goal that did (`settledTileId`): right when it is theirs and the call was made in
 * time (lib/goalViewerRules CALL_LEAD_MS). One open call per viewer per board.
 */
export const goalCalls = pgTable('goal_calls', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  tileId: integer('tile_id').notNull().references(() => tiles.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').default(utcNow).notNull(),
  settledTileId: integer('settled_tile_id'),
  settledAt: text('settled_at'),
  correct: boolean('correct'),
}, (table) => [
  uniqueIndex('goal_calls_open_unique').on(table.eventId, table.userId).where(sql`settled_at is null`),
  index('goal_calls_event_idx').on(table.eventId),
]);

/** A viewer following a board: a Discord DM when one of its goals is done. */
export const goalFollows = pgTable('goal_follows', {
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').default(utcNow).notNull(),
}, (table) => [primaryKey({ columns: [table.eventId, table.userId] })]);

/** A viewer's short cheer on a finished goal. The board's owner hides one with `hiddenAt`. */
export const goalCheers = pgTable('goal_cheers', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  tileId: integer('tile_id').notNull().references(() => tiles.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  createdAt: text('created_at').default(utcNow).notNull(),
  hiddenAt: text('hidden_at'),
}, (table) => [
  uniqueIndex('goal_cheers_viewer_unique').on(table.tileId, table.userId),
  index('goal_cheers_event_idx').on(table.eventId),
]);

/** Each finished goal the viewers' tick has already handled (calls settled, followers told). */
export const goalFinishSeen = pgTable('goal_finish_seen', {
  tileId: integer('tile_id').primaryKey().references(() => tiles.id, { onDelete: 'cascade' }),
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  completedAt: text('completed_at').notNull(),
  seenAt: text('seen_at').default(utcNow).notNull(),
});

// A goals board's own Discord webhook (lib/goalBoardHook). The host is hidden and never posts to a
// clan channel; this is the board's one destination, set by its owner or a helper.
export const goalBoardHooks = pgTable('goal_board_hooks', {
  eventId: integer('event_id').primaryKey().references(() => events.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  /** JSON array of post kinds (lib/goalBoardHookRules GOAL_HOOK_KINDS). */
  kinds: text('kinds').default('[]').notNull(),
  setByUserId: integer('set_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').default(utcNow).notNull(),
});

// Each post a board's webhook made, claimed once by (event, key) before sending.
export const goalBoardHookPosts = pgTable('goal_board_hook_posts', {
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  postedAt: text('posted_at').default(utcNow).notNull(),
}, (t) => [primaryKey({ columns: [t.eventId, t.key] })]);

// People the owner of a goals board lets run it for them (a streamer's mods): they edit the goals,
// tick manual ones and hide cheers; only the owner deletes the board or changes who helps.
export const goalBoardHelpers = pgTable('goal_board_helpers', {
  eventId: integer('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').default(utcNow).notNull(),
}, (table) => [primaryKey({ columns: [table.eventId, table.userId] })]);

// The link a board's owner sends to the people who should help: one per board, replaced on demand.
export const goalBoardHelperLinks = pgTable('goal_board_helper_links', {
  eventId: integer('event_id').primaryKey().references(() => events.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  createdAt: text('created_at').default(utcNow).notNull(),
});

/**
 * Rendering problems the replay viewer noticed itself (lib/replayProblems, lib/replayProblemRules):
 * one row per class + key + map square, with a count, when it was first and last seen, and the newest
 * sample's context (coarse browser/GPU/device, the replay or session, the position, the signed-in
 * user id if any). Read on /staff/replay-problems; rows not seen for 30 days are pruned.
 */
export const replayProblems = pgTable(
  'replay_problems',
  {
    id: serial('id').primaryKey(),
    kind: text('kind').notNull(),
    key: text('key').notNull(),
    /** Map square ((x >> 6) << 8 | (y >> 6)), -1 unknown. */
    area: integer('area').notNull().default(-1),
    count: integer('count').notNull().default(1),
    sample: jsonb('sample').notNull().default({}),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('replay_problems_kind_key_area_unique').on(t.kind, t.key, t.area), index('replay_problems_last_seen_idx').on(t.lastSeenAt)],
);

/**
 * A viewer's "Something looks wrong" on a replay (signed-in only): the reason, an optional note,
 * where in the recording and how the camera stood, and a small screenshot in the private bucket
 * (shot_key, lib/storage clipsBucket). Pruned with its screenshot after 30 days.
 */
export const replayProblemReports = pgTable(
  'replay_problem_reports',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull(),
    note: text('note').notNull().default(''),
    /** The clip replay (its clip id) or the recorded session; no foreign key, the report outlives neither. */
    replayId: integer('replay_id'),
    sessionId: integer('session_id'),
    positionMs: integer('position_ms'),
    area: integer('area').notNull().default(-1),
    camera: jsonb('camera'),
    context: jsonb('context').notNull().default({}),
    shotKey: text('shot_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('replay_problem_reports_created_idx').on(t.createdAt), index('replay_problem_reports_reason_area_idx').on(t.reason, t.area)],
);
// Clan polls (lib/clanPolls, lib/clanPollsDb): members vote on the next competition on the site and
// in Discord. `options` is JSON [{id, type, metric}]; `pickers`, on a winner's pick,
// the players choosing the options; `result` what was decided and which competitions it made.
export const clanPolls = pgTable('clan_polls', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull().default('staff'), // 'staff' | 'winners_pick'
  status: text('status').notNull().default('open'), // 'picking' | 'open' | 'closed' | 'tied' | 'done' | 'cancelled'
  question: text('question').notNull(),
  options: text('options').notNull().default('[]'),
  multi: boolean('multi').notNull().default(false),
  closesAt: text('closes_at'),
  channelId: text('channel_id'),
  messageId: text('message_id'),
  // The Discord message is Anvil's own, with vote buttons; false: Discord's native poll.
  discordButtons: boolean('discord_buttons').notNull().default(false),
  resultMode: text('result_mode').notNull().default('winner'), // 'winner' | 'series'
  topN: integer('top_n').notNull().default(1),
  make: text('make').notNull().default('auto'), // 'auto' | 'ask'
  startAt: text('start_at'),
  startDelayHours: integer('start_delay_hours').notNull().default(0),
  lengthDays: integer('length_days').notNull().default(7),
  templateCompetitionId: integer('template_competition_id').references(() => weeklyCompetitions.id, { onDelete: 'set null' }),
  rosterOnly: boolean('roster_only').notNull().default(true),
  // How what wins is set up (lib/clanPolls PollSetup, JSON). Null: copied from an earlier competition.
  setup: text('setup'),
  // Whether the result may copy prizes and entry fees: only when a treasurer or admin set it up.
  copyMoney: boolean('copy_money').notNull().default(false),
  sourceCompetitionId: integer('source_competition_id').references(() => weeklyCompetitions.id, { onDelete: 'set null' }),
  pickers: text('pickers'),
  pickBy: text('pick_by'),
  maxPicks: integer('max_picks').notNull().default(3),
  pollHours: integer('poll_hours').notNull().default(48),
  result: text('result'),
  createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(utcNow).notNull(),
  decidedAt: text('decided_at'),
}, (table) => [
  index('clan_polls_clan_status_idx').on(table.clanId, table.status),
  uniqueIndex('clan_polls_source_unique').on(table.sourceCompetitionId),
]);

// One row per person per option. voter_key is 'p:<playerId>' for anyone Anvil knows, else
// 'd:<discordId>'. Discord rows are re-read from the poll every tick; site rows are the member's own.
export const clanPollVotes = pgTable('clan_poll_votes', {
  id: serial('id').primaryKey(),
  pollId: integer('poll_id').notNull().references(() => clanPolls.id, { onDelete: 'cascade' }),
  voterKey: text('voter_key').notNull(),
  optionId: text('option_id').notNull(),
  source: text('source').notNull(), // 'site' | 'discord' | 'pick'
  // An unlinked Discord login matched by its server name to a clan character without a login (0420, lib/clanPollsDb).
  matchedPlayerId: integer('matched_player_id').references(() => players.id, { onDelete: 'set null' }),
  createdAt: text('created_at').default(utcNow).notNull(),
}, (table) => [uniqueIndex('clan_poll_votes_unique').on(table.pollId, table.voterKey, table.optionId, table.source)]);

// Rank-ups (lib/rankLadders, lib/rankLaddersDb). Per seat, small facts staff set or the review keeps:
//   tick:<reqId>        '1'  a staff check ticked
//   counter:<key>       '<n>' a clan counter
//   rank:<ladderId>     '<rankId>' the rank held on a Discord ladder
//   miss:<ladderId>     '<n>' reviews missed in a row on the keep rules
//   away                '<iso>' on leave until then: keep rules aren't checked
export const rankMarks = pgTable('rank_marks', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  seatId: integer('seat_id').notNull().references(() => clanMemberships.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  value: text('value').notNull(),
  updatedById: integer('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').default(utcNow).notNull(),
}, (table) => [uniqueIndex('rank_marks_unique').on(table.clanId, table.seatId, table.key)]);

// One review of one ladder, frozen when it ran: `entries` is JSON ReviewEntry[], and staff decisions
// are written into it. One per ladder per review time.
export const rankReviews = pgTable('rank_reviews', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  ladderId: text('ladder_id').notNull(),
  reviewAt: text('review_at').notNull(),
  entries: text('entries').notNull().default('[]'),
  createdAt: text('created_at').default(utcNow).notNull(),
}, (table) => [uniqueIndex('rank_reviews_unique').on(table.clanId, table.ladderId, table.reviewAt)]);

// Clan points (lib/clanPoints, lib/clanPointsDb): one row per award. `ref` makes an automatic award
// happen once (an event id, a week, a competition id); thanks use giver + week, staff a random id.
// Ranks count the rows inside the clan's window; the lifetime total is every row.
export const clanPoints = pgTable('clan_points', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  seatId: integer('seat_id').notNull().references(() => clanMemberships.id, { onDelete: 'cascade' }),
  source: text('source').notNull(),
  ref: text('ref').notNull(),
  points: integer('points').notNull(),
  giverSeatId: integer('giver_seat_id').references(() => clanMemberships.id, { onDelete: 'set null' }),
  giverUserId: integer('giver_user_id').references(() => users.id, { onDelete: 'set null' }),
  reason: text('reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('clan_points_once').on(t.clanId, t.seatId, t.source, t.ref),
  index('clan_points_clan_created_idx').on(t.clanId, t.createdAt),
  index('clan_points_seat_idx').on(t.seatId),
]);

// Splits (lib/clanPoints, lib/clanSplitsDb): a drop shared with the people who were there. 'open' is
// a plugin-posted drop waiting for its dropper to say who shared it (pruned after two weeks), 'split'
// has shares, 'skipped' the dropper said it wasn't a split. `value` is the whole drop in gp.
export const clanSplits = pgTable('clan_splits', {
  id: serial('id').primaryKey(),
  clanId: integer('clan_id').notNull().references(() => clans.id, { onDelete: 'cascade' }),
  seatId: integer('seat_id').notNull().references(() => clanMemberships.id, { onDelete: 'cascade' }),
  item: text('item').notNull(),
  itemId: integer('item_id'),
  value: bigint('value', { mode: 'number' }).notNull(),
  source: text('source').notNull(),
  status: text('status').notNull().default('open'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  splitAt: timestamp('split_at', { withTimezone: true }),
  // drizzle/0355 (lib/splitDropCheck). The Discord message the plugin's screenshot of the drop was
  // posted in, in the clan's own channel. Null: no picture.
  proofUrl: text('proof_url'),
  /** Null: counts once confirmed. 'waiting' (no picture, or a source the site couldn't check) | 'approved' | 'rejected'. */
  staffCheck: text('staff_check'),
  /** The moderator who approved or rejected it, and when. */
  staffBy: integer('staff_by').references(() => users.id, { onDelete: 'set null' }),
  staffAt: timestamp('staff_at', { withTimezone: true }),
}, (t) => [index('clan_splits_clan_status_idx').on(t.clanId, t.status), index('clan_splits_seat_idx').on(t.seatId)]);

// One person's share of a split; it counts once they confirm it.
export const clanSplitShares = pgTable('clan_split_shares', {
  id: serial('id').primaryKey(),
  splitId: integer('split_id').notNull().references(() => clanSplits.id, { onDelete: 'cascade' }),
  seatId: integer('seat_id').notNull().references(() => clanMemberships.id, { onDelete: 'cascade' }),
  share: bigint('share', { mode: 'number' }).notNull(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
}, (t) => [uniqueIndex('clan_split_shares_unique').on(t.splitId, t.seatId), index('clan_split_shares_seat_idx').on(t.seatId)]);

// drizzle/0363. One row per occurrence a plugin reported (POST /api/plugin/event or /moments): how the
// site sees that Anvil and Reel both reported the same pet, drop or death (lib/eventClaims). Kept a day.
export const pluginEventClaims = pgTable('plugin_event_claims', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  client: text('client').notNull(),
  kind: text('kind').notNull(),
  /** What it was about, normalised: an item id or name, a boss, a skill, a task (lib/eventClaimRules claimSubject). */
  subject: text('subject').notNull(),
  /** The reporting plugin's own key for it. */
  clientKey: text('client_key').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull(),
  /** The other plugin's later report of the same occurrence has been paired with this one. */
  matched: boolean('matched').notNull().default(false),
  /** This report repeats the other plugin's earlier one (that row's id): it is kept once, as that one. */
  dupOf: integer('dup_of'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('plugin_event_claims_lookup_idx').on(t.accountId, t.kind, t.subject, t.at)]);

/**
 * Following a streamer (lib/liveFollow): the follower hears when they go live (a Discord DM and the site's
 * Live now), and Reel's Live tab has a Following scope. `alerts` off keeps the follow without the alert;
 * `lastAlertAt` holds the cooldown (lib/liveFollowRules ALERT_COOLDOWN_MS).
 */
export const liveFollows = pgTable(
  'live_follows',
  {
    followerId: integer('follower_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    streamerId: integer('streamer_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    alerts: boolean('alerts').notNull().default(true),
    lastAlertAt: timestamp('last_alert_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.followerId, t.streamerId] }), index('live_follows_streamer_idx').on(t.streamerId)],
);
export type LiveFollow = typeof liveFollows.$inferSelect;

/**
 * A streamer's tools on their own platform (lib/streamTools): the OBS overlay key and layers, which
 * platforms' chats answer !stats / !board / !pb / !anvil, and the Twitch panel extension. One row a
 * person, made the first time they open "Your stream tools". `stats` is the small running tally of
 * the current Anvil live stream (kills and fight times from its game messages), folded in as batches
 * arrive and reset when a new stream starts; read back as of the stream's delay everywhere but the
 * overlay (lib/streamTools/rules statsAsOf).
 */
export const streamTools = pgTable('stream_tools', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  /** The overlay URL's secret (32 url-safe chars); null until made, replaced by "New link". */
  overlayKey: text('overlay_key'),
  /** { board, ticker, splits, drop }: which overlay layers draw. */
  layers: jsonb('layers').$type<Record<string, boolean>>().notNull().default({}),
  twitchBot: boolean('twitch_bot').notNull().default(false),
  kickBot: boolean('kick_bot').notNull().default(false),
  twitchPanel: boolean('twitch_panel').notNull().default(false),
  stats: jsonb('stats'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('stream_tools_overlay_key_unique').on(t.overlayKey)]);

/**
 * drizzle/0389. Views of watch pages (lib/contentViews, lib/contentViewRules): one row per viewer per
 * item per day, so a viewer counts once a day however often they come back. `kind` is 'clip' (clips.id),
 * 'recording' (replay_sessions.id) or 'live' (replay_streams.id). `viewer` is 'u<userId>' signed in, or
 * 'a' + a hash of the address and browser under a salt that changes every day (no address is stored,
 * and yesterday's hash can't be matched to today's). The owner viewing their own item is never written.
 */
export const contentViews = pgTable(
  'content_views',
  {
    kind: text('kind').notNull(),
    itemId: integer('item_id').notNull(),
    /** The UTC day, 'YYYY-MM-DD'. */
    day: text('day').notNull(),
    viewer: text('viewer').notNull(),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.itemId, t.day, t.viewer] }), index('content_views_day_idx').on(t.kind, t.day, t.itemId)],
);

/** drizzle/0389. Each item's views so far (rows of content_views ever written for it), kept beside them so a card reads one row. */
export const contentViewTotals = pgTable(
  'content_view_totals',
  {
    kind: text('kind').notNull(),
    itemId: integer('item_id').notNull(),
    views: integer('views').notNull().default(0),
    lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.itemId] })],
);

/**
 * drizzle/0412. A host's own prices for its gear budgets (lib/gearPrices): what an item counts for in
 * place of its market price, or of nothing when it has none. `event_id` null is the clan's list, else
 * one event's own, laid over it. Append only: each save is a new row, and a tile reads the newest one
 * from before it opened. Who saved it is in clan_audit_log.
 */
export const gearPriceLists = pgTable(
  'gear_price_lists',
  {
    id: serial('id').primaryKey(),
    clanId: integer('clan_id').notNull().references(() => hosts.id, { onDelete: 'cascade' }),
    eventId: integer('event_id').references(() => events.id, { onDelete: 'cascade' }),
    prices: jsonb('prices').$type<{ id: number; name: string; gp: number; ids: number[] }[]>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('gear_price_lists_clan_idx').on(t.clanId, t.eventId)],
);
