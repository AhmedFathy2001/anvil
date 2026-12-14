'use client';

import { useCallback, useEffect, useState } from 'react';
import { useModalA11y } from '@/hooks/useModalA11y';
import { clanFetch } from '@/lib/clanFetch';
import Checkbox from '@/components/Checkbox';
import Input from '@/components/Input';
import Select from '@/components/Select';
import { RAID_EFFORT_MODES, parseTileEffortConfig, type TileEffortConfig } from '@/lib/tileEffortConfig';
import { sourcesIncludeRaid } from '@/lib/tileEditorFields';

/**
 * One tile's effort calibration (lib/tileEffortConfig), opened from the Balance panel: the only place
 * it is read. It changes the balance estimate and point suggestions, never how the tile tracks or
 * completes. Saved alone (the tiles route takes a partial update), guarded by the tile's updatedAt.
 */
export default function CalibrateTileDialog({
  eventId,
  tileId,
  label,
  onClose,
  onSaved,
}: {
  eventId: number;
  tileId: number;
  label: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [loaded, setLoaded] = useState<{ updatedAt: string | null; raidSource: boolean } | null>(null);
  const [lockPoints, setLockPoints] = useState(false);
  const [skill, setSkill] = useState('');
  const [hours, setHours] = useState('');
  const [raidMode, setRaidMode] = useState('');
  const [uniqueDen, setUniqueDen] = useState('');
  const [minutes, setMinutes] = useState('');
  const [raidLevel, setRaidLevel] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = useCallback(() => {
    if (!saving) onClose();
  }, [saving, onClose]);
  const ref = useModalA11y<HTMLDivElement>({ onClose: close });

  useEffect(() => {
    let live = true;
    void (async () => {
      const res = await clanFetch(`/api/events/${eventId}/tiles/${tileId}`);
      if (!live) return;
      if (!res.ok) {
        setError('Could not load this tile.');
        return;
      }
      const tile = (await res.json()) as { effortConfig?: string | null; updatedAt?: string | null; tileType?: string; sourceNpcs?: string | null };
      const cfg = parseTileEffortConfig(tile.effortConfig ?? null);
      const sources = (() => {
        try {
          const list = JSON.parse(tile.sourceNpcs ?? '[]');
          return Array.isArray(list) ? list.join(', ') : '';
        } catch {
          return '';
        }
      })();
      setLockPoints(!!cfg?.lockPoints);
      setSkill(cfg?.skillRating != null ? String(cfg.skillRating) : '');
      setHours(cfg?.expectedHours != null ? String(cfg.expectedHours) : '');
      setRaidMode(cfg?.raid?.mode ?? '');
      setUniqueDen(cfg?.raid?.uniqueDenominator != null ? String(cfg.raid.uniqueDenominator) : '');
      setMinutes(cfg?.raid?.completionMinutes != null ? String(cfg.raid.completionMinutes) : '');
      setRaidLevel(cfg?.raid?.raidLevel != null ? String(cfg.raid.raidLevel) : '');
      setLoaded({ updatedAt: tile.updatedAt ?? null, raidSource: tile.tileType === 'drop' && sourcesIncludeRaid(sources) });
    })();
    return () => {
      live = false;
    };
  }, [eventId, tileId]);

  async function save() {
    if (!loaded) return;
    const num = (v: string) => (v.trim() ? Number(v) : null);
    const cfg: TileEffortConfig = {
      lockPoints: lockPoints || null,
      skillRating: num(skill),
      expectedHours: num(hours),
      raid: raidMode
        ? {
            mode: raidMode as NonNullable<TileEffortConfig['raid']>['mode'],
            uniqueDenominator: num(uniqueDen),
            completionMinutes: num(minutes),
            raidLevel: num(raidLevel),
          }
        : null,
    };
    const empty = !cfg.lockPoints && cfg.skillRating == null && cfg.expectedHours == null && !cfg.raid;
    setSaving(true);
    setError(null);
    const res = await clanFetch(`/api/events/${eventId}/tiles`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tileId, baseUpdatedAt: loaded.updatedAt, effortConfig: empty ? null : cfg }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(res.status === 409 ? 'Someone changed this tile meanwhile. Close this and open it again.' : (data.error ?? 'That didn’t save. Try again.'));
      return;
    }
    onSaved();
    onClose();
  }

  const showRaid = loaded?.raidSource || !!raidMode;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6">
      <div className="absolute inset-0 bg-black/75" onClick={close} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="calibrate-title"
        className="relative flex max-h-[min(90vh,760px)] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-card-border bg-card-bg shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-card-border px-5 py-4">
          <div className="min-w-0">
            <h2 id="calibrate-title" className="text-base font-bold text-foreground">
              Calibrate {label}
            </h2>
            <p className="mt-1 text-xs text-text-muted">For the balance estimate and point suggestions only. How the tile counts doesn’t change.</p>
          </div>
          <button type="button" onClick={close} disabled={saving} aria-label="Close" className="shrink-0 rounded-md px-2 py-1 text-lg leading-none text-text-muted hover:text-foreground disabled:opacity-40">
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {!loaded && !error && <p className="text-xs text-text-muted">Loading…</p>}
          {loaded && (
            <>
              <Checkbox checked={lockPoints} onChange={setLockPoints} label="Keep my points" description="Point suggestions skip this tile. For joke or deliberately priced tiles." />
              <div>
                <label className="mb-1 block text-xs text-text-muted">Execution skill premium</label>
                <Select
                  value={skill}
                  onChange={setSkill}
                  ariaLabel="Execution skill premium"
                  options={[
                    { value: '', label: 'Automatic' },
                    { value: '0', label: '0, routine (+0%)' },
                    { value: '1', label: '1, some attention (+5%)' },
                    { value: '2', label: '2, moderate (+10%)' },
                    { value: '3', label: '3, advanced (+15%)' },
                    { value: '4', label: '4, expert (+20%)' },
                    { value: '5', label: '5, elite (+25%)' },
                  ]}
                />
              </div>
              <div>
                <label htmlFor="calibrate-hours" className="mb-1 block text-xs text-text-muted">Expected person-hours</label>
                <Input id="calibrate-hours" type="number" min="0.01" max="100000" step="0.05" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="use the automatic estimate" />
                <p className="mt-1 text-[11px] text-text-muted">Average time to finish it, setup and failed attempts included. For anything the automatic estimate can’t measure.</p>
              </div>
              {showRaid && (
                <div className="space-y-3 border-l border-card-border pl-3">
                  <div>
                    <label className="mb-1 block text-xs text-text-muted">Raid mode used for balancing</label>
                    <Select
                      value={raidMode}
                      onChange={setRaidMode}
                      ariaLabel="Raid mode used for balancing"
                      options={[{ value: '', label: 'Source or clan default' }, ...RAID_EFFORT_MODES.map((m) => ({ value: m.key, label: m.label }))]}
                    />
                  </div>
                  {raidMode && (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <div>
                        <label htmlFor="calibrate-den" className="mb-1 block text-xs text-text-muted">Unique rate, 1 in</label>
                        <Input id="calibrate-den" type="number" min="1.01" step="0.01" value={uniqueDen} onChange={(e) => setUniqueDen(e.target.value)} placeholder="clan default" />
                      </div>
                      <div>
                        <label htmlFor="calibrate-min" className="mb-1 block text-xs text-text-muted">Minutes a raid</label>
                        <Input id="calibrate-min" type="number" min="0.1" step="0.1" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="rate default" />
                      </div>
                      <div>
                        <label htmlFor="calibrate-level" className="mb-1 block text-xs text-text-muted">Raid level</label>
                        <Input id="calibrate-level" type="number" min="0" max="1000" value={raidLevel} onChange={(e) => setRaidLevel(e.target.value)} placeholder="e.g. 400" />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
          {error && <p className="text-xs text-red-400">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-card-border px-5 py-3">
          <button type="button" onClick={close} disabled={saving} className="min-h-9 rounded-lg border border-card-border px-3.5 text-sm text-text-muted hover:text-foreground">
            Cancel
          </button>
          <button type="button" onClick={() => void save()} disabled={!loaded || saving} className="min-h-9 rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark disabled:opacity-50">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
