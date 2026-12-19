'use client';

import { useEffect, useState } from 'react';

import BingoBoard from '@/components/BingoBoard';
import { itemIconUrl } from '@/lib/tileIcons';

/**
 * The product, doing the one thing worth promising.
 *
 * THE BOARD IS THE REAL COMPONENT. `BingoBoard` takes plain props — tiles, completions, teams — and
 * touches no database, so the landing renders the same thing a member sees, with fixture data. A
 * hand-drawn facsimile would look right today and drift the first time a tile gains a state nobody
 * remembered to mirror here.
 *
 * A FEW FORMATS, not one (the full list of twelve is FormatList, below the fold). Bingo opens because everyone recognises it, but leading with it alone sold
 * a quarter of the product: Anvil runs every format in EVENT_MODES, and the ones beside bingo are what make it a
 * platform rather than a bingo site. Each panel is the format's own shape — a board, a task list, a
 * track, a table — because "we also do X" as a bullet point convinces nobody.
 */

const TEAMS = [{ id: 1, name: 'Team Molten', color: '#d4a017' }];

// REAL ITEM IDS, so the board pulls the same sprites the plugin renders in game — `itemIconUrl`
// points at RuneLite's static export of the game cache, which is what every real board uses. Each id
// was looked up in src/data/clog.json and then fetched, because a broken image on the front page is
// worse than no image at all.
const TILES = (
  [
    ['Dragon warhammer', 13576], ['Nightmare staff', 24422], ['Zenyte shard', 19529],
    ['Voidwaker blade', 27684], ['Dexterous scroll', 21034],
    ['Pet snakeling', 12921], ['Twisted bow', 20997], ["Tumeken's shadow", 27277],
    ['Bandos tassets', 11834], ['Dragon pickaxe', 11920],
    ['Justiciar faceguard', 22326], ['Ranger boots', 2577], ["Inquisitor's mace", 24417],
    ['Venator shard', 27614], ['Occult necklace', 12002],
    ["Zulrah's scales", 12934], ['Abyssal whip', 4151], ["Elidinis' ward", 25985],
    ["Dizana's quiver", 28947], ['Araxyte fang', 29799],
    ['Ultor vestige', 28285], ['Virtus mask', 26241], ['Sunfire helm', 28933],
    ["Osmumten's fang", 26219], ['Enhanced seed', 25859],
  ] as [string, number][]
).map(([label, itemId], i) => ({
  id: i + 1,
  position: i,
  label,
  icon: itemIconUrl(itemId),
  tileType: 'drop',
  points: 10,
}));

// Nine done, scattered rather than in a line — a board mid-event, not a solved one.
// The last one is the twisted bow, the drop the note under the board names.
const DONE = [1, 3, 5, 10, 11, 13, 17, 19, 7];
const COMPLETIONS = DONE.map((tileId) => ({ teamId: 1, tileId }));
/** Ticked before the page has done anything: the server's board is already mid-event. */
const DONE_AT_START = 5;

const LEAGUES = [
  { task: 'Complete a Chambers of Xeric raid', pts: 30, done: true },
  { task: 'Reach 90 Slayer', pts: 50, done: true },
  { task: 'Obtain any megarare', pts: 150, done: false },
  { task: 'Finish 20 Hard clues', pts: 40, done: true },
  { task: 'Complete the Inferno', pts: 200, done: false },
  { task: '500 Zulrah kills', pts: 60, done: true },
  { task: 'Grandmaster combat achievement', pts: 80, done: false },
];

const WEEK = [
  { rsn: 'Denoverse', kc: 248, you: false },
  { rsn: 'Kpx Nisbro', kc: 201, you: false },
  { rsn: 'minjoll', kc: 177, you: false },
  { rsn: 'Drenvox mdps', kc: 61, you: true },
  { rsn: 'Sam Says', kc: 54, you: false },
];

// A battleship sea mid-event, as Red Fleet sees its own waters: rivals' shots that hit (and sank a
// ship), shots that missed, and the ships still afloat. 7 by 7, the size a 49-tile board plays at.
const SEA_N = 7;
const SEA: Record<number, 'hit' | 'miss' | 'ship' | 'sunk'> = {
  3: 'miss', 9: 'sunk', 10: 'sunk', 11: 'sunk', 16: 'miss', 22: 'ship', 29: 'ship', 36: 'hit', 41: 'miss',
  31: 'ship', 32: 'ship', 33: 'hit', 34: 'ship', 45: 'miss', 26: 'miss',
};

const REGIONS: { region: string; holder: string; best: string; you: boolean }[] = [
  { region: 'Morytania', holder: 'Team Molten', best: 'ToB in 17:42', you: true },
  { region: 'Kharidian Desert', holder: 'Team Quench', best: 'ToA 400 in 31:05', you: false },
  { region: 'Kandarin', holder: 'Team Molten', best: 'CoX in 21:10', you: true },
  { region: 'Wilderness', holder: 'Team Ember', best: '41 Callisto kills', you: false },
  { region: 'Fremennik', holder: 'Team Molten', best: 'Vorkath in 1:02', you: true },
  { region: 'Tirannwn', holder: 'Nobody yet', best: 'Zalcano, 9 left', you: false },
];

