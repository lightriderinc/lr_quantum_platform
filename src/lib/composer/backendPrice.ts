import { formatCredits } from "@/lib/billing/formatCredits";
import type { LrCircuitPayload } from "@/lib/composer/circuit";
import { isPaidBackend, isPricedPerJob, isPricedPerShot, perShotPriceCredits, type QuantumBackendId } from "@/lib/quantum/backends";

// The price shown in each backend row of the composer's run panel, without
// asking the server per row: free backends say "Free", per-shot QPUs their
// price for the current shots (the same function the submit route charges
// with), and the Forte QPUs "From N credits", N being IonQ's per-job minimum.
// That minimum doesn't depend on the circuit or shots, so it is looked up
// once per Forte backend (FORTE_MINIMUM_PROBE through the estimate route)
// and cached for the session.

/** The smallest valid job: one qubit, one gate, measured, one shot. Only used to read IonQ's per-job minimum. */
export const FORTE_MINIMUM_PROBE: LrCircuitPayload = {
  format: "lr-circuit/v1",
  name: "minimum-price",
  num_qubits: 1,
  num_clbits: 1,
  instructions: [
    { name: "h", qubits: [0] },
    { name: "measure", qubits: [0], clbits: [0] },
  ],
};

/**
 * The row's price text, or null when there is nothing to say (a shot count
 * that isn't a whole positive number, for a per-shot backend).
 * `forteMinimum` is the cached minimum in credits; null while unknown.
 */
export function backendPriceLabel(backend: QuantumBackendId, shots: number, forteMinimum: number | null): string | null {
  if (isPricedPerJob(backend)) {
    return forteMinimum !== null && forteMinimum > 0 ? `From ${formatCredits(forteMinimum)}` : "Priced per job";
  }
  if (isPricedPerShot(backend)) {
    if (!Number.isInteger(shots) || shots < 1) return null;
    return formatCredits(perShotPriceCredits(backend, shots));
  }
  return isPaidBackend(backend) ? null : "Free";
}
