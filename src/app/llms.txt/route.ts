import { agentListingGuide } from '@/lib/agentListingGuide';
import { ANVIL_DEFINITION, BINGO_GENERATOR, BINGO_GENERATOR_FAQ, CLANS_FAQ, FEATURE_PAGES, GENERAL_FAQ, WEEKLY_FAQ } from '@/lib/answers';
import { recordingOn } from '@/lib/recordingSwitch';
import { absoluteUrl } from '@/lib/seo';

/**
 * /llms.txt — the site described for language models, in the format llmstxt.org proposes: a title,
 * a one-paragraph summary, then links worth reading. Built from lib/answers, so it can never say
 * something the pages don't.
 *
 * Request-time, like robots.txt: the URLs name the apex this deployment answers on.
 */
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  // The clips guide is Anvil Reel's: left out while the recording module is off (lib/recordingSwitch).
  const recording = await recordingOn(null);
  const lines = [
    '# Anvil',
    '',
    `> ${ANVIL_DEFINITION}`,
    '',
    'Anvil is also known as "Anvil OSRS". The RuneLite plugin is listed on the RuneLite Plugin Hub as "Anvil".',
    '',
    '## Free tools',
    `- [${BINGO_GENERATOR.h1}](${absoluteUrl(BINGO_GENERATOR.path)}): ${BINGO_GENERATOR.summary}`,
    '',
    '## Features',
    ...FEATURE_PAGES.map((p) => `- [${p.h1}](${absoluteUrl(`/features/${p.slug}`)}): ${p.summary}`),
    '',
    '## Guides',
    `- [Plugin setup](${absoluteUrl('/guide/plugin')}): installing the RuneLite plugin and linking an account`,
    `- [Admin guide](${absoluteUrl('/guide/admin')}): setting up a clan and running its first event`,
    `- [Event formats](${absoluteUrl('/guide/formats')}): every format and how it scores`,
    `- [Clan vs clan](${absoluteUrl('/guide/clan-vs-clan')}): hosting a visiting clan`,
    `- [Drop odds, luck and records](${absoluteUrl('/guide/luck-and-records')}): what drop odds mean, luck, and best day/week/month/year records`,
    ...(recording
      ? [`- [Clips with OBS](${absoluteUrl('/guide/clips')}): OBS replay buffer clips, more than one client with Source Record, and installing Source Record on Windows, macOS and Linux`]
      : []),
    `- [Team competitions](${absoluteUrl('/guide/team-competitions')}): skill and boss competitions as teams or clan vs clan`,
    `- [Discord](${absoluteUrl('/guide/discord')}): the bot, channels and slash commands`,
    '',
    ...agentListingGuide(absoluteUrl),
    '## FAQ',
    ...[...GENERAL_FAQ, ...WEEKLY_FAQ, ...CLANS_FAQ, ...BINGO_GENERATOR_FAQ].flatMap((f) => [`### ${f.q}`, f.a, '']),
    '## Optional',
    `- [Pricing](${absoluteUrl('/pricing')})`,
    `- [List my clan](${absoluteUrl('/clans/list')})`,
    `- [Clan directory](${absoluteUrl('/clans')})`,
    `- [Clan leaderboard](${absoluteUrl('/leaderboard')})`,
  ];
  return new Response(lines.join('\n') + '\n', {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
}
