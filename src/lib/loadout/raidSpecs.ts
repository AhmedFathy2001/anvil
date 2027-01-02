// Which special attack weapons a raid is worth, by the seconds they save. PURE.
//
// The Tombs of Amascut fills the special bar after every boss, so each room is its own sum: what the bar
// buys there, spent on whichever of the carried weapons takes the most off the fight. A drain counts for
// the faster fight that follows, a hard hit for its damage, and both pay for their swing. Every set of
// weapons the plan has room for is tried, each one against the slot it takes.

/** One weapon's special in one phase. */
export interface SpecUse {
  /** Special attack energy. */
  cost: number;
  /** Seconds of your own attacks it takes the place of. */
  swing: number;
  /** Mean damage. */
  damage: number;
  /** A drain: the phase's seconds after one, two, three of them. Empty for a weapon that only hits. */
  left: number[];
}

export interface RoomPhase {
  /** Seconds the phase takes, and the hitpoints dealt in it. */
  seconds: number;
  damage: number;
  uses: Map<number, SpecUse>;
}

export interface ChooseOptions {
  /** The most weapons brought for their special. */
  most: number;
  /** Seconds a slot has to be worth. */
  slotWorth: number;
  /** Seconds the whole bar takes to fill. */
  barSeconds: number;
  /** Weapons carried anyway: no slot of their own. */
  free: Set<number>;
}

export interface ChosenSpecs {
  picks: { id: number; why: string }[];
  /** Seconds saved over the raid. */
  saved: number;
}

/** Energy is counted in twentieths of a bar. */
const STEP = 5;
/** Seconds a special has to save to be worth saying, and a weapon carried anyway to be named for it. */
const LEAST = 1;
const LEAST_CARRIED = 3;

interface Spend {
  saved: number;
  energy: number;
  drain: number | null;
  hit: number | null;
}

/** Every way to spend energy in one phase with these weapons: some drains first, then hard hits. */
function spends(p: RoomPhase, set: number[], energy: number): Spend[] {
  const out: Spend[] = [];
  const carried = set.flatMap((id) => (p.uses.has(id) ? [{ id, u: p.uses.get(id)! }] : []));
  const openers = [null, ...carried.filter((c) => c.u.left.length)];
  for (const d of openers)
    for (let n = d ? 1 : 0; n <= (d ? d.u.left.length : 0); n++) {
      const used = d ? n * d.u.cost : 0;
      if (used > energy) break;
      const seconds = d ? d.u.left[n - 1] : p.seconds;
      const dealt = d ? n * d.u.damage : 0;
      const after = (damage: number, swings: number) => p.seconds - (seconds * Math.max(0, p.damage - damage)) / p.damage - swings;
      const swings = d ? n * d.u.swing : 0;
      if (d) out.push({ saved: after(dealt, swings), energy: used, drain: d.id, hit: null });
      for (const h of carried)
        for (let k = 1; used + k * h.u.cost <= energy && dealt + (k - 1) * h.u.damage < p.damage; k++)
          out.push({ saved: after(dealt + k * h.u.damage, swings + k * h.u.swing), energy: used + k * h.u.cost, drain: d?.id ?? null, hit: h.id });
    }
  return out.filter((s) => s.saved >= LEAST);
}

/** The best a room's bar buys with these weapons. */
function bestRoom(phases: RoomPhase[], set: number[], barSeconds: number): { saved: number; used: { phase: RoomPhase; spend: Spend }[] } {
  const whole = phases.reduce((n, p) => n + p.seconds, 0);
  const total = Math.floor((100 + (100 * whole) / barSeconds) / STEP);
  let best: { saved: number; used: { phase: RoomPhase; spend: Spend }[] }[] = Array.from({ length: total + 1 }, () => ({ saved: 0, used: [] }));
  for (const phase of phases) {
    // No phase can spend more than a full bar and what comes back during it.
    const options = spends(phase, set, 100 + (100 * phase.seconds) / barSeconds);
    best = best.map((cur, e) => {
      let top = cur;
      for (const spend of options) {
        const rest = e - Math.ceil(spend.energy / STEP);
        if (rest >= 0 && best[rest].saved + spend.saved > top.saved) top = { saved: best[rest].saved + spend.saved, used: [...best[rest].used, { phase, spend }] };
      }
      return top;
    });
  }
  return best[total];
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export function chooseSpecs(rooms: { name: string; phases: RoomPhase[] }[], o: ChooseOptions): ChosenSpecs {
  const ids = [...new Set(rooms.flatMap((r) => r.phases.flatMap((p) => [...p.uses.keys()])))];
  const sets: number[][] = [[]];
  const grow = (from: number, set: number[]) => {
    for (let i = from; i < ids.length; i++) {
      const next = [...set, ids[i]];
      sets.push(next);
      if (next.length < o.most) grow(i + 1, next);
    }
  };
  if (o.most > 0) grow(0, []);
  const memo = new Map<string, ReturnType<typeof bestRoom>>();
  let best: { set: number[]; saved: number; net: number; plans: ReturnType<typeof bestRoom>[] } = { set: [], saved: 0, net: 0, plans: [] };
  for (const set of sets) {
    const plans = rooms.map((r, i) => {
      // A weapon with no use in this room changes nothing in it.
      const here = set.filter((id) => r.phases.some((p) => p.uses.has(id)));
      const key = `${i}:${here.join(',')}`;
      if (!memo.has(key)) memo.set(key, bestRoom(r.phases, here, o.barSeconds));
      return memo.get(key)!;
    });
    const saved = plans.reduce((n, p) => n + p.saved, 0);
    const net = saved - set.reduce((n, id) => n + (o.free.has(id) ? LEAST_CARRIED : o.slotWorth), 0);
    if (net > best.net + 1e-9) best = { set, saved, net, plans };
  }
  const used = best.plans.flatMap((p, i) => p.used.map((u) => ({ ...u, boss: rooms[i].name })));
  const picks = best.set
    .map((id) => {
      const drains = used.filter((u) => u.spend.drain === id);
      const hits = used.filter((u) => u.spend.hit === id && u.spend.drain !== id);
      const at = (us: typeof used) => list([...new Set(us.map((u) => u.boss))]);
      const first = used.findIndex((u) => u.spend.drain === id || u.spend.hit === id);
      return { id, first, opens: drains.length ? 0 : 1, why: `spec: ${[...(drains.length ? [`a Defence drain on ${at(drains)}`] : []), ...(hits.length ? [`big hits on ${at(hits)}`] : [])].join(', ')}` };
    })
    .filter((p) => p.first >= 0)
    .sort((a, b) => a.first - b.first || a.opens - b.opens)
    .map(({ id, why }) => ({ id, why }));
  return { picks, saved: best.saved };
}
