import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { db } from '@/db';
import { settings } from '@/db/schema';
import { and, eq } from 'drizzle-orm';
import { getOAuthMode } from '@/lib/discord-oauth';
import { getClanDisplayName } from '@/lib/pluginConfig';
import { currentClan } from '@/lib/clanContext';
import { Chat, Figure, GuideShell, Note, Rows, Section } from '../_components/GuideUI';
import { SectionBlocks } from '../_components/SectionBlocks';
import { localeChrome } from '../_components/LanguageBar';
import { getDict, guideHref } from '../_i18n';
import { guideMetadata } from '../_i18n/meta';
import { chat, items, legend, paragraphs, rows, rt } from '../_i18n/rich';
import PluginSetupValues from '../_components/PluginSetupValues';
import OpenFoldOnHash from '../_components/OpenFoldOnHash';
import { recordingOn } from '@/lib/recordingSwitch';

/**
 * Canonical origin for the `{origin}` placeholder in the guide copy (the plugin itself no longer has
 * a Site URL — it always talks to anvilosrs.com). Same resolution order as lib/request-origin (env
 * first — Host is attacker-controllable), with a Host fallback that's acceptable here because the
 * value is only ever *displayed*, never redirected to. Local dev has neither, so it degrades to the
 * placeholder.
 */
async function siteOrigin(): Promise<string> {
  const fromEnv = (u: string | undefined): string | null => {
    if (!u) return null;
    try {
      return new URL(u).origin;
    } catch {
      return null;
    }
  };
  const configured = fromEnv(process.env.APP_URL) || fromEnv(process.env.DISCORD_REDIRECT_URI);
  if (configured) return configured;
  const h = await headers();
  const host = h.get('host');
  return host ? `https://${host}` : 'https://your-clan.example.com';
}

export async function pluginGuideMetadata(lang: string): Promise<Metadata> {
  const t = await getDict(lang);
  return guideMetadata(lang, 'plugin', t.plugin.metaTitle, t.plugin.metaDescription);
}

