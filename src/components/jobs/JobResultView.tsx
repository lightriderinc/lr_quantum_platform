"use client";

import CopyButton from "@/components/ui/CopyButton";
import DownloadButton from "@/components/ui/DownloadButton";
import JobModeTag from "@/components/jobs/JobModeTag";
import JobStatusBadge from "@/components/jobs/JobStatusBadge";
import { formatDuration } from "@/lib/formatDuration";
import { measuredCounts, RESULT_TOP_OUTCOMES, shortenBitstring, visibleOutcomes } from "@/lib/jobs/outcomes";
import { formatCreditsCharged, jobCircuit, showCancel } from "@/lib/jobs/details";
import { cancelQuantumJob, fetchQuantumJobDetail, fetchQuantumJobResult } from "@/lib/quantum/client";
import { TERMINAL_JOB_STATUSES as TERMINAL, type Job, type JobDetail } from "@/types/job";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";


interface Props {
  job: Job;
  /** Caller-specific footer action — e.g. "Try Another" (demo) has none here (job list modal just has its own close button). */
  footer?: React.ReactNode;
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-gray-500">{label}</p>
      <p className="mt-0.5 font-medium">{value}</p>
    </div>
  );
}

/**
 * Polls a job's live status/result and renders it — shared by the dashboard
 * demo's post-submission view and the /jobs page's detail modal, so both
 * present the exact same "Measurement Results" experience instead of two
 * near-duplicate implementations.
 */
