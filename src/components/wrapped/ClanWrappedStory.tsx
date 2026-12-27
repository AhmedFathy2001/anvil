'use client';

/* eslint-disable @next/next/no-img-element */

import { useState } from 'react';

import ClanCrest from '@/components/ClanCrest';
import ClanLink from '@/components/ClanLink';
import MotionImg from '@/components/MotionImg';
import type { ClanSlide } from '@/lib/clanYearRules';
import WrappedStory from '@/components/wrapped/WrappedStory';

/** The clan's own look, as its home shows it: its logo, its banner where it chose to crop it, and whether the banner may move. */
export interface ClanLook {
  slug: string;
  logoUrl: string | null;
  bannerUrl: string | null;
  bannerPosition: number | null;
  /** An animated banner plays from boost Level 2 (lib/clanBoostRules), as on the clan's home; below that its still frame. */
  animatedBanner: boolean;
}

/**
 * Clan Wrapped: the player story's frame (components/wrapped/WrappedStory) with the clan's slides
 * in it. Every slide is the same shape, as in the approved story: a place behind, the number, a line,
 * and the rows that back it up at the bottom. The closing card carries its own buttons: save, copy,
 * a post for the clan's Discord (staff), and Ask to join (visitors).
 */
export default function ClanWrappedStory({
  clanName,
  year,
  slides,
  saveBase,
  startAt,
  staff,
  visitor,
  joinHref,
  joinLabel,
  look,
}: {
  clanName: string;
  look: ClanLook;
  year: string;
  slides: ClanSlide[];
  saveBase: string;
  startAt: number;
  /** Clan staff: the closing card offers a ready post for the clan's Discord. */
  staff: boolean;
  /** Not a member: the closing card offers Ask to join. */
  visitor: boolean;
  joinHref: string;
  /** The visitor button's words: Ask to join when the clan recruits, otherwise the clan's own page. */
  joinLabel: string;
}) {
  return (
    <WrappedStory<ClanSlide>
      rsn={clanName}
      year={year}
      slides={slides}
      saveBase={saveBase}
      startAt={startAt}
      finalId="close"
      privateIds={['you']}
      playLabel={`Play our ${year} story`}
      fileStem={`${clanName.replace(/[^\w-]+/g, '-')}-wrapped-${year}`}
      renderSlide={(slide, ctx) => <ClanSlideView slide={slide} clanName={clanName} look={look} year={year} saveHref={ctx.saveHref} onCopy={ctx.onCopy} staff={staff} visitor={visitor} joinHref={joinHref} joinLabel={joinLabel} />}
    />
  );
}

