"use client";

import JobStatusBadge from "@/components/jobs/JobStatusBadge";
import { circuitStats, toLrCircuit } from "@/lib/composer/circuit";
import { runProgress, runTitle, type SessionRun } from "@/lib/composer/sessionHistory";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MdCheck, MdChevronRight, MdClose, MdHistory, MdOpenInBrowser } from "react-icons/md";
import RunResults, { useJobDetails } from "./RunResults";

// "Runs in this tab": every run sent from the composer in this tab, newest
// first, so results are still here after visiting another page and coming
// back. Each row sums a run up at a glance (name, backends, shots, size,
// status, time) and opens in place to its results side by side. A new run
// opens on its own and closes the others, so the latest result is always the
// one in view. A run's circuit can go back into the editor (one undo step).
// Removing a run only takes it off this list; its jobs stay in Jobs.
export default function RunHistory({
  runs,
  open,
  onOpenChange,
  reveal,
  currentCircuitKey,
  onOpenInEditor,
  onRemove,
  onClear,
}: {
  runs: SessionRun[];
  /** Whether the list is shown, or just its header. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A run just sent: opened (the composer also opens the list), and scrolled to when `scroll` (the run panel closed for it). */
  reveal: { id: string; scroll: boolean } | null;
  /** The editor's circuit (as JSON of its payload), to tell which run it already holds. */
  currentCircuitKey: string;
  onOpenInEditor: (run: SessionRun) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
}) {
  // The latest run starts open, so coming back to the page shows its results.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(runs[0] ? [runs[0].id] : []));
  const [revealed, setRevealed] = useState(reveal);
  if (reveal !== revealed) {
    setRevealed(reveal);
    if (reveal) setExpanded(new Set([reveal.id]));
  }
  const [confirmClear, setConfirmClear] = useState(false);

  const sectionRef = useRef<HTMLElement>(null);
  // Block body on purpose: newer browsers return a Promise from scrollIntoView,
  // and an arrow returning it would hand React a non-function "cleanup".
  useEffect(() => {
    if (reveal?.scroll) {
      sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [reveal]);

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <section
      ref={sectionRef}
      className="scroll-mt-4 default-radius border-2 border-gray-50"
      aria-labelledby="run-history-title"
      data-run-history
    >
      <div className="flex items-center justify-between gap-3 p-4">
        <button
          type="button"
          onClick={() => {
            onOpenChange(!open);
            setConfirmClear(false);
          }}
          aria-expanded={open}
          aria-controls="run-history-list"
          className="group flex min-w-0 cursor-pointer items-center gap-2 text-left"
        >
          <MdChevronRight
            className={`shrink-0 text-xl text-gray-500 transition-transform group-hover:text-gray-800 ${open ? "rotate-90" : ""}`}
            aria-hidden
          />
          <MdHistory className="shrink-0 text-lg text-gray-500" aria-hidden />
          <span className="min-w-0">
            <span id="run-history-title" className="flex items-center gap-2 text-base font-semibold text-gray-900">
              Runs in this tab
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-gray-100 px-1.5 text-xs font-semibold tabular-nums text-gray-700">
                {runs.length}
              </span>
            </span>
            <span className="block text-xs text-gray-500">
              Kept until you close this tab. Every job is also saved in{" "}
              <span className="whitespace-nowrap">Jobs.</span>
            </span>
          </span>
        </button>

        {open &&
          (confirmClear ? (
            <span className="flex shrink-0 items-center gap-3 text-xs" role="group" aria-label="Clear the list">
              <span className="hidden text-gray-600 sm:inline">Clear this list?</span>
              <button
                type="button"
                onClick={() => {
                  onClear();
                  setConfirmClear(false);
                }}
                className="cursor-pointer font-medium text-red-600 hover:underline"
              >
                Clear
              </button>
              <button type="button" onClick={() => setConfirmClear(false)} className="cursor-pointer text-gray-500 hover:underline">
                Keep
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="shrink-0 cursor-pointer text-xs text-gray-500 hover:text-gray-800 hover:underline"
              title="Removes these runs from this list. Their jobs stay in Jobs."
            >
              Clear list
            </button>
          ))}
      </div>

      {open && (
        <ol id="run-history-list" className="border-t-2 border-gray-50" aria-label="Runs, newest first">
          {runs.map((run) => (
            <RunRow
              key={run.id}
              run={run}
              expanded={expanded.has(run.id)}
              onToggle={() => toggle(run.id)}
              inEditor={JSON.stringify(toLrCircuit(run.circuit)) === currentCircuitKey}
              onOpenInEditor={() => onOpenInEditor(run)}
              onRemove={() => onRemove(run.id)}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function RunRow({
  run,
  expanded,
  onToggle,
  inEditor,
  onOpenInEditor,
  onRemove,
}: {
  run: SessionRun;
  expanded: boolean;
  onToggle: () => void;
  inEditor: boolean;
  onOpenInEditor: () => void;
  onRemove: () => void;
}) {
  const details = useJobDetails(run.jobs);
  const statuses = run.jobs.map((job, i) => (job.jobId === null || details[i].error ? null : details[i].data?.status));
  const stats = circuitStats(run.circuit);
  const when = new Date(run.submittedAt);
  const panelId = `run-${run.id}`;
  const backends = run.jobs.map((j) => j.name).join(", ");

  return (
    <li className="border-b-2 border-gray-50 last:border-b-0" data-run-row={run.kind}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={panelId}
        className={`group flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-gray-50 ${
          expanded ? "bg-gray-50/60" : ""
        }`}
      >
        <MdChevronRight
          className={`shrink-0 text-lg text-gray-400 transition-transform group-hover:text-gray-700 ${expanded ? "rotate-90" : ""}`}
          aria-hidden
        />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2 mb-2">
            <span className="truncate text-sm font-medium text-gray-900" title={runTitle(run)}>
              {runTitle(run)}
            </span>
            {run.kind === "compare" && (
              <span className="shrink-0 rounded bg-[var(--brand-tertiary)] px-1.5 py-0.5 text-[11px] font-semibold text-white">
                Compare
              </span>
            )}
          </span>
          <span className="block truncate text-xs text-gray-500" title={backends}>
            {backends} · {run.shots.toLocaleString()} shots · {run.circuit.numQubits}{" "}
            {run.circuit.numQubits === 1 ? "qubit" : "qubits"}, {stats.gates} {stats.gates === 1 ? "gate" : "gates"}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <RunStatus statuses={statuses} />
          <time dateTime={run.submittedAt} title={when.toLocaleString()} className="text-xs tabular-nums text-gray-500">
            {when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
          </time>
        </span>
      </button>

      {expanded && (
        <div id={panelId} className="space-y-3 px-4 pb-4 pt-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            {inEditor ? (
              <span className="inline-flex items-center gap-1 text-gray-500" data-run-in-editor>
                <MdCheck className="text-sm text-emerald-600" aria-hidden />
                This circuit is in the editor
              </span>
            ) : (
              <button
                type="button"
                onClick={onOpenInEditor}
                className="brand-link inline-flex cursor-pointer items-center gap-1"
                title="Replaces the circuit in the editor. Undo brings yours back."
                data-run-open-in-editor
              >
                <MdOpenInBrowser className="text-sm" aria-hidden />
                Open in editor
              </button>
            )}
            {run.jobs.length === 1 && run.jobs[0].jobId && (
              <Link href={`/jobs?job=${encodeURIComponent(run.jobs[0].jobId)}`} className="brand-link">
                View job
              </Link>
            )}
            <button
              type="button"
              onClick={onRemove}
              className="ml-auto inline-flex cursor-pointer items-center gap-1 text-gray-500 hover:text-gray-800 hover:underline"
              title="Removes this run from the list. Its jobs stay in Jobs."
            >
              <MdClose className="text-sm" aria-hidden />
              Remove
            </button>
          </div>
          <RunResults run={run} />
        </div>
      )}
    </li>
  );
}

/** One job: its own badge. Several: how far the run has got, in words. */
function RunStatus({ statuses }: { statuses: (string | null | undefined)[] }) {
  if (statuses.length === 1) {
    const s = statuses[0];
    if (s === null) return <span className="text-xs font-medium text-red-600">Not submitted</span>;
    return <JobStatusBadge status={(s ?? "PENDING") as Parameters<typeof JobStatusBadge>[0]["status"]} />;
  }
  const { state, done, total } = runProgress(statuses);
  if (state === "done") return <JobStatusBadge status="COMPLETED" />;
  if (state === "failed") return <JobStatusBadge status="FAILED" />;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600" aria-live="polite">
      {state === "running" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-500" aria-hidden />}
      {`${done} of ${total} completed`}
    </span>
  );
}
