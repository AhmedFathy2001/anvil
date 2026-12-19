import type { EventMode } from '@/lib/eventModes';
import { WORLD_MAP_URL, wikiImageUrl } from '@/lib/assetUrls';
import { itemIconUrl } from '@/lib/tileIcons';

/**
 * A small drawing of each format, in its own shape: a stamped grid for bingo, a sea for battleship,
 * a piece of the world map for territory, a road for the race. An earlier pass drew every format as
 * the same 6 by 4 grid of coloured squares, which told nobody anything; the shape IS the format.
 *
 * Real item sprites only (RuneLite's cache export via itemIconUrl), and fixture data — these are
 * pictures of a format, not of anybody's event. Server component, no client JS.
 */

const I = {
  tbow: itemIconUrl(20997), whip: itemIconUrl(4151), dwh: itemIconUrl(13576), zenyte: itemIconUrl(19529),
  tassets: itemIconUrl(11834), pick: itemIconUrl(11920), occult: itemIconUrl(12002), fang: itemIconUrl(26219),
  shadow: itemIconUrl(27277), snakeling: itemIconUrl(12921), virtus: itemIconUrl(26241), ultor: itemIconUrl(28285),
};
const SKULL = wikiImageUrl('Skull.png');

const TEAM = { gold: '#e0aa1e', blue: '#6f9fc8', red: '#c9665a', green: '#7fae6e' };

