import { describe, expect, test } from "vitest";
import { CIRCUIT_TEMPLATES } from "@/lib/circuits/templates";
import { fromLrCircuit, toLrCircuit, toQasm3 } from "./circuit";
import { isQasmFileName, parseQasm, QasmImportError } from "./qasm";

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
