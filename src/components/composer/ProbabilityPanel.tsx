"use client";

import { PREVIEW_MAX_QUBITS } from "@/lib/composer/circuit";
import {
  allStates,
  filterTest,
  formatNonZero,
  formatVarying,
  pageOf,
  parseOutcomeFilter,
  probabilitySummary,
  topOutcomeBars,
} from "@/lib/composer/probabilityViews";
import { formatPhase, phaseColor } from "@/lib/composer/qsphere";
import {
  CHART_TOP_OUTCOMES,
  chartAxisMax,
  probabilityChartData,
  type OutcomeProbability,
  type ProbabilityPreview,
  type QubitSummary,
} from "@/lib/composer/statevector";
import { useState } from "react";

const CHART_HEIGHT = 200;

const fmtPct = (p: number) => {
  const pct = p * 100;
  if (pct === 0) return "0%";
  if (pct < 0.1) return "<0.1%";
  return `${Number(pct.toFixed(pct < 10 ? 1 : 0))}%`;
};

type View = "top" | "all" | "qubits";

// Outcome probabilities from the in-browser simulation, in three views:
//  - Top outcomes: a vertical bar chart, like qBraid's: every basis state on
//    the x axis up to 5 bits (zeros included, so you can see what can't
//    happen), otherwise the 16 most likely outcomes. Bars use the same blue
//    as the job results.
//  - All states: every basis state as a row, zeros included, 64 a page.
//  - Per qubit: P(1) of each qubit and its relative phase.
// A search box filters the first two by bit pattern, and a summary line sits
// above the view (lib/composer/probabilityViews.ts).
export default function ProbabilityPanel({
  preview,
  measuredMidCircuit,
  qubits,
  labelBits,
}: {
  /** Null above PREVIEW_MAX_QUBITS: the chart is replaced by a note. */
  preview: ProbabilityPreview | null;
  /** Qubits with a gate after their measurement: the preview treats every measurement as final. */
  measuredMidCircuit: number[];
  /** Each qubit's reduced state (qubitSummaries); the Per qubit view shows when given. */
  qubits?: QubitSummary[] | null;
  /** The bit number of each outcome character, left to right, when only some bits are measured (so "q2=1" finds the right one). Default: bits-1 down to 0. */
  labelBits?: number[];
}) {
  const [view, setView] = useState<View>("top");
  const [query, setQuery] = useState("");
  const hasQubits = !!qubits && qubits.length > 0;
  const shownView: View = view === "qubits" && !hasQubits ? "top" : view;
  const tabs: { id: View; label: string }[] = [
    { id: "top", label: "Top outcomes" },
    { id: "all", label: "All states" },
    ...(hasQubits ? [{ id: "qubits" as const, label: "Per qubit" }] : []),
  ];

  return (
    <section className="default-radius border border-gray-50 bg-gray-50 p-4" aria-label="Probabilities">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-2">
        <h2 className="block text-md font-semibold text-gray-400">Probabilities</h2>
        <span className="text-xs text-gray-500">Ideal simulation, no noise</span>
      </div>
      {preview ? (
        <Views
          preview={preview}
          measuredMidCircuit={measuredMidCircuit}
          qubits={qubits ?? []}
          labelBits={labelBits}
          tabs={tabs}
          view={shownView}
          onView={setView}
          query={query}
          onQuery={setQuery}
        />
      ) : (
        <p className="py-10 text-center text-sm text-gray-500" data-preview-limit>
          Preview is available up to {PREVIEW_MAX_QUBITS} qubits. Run the circuit to see results.
        </p>
      )}
    </section>
  );
}

