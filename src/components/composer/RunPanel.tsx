"use client";

import { handleSignIn } from "@/app/actions/auth";
import BackendAvailabilityBadge from "@/components/backends/BackendAvailabilityBadge";
import CreditsSummary from "@/components/billing/CreditsSummary";
import type { CompareRun } from "@/components/composer/RunResults";
import CompareRunForm, { JobNameInput } from "@/components/composer/CompareRunForm";
import JobResultView from "@/components/jobs/JobResultView";
import JobSubmitControls from "@/components/quantum/JobSubmitControls";
import ShotsInput from "@/components/quantum/ShotsInput";
import LRButton from "@/components/ui/LRButton";
import { primeJobAlerts } from "@/hooks/useJobDoneAlerts";
import { useActiveReservation } from "@/hooks/useActiveReservation";
import { useJobSubmission } from "@/hooks/useJobSubmission";
import { useRunnableBackends } from "@/hooks/useRunnableBackends";
import { backendCondition } from "@/lib/backends/availability";
import { BACKEND_TABS, backendTab, countByTab, matchesBackendSearch, type BackendTab } from "@/lib/backends/tabs";
import { backendPriceLabel, FORTE_MINIMUM_PROBE } from "@/lib/composer/backendPrice";
import type { LrCircuitPayload } from "@/lib/composer/circuit";
import { COMPARE_MAX, type Distribution } from "@/lib/composer/compare";
import { getQuantumBackendId, isPricedPerJob, type QuantumBackendId } from "@/lib/quantum/backends";
import { fetchJobPrice } from "@/lib/quantum/client";
import {
  RESERVATION_PAGE_HREF,
  RESERVATION_REQUIRED_LABEL,
  RESERVATION_REQUIRED_MESSAGE,
  requiresReservation,
} from "@/lib/quantum/reservations";
import type { Backend } from "@/types/backend";
import { useQueries } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { MdArrowLeft, MdCheckBox, MdCheckBoxOutlineBlank, MdClose } from "react-icons/md";

// Run panel, shown in the composer's "Configure & run" modal (which supplies
// the title and frame): pick a backend (QPUs / Simulators, as on the Backends
// page, with live status), set shots, and submit through the same flow as
// every other submit (useJobSubmission: credit gate, Forte "Get price" then
// confirm, server-side canUseIonqQpu). No backend is chosen to start with, so
// nothing can be sent until the user picks one and clicks the submit button.
// Offline or Unavailable backends are greyed out and can't be picked; the
// composer clears the choice if the picked one goes unavailable.
//
// Compare mode, switched on by a checkable card above the list: the list
// becomes checkboxes (2 to 4 backends, same greying out), and CompareRunForm
// runs the circuit on all of them at once; the composer shows the results
// (RunResults, in the run history). The chosen backends show as removable chips, and each tab
// badges how many it holds, so a pick on the other tab is never out of sight.
export type RunMode = "single" | "compare";

