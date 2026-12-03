import { describe, expect, test } from "vitest";
import type { Circuit, GateName, PlacedGate } from "./circuit";
import {
  allStates,
  filterTest,
  formatNonZero,
  formatVarying,
  pageOf,
  parseOutcomeFilter,
  probabilitySummary,
  topOutcomeBars,
} from "./probabilityViews";
import { outcomeProbabilities, type ProbabilityPreview } from "./statevector";

let nextId = 0;
const g = (name: GateName, qubits: number[], column: number): PlacedGate => ({ id: `g${nextId++}`, name, qubits, column });
const preview = (c: Circuit) => outcomeProbabilities(c);

const ok = (q: string, bits: number, labelBits?: number[]) => {
  const f = parseOutcomeFilter(q, bits, labelBits);
  if (f.kind !== "ok") throw new Error(`expected ok for ${q}: ${JSON.stringify(f)}`);
  return f.test;
};

describe("probabilities: outcome filter", () => {
  test("terms: qN is bit N, counted from the right", () => {
    const t = ok("q1=1, q0=0", 3);
    expect(["010", "110"].every(t)).toBe(true);
    expect(["011", "000", "100"].some(t)).toBe(false);
    // Spaces work as separators too, and case doesn't matter.
    expect(ok("Q2=1 q0=1", 3)("101")).toBe(true);
    expect(ok("q2 = 1", 3)("100")).toBe(true);
  });

  test("terms with partial measurement: labelBits maps qN to its character", () => {
    // Measuring q2 and q0 gives two-character labels, q2 on the left.
    const t = ok("q2=1", 2, [2, 0]);
    expect(t("10")).toBe(true);
    expect(t("01")).toBe(false);
    expect(parseOutcomeFilter("q1=1", 2, [2, 0])).toEqual({ kind: "error", message: "No q1 in the outcomes" });
  });

  test("patterns: ? and * match either bit; exact bits match themselves", () => {
    const t = ok("1?0", 3);
    expect(["100", "110"].every(t)).toBe(true);
    expect(["101", "010"].some(t)).toBe(false);
    expect(ok("*1", 2)("01")).toBe(true);
    expect(ok("01", 2)("01")).toBe(true);
    expect(ok("01", 2)("10")).toBe(false);
  });

  test("empty is no filter; anything else unparseable is an error", () => {
    expect(parseOutcomeFilter("  ", 3)).toEqual({ kind: "none" });
    expect(filterTest({ kind: "none" })("anything")).toBe(true);
    expect(parseOutcomeFilter("1?", 3)).toEqual({ kind: "error", message: "Use 3 characters" });
    expect(parseOutcomeFilter("q5=1", 3).kind).toBe("error");
    expect(parseOutcomeFilter("q0=2", 3).kind).toBe("error");
    expect(parseOutcomeFilter("hello", 3).kind).toBe("error");
    // An error filters nothing.
    expect(filterTest(parseOutcomeFilter("hello", 3))("000")).toBe(true);
  });
});

describe("probabilities: views", () => {
  const bell: Circuit = { numQubits: 2, gates: [g("h", [0], 0), g("cx", [0, 1], 1)] };

  test("top outcomes up to 5 bits: every state, filtered ones dropped", () => {
    const p = preview(bell);
    expect(topOutcomeBars(p).map((b) => b.outcome)).toEqual(["00", "01", "10", "11"]);
    expect(topOutcomeBars(p, ok("q0=1", 2))).toEqual([
      { outcome: "01", probability: 0 },
      { outcome: "11", probability: expect.closeTo(0.5, 12) },
    ]);
  });

  test("top outcomes above 5 bits: the most likely matching ones", () => {
    const wide: ProbabilityPreview = {
      basis: "all",
      bits: 6,
      outcomes: [
        { outcome: "111111", probability: 0.5 },
        { outcome: "000000", probability: 0.3 },
        { outcome: "000001", probability: 0.2 },
      ],
    };
    expect(topOutcomeBars(wide).map((b) => b.outcome)).toEqual(["111111", "000000", "000001"]);
    expect(topOutcomeBars(wide, ok("q5=0", 6)).map((b) => b.outcome)).toEqual(["000000", "000001"]);
  });

  test("all states: every basis state in order, zeros included", () => {
    const states = allStates(preview(bell));
    expect(states.map((s) => s.outcome)).toEqual(["00", "01", "10", "11"]);
    expect(states[1].probability).toBe(0);
    expect(states[3].probability).toBeCloseTo(0.5, 12);
    expect(allStates(preview({ numQubits: 8, gates: [] }))).toHaveLength(256);
  });

  test("paging: 64 a page, clamped, with a count label", () => {
    const items = Array.from({ length: 256 }, (_, i) => i);
    const first = pageOf(items, 0);
    expect(first.items).toHaveLength(64);
    expect(first.pages).toBe(4);
    expect(first.label).toBe("1 to 64 of 256");
    expect(pageOf(items, 3).label).toBe("193 to 256 of 256");
    expect(pageOf(items, 99).page).toBe(3);
    expect(pageOf(items, -1).page).toBe(0);
    expect(pageOf(Array.from({ length: 70 }, (_, i) => i), 1).items).toHaveLength(6);
    expect(pageOf([1, 2, 3], 0).label).toBe("");
    expect(pageOf([], 0)).toMatchObject({ items: [], page: 0, pages: 1, total: 0 });
  });
});

describe("probabilities: summary", () => {
  test("Bell pair: 2 of 4 above zero, top 2 hold everything, both qubits vary", () => {
    const s = probabilitySummary(preview({ numQubits: 2, gates: [g("h", [0], 0), g("cx", [0, 1], 1)] }));
    expect(s).toMatchObject({ nonZero: 2, total: 4, varying: 2, fixed: 0 });
    expect(s.top2).toBeCloseTo(1, 12);
    expect(formatNonZero(s)).toBe("2 of 4 states above zero");
    expect(formatVarying(s)).toBe("2 qubits vary, 0 fixed");
  });

  test("H on q0 of three: one varies, two fixed; top 2 is everything", () => {
    const s = probabilitySummary(preview({ numQubits: 3, gates: [g("h", [0], 0)] }));
    expect(s).toMatchObject({ nonZero: 2, total: 8, varying: 1, fixed: 2 });
    expect(formatVarying(s)).toBe("1 qubit varies, 2 fixed");
  });

  test("uniform over 3 qubits: top 2 hold a quarter", () => {
    const s = probabilitySummary(preview({ numQubits: 3, gates: [g("h", [0], 0), g("h", [1], 0), g("h", [2], 0)] }));
    expect(s.nonZero).toBe(8);
    expect(s.top2).toBeCloseTo(0.25, 12);
    expect(s.varying).toBe(3);
  });

  test("a basis state: 1 of N, nothing varies", () => {
    const s = probabilitySummary(preview({ numQubits: 2, gates: [g("x", [1], 0)] }));
    expect(s).toMatchObject({ nonZero: 1, total: 4, varying: 0, fixed: 2 });
    expect(s.top2).toBeCloseTo(1, 12);
  });
});
