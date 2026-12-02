import { describe, expect, test } from "vitest";
import { CIRCUIT_TEMPLATES } from "@/lib/circuits/templates";
import { fromLrCircuit, toLrCircuit, toQasm2, toQasm3, type Circuit, type GateName, type PlacedGate } from "./circuit";
import { applyQasmEdit, gateOnLine, isQasmFileName, parseQasm, qasmFor, QasmImportError, qasmStatusLine } from "./qasm";

let n = 0;
const id = () => `t${n++}`;
const parse = (src: string, max = 36) => parseQasm(src, max, id);
const instructions = (src: string, max = 36) => toLrCircuit(parse(src, max).circuit).instructions;

describe("isQasmFileName", () => {
  test("accepts .qasm in any case only", () => {
    expect(isQasmFileName("bell.qasm")).toBe(true);
    expect(isQasmFileName("BELL.QASM")).toBe(true);
    expect(isQasmFileName("bell.qasm.txt")).toBe(false);
    expect(isQasmFileName("bell.txt")).toBe(false);
    expect(isQasmFileName("qasm")).toBe(false);
  });
});

describe("parseQasm", () => {
  test("reads OpenQASM 2 with qreg/creg and arrow measurements", () => {
    const src = `OPENQASM 2.0;
include "qelib1.inc";
// a Bell pair
qreg q[2];
creg c[2];
h q[0];
cx q[0], q[1];
measure q[0] -> c[0];
measure q[1] -> c[1];
`;
    const { circuit, notes } = parse(src);
    expect(notes).toEqual([]);
    expect(circuit.numQubits).toBe(2);
    expect(toLrCircuit(circuit).instructions).toEqual([
      { name: "h", qubits: [0] },
      { name: "cx", qubits: [0, 1] },
      { name: "measure", qubits: [0], clbits: [0] },
      { name: "measure", qubits: [1], clbits: [1] },
    ]);
    // Trailing measurements share one final column.
    const measures = circuit.gates.filter((g) => g.name === "measure");
    expect(new Set(measures.map((g) => g.column))).toEqual(new Set([2]));
  });

  test("reads OpenQASM 3 with angles, broadcast and register measurement", () => {
    const src = `OPENQASM 3.0;
include "stdgates.inc";
qubit[3] q;
bit[3] c;
h q;
rx(pi/2) q[1];
rz(-3*pi/4) q[2];
c = measure q;
`;
    const ins = instructions(src);
    expect(ins.filter((i) => i.name === "h")).toHaveLength(3);
    expect(ins.find((i) => i.name === "rx")?.params?.[0]).toBeCloseTo(Math.PI / 2);
    expect(ins.find((i) => i.name === "rz")?.params?.[0]).toBeCloseTo((-3 * Math.PI) / 4);
    expect(ins.filter((i) => i.name === "measure")).toHaveLength(3);
  });

  test("round-trips every template through the composer's own QASM export", () => {
    for (const t of CIRCUIT_TEMPLATES) {
      const original = fromLrCircuit(t.build().payload, id);
      const { circuit } = parse(toQasm3(original));
      expect(toQasm3(circuit), t.id).toBe(toQasm3(original));
    }
  });

  test("lays registers end to end and maps aliases", () => {
    const src = `OPENQASM 2.0;
qreg a[1];
qreg b[2];
CX a[0], b[1];
u1(pi) b[0];
id a[0];
`;
    const { circuit, notes } = parse(src);
    expect(circuit.numQubits).toBe(3);
    expect(toLrCircuit(circuit).instructions).toEqual([
      { name: "cx", qubits: [0, 2] },
      { name: "rz", qubits: [1], params: [Math.PI] },
    ]);
    expect(notes).toEqual(["Skipped 1 identity gate."]);
  });

  test("keeps a mid-circuit measurement in place", () => {
    const src = `OPENQASM 3.0;
qubit[1] q;
bit[1] c;
h q[0];
c[0] = measure q[0];
x q[0];
c[0] = measure q[0];
`;
    const gates = parse(src).circuit.gates.map((g) => [g.name, g.column]);
    expect(gates).toEqual([["h", 0], ["measure", 1], ["x", 2], ["measure", 3]]);
  });

  test("notes remapped bits and merges repeated measurements", () => {
    const src = `OPENQASM 2.0;
qreg q[2];
creg c[2];
measure q[0] -> c[1];
measure q[0] -> c[1];
`;
    const { circuit, notes } = parse(src);
    expect(circuit.gates.filter((g) => g.name === "measure")).toHaveLength(1);
    expect(notes).toContain("Each measurement now writes the classical bit with its qubit's number.");
    expect(notes).toContain("Repeated measurements of the same qubit were merged into one.");
  });

  test.each([
    ["no header", "qreg q[1];\nh q[0];\n", /isn't an OpenQASM file/],
    ["unknown gate", "OPENQASM 2.0;\nqreg q[1];\nu3(0,0,0) q[0];\n", /Line 3: the composer has no "u3" gate/],
    ["custom gate", "OPENQASM 2.0;\nqreg q[1];\ngate foo a { h a; }\n", /Line 3: blocks/],
    ["reset", "OPENQASM 3.0;\nqubit[1] q;\nreset q[0];\n", /"reset" isn't supported/],
    ["out of range", "OPENQASM 3.0;\nqubit[1] q;\nh q[1];\n", /out of range/],
    ["unknown register", "OPENQASM 3.0;\nqubit[1] q;\nh r[0];\n", /no qubit register named "r"/],
    ["bad angle", "OPENQASM 3.0;\nqubit[1] q;\nrx(theta) q[0];\n", /can't read the angle "theta"/],
    ["missing angle", "OPENQASM 3.0;\nqubit[1] q;\nrx q[0];\n", /rx takes one angle/],
    ["same qubit twice", "OPENQASM 3.0;\nqubit[2] q;\ncx q[0], q[0];\n", /two different qubits/],
    ["no qubits", "OPENQASM 3.0;\n", /declares no qubits/],
    ["missing semicolon", "OPENQASM 3.0;\nqubit[1] q;\nh q[0]\n", /missing ";"/],
  ])("rejects %s", (_, src, message) => {
    expect(() => parse(src)).toThrow(QasmImportError);
    expect(() => parse(src)).toThrow(message);
  });

  test("rejects more qubits than the editor allows", () => {
    expect(() => parse("OPENQASM 3.0;\nqubit[5] q;\n", 4)).toThrow(/uses 5 qubits; the composer allows up to 4/);
  });
});

const g = (name: GateName, qubits: number[], column: number, params?: number[]): PlacedGate => ({
  id: id(),
  name,
  qubits,
  column,
  ...(params ? { params } : {}),
});
const BELL: Circuit = { numQubits: 2, gates: [g("h", [0], 0), g("cx", [0, 1], 1), g("measure", [0], 2), g("measure", [1], 2)] };
const GHZ: Circuit = {
  numQubits: 3,
  gates: [g("h", [0], 0), g("cx", [0, 1], 1), g("cx", [1, 2], 2), g("barrier", [0, 1, 2], 3), ...[0, 1, 2].map((q) => g("measure", [q], 4))],
};
const ROTATIONS: Circuit = {
  numQubits: 2,
  gates: [
    g("rx", [0], 0, [Math.PI / 2]),
    g("ry", [1], 0, [-Math.PI / 4]),
    g("rz", [0], 1, [0.5]),
    g("rz", [1], 1, [(2 * Math.PI) / 3]),
    g("sx", [0], 2),
    g("sdg", [1], 2),
    g("swap", [0, 1], 3),
    g("cz", [1, 0], 4),
  ],
};

describe("OpenQASM panel: round trips", () => {
  test.each([
    ["Bell", BELL],
    ["GHZ", GHZ],
    ["rotations", ROTATIONS],
  ])("%s through 3.0 and 2.0 gives the same gates", (_, circuit) => {
    for (const text of [toQasm3(circuit), toQasm2(circuit)]) {
      const back = parse(text).circuit;
      expect(back.numQubits).toBe(circuit.numQubits);
      const a = toLrCircuit(back).instructions;
      const b = toLrCircuit(circuit).instructions;
      expect(a.map((i) => [i.name, i.qubits, i.clbits])).toEqual(b.map((i) => [i.name, i.qubits, i.clbits]));
      a.forEach((ins, k) => (ins.params ?? []).forEach((p, j) => expect(p).toBeCloseTo(b[k].params![j], 9)));
    }
  });

  test("2.0 output: qreg, creg and arrow measurements", () => {
    const text = toQasm2(BELL);
    expect(text).toContain("OPENQASM 2.0;");
    expect(text).toContain('include "qelib1.inc";');
    expect(text).toContain("qreg q[2];");
    expect(text).toContain("creg c[2];");
    expect(text).toContain("measure q[1] -> c[1];");
    expect(qasmFor(BELL, "3.0")).toContain("c[1] = measure q[1];");
    expect(qasmFor(BELL, "2.0")).toBe(text);
  });
});

describe("OpenQASM panel: syntax", () => {
  test("both measure forms, mixed in one file", () => {
    const src = "OPENQASM 3.0;\nqubit[2] q;\nbit[2] c;\nmeasure q[0] -> c[0];\nc[1] = measure q[1];\n";
    expect(instructions(src).map((i) => [i.name, i.qubits])).toEqual([
      ["measure", [0]],
      ["measure", [1]],
    ]);
  });

  test.each([
    ["pi", Math.PI],
    ["pi/2", Math.PI / 2],
    ["-pi/4", -Math.PI / 4],
    ["0.5", 0.5],
    ["2*pi/3", (2 * Math.PI) / 3],
  ])("angle %s", (expr, value) => {
    const [ins] = instructions(`OPENQASM 2.0;\nqreg q[1];\nrz(${expr}) q[0];\n`);
    expect(ins.params![0]).toBeCloseTo(value, 12);
  });

  test("gates go in the earliest free column; a barrier spans every qubit", () => {
    const src = "OPENQASM 3.0;\nqubit[3] q;\nh q[0];\nx q[2];\ncx q[0], q[1];\nh q[2];\nbarrier q;\nx q[1];\n";
    const at = parse(src).circuit.gates.map((x) => [x.name, x.qubits, x.column]);
    expect(at).toEqual([
      ["h", [0], 0],
      ["x", [2], 0],
      ["cx", [0, 1], 1],
      ["h", [2], 1],
      ["barrier", [0, 1, 2], 2],
      ["x", [1], 3],
    ]);
  });

  test("colour marker: the gate each line applies", () => {
    expect(gateOnLine("h q[0];")).toBe("h");
    expect(gateOnLine("  rx(pi/2) q[1]; // turn")).toBe("rx");
    expect(gateOnLine("CX q[0], q[1];")).toBe("cx");
    expect(gateOnLine("c[0] = measure q[0];")).toBe("measure");
    expect(gateOnLine("measure q[0] -> c[0];")).toBe("measure");
    expect(gateOnLine("barrier q[0], q[1];")).toBe("barrier");
    for (const other of ["OPENQASM 3.0;", 'include "stdgates.inc";', "qubit[2] q;", "creg c[2];", "", "// h q[0];", "u3(0,0,0) q[0];"]) {
      expect(gateOnLine(other)).toBeNull();
    }
  });
});

describe("OpenQASM panel: applying an edit", () => {
  test("an unsupported line: error on that line, nothing applied", () => {
    const text = toQasm3(BELL).replace("cx q[0], q[1];", "ccx q[0], q[1], q[0];");
    const line = text.split("\n").findIndex((l) => l.startsWith("ccx")) + 1;
    const edit = applyQasmEdit(text, BELL, 36, id);
    expect(edit).toEqual({ kind: "error", line, message: 'the composer has no "ccx" gate.' });
    expect(new QasmImportError("x", 4).line).toBe(4);
  });

  test("errors carry their line: missing semicolon, bad angle, out of range", () => {
    const base = "OPENQASM 3.0;\nqubit[2] q;\n";
    expect(applyQasmEdit(base + "h q[0]\n", BELL, 36, id)).toMatchObject({ kind: "error", line: 3 });
    expect(applyQasmEdit(base + "h q[0];\nrx(theta) q[1];\n", BELL, 36, id)).toMatchObject({ kind: "error", line: 4 });
    expect(applyQasmEdit(base + "x q[5];\n", BELL, 36, id)).toMatchObject({ kind: "error", line: 3 });
    expect(applyQasmEdit("", BELL, 36, id)).toMatchObject({ kind: "error", line: 1 });
    expect(applyQasmEdit("OPENQASM 3.0;\nqubit[5] q;\n", BELL, 4, id)).toMatchObject({ kind: "error", line: null });
  });

  test("the same program, reformatted or in 2.0, changes nothing", () => {
    expect(applyQasmEdit(toQasm3(BELL), BELL, 36, id)).toEqual({ kind: "same" });
    expect(applyQasmEdit(toQasm2(BELL), BELL, 36, id)).toEqual({ kind: "same" });
    const spaced = toQasm3(BELL).replace("h q[0];", "// first\nh   q[0] ;");
    expect(applyQasmEdit(spaced, BELL, 36, id)).toEqual({ kind: "same" });
  });

  test("a different program is applied", () => {
    const edit = applyQasmEdit(toQasm3(BELL).replace("h q[0];", "x q[0];"), BELL, 36, id);
    expect(edit.kind).toBe("apply");
    if (edit.kind === "apply") expect(edit.circuit.gates.map((x) => x.name)).toEqual(["x", "cx", "measure", "measure"]);
    // A qubit added in the text is a change too.
    expect(applyQasmEdit(toQasm3({ ...BELL, numQubits: 3 }), BELL, 36, id).kind).toBe("apply");
  });
});

describe("OpenQASM status line (one line, truncated, full text on hover)", () => {
  test("in sync, editing, a note", () => {
    expect(qasmStatusLine(1, null, false, null)).toBe("1 line · In sync");
    expect(qasmStatusLine(5, null, true, null)).toBe("5 lines · Editing");
    expect(qasmStatusLine(5, null, false, "Measurement bit set to 0.")).toBe("5 lines · Measurement bit set to 0.");
  });

  test("a line error keeps the whole message for the hover title", () => {
    const long = "Unknown gate 'foo'. Use one of h, x, y, z, s, sdg, t, tdg, sx, rx, ry, rz, cx, cz, swap, measure, barrier.";
    expect(qasmStatusLine(8, { line: 3, message: long }, false, null)).toBe(`8 lines · Line 3: ${long}`);
    expect(qasmStatusLine(8, { line: null, message: "File too large" }, true, null)).toBe("8 lines · File too large");
  });
});