export default function JobResultView({ job, footer }: Props) {
  const { data: detail, isRefetching: isPolling } = useQuery({
    queryKey: ["lr-job-detail", job.uuid],
    queryFn: () => fetchQuantumJobDetail(job.uuid),
    retry: 0,
    refetchInterval: (query) =>
      TERMINAL.has(query.state.data?.status ?? job.status) ? false : 3000,
  });

  const currentStatus = detail?.status ?? job.status;
  const circuit = jobCircuit(detail?.circuit);

  const queryClient = useQueryClient();
  const cancel = useMutation({
    mutationFn: () => cancelQuantumJob(job.uuid),
    onSuccess: (status) => {
      // Show the new status now; the next fetch confirms it from qpu-proxy.
      queryClient.setQueryData<JobDetail>(["lr-job-detail", job.uuid], (old) => (old ? { ...old, status } : old));
      queryClient.invalidateQueries({ queryKey: ["lr-job-detail", job.uuid] });
      queryClient.invalidateQueries({ queryKey: ["lr-jobs-list"] });
      // A paid job's credits come back on cancel.
      queryClient.invalidateQueries({ queryKey: ["billing"] });
    },
  });

  const createdAt = detail?.createdAt ?? job.created_at;
  const finishedAt = detail?.finishedAt ?? job.finished_at;
  // Runtime always starts from the persisted submission timestamp (the same
  // value the /jobs list uses), not iqm-proxy's own live createdAt — the two
  // record "created" at genuinely different moments (iqm-proxy when it
  // starts processing, us after that same request round-trips back), which
  // otherwise made the list and this modal show two different durations for
  // the same job. finishedAt still prefers the live value so a job's
  // runtime appears as soon as it completes while this modal is open.
  const runtime =
    currentStatus === "COMPLETED" && job.created_at && finishedAt
      ? formatDuration(job.created_at, finishedAt)
      : null;

  const { data: rawCounts, isLoading: isCountsLoading } = useQuery({
    queryKey: ["lr-job-result", job.uuid],
    queryFn: () => fetchQuantumJobResult(job.uuid),
    enabled: currentStatus === "COMPLETED",
  });

  // Bars show only the classical bits a measurement writes (as the composer
  // preview does); Raw counts stay exactly as qpu-proxy returned them.
  const counts = rawCounts ? measuredCounts(rawCounts, detail?.circuit) : rawCounts;
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : 0;
  const countsJson = rawCounts ? JSON.stringify(rawCounts, null, 2) : "";
  // Many-qubit jobs can return hundreds of outcomes: show the top ones first.
  const [showAllOutcomes, setShowAllOutcomes] = useState(false);
  const outcomes = counts ? visibleOutcomes(counts, showAllOutcomes) : { shown: [], total: 0 };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <p className="font-mono text-xs text-gray-400">{job.uuid}</p>
        {isPolling && (
          <span className="inline-block h-2 w-2 animate-ping rounded-full bg-gray-400 opacity-75" />
        )}
      </div>

      {/* Field grid — status/backend/mode plus every timestamp/count field
          the job actually has. Missing optional values (a job that hasn't
          finished yet, etc.) show "—" rather than skipping the cell, so the
          grid stays stable instead of reflowing per job. */}
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3">
        {detail?.name && <Field label="Name" value={<span className="break-words" data-job-name>{detail.name}</span>} />}
        <Field label="Status" value={<JobStatusBadge status={currentStatus} />} />
        <Field label="Backend" value={job.backend ?? "—"} />
        <Field label="Mode" value={<JobModeTag backend={job.backend} />} />
        <Field
          label="Job created"
          value={createdAt ? new Date(createdAt).toLocaleString() : "—"}
        />
        <Field
          label="Job completed"
          value={finishedAt ? new Date(finishedAt).toLocaleString() : "—"}
        />
        <Field label="Runtime" value={runtime ?? "—"} />
        <Field
          label="Number of shots"
          value={job.shots !== undefined ? job.shots.toLocaleString() : "—"}
        />
        <Field label="Credits" value={<span data-job-credits>{formatCreditsCharged(detail?.creditsCharged) ?? "—"}</span>} />
      </div>

      {currentStatus === "COMPLETED" && isCountsLoading && (
        <div>
          <h4 className="mb-3 text-sm font-medium text-gray-700">
            Measurement Results
          </h4>
          <div className="space-y-2.5">
            {[100, 75, 50, 30].map((width, i) => (
              <div key={i} className="flex items-center gap-3 animate-pulse">
                <span className="h-4 w-10 shrink-0 rounded bg-gray-100" />
                <div className="h-5 flex-1 overflow-hidden rounded bg-gray-100">
                  <div
                    className="h-5 rounded bg-gray-200"
                    style={{ width: `${width}%` }}
                  />
                </div>
                <span className="h-4 w-24 shrink-0 rounded bg-gray-100" />
              </div>
            ))}
          </div>
        </div>
      )}

      {currentStatus === "COMPLETED" &&
        !isCountsLoading &&
        counts &&
        Object.keys(counts).length > 0 && (
          <div className="space-y-4">
            <div>
              <h4 className="mb-3 text-sm font-medium text-gray-700">
                Measurement Results
              </h4>
              <div className="space-y-2.5">
                {outcomes.shown.map(([state, count]) => {
                    const pct = total > 0 ? (count / total) * 100 : 0;
                    return (
                      <div key={state} className="flex items-center gap-3">
                        <span
                          className="min-w-10 max-w-[45%] shrink-0 overflow-hidden whitespace-nowrap font-mono text-sm text-gray-700"
                          title={state.length > 16 ? state : undefined}
                        >
                          |{shortenBitstring(state)}⟩
                        </span>
                        <div className="flex-1 overflow-hidden rounded bg-gray-100">
                          <div
                            className="h-5 rounded bg-blue-500 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="w-24 shrink-0 text-right text-xs text-gray-500">
                          {count.toLocaleString()} ({pct.toFixed(1)}%)
                        </span>
                      </div>
                    );
                  })}
              </div>
              {outcomes.total > RESULT_TOP_OUTCOMES && (
                <button
                  type="button"
                  onClick={() => setShowAllOutcomes((v) => !v)}
                  className="brand-link mt-3 cursor-pointer text-sm"
                  aria-expanded={showAllOutcomes}
                >
                  {showAllOutcomes
                    ? `Show the top ${RESULT_TOP_OUTCOMES}`
                    : `Show all ${outcomes.total.toLocaleString()} outcomes`}
                </button>
              )}
            </div>

            {/* Raw counts, exportable — the source data behind the bars above. */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-medium text-gray-500">Raw counts</p>
                <div className="flex items-center gap-2">
                  <CopyButton value={countsJson} label={null} />
                  <DownloadButton
                    value={countsJson}
                    filename={`${job.uuid}-counts.json`}
                    mimeType="application/json"
                    label={null}
                  />
                </div>
              </div>
              <pre className="max-h-64 default-radius overflow-auto border border-gray-100 bg-gray-50 p-3 font-mono text-xs text-gray-700">
                {countsJson}
              </pre>
            </div>
          </div>
        )}

      {(currentStatus === "PENDING" ||
        currentStatus === "WAITING" ||
        currentStatus === "PROCESSING") && (
        <div className="default-radius border border-dashed border-gray-100 p-5 text-center text-sm text-gray-500">
          Waiting for results…
          {showCancel(job.backend, currentStatus) && (
            <div className="mt-3">
              <button
                type="button"
                onClick={() => cancel.mutate()}
                disabled={cancel.isPending}
                className="cursor-pointer text-sm font-medium text-red-600 hover:underline disabled:cursor-wait disabled:opacity-50"
                data-job-cancel
              >
                {cancel.isPending ? "Cancelling…" : "Cancel job"}
              </button>
              {cancel.error && <p className="mt-1 text-xs text-red-500">{cancel.error.message}</p>}
            </div>
          )}
        </div>
      )}

      {(currentStatus === "FAILED" || currentStatus === "ABORTED" || currentStatus === "CANCELLED") && (
        <div className="default-radius border border-dashed border-red-200 p-5 text-center text-sm text-red-500">
          <p>Job {currentStatus.toLowerCase()}.</p>
          {detail?.error && <p className="mt-1 break-words text-xs text-red-400" data-job-error>{detail.error}</p>}
        </div>
      )}

      {circuit && (
        <div data-job-circuit>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-gray-500">
              Circuit{circuit.presetName ? `: ${circuit.presetName}` : ""}
            </p>
            <CopyButton value={circuit.qasm} label="Copy" />
          </div>
          <pre className="max-h-64 default-radius overflow-auto border border-gray-100 bg-gray-50 p-3 font-mono text-xs text-gray-700">
            {circuit.qasm}
          </pre>
        </div>
      )}

      {footer}
    </div>
  );
}
