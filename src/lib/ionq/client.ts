import type { Backend, BackendStatus, BackendStatusInfo, BackendType } from "@/types/backend";

// IonQ catalog cards. The device list is hardcoded like IQM and Rigetti
// (project convention: no auto-discovery): the four devices qpu-proxy's IonQ
// adapter serves. Live status comes from /api/ionq/status (IonQ's own
// backend listing via qpu-proxy /healthz), so a Forte in maintenance shows
// as unavailable.
//
// IonQ is trapped-ion with all-to-all connectivity: no chiplets, no lattice,
// so the cards carry no qubitMap. The detail modal draws the ion chain
// instead (IonChainMap), from the details call's topology.

/** One qpu-proxy IonQ device: `ionqBackend` is the key it reports under in IonQ's listing. */
interface IonqDevice {
  device: string;
  ionqBackend: string;
  name: string;
  type: BackendType;
  qubits: number;
  description: string;
  /** Jobs run on IonQ Cloud (Forte QPUs and the Forte noise simulator): the Provider row says "IonQ Cloud". */
  ionqCloud: boolean;
  /** Simulators only. Static, so the card can show it without a details call; the modal shows IonQ's live value. */
  noiseModel?: string;
}

const IONQ_DEVICES: IonqDevice[] = [
  {
    device: "ionq:mock",
    ionqBackend: "simulator",
    name: "IonQ Simulator",
    type: "Simulator",
    qubits: 29,
    description: "Ideal simulator with no noise.",
    ionqCloud: false,
    noiseModel: "Ideal",
  },
  {
    device: "forte-1:mock",
    ionqBackend: "simulator",
    name: "IonQ Forte-1 (simulator)",
    type: "Simulator",
    // 29, not the Forte QPU's 36: IonQ's simulator rejects a 32-qubit job on
    // this noise model, and a 29-qubit one completes.
    qubits: 29,
    description: "Simulator with the noise model of IonQ Forte.",
    ionqCloud: true,
    noiseModel: "Forte",
  },
  {
    device: "forte-1",
    ionqBackend: "qpu.forte-1",
    name: "IonQ Forte-1",
    type: "QPU",
    qubits: 36,
    description:
      "Trapped-ion quantum computer with all-to-all connectivity. Priced per job: you confirm the price in credits before you submit.",
    ionqCloud: true,
  },
  {
    device: "forte-enterprise-1",
    ionqBackend: "qpu.forte-enterprise-1",
    name: "IonQ Forte Enterprise-1",
    type: "QPU",
    qubits: 36,
    description:
      "Trapped-ion quantum computer with all-to-all connectivity. Priced per job: you confirm the price in credits before you submit.",
    ionqCloud: true,
  },
];

/** One entry of IonQ's GET /backends, as qpu-proxy passes it on. average_queue_time is in milliseconds (IonQ API v0.4). */
export interface IonqBackendStatus {
  status?: string;
  degraded?: boolean;
  qubits?: number;
  average_queue_time?: number;
  last_updated?: unknown;
}

/** What /api/ionq/status returns: qpu-proxy's backends.ionq section. */
export interface IonqStatusResponse {
  ok?: boolean;
  backends?: Record<string, IonqBackendStatus>;
  error?: string;
}

function liveStatus(entry: IonqBackendStatus | undefined): { status: BackendStatus; statusInfo?: BackendStatusInfo } {
  if (!entry) {
    return { status: "unknown", statusInfo: { reason: "Live status from IonQ isn't available right now." } };
  }
  switch (entry.status) {
    case "available":
      return entry.degraded
        ? {
            status: "online",
            statusInfo: { label: "Degraded", reason: "IonQ reports this system as degraded. Jobs may run slower than usual." },
          }
        : { status: "online" };
    case "unavailable":
      return {
        status: "maintenance",
        statusInfo: { label: "Unavailable", reason: "IonQ reports this system as unavailable, for example during maintenance." },
      };
    case "retired":
      return { status: "offline", statusInfo: { label: "Retired", reason: "IonQ has retired this system." } };
    default:
      return { status: "unknown", statusInfo: { reason: `IonQ reports the status "${entry.status ?? "none"}".` } };
  }
}

/** Builds the four IonQ cards from a status response; null (fetch failed) gives every card an "unknown" status rather than dropping it. */
export function mapIonqBackends(response: IonqStatusResponse | null): Backend[] {
  const listing = response?.ok ? response.backends : undefined;
  return IONQ_DEVICES.map((d) => {
    const entry = listing?.[d.ionqBackend];
    const { status, statusInfo } = liveStatus(entry);
    const queueTime = entry?.average_queue_time;
    return {
      id: `ionq.${d.device}`,
      name: d.name,
      type: d.type,
      status,
      ...(statusInfo ? { statusInfo } : {}),
      qubits: d.qubits,
      provider: "IonQ",
      queueDepth: null,
      queueTimeMs: typeof queueTime === "number" && queueTime >= 0 ? queueTime : null,
      ...(d.ionqCloud ? { providerLabel: "IonQ Cloud" } : {}),
      ...(d.noiseModel ? { noiseModel: d.noiseModel } : {}),
      availability: { availableNow: status === "online", nextWindowStart: null },
      details: { description: d.description, topology: "All-to-all connectivity" },
    };
  });
}

export async function fetchIonqBackends(): Promise<Backend[]> {
  try {
    const res = await fetch("/api/ionq/status", { headers: { Accept: "application/json" } });
    return mapIonqBackends(res.ok ? ((await res.json()) as IonqStatusResponse) : null);
  } catch {
    return mapIonqBackends(null);
  }
}
