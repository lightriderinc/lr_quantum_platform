import { probabilityChartData, type OutcomeProbability, type ProbabilityPreview } from "./statevector";

// The Probabilities panel's views (Top outcomes, All states, Per qubit), its
// outcome filter and its summary line. Pure, so the parsing, paging and maths
// are unit tested; ProbabilityPanel only draws.

// --- Filter ---------------------------------------------------------------

export type OutcomeFilter =
  | { kind: "none" }
  | { kind: "ok"; test: (outcome: string) => boolean }
  | { kind: "error"; message: string };

/**
 * A search box query as a test on outcome labels (highest bit on the left).
 *
 *  - Terms: "q1=1, q0=0" (comma or space separated). qN is bit N; by default
 *    that is the Nth character from the right. `labelBits` gives the bit
 *    number of each character, left to right, when the label holds only some
 *    bits (for example measuring q2 and q0 gives "ab" with labelBits [2, 0]).
 *  - Pattern: "1?0", one character per label character; ? or * matches either.
 *
 * Empty is no filter. Anything else is an error, and nothing is filtered.
 */
export function parseOutcomeFilter(query: string, bits: number, labelBits?: number[]): OutcomeFilter {
  const q = query.trim();
  if (q === "") return { kind: "none" };
  const order = labelBits && labelBits.length === bits ? labelBits : Array.from({ length: bits }, (_, i) => bits - 1 - i);

  if (/^[01?*]+$/.test(q)) {
    if (q.length !== bits) return { kind: "error", message: `Use ${bits} characters` };
    const want = [...q];
    return { kind: "ok", test: (o) => o.length === bits && want.every((c, i) => c === "?" || c === "*" || o[i] === c) };
  }

  // "q2 = 1" is one term: drop spaces around "=" before splitting.
  const terms = q.replace(/\s*=\s*/g, "=").split(/[\s,]+/).filter(Boolean);
  const checks: { pos: number; value: string }[] = [];
  for (const term of terms) {
    const m = /^q(\d+)\s*=\s*([01])$/i.exec(term);
    if (!m) return { kind: "error", message: "Use q1=1, q0=0 or 1?0" };
    const pos = order.indexOf(Number(m[1]));
    if (pos < 0) return { kind: "error", message: `No q${m[1]} in the outcomes` };
    checks.push({ pos, value: m[2] });
  }
  return { kind: "ok", test: (o) => checks.every(({ pos, value }) => o[pos] === value) };
}

const matchAll = () => true;

export function filterTest(filter: OutcomeFilter): (outcome: string) => boolean {
  return filter.kind === "ok" ? filter.test : matchAll;
}

// --- Top outcomes ---------------------------------------------------------

/**
 * The Top outcomes chart's bars under a filter. Up to 5 bits every basis
 * state is a bar, so matching ones are kept (zeros included); above that the
 * most likely matching outcomes.
 */
export function topOutcomeBars(preview: ProbabilityPreview, test: (outcome: string) => boolean = matchAll): OutcomeProbability[] {
  const data = probabilityChartData(preview);
  if (data.mode === "all") return data.bars.filter((b) => test(b.outcome));
  return probabilityChartData({ ...preview, outcomes: preview.outcomes.filter((o) => test(o.outcome)) }).bars;
}

// --- All states -----------------------------------------------------------

/** Every basis state of the preview's bits in bitstring order, zeros included. */
export function allStates(preview: ProbabilityPreview): OutcomeProbability[] {
  const byOutcome = new Map(preview.outcomes.map((o) => [o.outcome, o.probability]));
  return Array.from({ length: 2 ** preview.bits }, (_, i) => {
    const outcome = i.toString(2).padStart(preview.bits, "0");
    return { outcome, probability: byOutcome.get(outcome) ?? 0 };
  });
}

export const STATES_PAGE_SIZE = 64;

export interface Page<T> {
  items: T[];
  /** Zero-based, clamped to the pages there are. */
  page: number;
  pages: number;
  total: number;
  /** "1 to 64 of 256"; empty when there is a single page. */
  label: string;
}

export function pageOf<T>(items: T[], page: number, size = STATES_PAGE_SIZE): Page<T> {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const p = Math.min(Math.max(0, Math.floor(page) || 0), pages - 1);
  const start = p * size;
  const end = Math.min(items.length, start + size);
  return {
    items: items.slice(start, end),
    page: p,
    pages,
    total: items.length,
    label: pages > 1 ? `${(start + 1).toLocaleString("en-US")} to ${end.toLocaleString("en-US")} of ${items.length.toLocaleString("en-US")}` : "",
  };
}

// --- Summary --------------------------------------------------------------

export interface ProbabilitySummary {
  /** Outcomes above zero. */
  nonZero: number;
  /** Every basis state of the bits (2^bits). */
  total: number;
  /** Share of the two most likely outcomes (0 to 1). */
  top2: number;
  /** Bit positions that differ among the non-zero outcomes. */
  varying: number;
  /** Bit positions every non-zero outcome agrees on. */
  fixed: number;
}

export function probabilitySummary(preview: ProbabilityPreview): ProbabilitySummary {
  const { bits, outcomes } = preview;
  const top2 = [...outcomes]
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 2)
    .reduce((sum, o) => sum + o.probability, 0);
  let varying = 0;
  if (outcomes.length > 0) {
    const first = outcomes[0].outcome;
    for (let i = 0; i < bits; i++) if (outcomes.some((o) => o.outcome[i] !== first[i])) varying++;
  }
  return { nonZero: outcomes.length, total: 2 ** bits, top2: Math.min(1, top2), varying, fixed: bits - varying };
}

/** "3 of 8 states above zero". */
export function formatNonZero(s: ProbabilitySummary): string {
  return `${s.nonZero.toLocaleString("en-US")} of ${s.total.toLocaleString("en-US")} states above zero`;
}

/** "2 qubits vary, 1 fixed". */
export function formatVarying(s: ProbabilitySummary): string {
  return `${s.varying} ${s.varying === 1 ? "qubit varies" : "qubits vary"}, ${s.fixed} fixed`;
}
