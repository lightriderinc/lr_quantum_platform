// OpenQASM import for the composer's "Upload circuit" button: reads an
// OpenQASM 2 or 3 file and lays it out on the grid. Only what the grid can
// show is accepted (the palette's gates, measure, barrier, plus a few exact
// aliases); anything else (custom gate definitions, classical control, reset)
// is rejected with a message naming the line, rather than silently dropped.
// Pure functions only, so all of it is unit tested.

import {
  gateDef,
  gateSpan,
  MIN_QUBITS,
  parseAngle,
  toQasm2,
  toQasm3,
  type Circuit,
  type GateName,
  type PlacedGate,
} from "./circuit";

/** Uploads larger than this are refused before reading: no circuit the grid can show comes close. */
export const QASM_MAX_BYTES = 1024 * 1024;

/** True when a file name has the .qasm extension (any case). */
export function isQasmFileName(name: string): boolean {
  return /\.qasm$/i.test(name.trim());
}

export class QasmImportError extends Error {
  /** The 1-based line the problem is on, when there is one. */
  readonly line: number | null;
  constructor(message: string, line: number | null = null) {
    super(message);
    this.name = "QasmImportError";
    this.line = line;
  }
}

export interface QasmImport {
  circuit: Circuit;
  /** Things that changed on the way in, in plain words; empty when nothing did. */
  notes: string[];
}

// Names in the file that are exactly a palette gate. p/u1/phase(λ) equal
// rz(λ) up to a global phase, which no measurement can see.
const ALIASES: Record<string, GateName> = {
  CX: "cx",
  cnot: "cx",
  p: "rz",
  u1: "rz",
  phase: "rz",
};
// Identity gates: nothing to place.
const IDENTITY = new Set(["id", "i"]);
const PALETTE = new Set<string>(["h", "x", "y", "z", "s", "t", "sdg", "tdg", "sx", "rx", "ry", "rz", "cx", "cz", "swap"]);

interface Register {
  start: number;
  size: number;
}

/** A gate, measure or barrier in file order, on flattened qubit indices. */
type Op =
  | { kind: "gate"; name: GateName; qubits: number[]; params?: number[] }
  | { kind: "measure"; qubit: number; clbit: number }
  | { kind: "barrier" };

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, "");
}

