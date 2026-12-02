import { gateSpan, type Circuit, type GateName } from "./circuit";

// Keyboard and box selection on the composer grid: a focused cell moved by
// the arrow keys, gate hotkeys, and the gates inside a box of cells. Pure, so
// it is unit tested; Composer.tsx and CircuitGrid.tsx wire it up.

/** Empty steps always shown, and how many extra the grid keeps after the last gate. */
export const MIN_COLUMNS = 12;
const TRAILING_COLUMNS = 3;

/** Steps the grid draws: at least MIN_COLUMNS, and always a few free ones after the last gate. */
export function gridColumns(circuit: Circuit): number {
  return Math.max(MIN_COLUMNS, circuit.gates.reduce((max, g) => Math.max(max, g.column + TRAILING_COLUMNS), 0));
}

export interface Cell {
  qubit: number;
  column: number;
}

/** A box of cells between two corners, both included. */
export interface Box {
  q0: number;
  q1: number;
  c0: number;
  c1: number;
}

/** Single-key gate hotkeys (no modifiers): the gate each arms. There is no identity gate, so no "I". */
export const GATE_HOTKEYS: Record<string, GateName> = {
  h: "h",
  x: "x",
  y: "y",
  z: "z",
  s: "s",
  t: "t",
  m: "measure",
  b: "barrier",
};

export function hotkeyGate(key: string): GateName | null {
  return GATE_HOTKEYS[key.toLowerCase()] ?? null;
}

export type Direction = "up" | "down" | "left" | "right";

export function arrowDirection(key: string): Direction | null {
  switch (key) {
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    case "ArrowLeft":
      return "left";
    case "ArrowRight":
      return "right";
    default:
      return null;
  }
}

/** One step as qubit and column deltas. */
export function delta(dir: Direction): { dq: number; dc: number } {
  return { up: { dq: -1, dc: 0 }, down: { dq: 1, dc: 0 }, left: { dq: 0, dc: -1 }, right: { dq: 0, dc: 1 } }[dir];
}

/** The focused cell after one arrow press, kept on the grid. */
export function moveFocus(cell: Cell, dir: Direction, numQubits: number, columns: number): Cell {
  const { dq, dc } = delta(dir);
  return {
    qubit: Math.min(numQubits - 1, Math.max(0, cell.qubit + dq)),
    column: Math.min(columns - 1, Math.max(0, cell.column + dc)),
  };
}

export function boxFrom(a: Cell, b: Cell): Box {
  return {
    q0: Math.min(a.qubit, b.qubit),
    q1: Math.max(a.qubit, b.qubit),
    c0: Math.min(a.column, b.column),
    c1: Math.max(a.column, b.column),
  };
}

/** Ids of the gates in the box: a step inside it and any of the gate's rows inside it (a two-qubit gate's span counts). */
export function gatesInBox(circuit: Circuit, box: Box): string[] {
  return circuit.gates
    .filter((g) => {
      if (g.column < box.c0 || g.column > box.c1) return false;
      const [lo, hi] = gateSpan(g, circuit.numQubits);
      return lo <= box.q1 && box.q0 <= hi;
    })
    .map((g) => g.id);
}

/** The cell a gate sits on, for focusing it: its first qubit (or the top row for a barrier). */
export function cellOfGate(circuit: Circuit, id: string): Cell | null {
  const g = circuit.gates.find((x) => x.id === id);
  if (!g) return null;
  return { qubit: gateSpan(g, circuit.numQubits)[0], column: g.column };
}

/** The gate covering a cell, if any. */
export function gateAt(circuit: Circuit, cell: Cell): string | null {
  const g = circuit.gates.find((x) => {
    if (x.column !== cell.column) return false;
    const [lo, hi] = gateSpan(x, circuit.numQubits);
    return lo <= cell.qubit && cell.qubit <= hi;
  });
  return g?.id ?? null;
}
