/** Somebody not on Anvil can take several seconds to read, so say what is happening. */
export default function Loading() {
  return (
    <div className="mx-auto max-w-3xl rounded-xl border border-card-border bg-card-bg p-10 text-center" role="status">
      <p className="display text-xl font-semibold text-gold-light">Reading their year…</p>
      <p className="mt-1 text-sm text-text-muted">A player nobody has looked up yet can take a few seconds.</p>
    </div>
  );
}
