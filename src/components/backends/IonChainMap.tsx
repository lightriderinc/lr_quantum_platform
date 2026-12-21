"use client";

import { useState } from "react";

// SVG units.
const WIDTH = 680;
const HEIGHT = 215;
const CHAIN_Y = 175;
const MARGIN = 25;
const RADIUS = 6;

type Pair = [number, number];

// Example arcs as fractions of the chain, so they scale with the qubit count.
// On a 36-qubit Forte they are 0-35, 3-17, 10-12 and 20-30.
const EXAMPLES: Pair[] = [
  [0, 1],
  [3 / 35, 17 / 35],
  [10 / 35, 12 / 35],
  [20 / 35, 30 / 35],
];

/**
 * Qubit map for a trapped-ion device with all-to-all connectivity: the ions
 * in one chain with a few example connections. Drawing every pair would be
 * unreadable (630 on a 36-qubit Forte), so pointing at an ion, or tapping it,
 * shows that ion's connections instead. Only render this for a device whose
 * pairs are all connected.
 */
export default function IonChainMap({ qubits }: { qubits: number }) {
  const [selected, setSelected] = useState<number | null>(null);
  if (qubits < 2) return null;

  const last = qubits - 1;
  const spacing = (WIDTH - 2 * MARGIN) / last;
  const x = (ion: number) => MARGIN + ion * spacing;
  const ions = Array.from({ length: qubits }, (_, i) => i);

  const pairs: Pair[] =
    selected === null
      ? EXAMPLES.map(([a, b]): Pair => [Math.round(a * last), Math.round(b * last)]).filter(([a, b]) => a !== b)
      : ions.filter((i) => i !== selected).map((i): Pair => [Math.min(i, selected), Math.max(i, selected)]);

  // Half-ellipse between two ions. Longer arcs are taller, so they clear the ions in between.
  const arc = ([a, b]: Pair) => {
    const rx = (x(b) - x(a)) / 2;
    const ry = 12 + (138 * (b - a)) / last;
    const y = CHAIN_Y - RADIUS;
    return `M ${x(a)} ${y} A ${rx} ${ry} 0 0 1 ${x(b)} ${y}`;
  };

  return (
    <div>
      <p className="text-xs text-gray-500">
        {selected === null
          ? `${qubits} ions in one chain, all-to-all (${(qubits * last) / 2} pairs). Point at an ion to see its connections.`
          : `Qubit ${selected}: connected to all ${last} other qubits`}
      </p>
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="w-full min-w-[480px] text-blue-600"
          role="img"
          aria-label={`${qubits} ions in a chain with all-to-all connectivity`}
          onMouseLeave={() => setSelected(null)}
        >
          {pairs.map((pair, i) => (
            <path
              key={i}
              d={arc(pair)}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeOpacity={selected === null ? 0.75 : 0.5}
            />
          ))}
          {ions.map((i) => (
            <g key={i} className="cursor-pointer" onMouseEnter={() => setSelected(i)} onClick={() => setSelected(i)}>
              <circle cx={x(i)} cy={CHAIN_Y} r={i === selected ? 8 : RADIUS} fill="currentColor" />
              {/* Larger invisible target, so there are no gaps between ions. */}
              <rect x={x(i) - spacing / 2} y={CHAIN_Y - 14} width={spacing} height={28} fill="transparent" />
            </g>
          ))}
          {[0, last].map((i) => (
            <text key={i} x={x(i)} y={CHAIN_Y + 28} textAnchor="middle" fontSize={12} className="fill-gray-500">
              {i}
            </text>
          ))}
        </svg>
      </div>
      <p className="text-xs text-gray-500">
        Arcs are example pairs: any two ions can run a gate. Median errors: see Characterization below.
      </p>
    </div>
  );
}
