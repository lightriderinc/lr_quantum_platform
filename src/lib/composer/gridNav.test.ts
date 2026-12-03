import { describe, expect, test } from "vitest";
import type { Circuit, GateName, PlacedGate } from "./circuit";
import { applyEdit, copyGroup, editorReducer, initialEditorState } from "./editor";
import {
  arrowDirection,
  boxFrom,
  cellOfGate,
  gateAt,
  gatesInBox,
  gridColumns,
  hotkeyGate,
  MIN_COLUMNS,
  moveFocus,
} from "./gridNav";
import { clampZoom, fitZoom, formatZoom, stepZoom, wheelZoom, MAX_ZOOM, MIN_ZOOM } from "./zoom";

const g = (id: string, name: GateName, qubits: number[], column: number, params?: number[]): PlacedGate => ({
  id,
  name,
  qubits,
  column,
  ...(params ? { params } : {}),
});

// q0: H(0) . RX(2)     q1: X(1)     q2: CX q1->q2 at step 3
const C: Circuit = {
  numQubits: 3,
  gates: [g("h", "h", [0], 0), g("x", "x", [1], 1), g("rx", "rx", [0], 2, [0.5]), g("cx", "cx", [1, 2], 3)],
};

describe("gate hotkeys and arrows", () => {
  test("H X Y Z S T M B arm gates, any case; others don't", () => {
    expect(["h", "X", "y", "Z", "s", "T", "m", "B"].map(hotkeyGate)).toEqual(["h", "x", "y", "z", "s", "t", "measure", "barrier"]);
    for (const k of ["i", "q", "Enter", "1", "?"]) expect(hotkeyGate(k)).toBeNull();
  });

  test("arrows move the focused cell and stop at the edges", () => {
    expect(arrowDirection("ArrowUp")).toBe("up");
    expect(arrowDirection("a")).toBeNull();
    expect(moveFocus({ qubit: 0, column: 0 }, "up", 3, 12)).toEqual({ qubit: 0, column: 0 });
    expect(moveFocus({ qubit: 0, column: 0 }, "left", 3, 12)).toEqual({ qubit: 0, column: 0 });
    expect(moveFocus({ qubit: 1, column: 4 }, "down", 3, 12)).toEqual({ qubit: 2, column: 4 });
    expect(moveFocus({ qubit: 2, column: 11 }, "down", 3, 12)).toEqual({ qubit: 2, column: 11 });
    expect(moveFocus({ qubit: 2, column: 11 }, "right", 3, 12)).toEqual({ qubit: 2, column: 11 });
  });

  test("the grid keeps a few free steps after the last gate", () => {
    expect(gridColumns(C)).toBe(MIN_COLUMNS);
    expect(gridColumns({ numQubits: 1, gates: [g("a", "h", [0], 20)] })).toBe(23);
  });

  test("the gate on a cell, and the cell of a gate", () => {
    expect(gateAt(C, { qubit: 2, column: 3 })).toBe("cx");
    expect(gateAt(C, { qubit: 0, column: 3 })).toBeNull();
    expect(cellOfGate(C, "cx")).toEqual({ qubit: 1, column: 3 });
    expect(cellOfGate(C, "nope")).toBeNull();
  });
});

describe("box selection", () => {
  test("corners in any order make the same box", () => {
    expect(boxFrom({ qubit: 2, column: 5 }, { qubit: 0, column: 1 })).toEqual({ q0: 0, q1: 2, c0: 1, c1: 5 });
  });

  test("selects gates with a step and a row inside the box; a two-qubit gate counts by its span", () => {
    expect(gatesInBox(C, { q0: 0, q1: 0, c0: 0, c1: 2 }).sort()).toEqual(["h", "rx"]);
    expect(gatesInBox(C, { q0: 2, q1: 2, c0: 0, c1: 11 })).toEqual(["cx"]);
    expect(gatesInBox(C, { q0: 0, q1: 2, c0: 1, c1: 1 })).toEqual(["x"]);
    expect(gatesInBox(C, { q0: 0, q1: 2, c0: 4, c1: 11 })).toEqual([]);
  });
});

