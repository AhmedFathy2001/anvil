"use client";

import { useState } from "react";

export interface JoiningSection {
  key: string;
  label: string;
  /** Waiting items in this part; null = not a queue (no chip). */
  count: number | null;
  /** Shown under All even with nothing waiting (it holds settings too: trials, guests). */
  always?: boolean;
  node: React.ReactNode;
}

/**
 * Joining's "Waiting on you": one chip per kind of waiting, with its count, over the parts of the
 * page that hold them. Each part is the component its old tab used, unchanged; the chips only pick
 * which of them show. A queue with nothing in it gets no chip and shows nothing.
 */
export default function JoiningFilter({
  sections,
}: {
  sections: JoiningSection[];
}) {
  const [on, setOn] = useState<string>("all");
  const queues = sections.filter((s) => s.count != null && s.count > 0);
  const total = queues.reduce((n, s) => n + (s.count ?? 0), 0);
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-[12.5px] transition-colors ${
      active
        ? "border-gold bg-gold/10 font-semibold text-gold"
        : "border-card-border text-text-muted hover:text-foreground"
    }`;
  const shown = sections.filter((s) =>
    on === "all" ? s.always || (s.count ?? 0) > 0 : s.key === on,
  );
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-2.5">
        <span className="molten h-5 w-1 shrink-0 rounded-sm" />
        <h2 className="text-[16.5px] font-semibold">Waiting on you</h2>
      </div>
      {total === 0 ? (
        <p className="mb-5 ml-4 text-[13.5px] text-text-muted">
          Nobody is waiting. Players asking to join, new people, claims, guest asks, trials and anyone
          who leaves in game show up here.
        </p>
      ) : (
        <div
          className="mb-5 ml-4 flex flex-wrap gap-1.5"
          role="group"
          aria-label="Show"
        >
          <button
            type="button"
            className={chip(on === "all")}
            aria-pressed={on === "all"}
            onClick={() => setOn("all")}
            data-testid="joining-chip-all"
          >
            All {total}
          </button>
          {queues.map((s) => (
            <button
              key={s.key}
              type="button"
              className={chip(on === s.key)}
              aria-pressed={on === s.key}
              onClick={() => setOn(s.key)}
              data-testid={`joining-chip-${s.key}`}
            >
              {s.label} {s.count}
            </button>
          ))}
        </div>
      )}
      {shown.map((s) => (
        <section key={s.key} className="mb-6" data-testid={`joining-${s.key}`}>
          {s.node}
        </section>
      ))}
    </div>
  );
}
