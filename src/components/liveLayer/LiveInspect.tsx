'use client';

import { useEffect, useState } from 'react';

import { formatGp } from '@/lib/itemPrices';
import { npcsOnScreen, playersOnScreen, streamerKit, type InspectItem, type ScreenPlayer } from '@/lib/liveLayer/inspect';

import { useLiveLayer } from './LiveLayerProvider';
import { useItemCards, useNpcCard } from './lookupCache';

/** What a card is about: an item (whose, which slot), or an NPC. Nothing names another player. */
export type InspectTarget =
  | { kind: 'item'; id: number; qty: number; slot: string; owner: 'streamer' | 'other' }
  | { kind: 'npc'; id: number; hp: number | null };

const wikiItem = (id: number) => `https://oldschool.runescape.wiki/w/Special:Lookup?type=item&id=${id}`;
const wikiNpc = (id: number) => `https://oldschool.runescape.wiki/w/Special:Lookup?type=npc&id=${id}`;

/**
 * One inspect card (canvas B1a, B1b). Item: name, slot, price (ours), bonuses, a short line, a link to
 * read more on the wiki. NPC: combat, hitpoints, attributes, weaknesses, the bar as drawn, the
 * streamer's kills this stream. Esc closes. Other players' pieces say only "worn by another player".
 */
export function InspectCard({ target, onClose, streamer, className = '' }: { target: InspectTarget; onClose: () => void; streamer: string; className?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className={`w-[280px] rounded-xl border border-card-border bg-card-bg p-3 shadow-2xl ${className}`} role="dialog" aria-label="Inspect" data-testid="live-inspect-card">
      {target.kind === 'item' ? <ItemBody target={target} onClose={onClose} streamer={streamer} /> : <NpcBody target={target} onClose={onClose} streamer={streamer} />}
    </div>
  );
}

function CloseBtn({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" onClick={onClose} aria-label="Close" className="ml-auto inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-text-muted hover:text-foreground">
      <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
        <path d="M18 6L6 18M6 6l12 12" />
      </svg>
    </button>
  );
}

function ItemBody({ target, onClose, streamer }: { target: Extract<InspectTarget, { kind: 'item' }>; onClose: () => void; streamer: string }) {
  const [card] = useItemCards([target.id]);
  const whose = target.owner === 'streamer' ? (target.slot === 'Pack' ? `In ${streamer}’s pack` : `${target.slot} slot, worn by ${streamer}`) : `${target.slot} slot, worn by another player`;
  return (
    <>
      <div className="flex items-center gap-2.5">
        {/* eslint-disable-next-line @next/next/no-img-element -- our own item sprite route */}
        <img src={card?.icon ?? `/img/item/${target.id}.png`} alt="" className="h-9 w-9 rounded-md bg-white/[0.04] object-contain p-0.5 [image-rendering:pixelated]" />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{card?.name ?? 'Loading…'}</p>
          <p className="truncate text-[11.5px] text-text-muted">{whose}</p>
        </div>
        <CloseBtn onClose={onClose} />
      </div>
      {card && (
        <>
          {card.price != null && (
            <p className="mt-2 font-mono text-[15px] font-semibold text-gold-light">
              {formatGp(card.price * Math.max(1, target.qty))}
              {target.qty > 1 && <span className="ml-1.5 text-[11.5px] font-normal text-text-muted">{formatGp(card.price)} each</span>}
            </p>
          )}
          {card.bonuses.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-[12.5px]">
              {card.bonuses.slice(0, 6).map((b) => (
                <li key={b}>{b}</li>
              ))}
              {card.speed != null && <li className="text-text-muted">Attack speed {card.speed} ticks</li>}
            </ul>
          )}
          <p className="mt-2 text-[12px] leading-snug text-text-muted">{card.blurb}</p>
          <p className="mt-2 flex items-center gap-3 text-[11.5px]">
            <a href={wikiItem(target.id)} target="_blank" rel="noopener noreferrer" className="text-gold hover:underline">
              Read on the wiki
            </a>
            {card.price != null && <span className="text-text-muted">Anvil prices</span>}
          </p>
        </>
      )}
    </>
  );
}

