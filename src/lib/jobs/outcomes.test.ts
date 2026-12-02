import { describe, expect, test } from "vitest";
import { outcomeProbabilities } from "@/lib/composer/statevector";
import { fromLrCircuit } from "@/lib/composer/circuit";
import { measuredCounts, RESULT_TOP_OUTCOMES, shortenBitstring, visibleOutcomes, writtenClbits } from "./outcomes";

describe("shortenBitstring", () => {
  test("short strings stay whole", () => {
    expect(shortenBitstring("0101")).toBe("0101");
    expect(shortenBitstring("0".repeat(16))).toBe("0".repeat(16));
  });

  test("long strings keep the start and end around an ellipsis", () => {
    const bits = "000011110000111100001111000011110000"; // 36 bits
    const short = shortenBitstring(bits);
    expect(short).toHaveLength(16);
    expect(short.startsWith(bits.slice(0, 8))).toBe(true);
    expect(short.endsWith(bits.slice(-7))).toBe(true);
    expect(short).toContain("…");
  });
});

describe("visibleOutcomes", () => {
  const counts = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [i.toString(2).padStart(5, "0"), 100 - i]));

  test("top 10 by count, then all on request", () => {
    const top = visibleOutcomes(counts, false);
    expect(top.total).toBe(25);
    expect(top.shown).toHaveLength(RESULT_TOP_OUTCOMES);
    expect(top.shown[0]).toEqual(["00000", 100]);
    expect(visibleOutcomes(counts, true).shown).toHaveLength(25);
  });

  test("ties break by bitstring so the order is stable", () => {
    expect(visibleOutcomes({ "11": 5, "00": 5, "01": 9 }, false).shown).toEqual([
      ["01", 9],
      ["00", 5],
      ["11", 5],
    ]);
  });
});

const measure = (q: number, c = q) => ({ name: "measure", qubits: [q], clbits: [c] });
const circuitOf = (numQubits: number, instructions: { name: string; qubits: number[]; clbits?: number[] }[]) => ({
  num_qubits: numQubits,
  num_clbits: numQubits,
  instructions,
});
const sum = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);

describe("job results show only the classical bits a measurement writes", () => {
  test("2 qubits, only q0 measured: '0'/'1', not '00'/'01', total kept", () => {
    const circuit = circuitOf(2, [{ name: "h", qubits: [0] }, measure(0)]);
    const counts = measuredCounts({ "00": 480, "01": 520 }, circuit);
    expect(counts).toEqual({ "0": 480, "1": 520 });
    expect(sum(counts)).toBe(1000);
  });

  test("unwritten positions are dropped and matching keys merged", () => {
    // q1 not measured; noise put shots on 10 and 11 anyway.
    const circuit = circuitOf(2, [measure(0)]);
    expect(measuredCounts({ "00": 400, "10": 100, "01": 450, "11": 50 }, circuit)).toEqual({ "0": 500, "1": 500 });
  });

  test("highest bit on the left: measuring q2 and q0 of four reads bits 2 and 0", () => {
    const circuit = circuitOf(4, [measure(0), measure(2)]);
    // Bit 0 is the rightmost character.
    expect(measuredCounts({ "0101": 7, "0001": 2, "0000": 1 }, circuit)).toEqual({ "11": 7, "01": 2, "00": 1 });
    expect(writtenClbits(circuit)).toEqual([2, 0]);
  });

  test("a measurement into another bit uses that bit, the last write counted once", () => {
    const circuit = circuitOf(3, [measure(0, 2), measure(1, 2)]);
    expect(writtenClbits(circuit)).toEqual([2]);
    expect(measuredCounts({ "100": 3, "000": 5 }, circuit)).toEqual({ "1": 3, "0": 5 });
  });

  test("same labels as the composer preview for the same circuit", () => {
    const payload = circuitOf(3, [{ name: "h", qubits: [0] }, { name: "cx", qubits: [0, 2] }, measure(0), measure(2)]);
    let n = 0;
    const preview = outcomeProbabilities(fromLrCircuit(payload, () => `g${n++}`));
    const fromJob = measuredCounts({ "000": 500, "101": 500 }, payload);
    expect(Object.keys(fromJob).sort()).toEqual(preview.outcomes.map((o) => o.outcome).sort());
  });

  test("register spaces are ignored", () => {
    expect(measuredCounts({ "0 1": 3, "1 1": 4 }, circuitOf(2, [measure(0)]))).toEqual({ "1": 7 });
  });

  test("every bit measured, no circuit, or no measurement: counts unchanged", () => {
    const counts = { "00": 1, "11": 3 };
    expect(measuredCounts(counts, circuitOf(2, [measure(0), measure(1)]))).toEqual(counts);
    expect(measuredCounts(counts, null)).toBe(counts);
    expect(measuredCounts(counts, undefined)).toBe(counts);
    expect(measuredCounts(counts, circuitOf(2, [{ name: "h", qubits: [0] }]))).toBe(counts);
  });

  test("keys already compact, or not bitstrings, are kept as they are", () => {
    const circuit = circuitOf(4, [measure(0), measure(2)]);
    expect(measuredCounts({ "10": 4, "01": 6 }, circuit)).toEqual({ "10": 4, "01": 6 });
    expect(measuredCounts({ "0x3": 2 }, circuit)).toEqual({ "0x3": 2 });
  });
});