type Format = 'bingo' | 'battleship' | 'territory' | 'leagues' | 'week';

// Five, not all twelve: the ones whose own shape says the most. The rest are listed whole in the
// formats section below the fold (FormatList).
const FORMATS: { key: Format; label: string }[] = [
  { key: 'bingo', label: 'Bingo' },
  { key: 'battleship', label: 'Battleship' },
  { key: 'territory', label: 'Territory' },
  { key: 'leagues', label: 'Point Hunt' },
  { key: 'week', label: 'Boss week' },
];

export default function HeroShowcase() {
  const [format, setFormat] = useState<Format>('bingo');
  // THE ONE MOVING THING on the page: the last few tiles tick themselves off, then the note of the
  // drop that did it slides in. It plays once, and not at all for reduced motion.
  const [ticked, setTicked] = useState(DONE_AT_START);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setTicked(DONE.length);
      return;
    }
    const t = setInterval(() => setTicked((n) => (n >= DONE.length ? n : n + 1)), 650);
    return () => clearInterval(t);
  }, []);
  const landed = ticked >= DONE.length;

  return (
    <div className="rounded-2xl border border-card-border bg-brown-dark/70 p-3.5 shadow-[0_24px_70px_-35px_rgba(0,0,0,0.95)] sm:p-4">
      <div className="mb-3 flex flex-wrap gap-1">
        {FORMATS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFormat(f.key)}
            aria-current={format === f.key}
            className={`rounded-md border px-2.5 py-1.5 text-[12.5px] font-medium transition-colors ${
              format === f.key
                ? 'border-gold/30 bg-gold/[0.07] text-gold'
                : 'border-transparent text-text-muted hover:bg-brown-light hover:text-foreground'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/*
        EVERY PANEL SHARES ONE CELL, and the inactive ones are hidden rather than unmounted.
        Rendering only the active panel made the box as tall as whatever you had clicked — a 25-tile
        board, then four rows of text — so the tabs slid out from under the cursor and the headline
        beside them jumped on every click. The panels are different heights and always will be; the
        fix is to reserve the tallest, and a grid whose children all sit at row 1 / column 1 does
        that fluidly at any width, with nothing measured and no magic number to go stale.

        `invisible`, not `hidden`: visibility keeps the box in flow, which is the whole point.

        TRANSITIONS OFF while hidden. A tile's `transition-all` covers `visibility` too, so when the
        board was switched away its tiles inherited `hidden` over their own 200ms transition and sat
        on top of the next panel until it ran out: a flash of the old board on every switch.
      */}
      <div className="grid [&>*]:col-start-1 [&>*]:row-start-1">
        {FORMATS.map((f) => (
          <div
            key={f.key}
            aria-hidden={format !== f.key}
            className={format === f.key ? '' : 'invisible [&_*]:!transition-none'}
          >
            {f.key === 'bingo' && (
              <>
                <Head title="Summer Bingo, Team Molten" meta={`${ticked} / 25`} />
                {/* boardSize is N, the grid's EDGE — not the tile count. Passing 25 laid the board
                    out as one 25-wide strip with its own scrollbar. */}
                <BingoBoard tiles={TILES} boardSize={5} completions={COMPLETIONS.slice(0, ticked)} teams={TEAMS} activeTeamId={1} />
                <div
                  className={`mt-3 flex items-center gap-2.5 rounded-lg border border-card-border bg-card-bg px-3 py-2 transition-all duration-500 motion-reduce:transition-none ${
                    landed ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={itemIconUrl(20997)} alt="" className="h-7 w-7 object-contain [image-rendering:pixelated]" />
                  <span className="min-w-0 text-[13px]">
                    <b className="font-semibold">Drenvox</b> got a Twisted bow. Tile done, 10 points to Team Molten.
                  </span>
                  <span className="ml-auto shrink-0 text-[11.5px] text-text-dim">just now</span>
                </div>
                <Foot>Every one of those was sent in by the plugin, which takes the screenshot itself.</Foot>
              </>
            )}

            {f.key === 'leagues' && (
              <>
                <Head title="Summer Hunt, 40 tasks" meta="610 pts" />
                <div className="flex flex-col gap-1 px-0.5 pt-0.5">
                  {LEAGUES.map((t) => (
                    <Row key={t.task} tone={t.done ? 'done' : 'idle'} label={t.task} value={String(t.pts)} />
                  ))}
                </div>
                <Foot>Any number of tasks, each worth exactly what you say it is.</Foot>
              </>
            )}

            {f.key === 'battleship' && (
              <>
                <Head title="Battleship, Red Fleet's waters" meta="3 of 4 afloat" />
                <div
                  className="mx-auto grid w-full max-w-[420px] gap-1 rounded-lg border border-[#1d4d6e] bg-[#0b2a40] p-1.5"
                  style={{ gridTemplateColumns: `repeat(${SEA_N}, minmax(0, 1fr))` }}
                >
                  {Array.from({ length: SEA_N * SEA_N }, (_, i) => {
                    const k = SEA[i];
                    const cls =
                      k === 'sunk'
                        ? 'border-[#cf4a3e] bg-[#4a1713] text-[#ffb4aa]'
                        : k === 'hit'
                          ? 'border-[#cf4a3e] bg-[#6b1f1a] text-[#ffb4aa]'
                          : k === 'ship'
                            ? 'border-[#7d8a96] bg-[#3c4650]'
                            : 'border-[#1d4d6e] bg-[#0f3550] text-[#cfe3f2]';
                    return (
                      <span key={i} className={`grid aspect-square place-items-center rounded border text-[11px] font-bold ${cls}`}>
                        {k === 'hit' || k === 'sunk' ? '✕' : k === 'miss' ? '•' : ''}
                      </span>
                    );
                  })}
                </div>
                <Foot>Every team hides a fleet under the board. Finish a square your team called and it fires at every rival.</Foot>
              </>
            )}

            {f.key === 'territory' && (
              <>
                <Head title="Territory war, hour 31" meta="you hold 3 of 11" />
                <div className="flex flex-col gap-1 px-0.5 pt-0.5">
                  {REGIONS.map((r) => (
                    <Row key={r.region} tone={r.you ? 'done' : 'idle'} label={`${r.region}, ${r.holder}`} value={r.best} />
                  ))}
                </div>
                <Foot>Each region is one challenge. Beat the best result to take it, and every region held scores each hour.</Foot>
              </>
            )}

            {f.key === 'week' && (
              <>
                <Head title="BOTW, Phosani's Nightmare" meta="ends Sun" />
                <div className="flex flex-col gap-0.5 px-0.5 pt-0.5">
                  {WEEK.map((r, i) => (
                    <div
                      key={r.rsn}
                      className={`flex items-center gap-3 rounded-md px-2.5 py-[7px] text-[12.5px] ${
                        r.you ? 'bg-gold/[0.08] text-gold' : ''
                      }`}
                    >
                      <span
                        className={`w-3.5 text-right font-mono text-[11px] tabular-nums ${
                          r.you || i === 0 ? 'text-gold' : 'text-text-dim'
                        }`}
                      >
                        {i + 1}
                      </span>
                      <span className="truncate">
                        {r.rsn}
                        {r.you && ', you'}
                      </span>
                      <span
                        className={`ml-auto font-mono text-xs tabular-nums ${r.you ? 'text-gold' : 'text-text-muted'}`}
                      >
                        {r.kc}
                      </span>
                    </div>
                  ))}
                </div>
                <Foot>
                  Skill, boss, or pure efficiency (hours played / hours bossed). Baselines taken Monday, nobody entered
                  anything.
                </Foot>
              </>
            )}

          </div>
        ))}
      </div>
    </div>
  );
}

