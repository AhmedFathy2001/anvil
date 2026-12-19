import { carryOverFor } from '@/lib/hiscoresMembersDb';
import { CARRY_OVER_CARD_MS, countingWeeks, longDay, monthOf, parseTime } from '@/lib/hiscoresMembers';
import { getClanDisplayName } from '@/lib/pluginConfig';

// "We've been counting for N weeks": shown on a character's own profile for a month after its owner
// verified it, when we had been reading it from the hiscores before (lib/hiscoresMembers). Everything
// it names is already on the profile; this only says so, once, where they will look.

function compact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}K`;
  return n.toLocaleString('en-US');
}

export default async function CountingSince({ accountId, clanId, clanName }: { accountId: number; clanId: number; clanName?: string | null }) {
  const c = await carryOverFor(accountId, clanId).catch(() => null);
  if (!c) return null;
  const claimed = parseTime(c.claimedAt);
  // Server component — Date.now() runs once per request, not on client renders.
  // eslint-disable-next-line react-hooks/purity
  if (claimed == null || Date.now() - claimed > CARRY_OVER_CARD_MS) return null;
  const weeks = countingWeeks(c.firstReadDay, c.claimedAt);
  if (weeks == null) return null;
  const name = clanName || (await getClanDisplayName(clanId)) || 'your clan';

  const carried = [
    `Your XP and kills since ${longDay(c.firstReadDay)}`,
    c.topTens > 0 ? `your places in ${name}'s weekly competitions` : null,
    c.rank ? 'your clan rank' : null,
  ].filter(Boolean) as string[];
  const list = carried.length > 1 ? `${carried.slice(0, -1).join(', ')} and ${carried[carried.length - 1]}` : carried[0];

  const figures: { v: string; l: string }[] = [{ v: compact(c.xpSince), l: `XP since ${monthOf(c.firstReadDay)}` }];
  if (c.topTens > 0) figures.push({ v: String(c.topTens), l: `Skill and Boss of the Week top 10${c.topTens === 1 ? '' : 's'}` });
  if (c.topBoss) figures.push({ v: c.topBoss.kills.toLocaleString('en-US'), l: `${c.topBoss.label} kills` });

  return (
    <section className="mt-4 rounded-xl border border-card-border bg-card-bg p-6" aria-label="What carried over">
      <p className="text-[12.5px] font-semibold text-gold-light">Right after verifying {c.rsn}</p>
      <h2 className="display mt-1.5 text-3xl font-bold leading-tight sm:text-4xl">
        We&rsquo;ve been counting for {weeks} week{weeks === 1 ? '' : 's'}.
      </h2>
      <p className="mt-2 max-w-2xl text-[15px] text-[#c9bca6]">
        {list} are on your profile now. From today the plugin adds drops, log slots and PBs.
      </p>
      <div className="mt-5 flex flex-wrap gap-x-7 gap-y-3">
        {figures.map((f) => (
          <div key={f.l}>
            <div className="display text-3xl font-bold tabular-nums">{f.v}</div>
            <div className="text-xs text-text-muted">{f.l}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