function Sprite({ src, className = '' }: { src: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" loading="lazy" className={`object-contain [image-rendering:pixelated] ${className}`} />;
}

function Cell({ done, children }: { done?: boolean; children?: React.ReactNode }) {
  return (
    <span
      className={`relative grid aspect-square place-items-center rounded-[5px] border ${
        done ? 'border-gold-dark bg-[#2a2414]' : 'border-[#2a221c] bg-card-bg'
      }`}
    >
      {children}
      {done && <span className="absolute bottom-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-gold" />}
    </span>
  );
}

function Rows({ rows }: { rows: { label: string; value: string; tone?: string; out?: boolean }[] }) {
  return (
    <div className="flex h-full flex-col justify-center gap-1">
      {rows.map((r) => (
        <div key={r.label} className={`flex items-center gap-2 text-[11px] ${r.out ? 'text-text-dim line-through' : ''}`}>
          {r.tone && <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: r.tone }} />}
          <span className="min-w-0 truncate">{r.label}</span>
          <span className="ml-auto shrink-0 tabular-nums text-text-muted">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export default function FormatPreview({ mode }: { mode: EventMode }) {
  return (
    <div aria-hidden className="h-[104px] overflow-hidden rounded-lg border border-[#2a221c] bg-background p-2">
      <Drawing mode={mode} />
    </div>
  );
}

function Drawing({ mode }: { mode: EventMode }) {
  switch (mode) {
    case 'classic': {
      const tiles = [I.tbow, I.whip, I.dwh, I.zenyte, I.tassets, I.pick, I.occult, I.fang, I.shadow, I.snakeling];
      const done = new Set([0, 2, 6, 7, 9]);
      return (
        <div className="mx-auto grid h-full w-fit grid-cols-5 gap-1">
          {tiles.map((t, i) => (
            <Cell key={i} done={done.has(i)}>
              <Sprite src={t} className={`h-[30px] w-[30px] ${done.has(i) ? '' : 'opacity-50'}`} />
            </Cell>
          ))}
        </div>
      );
    }
    case 'leagues':
      return (
        <Rows
          rows={[
            { label: 'Complete a Chambers raid', value: '30', tone: TEAM.gold },
            { label: 'Obtain any megarare', value: '150' },
            { label: 'Reach 90 Slayer', value: '50', tone: TEAM.gold },
            { label: 'Finish 20 hard clues', value: '40' },
          ]}
        />
      );
    case 'race': {
      // A road of tiles in order, with each team's marker where it has got to.
      const at: Record<number, string> = { 6: TEAM.gold, 4: TEAM.blue, 3: TEAM.red };
      return (
        <div className="flex h-full flex-col justify-center gap-2">
          <div className="flex items-center gap-1">
            {Array.from({ length: 9 }, (_, i) => (
              <span
                key={i}
                className={`relative grid h-[22px] flex-1 place-items-center rounded-[4px] border text-[9px] ${
                  i <= 6 ? 'border-gold-dark/60 bg-[#2a2414] text-gold' : 'border-[#2a221c] bg-card-bg text-text-dim'
                }`}
              >
                {i + 1}
                {at[i] && <span className="absolute -top-2 h-2.5 w-2.5 rounded-full border border-background" style={{ background: at[i] }} />}
              </span>
            ))}
          </div>
          <span className="text-[11px] text-text-muted">Team Molten on tile 7 of 30</span>
        </div>
      );
    }
    case 'showdown':
      // Tiles stay face down until their hour.
      return (
        <div className="flex h-full items-center gap-1.5">
          <span className="relative grid aspect-square flex-1 place-items-center rounded-[5px] border border-gold-dark bg-[#2a2414]">
            <Sprite src={I.ultor} className="h-[34px] w-[34px]" />
          </span>
          {['20:00', 'Sat', 'Sun'].map((t) => (
            <span key={t} className="grid aspect-square flex-1 place-items-center rounded-[5px] border border-dashed border-[#3a3028] bg-card-bg text-[10px] text-text-dim">
              {t}
            </span>
          ))}
        </div>
      );
    case 'luckydraw':
      // Hidden tiles, a few drawn live.
      return (
        <div className="mx-auto grid h-full w-fit grid-cols-5 gap-1">
          {Array.from({ length: 10 }, (_, i) => {
            const drawn = i === 3 ? I.virtus : i === 7 ? I.zenyte : null;
            return drawn ? (
              <Cell key={i}><Sprite src={drawn} className="h-[30px] w-[30px]" /></Cell>
            ) : (
              <span key={i} className="grid aspect-square place-items-center rounded-[5px] border border-[#2a221c] bg-card-bg text-[12px] text-text-dim">?</span>
            );
          })}
        </div>
      );
    case 'bounty':
      // One tile open at a time, first team to finish takes it.
      return (
        <div className="flex h-full items-center gap-3">
          <span className="grid h-[72px] w-[72px] shrink-0 place-items-center rounded-lg border border-gold-dark bg-[#2a2414]">
            <Sprite src={I.shadow} className="h-[44px] w-[44px]" />
          </span>
          <div className="min-w-0 text-[11px] leading-snug">
            <b className="block text-[12px] text-gold-light">Open now</b>
            <span className="text-text-muted">First team to get it takes 100 points</span>
          </div>
        </div>
      );
    case 'challenge':
      return (
        <div className="flex h-full items-center gap-2.5">
          <span className="grid h-[60px] w-[60px] shrink-0 place-items-center rounded-lg border border-[#2a221c] bg-card-bg">
            <Sprite src={I.fang} className="h-[36px] w-[36px]" />
          </span>
          <div className="min-w-0 flex-1">
            <Rows
              rows={[
                { label: 'Molten', value: '1:42', tone: TEAM.gold },
                { label: 'Quench', value: '1:55', tone: TEAM.blue },
                { label: 'Ember', value: '2:10', tone: TEAM.red },
              ]}
            />
          </div>
        </div>
      );
    case 'battleship': {
      const hit = new Set([8, 9, 10, 20]);
      const miss = new Set([2, 13, 17, 23, 26]);
      const ship = new Set([4, 11, 18]);
      return (
        <div className="mx-auto grid h-full w-fit grid-cols-7 gap-[3px] rounded-md border border-[#1d4d6e] bg-[#0b2a40] p-1">
          {Array.from({ length: 28 }, (_, i) => (
            <span
              key={i}
              className={`grid aspect-square w-[18px] place-items-center rounded-[3px] border text-[9px] font-bold ${
                hit.has(i)
                  ? 'border-[#cf4a3e] bg-[#5a1a16] text-[#ffb4aa]'
                  : ship.has(i)
                    ? 'border-[#7d8a96] bg-[#3c4650]'
                    : 'border-[#1d4d6e] bg-[#0f3550] text-[#9fc0d8]'
              }`}
            >
              {hit.has(i) ? '✕' : miss.has(i) ? '•' : ''}
            </span>
          ))}
        </div>
      );
    }
    case 'territory':
      // The real world map behind territory war, with who holds what.
      return (
        <div
          className="relative h-full overflow-hidden rounded-md bg-[length:420%] bg-[position:58%_38%]"
          style={{ backgroundImage: `url(${WORLD_MAP_URL})` }}
        >
          <div className="absolute inset-0 bg-background/35" />
          {[
            { n: 'Morytania', c: TEAM.gold, l: '62%', t: '22%' },
            { n: 'Kandarin', c: TEAM.blue, l: '8%', t: '48%' },
            { n: 'Desert', c: TEAM.red, l: '46%', t: '68%' },
          ].map((r) => (
            <span
              key={r.n}
              className="absolute rounded px-1.5 py-0.5 text-[10px] font-semibold text-background"
              style={{ left: r.l, top: r.t, background: r.c }}
            >
              {r.n}
            </span>
          ))}
        </div>
      );
    case 'elimination':
      return (
        <Rows
          rows={[
            { label: 'Molten', value: '412', tone: TEAM.gold },
            { label: 'Quench', value: '388', tone: TEAM.blue },
            { label: 'Ember', value: '301', tone: TEAM.green },
            { label: 'Cinder, out in round 2', value: '120', tone: TEAM.red, out: true },
          ]}
        />
      );
    case 'snakes':
      // A road with a shortcut up and a skull back.
      return (
        <div className="flex h-full flex-col justify-center gap-1.5">
          <div className="flex items-center gap-1">
            {Array.from({ length: 9 }, (_, i) => (
              <span
                key={i}
                className={`grid h-[24px] flex-1 place-items-center rounded-[4px] border ${
                  i === 2 ? 'border-gold-dark bg-[#2a2414] text-[11px] font-bold text-gold' : i === 6 ? 'border-[#7a3a32] bg-[#2a1614]' : 'border-[#2a221c] bg-card-bg'
                }`}
              >
                {i === 2 ? '↑' : i === 6 ? <Sprite src={SKULL} className="h-[14px] w-[14px]" /> : null}
              </span>
            ))}
          </div>
          <span className="text-[11px] text-text-muted">Shortcut on 3 jumps to 12, a skull on 7 sends you back</span>
        </div>
      );
    case 'ladder':
      return (
        <Rows
          rows={[
            { label: '1. Denoverse', value: '↑2' },
            { label: '2. Kpx Nisbro', value: '↓1' },
            { label: '3. minjoll', value: '↑4' },
            { label: '4. Sam Says', value: '↓2' },
          ]}
        />
      );
    default:
      return null;
  }
}
