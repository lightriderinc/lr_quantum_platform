import { formatCredits } from "@/lib/billing/formatCredits";
import BackendAvailabilityBadge from "@/components/backends/BackendAvailabilityBadge";
import { backendCondition, formatQueue } from "@/lib/backends/availability";
import type { Backend } from "@/types/backend";

type Spec = { label: string; value: React.ReactNode };

// Details tab for the Cepheus page — the same spec rows BackendModal shows,
// minus the qubit map (its own tab covers topology) and plus a Status row
// (BackendModal shows status as a badge next to the title only; here it's
// also one of the listed items since there's no modal header to put it in).
export default function CepheusDetailsPanel({ backend }: { backend: Backend }) {
  const { queueDepth, type, qubits, provider, pricing, availability } = backend;
  const d = backend.details ?? {};

  const pct = (n?: number) => (n != null ? `${n} %` : undefined);
  const us = (n?: number) => (n != null ? `${n} µs` : undefined);
  const condition = backendCondition(backend);

  const specs: Spec[] = (
    [
      { label: "Status", value: <BackendAvailabilityBadge backend={backend} plain /> },
      { label: "Type", value: type },
      { label: "Qubits", value: qubits },
      { label: "Provider", value: provider },
      { label: "Queue", value: queueDepth !== null ? formatQueue(queueDepth) : null },
      {
        label: "Availability",
        value: availability ? (
          <span className={condition.tone === "available" ? "text-emerald-600" : "text-gray-400"}>
            {condition.label}
          </span>
        ) : null,
      },
      { label: "ID", value: backend.id },
      { label: "Topology", value: d.topology },
      {
        label: "Pulse-level access",
        value:
          d.pulseLevelAccess === undefined
            ? undefined
            : d.pulseLevelAccess
              ? "Available"
              : "Unavailable",
      },
      { label: "Max. shots per circuit", value: d.maxShotsPerCircuit?.toLocaleString() },
      { label: "Max. circuits", value: d.maxCircuits },
      { label: "Median 1-qubit gate fidelity", value: pct(d.medianOneQubitFidelity) },
      { label: "Median 2-qubit gate fidelity", value: pct(d.medianTwoQubitFidelity) },
      { label: "Median readout fidelity", value: pct(d.medianReadoutFidelity) },
      { label: "Median T1", value: us(d.medianT1Us) },
      { label: "Median T2 (Ramsey)", value: us(d.medianT2RamseyUs) },
      { label: "Median T2 (echo)", value: us(d.medianT2EchoUs) },
      { label: "Native gates", value: d.nativeGates?.join(", ") },
    ] as Spec[]
  ).filter((spec) => spec.value !== undefined && spec.value !== null && spec.value !== "");

  return (
    <div>
      <div className="mb-8 flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
        {d.description && (
          <p className="max-w-2xl text-sm leading-relaxed text-gray-600">{d.description}</p>
        )}
        {pricing && (
          <div className="flex shrink-0 flex-col gap-1 text-sm">
            <span className="font-medium">
              {formatCredits(Number(pricing.creditsPerSecond.toFixed(2)))} / second
            </span>
            <span className="font-medium">
              {formatCredits(Number(pricing.creditsPerHour.toFixed(2)))} / hour
            </span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4">
        {specs.map((spec) => (
          <div key={spec.label} className="flex flex-col p-4 bg-gray-50">
            <p className="block text-sm font-semibold text-gray-300">{spec.label}</p>
            <p className="mt-2 block text-xl font-semibold">{spec.value}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
