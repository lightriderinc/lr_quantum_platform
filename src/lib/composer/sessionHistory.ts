import { parseAutosave } from "./autosave";
import type { Circuit } from "./circuit";
import type { CompareJob, Distribution } from "./compare";

// The composer's run history for this tab: every single run and Compare run
// submitted from it, newest first, so results are still there after visiting
// another page (or reloading) and coming back. sessionStorage, so it belongs
// to the tab: a new tab starts empty and closing the tab forgets it. The jobs
// themselves always stay in Jobs; this is only the list. Storage can be
// missing, full or blocked: every access is guarded, and the history then
// simply lasts as long as the page.

export const HISTORY_KEY = "lr-composer:history:v1";
/** Section open or closed, also per tab. */
export const HISTORY_OPEN_KEY = "lr-composer:history-open:v1";
/** Oldest runs drop off past this. */
export const HISTORY_MAX = 25;

export interface SessionRun {
  id: string;
  kind: "single" | "compare";
  /** One job for a single run; 2 to 4 for Compare. */
  jobs: CompareJob[];
  /** In-browser statevector of the circuit as submitted; null above the preview limit. */
  ideal: Distribution | null;
  shots: number;
  submittedAt: string;
  /** The name the user gave the job(s); null when none. */
  jobName: string | null;
  /** The circuit as it ran, to open in the editor again. */
  circuit: Circuit;
  /** The template the circuit still matched when it ran; null otherwise. */
  templateName: string | null;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** This tab's sessionStorage, or null where it's unavailable. */
export function tabStorage(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function parseJob(j: unknown): CompareJob | null {
  if (!j || typeof j !== "object") return null;
  const { backend, name, jobId, error } = j as Record<string, unknown>;
  if (typeof backend !== "string" || typeof name !== "string") return null;
  if (jobId !== null && typeof jobId !== "string") return null;
  if (error !== null && typeof error !== "string") return null;
  return { backend: backend as CompareJob["backend"], name, jobId, error };
}

function parseDistribution(d: unknown): Distribution | null {
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  const out: Distribution = {};
  for (const [k, p] of Object.entries(d)) {
    if (!/^[01]+$/.test(k) || typeof p !== "number" || !Number.isFinite(p) || p < 0) return null;
    out[k] = p;
  }
  return out;
}

/** One stored run, checked field by field; null if anything about it is off (it's then dropped, never half-shown). */
export function parseRun(r: unknown, maxQubits: number): SessionRun | null {
  if (!r || typeof r !== "object") return null;
  const { id, kind, jobs, ideal, shots, submittedAt, jobName, circuit, templateName } = r as Record<string, unknown>;
  if (typeof id !== "string" || (kind !== "single" && kind !== "compare")) return null;
  if (typeof submittedAt !== "string" || Number.isNaN(Date.parse(submittedAt))) return null;
  if (!Number.isInteger(shots) || (shots as number) <= 0) return null;
  if (!Array.isArray(jobs) || jobs.length === 0) return null;
  const parsedJobs = jobs.map(parseJob);
  if (parsedJobs.some((j) => j === null)) return null;
  const parsedIdeal = ideal === null ? null : parseDistribution(ideal);
  if (ideal !== null && parsedIdeal === null) return null;
  const saved = parseAutosave(JSON.stringify({ circuit, templateName }), maxQubits);
  if (!saved) return null;
  return {
    id,
    kind,
    jobs: parsedJobs as CompareJob[],
    ideal: parsedIdeal,
    shots: shots as number,
    submittedAt,
    jobName: typeof jobName === "string" && jobName.trim() ? jobName : null,
    circuit: saved.circuit,
    templateName: saved.templateName,
  };
}

/** The stored list, newest first; bad entries are skipped, never the whole list. */
export function parseHistory(raw: string | null, maxQubits: number): SessionRun[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: SessionRun[] = [];
  const ids = new Set<string>();
  for (const r of data) {
    const run = parseRun(r, maxQubits);
    if (run && !ids.has(run.id)) {
      ids.add(run.id);
      out.push(run);
    }
  }
  return out.slice(0, HISTORY_MAX);
}

export function loadHistory(store: Store | null, maxQubits: number): SessionRun[] {
  try {
    return parseHistory(store?.getItem(HISTORY_KEY) ?? null, maxQubits);
  } catch {
    return [];
  }
}

/** The ideal distribution trimmed for storage: no zero outcomes, 6 significant digits. */
export function compactDistribution(d: Distribution | null): Distribution | null {
  if (!d) return null;
  const out: Distribution = {};
  for (const [k, p] of Object.entries(d)) if (p > 1e-9) out[k] = Number(p.toPrecision(6));
  return out;
}

/**
 * Saves the list (an empty one removes the key). When storage is full, the
 * oldest runs are let go until the rest fit: the latest results matter most.
 */
export function saveHistory(store: Store | null, runs: SessionRun[]): void {
  if (!store) return;
  try {
    if (runs.length === 0) {
      store.removeItem(HISTORY_KEY);
      return;
    }
  } catch {
    return;
  }
  for (let n = Math.min(runs.length, HISTORY_MAX); n > 0; n--) {
    try {
      store.setItem(HISTORY_KEY, JSON.stringify(runs.slice(0, n)));
      return;
    } catch {
      // Too big: try again without the oldest.
    }
  }
}

/** A new run goes first; the list keeps at most HISTORY_MAX. */
export function addRun(runs: SessionRun[], run: SessionRun): SessionRun[] {
  return [{ ...run, ideal: compactDistribution(run.ideal) }, ...runs.filter((r) => r.id !== run.id)].slice(0, HISTORY_MAX);
}

/** The row's title: the job name, else the template, else "Your circuit". */
export function runTitle(run: Pick<SessionRun, "jobName" | "templateName">): string {
  return run.jobName ?? run.templateName ?? "Your circuit";
}

export type RunProgress = "running" | "done" | "partial" | "failed";

/**
 * One word for a whole run from its jobs' statuses (undefined while still
 * loading; null for a job that was never submitted): still running, all
 * done, some failed, or none came back.
 */
export function runProgress(statuses: (string | null | undefined)[]): { state: RunProgress; done: number; total: number } {
  const total = statuses.length;
  const terminal = new Set(["COMPLETED", "FAILED", "ABORTED", "CANCELLED"]);
  const done = statuses.filter((s) => s === "COMPLETED").length;
  const settled = statuses.filter((s) => s === null || (s !== undefined && terminal.has(s))).length;
  if (settled < total) return { state: "running", done, total };
  if (done === total) return { state: "done", done, total };
  return { state: done === 0 ? "failed" : "partial", done, total };
}

// --- Composer state -------------------------------------------------------

export interface HistoryState {
  runs: SessionRun[];
  /** The list shown, or just its header. */
  open: boolean;
  /** Restored from storage yet (nothing is saved before, so an empty first render never wipes it). */
  loaded: boolean;
}

export type HistoryAction =
  | { type: "load"; runs: SessionRun[]; open: boolean }
  | { type: "add"; run: SessionRun }
  | { type: "remove"; id: string }
  | { type: "clear" }
  | { type: "setOpen"; open: boolean };

export const initialHistory: HistoryState = { runs: [], open: true, loaded: false };

export function historyReducer(state: HistoryState, action: HistoryAction): HistoryState {
  switch (action.type) {
    case "load":
      // A run sent before the restore landed stays on top.
      return { runs: state.runs.reduceRight((rs, r) => addRun(rs, r), action.runs), open: action.open, loaded: true };
    case "add":
      // A new run always shows: the list opens for it.
      return { ...state, runs: addRun(state.runs, action.run), open: true };
    case "remove":
      return { ...state, runs: state.runs.filter((r) => r.id !== action.id) };
    case "clear":
      return { ...state, runs: [] };
    case "setOpen":
      return { ...state, open: action.open };
  }
}

/** The saved open/closed choice; open unless the user closed it in this tab. */
export function loadHistoryOpen(store: Store | null): boolean {
  try {
    return store?.getItem(HISTORY_OPEN_KEY) !== "closed";
  } catch {
    return true;
  }
}

export function saveHistoryOpen(store: Store | null, open: boolean): void {
  try {
    store?.setItem(HISTORY_OPEN_KEY, open ? "open" : "closed");
  } catch {
    // Remembering this is a nicety only.
  }
}
