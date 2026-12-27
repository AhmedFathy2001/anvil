// The item ids a tile row names, read off its JSON columns.

export function parseNumberArray(raw: string | null | undefined): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is number => typeof v === 'number') : [];
  } catch {
    return [];
  }
}

export function parseItemRequirements(raw: string | null | undefined): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((r) => (r && typeof r === 'object' ? (r as { itemId?: unknown }).itemId : null))
      .filter((v): v is number => typeof v === 'number');
  } catch {
    return [];
  }
}
