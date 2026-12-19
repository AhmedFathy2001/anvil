// Look up, before anyone types (lib/recruit, lib/recruitRules): Players shows the viewer's clan's
// busiest this week and the top of Anvil; Clans shows clans taking members that fit the viewer, then
// the most active. And the recruiting card on a clan's card: its account-type mix, whether you meet
// it, and "Ask to join on Anvil" (opens /clans?ask=<slug> in the browser). Pure.
//
// The mix bar is the plugin's existing `segs` node: ten equal cells, each one type's colour, so no
// plugin change is needed to draw it. The same mix is also written out in words under it.

import { mixCells, mixLine, TYPE_COLOR, type AccountMix, type Fit } from '@/lib/recruitRules';
import { type Node, col, gap, icon, muted, row, text } from './nodes';
import { CARD_W, GREEN, CORAL, link, section, small, title } from './sections';

export interface LookupClanRow {
  slug: string;
  name: string;
  members: number;
  /** "Raids, evenings" or the tagline. */
  line: string | null;
  mix: AccountMix | null;
}

export interface LookupPlayerRow {
  rsn: string;
  /** "+4.1m xp". */
  value: string;
  /** "Ironman, Iron Forge". */
  line: string | null;
}

function mixSegs(mix: AccountMix | null): Node | null {
  if (!mix || !mix.parts.length) return null;
  return { t: 'segs', c: mixCells(mix, 10).map((t) => TYPE_COLOR[t]), h: 5, tip: mixLine(mix, 5) };
}

function clanRow(c: LookupClanRow): Node {
  return col(
    [
      row(text(c.name, 'white', { font: 'bold' }), undefined, small(c.members.toLocaleString('en-US'), '#ffcf40'), { gap: 6 }),
      c.line ? small(c.line, 'muted', { wrap: CARD_W }) : null,
      mixSegs(c.mix),
    ],
    { bg: 'raised', inset: 7, rad: 4, gap: 3, tip: `Open ${c.name}`, on: { a: 'load', v: 'clan', args: { slug: c.slug } } } as Partial<Extract<Node, { t: 'col' }>>,
  );
}

function playerRow(p: LookupPlayerRow, i: number): Node {
  return col(
    [
      row(
        row(text(String(i + 1), 'muted', { font: 'small', w: 14 }), undefined, text(p.rsn, 'white', { font: 'bold', who: p.rsn }), { gap: 6 }),
        undefined,
        small(p.value, '#ffcf40'),
        { gap: 6 },
      ),
      p.line ? small(p.line, 'muted') : null,
    ],
    { bg: 'raised', inset: 7, rad: 4, gap: 2, tip: `Look up ${p.rsn}`, on: { a: 'lookup', rsn: p.rsn } } as Partial<Extract<Node, { t: 'col' }>>,
  );
}

const head = (s: string): Node => text(s.toUpperCase(), 'brand', { font: 'small' });

/** Players, before typing. */
export function lookupPlayersUi(clanName: string | null, clanTop: LookupPlayerRow[], anvilTop: LookupPlayerRow[]): Node {
  const parts: (Node | null)[] = [];
  if (clanName && clanTop.length) {
    parts.push(head(`${clanName} this week`), ...clanTop.map(playerRow), gap(6));
  }
  if (anvilTop.length) parts.push(head('Top of Anvil this week'), ...anvilTop.map(playerRow));
  if (!parts.length) parts.push(muted('Search a player by name.'));
  else parts.push(gap(4), muted('Or search any player by name.', { font: 'small' }));
  return col(parts, { gap: 4 });
}

/** Clans, before typing. `fits` already sorted to the viewer; `signedIn` false asks them to sign in for the fit. */
export function lookupClansUi(fits: LookupClanRow[], active: LookupClanRow[], opts: { checked: boolean }): Node {
  const parts: (Node | null)[] = [];
  if (fits.length) {
    parts.push(head(opts.checked ? 'Taking members, fits you' : 'Taking members'), ...fits.map(clanRow), gap(6));
  }
  if (active.length) parts.push(head('Most active this week'), ...active.map(clanRow));
  if (!parts.length) parts.push(muted('Search a clan by name.'));
  else parts.push(gap(4), muted('Or search any clan by name.', { font: 'small' }));
  return col(parts, { gap: 4 });
}

/** On a clan's card: taking members, the mix, whether you meet it, and the way to ask. */
export function clanRecruitUi(r: {
  slug: string;
  recruiting: boolean;
  mix: AccountMix | null;
  reqLine: string | null;
  fit: Fit | null;
  /** The viewer's open request here, if any. */
  asked: boolean;
}): Node {
  const known = r.mix && r.mix.known > 0 ? `${mixLine(r.mix)} (from ${r.mix.known} of ${r.mix.total})` : null;
  const fitLine = r.fit
    ? r.fit.lines.length === 0
      ? { ok: true as boolean | null, text: 'Asks for nothing in particular' }
      : { ok: r.fit.meets ? true : r.fit.lines.some((l) => l.ok === false) ? false : null, text: r.fit.lines.map((l) => l.text).join(', ') }
    : null;
  const fitHead = (ok: boolean | null) => (ok ? 'You meet it' : ok === false ? 'Not yet' : 'Anvil can’t tell yet');
  const fitColor = (ok: boolean | null) => (ok ? GREEN : ok === false ? CORAL : 'muted');
  return section(
    [
      row(title(r.recruiting ? 'Taking members' : 'Not taking members'), undefined, undefined),
      mixSegs(r.mix),
      known ? small(known, 'muted', { wrap: CARD_W }) : null,
      fitLine
        ? row(
            fitLine.ok === null ? undefined : icon({ glyph: fitLine.ok ? 'check' : 'close', w: 10, h: 10, color: fitColor(fitLine.ok) }),
            col([text(fitHead(fitLine.ok), fitColor(fitLine.ok), { font: 'small' }), small(fitLine.text, 'muted', { wrap: CARD_W })], { gap: 1 }),
            undefined,
            { gap: 6 },
          )
        : r.reqLine
          ? small(`Asks for: ${r.reqLine}`, 'muted', { wrap: CARD_W })
          : null,
      r.recruiting
        ? r.asked
          ? small('You asked. Their answer comes on Anvil.', 'muted')
          : link('Ask to join on Anvil', { a: 'site', path: `/clans?ask=${encodeURIComponent(r.slug)}` }, 'Opens the form in your browser')
        : null,
    ],
    { gap: 5 },
  );
}
