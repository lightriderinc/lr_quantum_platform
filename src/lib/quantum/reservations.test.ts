import { describe, expect, test } from "vitest";
import { getQuantumBackendId } from "./backends";
import { activeReservation, msUntilReservationChange, requiresReservation } from "./reservations";

const T = Date.parse("2026-12-02T18:00:00Z");
const at = (minutes: number) => new Date(T + minutes * 60_000).toISOString();
const slot = (from: number, to: number) => ({ startTime: at(from), endTime: at(to) });

describe("Cepheus needs an active reservation", () => {
  test("only the real Cepheus, never its mock", () => {
    expect(requiresReservation(getQuantumBackendId("rigetti.qpu.Cepheus-1-108Q"))).toBe(true);
    expect(requiresReservation(getQuantumBackendId("rigetti.qpu.Cepheus-1-108Q:mock"))).toBe(false);
    expect(requiresReservation("iqm-garnet")).toBe(false);
    expect(requiresReservation(null)).toBe(false);
  });

  test("active while now is inside a window: start inclusive, end exclusive", () => {
    const r = slot(-5, 10);
    expect(activeReservation([r], T)).toBe(r);
    expect(activeReservation([r], T - 5 * 60_000)).toBe(r);
    expect(activeReservation([r], T + 10 * 60_000)).toBeNull();
    expect(activeReservation([slot(30, 45), slot(-60, -15)], T)).toBeNull();
    expect(activeReservation([], T)).toBeNull();
    expect(activeReservation(undefined, T)).toBeNull();
  });

  test("time to the next start or end, so the picker flips without a reload", () => {
    expect(msUntilReservationChange([slot(30, 45)], T)).toBe(30 * 60_000);
    expect(msUntilReservationChange([slot(-5, 10), slot(30, 45)], T)).toBe(10 * 60_000);
    expect(msUntilReservationChange([slot(-60, -15)], T)).toBeNull();
    expect(msUntilReservationChange(undefined, T)).toBeNull();
  });
});
