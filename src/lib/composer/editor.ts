import {
  EMPTY_CIRCUIT,
  gateDef,
  isOccupied,
  MIN_QUBITS,
  type Circuit,
  type GateName,
  type PlacedGate,
} from "./circuit";

// Composer editing as a reducer with undo/redo. Every action that changes
// the circuit pushes the previous one onto `past`; an action that can't
// apply (a qubit out of range) returns the state unchanged, so it never adds
// an empty undo step. Placing or moving a gate onto a spot that's taken
// replaces whatever it overlaps there, in the same single step.

export const HISTORY_LIMIT = 100;

export interface EditorState {
  past: Circuit[];
  present: Circuit;
  /**
   * The template last loaded and the exact circuit it produced. The Templates
   * button shows its name while `present` is still that circuit (any edit or
   * clear makes a new one; undo back to it shows the name again).
   */
  loaded?: { name: string; circuit: Circuit } | null;
  future: Circuit[];
}

export type EditorAction =
  | { type: "place"; name: GateName; qubits: number[]; column: number; params?: number[] }
  | { type: "move"; id: string; qubits: number[]; column: number }
  | { type: "remove"; id: string }
  /** Remove several gates (a box selection) as one undo step. */
  | { type: "removeMany"; ids: string[] }
  /** Shift several gates by `dq` qubits and `dc` steps (Alt+Arrows) as one undo step. Anything they land on is replaced. Refused if any would leave the grid. */
  | { type: "moveMany"; ids: string[]; dq: number; dc: number }
  /** Paste a group of gates (Ctrl+V, Ctrl+D on a selection), keeping their relative steps, at the first steps after `after` where all fit. `ids` are the new gates' ids, in order. */
  | { type: "pasteMany"; gates: CopiedGroupGate[]; after: number; ids: string[] }
  | { type: "setParams"; id: string; params: number[] }
  /** Paste a copy of a gate (Ctrl+V, Ctrl+D, Duplicate) into the first free step after `after` on the same qubits, keeping its angle and control/target. `id` is the new gate's, so the caller can select it. */
  | { type: "paste"; gate: CopiedGate; after: number; id: string }
  | { type: "addQubit"; max: number }
  | { type: "removeQubit" }
  | { type: "measureAll" }
  /** Replace the circuit with a ready-made one (the Templates menu; see lib/circuits/templates.ts), as one undo step. Built by the caller, so random angles stay out of the reducer. */
  | { type: "template"; circuit: Circuit; name?: string }
  | { type: "clear" }
  /** Start over from a saved circuit (composer autosave), with no undo history. */
  | { type: "restore"; circuit: Circuit; templateName?: string | null }
  | { type: "undo" }
  | { type: "redo" };

export function initialEditorState(circuit: Circuit = EMPTY_CIRCUIT): EditorState {
  return { past: [], present: circuit, future: [] };
}

/** What Ctrl+C keeps: the gate itself, not its place. */
export type CopiedGate = Pick<PlacedGate, "name" | "qubits" | "params">;

/** One gate of a copied group: the gate, and its step relative to the group's first step. */
export type CopiedGroupGate = CopiedGate & { offset: number };

/** A selection as a copyable group, in step order. */
export function copyGroup(gates: PlacedGate[]): { gates: CopiedGroupGate[]; lastColumn: number } {
  const sorted = [...gates].sort((a, b) => a.column - b.column || a.qubits[0] - b.qubits[0]);
  const first = sorted[0]?.column ?? 0;
  return {
    gates: sorted.map((g) => ({ name: g.name, qubits: [...g.qubits], params: g.params ? [...g.params] : undefined, offset: g.column - first })),
    lastColumn: sorted.reduce((max, g) => Math.max(max, g.column), 0),
  };
}

/** The first step after `after` where `gate` fits on its qubits. */
export function nextFreeColumn(circuit: Circuit, gate: Pick<PlacedGate, "name" | "qubits">, after: number): number {
  let column = Math.max(0, after + 1);
  while (isOccupied(circuit, column, gate)) column += 1;
  return column;
}

let idCounter = 0;
export function newGateId(): string {
  idCounter += 1;
  return `g${Date.now().toString(36)}${idCounter.toString(36)}`;
}

