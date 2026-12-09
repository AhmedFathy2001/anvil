// A wooden ship for the battleship board (lib/gameModes/battleship), drawn to span `len` squares:
// hull, deck planks, cannons, cabin, sails and the team's flag. Damaged squares burn; a sunk ship
// sits low in the water under smoke. Pure SVG, so it scales to whatever box the grid gives it.
// The flames flicker (CSS below), and stand still for anyone who asked for less motion.

export const BATTLESHIP_SHIP_CSS = `
@keyframes bsShipFlick{0%,100%{transform:scale(1,1)}50%{transform:scale(.9,.78)}}
.bs-shipflame{transform-box:fill-box;transform-origin:50% 100%;animation:bsShipFlick .5s ease-in-out infinite}
@media (prefers-reduced-motion:reduce){.bs-shipflame{animation:none}}
`;

export default function BattleshipShip({
  len,
  vertical = false,
  sunk = false,
  hits = [],
  patches = [],
  flag = '#e0aa1e',
  ghost = false,
}: {
  len: number;
  vertical?: boolean;
  sunk?: boolean;
  /** Squares along the ship (0 = bow end at the top-left) that are burning. */
  hits?: number[];
  /** Squares along the ship that were patched. */
  patches?: number[];
  flag?: string;
  /** Drawn faint: a staff reveal or a fleet shown after the end. */
  ghost?: boolean;
}) {
  const L = Math.max(2, Math.min(6, len));
  const W = L * 100;
  const hullD = `M12 26 Q12 13 28 13 L${W - 72} 13 Q${W - 14} 19 ${W - 3} 50 Q${W - 14} 81 ${W - 72} 87 L28 87 Q12 87 12 74 Z`;
  const deckD = `M22 31 Q22 23 32 23 L${W - 76} 23 Q${W - 30} 29 ${W - 18} 50 Q${W - 30} 71 ${W - 76} 77 L32 77 Q22 77 22 69 Z`;
  const wakeD = `M${W - 1} 44 Q${W + 10} 50 ${W - 1} 56 M8 30 Q-6 50 8 70`;
  const cannons: { x: number; y: number }[] = [];
  for (let i = 1; i < L; i++) cannons.push({ x: i * 100 - 12, y: 7 }, { x: i * 100 - 12, y: 86 });
  const mastXs = L === 2 ? [128] : Array.from({ length: L - 1 }, (_, i) => (i + 1) * 100 + 40);
  const hull = sunk ? '#3b2019' : '#6e4222';
  const deck = sunk ? '#5a3b2c' : '#b88a55';
  const plank = sunk ? '#3b2a20' : '#8f6438';
  const cabin = sunk ? '#3b2019' : '#7c4b27';
  const sail = sunk ? '#7d7466' : '#f1e6cc';
  const label = `${sunk ? 'Sunk ship' : 'Ship'}, ${L} squares${hits.length ? `, ${hits.length} hit` : ''}`;
  return (
    <svg
      viewBox={vertical ? `0 0 100 ${W}` : `0 0 ${W} 100`}
      preserveAspectRatio="xMidYMid meet"
      className="h-full w-full overflow-visible"
      role="img"
      aria-label={label}
      style={ghost ? { opacity: 0.55 } : undefined}
    >
      <g transform={vertical ? 'translate(100 0) rotate(90)' : undefined}>
        <g opacity={sunk ? 0.8 : 1}>
          <ellipse cx={W / 2} cy={56} rx={W / 2 - 4} ry={38} fill="rgba(0,0,0,.32)" />
          {!sunk && <path d={wakeD} fill="none" stroke="rgba(230,245,255,.55)" strokeWidth={3} strokeLinecap="round" />}
          <path d={hullD} fill={hull} stroke="#2a170a" strokeWidth={3} />
          <path d={deckD} fill={deck} />
          {[37, 50, 63].map((y) => (
            <line key={y} x1={30} x2={W - 44} y1={y} y2={y} stroke={plank} strokeWidth={1.5} />
          ))}
          {cannons.map((k, i) => (
            <rect key={i} x={k.x} y={k.y} width={14} height={7} rx={2} fill="#262626" />
          ))}
          <rect x={24} y={31} width={32} height={38} rx={5} fill={cabin} stroke="#2a170a" strokeWidth={2} />
          <rect x={31} y={38} width={6} height={6} rx={1} fill="#ffd35c" opacity={0.8} />
          <rect x={31} y={56} width={6} height={6} rx={1} fill="#ffd35c" opacity={0.8} />
          <rect x={4} y={43} width={12} height={14} rx={1} fill={flag} stroke="#2a170a" strokeWidth={1.5} />
          {mastXs.map((x) => (
            <g key={x}>
              <path d={`M${x - 8} 6 Q${x + 18} 50 ${x - 8} 94 L${x - 13} 94 Q${x + 6} 50 ${x - 13} 6 Z`} fill={sail} stroke="#a88f63" strokeWidth={2} />
              <line x1={x - 9} x2={x - 9} y1={4} y2={96} stroke="#4a2e16" strokeWidth={4} strokeLinecap="round" />
              <circle cx={x} cy={50} r={6} fill="#4a2e16" />
            </g>
          ))}
          {patches.map((p) => (
            <g key={`p${p}`} transform={`translate(${(p + 0.5) * 100 - 22} 32)`}>
              <rect x={4} y={6} width={36} height={8} rx={1} fill="#a7824c" stroke="#4a2e16" transform="rotate(-8 22 10)" />
              <rect x={4} y={16} width={36} height={8} rx={1} fill="#c59a5c" stroke="#4a2e16" transform="rotate(6 22 20)" />
            </g>
          ))}
        </g>
        {sunk && (
          <g>
            <path d={`M0 56 Q${W * 0.25} 46 ${W * 0.5} 56 T${W} 56 V104 H0 Z`} fill="#0e3a57" opacity={0.7} />
            <circle cx={W * 0.45} cy={30} r={14} fill="#6b6f75" opacity={0.55} />
            <circle cx={W * 0.55} cy={18} r={10} fill="#6b6f75" opacity={0.4} />
          </g>
        )}
        {!sunk &&
          hits.map((h) => (
            <g key={`h${h}`} transform={`translate(${(h + 0.5) * 100} 50)`}>
              <circle cx={0} cy={4} r={20} fill="rgba(240,120,40,.25)" />
              <g className="bs-shipflame">
                <path d="M0 -26c6 9 13 13 13 22a13 13 0 0 1-26 0c0-6 4-9 6-15 1 4 3 6 4 6-1-5 0-9 3-13z" fill="#f08a3c" />
                <path d="M0 -12c3 4 7 7 7 11a7 7 0 0 1-14 0c0-3 3-4 3-7 1 3 3 3 3 3 0-3 0-4 1-7z" fill="#ffd35c" />
              </g>
            </g>
          ))}
      </g>
    </svg>
  );
}