export default async function PluginGuide({ lang }: { lang: string }) {
  const [t, recording] = await Promise.all([getDict(lang), recordingOn()]);
  const p = t.plugin;
  const { locale, languages, notice } = localeChrome(lang, 'plugin', t.common);

  const origin = await siteOrigin();
  const clan = await currentClan();
  const clanName = clan ? await getClanDisplayName(clan.id, 'this clan') : 'your clan';
  const inviteRow = clan
    ? await db.query.settings.findFirst({
        where: and(eq(settings.clanId, clan.id), eq(settings.key, 'discord_invite_url')),
      })
    : null;
  const discordInvite = inviteRow?.value?.trim() || null;

  // Which login this instance uses decides one paragraph in step 2: a managed instance authenticates
  // Discord through the shared Anvil login (a visible hop to another domain, worth explaining before
  // someone thinks it's a phishing redirect); a BYO-app instance never leaves this site. 'none' means
  // Discord login isn't configured at all, so the in-plugin sign-in can't work — token only.
  const oauthMode = getOAuthMode();
  // Federation was removed — clans live in one app now. The flag stays so the paragraphs
  // that mention it stop rendering without ripping the strings out of fifteen locales.
  const federationEnabled = false;

  const v = { origin, clanName, panelGuide: guideHref(locale.code, 'side-panel'), clipsGuide: guideHref(locale.code, 'clips') };

  const discordLink = discordInvite ? (
    <a href={discordInvite} target="_blank" rel="noopener noreferrer" className="text-gold hover:text-gold-light">
      {p.working.guestNote.discordWord}
    </a>
  ) : (
    p.working.guestNote.discordWord
  );

  const SECTIONS = [
    { id: 'install', n: 1, title: p.install.title },
    { id: 'connect', n: 2, title: p.connect.title },
    { id: 'accounts', n: 3, title: p.accounts.title },
    { id: 'working', n: 4, title: p.working.title },
    { id: 'bingo', n: 5, title: p.bingo.title },
    { id: 'notifications', n: 6, title: p.notifications.title },
    { id: 'screen', n: 7, title: p.screen.title },
    { id: 'sync', n: 8, title: p.sync.title },
    { id: 'trouble', n: 9, title: p.trouble.title },
    { id: 'limits', n: 10, title: p.limits.title },
  ];

  return (
    <GuideShell
      eyebrow={p.eyebrow}
      title={p.title}
      sections={SECTIONS}
      minutes={7}
      locale={{ code: locale.code, dir: locale.dir }}
      labels={t.common}
      languages={languages}
      notice={notice}
      dek={rt(p.dek, v)}
      facts={p.facts}
      footnote={rt(`${p.footnote} ${t.common.legalPrivacy}`, v)}
    >
      <OpenFoldOnHash />
      {/* ---------------------------------------------------------------- 1 */}
      <Section id="install" n={1} title={p.install.title} labels={t.common} collapsible defaultOpen>
        {paragraphs(p.install.body, v)}
        {/* Anvil Reel isn't on the Plugin Hub until the recording module opens (lib/recordingSwitch). */}
        {recording && paragraphs([p.install.reel], v)}
      </Section>

      {/* ---------------------------------------------------------------- 2 */}
      <Section id="connect" n={2} title={p.connect.title} labels={t.common} collapsible>
        <p className="text-text-muted">{rt(p.connect.intro, v)}</p>

        {oauthMode !== 'none' && (
          <>
            {/* Where the panel IS, before what is in it. "Open the side panel" assumes you already
                know which of twenty identical icons opens it, which is the step people get stuck on. */}
            <Figure
              src="/guide/plugin-panel-button.png"
              width={192}
              height={518}
              alt={p.connect.panelFigure.alt}
              caption={p.connect.panelFigure.caption}
              legend={legend(p.connect.panelFigure.legend, v)}
            />

            <Figure
              src="/guide/plugin-signin.png"
              width={538}
              height={545}
              alt={p.connect.signInFigure.alt}
              caption={p.connect.signInFigure.caption}
              legend={legend(p.connect.signInFigure.legend, v)}
            />

            <ol className="list-decimal pl-5 text-text-muted space-y-1.5 text-sm">
              {items(p.connect.easySteps, v)}
            </ol>

            <Figure
              src="/guide/site-link-device.png"
              width={555}
              height={425}
              alt={p.connect.linkFigure.alt}
              caption={p.connect.linkFigure.caption}
              legend={legend(p.connect.linkFigure.legend, v)}
            />

            {/* Where the browser actually goes to authenticate you. */}
            <Note tag={p.connect.directNote.tag}>{paragraphs(p.connect.directNote.body, v, '')}</Note>

            {federationEnabled && (
              <p className="text-sm text-text-muted">{rt(p.connect.federationAside, v)}</p>
            )}

            <p className="text-text-muted text-sm">{rt(p.connect.manualFallback, v)}</p>
          </>
        )}

        <Note tag={p.connect.goodToKnow.tag}>{paragraphs(p.connect.goodToKnow.body, v, '')}</Note>

        <Figure
          src="/guide/plugin-settings.png"
          width={242}
          height={476}
          alt=""
          caption={p.connect.goodToKnow.tag}
          legend={[]}
        />

        <h3 className="text-lg font-semibold pt-2">{p.connect.manualHeading}</h3>

        <p className="text-text-muted">{rt(p.connect.manualIntro, v)}</p>

        <PluginSetupValues tokenLabel={p.connect.tokenFigure.legend[0].label} />

        <Figure
          src="/guide/site-token.png"
          width={896}
          height={279}
          alt={p.connect.tokenFigure.alt}
          caption={p.connect.tokenFigure.caption}
          legend={legend(p.connect.tokenFigure.legend, v)}
        />

      </Section>

      {/* ---------------------------------------------------------------- 3 */}
      <Section id="accounts" n={3} title={p.accounts.title} labels={t.common} collapsible>
        {paragraphs(p.accounts.body, v)}

        <Figure
          src="/guide/site-accounts.png"
          width={835}
          height={480}
          alt={p.accounts.figure.alt}
          caption={p.accounts.figure.caption}
          legend={legend(p.accounts.figure.legend, v)}
        />

        <h3 className="text-lg font-semibold pt-2">{p.accounts.noPluginHeading}</h3>
        <p className="text-text-muted">{rt(p.accounts.noPluginIntro, v)}</p>
        <ul className="list-disc pl-5 text-text-muted space-y-1.5 text-sm">
          {items(p.accounts.noPluginOptions, v)}
        </ul>
        <p className="text-text-muted text-sm">{rt(p.accounts.signupNote, v)}</p>
      </Section>

      {/* ---------------------------------------------------------------- 4 */}
      <Section id="working" n={4} title={p.working.title} labels={t.common} collapsible>
        <p className="text-text-muted">{rt(p.working.intro, v)}</p>
        <Chat lines={chat(p.working.chat)} />
        <p className="text-text-muted">{rt(p.working.outro, v)}</p>
        <Note tag={p.working.guestNote.tag}>
          <p>{rt(p.working.guestNote.body, { ...v, discordLink })}</p>
        </Note>

        <h3 className="text-lg font-semibold pt-2">{p.working.panelHeading}</h3>
        {paragraphs(p.working.panelBody, v)}
        <Figure
          src="/guide/plugin-panel-tabs.png"
          width={745}
          height={530}
          alt={p.working.panelFigure.alt}
          caption={p.working.panelFigure.caption}
          legend={[]}
        />

        <h3 className="text-lg font-semibold pt-2">{p.working.lookupHeading}</h3>
        <p className="text-text-muted">{rt(p.working.lookupBody, v)}</p>
        <Figure
          src="/guide/plugin-lookup-menu.png"
          width={402}
          height={183}
          alt={p.working.lookupFigure.alt}
          caption={p.working.lookupFigure.caption}
          legend={[]}
        />
        <p className="text-text-muted text-sm">{rt(p.working.lookupSettingNote, v)}</p>
        <Figure
          src="/guide/plugin-settings-lookup.png"
          width={542}
          height={452}
          alt={p.working.lookupSettingFigure.alt}
          caption={p.working.lookupSettingFigure.caption}
          legend={legend(p.working.lookupSettingFigure.legend, v)}
        />
      </Section>

      {/* ---------------------------------------------------------------- 5 */}
      <Section id="bingo" n={5} title={p.bingo.title} labels={t.common} collapsible>
        <p className="text-text-muted">{rt(p.bingo.intro, v)}</p>
        <Figure
          src="/guide/plugin-bingo.png"
          width={542}
          height={442}
          alt={p.bingo.figure.alt}
          caption={p.bingo.figure.caption}
          legend={legend(p.bingo.figure.legend, v)}
        />

        <h3 className="text-foreground font-medium mt-6">{p.bingo.teamsHeading}</h3>
        <p className="text-text-muted">{rt(p.bingo.teamsBody, v)}</p>
        <Figure
          src="/guide/plugin-teams.png"
          width={493}
          height={480}
          alt={p.bingo.teamsFigure.alt}
          caption={p.bingo.teamsFigure.caption}
          legend={[]}
        />

        <h3 className="text-foreground font-medium mt-6">{p.bingo.startHeading}</h3>
        {paragraphs(p.bingo.startBody, v)}
      </Section>

      {/* ---------------------------------------------------------------- 6 */}
      <Section id="notifications" n={6} title={p.notifications.title} labels={t.common} collapsible>
        <p className="text-text-muted">{rt(p.notifications.intro, v)}</p>

        <Figure
          src="/guide/plugin-discord-posts.png"
          width={1103}
          height={498}
          alt={p.notifications.examplesFigure.alt}
          caption={p.notifications.examplesFigure.caption}
          legend={[]}
        />

        <Figure
          src="/guide/plugin-notify-drops.png"
          width={774}
          height={756}
          alt={p.notifications.dropsFigure.alt}
          caption={p.notifications.dropsFigure.caption}
          legend={legend(p.notifications.dropsFigure.legend, v)}
        />

        <Figure
          src="/guide/plugin-notify-ca.png"
          width={774}
          height={514}
          alt={p.notifications.caFigure.alt}
          caption={p.notifications.caFigure.caption}
          legend={legend(p.notifications.caFigure.legend, v)}
        />

        {recording && <p className="text-text-muted">{rt(p.notifications.clips, v)}</p>}
      </Section>

      {/* ---------------------------------------------------------------- 7, 8 */}
      {/* What the plugin draws and sends beyond the settings screenshots above (live plugin, origin/main). */}
      <Section id="screen" n={7} title={p.screen.title} labels={t.common} collapsible>
        <SectionBlocks s={p.screen} v={v} />
      </Section>

      <Section id="sync" n={8} title={p.sync.title} labels={t.common} collapsible>
        <SectionBlocks s={p.sync} v={v} />
      </Section>

      {/* ---------------------------------------------------------------- 9 */}
      <Section id="trouble" n={9} title={p.trouble.title} labels={t.common} collapsible>
        <p className="text-text-muted">{rt(p.trouble.intro, v)}</p>
        <Rows rows={rows(p.trouble.rows, v)} />

        <h3 className="text-lg font-semibold pt-2">{p.trouble.logHeading}</h3>
        <p className="text-text-muted">{rt(p.trouble.logBody, v)}</p>
        <Note tag={p.trouble.missingNote.tag}>
          <p>{rt(p.trouble.missingNote.body, v)}</p>
        </Note>
      </Section>

      {/* ---------------------------------------------------------------- 10 */}
      {/* Things the GAME doesn't report, so nothing can track them. A list meant to grow: add a row
          to `plugin.limits.rows` (every locale) as new ones turn up. */}
      <Section id="limits" n={10} title={p.limits.title} labels={t.common} collapsible>
        <p className="text-text-muted">{rt(p.limits.intro, v)}</p>
        <Rows rows={rows(p.limits.rows, v)} />
      </Section>
    </GuideShell>
  );
}
