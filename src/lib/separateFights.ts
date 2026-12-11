// Drop-table sources that are a separate, harder fight of a boss: "Duke Sucellus (awakened)". The
// wiki files them on the boss's own page; scripts/build-drops-dataset.mjs (separateFightKey) gives
// them their own key, named like the game's kill-count line and the site's counters, because they
// roll their own rates and keep their own kill count. Nothing may fold them into the base boss's
// rates. Only where a fight cannot be told apart (an unlock line names the item, not the kill) do
// they stand for the boss itself, through baseFightName.

import npcDrops from '@/data/npcDrops.json';

const SEPARATE_FIGHT = /\s*\(awakened\)$/i;

let keys: Set<string> | null = null;
const knownSource = (name: string) => (keys ??= new Set(Object.keys(npcDrops).map((k) => k.toLowerCase()))).has(name.toLowerCase());

/** True for a separate fight's key ("Vardorvis (awakened)"). */
export function isSeparateFight(source: string): boolean {
  return SEPARATE_FIGHT.test(source.trim());
}

/**
 * The boss a source belongs to: "Leviathan (awakened)" → "The Leviathan" (the game drops the article
 * on the awakened line, the wiki page keeps it). Any other source comes back as given.
 */
export function baseFightName(source: string): string {
  const s = source.trim();
  if (!isSeparateFight(s)) return s;
  const plain = s.replace(SEPARATE_FIGHT, '');
  return !knownSource(plain) && knownSource(`The ${plain}`) ? `The ${plain}` : plain;
}