function Views({
  preview,
  measuredMidCircuit,
  qubits,
  labelBits,
  tabs,
  view,
  onView,
  query,
  onQuery,
}: {
  preview: ProbabilityPreview;
  measuredMidCircuit: number[];
  qubits: QubitSummary[];
  labelBits?: number[];
  tabs: { id: View; label: string }[];
  view: View;
  onView: (view: View) => void;
  query: string;
  onQuery: (query: string) => void;
}) {
  const filter = parseOutcomeFilter(query, preview.bits, labelBits);
  const test = filterTest(filter);
  const summary = probabilitySummary(preview);
  const searchable = view !== "qubits";

  return (
    <>
      <div className="mb-2 mt-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div role="tablist" aria-label="Probabilities view" className="flex gap-2 border-b border-gray-100">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={view === t.id}
              onClick={() => onView(t.id)}
              className={`inline-flex items-center px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer ${
                view === t.id
                  ? "border-b-2 border-[var(--brand-primary)] text-[var(--brand-primary)]"
                  : "text-gray-500 hover:text-gray-700"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {searchable && (
          <input
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="q1=1, q0=0 or 1?0"
            aria-label="Filter outcomes"
            aria-invalid={filter.kind === "error"}
            className={`w-48 default-radius border bg-white px-2 py-1 font-mono text-xs text-gray-700 ${
              filter.kind === "error" ? "border-red-300" : "border-gray-200"
            }`}
            data-outcome-filter
          />
        )}
      </div>
      {searchable && filter.kind === "error" && (
        <p className="mb-2 text-right text-xs text-red-500" data-outcome-filter-error>
          {filter.message}
        </p>
      )}
      <p className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500" data-probability-summary>
        <span>{formatNonZero(summary)}</span>
        <span>Top 2: {fmtPct(summary.top2)}</span>
        <span>{formatVarying(summary)}</span>
      </p>
      {view === "top" ? (
        <Chart
          preview={preview}
          measuredMidCircuit={measuredMidCircuit}
          bars={topOutcomeBars(preview, test)}
          filtered={filter.kind === "ok"}
        />
      ) : view === "all" ? (
        <AllStates key={`${preview.bits}:${query}`} states={allStates(preview).filter((s) => test(s.outcome))} />
      ) : (
        <PerQubit qubits={qubits} />
      )}
    </>
  );
}

function Chart({
  preview,
  measuredMidCircuit,
  bars,
  filtered,
}: {
  preview: ProbabilityPreview;
  measuredMidCircuit: number[];
  /** The bars to draw: the chart's own (topOutcomeBars), under the search filter. */
  bars: OutcomeProbability[];
  filtered: boolean;
}) {
  const { bits } = preview;
  const data = { ...probabilityChartData(preview), bars };
  const axisMax = chartAxisMax(Math.max(0, ...data.bars.map((b) => b.probability)));
  const showValues = data.bars.length <= 16;
  const verticalLabels = bits >= 3;

  return (
    <>
      <p className="mb-8 text-xs text-gray-500">
        {preview.basis === "all"
          ? "No measurements yet. Showing every qubit."
          : "Outcomes of the measured bits, highest bit on the left."}
        {data.mode === "top" &&
          !filtered &&
          data.nonZero > data.bars.length &&
          ` Showing the ${CHART_TOP_OUTCOMES} most likely of ${data.nonZero.toLocaleString()} outcomes.`}
      </p>
      {measuredMidCircuit.length > 0 && (
        <p className="mb-3 text-xs text-amber-700">
          Qubit {measuredMidCircuit.join(", ")} has gates after its measurement. The preview treats every measurement as final.
        </p>
      )}

      {data.bars.length === 0 ? (
        <p className="py-10 text-center text-sm text-gray-500">No matching outcomes</p>
      ) : (
        <div className="flex gap-2" role="img" aria-label="Outcome probabilities">
          {/* y axis */}
          <div className="relative w-10 shrink-0 text-right text-[10px] text-gray-500 tabular-nums" style={{ height: CHART_HEIGHT }}>
            {[1, 0.5, 0].map((f) => (
              <span key={f} className="absolute right-1 -translate-y-1/2" style={{ top: (1 - f) * CHART_HEIGHT }}>
                {fmtPct(axisMax * f)}
              </span>
            ))}
          </div>

          <div className="min-w-0 flex-1 overflow-x-auto">
            <div className="min-w-full" style={{ width: Math.max(data.bars.length * 22, 0) }}>
              {/* plot */}
              <div className="relative border-b border-l border-gray-300" style={{ height: CHART_HEIGHT }}>
                {[0.5, 1].map((f) => (
                  <span key={f} className="absolute inset-x-0 border-t border-dashed border-gray-200" style={{ top: (1 - f) * CHART_HEIGHT }} />
                ))}
                <div className="absolute inset-0 flex items-end justify-around gap-1 px-1">
                  {data.bars.map(({ outcome, probability }) => {
                    const h = axisMax > 0 ? (probability / axisMax) * CHART_HEIGHT : 0;
                    return (
                      <div
                        key={outcome}
                        className="relative flex h-full max-w-14 min-w-3 flex-1 flex-col items-center justify-end"
                        title={`|${outcome}⟩ ${fmtPct(probability)}`}
                      >
                        {showValues && probability > 0 && (
                          <span className="mb-0.5 text-[10px] text-gray-600 tabular-nums">{fmtPct(probability)}</span>
                        )}
                        <div className="w-full rounded-t bg-blue-500 transition-all duration-300" style={{ height: h }} />
                      </div>
                    );
                  })}
                </div>
              </div>
              {/* x axis */}
              <div className="flex justify-around gap-1 px-1 pt-1">
                {data.bars.map(({ outcome }) => (
                  <span
                    key={outcome}
                    className="flex max-w-14 min-w-3 flex-1 justify-center font-mono text-[10px] text-gray-600"
                    style={verticalLabels ? { writingMode: "vertical-rl", transform: "rotate(180deg)" } : undefined}
                  >
                    {outcome}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Every basis state as a row, zeros included, 64 a page. Keyed by the parent on bits and query, so a new filter starts at page 1. */
function AllStates({ states }: { states: OutcomeProbability[] }) {
  const [page, setPage] = useState(0);
  const p = pageOf(states, page);
  if (states.length === 0) return <p className="py-10 text-center text-sm text-gray-500">No matching outcomes</p>;
  return (
    <div data-all-states>
      <div className="max-h-80 space-y-1 overflow-y-auto default-radius border border-gray-100 bg-white p-3">
        {p.items.map(({ outcome, probability }) => (
          <div key={outcome} className="flex items-center gap-2 text-xs">
            <span className="shrink-0 font-mono text-gray-700">|{outcome}⟩</span>
            <div className="h-3 flex-1 overflow-hidden rounded bg-gray-100">
              <div className="h-3 rounded bg-blue-500" style={{ width: `${probability * 100}%` }} />
            </div>
            <span className="w-12 shrink-0 text-right tabular-nums text-gray-500">{fmtPct(probability)}</span>
          </div>
        ))}
      </div>
      {p.pages > 1 && (
        <div className="mt-2 flex items-center justify-end gap-3 text-xs text-gray-500" data-all-states-pager>
          <span className="tabular-nums">{p.label}</span>
          <button
            type="button"
            onClick={() => setPage(p.page - 1)}
            disabled={p.page === 0}
            className="brand-link cursor-pointer disabled:cursor-default disabled:opacity-40"
          >
            Prev
          </button>
          <button
            type="button"
            onClick={() => setPage(p.page + 1)}
            disabled={p.page >= p.pages - 1}
            className="brand-link cursor-pointer disabled:cursor-default disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}

/** One row per qubit: P(1) as a bar, and the relative phase as a small disk. */
function PerQubit({ qubits }: { qubits: QubitSummary[] }) {
  return (
    <div className="space-y-1.5 default-radius border border-gray-100 bg-white p-3" data-per-qubit>
      {qubits.map((q) => (
        <div key={q.qubit} className="flex items-center gap-2 text-xs">
          <span className="w-8 shrink-0 font-mono text-gray-700">q{q.qubit}</span>
          <div className="h-3 flex-1 overflow-hidden rounded bg-gray-100" title={`P(1) ${fmtPct(q.p1)}`}>
            <div className="h-3 rounded bg-blue-500 transition-all duration-300" style={{ width: `${q.p1 * 100}%` }} />
          </div>
          <span className="w-16 shrink-0 text-right tabular-nums text-gray-500">P(1) {fmtPct(q.p1)}</span>
          <PhaseDisk phase={q.phase} />
        </div>
      ))}
    </div>
  );
}

/** A small disk with a line at the phase angle (0 to the right, π/2 up), in the Q-sphere's phase colour; empty grey when there is no phase. */
function PhaseDisk({ phase }: { phase: number | null }) {
  const c = 9;
  const r = 7;
  const label = phase === null ? "No phase" : `Phase ${formatPhase(phase)}`;
  return (
    <svg viewBox="0 0 18 18" className="h-[18px] w-[18px] shrink-0" role="img" aria-label={label}>
      <title>{label}</title>
      <circle cx={c} cy={c} r={r} fill="white" stroke={phase === null ? "#d1d5db" : phaseColor(phase)} strokeWidth={1.5} />
      {phase !== null && (
        <line
          x1={c}
          y1={c}
          x2={c + r * Math.cos(phase)}
          y2={c - r * Math.sin(phase)}
          stroke={phaseColor(phase)}
          strokeWidth={2}
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}