/** Splits on `;` and keeps the line each statement starts on, for error messages. */
function statements(src: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  let line = 1;
  let start = 1;
  let buf = "";
  for (const ch of src) {
    if (buf.trim() === "") start = line;
    if (ch === "\n") line++;
    if (ch === "{") throw new QasmImportError(`Line ${start}: blocks (gate definitions, if, for) aren't supported.`, start);
    if (ch === ";") {
      if (buf.trim()) out.push({ text: buf.trim().replace(/\s+/g, " "), line: start });
      buf = "";
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) throw new QasmImportError(`Line ${start}: missing ";" at the end of the statement.`, start);
  return out;
}

/** Splits "a, f(b, c), d" on top-level commas. */
function splitArgs(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let buf = "";
  for (const ch of text) {
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (ch === "," && depth === 0) {
      parts.push(buf.trim());
      buf = "";
    } else buf += ch;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

/**
 * Reads an OpenQASM 2 or 3 circuit into the composer's grid. Registers are
 * laid end to end in the order declared. Throws QasmImportError, with the
 * line, for anything the grid can't show; `maxQubits` is the editor's limit
 * and `newId` names each gate.
 */
export function parseQasm(source: string, maxQubits: number, newId: () => string): QasmImport {
  const notes: string[] = [];
  const stmts = statements(stripComments(source));
  if (stmts.length === 0 || !/^OPENQASM\s+[23](\.\d+)?$/i.test(stmts[0].text)) {
    throw new QasmImportError('This isn\'t an OpenQASM file: it must start with "OPENQASM 2.0;" or "OPENQASM 3.0;".', stmts[0]?.line ?? 1);
  }

  const qregs = new Map<string, Register>();
  const cregs = new Map<string, Register>();
  let numQubits = 0;
  let numClbits = 0;
  const ops: Op[] = [];
  let dropped = 0;

  const fail = (line: number, msg: string): never => {
    throw new QasmImportError(`Line ${line}: ${msg}`, line);
  };

  /** "q" (whole register) or "q[2]" as flat indices. */
  function operand(text: string, regs: Map<string, Register>, what: string, line: number): number[] {
    const m = /^([A-Za-z_]\w*)\s*(?:\[\s*(\d+)\s*\])?$/.exec(text);
    if (!m) fail(line, `can't read the ${what} "${text}".`);
    const reg = regs.get(m![1]);
    if (!reg) fail(line, `no ${what} register named "${m![1]}".`);
    if (m![2] === undefined) return Array.from({ length: reg!.size }, (_, i) => reg!.start + i);
    const i = Number(m![2]);
    if (i >= reg!.size) fail(line, `${m![1]}[${i}] is out of range (the register has ${reg!.size}).`);
    return [reg!.start + i];
  }

  /** Lines up whole-register and single operands: "h q" or "cx q, r[0]" apply once per index. */
  function broadcast(lists: number[][], line: number): number[][] {
    const sizes = new Set(lists.filter((l) => l.length > 1).map((l) => l.length));
    if (sizes.size > 1) fail(line, "registers of different sizes in one statement.");
    const n = sizes.size ? [...sizes][0] : 1;
    return Array.from({ length: n }, (_, k) => lists.map((l) => (l.length === 1 ? l[0] : l[k])));
  }

  function declare(regs: Map<string, Register>, name: string, size: number, line: number, kind: "qubit" | "bit") {
    if (qregs.has(name) || cregs.has(name)) fail(line, `"${name}" is declared twice.`);
    if (!Number.isInteger(size) || size < 1) fail(line, `a register needs at least one ${kind}.`);
    if (kind === "qubit") {
      regs.set(name, { start: numQubits, size });
      numQubits += size;
    } else {
      regs.set(name, { start: numClbits, size });
      numClbits += size;
    }
  }

  for (const { text, line } of stmts.slice(1)) {
    let m: RegExpExecArray | null;
    if (/^include\s+"[^"]*"$/.test(text)) continue;

    // Declarations: qreg q[2]; creg c[2]; qubit[2] q; qubit q; bit[2] c; bit c;
    if ((m = /^qreg\s+([A-Za-z_]\w*)\s*\[\s*(\d+)\s*\]$/.exec(text))) {
      declare(qregs, m[1], Number(m[2]), line, "qubit");
      continue;
    }
    if ((m = /^creg\s+([A-Za-z_]\w*)\s*\[\s*(\d+)\s*\]$/.exec(text))) {
      declare(cregs, m[1], Number(m[2]), line, "bit");
      continue;
    }
    if ((m = /^qubit\s*(?:\[\s*(\d+)\s*\])?\s+([A-Za-z_]\w*)$/.exec(text))) {
      declare(qregs, m[2], m[1] === undefined ? 1 : Number(m[1]), line, "qubit");
      continue;
    }
    if ((m = /^bit\s*(?:\[\s*(\d+)\s*\])?\s+([A-Za-z_]\w*)$/.exec(text))) {
      declare(cregs, m[2], m[1] === undefined ? 1 : Number(m[1]), line, "bit");
      continue;
    }

    // Measurement: "measure q[0] -> c[0]", "c[0] = measure q[0]", "measure q[0]".
    m = /^measure\s+(.+?)\s*->\s*(.+)$/.exec(text) ?? null;
    let measureQ: string | null = null;
    let measureC: string | null = null;
    if (m) [measureQ, measureC] = [m[1], m[2]];
    else if ((m = /^(.+?)\s*=\s*measure\s+(.+)$/.exec(text))) [measureC, measureQ] = [m[1], m[2]];
    else if ((m = /^measure\s+(.+)$/.exec(text))) measureQ = m[1];
    if (measureQ !== null) {
      const qs = operand(measureQ, qregs, "qubit", line);
      const cs = measureC !== null ? operand(measureC, cregs, "bit", line) : null;
      if (cs && cs.length !== qs.length) fail(line, "the qubit and bit registers differ in size.");
      qs.forEach((q, k) => ops.push({ kind: "measure", qubit: q, clbit: cs ? cs[k] : q }));
      continue;
    }

    if ((m = /^barrier(?:\s+(.*))?$/.exec(text))) {
      for (const arg of m[1] ? splitArgs(m[1]) : []) operand(arg, qregs, "qubit", line);
      ops.push({ kind: "barrier" });
      continue;
    }

    if (/^(reset|gate|opaque|if|for|while|def|let|const|input|output|ctrl|inv|pow|negctrl|gphase|delay|box|cal|defcal)\b/.test(text)) {
      fail(line, `"${text.split(/[\s(]/)[0]}" isn't supported in the composer.`);
    }

    // A gate: name, optional (params), then qubit operands.
    m = /^([A-Za-z_]\w*)\s*(?:\((.*)\))?\s+(.+)$/.exec(text);
    if (!m) fail(line, `can't read "${text}".`);
    const [, rawName, rawParams, rawArgs] = m!;
    if (IDENTITY.has(rawName)) {
      dropped++;
      continue;
    }
    const name = (ALIASES[rawName] ?? (PALETTE.has(rawName) ? rawName : null)) as GateName | null;
    if (!name) fail(line, `the composer has no "${rawName}" gate.`);
    const def = gateDef(name!);
    const params = rawParams === undefined ? [] : splitArgs(rawParams).map((p) => {
      const v = parseAngle(p);
      if (v === null) fail(line, `can't read the angle "${p}".`);
      return v!;
    });
    if (params.length !== (def.angle ? 1 : 0)) {
      fail(line, def.angle ? `${rawName} takes one angle.` : `${rawName} takes no angle.`);
    }
    const args = splitArgs(rawArgs).map((a) => operand(a, qregs, "qubit", line));
    if (args.length !== def.arity) fail(line, `${rawName} acts on ${def.arity} ${def.arity === 1 ? "qubit" : "qubits"}.`);
    for (const qubits of broadcast(args, line)) {
      if (new Set(qubits).size !== qubits.length) fail(line, `${rawName} needs two different qubits.`);
      ops.push(params.length ? { kind: "gate", name: name!, qubits, params } : { kind: "gate", name: name!, qubits });
    }
  }

  if (numQubits < MIN_QUBITS) throw new QasmImportError("The file declares no qubits.");
  if (numQubits > maxQubits) {
    throw new QasmImportError(`The file uses ${numQubits} qubits; the composer allows up to ${maxQubits} here.`);
  }
  if (dropped > 0) notes.push(`Skipped ${dropped} identity ${dropped === 1 ? "gate" : "gates"}.`);
  if (ops.some((o) => o.kind === "measure" && o.clbit !== o.qubit)) {
    notes.push("Each measurement now writes the classical bit with its qubit's number.");
  }
  return { circuit: layout(numQubits, ops, notes, newId), notes };
}

/**
 * Places ops on the grid in file order, each in the first column free on
 * every row it covers. A qubit's last measurement goes in one shared final
 * column when nothing comes after it, as the templates do; one followed by
 * more gates stays where it is.
 */
function layout(numQubits: number, ops: Op[], notes: string[], id: () => string): Circuit {
  const all = Array.from({ length: numQubits }, (_, i) => i);
  const nextFree = new Array<number>(numQubits).fill(0);
  const gates: PlacedGate[] = [];

  // What a measurement is followed by on its qubit: nothing (it's trailing),
  // a gate (it stays in place), or another measurement (it's repeated, and
  // only the later one is kept: both would write the same bit).
  const after = (i: number, q: number) =>
    ops.slice(i + 1).find((p) => (p.kind === "gate" && p.qubits.includes(q)) || (p.kind === "measure" && p.qubit === q));

  const trailing = new Set<number>();
  let repeated = false;
  ops.forEach((o, i) => {
    const next = o.kind === "measure" ? after(i, o.qubit) : undefined;
    if (next?.kind === "measure") {
      repeated = true;
      return;
    }
    const place = (name: GateName, qubits: number[], params?: number[]) => {
      const [lo, hi] = gateSpan({ name, qubits }, numQubits);
      let column = 0;
      for (let q = lo; q <= hi; q++) column = Math.max(column, nextFree[q]);
      for (let q = lo; q <= hi; q++) nextFree[q] = column + 1;
      const gate: PlacedGate = { id: id(), name, qubits, column };
      if (params) gate.params = [...params];
      gates.push(gate);
    };
    if (o.kind === "barrier") place("barrier", all);
    else if (o.kind === "gate") place(o.name, o.qubits, o.params);
    else if (!next) trailing.add(o.qubit);
    else place("measure", [o.qubit]);
  });
  if (repeated) notes.push("Repeated measurements of the same qubit were merged into one.");

  const last = Math.max(0, ...nextFree);
  for (const q of [...trailing].sort((a, b) => a - b)) gates.push({ id: id(), name: "measure", qubits: [q], column: last });
  return { numQubits, gates };
}

/**
 * The palette gate a single line of QASM applies, for the editor's colour
 * marker: a gate (aliases included), measure or barrier; null for anything
 * else (header, declarations, comments, blank lines).
 */
export function gateOnLine(line: string): GateName | null {
  const text = line.replace(/\/\/.*$/, "").trim();
  if (/^(?:[A-Za-z_]\w*(?:\s*\[\s*\d+\s*\])?\s*=\s*)?measure\b/.test(text)) return "measure";
  const m = /^([A-Za-z_]\w*)\s*(?:\(|\s|;)/.exec(text);
  if (!m) return null;
  if (m[1] === "barrier") return "barrier";
  return ALIASES[m[1]] ?? (PALETTE.has(m[1]) ? (m[1] as GateName) : null);
}

// --- Two-way editing (the composer's OpenQASM panel) ------------------------

export type QasmVersion = "3.0" | "2.0";

/** The panel's text for a circuit, in the chosen version. */
export function qasmFor(circuit: Circuit, version: QasmVersion): string {
  return version === "2.0" ? toQasm2(circuit) : toQasm3(circuit);
}

export type QasmEdit =
  /** Parses to what the circuit already is: leave the grid alone (no undo step, same layout). */
  | { kind: "same" }
  /** A different circuit: apply it. `notes` say what changed on the way in. */
  | { kind: "apply"; circuit: Circuit; notes: string[] }
  /** Can't be applied; the circuit stays as it is. `line` is 1-based, null when the problem isn't on one line. */
  | { kind: "error"; line: number | null; message: string };

/**
 * What an edit to the QASM text means for the circuit. Compared by the
 * program it describes (same gates in the same order), not the grid layout,
 * so retyping or reformatting never moves gates on the grid.
 */
export function applyQasmEdit(text: string, current: Circuit, maxQubits: number, newId: () => string): QasmEdit {
  try {
    const { circuit, notes } = parseQasm(text, maxQubits, newId);
    if (circuit.numQubits === current.numQubits && toQasm3(circuit) === toQasm3(current)) return { kind: "same" };
    return { kind: "apply", circuit, notes };
  } catch (e) {
    if (e instanceof QasmImportError) {
      return { kind: "error", line: e.line, message: e.message.replace(/^Line \d+: /, "") };
    }
    return { kind: "error", line: null, message: "This couldn't be read." };
  }
}

/**
 * The OpenQASM panel's status line: "12 lines · In sync", "3 lines · Editing",
 * or the problem ("4 lines · Line 3: Unknown gate foo"). The panel truncates it
 * on one line, with this full text as the hover title.
 */
export function qasmStatusLine(
  lineCount: number,
  problem: { line: number | null; message: string } | null,
  dirty: boolean,
  note: string | null,
): string {
  const status = problem
    ? problem.line !== null
      ? `Line ${problem.line}: ${problem.message}`
      : problem.message
    : dirty
      ? "Editing"
      : (note ?? "In sync");
  return `${lineCount} ${lineCount === 1 ? "line" : "lines"} · ${status}`;
}
