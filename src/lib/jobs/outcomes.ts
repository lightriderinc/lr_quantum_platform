// Helpers for showing measurement outcomes (bitstrings) in job results and
// the composer, where a 36-qubit job gives 36-character keys.

/** Bars shown before "Show all N outcomes". */
export const RESULT_TOP_OUTCOMES = 10;

/**
 * A bitstring short enough for a label: kept whole up to `max` characters,
 * otherwise the start and end with "…" between them (the full string goes
 * in a tooltip). "0101010101010101010110" with max 16 gives "0101010…1010110".
 */
export function shortenBitstring(bits: string, max = 16): string {
  if (bits.length <= max) return bits;
  const keep = Math.max(2, max - 1);
  const head = Math.ceil(keep / 2);
  const tail = keep - head;
  return `${bits.slice(0, head)}…${bits.slice(bits.length - tail)}`;
}

/** Outcomes largest first (ties by bitstring), and the slice to draw: the top RESULT_TOP_OUTCOMES unless `showAll`. */
export function visibleOutcomes(
  counts: Record<string, number>,
  showAll: boolean,
): { shown: [string, number][]; total: number } {
  const sorted = Object.entries(counts).sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  return { shown: showAll ? sorted : sorted.slice(0, RESULT_TOP_OUTCOMES), total: sorted.length };
}

/** The stored circuit's shape, as far as measured bits go (JobDetail["circuit"]). */
interface MeasuredCircuit {
  instructions: { name: string; qubits: number[]; clbits?: number[] }[];
}

/**
 * Classical bits a measurement writes, highest first (the left-to-right order
 * of a label). Null with no circuit or no measurement: keys are shown as they come.
 */
export function writtenClbits(circuit: MeasuredCircuit | null | undefined): number[] | null {
  if (!circuit || !Array.isArray(circuit.instructions)) return null;
  const written = new Set<number>();
  for (const inst of circuit.instructions) {
    if (inst.name !== "measure") continue;
    const bit = inst.clbits?.[0] ?? inst.qubits?.[0];
    if (Number.isInteger(bit) && bit >= 0) written.add(bit);
  }
  return written.size > 0 ? [...written].sort((a, b) => b - a) : null;
}

/**
 * Counts over only the classical bits a measurement writes, highest bit on the
 * left, the same rule as the composer preview: measuring q0 of two qubits turns
 * {"00": 480, "01": 520} into {"0": 480, "1": 520}. Unwritten positions are
 * dropped and keys that then match are merged, so the total is unchanged.
 * Keys are read with bit 0 on the right; spaces (register separators) are
 * ignored. A key too short to hold every written bit (already compact) or not
 * a bitstring is kept as it is.
 */
export function measuredCounts(
  counts: Record<string, number>,
  circuit: MeasuredCircuit | null | undefined,
): Record<string, number> {
  const written = writtenClbits(circuit);
  if (!written) return counts;
  const out: Record<string, number> = {};
  for (const [raw, n] of Object.entries(counts)) {
    const key = raw.replace(/\s+/g, "");
    const label = /^[01]+$/.test(key) && key.length > written[0]
      ? written.map((bit) => key[key.length - 1 - bit]).join("")
      : raw;
    out[label] = (out[label] ?? 0) + n;
  }
  return out;
}
