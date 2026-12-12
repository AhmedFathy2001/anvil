/** The "Beta" mark on everything voice: it is new and may change. */
export default function BetaTag({ className = '' }: { className?: string }) {
  return (
    <span className={`rounded bg-gold/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-gold ${className}`} title="Voice is new. It may change, and it may have rough edges.">
      Beta
    </span>
  );
}
