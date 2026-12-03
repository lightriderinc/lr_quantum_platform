import type { GateColor } from "@/lib/composer/circuit";

// One colour per gate family, shared by the palette and the placed gates so
// a gate looks the same in both places (qBraid-style colour coding, in our
// Tailwind palette): Pauli and H blue, phase gates violet, rotations and
// the square root of X amber, two-qubit gates emerald, measure and barrier
// neutral grey.
export const GATE_COLORS: Record<GateColor, { box: string }> = {
  pauli: { box: "border-sky-500 bg-sky-500 text-white" },
  phase: { box: "border-purple-600 bg-purple-600 text-white" },
  rotation: { box: "border-pink-600 bg-pink-600 text-white" },
  multi: { box: "border-emerald-600 bg-emerald-600 text-white" },
  neutral: { box: "border-gray-700 bg-gray-700 text-white" },
};

/** Two-qubit marks on the grid (control dots, connector, target, swap crosses). */
export const MULTI_INK = { fill: "bg-emerald-600", border: "border-emerald-600", text: "text-emerald-600" };
