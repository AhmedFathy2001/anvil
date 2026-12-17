import { FILE_SOURCE_LABEL } from '@/lib/replayFileRules';

/** A recording (or a clip cut from one) some of which was uploaded from a file (lib/replayFileRules): told to whoever watches. */
export default function FromFileTag({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded border border-card-border bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted ${className}`}
      title="Uploaded by hand from a recording Anvil Reel kept on a PC. A file can be edited, so it never counts as proof."
      data-testid="from-file-tag"
    >
      {FILE_SOURCE_LABEL}
    </span>
  );
}