/** True when `qubits` suit gate `name` on a circuit of `numQubits` qubits. */
export function validQubits(name: GateName, qubits: number[], numQubits: number): boolean {
  const def = gateDef(name);
  if (def.arity === 0) return true;
  if (qubits.length !== def.arity) return false;
  if (qubits.some((q) => !Number.isInteger(q) || q < 0 || q >= numQubits)) return false;
  return new Set(qubits).size === qubits.length;
}

function allQubits(n: number) {
  return Array.from({ length: n }, (_, i) => i);
}

/** The circuit's gates minus those in `column` that a gate on `qubits` would overlap (other than `keepId`). */
function withoutOverlaps(
  circuit: Circuit,
  column: number,
  candidate: Pick<PlacedGate, "name" | "qubits">,
  keepId?: string,
): PlacedGate[] {
  return circuit.gates.filter(
    (g) => g.id === keepId || g.column !== column || !isOccupied({ ...circuit, gates: [g] }, column, candidate),
  );
}

/** The circuit after one editing action, or the same object if it doesn't apply. */
export function applyEdit(circuit: Circuit, action: EditorAction): Circuit {
  switch (action.type) {
    case "place": {
      const qubits = action.name === "barrier" ? allQubits(circuit.numQubits) : action.qubits;
      if (!validQubits(action.name, qubits, circuit.numQubits) || action.column < 0) return circuit;
      const gate: PlacedGate = { id: newGateId(), name: action.name, qubits, column: action.column };
      if (gateDef(action.name).angle) gate.params = action.params?.length ? [action.params[0]] : [Math.PI / 2];
      return { ...circuit, gates: [...withoutOverlaps(circuit, action.column, gate), gate] };
    }
    case "move": {
      const gate = circuit.gates.find((g) => g.id === action.id);
      if (!gate) return circuit;
      const qubits = gate.name === "barrier" ? allQubits(circuit.numQubits) : action.qubits;
      if (!validQubits(gate.name, qubits, circuit.numQubits) || action.column < 0) return circuit;
      if (gate.column === action.column && qubits.every((q, i) => q === gate.qubits[i])) return circuit;
      return {
        ...circuit,
        gates: withoutOverlaps(circuit, action.column, { name: gate.name, qubits }, gate.id).map((g) =>
          g.id === gate.id ? { ...g, qubits, column: action.column } : g,
        ),
      };
    }
    case "remove": {
      if (!circuit.gates.some((g) => g.id === action.id)) return circuit;
      return { ...circuit, gates: circuit.gates.filter((g) => g.id !== action.id) };
    }
    case "removeMany": {
      const ids = new Set(action.ids);
      const gates = circuit.gates.filter((g) => !ids.has(g.id));
      return gates.length === circuit.gates.length ? circuit : { ...circuit, gates };
    }
    case "moveMany": {
      const ids = new Set(action.ids);
      const moving = circuit.gates.filter((g) => ids.has(g.id));
      if (moving.length === 0 || (action.dq === 0 && action.dc === 0)) return circuit;
      const moved = moving.map((g) => ({
        ...g,
        qubits: g.name === "barrier" ? g.qubits : g.qubits.map((q) => q + action.dq),
        column: g.column + action.dc,
      }));
      if (moved.some((g) => g.column < 0 || !validQubits(g.name, g.qubits, circuit.numQubits))) return circuit;
      // A barrier only moves sideways: a move that is only up or down leaves it, and changes nothing if it was all.
      if (moved.every((g, i) => g.column === moving[i].column && g.qubits.every((q, j) => q === moving[i].qubits[j]))) return circuit;
      const staying = circuit.gates.filter(
        (g) => !ids.has(g.id) && !moved.some((m) => m.column === g.column && isOccupied({ ...circuit, gates: [g] }, m.column, m)),
      );
      return { ...circuit, gates: [...staying, ...moved] };
    }
    case "pasteMany": {
      if (action.gates.length === 0 || action.ids.length !== action.gates.length) return circuit;
      const sized = action.gates.map((g) => ({ ...g, qubits: g.name === "barrier" ? allQubits(circuit.numQubits) : g.qubits }));
      if (sized.some((g) => !validQubits(g.name, g.qubits, circuit.numQubits))) return circuit;
      let base = Math.max(0, action.after + 1);
      while (sized.some((g) => isOccupied(circuit, base + g.offset, g))) base += 1;
      const placed: PlacedGate[] = sized.map((g, i) => {
        const gate: PlacedGate = { id: action.ids[i], name: g.name, qubits: [...g.qubits], column: base + g.offset };
        if (g.params?.length) gate.params = [...g.params];
        return gate;
      });
      return { ...circuit, gates: [...circuit.gates, ...placed] };
    }
    case "setParams": {
      const gate = circuit.gates.find((g) => g.id === action.id);
      if (!gate || !gateDef(gate.name).angle || !action.params.every(Number.isFinite)) return circuit;
      if (gate.params?.[0] === action.params[0]) return circuit;
      return {
        ...circuit,
        gates: circuit.gates.map((g) => (g.id === gate.id ? { ...g, params: [action.params[0]] } : g)),
      };
    }
    case "paste": {
      const qubits = action.gate.name === "barrier" ? allQubits(circuit.numQubits) : action.gate.qubits;
      if (!validQubits(action.gate.name, qubits, circuit.numQubits)) return circuit;
      const gate: PlacedGate = {
        id: action.id,
        name: action.gate.name,
        qubits: [...qubits],
        column: nextFreeColumn(circuit, { name: action.gate.name, qubits }, action.after),
      };
      if (action.gate.params?.length) gate.params = [...action.gate.params];
      return { ...circuit, gates: [...circuit.gates, gate] };
    }
    case "addQubit": {
      if (circuit.numQubits >= action.max) return circuit;
      const numQubits = circuit.numQubits + 1;
      return {
        numQubits,
        gates: circuit.gates.map((g) => (g.name === "barrier" ? { ...g, qubits: allQubits(numQubits) } : g)),
      };
    }
    case "removeQubit": {
      if (circuit.numQubits <= MIN_QUBITS) return circuit;
      const numQubits = circuit.numQubits - 1;
      const last = numQubits;
      return {
        numQubits,
        gates: circuit.gates
          .filter((g) => g.name === "barrier" || !g.qubits.includes(last))
          .map((g) => (g.name === "barrier" ? { ...g, qubits: allQubits(numQubits) } : g)),
      };
    }
    case "measureAll": {
      // One measurement per qubit that has none yet, in the first column
      // after every other gate, so nothing comes after it.
      const measured = new Set(circuit.gates.filter((g) => g.name === "measure").map((g) => g.qubits[0]));
      const missing = allQubits(circuit.numQubits).filter((q) => !measured.has(q));
      if (missing.length === 0) return circuit;
      const column = circuit.gates.reduce((max, g) => Math.max(max, g.column + 1), 0);
      return {
        ...circuit,
        gates: [...circuit.gates, ...missing.map((q) => ({ id: newGateId(), name: "measure" as const, qubits: [q], column }))],
      };
    }
    case "template":
      return action.circuit.numQubits >= MIN_QUBITS ? action.circuit : circuit;
    case "clear":
      return circuit.gates.length === 0 ? circuit : { ...circuit, gates: [] };
    default:
      return circuit;
  }
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  if (action.type === "restore") {
    return {
      ...initialEditorState(action.circuit),
      loaded: action.templateName ? { name: action.templateName, circuit: action.circuit } : null,
    };
  }
  if (action.type === "undo") {
    if (state.past.length === 0) return state;
    const previous = state.past[state.past.length - 1];
    return { ...state, past: state.past.slice(0, -1), present: previous, future: [state.present, ...state.future] };
  }
  if (action.type === "redo") {
    if (state.future.length === 0) return state;
    const [next, ...rest] = state.future;
    return { ...state, past: [...state.past, state.present], present: next, future: rest };
  }
  const next = applyEdit(state.present, action);
  if (next === state.present) return state;
  const loaded = action.type === "template" && action.name ? { name: action.name, circuit: next } : state.loaded;
  return { past: [...state.past, state.present].slice(-HISTORY_LIMIT), present: next, future: [], loaded };
}
