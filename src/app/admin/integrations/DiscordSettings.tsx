'use client';

import TierSetting from '@/components/TierSetting';
import { CA_TIERS, DIARY_TIERS, QUEST_TIERS } from '@/lib/notifyPrefs';
import { useState, type ReactNode } from 'react';

import FoldSection from '@/components/FoldSection';
import ToggleSetting from '@/components/ToggleSetting';
import GuideLink from '@/components/GuideLink';
import type { BroadcastChannel } from '@/lib/discord-broadcast';
import WebhooksPanel from './WebhooksPanel';
import DiscordFeedsPanel from './DiscordFeedsPanel';
import EventPostDefaultsPanel from './EventPostDefaultsPanel';
import DiscordQuickSetup, { FeedRulesHint } from './DiscordQuickSetup';
import { invalidateSettings } from '@/lib/settingsClient';
import DiscordBotSettings from '@/components/DiscordBotSettings';
import BotIdentitySettings from '@/components/BotIdentitySettings';
import DiscordLanguageSetting from '@/components/DiscordLanguageSetting';
import DiscordWidgetSettings from '@/components/DiscordWidgetSettings';
import DiscordRoleSyncSettings from '@/components/DiscordRoleSyncSettings';
import DiscordAssignedRoles from '@/components/DiscordAssignedRoles';
import DiscordTeamChannelSettings from '@/components/DiscordTeamChannelSettings';
import AlwaysNotifyItems from '@/components/AlwaysNotifyItems';
import KillCountToggle from '@/components/KillCountToggle';
import DropModeToggle from '@/components/DropModeToggle';
import ClanKindDefaults from '@/components/ClanKindDefaults';
import LineListSetting from '@/components/LineListSetting';
import LevelMilestonesSetting from '@/components/LevelMilestonesSetting';
import PlainSetting from '@/components/PlainSetting';
import RoleSetting from '@/components/RoleSetting';
import DiscordCommandToggles from '@/components/DiscordCommandToggles';
import ClanLink from '@/components/ClanLink';
import RolePanelsPanel from '@/components/RolePanelsPanel';
import EarnedRolesPanel from '@/components/EarnedRolesPanel';
import NickKeepAdmin from '@/components/NickKeepAdmin';
import { creatorHidesDiscordSection } from '@/lib/creatorSpaces';

function Field({ title, children, aside }: { title: string; children?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="font-medium">{title}</p>
        {children && <p className="text-sm text-text-muted mt-0.5">{children}</p>}
      </div>
      {aside}
    </div>
  );
}

function Divider() {
  return <div className="border-t border-[#2a221b]" />;
}


/**
 * Admin → Discord: everything Anvil does in the clan's server, on one page, each part folded to a
 * line. It replaces "Advanced settings", whose six tabs mixed Discord with fees and board rules —
 * those now live on Rules & scoring.
 */
