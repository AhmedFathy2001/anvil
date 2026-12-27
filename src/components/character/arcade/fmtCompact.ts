// Not in parts.tsx: that file is 'use client', and a server component (ProfileHero) calling a
// function exported from it crashes the render ("Attempted to call fmtCompact() from the server").

/** 1.23m, 45k, 2.10b: a big number short enough for a chip. */
export function fmtCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(abs >= 10_000_000_000 ? 1 : 2)}b`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(abs >= 100_000_000 ? 0 : abs >= 10_000_000 ? 1 : 2)}m`;
  if (abs >= 10_000) return `${Math.round(n / 1000)}k`;
  return Math.round(n).toLocaleString();
}

/** Combat achievement tiers by index (lib/accountTiers caTierIndex): 0 is none. */
export const CA_TIERS = ['None', 'Easy', 'Medium', 'Hard', 'Elite', 'Master', 'Grandmaster'];
