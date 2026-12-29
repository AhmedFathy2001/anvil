import type { Metadata } from 'next';
import { GuideShell, Section } from '../_components/GuideUI';
import { SectionBlocks } from '../_components/SectionBlocks';
import { localeChrome } from '../_components/LanguageBar';
import { getDict, guideHref } from '../_i18n';
import { guideMetadata } from '../_i18n/meta';
import { rt } from '../_i18n/rich';

// Admin → Manage members → Ranks & points, for whoever sets it up. The rules it describes live in
// lib/rankRules (what a rank gets), lib/rankLadders (how to earn it) and lib/clanPoints; the button names
// in components/ranks and components/PointsAdmin. Change one, change the words here.
//
// Section ids are also the Discord /setup outline (lib/discordGuides GUIDE_OUTLINES.rankspoints).
export const RANKS_SECTIONS = ['which', 'roles', 'order', 'rankups', 'review', 'points', 'faq'] as const;

export async function ranksPointsGuideMetadata(lang: string): Promise<Metadata> {
  const t = await getDict(lang);
  return guideMetadata(lang, 'ranks-points', t.ranksPoints.metaTitle, t.ranksPoints.metaDescription);
}

export default async function RanksPointsGuide({ lang }: { lang: string }) {
  const t = await getDict(lang);
  const s = t.ranksPoints;
  const { locale, languages, notice } = localeChrome(lang, 'ranks-points', t.common);
  const v = {
    staffGuide: guideHref(locale.code, 'staff-roles'),
    peopleGuide: guideHref(locale.code, 'people'),
    discordGuide: guideHref(locale.code, 'discord'),
  };
  const SECTIONS = RANKS_SECTIONS.map((id, i) => ({ id, n: i + 1, title: s[id].title }));

  return (
    <GuideShell
      eyebrow={s.eyebrow}
      title={s.title}
      sections={SECTIONS}
      minutes={5}
      locale={{ code: locale.code, dir: locale.dir }}
      labels={t.common}
      languages={languages}
      notice={notice}
      dek={rt(s.dek, v)}
      facts={s.facts}
      footnote={rt(s.footnote, v)}
    >
      <Section id="which" n={1} title={s.which.title} labels={t.common}>
        <SectionBlocks s={s.which} v={v} />
      </Section>
      <Section id="roles" n={2} title={s.roles.title} labels={t.common}>
        <SectionBlocks s={s.roles} v={v} />
      </Section>
      <Section id="order" n={3} title={s.order.title} labels={t.common}>
        <SectionBlocks s={s.order} v={v} />
      </Section>
      <Section id="rankups" n={4} title={s.rankups.title} labels={t.common}>
        <SectionBlocks s={s.rankups} v={v} />
      </Section>
      <Section id="review" n={5} title={s.review.title} labels={t.common}>
        <SectionBlocks s={s.review} v={v} />
      </Section>
      <Section id="points" n={6} title={s.points.title} labels={t.common}>
        <SectionBlocks s={s.points} v={v} />
      </Section>
      <Section id="faq" n={7} title={s.faq.title} labels={t.common}>
        <SectionBlocks s={s.faq} v={v} />
      </Section>
    </GuideShell>
  );
}