function NpcBody({ target, onClose, streamer }: { target: Extract<InspectTarget, { kind: 'npc' }>; onClose: () => void; streamer: string }) {
  const card = useNpcCard(target.id);
  const layer = useLiveLayer();
  const kills = layer?.part?.kills.filter((k) => k.npcId === target.id).length ?? 0;
  return (
    <>
      <div className="flex items-center gap-2.5">
        {/* eslint-disable-next-line @next/next/no-img-element -- our own wiki image cache */}
        {card?.icon && <img src={card.icon} alt="" className="h-10 w-10 rounded-md bg-white/[0.04] object-contain" />}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{card?.name ?? 'Loading…'}</p>
          <p className="truncate text-[11.5px] text-text-muted">{card?.combat ? `Combat ${card.combat}` : 'Monster'}{card?.attributes.length ? `, ${card.attributes.join(', ')}` : ''}</p>
        </div>
        <CloseBtn onClose={onClose} />
      </div>
      {card && (
        <>
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[12.5px]">
            {target.hp != null && (
              <>
                <dt className="text-text-muted">Health, as drawn</dt>
                <dd className="text-right font-mono">{Math.round(target.hp * 100)}%</dd>
              </>
            )}
            {card.hitpoints != null && (
              <>
                <dt className="text-text-muted">Hitpoints</dt>
                <dd className="text-right font-mono">{card.hitpoints.toLocaleString('en-US')}</dd>
              </>
            )}
            {card.weakTo.length > 0 && (
              <>
                <dt className="text-text-muted">Weak to</dt>
                <dd className="text-right">{card.weakTo.join(', ')}</dd>
              </>
            )}
          </dl>
          <p className="mt-2 text-[12px] leading-snug text-text-muted">{card.blurb}</p>
          <p className="mt-2 flex items-center gap-3 text-[11.5px]">
            <a href={wikiNpc(target.id)} target="_blank" rel="noopener noreferrer" className="text-gold hover:underline">
              Read on the wiki
            </a>
            {kills > 0 && (
              <span className="text-text-muted">
                {streamer}’s kills this stream: {kills}
              </span>
            )}
          </p>
        </>
      )}
    </>
  );
}

