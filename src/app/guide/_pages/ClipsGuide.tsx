import type { Metadata } from 'next';
import { GuideShell, Section } from '../_components/GuideUI';
import { SectionBlocks } from '../_components/SectionBlocks';
import { localeChrome } from '../_components/LanguageBar';
import { getDict, guideHref } from '../_i18n';
import { guideMetadata } from '../_i18n/meta';
import { rt } from '../_i18n/rich';
import { requireRecording } from '@/lib/recordingSwitch';

// OBS clips (lib/clipRules, lib/clipFit, the plugin's ObsClips): OBS setup, more than one client with
// Source Record, installing Source Record per platform, and the plugin's own warnings.
//
// Section ids are also the Discord /setup outline (lib/discordGuides GUIDE_OUTLINES.clips), and
// `#install` is where the Clips settings send a player to install Source Record.
export const CLIPS_SECTIONS = ['what', 'obs', 'clients', 'install', 'trouble'] as const;

export async function clipsGuideMetadata(lang: string): Promise<Metadata> {
  const t = await getDict(lang);
  return guideMetadata(lang, 'clips', t.clips.metaTitle, t.clips.metaDescription);
}

export default async function ClipsGuide({ lang }: { lang: string }) {
  // Clips come from Anvil Reel, which isn't on the Plugin Hub until the recording module opens: a 404 till then.
  await requireRecording();
  const t = await getDict(lang);
  const g = t.clips;
  const { locale, languages, notice } = localeChrome(lang, 'clips', t.common);
  const v = { pluginGuide: guideHref(locale.code, 'plugin'), settingsGuide: guideHref(locale.code, 'settings') };

  const SECTIONS = CLIPS_SECTIONS.map((id, i) => ({ id, n: i + 1, title: g[id].title }));

  return (
    <GuideShell
      eyebrow={g.eyebrow}
      title={g.title}
      sections={SECTIONS}
      minutes={4}
      locale={{ code: locale.code, dir: locale.dir }}
      labels={t.common}
      languages={languages}
      notice={notice}
      dek={rt(g.dek, v)}
      facts={g.facts}
      footnote={rt(g.footnote, v)}
    >
      <Section id="what" n={1} title={g.what.title} labels={t.common}>
        <SectionBlocks s={g.what} v={v} />
      </Section>

      <Section id="obs" n={2} title={g.obs.title} labels={t.common}>
        <SectionBlocks s={g.obs} v={v} />
      </Section>

      <Section id="clients" n={3} title={g.clients.title} labels={t.common}>
        <SectionBlocks s={g.clients} v={v} />
      </Section>

      <Section id="install" n={4} title={g.install.title} labels={t.common}>
        <SectionBlocks s={g.install} v={v} />
      </Section>

      <Section id="trouble" n={5} title={g.trouble.title} labels={t.common}>
        <SectionBlocks s={g.trouble} v={v} />
      </Section>
    </GuideShell>
  );
}
