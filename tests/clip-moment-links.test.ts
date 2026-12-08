import { test } from 'node:test';
import assert from 'node:assert/strict';

import { linkClipsToMoments } from '../src/lib/clipMomentLinks';

const at = (iso: string) => Date.parse(iso);
const moment = (id: number, kind: string, itemName: string | null, occurredAt: string, source: string | null = null) => ({ id, kind, itemName, source, occurredAt });

test('a drop links to the clip naming it close in time', () => {
  const links = linkClipsToMoments(
    [moment(1, 'unique', 'Twisted bow', '2026-12-08T10:00:00Z'), moment(2, 'unique', 'Twisted bow', '2026-12-08T11:00:00Z')],
    [{ id: 9, anchors: [{ kind: 'drop', text: 'received a drop: Twisted bow', at: at('2026-12-08T10:00:20Z') }] }],
  );
  assert.deepEqual(links, { 1: 9 });
});

test('the wrong item or kind does not link', () => {
  const links = linkClipsToMoments(
    [moment(1, 'unique', 'Dragon claws', '2026-12-08T10:00:00Z'), moment(2, 'pet', 'Vorki', '2026-12-08T10:00:00Z')],
    [{ id: 9, anchors: [{ kind: 'drop', text: 'received a drop: Twisted bow', at: at('2026-12-08T10:00:00Z') }] }],
  );
  assert.deepEqual(links, {});
});

test('PK loot links to the kill clip of that player', () => {
  const links = linkClipsToMoments(
    [moment(1, 'loot', 'Ancestral hat', '2026-12-08T10:00:05Z', 'Zezima')],
    [{ id: 4, anchors: [{ kind: 'pk', text: 'killed Zezima', at: at('2026-12-08T10:00:00Z') }] }],
  );
  assert.deepEqual(links, { 1: 4 });
});
