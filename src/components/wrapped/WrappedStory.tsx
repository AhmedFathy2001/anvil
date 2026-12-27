'use client';

/* eslint-disable @next/next/no-img-element */

import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import type { Slide } from '@/lib/yearlyStoryRules';

import './wrappedStory.css';

/**
 * The yearly Wrapped as a story: one moment of the year per slide, full screen on a phone and a
 * phone-sized frame in the middle of a dark screen on a computer. The right side of a slide goes on,
 * the left goes back; arrow keys and Escape work too. Every slide saves as its own square picture
 * (the card route draws the same words) and shares as a link that opens on that slide.
 *
 * Closing it leaves the full page underneath, for every month, event and drop.
 */
/** What the frame needs of a slide; the player story's Slide and the clan story's ClanSlide both fit. */
export interface StorySlide {
  id: string;
  /** The place behind it: the closed story's button shows the last slide's. */
  scene?: string | null;
}

export default function WrappedStory<S extends StorySlide = Slide>({
  rsn,
  year,
  slides,
  saveBase,
  startAt = 0,
  openOnLoad = true,
  dismissKey,
  renderSlide,
  finalId = 'title',
  privateIds = [],
  playLabel,
  fileStem,
}: {
  /** The story's name: the character, or the clan. */
  rsn: string;
  year: string;
  slides: S[];
  /** The square card route: `${saveBase}/${slide.id}`. */
  saveBase: string;
  startAt?: number;
  openOnLoad?: boolean;
  /** localStorage key the site banner reads: set once the owner opens their story. */
  dismissKey?: string | null;
  /** Draws one slide. Left out, the player story's slides (needs S = Slide). */
  renderSlide?: (slide: S, ctx: { saveHref: string; onCopy: () => void }) => ReactNode;
  /** The closing slide, which carries its own buttons in place of the shared bar. */
  finalId?: string;
  /** Slides only the viewer sees: no save or share bar. */
  privateIds?: readonly string[];
  /** The closed story's button. */
  playLabel?: string;
  /** Saved pictures are named `${fileStem}-${slide}.jpg`. */
  fileStem?: string;
}) {
  const [open, setOpen] = useState(openOnLoad);
  const [i, setI] = useState(Math.min(Math.max(0, startAt), slides.length - 1));
  const [note, setNote] = useState<string | null>(null);
  const frame = useRef<HTMLDivElement>(null);

  const next = useCallback(() => setI((n) => Math.min(slides.length - 1, n + 1)), [slides.length]);
  const prev = useCallback(() => setI((n) => Math.max(0, n - 1)), []);

  useEffect(() => {
    if (!open) return;
    if (dismissKey) {
      try {
        localStorage.setItem(dismissKey, '1');
      } catch {
        // Private mode: the banner just shows again.
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    frame.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [open, next, prev, dismissKey]);

  const slide = slides[i];
  const flash = (t: string) => {
    setNote(t);
    setTimeout(() => setNote(null), 2000);
  };
  const linkFor = (id: string) => `${window.location.origin}${window.location.pathname}${id === 'opening' ? '' : `?s=${id}`}`;
  const share = async (id: string) => {
    const url = linkFor(id);
    if (navigator.share) {
      try {
        await navigator.share({ title: `${rsn}’s ${year} on Anvil`, url });
        return;
      } catch {
        // Cancelled, or not allowed here: copy instead.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      flash('Link copied');
    } catch {
      window.prompt('Copy this link', url);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setI(0);
          setOpen(true);
        }}
        className="group relative flex w-full items-center gap-4 overflow-hidden rounded-xl border border-gold/50 bg-card-bg px-5 py-4 text-left transition-colors hover:border-gold"
      >
        {slides.at(-1)?.scene ? <img src={slides.at(-1)!.scene!} alt="" className="absolute inset-0 h-full w-full object-cover opacity-25" /> : null}
        <span className="relative">
          <span className="display block text-2xl font-semibold text-gold-light">{playLabel ?? `Play your ${year} story`}</span>
          <span className="block text-sm text-text-muted">{slides.length} slides, tap or use the arrow keys</span>
        </span>
        <span className="relative ml-auto rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark">Play</span>
      </button>
    );
  }

  const isTitle = slide.id === finalId;
  const stem = fileStem ?? `${rsn}-wrapped-${year}`;
  return (
    <div className="wr-story fixed inset-0 z-[80] flex items-center justify-center bg-[#0a0807]" role="dialog" aria-modal="true" aria-label={`${rsn}’s ${year} Wrapped`}>
      <div
        ref={frame}
        tabIndex={-1}
        className="relative h-[100svh] w-full overflow-hidden bg-[#0d0a09] text-[#f5efe6] outline-none sm:h-[min(100svh-64px,860px)] sm:-mt-6 sm:w-[420px] sm:rounded-[28px] sm:border sm:border-card-border"
      >
        {renderSlide ? (
          <Fragment key={i}>{renderSlide(slide, { saveHref: `${saveBase}/${slide.id}`, onCopy: () => void share(slide.id) })}</Fragment>
        ) : (
          <SlideView key={i} slide={slide as unknown as Slide} rsn={rsn} year={year} saveHref={`${saveBase}/${slide.id}`} onCopy={() => void share(slide.id)} />
        )}

        {/* Progress */}
        <div className="absolute left-3.5 right-3.5 top-3 z-[3] flex gap-1">
          {slides.map((s, j) => (
            <button
              key={s.id}
              type="button"
              aria-label={`Slide ${j + 1}`}
              onClick={() => setI(j)}
              className="h-[3px] flex-1 rounded-full"
              style={{ background: j < i ? 'rgba(255,255,255,.85)' : j === i ? '#fff' : 'rgba(255,255,255,.22)' }}
            />
          ))}
        </div>
        <div className="absolute left-4 right-3 top-6 z-[3] flex items-center gap-2 text-xs text-white/80">
          <span>{rsn}</span>
          <span className="text-white/50">{i + 1} of {slides.length}</span>
          <button type="button" onClick={() => setOpen(false)} aria-label="Close the story" className="ml-auto flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/10">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
        </div>

        {/* Tap zones: left goes back, right goes on. Clear of the top bar and the buttons below. */}
        <button type="button" aria-label="Back" onClick={prev} className="absolute bottom-16 left-0 top-14 z-[2] w-[35%] cursor-w-resize bg-transparent" />
        <button type="button" aria-label="Next" onClick={next} className={`absolute right-0 top-14 z-[2] w-[65%] bg-transparent ${isTitle ? 'bottom-[45%]' : 'bottom-16'} cursor-e-resize`} />

        {slide.id !== 'opening' && !isTitle && !privateIds.includes(slide.id) && (
          <div className="absolute bottom-4 left-4 right-4 z-[3] flex items-center gap-2">
            {/* eslint-disable-next-line clan-scope/clan-prefix -- a picture download from a platform API path (lib/clanScopedPaths), never a clan page */}
            <a href={`${saveBase}/${slide.id}`}
              download={`${stem}-${slide.id}.jpg`}
              className="rounded-full border border-white/25 bg-black/55 px-3 py-1.5 text-xs font-semibold hover:border-white/60"
            >
              Save this slide
            </a>
            <button type="button" onClick={() => void share(slide.id)} className="rounded-full border border-white/25 bg-black/55 px-3 py-1.5 text-xs font-semibold hover:border-white/60">
              Share
            </button>
            {note && <span className="text-xs text-white/70">{note}</span>}
          </div>
        )}
        {isTitle && note && <span className="absolute bottom-2 left-0 right-0 z-[3] text-center text-xs text-white/70">{note}</span>}
      </div>
      <p className="pointer-events-none absolute bottom-4 hidden text-xs text-text-muted sm:block">Arrow keys move, Esc closes</p>
    </div>
  );
}

// ── One slide ──

function Scene({ src, dim = 0.35, className = '' }: { src: string; dim?: number; className?: string }) {
  return (
    <img
      src={src}
      alt=""
      className={`wr-scene absolute inset-0 h-full w-full object-cover ${className}`}
      style={{ filter: `brightness(${dim}) saturate(1.15)` }}
    />
  );
}

/** A soft wash of the slide's colour from below: legibility over the scene, not a glow. */
function Wash({ accent, from = 'bottom' }: { accent: string; from?: 'bottom' | 'top' }) {
  return (
    <div
      className="absolute inset-0"
      style={{
        background:
          from === 'bottom'
            ? `linear-gradient(to top, #0d0a09 30%, #0d0a09cc 55%, ${accent}22 100%)`
            : `linear-gradient(to bottom, #0d0a09 20%, #0d0a09bb 60%, ${accent}18 100%)`,
      }}
    />
  );
}

function Big({ children, tail, accent, size = 'text-[clamp(4.5rem,24vw,7.5rem)]' }: { children: ReactNode; tail?: string; accent: string; size?: string }) {
  return (
    <div className={`display wr-slam font-bold leading-[0.85] ${size}`}>
      {children}
      {tail ? <span className="text-[0.4em] font-semibold" style={{ color: accent }}>{tail}</span> : null}
    </div>
  );
}

function Img({ src, fallback, className, style }: { src: string; fallback?: string; className?: string; style?: CSSProperties }) {
  const [s, setS] = useState(src);
  return <img src={s} alt="" className={className} style={style} onError={() => (fallback && s !== fallback ? setS(fallback) : undefined)} />;
}

function SlideView({ slide: s, rsn, year, saveHref, onCopy }: { slide: Slide; rsn: string; year: string; saveHref: string; onCopy: () => void }) {
  const kicker = <div className="wr-r1 text-lg font-bold" style={{ color: s.accent }}>{s.kicker}</div>;
  const line = <div className="wr-r2 text-[21px] font-bold leading-snug">{s.line}</div>;
  const sub = s.sub ? <div className="wr-r3 text-sm text-white/70">{s.sub}</div> : null;

  switch (s.id) {
    case 'opening':
      return (
        <div className="absolute inset-0 overflow-hidden">
          <Scene src={s.scene} dim={0.3} />
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_60%,transparent,#0d0a09_75%)]" />
          {/* A thin loot beam under the year, stopping short of it. Full height and 24px wide, it read as a
              bar struck through the number. */}
          <div className="wr-beam absolute bottom-0 left-1/2 h-[30%] w-[3px] -translate-x-1/2 opacity-60" style={{ background: 'linear-gradient(to top,#ffe1a0,transparent)' }} />
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-8 text-center">
            <div className="wr-r1 text-sm font-semibold text-gold">{s.kicker}</div>
            <div className="display wr-slam text-[clamp(7rem,42vw,11rem)] font-bold leading-[0.8]">{s.big}</div>
            <div className="wr-r2 mt-3 text-base text-white/80">{s.line}</div>
          </div>
        </div>
      );

    case 'days':
      return (
        <div className="absolute inset-0 overflow-hidden">
          <Scene src={s.scene} dim={0.22} />
          <Wash accent={s.accent} from="top" />
          <div className="absolute inset-0 flex flex-col justify-center gap-2 px-7 pb-16 pt-20">
            {kicker}
            <Big tail={s.bigTail} accent={s.accent}>{s.big}</Big>
            {line}
            {s.grid && <YearGrid days={s.grid.days} year={s.grid.year} accent={s.accent} />}
            {sub}
          </div>
        </div>
      );

    case 'activities':
      return (
        <div className="absolute inset-0 overflow-hidden">
          <Scene src={s.scene} dim={0.18} />
          <Wash accent={s.accent} from="top" />
          <div className="absolute inset-0 flex flex-col gap-2 px-7 pb-16 pt-24">
            {kicker}
            <div className="display wr-slam text-[clamp(2.6rem,12vw,3.6rem)] font-bold leading-[0.95]">{s.big}</div>
            <div className="mt-4 flex flex-col gap-3">
              {(s.bars ?? []).map((b, j) => (
                <div key={b.label} className="grid grid-cols-[36px_1fr_auto] items-center gap-x-3 gap-y-1" style={{ animation: `wr-rise .45s ${0.4 + j * 0.12}s both` }}>
                  <span className="row-span-2 flex h-9 w-9 items-center justify-center rounded-lg bg-white/[0.08]">
                    {b.icon ? <img src={b.icon} alt="" className="wr-px h-6 w-6 object-contain" /> : null}
                  </span>
                  <span className="truncate text-[15px] font-bold">{b.label}</span>
                  <span className="text-[15px] font-bold tabular-nums">{b.display}</span>
                  <span className="col-span-2 h-1.5 rounded-full bg-white/[0.08]">
                    <span className="wr-growx block h-1.5 rounded-full" style={{ width: `${Math.max(4, b.value * 100)}%`, background: s.accent, animationDelay: `${0.5 + j * 0.12}s` }} />
                  </span>
                </div>
              ))}
            </div>
            <div className="wr-r3 mt-auto text-[13px] text-white/60">{s.sub}</div>
          </div>
        </div>
      );

    case 'xp':
      return (
        <div className="absolute inset-0 overflow-hidden">
          <Scene src={s.scene} dim={0.2} />
          <Wash accent={s.accent} from="top" />
          {(s.drops ?? []).concat(s.drops ?? []).slice(0, 8).map((d, j) => (
            <span
              key={j}
              className="wr-float absolute top-[46%] text-sm font-semibold tabular-nums"
              style={{ left: `${(j * 23 + 8) % 86}%`, color: `${s.accent}88`, animationDuration: `${4 + (j % 4)}s`, animationDelay: `${(j * 0.45) % 3}s` }}
            >
              {d}
            </span>
          ))}
          {s.art && <img src={s.art.src} alt="" className="wr-px absolute right-6 top-24 h-10 w-10 object-contain opacity-80" />}
          <div className="absolute inset-0 flex flex-col justify-center gap-2 px-7 pb-16 pt-20">
            {kicker}
            <Big accent={s.accent}>{s.big}</Big>
            {line}
            {s.badge && (
              <div className="wr-r3 mt-4 flex items-center gap-3 rounded-xl border px-3.5 py-3" style={{ borderColor: '#e0aa1e66', background: '#e0aa1e1a' }}>
                <Img src={s.badge.art} fallback={s.art?.src} className="h-14 w-14 object-contain" />
                <div>
                  <div className="text-[13px] font-semibold text-gold">{s.badge.title}</div>
                  <div className="text-[15px] font-bold">{s.badge.line}</div>
                </div>
              </div>
            )}
          </div>
        </div>
      );

    case 'bosses':
      return (
        <div className="absolute inset-0 overflow-hidden">
          <Scene src={s.scene} dim={0.4} />
          {s.art && <img src={s.art.src} alt="" className="wr-drift absolute -right-16 top-10 h-[52%] max-w-none object-contain" />}
          <div className="absolute inset-0" style={{ background: 'linear-gradient(to top,#130707 42%,#130707cc 58%,transparent 78%)' }} />
          <div className="absolute inset-0 flex flex-col justify-end gap-1.5 px-7 pb-16 pt-20">
            {kicker}
            <Big accent={s.accent}>{s.big}</Big>
            {line}
            {sub}
            {(s.bars?.length ?? 0) > 0 && (
              <div className="wr-r3 mt-3 flex flex-col gap-2">
                {s.bars!.map((b) => (
                  <div key={b.label} className="grid grid-cols-[1fr_auto] gap-x-2.5 gap-y-0.5 text-sm font-bold">
                    <span>{b.label}</span>
                    <span className="tabular-nums" style={{ color: '#ffb3a8' }}>{b.display}</span>
                    <span className="col-span-2 h-[5px] rounded-full bg-white/10">
                      <span className="block h-[5px] rounded-full" style={{ width: `${b.value * 100}%`, background: s.accent }} />
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      );

    case 'rarest':
      return (
        <div className="absolute inset-0 overflow-hidden">
          <Scene src={s.scene} dim={0.38} />
          {s.popup && (
            <div className="wr-popin absolute left-4 right-4 top-14 z-[1] rounded border-2 border-[#1c1812] bg-[#3e3529] px-3 py-2 text-center" style={{ boxShadow: 'inset 0 0 0 1px #6a5a44' }}>
              <div className="text-[13px] font-semibold text-[#ff981f]">Collection log</div>
              <div className="text-xs text-white">{s.popup}</div>
            </div>
          )}
          <div className="absolute inset-0" style={{ background: 'linear-gradient(to top,#0d0a09 22%,#0d0a0900 62%)' }} />
          {/* The loot beam stands between the item and the words, never through them. */}
          <div className="wr-beam absolute bottom-[40%] left-1/2 h-[18%] w-[3px] -translate-x-1/2 opacity-70" style={{ background: `linear-gradient(to top,${s.accent},transparent)` }} />
          {s.art && (
            <Img src={s.art.src} fallback={s.art.fallback} className="wr-px wr-hover absolute left-1/2 top-[24%] -ml-[72px] h-36 w-36 object-contain" />
          )}
          <div className="absolute bottom-16 left-0 right-0 flex flex-col gap-1.5 px-7 text-center">
            {kicker}
            <div className="display wr-slam pb-1.5 text-[clamp(3.2rem,16vw,4.8rem)] font-bold leading-none">{s.big}</div>
            {line}
            {sub}
          </div>
        </div>
      );

    case 'month':
      return (
        <div className="absolute inset-0 overflow-hidden">
          <Scene src={s.scene} dim={0.2} />
          <Wash accent={s.accent} />
          <div className="absolute inset-0 flex flex-col justify-end gap-2 px-7 pb-16 pt-24">
            {kicker}
            <Big accent={s.accent} size={s.big.length > 7 ? 'text-[clamp(3rem,15vw,5rem)]' : 'text-[clamp(3.8rem,20vw,6.5rem)]'}>{s.big}</Big>
            {line}
            <div className="mt-3 flex h-48 items-end gap-1.5">
              {(s.months ?? []).map((m, j) => (
                <div key={j} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                  <span
                    className="wr-grow w-full rounded-t-[5px] rounded-b-[2px]"
                    style={{ height: `${Math.max(2, m.value * 100)}%`, background: m.on ? s.accent : `${s.accent}40`, animationDelay: `${0.3 + j * 0.05}s` }}
                  />
                  <span className="text-[10px] font-semibold" style={{ color: `${s.accent}bb` }}>{m.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      );

    case 'clan': {
      const podium = s.podium ?? [];
      // Best finish in the middle, as a podium stands.
      const order = podium.length === 3 ? [podium[1], podium[0], podium[2]] : podium;
      return (
        <div className="absolute inset-0 overflow-hidden">
          <Scene src={s.scene} dim={0.22} />
          <Wash accent={s.accent} from="top" />
          <div className="absolute inset-0 flex flex-col gap-2 px-6 pb-16 pt-20">
            {kicker}
            <div className="display wr-slam text-[clamp(2.6rem,13vw,3.8rem)] font-bold leading-[0.95]">
              {s.big}
              {s.bigTail ? <span style={{ color: s.accent }}>{s.bigTail}</span> : null}
            </div>
            <div className="flex flex-1 items-end justify-center gap-2">
              {order.map((p, j) => {
                const h = p.place === 1 ? 210 : p.place === 2 ? 160 : p.place === 3 ? 120 : 90;
                return (
                  <div key={`${p.label}-${j}`} className="flex w-[30%] flex-col items-center gap-1.5">
                    <span className="line-clamp-2 text-center text-[13px] font-bold">{p.label}</span>
                    <div
                      className="wr-grow flex w-full justify-center rounded-t-[10px] pt-2"
                      style={{ height: h, background: j === 1 || order.length === 1 ? s.accent : '#8a6a4a', animationDelay: `${0.3 + j * 0.15}s` }}
                    >
                      <span className="display text-4xl font-bold text-[#140d07]">{p.place}</span>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="wr-r3 text-center text-[15px] font-semibold">{s.line}</div>
          </div>
        </div>
      );
    }

    case 'streak':
      return (
        <div className="absolute inset-0 overflow-hidden">
          <Scene src={s.scene} dim={0.2} />
          <Wash accent={s.accent} from="top" />
          {s.art && <img src={s.art.src} alt="" className="wr-px absolute right-6 top-20 h-16 w-16 object-contain" />}
          <div className="absolute inset-0 flex flex-col justify-center gap-2.5 px-7 pb-16 pt-24">
            {kicker}
            <Big tail={s.bigTail} accent={s.accent}>{s.big}</Big>
            <div className="my-3 grid grid-cols-[repeat(13,1fr)] gap-[5px]">
              {(s.weeks ?? []).map((on, w) => (
                <span
                  key={w}
                  className={`aspect-square rounded-[4px] bg-[#2a1d14] ${on ? 'wr-lit' : ''}`}
                  style={on ? ({ '--wr-c': s.accent, animationDelay: `${0.2 + w * 0.025}s` } as CSSProperties) : undefined}
                />
              ))}
            </div>
            {line}
          </div>
        </div>
      );

    case 'title': {
      const card = s.card!;
      return (
        <div className="absolute inset-0 flex flex-col gap-3 px-5 pb-6 pt-16">
          <div className="wr-r1 text-center text-base font-bold text-gold">{s.kicker}</div>
          <div className="wr-slam relative flex flex-1 flex-col gap-1.5 overflow-hidden rounded-[20px] border-2 border-gold bg-[#120a0a] p-[18px]">
            <Scene src={s.scene} dim={0.55} className="!animate-none" />
            <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg,#120a0acc 0%,#120a0a33 35%,#120a0a66 60%,#120a0af2 88%)' }} />
            {s.art && <img src={s.art.src} alt="" className="absolute -right-12 top-[30%] h-[46%] max-w-none object-contain" />}
            <span className="relative text-xs font-semibold text-gold">Anvil Wrapped {year}</span>
            <span className="display relative text-[34px] font-bold leading-none">{rsn}</span>
            <span className="display relative text-[clamp(2.8rem,14vw,3.8rem)] font-bold leading-[0.9]" style={{ color: card.title.color }}>
              {card.title.name}
            </span>
            <span className="relative text-[13px] text-white/80">{card.title.rule}</span>
            <div className="relative mt-auto grid grid-cols-2 gap-2.5">
              {card.stats.map((st) => (
                <div key={st.label}>
                  <div className="display text-[30px] font-bold leading-none">{st.value}</div>
                  <div className="text-[11.5px] text-[#c9bca6]">{st.label}</div>
                </div>
              ))}
            </div>
            <div className="relative flex items-center gap-2 border-t border-white/15 pt-2">
              {card.drop ? (
                <>
                  <img src={card.drop.icon} alt="" className="wr-px h-[22px] w-[22px] object-contain" />
                  <span className="text-[12.5px]">{card.drop.name}, {card.drop.detail}</span>
                </>
              ) : null}
              <span className="ml-auto text-[11px] text-text-muted">anvilosrs.com</span>
            </div>
          </div>
          <div className="wr-r3 relative z-[3] flex gap-2">
            {/* eslint-disable-next-line clan-scope/clan-prefix -- a picture download from a platform API path (lib/clanScopedPaths), never a clan page */}
            <a href={saveHref} download={`${rsn}-wrapped-${year}.jpg`} className="flex-1 rounded-xl bg-gold p-3 text-center text-sm font-extrabold text-[#120a06]">
              Save image
            </a>
            <button type="button" onClick={onCopy} className="flex-1 rounded-xl border border-white/30 p-3 text-center text-sm font-bold">
              Copy link
            </button>
          </div>
        </div>
      );
    }
  }
}

/** The year as a grid of days, a column per week: played days lit. */
function YearGrid({ days, year, accent }: { days: string[]; year: string; accent: string }) {
  const on = new Set(days);
  const start = Date.UTC(Number(year), 0, 1);
  const lead = (new Date(start).getUTCDay() + 6) % 7; // Monday first
  const total = Number(year) % 4 === 0 ? 366 : 365;
  const cells: (string | null)[] = [...Array(lead).fill(null)];
  for (let d = 0; d < total; d++) cells.push(new Date(start + d * 86_400_000).toISOString().slice(0, 10));
  return (
    <div className="wr-r3 mt-4 grid grid-flow-col grid-rows-7 gap-[2px]" aria-hidden="true">
      {cells.map((c, j) => (
        <span key={j} className="aspect-square rounded-[1.5px]" style={{ background: c == null ? 'transparent' : on.has(c) ? accent : `${accent}24` }} />
      ))}
    </div>
  );
}