describe("acting on a selection, one undo step each", () => {
  test("Delete removes them all, and one undo brings them all back", () => {
    let s = initialEditorState(C);
    s = editorReducer(s, { type: "removeMany", ids: ["h", "rx", "cx"] });
    expect(s.present.gates.map((x) => x.id)).toEqual(["x"]);
    expect(s.past).toHaveLength(1);
    s = editorReducer(s, { type: "undo" });
    expect(s.present).toBe(C);
  });

  test("copy and paste keeps relative steps and angles, after the copied gates", () => {
    const group = copyGroup(C.gates.filter((x) => x.id === "h" || x.id === "rx"));
    expect(group.lastColumn).toBe(2);
    expect(group.gates.map((x) => x.offset)).toEqual([0, 2]);
    let s = initialEditorState(C);
    s = editorReducer(s, { type: "pasteMany", gates: group.gates, after: group.lastColumn, ids: ["h2", "rx2"] });
    const h2 = s.present.gates.find((x) => x.id === "h2")!;
    const rx2 = s.present.gates.find((x) => x.id === "rx2")!;
    expect(h2.column).toBe(3);
    expect(rx2.column).toBe(5);
    expect(rx2.params).toEqual([0.5]);
    expect(s.past).toHaveLength(1);
    // Pasting again finds the next free steps instead of landing on the copy.
    s = editorReducer(s, { type: "pasteMany", gates: group.gates, after: group.lastColumn, ids: ["h3", "rx3"] });
    const cols = s.present.gates.filter((x) => x.id === "h3" || x.id === "rx3").map((x) => x.column);
    expect(cols).toEqual([4, 6]);
  });

  test("Alt+arrows move the selection; leaving the grid is refused", () => {
    const right = applyEdit(C, { type: "moveMany", ids: ["h", "x"], dq: 0, dc: 1 });
    expect(right.gates.find((x) => x.id === "h")!.column).toBe(1);
    expect(right.gates.find((x) => x.id === "x")!.column).toBe(2);
    const down = applyEdit(C, { type: "moveMany", ids: ["h"], dq: 1, dc: 0 });
    // H lands on q1 at step 0, which is free.
    expect(down.gates.find((x) => x.id === "h")!.qubits).toEqual([1]);
    expect(applyEdit(C, { type: "moveMany", ids: ["h"], dq: -1, dc: 0 })).toBe(C);
    expect(applyEdit(C, { type: "moveMany", ids: ["cx"], dq: 1, dc: 0 })).toBe(C);
    expect(applyEdit(C, { type: "moveMany", ids: ["h"], dq: 0, dc: -1 })).toBe(C);
  });

  test("a moved gate replaces what it lands on, like dragging one", () => {
    // Move X (q1, step 1) up onto... q0 step 1 is free; move H right onto X's step on q0: free too.
    // Move RX left by 2 onto H's cell: H is replaced.
    const next = applyEdit(C, { type: "moveMany", ids: ["rx"], dq: 0, dc: -2 });
    expect(next.gates.map((x) => x.id).sort()).toEqual(["cx", "rx", "x"]);
  });
});

describe("zoom", () => {
  test("steps up and down, from any level", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(0.62, 1)).toBe(0.67);
    expect(stepZoom(0.62, -1)).toBe(0.5);
    expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
    expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
  });

  test("fit never zooms in past 100%, and is clamped", () => {
    expect(fitZoom(500, 1000)).toBe(0.5);
    expect(fitZoom(2000, 1000)).toBe(1);
    expect(fitZoom(10, 1000)).toBe(MIN_ZOOM);
    expect(fitZoom(0, 1000)).toBe(1);
  });

  test("Ctrl+scroll: up zooms in, down zooms out; levels read as percentages", () => {
    expect(wheelZoom(1, -100)).toBeGreaterThan(1);
    expect(wheelZoom(1, 100)).toBeLessThan(1);
    expect(clampZoom(9)).toBe(MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(formatZoom(0.67)).toBe("67%");
  });
});
