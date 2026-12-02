// "Your job is done" alerts for the composer: a short sound and a browser
// notification when a job submitted from the composer finishes while the tab
// is in the background. The decision is pure (here, unit tested); the sound
// and the Notification live in hooks/useJobDoneAlerts.ts.

/** Statuses that end a job and are worth an alert. CANCELLED isn't: the user did that themselves. */
const DONE: Record<string, "completed" | "failed"> = {
  COMPLETED: "completed",
  FAILED: "failed",
  ABORTED: "failed",
};
const TERMINAL = new Set(["COMPLETED", "FAILED", "ABORTED", "CANCELLED"]);

export interface WatchedJob {
  id: string;
  /** Backend display name, e.g. "IQM Garnet". */
  name: string;
}

/**
 * Tracks the composer's submitted jobs. Each job is decided once: the first
 * time it is seen in a final state, it alerts if the tab is hidden then, and
 * is never looked at again (so a finish seen while the tab is visible stays
 * quiet, and no job alerts twice).
 */
export class JobDoneAlerts {
  private pending = new Map<string, string>();

  watch(job: WatchedJob): void {
    this.pending.set(job.id, job.name);
  }

  /** The notification text to show now, or null. */
  update(id: string, status: string | undefined, hidden: boolean): string | null {
    const name = this.pending.get(id);
    if (name === undefined || !status || !TERMINAL.has(status)) return null;
    this.pending.delete(id);
    const outcome = DONE[status];
    return outcome && hidden ? `${name}: job ${outcome}` : null;
  }

  isWatching(id: string): boolean {
    return this.pending.has(id);
  }
}
