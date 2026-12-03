"use client";

import { activeReservation, fetchMyReservations, msUntilReservationChange } from "@/lib/quantum/reservations";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

/** setTimeout's ceiling (about 24.8 days); a later change is re-armed when this fires. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Whether the signed-in user has a reservation window open right now. Shares
 * the ["reservations", "mine"] query with the reservation lists, and re-checks
 * the moment a window starts or ends, so the real Cepheus becomes selectable
 * (or stops being) without a reload.
 */
export function useActiveReservation(enabled: boolean): { active: boolean; loading: boolean } {
  const { data, isLoading, dataUpdatedAt } = useQuery({
    queryKey: ["reservations", "mine"],
    queryFn: fetchMyReservations,
    enabled,
  });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const wait = msUntilReservationChange(data, Date.now());
    if (wait === null) return;
    const t = setTimeout(() => setNow(Date.now()), Math.min(wait + 50, MAX_TIMEOUT_MS));
    return () => clearTimeout(t);
  }, [data, now]);
  // The later of the last boundary tick and the last fetch, so a list that
  // arrives after mount is judged at its own time.
  const at = Math.max(now, dataUpdatedAt);
  return { active: enabled && activeReservation(data, at) !== null, loading: enabled && isLoading };
}