/** One line of a task list — the shape leagues and ladder share. */
function Row({
  tone,
  label,
  note,
  value,
}: {
  tone: 'done' | 'hot' | 'idle';
  label: string;
  note?: string;
  value: string;
}) {
  const cls =
    tone === 'done'
      ? 'border-accent-green/35 bg-tile-completed text-accent-green-light'
      : tone === 'hot'
        ? 'border-gold bg-tile-bg text-gold-light shadow-[0_0_14px_rgba(224,170,30,0.14)]'
        : 'border-tile-border bg-tile-bg text-text-muted';
  return (
    <div className={`flex items-center gap-2.5 rounded-md border px-3 py-2 text-[12.5px] ${cls}`}>
      <span className="min-w-0 truncate">
        {label}
        {note && <span className="text-text-dim">, {note}</span>}
      </span>
      <b className="ml-auto font-mono text-xs font-medium tabular-nums opacity-80">{value}</b>
    </div>
  );
}

function Head({ title, meta }: { title: string; meta: string }) {
  return (
    <div className="flex items-center gap-2.5 px-1 pb-3">
      <span className="grid h-[17px] w-[17px] place-items-center rounded bg-gold-dark font-mono text-[9px] font-semibold text-brown-dark">
        AF
      </span>
      <span className="min-w-0 truncate text-[13.5px] font-medium">{title}</span>
      <span className="ml-auto shrink-0 text-[12px] text-text-dim">{meta}</span>
    </div>
  );
}

function Foot({ children }: { children: React.ReactNode }) {
  return <p className="px-1 pt-3.5 text-xs leading-relaxed text-text-dim">{children}</p>;
}