export default function DiscordSettings({
  channels,
  botEnabled,
  funMessagesOn,
  clanHallOn,
  siteUrl,
  creator = false,
  notLinkedForRoles = 0,
  unconfirmedLinks = 0,
}: {
  channels: BroadcastChannel[];
  botEnabled: boolean;
  funMessagesOn: boolean;
  clanHallOn: boolean;
  siteUrl: string;
  /**
   * A creator space (lib/creatorSpaces): no members-vs-guests settings, no role or nickname sync,
   * commands or Clan Hall card, and no clan-only feeds.
   */
  creator?: boolean;
  /** Current members role sync cannot reach by Discord id (lib/discord-roles countRosterSeatsNotLinked). */
  notLinkedForRoles?: number;
  /** How many of them carry a stored Discord link of unknown source (lib/discord-roles rosterLinkCounts). */
  unconfirmedLinks?: number;
}) {
  // Bumped after quick setup rewrites the routing, so the by-hand fields remount and re-read it.
  const [panelKey, setPanelKey] = useState(0);

  return (
    <div className="space-y-3.5">
      {/* What this page is for, before any switch: most clans need only the first line. */}
      <section className="rounded-xl border border-card-border bg-card-bg p-5">
        <h2 className="display text-lg font-semibold">What Anvil does in your Discord</h2>
        <ol className="mt-3 space-y-2 text-sm text-text-muted">
          <li>
            <b className="text-foreground">Posts for you.</b> Events, drops, level-ups and results land in the channels you pick. This is
            the part most {creator ? 'spaces' : 'clans'} want, and the only one you need.
          </li>
          {!creator && (
            <li>
              <b className="text-foreground">Keeps roles and names in step</b> with your clan ranks, if you switch it on.
            </li>
          )}
          <li>
            <b className="text-foreground">Gives members commands</b> like /bingo, and a private channel for each team during an event.
          </li>
        </ol>
        <p className="mt-3 text-sm">
          {botEnabled ? (
            <>
              <span className="text-gold">✓</span> The bot is in your server.{' '}
              <a href="#discord-connection" className="text-text-muted hover:text-gold">
                Its name, language and invite
              </a>
            </>
          ) : (
            <span className="text-text-muted">First, connect your server below.</span>
          )}
        </p>
      </section>

      {botEnabled ? null : (
        <section className="border border-card-border rounded-xl p-5 bg-card-bg space-y-4">
          <h2 className="display text-lg font-semibold">Connect your bot</h2>
          <p className="text-sm text-text-muted">
            Once your server is connected, Anvil sets up the channels and posts for you. Can&rsquo;t add a
            bot? See <strong className="text-foreground">Post without a bot</strong> at the bottom of this page.
          </p>
          <DiscordBotSettings />
        </section>
      )}

      {botEnabled && (
        <DiscordQuickSetup
          channels={channels}
          siteUrl={siteUrl}
          feedRulesHint={!creator}
          modes={!creator}
          onRoutingChanged={() => {
            invalidateSettings();
            setPanelKey((k) => k + 1);
          }}
        />
      )}

      {/* Nothing below the connect step does anything until a server is connected, and showing 43
          switches that post nowhere read as a page that was already set up. One line says what is
          coming; "Post without a bot" stays, as the way in for a server that cannot take the bot. */}
      {!botEnabled && (
        <>
          <p className="rounded-xl border border-card-border bg-card-bg px-5 py-4 text-sm text-text-muted">
            After you connect a server you choose which posts go to which channel, who gets pinged, how Discord roles and
            nicknames follow the {creator ? 'space' : 'clan'}, and which commands are on.
          </p>
          <FoldSection
            id="discord-by-hand"
            sprite="clue"
            title="Post without a bot"
            summary="Can’t add the bot? Paste a channel’s link from Discord instead."
          >
            <WebhooksPanel key={panelKey} channels={channels} botEnabled={botEnabled} creator={creator} />
          </FoldSection>
        </>
      )}

      {botEnabled && (
      <>
      <FoldSection
        id="discord-feeds"
        sprite="clue"
        title="What goes where"
        summary="Every kind of post: on or off, and which channel it lands in."
        defaultOpen
      >
        <DiscordFeedsPanel
          key={panelKey}
          creator={creator}
          filters={{
            milestones: <ClanKindDefaults />,
            ca: (
              <TierSetting
                settingKey="ca_default_tier"
                label="Default: post combat tasks from this tier"
                helpText="The default for your members: combat tasks at or above this tier post, plus tier clears. Members follow it, and can only pick a stricter tier (or Off) for themselves. Left on Anvil's default, members choose freely."
                options={[{ value: '', label: 'Anvil default (Master)' }, ...CA_TIERS.map((t) => ({ value: t as string, label: `${t.charAt(0)}${t.slice(1).toLowerCase()} and up` })), { value: 'OFF', label: 'Off' }]}
              />
            ),
            quests: (
              <TierSetting
                settingKey="quest_default_tier"
                label="Default: post quests from this difficulty"
                helpText="The default for your members: quests at or above this difficulty post. Members follow it, and can only pick a stricter one (or Off) for themselves. Left on Anvil's default, members choose freely."
                options={[{ value: '', label: 'Anvil default (Master)' }, { value: 'ALL', label: 'Every quest' }, ...QUEST_TIERS.filter((t) => t !== 'ALL').map((t) => ({ value: t as string, label: `${t.charAt(0)}${t.slice(1).toLowerCase()} and up` })), { value: 'OFF', label: 'Off' }]}
              />
            ),
            diaries: (
              <TierSetting
                settingKey="diary_default_tier"
                label="Default: post diary completions from this tier"
                helpText="The default for your members: diary completions at or above this tier post. Members follow it, and can only pick a stricter tier for themselves. Left on Anvil's default, members choose freely."
                options={[{ value: '', label: 'Anvil default (every tier)' }, ...DIARY_TIERS.filter((t) => t !== 'EASY').map((t) => ({ value: t as string, label: `${t.charAt(0)}${t.slice(1).toLowerCase()} and up` }))]}
              />
            ),
            drops: (
              <>
                <PlainSetting
                  settingKey="drop_default_value"
                  label="Default minimum drop value (gp)"
                  placeholder="1000000"
                  helpText="The default for your members: drops worth at least this post. Each member can set their own number in /settings; until they do, they follow this one. Blank = Anvil's default, 1,000,000."
                />
                <PlainSetting
                  settingKey="drop_default_rarity"
                  label="Default: post drops rarer than 1 in…"
                  placeholder="1000"
                  helpText="The default for your members, on rarity alone. Members can override it for themselves. Blank = Anvil's default, 1 in 1,000. Any number works: 1 in 128 posts a lot more, 1 in 1 posts every drop."
                />
                <DropModeToggle />
                <PlainSetting
                  settingKey="drop_big_value"
                  label="Or post drops worth at least (gp), whatever their rarity"
                  placeholder="off"
                  helpText="A second rule, for when drops need the value AND the rarity above: a drop worth this much posts on value alone, so a 15m Venator shard posts even under a 1 in 128 rule it doesn't meet. Blank = off. Your members follow it unless they set their own."
                />
                <PlainSetting
                  settingKey="drop_rarity_floor"
                  label="Hard floor: never post drops more common than 1 in… (optional)"
                  placeholder="none"
                  helpText="Optional. A limit for your clan's own channels that a member's own number can't loosen, to keep spam out. Blank = no hard floor; members can go as loose as 1 in 1,000."
                />
                <Field title="Always post these items">Items that post whatever their value or rarity. Starts with Anvil’s defaults; add or remove any.</Field>
                <AlwaysNotifyItems />
                <KillCountToggle />
                <LineListSetting
                  settingKey="guaranteed_drops"
                  label="Drops that are guaranteed"
                  helpText="Items a source always hands over, so the post skips the lucky-drop line. Most are already known from the wiki; add the rest here. One per line: an item, or `item | source, source`."
                  placeholder={'One per line, e.g.\nMenaphite ornament kit | Tombs of Amascut'}
                />
                {funMessagesOn && (
                  <LineListSetting
                    settingKey="spoon_taunts"
                    label="Lucky-drop reaction lines"
                    helpText="Added to a rare or valuable drop post when “Funny lines” is on. One per line."
                    placeholder={'One per line, e.g.\nSPOONED.'}
                  />
                )}
              </>
            ),
            levels: (
              <>
                <Field title="Level milestones">
                  Which level-ups and XP milestones post. Members can turn their own posts down, never up.
                </Field>
                <LevelMilestonesSetting />
              </>
            ),
            ...(funMessagesOn
              ? {
                  deaths: (
                    <>
                      <LineListSetting
                        settingKey="fun_death_messages"
                        label="Death one-liners (1 in 100 chance)"
                        helpText="Replaces the whole death message on a rare roll. Use {name} for the player. One per line."
                        placeholder={'One per line, e.g.\n{name} got sent to Lumbridge.'}
                      />
                      <LineListSetting
                        settingKey="death_taunts"
                        label="Death reaction lines"
                        helpText="Added to every death post when a member has “Funny lines” on in the plugin. One per line."
                        placeholder={'One per line, e.g.\nSit.\nSkill issue.'}
                      />
                    </>
                  ),
                }
              : {}),
          }}
        />
        {!creator && <FeedRulesHint />}
      </FoldSection>

      <div className="pt-6">
        <h2 className="display text-lg font-semibold">Extras</h2>
        <p className="text-sm text-text-muted">All optional. Open one when you need it.</p>
      </div>

      <FoldSection
        id="discord-event-posts"
        sprite="casket"
        title="Event posts"
        summary="Which event posts go out by default, who they ping, and the player role and cleanup timing."
      >
        <EventPostDefaultsPanel />
      </FoldSection>

      {/* SOTW / BOTW / item hunts: the posts between the start and the results (lib/weeklyDaily). A creator space has no weeklies. */}
      {!creator && (
        <FoldSection
          id="discord-competition-posts"
          sprite="casket"
          title="Competition posts"
          summary="SOTW, BOTW and item hunts: the daily update, the halfway standings and each hunt drop."
        >
          <p className="mb-3 text-sm text-text-muted">
            A competition always posts when it starts and when it ends. These are the posts in between. They go to your SOTW / BOTW channel, or the main
            one when you have not set that.
          </p>
          <div className="space-y-3">
            <ToggleSetting
              settingKey="weekly_post_daily"
              label="Daily update"
              helpText="Once a day while a competition runs: who had the biggest day, the top five with what each gained that day, and who climbed. A day when nobody gained anything posts nothing."
              defaultOn
            />
            <ToggleSetting settingKey="weekly_post_halfway" label="Halfway standings" helpText="One post at the halfway point with the standings so far." defaultOn />
            <ToggleSetting
              settingKey="weekly_post_hunt_drops"
              label="Each item hunt drop"
              helpText="A post the moment a drop counts in an item hunt: who got what, from where, at what kill count, and where it puts them. A drop from the plugin gets its screenshot added a few seconds later. Held and turned-down drops never post."
              defaultOn
            />
          </div>
        </FoldSection>
      )}

      {/* A creator space has no roster to sync roles or nicknames from: it keeps the ping role only. */}
      <FoldSection
        id="discord-roles"
        sprite="bandos"
        title={creator ? 'Ping role' : 'Roles & nicknames'}
        summary={creator ? 'The role pinged when one of your events starts or finishes.' : 'Who gets pinged, and keeping Discord roles and names in step with the clan.'}
      >
        <div id="discord-ping-role" className="scroll-mt-24">
          <RoleSetting
            settingKey="discord_member_ping_role_id"
            label="Ping this role for big news"
            helpText="Pinged when an event starts or finishes. “No role” means no ping."
          />
        </div>
        {!creator && (
          <>
            <Divider />
            <div id="discord-role-sync" className="scroll-mt-24 space-y-6">
              <Field title="Match Discord to the clan" aside={<GuideLink href="/guide/discord#roles">How role sync works</GuideLink>}>
                Give linked members their rank and default roles, and optionally set nicknames to their in-game name.
              </Field>
              <DiscordRoleSyncSettings notLinked={notLinkedForRoles} unconfirmedLinks={unconfirmedLinks} />
              <NickKeepAdmin />
              <div>
                <p className="font-medium mb-1">Roles the sync gives out</p>
                <DiscordAssignedRoles />
              </div>
            </div>
            <Divider />
            <div id="discord-rank-rules" className="scroll-mt-24 space-y-6">
              <Field title="Rank rules">
                Discord roles and Anvil roles from in-game rank now live under{' '}
                <ClanLink href="/admin/people/ranks-points#rank-rules" className="text-gold hover:underline">
                  Manage members, Ranks &amp; points
                </ClanLink>
                . They run with the role sync above, so keep that on.
              </Field>
            </div>
          </>
        )}
      </FoldSection>

      <FoldSection id="discord-role-panels" sprite="emblem" title="Role panels" summary="Posts with buttons that let members pick their own roles: pings, region, account type.">
        <RolePanelsPanel />
      </FoldSection>

      <FoldSection id="discord-earned-roles" sprite="emblem" title="Earned roles" summary="Roles Anvil gives by itself: account type, verified, supporter, streak, event winner.">
        <EarnedRolesPanel />
      </FoldSection>

      <FoldSection id="discord-team-channels" sprite="emblem" title="Team channels" summary="A private channel for each team during an event.">
        <p className="text-sm text-text-muted">
          Private voice and text channels per team, made from each event’s Teams page and removed when it ends.
        </p>
        <DiscordTeamChannelSettings />
      </FoldSection>

      {/* Not in a creator space (lib/creatorSpaces CREATOR_HIDDEN_DISCORD_SECTIONS): no public clan page, no clan commands. */}
      {clanHallOn && !(creator && creatorHidesDiscordSection('discord-clan-hall')) && (
        <FoldSection id="discord-clan-hall" sprite="petRock" title="Clan Hall card" summary="Shows who’s online in your Discord on your public clan page.">
          <DiscordWidgetSettings />
        </FoldSection>
      )}

      {!(creator && creatorHidesDiscordSection('discord-commands')) && (
        <FoldSection id="discord-commands" sprite="hammer" title="Commands" summary="Slash commands work by themselves. Switch off any your server doesn’t need.">
          <DiscordCommandToggles />
        </FoldSection>
      )}

      {/* Last on purpose: pasting channel links by hand is the fallback for a server that can't take
          the bot, not a step anyone should start with. */}
      <FoldSection
        id="discord-connection"
        sprite="discord"
        title="Bot name, language and invite"
        summary={botEnabled ? 'The bot is in your server. Its name, language and permissions.' : 'The bot’s name, language and invite link.'}
      >
        {botEnabled && (
          <>
            <p className="text-sm text-text-muted">
              {creator
                ? 'One bot connects your channels, checks Discord roles for your entry rules, and makes team channels.'
                : 'One bot connects your channels, syncs roles and nicknames, and makes team channels.'}{' '}
              Use the shared Anvil
              bot or bring your own; either way it has to be <strong className="text-foreground">invited to your server</strong>.
              The status below says whether it is, and the invite asks Discord for exactly the permissions it needs.
            </p>
            <DiscordBotSettings />
            <Divider />
          </>
        )}
        <BotIdentitySettings />
        <Divider />
        <DiscordLanguageSetting />
        <Divider />
        <PlainSetting
          settingKey="discord_invite_url"
          label="Discord invite link"
          placeholder="https://discord.gg/your-invite"
          helpText={`Shown as the Discord link in the top menu and on your ${creator ? 'space' : "clan's"} home page. Hidden when blank.`}
        />
      </FoldSection>

      <FoldSection
        id="discord-by-hand"
        sprite="clue"
        title="Post without a bot"
        summary={
          creator
            ? 'Can’t add the bot? Paste a channel’s link from Discord instead.'
            : 'Can’t add the bot? Paste a channel’s link from Discord instead. Also guests’ posts and the Leagues icon.'
        }
      >
        <WebhooksPanel key={panelKey} channels={channels} botEnabled={botEnabled} creator={creator} />
      </FoldSection>
      </>
      )}
    </div>
  );
}
