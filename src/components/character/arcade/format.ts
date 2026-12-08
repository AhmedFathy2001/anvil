// Plain number formatting the profile shares between server and client components. It lives outside
// parts.tsx ('use client'): a server component calling a client module's function crashes the page.

export function fmtCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(abs >= 10_000_000_000 ? 1 : 2)}b`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(abs >= 100_000_000 ? 0 : abs >= 10_000_000 ? 1 : 2)}m`;
  if (abs >= 10_000) return `${Math.round(n / 1000)}k`;
  return Math.round(n).toLocaleString();
}
