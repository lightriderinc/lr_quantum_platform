import { describe, expect, test } from "vitest";
import type { Circuit } from "./circuit";
import {
  addRun,
  HISTORY_KEY,
  HISTORY_MAX,
  historyReducer,
  initialHistory,
  loadHistory,
  parseHistory,
  runProgress,
  runTitle,
  saveHistory,
  type SessionRun,
} from "./sessionHistory";

function memoryStore(limit = Infinity) {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > limit) throw new Error("QuotaExceededError");
      data.set(k, v);
    },
    removeItem: (k: string) => void data.delete(k),
  };
}

const bell: Circuit = {
  numQubits: 2,
  gates: [
    { id: "a", name: "h", qubits: [0], column: 0 },
    { id: "b", name: "cx", qubits: [0, 1], column: 1 },
    { id: "c", name: "measure", qubits: [0], column: 2 },
    { id: "d", name: "measure", qubits: [1], column: 2 },
  ],
};

function run(id: string, over: Partial<SessionRun> = {}): SessionRun {
  return {
    id,
    kind: "compare",
    jobs: [
      { backend: "ionq-simulator", name: "IonQ Simulator", jobId: `${id}-1`, error: null },
      { backend: "iqm-garnet", name: "IQM Garnet", jobId: null, error: "Not enough credits." },
    ],
    ideal: { "00": 0.5, "11": 0.5 },
    shots: 1000,
    submittedAt: "2026-12-09T10:00:00.000Z",
    jobName: null,
    circuit: bell,
    templateName: "Bell state",
    ...over,
  } as SessionRun;
}

describe("composer run history", () => {
  test("saves and restores runs, newest first, with their circuits and results", () => {
    const store = memoryStore();
    const runs = addRun(addRun([], run("old")), run("new"));
    saveHistory(store, runs);
    expect(loadHistory(store, 36)).toEqual(runs);
    expect(loadHistory(store, 36).map((r) => r.id)).toEqual(["new", "old"]);
  });

  test("an empty list removes the key; missing or blocked storage never throws", () => {
    const store = memoryStore();
    saveHistory(store, [run("a")]);
    saveHistory(store, []);
    expect(store.data.has(HISTORY_KEY)).toBe(false);
    expect(loadHistory(null, 36)).toEqual([]);
    expect(() => saveHistory(null, [run("a")])).not.toThrow();
  });

  test("keeps at most HISTORY_MAX runs; adding one again moves it to the top", () => {
    let runs: SessionRun[] = [];
    for (let i = 0; i < HISTORY_MAX + 5; i++) runs = addRun(runs, run(`r${i}`));
    expect(runs).toHaveLength(HISTORY_MAX);
    expect(runs[0].id).toBe(`r${HISTORY_MAX + 4}`);
    expect(addRun(runs, run("r10"))[0].id).toBe("r10");
    expect(addRun(runs, run("r10")).filter((r) => r.id === "r10")).toHaveLength(1);
  });

  test("full storage lets the oldest runs go first", () => {
    const one = JSON.stringify([run("a")]).length;
    const store = memoryStore(one * 2 + 10);
    saveHistory(store, [run("c"), run("b"), run("a")]);
    expect(loadHistory(store, 36).map((r) => r.id)).toEqual(["c", "b"]);
  });

  test("bad entries are dropped, not the whole list", () => {
    const good = run("good");
    const raw = JSON.stringify([
      good,
      { ...good, id: "bad-kind", kind: "other" },
      { ...good, id: "bad-circuit", circuit: { numQubits: 2, gates: [{ id: "x", name: "nope", qubits: [0], column: 0 }] } },
      { ...good, id: "too-wide", circuit: { numQubits: 40, gates: [] } },
      { ...good, id: "bad-ideal", ideal: { "0x": 1 } },
      { ...good, id: "no-jobs", jobs: [] },
      good,
    ]);
    expect(parseHistory(raw, 36).map((r) => r.id)).toEqual(["good"]);
    expect(parseHistory("not json", 36)).toEqual([]);
    expect(parseHistory('{"a":1}', 36)).toEqual([]);
  });

  test("the ideal is stored without zero outcomes, rounded", () => {
    const [stored] = addRun([], run("a", { ideal: { "00": 1 / 3, "01": 0, "11": 2 / 3 } }));
    expect(stored.ideal).toEqual({ "00": 0.333333, "11": 0.666667 });
  });

  test("title: job name, else template, else 'Your circuit'", () => {
    expect(runTitle({ jobName: "Noise test", templateName: "Bell state" })).toBe("Noise test");
    expect(runTitle({ jobName: null, templateName: "Bell state" })).toBe("Bell state");
    expect(runTitle({ jobName: null, templateName: null })).toBe("Your circuit");
  });

  test("progress: running until every job settles; a job never sent counts as settled", () => {
    expect(runProgress(["COMPLETED", "PROCESSING"])).toEqual({ state: "running", done: 1, total: 2 });
    expect(runProgress(["COMPLETED", undefined])).toEqual({ state: "running", done: 1, total: 2 });
    expect(runProgress(["COMPLETED", "COMPLETED"])).toEqual({ state: "done", done: 2, total: 2 });
    expect(runProgress(["COMPLETED", null])).toEqual({ state: "partial", done: 1, total: 2 });
    expect(runProgress(["FAILED", "CANCELLED"])).toEqual({ state: "failed", done: 0, total: 2 });
  });

  test("reducer: a run sent before the restore lands stays on top; a new run opens the list", () => {
    let s = historyReducer(initialHistory, { type: "add", run: run("fresh") });
    s = historyReducer(s, { type: "load", runs: [run("b"), run("a")], open: false });
    expect(s.runs.map((r) => r.id)).toEqual(["fresh", "b", "a"]);
    expect(s.open).toBe(false);
    expect(s.loaded).toBe(true);
    s = historyReducer(s, { type: "add", run: run("next") });
    expect(s.open).toBe(true);
    expect(historyReducer(s, { type: "remove", id: "b" }).runs.map((r) => r.id)).toEqual(["next", "fresh", "a"]);
    expect(historyReducer(s, { type: "clear" }).runs).toEqual([]);
  });
});
