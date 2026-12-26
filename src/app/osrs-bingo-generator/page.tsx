import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import Faq from '@/components/landing/Faq';
import { BINGO_GENERATOR, BINGO_GENERATOR_FAQ } from '@/lib/answers';
import { dealBoard, DEFAULT_SETTINGS } from '@/lib/boardGen/board';
import { decodeBoard, encodeBoard, type SharedBoard } from '@/lib/boardGen/code';
import { boardName } from '@/lib/boardGen/kinds';
import { browserPool, publicPool } from '@/lib/boardGen/publicPool';
import { isApexHost } from '@/lib/clanContext';
import { breadcrumbLd, faqLd, JsonLd, webToolLd } from '@/lib/jsonLd';
import { PLANS } from '@/lib/plans';
import { socialMetadata } from '@/lib/seo';
import GeneratorClient from './GeneratorClient';

export const dynamic = 'force-dynamic';

type Search = Promise<{ b?: string | string[] }>;
const codeOf = (b: string | string[] | undefined) => (typeof b === 'string' ? b : null);

/** Every board has the same canonical address: a shared one is this page with a board on it, not a page of its own. */
export async function generateMetadata({ searchParams }: { searchParams: Search }): Promise<Metadata> {
  const shared = decodeBoard(codeOf((await searchParams).b), publicPool());
  if (!shared) return socialMetadata({ title: BINGO_GENERATOR.title, description: BINGO_GENERATOR.summary, canonical: BINGO_GENERATOR.path });
  return socialMetadata({
    title: `OSRS ${boardName(shared)} — Anvil`,
    description: `${shared.slots.filter((s) => s.kind === 'dealt').length} tiles for Old School RuneScape. Open it to change it, save it, or play it with your clan.`,
    canonical: BINGO_GENERATOR.path,
    image: `/api/og/bingo-board/${encodeBoard(shared)}/card`,
  });
}

/**
 * /osrs-bingo-generator: a fair bingo board for anybody, no account. Apex only.
 *
 * The first board is dealt here, so the page a crawler reads has real tiles on it. Making, sharing and
 * saving a board is free; what it sells is the same board being played on Anvil.
 */
export default async function BingoGeneratorPage({ searchParams }: { searchParams: Search }) {
  if (!isApexHost((await headers()).get('host'))) notFound();
  const pool = browserPool();
  const shared = decodeBoard(codeOf((await searchParams).b), pool);
  // eslint-disable-next-line react-hooks/purity -- a new board per visit is the point; the client is handed the same seed
  const seed = 1 + Math.floor(Math.random() * 2_000_000_000);
  const grid = { rows: 5, cols: 5 };
  const board: SharedBoard = shared ?? {
    kind: 'classic',
    grid,
    days: DEFAULT_SETTINGS.days,
    difficulty: DEFAULT_SETTINGS.difficulty,
    much: DEFAULT_SETTINGS.much,
    pace: DEFAULT_SETTINGS.pace,
    team: DEFAULT_SETTINGS.team,
    slots: dealBoard({
      slots: Array.from({ length: 25 }, () => ({ kind: 'empty' as const })),
      pool,
      settings: DEFAULT_SETTINGS,
      shape: 'grid',
      grid,
      seed,
    }),
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:py-14">
      <JsonLd data={webToolLd({ name: BINGO_GENERATOR.h1, description: BINGO_GENERATOR.summary, path: BINGO_GENERATOR.path })} />
      <JsonLd data={faqLd(BINGO_GENERATOR_FAQ)} />
      <JsonLd data={breadcrumbLd([{ name: 'Anvil', path: '/' }, { name: BINGO_GENERATOR.h1, path: BINGO_GENERATOR.path }])} />

      <header className="mb-7">
        <h1 className="display display-lg text-[clamp(1.9rem,4.5vw,2.75rem)] font-semibold [text-wrap:balance]">{BINGO_GENERATOR.h1}</h1>
        <p className="mt-2 max-w-[62ch] text-[16px] text-text-muted">
          {shared ? 'Somebody shared this board with you. Change it, save it, or play it.' : 'Pick a theme and get a fair Old School RuneScape board, ready to play. Tap a tile to change it. No account needed.'}
        </p>
      </header>

      {/* Keyed by the code: following another board's link starts from that board. */}
      <GeneratorClient key={shared ? encodeBoard(shared) : 'new'} pool={pool} board={board} seed={seed} freeMembers={PLANS.free.memberCap ?? 50} />

      <section className="mt-16">
        <h2 className="text-xl font-bold">Running this board for a week</h2>
        <div className="mt-4 overflow-x-auto rounded-xl border border-card-border">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-card-border">
                <th className="w-[18%] p-3 sm:p-4"><span className="sr-only">Job</span></th>
                <th className="w-[41%] p-3 font-semibold sm:p-4">By hand</th>
                <th className="bg-gold/[0.08] p-3 font-semibold sm:p-4">On Anvil</th>
              </tr>
            </thead>
            <tbody>
              {BY_HAND.map(([job, hand, anvil]) => (
                <tr key={job} className="border-b border-card-border-soft align-top last:border-0">
                  <th scope="row" className="p-3 font-normal text-text-muted sm:p-4">{job}</th>
                  <td className="p-3 sm:p-4">{hand}</td>
                  <td className="bg-gold/[0.08] p-3 sm:p-4">{anvil}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-sm text-text-muted">Just want the picture? Take it, it&rsquo;s yours.</p>
      </section>

      <div className="mt-14 grid gap-x-12 gap-y-9 md:grid-cols-2">
        {BINGO_GENERATOR.sections.map((s) => (
          <section key={s.heading}>
            <h2 className="text-lg font-bold">{s.heading}</h2>
            <p className="mt-2 max-w-[64ch] text-[15px] leading-relaxed text-text-muted">{s.body}</p>
          </section>
        ))}
      </div>

      <section className="mt-14">
        <h2 className="mb-4 text-xl font-bold">Questions about OSRS bingo</h2>
        <Faq items={BINGO_GENERATOR_FAQ} />
        <p className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <ClanLink href="/features/osrs-clan-bingo" className="text-gold hover:text-gold-light">How clan bingo works on Anvil</ClanLink>
          <ClanLink href="/guide/board" className="text-gold hover:text-gold-light">Board guide</ClanLink>
          <ClanLink href="/events" className="text-gold hover:text-gold-light">Events running now</ClanLink>
        </p>
      </section>
    </div>
  );
}

const BY_HAND = [
  ['Drops', 'Someone checks every screenshot', 'The RuneLite plugin sees the drop and ticks the tile'],
  ['Kills and XP', 'Write down start and end numbers for everyone', 'Read from the hiscores'],
  ['Teams', 'A sign-up form and a spreadsheet', 'Sign-ups, captains and a draft'],
  ['Score', 'Update the picture and post it again', 'Live for everyone, and posted to Discord'],
  ['On mobile', 'Screenshots for everything', 'Screenshots for drops. Kills and XP on the hiscores still count by themselves'],
];
