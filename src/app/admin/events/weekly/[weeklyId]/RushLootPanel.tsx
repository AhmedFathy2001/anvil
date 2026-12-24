import LocalTime from "@/components/LocalTime";
import { gpShort } from "@/lib/bossRushRules";
import { displayImageUrl } from "@/lib/displayImageServer";
import type { HuntConfig } from "@/lib/itemHunt";
import { rushLootRowsOf } from "@/lib/itemHuntDb";
import RushLootActions from "./RushLootActions";
import RushLootBulkActions from "./RushLootBulkActions";

/**
 * Staff: a Boss Rush's loot drops (lib/itemHuntDb rushLootRowsOf). Held ones first: big or
 * unchecked drops wait here for a yes when staff confirm drops. Any drop can be taken out (it stops
 * scoring) and put back, one at a time or all of one player's at once; every score is worked out
 * again from these.
 */
export default async function RushLootPanel({
  competitionId,
  config,
  finished,
}: {
  competitionId: number;
  config: HuntConfig;
  finished: boolean;
}) {
  const rows = await rushLootRowsOf(competitionId, config);
  const waiting = rows.filter(
    (r) => r.status === "review" && !r.removedAt,
  ).length;
  // Per player: what still counts (or waits) and what was taken out, for "Take out all".
  const players = new Map<
    number,
    { rsn: string; counting: number; removed: number; gp: number }
  >();
  for (const r of rows) {
    const p = players.get(r.participantId) ?? {
      rsn: r.rsn,
      counting: 0,
      removed: 0,
      gp: 0,
    };
    if (r.removedAt) p.removed++;
    else {
      p.counting++;
      p.gp += r.worth;
    }
    players.set(r.participantId, p);
  }
  return (
    <section className="mb-6 rounded-xl border border-card-border bg-card-bg p-5">
      <h2 className="mb-1 flex items-center gap-2 text-lg font-bold">
        <span className="h-5 w-1 rounded-full bg-gold" />
        Loot
        <span className="text-xs font-normal text-text-muted">
          {waiting > 0 ? `${waiting} waiting for you` : `${rows.length} drops`}
        </span>
      </h2>
      <p className="mb-3 text-xs text-text-muted">
        Each drop that counts toward loot value, priced as the rush began. Drops
        worth {gpShort(config.rush?.loot.reviewGp ?? 0)} or more come with a
        screenshot
        {config.confirm === "staff" ? " and wait for you" : ""}. Take out
        anything that looks wrong; it stops scoring at once.
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-text-muted">No loot yet.</p>
      ) : (
        <>
          <details className="mb-3 rounded-lg border border-card-border/60 px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium text-foreground/80">
              By player ({players.size})
            </summary>
            <ul className="mt-2 divide-y divide-card-border/60">
              {[...players.entries()]
                .sort((a, b) => b[1].gp - a[1].gp)
                .map(([id, p]) => (
                  <li
                    key={id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 basis-60">
                      <span className="font-semibold">{p.rsn}</span>
                      <span className="text-text-muted">
                        {" "}
                        {p.counting} {p.counting === 1 ? "drop" : "drops"},{" "}
                        {gpShort(p.gp)}
                        {p.removed > 0 ? `, ${p.removed} taken out` : ""}
                      </span>
                    </span>
                    {!finished && (
                      <RushLootBulkActions
                        competitionId={competitionId}
                        participantId={id}
                        rsn={p.rsn}
                        counting={p.counting}
                        removed={p.removed}
                      />
                    )}
                  </li>
                ))}
            </ul>
          </details>
          <ul className="divide-y divide-card-border/60">
            {rows.map((r) => (
              <li
                key={r.id}
                className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2 text-sm ${r.removedAt ? "opacity-50" : ""}`}
              >
                <span className="min-w-0 flex-1 basis-60">
                  <span className="font-semibold">{r.rsn}</span>
                  <span className="text-text-muted">
                    {" "}
                    {gpShort(r.worth)} from {r.source},{" "}
                    <LocalTime date={r.at} format="short" />
                  </span>
                  {r.status === "review" && !r.removedAt && (
                    <span className="ml-2 rounded-full border border-amber-400/40 px-2 py-0.5 text-xs text-amber-300">
                      Waiting
                    </span>
                  )}
                  {r.removedAt && (
                    <span className="ml-2 rounded-full border border-card-border px-2 py-0.5 text-xs text-text-muted">
                      Taken out
                    </span>
                  )}
                  {r.flagReason && (
                    <span className="block text-xs text-text-muted">
                      {r.flagReason}
                    </span>
                  )}
                </span>
                {r.screenshotUrl ? (
                  <a
                    href={displayImageUrl(r.screenshotUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs underline hover:text-gold"
                  >
                    Screenshot
                  </a>
                ) : null}
                {!finished && (
                  <RushLootActions
                    competitionId={competitionId}
                    lootId={r.id}
                    waiting={r.status === "review"}
                    removed={!!r.removedAt}
                  />
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
