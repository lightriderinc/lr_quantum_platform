import { describe, expect, test } from "vitest";
import { JobDoneAlerts } from "./jobAlerts";

describe("job-done alerts: when to notify", () => {
  test("a job that completes while the tab is hidden: one alert, with the backend name", () => {
    const a = new JobDoneAlerts();
    a.watch({ id: "j1", name: "IQM Garnet" });
    expect(a.update("j1", "PENDING", true)).toBeNull();
    expect(a.update("j1", "PROCESSING", true)).toBeNull();
    expect(a.update("j1", "COMPLETED", true)).toBe("IQM Garnet: job completed");
    // Never twice.
    expect(a.update("j1", "COMPLETED", true)).toBeNull();
    expect(a.isWatching("j1")).toBe(false);
  });

  test("failed (or aborted) in the background alerts as failed", () => {
    const a = new JobDoneAlerts();
    a.watch({ id: "f", name: "IonQ Simulator" });
    a.watch({ id: "x", name: "Rigetti Cepheus-1-108Q" });
    expect(a.update("f", "FAILED", true)).toBe("IonQ Simulator: job failed");
    expect(a.update("x", "ABORTED", true)).toBe("Rigetti Cepheus-1-108Q: job failed");
  });

  test("finishing while the tab is visible stays quiet, and isn't alerted later", () => {
    const a = new JobDoneAlerts();
    a.watch({ id: "j", name: "IQM Garnet" });
    expect(a.update("j", "COMPLETED", false)).toBeNull();
    expect(a.update("j", "COMPLETED", true)).toBeNull();
  });

  test("cancelled jobs, unknown statuses and jobs not submitted here never alert", () => {
    const a = new JobDoneAlerts();
    a.watch({ id: "c", name: "IonQ Forte-1" });
    expect(a.update("c", "CANCELLED", true)).toBeNull();
    expect(a.isWatching("c")).toBe(false);
    a.watch({ id: "u", name: "IQM Garnet" });
    expect(a.update("u", undefined, true)).toBeNull();
    expect(a.update("u", "", true)).toBeNull();
    expect(a.isWatching("u")).toBe(true);
    expect(a.update("someone-else", "COMPLETED", true)).toBeNull();
  });

  test("Compare: each job alerts on its own", () => {
    const a = new JobDoneAlerts();
    a.watch({ id: "a", name: "IQM Garnet" });
    a.watch({ id: "b", name: "IonQ Simulator" });
    expect(a.update("b", "COMPLETED", true)).toBe("IonQ Simulator: job completed");
    expect(a.update("a", "PROCESSING", true)).toBeNull();
    expect(a.update("a", "COMPLETED", true)).toBe("IQM Garnet: job completed");
  });
});