function Rows({ slide }: { slide: ClanSlide }) {
  if (slide.rows.length === 0) return null;
  return (
    <div className="wr-r3 flex flex-col gap-[7px]">
      {slide.rows.map((r, j) => {
        const body = (
          <>
            {r.icon ? <img src={r.icon} alt="" className="wr-px h-6 w-[26px] shrink-0 object-contain" /> : null}
            <span className="min-w-0 flex-1 text-[13.5px] leading-snug">
              <b className="block truncate font-semibold">{r.label}</b>
              {r.detail ? <span className="block truncate text-[#a89b86]">{r.detail}</span> : null}
            </span>
            {r.value ? (
              <span className="shrink-0 text-[13.5px] font-semibold tabular-nums" style={{ color: r.gold ? '#ffd35c' : '#f0e7d6' }}>
                {r.value}
              </span>
            ) : null}
          </>
        );
        const cls = 'flex items-center gap-2.5 rounded-[10px] border border-[#2a221c] bg-[#1c1714e6] px-2.5 py-2';
        return r.href ? (
          <ClanLink key={j} href={r.href} className={`${cls} relative z-[3] hover:border-gold/60`}>
            {body}
          </ClanLink>
        ) : (
          <div key={j} className={cls}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

function ClanSlideView({
  slide: s,
  clanName,
  look,
  year,
  saveHref,
  onCopy,
  staff,
  visitor,
  joinHref,
  joinLabel,
}: {
  slide: ClanSlide;
  clanName: string;
  look: ClanLook;
  year: string;
  saveHref: string;
  onCopy: () => void;
  staff: boolean;
  visitor: boolean;
  joinHref: string;
  /** The visitor button's words: Ask to join when the clan recruits, otherwise the clan's own page. */
  joinLabel: string;
}) {
  const [posted, setPosted] = useState<string | null>(null);
  // The opening and the closing card sit on the clan's own banner when it has one.
  const onBanner = s.scene === look.bannerUrl;
  const scene = (className: string, filter: string) =>
    onBanner ? (
      <MotionImg src={s.scene} className={className} style={{ filter, objectPosition: `50% ${look.bannerPosition ?? 50}%` }} still={!look.animatedBanner} />
    ) : (
      <img src={s.scene} alt="" className={className} style={{ filter }} />
    );
  const backdrop = (
    <>
      <div className="absolute inset-0 bg-[#1c1714]" />
      {scene('wr-scene absolute inset-0 h-full w-full object-cover', 'brightness(0.65) saturate(1.1)')}
      {/* Dark behind the words at the top and the rows at the bottom, open between them so the place shows. */}
      <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg,#141010d9 0%,#141010b8 32%,#14101059 52%,#141010b3 74%,#141010 100%)' }} />
    </>
  );

  if (s.id === 'opening') {
    return (
      <div className="absolute inset-0 overflow-hidden">
        {backdrop}
        <div className="absolute inset-0 flex flex-col justify-center gap-3 px-8 pb-20 pt-24">
          <ClanCrest variant="letter" slug={look.slug} name={clanName} logoUrl={look.logoUrl} size={64} rounded="rounded-[14px]" className="wr-r1 text-2xl" />
          <div className="wr-r1 text-base font-semibold text-gold">{s.kicker}</div>
          <div className="display wr-slam text-[clamp(4rem,20vw,6rem)] font-bold leading-[0.9]">{s.big}</div>
          <div className="wr-r2 text-base text-[#d8ccb6]">{s.line}</div>
        </div>
        {s.foot ? <div className="absolute bottom-6 left-0 right-0 text-center text-xs text-white/60">{s.foot}</div> : null}
      </div>
    );
  }

  if (s.id === 'close') {
    const post = async () => {
      const facts = (s.stats ?? []).map((st) => `${st.value} ${st.label}`).join(', ');
      const url = `${window.location.origin}${window.location.pathname}`;
      const text = `${clanName}’s ${year} on Anvil${facts ? `: ${facts}` : ''}. See you in ${Number(year) + 1}.\n${url}`;
      try {
        await navigator.clipboard.writeText(text);
        setPosted('Copied. Paste it in the clan’s Discord and the card shows with it.');
      } catch {
        window.prompt('Copy this post', text);
      }
      setTimeout(() => setPosted(null), 3500);
    };
    return (
      <div className="absolute inset-0 flex flex-col gap-3 px-5 pb-6 pt-16">
        <div className="wr-slam relative flex flex-1 flex-col gap-2 overflow-hidden rounded-[20px] border-2 border-gold bg-[#120a0a] p-[18px]">
          {scene('absolute inset-0 h-full w-full object-cover', 'brightness(0.5)')}
          <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg,#120a0acc 0%,#120a0a55 35%,#120a0a88 60%,#120a0af2 88%)' }} />
          <span className="relative text-xs font-semibold text-gold">{s.kicker}</span>
          <span className="display relative text-[clamp(1.7rem,8vw,2.2rem)] font-bold leading-[1.05]">{s.big}</span>
          <span className="relative text-[15px] text-white/85">{s.line}</span>
          <div className="relative mt-auto grid grid-cols-2 gap-2.5">
            {(s.stats ?? []).map((st) => (
              <div key={st.label}>
                <div className="display text-[30px] font-bold leading-none">{st.value}</div>
                <div className="text-[11.5px] text-[#c9bca6]">{st.label}</div>
              </div>
            ))}
          </div>
          <div className="relative flex items-center gap-2 border-t border-white/15 pt-2">
            <ClanCrest variant="letter" slug={look.slug} name={clanName} logoUrl={look.logoUrl} size={22} rounded="rounded-md" className="text-[11px]" />
            <span className="text-[12.5px]">{clanName}</span>
            <span className="ml-auto text-[11px] text-text-muted">anvilosrs.com</span>
          </div>
        </div>
        <div className="wr-r3 relative z-[3] flex flex-col gap-2">
          <div className="flex gap-2">
            {/* eslint-disable-next-line clan-scope/clan-prefix -- a picture download from a platform API path (lib/clanScopedPaths), never a clan page */}
            <a href={saveHref} download={`${clanName.replace(/[^\w-]+/g, '-')}-wrapped-${year}.jpg`} className="flex-1 rounded-xl bg-gold p-3 text-center text-sm font-extrabold text-[#120a06]">
              Save this card
            </a>
            <button type="button" onClick={onCopy} className="flex-1 rounded-xl border border-white/30 p-3 text-center text-sm font-bold">
              Copy link
            </button>
          </div>
          {staff && (
            <button type="button" onClick={() => void post()} className="rounded-xl border border-white/30 p-3 text-center text-sm font-bold">
              Copy a post for the clan’s Discord
            </button>
          )}
          {visitor && (
            <ClanLink href={joinHref} className="rounded-xl border border-gold/60 p-3 text-center text-sm font-bold text-gold-light">
              {joinLabel}
            </ClanLink>
          )}
          {posted && <span className="text-center text-xs text-white/70">{posted}</span>}
        </div>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 overflow-hidden">
      {backdrop}
      <div className="absolute inset-0 flex flex-col gap-2.5 px-6 pb-16 pt-16">
        <div className="wr-r1 text-sm text-[#c9bca6]">{s.kicker}</div>
        <div className={`display wr-slam font-bold leading-[1.02] ${s.big.length > 22 ? 'text-[clamp(2rem,9vw,2.6rem)]' : 'text-[clamp(2.4rem,11vw,3.2rem)]'}`}>{s.big}</div>
        {s.line ? <div className="wr-r2 text-[15px] leading-[1.45] text-[#d8ccb6]">{s.line}</div> : null}
        <div className="mt-auto flex flex-col gap-2">
          <Rows slide={s} />
          {s.foot ? <div className="text-[11.5px] text-[#8a7d6c]">{s.foot}</div> : null}
        </div>
      </div>
    </div>
  );
}
