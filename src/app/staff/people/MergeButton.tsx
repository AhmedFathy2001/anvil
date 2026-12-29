'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { useDialog } from '@/components/Confirm';
import type { PersonHit } from '@/lib/platformView';
import { BTN } from '../_components/ui';
import MergePeopleDialog from './MergePeopleDialog';

/** Fold one person into another, with one side (or both, from a possible duplicate) already picked. */
export default function MergeButton({ source, target = null, viewerPlayerId, label = 'Merge', className = BTN, goTo = false }: { source: number | null; target?: number | null; viewerPlayerId: number | null; label?: string; className?: string; /** Open the kept person afterwards: this page's own person is gone. */ goTo?: boolean }) {
  const router = useRouter();
  const { notify } = useDialog();
  const [sides, setSides] = useState<{ source: PersonHit | null; target: PersonHit | null } | null>(null);
  const [busy, setBusy] = useState(false);

  async function load(id: number | null): Promise<PersonHit | null> {
    if (id == null) return null;
    const res = await fetch(`/api/staff/people/search?q=${encodeURIComponent(`#${id}`)}`);
    const hits = res.ok ? ((await res.json()) as { results: PersonHit[] }).results : [];
    return hits.find((h) => h.playerId === id) ?? null;
  }

  async function open() {
    setBusy(true);
    try {
      let [a, b] = await Promise.all([load(source), load(target)]);
      // The one that goes is the one without a login, when only one has it.
      if (a && b && a.userId != null && b.userId == null) [a, b] = [b, a];
      setSides({ source: a, target: b });
    } catch {
      notify('Could not reach the server.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" disabled={busy} onClick={() => void open()} className={className}>
        {label}
      </button>
      {sides && (
        <MergePeopleDialog
          initialSource={sides.source}
          initialTarget={sides.target}
          viewerPlayerId={viewerPlayerId}
          onClose={() => setSides(null)}
          onMerged={(message, keptId) => {
            setSides(null);
            notify(message);
            if (goTo) router.push(`/staff/people/${keptId}`); // clan-prefix: platform -- /staff lives on the apex
            else router.refresh();
          }}
        />
      )}
    </>
  );
}
