import { describe, expect, test } from "vitest";
import { mapIonqBackends } from "@/lib/ionq/client";
import { backendTab, countByTab, isBackendTab, matchesBackendSearch } from "./tabs";

describe("backend tabs", () => {
  test("split by type", () => {
    const ionq = mapIonqBackends(null);
    expect(ionq.map((b) => [b.id, b.type, backendTab(b)])).toEqual([
      ["ionq.ionq:mock", "Simulator", "simulators"],
      ["ionq.forte-1:mock", "Simulator", "simulators"],
      ["ionq.forte-1", "QPU", "qpus"],
      ["ionq.forte-enterprise-1", "QPU", "qpus"],
    ]);
    expect(countByTab(ionq)).toEqual({ qpus: 2, simulators: 2 });
  });

  test("counts with nothing in a tab", () => {
    expect(countByTab([{ type: "QPU" }, { type: "QPU" }])).toEqual({ qpus: 2, simulators: 0 });
    expect(countByTab([])).toEqual({ qpus: 0, simulators: 0 });
  });

  test("only known tab values from the URL", () => {
    expect(isBackendTab("simulators")).toBe(true);
    expect(isBackendTab("qpus")).toBe(true);
    expect(isBackendTab("Simulators")).toBe(false);
    expect(isBackendTab(null)).toBe(false);
  });
});

describe("tab counts follow the backend search", () => {
  const all = mapIonqBackends(null);

  test("name or provider, ignoring case and surrounding spaces; empty matches all", () => {
    expect(matchesBackendSearch({ name: "IonQ Forte-1", provider: "IonQ" }, "forte")).toBe(true);
    expect(matchesBackendSearch({ name: "IQM Garnet", provider: "IQM", providerLabel: "IQM Resonance" }, " resonance ")).toBe(true);
    expect(matchesBackendSearch({ name: "IQM Garnet", provider: "IQM" }, "rigetti")).toBe(false);
    expect(matchesBackendSearch({ name: "IQM Garnet", provider: "IQM" }, "  ")).toBe(true);
  });

  test("filtered counts: 'QPUs (2)' and 'Simulators (0)' for a QPU-only search", () => {
    const matching = (q: string) => countByTab(all.filter((b) => matchesBackendSearch(b, q)));
    expect(matching("")).toEqual({ qpus: 2, simulators: 2 });
    expect(matching("forte")).toEqual({ qpus: 2, simulators: 1 });
    expect(matching("enterprise")).toEqual({ qpus: 1, simulators: 0 });
    expect(matching("nothing like this")).toEqual({ qpus: 0, simulators: 0 });
  });
});
