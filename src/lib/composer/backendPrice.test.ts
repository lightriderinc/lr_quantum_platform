import { describe, expect, test } from "vitest";
import { perShotPriceCredits } from "@/lib/quantum/backends";
import { backendPriceLabel, FORTE_MINIMUM_PROBE } from "./backendPrice";

describe("run panel: inline backend prices", () => {
  test("free backends say Free, whatever the shots", () => {
    for (const b of ["ionq-simulator", "iqm-garnet-mock", "rigetti-cepheus-mock", "ionq-forte-1-simulator"] as const) {
      expect(backendPriceLabel(b, 1000, null)).toBe("Free");
      expect(backendPriceLabel(b, 0, null)).toBe("Free");
    }
  });

  test("per-shot QPUs: the price the submit route charges, following the shots", () => {
    expect(backendPriceLabel("iqm-garnet", 1000, null)).toBe(`${perShotPriceCredits("iqm-garnet", 1000)} Light Rider credits`);
    expect(backendPriceLabel("iqm-garnet", 1000, null)).toBe("200 Light Rider credits");
    expect(backendPriceLabel("iqm-garnet", 100, null)).toBe("20 Light Rider credits");
    // Rounded up to a whole credit, thousands separated.
    expect(backendPriceLabel("rigetti-cepheus", 7, null)).toBe("2 Light Rider credits");
    expect(backendPriceLabel("iqm-sirius", 100_000, null)).toBe("20,000 Light Rider credits");
  });

  test("per-shot QPUs: nothing while the shot count isn't a whole positive number", () => {
    expect(backendPriceLabel("iqm-garnet", 0, null)).toBeNull();
    expect(backendPriceLabel("iqm-garnet", 2.5, null)).toBeNull();
    expect(backendPriceLabel("iqm-garnet", Number.NaN, null)).toBeNull();
  });

  test("Forte: From the per-job minimum, independent of shots", () => {
    expect(backendPriceLabel("ionq-forte-1", 1000, 3353)).toBe("From 3,353 Light Rider credits");
    expect(backendPriceLabel("ionq-forte-enterprise-1", 10, 3353)).toBe("From 3,353 Light Rider credits");
    expect(backendPriceLabel("ionq-forte-1", 1000, null)).toBe("Priced per job");
    expect(backendPriceLabel("ionq-forte-1", 1000, 0)).toBe("Priced per job");
  });

  test("the minimum lookup uses one small valid circuit", () => {
    expect(FORTE_MINIMUM_PROBE.num_qubits).toBe(1);
    expect(FORTE_MINIMUM_PROBE.instructions.some((i) => i.name === "measure")).toBe(true);
  });
});
