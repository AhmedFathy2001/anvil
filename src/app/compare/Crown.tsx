/** The winner's crown, drawn beside a score. */
export function Crown({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" className={`mx-1 inline-block -translate-y-0.5 ${className}`} fill="currentColor" aria-label="won">
      <path d="M3 7l4.5 4L12 4l4.5 7L21 7l-2 12H5L3 7z" />
    </svg>
  );
}
