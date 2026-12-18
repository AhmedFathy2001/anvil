import { redirect } from "next/navigation";

import PointsAdmin from "@/components/PointsAdmin";
import RanksAdmin from "@/components/RanksAdmin";
import RankRulesPanel from "@/components/RankRulesPanel";
import ClanLink from "@/components/ClanLink";
import { verifyUser } from "@/lib/auth";
import { clanPrefix, requireClan } from "@/lib/clanContext";
import { isCreatorSpace } from "@/lib/creatorSpaces";
import { atLeast, holdsModeratorTier } from "@/lib/clanRoles";
import { creatorAway } from "@/lib/creatorGuard";

export const dynamic = "force-dynamic";

/**
 * RANKS & POINTS: clan points (lib/clanPoints) and rank-ups (lib/rankLadders) on one page, since a
 * rank can ask for points and the points window that ranks count lives with the points settings.
 * Points for the moderator tier, as before; rank-ups for admins, as before (their API asks again).
 * The roles in-game ranks give (Discord and Anvil roles, lib/rankRules) sit beside the ladder, for
 * admins (as their API). The old /admin/people/points and /admin/people/ranks redirect here.
 */
export default async function RanksPointsPage() {
  await creatorAway("/admin/people/ranks-points");
  const session = await verifyUser();
  if (!holdsModeratorTier(session))
    redirect(`${await clanPrefix()}/admin/people`);
  const isAdmin = atLeast(session?.role, "admin");
  // Rank rules read the in-game roster: clans only (creatorAway above already sends spaces off).
  const rankRules = isAdmin && !isCreatorSpace(await requireClan());
  const jumps = [
    { href: "#points", label: "Clan points" },
    ...(isAdmin ? [{ href: "#ranks", label: "Rank-ups" }] : []),
    ...(rankRules ? [{ href: "#rank-rules", label: "Roles from in-game ranks" }] : []),
  ];
  return (
    <div className="max-w-5xl space-y-10">
      {jumps.length > 1 && (
        <nav aria-label="On this page" className="flex flex-wrap gap-2">
          {jumps.map((j) => (
            <ClanLink key={j.href} href={j.href} className="rounded-full border border-card-border bg-card-bg px-3 py-1 text-[12.5px] text-text-muted transition-colors hover:border-gold/40 hover:text-gold">
              {j.label}
            </ClanLink>
          ))}
        </nav>
      )}
      <section id="points" className="scroll-mt-20">
        <div className="mb-1.5 flex items-center gap-2.5">
          <span className="molten h-5 w-1 shrink-0 rounded-sm" />
          <h2 className="text-[16.5px] font-semibold">Clan points</h2>
        </div>
        <p className="mb-4 ml-4 text-sm text-text-muted">
          One number for being part of the clan: turning up, and helping others.
          Ranks can ask for it. Stats can’t buy it, and money never does. Splits
          count once the people named confirm them.
        </p>
        <PointsAdmin />
      </section>
      {isAdmin && (
        <section id="ranks" className="scroll-mt-20">
          <div className="mb-1.5 flex items-center gap-2.5">
            <span className="molten h-5 w-1 shrink-0 rounded-sm" />
            <h2 className="text-[16.5px] font-semibold">Rank-ups</h2>
          </div>
          <p className="mb-4 ml-4 text-sm text-text-muted">
            Once a week Anvil lists who is ready, who needs a staff check, and
            who has stopped meeting a rank’s keep rules. Members see their own
            progress on the clan home. Nobody is told anything until you
            approve. Rules that count clan points use the window set under Clan
            points above.
          </p>
          <RanksAdmin />
        </section>
      )}
      {rankRules && (
        <section id="rank-rules" className="scroll-mt-20">
          <div className="mb-1.5 flex items-center gap-2.5">
            <span className="molten h-5 w-1 shrink-0 rounded-sm" />
            <h2 className="text-[16.5px] font-semibold">Roles from in-game ranks</h2>
          </div>
          <RankRulesPanel />
        </section>
      )}
    </div>
  );
}
