import { toLrCircuit, type Circuit } from "@/lib/composer/circuit";
import type { SessionRun } from "@/lib/composer/sessionHistory";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, test } from "vitest";
import RunHistory from "./RunHistory";

const bell: Circuit = {
  numQubits: 2,
  gates: [
    { id: "a", name: "h", qubits: [0], column: 0 },
    { id: "b", name: "cx", qubits: [0, 1], column: 1 },
  ],
};

const compare: SessionRun = {
  id: "compare-1",
  kind: "compare",
  jobs: [
    { backend: "ionq-simulator", name: "IonQ Simulator", jobId: "job-1", error: null },
    { backend: "iqm-garnet", name: "IQM Garnet", jobId: "job-2", error: null },
  ],
  ideal: { "00": 0.5, "11": 0.5 },
  shots: 1000,
  submittedAt: "2026-12-09T10:00:00.000Z",
  jobName: "Noise check",
  circuit: bell,
  templateName: null,
};
const single: SessionRun = { ...compare, id: "single-1", kind: "single", jobs: [compare.jobs[0]], jobName: null, templateName: "Bell state" };

function render(runs: SessionRun[], open = true, currentCircuitKey = "") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["lr-job-detail", "job-1"], { id: "job-1", status: "COMPLETED" });
  client.setQueryData(["lr-job-detail", "job-2"], { id: "job-2", status: "PROCESSING" });
  const noop = () => {};
  return renderToString(
    createElement(
      QueryClientProvider,
      { client },
      createElement(RunHistory, {
        runs,
        open,
        onOpenChange: noop,
        reveal: null,
        currentCircuitKey,
        onOpenInEditor: noop,
        onRemove: noop,
        onClear: noop,
      }),
    ),
  );
}

describe("composer run history", () => {
  test("one row per run, newest open with its results; each sums up the run", () => {
    const html = render([compare, single]);
    expect(html.match(/data-run-row=/g)).toHaveLength(2);
    expect(html).toContain("Noise check");
    expect(html).toContain("Bell state");
    expect(html).toContain("IonQ Simulator, IQM Garnet");
    expect(html).toContain("1 of 2 completed");
    // Only the newest is open: one results grid.
    expect(html.match(/data-compare-results/g)).toHaveLength(1);
    expect(html).toContain("data-run-open-in-editor");
  });

  test("closed: just the header and count", () => {
    const html = render([compare, single], false);
    expect(html).toContain("Runs in this tab");
    expect(html).not.toContain("data-run-row=");
  });

  test("a run whose circuit is already in the editor says so instead of offering to open it", () => {
    const html = render([compare], true, JSON.stringify(toLrCircuit(bell)));
    expect(html).toContain("data-run-in-editor");
    expect(html).not.toContain("data-run-open-in-editor");
  });
});
