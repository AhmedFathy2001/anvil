'use client';

/** The event the Rules link fires; EventTabs opens its rules panel on it. */
export const OPEN_RULES = 'anvil:open-event-rules';

/** How the board counts, in a line (lib/howItCounts), and the way to the full rules. */
export default function HowItCounts({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-brown-dark px-4 py-2.5 text-sm text-foreground/85">
      <b className="font-semibold text-foreground">How it counts</b>
      {lines.map((l) => <span key={l}>{l}</span>)}
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event(OPEN_RULES))}
        className="-my-1.5 ml-auto inline-flex min-h-11 items-center text-gold hover:underline max-sm:ml-0"
      >
        All the rules
      </button>
    </div>
  );
}