export default function RunPanel({
  payload,
  templateName,
  isAuthenticated,
  blockers,
  onMeasureAll,
  selectedId,
  onSelect,
  mode,
  onModeChange,
  ideal,
  onCompareRun,
  onSingleRun,
}: {
  payload: LrCircuitPayload;
  /** The template the circuit still matches unedited, stored with the job; null otherwise. */
  templateName: string | null;
  /** The chosen backend's catalog id, or null (nothing chosen yet). Owned by the composer, which limits qubits by it. */
  selectedId: string | null;
  onSelect: (id: string) => void;
  isAuthenticated: boolean;
  /** Why this circuit can't run yet, per backend (empty when it can). */
  blockers: (backend: Backend) => string[];
  onMeasureAll: () => void;
  mode: RunMode;
  onModeChange: (mode: RunMode) => void;
  /** The circuit's ideal distribution (in-browser statevector), or null above the preview limit. */
  ideal: Distribution | null;
  onCompareRun: (run: CompareRun) => void;
  /** A single-run job was accepted (for the job-done alert and the run history). */
  onSingleRun?: (run: CompareRun) => void;
}) {
  const { runnable, loading } = useRunnableBackends();

  const [tab, setTab] = useState<BackendTab>("qpus");
  const [shots, setShots] = useState(1000);
  const [compareShots, setCompareShots] = useState(1000);
  // One name for both modes; in Compare it goes on every job.
  const [jobName, setJobName] = useState("");
  // Filters the list by name or provider; the tab counts follow it.
  const [search, setSearch] = useState("");
  const matching = runnable.filter((b) => matchesBackendSearch(b, search));
  const counts = countByTab(matching);

  const selected = runnable.find((b) => b.id === selectedId) ?? null;
  // The hook needs some backend id; with nothing chosen it gets the free
  // ionq:mock as a placeholder, and the form below can't submit anyway.
  const quantumId = (selectedId && getQuantumBackendId(selectedId)) || "ionq-simulator";
  const submission = useJobSubmission({
    backend: quantumId,
    circuit: payload,
    shots,
    gate: "composer",
    templateName,
    jobName,
    onSubmitted: (id) => {
      if (!selected) return;
      const submittedAt = new Date().toISOString();
      onSingleRun?.({
        id: submittedAt,
        jobs: [{ backend: quantumId, name: selected.name, jobId: id, error: null }],
        ideal,
        shots,
        submittedAt,
        jobName: jobName.trim() || null,
      });
    },
  });

  // Each row's price. The Forte minimum is the same for any circuit and shot
  // count, so it is looked up once per Forte backend and kept for the session.
  const forteIds = [
    ...new Set(
      runnable.flatMap((b) => {
        const id = getQuantumBackendId(b.id);
        return id && isPricedPerJob(id) ? [id] : [];
      }),
    ),
  ];
  const forteMinimums = useQueries({
    queries: forteIds.map((id) => ({
      queryKey: ["forte-minimum", id],
      queryFn: async () => (await fetchJobPrice(id, FORTE_MINIMUM_PROBE, 1)).minimumCredits ?? null,
      enabled: isAuthenticated,
      staleTime: Infinity,
      gcTime: Infinity,
      retry: 0,
    })),
  });
  const priceOf = (b: Backend) => {
    const id = getQuantumBackendId(b.id);
    if (!id) return null;
    const minimum = forteMinimums[forteIds.indexOf(id)]?.data ?? null;
    return backendPriceLabel(id, mode === "compare" ? compareShots : shots, minimum);
  };
  // The real Cepheus runs only inside the user's own reserved window.
  const reservation = useActiveReservation(
    isAuthenticated && runnable.some((b) => requiresReservation(getQuantumBackendId(b.id))),
  );
  const needsBooking = (b: Backend) => requiresReservation(getQuantumBackendId(b.id)) && !reservation.active;
  const reasons = selected ? [...(needsBooking(selected) ? [RESERVATION_REQUIRED_MESSAGE] : []), ...blockers(selected)] : [];
  const needsMeasure = payload.instructions.length > 0 && !payload.instructions.some((i) => i.name === "measure");

  // Compare: the checked backends, in list order. One that went unavailable
  // or became too small for the circuit simply stops counting.
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const isDisabled = (b: Backend) => b.qubits < payload.num_qubits || backendCondition(b).blocked || needsBooking(b);
  const compareBackends = runnable.filter((b) => compareIds.includes(b.id) && !isDisabled(b));
  const compareSelection = compareBackends.flatMap((b) => {
    const backend = getQuantumBackendId(b.id);
    return backend ? [{ backend: backend as QuantumBackendId, name: b.name }] : [];
  });
  const compareReasons = [...new Set(compareBackends.flatMap(blockers))];
  const compareFull = compareBackends.length >= COMPARE_MAX;

  if (mode === "single" && submission.displayedJob) {
    const ranOn = submission.displayedJob.backend;
    return (
      <section aria-label="Result">
        <h3 className="text-sm font-semibold text-gray-900">
          Result from {runnable.find((b) => getQuantumBackendId(b.id) === ranOn)?.name ?? ranOn}
        </h3>
        <div className="mt-3">
          <JobResultView
            job={submission.displayedJob}
            footer={
              <div className="flex flex-wrap items-center gap-3">
                <LRButton
                  variant="secondary-outline"
                  icon={<MdArrowLeft className="text-lg" />}
                  iconPosition="left"
                  onClick={submission.reset}
                >
                  Back to run settings
                </LRButton>
                <Link href="/jobs" className="brand-link text-sm">
                  View in Jobs
                </Link>
              </div>
            }
          />
        </div>
      </section>
    );
  }

  const compare = mode === "compare";
  const inTab = runnable.filter((b) => backendTab(b) === tab);
  const query = search.trim();
  const visible = matching.filter((b) => backendTab(b) === tab);
  // How many chosen backends each tab holds, for its badge.
  const pickedIn = (t: BackendTab) =>
    compare
      ? compareBackends.filter((b) => backendTab(b) === t).length
      : selected && backendTab(selected) === t
        ? 1
        : 0;
  const removeFromCompare = (id: string) => setCompareIds(compareIds.filter((c) => c !== id));

  return (
    <div className="flex flex-col gap-5">
      <button
        type="button"
        role="switch"
        aria-checked={compare}
        onClick={() => onModeChange(compare ? "single" : "compare")}
        className={`flex w-full cursor-pointer items-start gap-3 default-radius border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
          compare ? "border-[var(--brand-primary)] bg-[var(--brand-primary)]/5" : "border-gray-50 bg-gray-50 hover:border-gray-400"
        }`}
      >
        {compare ? (
          <MdCheckBox className="mt-0.5 shrink-0 text-xl text-[var(--brand-primary)]" aria-hidden />
        ) : (
          <MdCheckBoxOutlineBlank className="mt-0.5 shrink-0 text-xl text-gray-400" aria-hidden />
        )}
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-gray-900">Compare backends</span>
          <span className="block text-xs text-gray-500">
            Run this circuit on up to {COMPARE_MAX} backends at once and compare their results.
          </span>
        </span>
      </button>

      <fieldset className="min-w-0">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <legend className="text-sm font-semibold text-gray-900">{compare ? "Backends" : "Backend"}</legend>
          <span className="truncate text-xs text-gray-500" aria-live="polite">
            {compare ? `${compareBackends.length} of ${COMPARE_MAX} selected` : (selected?.name ?? "Choose one to run on")}
          </span>
        </div>

        {compare && compareBackends.length > 0 && (
          <ul className="mb-3 flex flex-wrap gap-1.5" aria-label="Selected backends">
            {compareBackends.map((b) => (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => removeFromCompare(b.id)}
                  className="inline-flex cursor-pointer items-center gap-1 default-radius border border-[var(--brand-primary)]/40 bg-[var(--brand-primary)]/5 py-0.5 pl-2 pr-1 text-xs font-medium text-gray-800 hover:border-[var(--brand-primary)]"
                  aria-label={`Remove ${b.name}`}
                  title={`Remove ${b.name}`}
                >
                  {b.name}
                  <MdClose className="text-sm text-gray-500" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div role="tablist" aria-label="Backend type" className="mb-3 flex gap-2 border-b border-gray-100">
          {BACKEND_TABS.map((t) => {
            const picked = pickedIn(t.id);
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer ${
                  tab === t.id
                    ? "border-b-2 border-[var(--brand-primary)] text-[var(--brand-primary)]"
                    : "text-gray-500 hover:text-gray-700"
                }`}
              >
                {t.label}
                {!loading && ` (${counts[t.id]})`}
                {picked > 0 && (
                  <span
                    className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--brand-primary)] px-1 text-[10px] font-semibold text-white"
                    aria-label={`${picked} selected`}
                    title={`${picked} selected on this tab`}
                  >
                    {picked}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search backends"
          aria-label="Search backends"
          autoComplete="off"
          className="mb-3 default-radius w-full border border-gray-100 px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-1 focus:ring-gray-300"
          data-backend-search
        />

        <div
          className="flex max-h-72 flex-col gap-1.5 overflow-y-auto"
          role={compare ? "group" : "radiogroup"}
          aria-label={compare ? "Backends to compare" : "Backend"}
        >
          {loading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <span key={i} className="block h-12 shrink-0 animate-pulse default-radius bg-gray-100" />
            ))
          ) : visible.length === 0 ? (
            <p className="py-4 text-center text-sm text-gray-500">
              {query && inTab.length > 0 ? "No backends match." : "No backends of this type are available right now."}
            </p>
          ) : (
            visible.map((b) => {
              const tooSmall = b.qubits < payload.num_qubits;
              const checked = compare ? compareBackends.some((c) => c.id === b.id) : b.id === selectedId;
              // Compare: a fifth can't be checked until one is unchecked.
              const full = compare && compareFull && !checked;
              const disabled = isDisabled(b) || full;
              const price = priceOf(b);
              return (
                <label
                  key={b.id}
                  title={full && !isDisabled(b) ? `Up to ${COMPARE_MAX} backends. Remove one to add another.` : undefined}
                  className={`flex shrink-0 items-center gap-3 default-radius border px-3 py-2 text-sm transition-colors ${
                    disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:border-gray-300"
                  } ${checked ? "border-[var(--brand-primary)] bg-[var(--brand-primary)]/5" : "border-gray-100 bg-white"}`}
                >
                  <input
                    type={compare ? "checkbox" : "radio"}
                    name={compare ? "composer-compare" : "composer-backend"}
                    value={b.id}
                    checked={checked}
                    disabled={disabled}
                    onChange={() =>
                      compare
                        ? checked
                          ? removeFromCompare(b.id)
                          : setCompareIds([...compareIds.filter((id) => compareBackends.some((c) => c.id === id)), b.id])
                        : onSelect(b.id)
                    }
                    className="accent-[var(--brand-primary)]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-gray-900">{b.name}</span>
                    <span className="block text-xs text-gray-500">
                      {b.qubits} qubits{tooSmall ? ", too few for this circuit" : ""}
                      {price && <span data-backend-price>{` · ${price}`}</span>}
                    </span>
                  </span>
                  {needsBooking(b) ? (
                    <span className="flex shrink-0 flex-col items-end gap-0.5 text-xs" data-reservation-required>
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium text-gray-500">
                        <span className="h-2 w-2 rounded-full bg-gray-400" aria-hidden="true" />
                        {RESERVATION_REQUIRED_LABEL}
                      </span>
                      <Link href={RESERVATION_PAGE_HREF} className="brand-link whitespace-nowrap" data-book-slot>
                        Book a slot
                      </Link>
                    </span>
                  ) : (
                    <BackendAvailabilityBadge backend={b} plain />
                  )}
                </label>
              );
            })
          )}
        </div>
      </fieldset>

      <div className="border-t border-gray-100 pt-5">
        {!isAuthenticated ? (
          <p className="text-sm text-gray-600">
            <button type="button" onClick={() => handleSignIn()} className="brand-link cursor-pointer">
              Log in
            </button>{" "}
            to run this circuit.
          </p>
        ) : compare ? (
          <CompareRunForm
            selection={compareSelection}
            payload={payload}
            templateName={templateName}
            jobName={jobName}
            onJobNameChange={setJobName}
            reasons={compareReasons}
            ideal={ideal}
            shots={compareShots}
            onShotsChange={setCompareShots}
            onRun={onCompareRun}
          />
        ) : submission.stillCheckingCredits ? (
          <span className="block h-10 animate-pulse default-radius bg-gray-100" />
        ) : submission.blockedByCredits ? (
          <CreditsSummary />
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (selected && reasons.length === 0) {
                // This click submits (a Forte price still to get means it only quotes).
                if (!(submission.pricedPerJob && !submission.quote)) primeJobAlerts();
                submission.submit();
              }
            }}
          >
            <JobNameInput value={jobName} onChange={setJobName} />
            <ShotsInput value={shots} onChange={setShots} onBlur={submission.checkShots} error={submission.shotsError} />

            {reasons.length > 0 && (
              <div className="default-radius border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800" data-composer-blockers>
                <ul className="list-disc space-y-1 pl-4">
                  {reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                {needsMeasure && (
                  <button type="button" onClick={onMeasureAll} className="brand-link mt-2 cursor-pointer text-sm">
                    Measure all qubits
                  </button>
                )}
              </div>
            )}

            <JobSubmitControls submission={submission} />

            <LRButton
              variant="primary"
              type="submit"
              className="w-full"
              disabled={!selected || reasons.length > 0 || !submission.canSubmit}
            >
              {submission.submitLabel}
            </LRButton>
            {!selected && (
              <p className="text-center text-xs text-gray-500" data-composer-choose-backend>
                Choose a backend above to run
              </p>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
