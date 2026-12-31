'use client';

// The tile generator: a full board (or a Point Hunt's ladders), or one tile at a time. Over the whole
// screen, or straight on the page (`inline`) while the board is still empty.
// It deals in the browser and saves nothing until the host adds the tiles, through the same import
// every other add tool uses.

import { useCallback, useEffect, useState } from 'react';
import { useDialog } from '@/components/Confirm';
import DialogFrame from '@/components/DialogFrame';
import { toClanTiers } from '@/lib/boardGen/deal';
import type { GeneratorData } from '@/lib/boardGen/types';
import { clanFetch } from '@/lib/clanFetch';
import type { TileCsvRow } from '@/lib/csvTiles';
import BoardTab from './BoardTab';
import LadderTab from './LadderTab';
import OneTileTab from './OneTileTab';
import { btn, Seg } from '@/components/boardGen/parts';

export interface GeneratedSummary {
  created: number;
  applied: number;
  ignored: number;
  label: string;
  /** Set when the tiles took the place of the list that was there. */
  replaced?: number;
  /** Of that list, the ones with prize money on them, which stay. */
  kept?: number;
}

type Tab = 'all' | 'one';

export default function GenerateTiles({ eventId, noun, inline = false, onClose, onCreated }: { eventId: number; noun: string; inline?: boolean; onClose: () => void; onCreated: (s: GeneratedSummary) => void | Promise<void> }) {
  const [data, setData] = useState<GeneratorData | null>(null);
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  const [tab, setTab] = useState<Tab>('all');
  const [dirty, setDirty] = useState(false);
  const { confirm } = useDialog();
  const [busy, setBusy] = useState(false);
  const [seed] = useState(() => 1 + Math.floor(Math.random() * 2_000_000_000));

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await clanFetch(`/api/admin/events/${eventId}/generator`);
        const body = await res.json().catch(() => ({}));
        if (!live) return;
        if (res.ok) setData(body as GeneratorData);
        else setError(body.error || 'Could not load the generator.');
      } catch {
        if (live) setError('Could not load the generator. Check your connection.');
      }
    })();
    return () => {
      live = false;
    };
  }, [eventId, tries]);

  const tiers = data?.tiers;
  const send = useCallback(async (rows: TileCsvRow[], label: string, replace = false): Promise<boolean> => {
    setBusy(true);
    setError('');
    try {
      const res = await clanFetch(`/api/events/${eventId}/tiles/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: toClanTiers(rows, tiers ?? []), ...(replace ? { replace: true } : { append: true }) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || 'Could not add the tiles. Nothing was saved.');
        return false;
      }
      await onCreated({ created: body.created ?? 0, applied: body.applied ?? 0, ignored: body.ignored ?? 0, label, ...(replace ? { replaced: body.replaced ?? 0, kept: body.kept ?? 0 } : {}) });
      return true;
    } catch {
      setError('Could not add the tiles. Check your connection, then look at the board before trying again.');
      return false;
    } finally {
      setBusy(false);
    }
  }, [eventId, onCreated, tiers]);

  const addAll = async (rows: TileCsvRow[], label: string, replace = false) => {
    const old = data?.replace?.tiles ?? 0;
    if (replace && !(await confirm({
      title: `Replace your ${old} ${old === 1 ? noun : `${noun}s`} with ${rows.length} new ones?`,
      body: 'The old ones go for good, with any changes made to them. Missions stay, and so does anything with a prize on it. To keep a copy, close this and download the list first.',
      confirmLabel: `Replace ${old === 1 ? 'it' : 'them'}`,
      tone: 'danger',
    }))) return;
    // On the page itself it goes when the board has tiles; closing it there would remember it as hidden.
    if ((await send(rows, label, replace)) && !inline) onClose();
  };
  const addOne = async (rows: TileCsvRow[], label: string) => {
    const ok = await send(rows, label);
    // One fewer square to fill. The board itself is read again the next time this opens.
    if (ok) setData((d) => d && { ...d, room: Math.max(0, d.room - 1) });
    return ok;
  };

  const whole = data?.shape === 'grid' ? 'Whole board' : 'Whole list';
  const open = !!data && (data.room > 0 || data.replace != null);
  const tabs = data && open && (
    <Seg<Tab> label="What to generate" value={tab} options={[['all', whole], ['one', `One ${noun}`]]} onChange={(t) => { setTab(t); setDirty(false); }} />
  );
  const body = (
    <>
      {error && (
        <p role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-red-400/40 bg-red-400/[0.08] p-3 text-sm">
          {error}
          {!data && <button type="button" onClick={() => { setError(''); setTries(tries + 1); }} className={btn}>Try again</button>}
        </p>
      )}
      {!data && !error && <p className="py-16 text-center text-sm text-text-muted">Pricing a few hundred tasks...</p>}
      {data && !open && tab === 'all' && <p className="py-10 text-sm">Every square has a tile. Make the board bigger, or open a {noun} to replace it.</p>}
      {data && open && tab === 'all' && (data.shape === 'ladders'
        ? <LadderTab data={data} seed={seed} busy={busy} onAdd={addAll} onDirty={setDirty} />
        : <BoardTab data={data} noun={noun} seed={seed} busy={busy} onAdd={addAll} onDirty={setDirty} />)}
      {data && tab === 'one' && <OneTileTab data={data} noun={noun} seed={seed} busy={busy} onAdd={addOne} />}
    </>
  );
  if (inline) {
    return (
      <section aria-labelledby="generate-title" className="rounded-xl border border-gold/40 bg-card-bg p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 id="generate-title" className="text-lg font-bold">{data?.shape === 'ladders' ? 'This list is empty. Here is one to start from' : 'This board is empty. Start from a theme'}</h3>
          <div className="flex flex-wrap items-center gap-2">
            {tabs}
            <button type="button" onClick={onClose} className={btn}>Hide</button>
          </div>
        </div>
        {body}
      </section>
    );
  }
  return (
    <DialogFrame
      dirty={dirty && tab === 'all' && !busy}
      onClose={onClose}
      ariaLabel="Generate tiles"
      overlayClassName="fixed inset-0 z-[60] overflow-y-auto bg-black/70 sm:p-4"
      panelClassName="relative mx-auto min-h-full w-full max-w-6xl bg-card-bg sm:rounded-2xl sm:border sm:border-card-border"
    >
      {(requestClose) => (
        <>
          <header className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-card-border px-4 py-3 sm:px-6">
            <h2 className="mr-auto text-lg font-bold sm:mr-0">Generate tiles</h2>
            {tabs && <div className="order-last w-full sm:order-none sm:w-auto">{tabs}</div>}
            <button type="button" onClick={requestClose} className={`${btn} sm:ml-auto`}>Close</button>
          </header>
          <div className="p-4 sm:p-6">{body}</div>
        </>
      )}
    </DialogFrame>
  );
}
