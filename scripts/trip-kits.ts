// What players bring to a trip, combined (lib/tripKits): `npx tsx scripts/trip-kits.ts toa`.
// Says only how many people were seen until there are enough of them.
import { getItemMapping } from '../src/lib/osrsItems';
import { combinedKits, MIN_PEOPLE } from '../src/lib/tripKits';

async function main() {
  const names = new Map((await getItemMapping()).map((m) => [m.id, m.gameName ?? m.name]));
  for (const content of process.argv.slice(2).length ? process.argv.slice(2) : ['toa', 'tob', 'cox', 'nex']) {
    const got = await combinedKits(content, (id) => names.get(id) ?? `Item ${id}`);
    console.log(`\n${content}: ${got.people} people${got.items ? '' : ` (needs ${MIN_PEOPLE})`}`);
    for (const it of got.items ?? []) console.log(`  ${String(Math.round(it.share * 100)).padStart(3)}%  ${it.name}${it.each >= 1.5 ? ` x${it.each.toFixed(1)}` : ''}`);
  }
}
void main().then(() => process.exit(0));
