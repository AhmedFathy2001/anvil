'use client';

import { useState } from 'react';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import SettingsCard from './SettingsCard';

/**
 * The recap's Lottery Winner award: which tile is the jackpot (tiles.lottery). It was a switch in every
 * tile's editor, though it does nothing until the recap. Several can be picked, as before; it never
 * touches scoring. Saves as it is picked.
 */
export default function LuckyTilePanel({ eventId, tiles }: { eventId: number; tiles: { id: number; label: string; lottery: boolean }[] }) {
  const [picked, setPicked] = useState<number[]>(() => tiles.filter((t) => t.lottery).map((t) => t.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(tiles.map((t) => [t.id, t.label]));

  async function set(tileId: number, lottery: boolean) {
    setBusy(true);
    setError(null);
    const res = await clanFetch(`/api/events/${eventId}/tiles`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tileId, lottery }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const data = res ? await res.json().catch(() => ({})) : {};
      setError(data.error ?? 'That did not save.');
      return;
    }
    setPicked((p) => (lottery ? [...p, tileId] : p.filter((id) => id !== tileId)));
  }

  return (
    <SettingsCard
      id="lucky-tile"
      title="Pick the lucky tile"
      description="A pure-luck jackpot. Whoever lands it wins the Lottery Winner award in the recap. It doesn’t change scoring."
    >
      {picked.length > 0 && (
        <ul className="mb-3 space-y-1.5">
          {picked.map((id) => (
            <li key={id} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 break-words">{byId.get(id)}</span>
              <button type="button" disabled={busy} onClick={() => void set(id, false)} className="min-h-10 shrink-0 px-2 text-[13px] text-text-muted hover:text-foreground disabled:opacity-50 sm:min-h-8">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <Select
        value=""
        onChange={(v) => v && void set(Number(v), true)}
        disabled={busy}
        placeholder={picked.length > 0 ? 'Add another tile' : 'No lucky tile. Pick one'}
        ariaLabel="Pick the lucky tile"
        options={tiles.filter((t) => !picked.includes(t.id)).map((t) => ({ value: String(t.id), label: t.label }))}
      />
      {error && <p className="mt-2 text-[12.5px] text-red-400">{error}</p>}
    </SettingsCard>
  );
}
