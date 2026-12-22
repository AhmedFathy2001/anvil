/** A board still fetching its state. */
export default function FrameLoading({ children }: { children: string }) {
  return (
    <section aria-busy className="mb-6 rounded-xl border border-card-border bg-card-bg p-5 text-sm text-text-muted">
      {children}
    </section>
  );
}
