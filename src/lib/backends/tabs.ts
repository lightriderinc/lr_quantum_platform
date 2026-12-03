import type { Backend } from "@/types/backend";

// The /backends catalog's two tabs, as on IonQ Cloud. Split by each
// backend's existing `type`.

export type BackendTab = "qpus" | "simulators";

export const BACKEND_TABS: { id: BackendTab; label: string }[] = [
  { id: "qpus", label: "QPUs" },
  { id: "simulators", label: "Simulators" },
];

export function isBackendTab(value: string | null | undefined): value is BackendTab {
  return value === "qpus" || value === "simulators";
}

export function backendTab(backend: Pick<Backend, "type">): BackendTab {
  return backend.type === "Simulator" ? "simulators" : "qpus";
}

export function countByTab(backends: Pick<Backend, "type">[]): Record<BackendTab, number> {
  const counts: Record<BackendTab, number> = { qpus: 0, simulators: 0 };
  for (const b of backends) counts[backendTab(b)]++;
  return counts;
}

/** The run panel's backend search: name or provider contains the query, ignoring case. Empty matches all. */
export function matchesBackendSearch(
  backend: { name: string; provider?: string | null; providerLabel?: string | null },
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [backend.name, backend.provider, backend.providerLabel].some((s) => s?.toLowerCase().includes(q));
}