/** A row of item buttons; each opens its card. */
export function ItemButtons({ list, picked, onPick, size = 40 }: { list: readonly InspectItem[]; picked?: string | null; onPick: (it: InspectItem) => void; size?: number }) {
  const cards = useItemCards(list.map((x) => x.id));
  return (
    <div className="flex flex-wrap gap-1.5">
      {list.map((it, i) => {
        const k = `${it.slot}:${i}:${it.id}`;
        return (
          <button
            key={k}
            type="button"
            onClick={() => onPick(it)}
            aria-label={cards[i]?.name ?? 'Item'}
            title={cards[i]?.name ?? undefined}
            className={`relative flex items-center justify-center rounded-md border bg-white/[0.03] hover:border-gold/60 ${picked === k ? 'border-gold' : 'border-card-border'}`}
            style={{ width: size, height: size }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- our own item sprite route */}
            <img src={`/img/item/${it.id}.png`} alt="" className="max-h-[80%] max-w-[80%] object-contain [image-rendering:pixelated]" />
            {it.qty > 1 && <span className="absolute left-0.5 top-0 font-mono text-[9.5px] text-[#ffff00] [text-shadow:1px_1px_0_#000]">{it.qty >= 100_000 ? `${Math.floor(it.qty / 1000)}K` : it.qty}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Reads the tape at the layer's playhead every second: the streamer's kit, NPCs and other players on screen. */
export function useScreen(): { worn: InspectItem[]; pack: InspectItem[]; npcs: ReturnType<typeof npcsOnScreen>; players: ScreenPlayer[] } {
  const layer = useLiveLayer();
  const [s, setS] = useState<ReturnType<typeof useScreen>>({ worn: [], pack: [], npcs: [], players: [] });
  const headMs = layer?.tick.headMs ?? null;
  const fightKey = layer?.running?.key ?? null;
  // Each layer tick (a second): the tape grows and its source attaches without the head moving.
  const tick = layer?.tick;
  useEffect(() => {
    const src = layer?.source();
    if (!src || headMs == null) return;
    const frames = src.frames();
    const kit = streamerKit(frames, headMs, src.looks());
    const next = { ...kit, npcs: npcsOnScreen(frames, headMs, fightKey), players: playersOnScreen(frames, src.looks(), headMs) };
    setS((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
  }, [layer, tick, headMs, fightKey]);
  return s;
}

/**
 * The rail's Inspect tab (canvas B1a, B1b): what the streamer wears and carries, the NPC they fight,
 * and the other players on screen as the game draws them. Click any piece for its card.
 */
export default function LiveInspectPanel() {
  const layer = useLiveLayer();
  const screen = useScreen();
  const [target, setTarget] = useState<{ t: InspectTarget; k: string } | null>(null);
  if (!layer) return null;
  const pick = (t: InspectTarget, k: string) => setTarget((cur) => (cur?.k === k ? null : { t, k }));
  return (
    <div className="relative min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-[13px]" data-testid="live-layer-inspect">
      {target && <InspectCard target={target.t} onClose={() => setTarget(null)} streamer={layer.rsn} className="!w-full" />}
      <section>
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">Worn by {layer.rsn}</p>
        {screen.worn.length ? (
          <ItemButtons list={screen.worn} picked={target?.k} onPick={(it) => pick({ kind: 'item', id: it.id, qty: it.qty, slot: it.slot, owner: 'streamer' }, `${it.slot}:${screen.worn.indexOf(it)}:${it.id}`)} />
        ) : (
          <p className="text-xs text-text-muted">Nothing worn yet, or the picture hasn’t started.</p>
        )}
      </section>
      {screen.pack.length > 0 && (
        <section>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">Pack</p>
          <ItemButtons size={34} list={screen.pack} picked={target?.k} onPick={(it) => pick({ kind: 'item', id: it.id, qty: it.qty, slot: 'Pack', owner: 'streamer' }, `Pack:${screen.pack.indexOf(it)}:${it.id}`)} />
        </section>
      )}
      {screen.npcs.length > 0 && (
        <section>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">On screen</p>
          <NpcList npcs={screen.npcs} onPick={(n) => pick({ kind: 'npc', id: n.npcId, hp: n.hp }, `npc:${n.key}`)} />
        </section>
      )}
      {screen.players.length > 0 && (
        <section>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">Other players</p>
          <ul className="space-y-2">
            {screen.players.map((p) => (
              <li key={p.n}>
                <p className="mb-1 text-[12px] text-text-muted">Another player{screen.players.length > 1 ? ` ${p.n}` : ''}</p>
                {p.worn.length ? (
                  <ItemButtons size={32} list={p.worn} picked={target?.k} onPick={(it) => pick({ kind: 'item', id: it.id, qty: 1, slot: it.slot, owner: 'other' }, `p${p.n}:${it.slot}:${it.id}`)} />
                ) : (
                  <p className="text-xs text-text-muted">No worn pieces drawn.</p>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-text-muted">Only what the picture shows: no names, levels or worth.</p>
        </section>
      )}
    </div>
  );
}

function NpcList({ npcs, onPick }: { npcs: ReturnType<typeof npcsOnScreen>; onPick: (n: ReturnType<typeof npcsOnScreen>[number]) => void }) {
  return (
    <ul className="space-y-1">
      {npcs.map((n) => (
        <NpcRow key={n.key} n={n} onPick={onPick} />
      ))}
    </ul>
  );
}

function NpcRow({ n, onPick }: { n: ReturnType<typeof npcsOnScreen>[number]; onPick: (n: ReturnType<typeof npcsOnScreen>[number]) => void }) {
  const card = useNpcCard(n.npcId);
  return (
    <li>
      <button type="button" onClick={() => onPick(n)} className="flex w-full items-center gap-2 rounded-md border border-card-border bg-white/[0.02] px-2.5 py-1.5 text-left hover:border-gold/60">
        <span className="min-w-0 flex-1 truncate">{card?.name ?? 'Monster'}</span>
        {n.hp != null && (
          <span className="h-1.5 w-16 overflow-hidden rounded-full bg-white/10" aria-label={`Health ${Math.round(n.hp * 100)}%`}>
            <span className="block h-full rounded-full bg-accent-red" style={{ width: `${Math.round(n.hp * 100)}%` }} />
          </span>
        )}
      </button>
    </li>
  );
}
