import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, test } from "vitest";
import JobsList, { type JobRow } from "./JobsList";

// "View job" on a composer Compare card goes to /jobs?job=<id> by client-side
// navigation. That keeps the composer's React Query cache (the jobs list and
// the job's details are already in it) and unmounts the composer. It used to
// crash on that unmount: the composer's Compare results effect returned scrollIntoView's
// Promise as its "cleanup". These tests run without a DOM (Node only), so they
// check the two halves: the popup opens from ?job= with the warm cache, and no
// effect in the app can return a value again.

const JOB_ID = "00000000-0000-4000-8000-000000000001";
const NOW = "2026-12-03T10:00:00.000Z";
const ROW: JobRow = { jobId: JOB_ID, backend: "ionq-simulator", shots: 1000, status: "COMPLETED", createdAt: NOW, finishedAt: NOW, name: null };

/** A query client as the composer leaves it after a Compare run. */
function cacheAfterCompare(): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["lr-jobs-list"], [ROW]);
  client.setQueryData(["lr-job-detail", JOB_ID], {
    uuid: JOB_ID,
    status: "COMPLETED",
    createdAt: NOW,
    finishedAt: NOW,
    persistedCreatedAt: NOW,
    name: null,
    creditsCharged: 0,
    circuit: { num_qubits: 1, instructions: [{ name: "h", qubits: [0] }, { name: "measure", qubits: [0], clbits: [0] }] },
  });
  client.setQueryData(["lr-job-result", JOB_ID], { "0": 498, "1": 502 });
  return client;
}

function renderJobsPage(client: QueryClient, initialJobId: string | null): string {
  return renderToString(createElement(QueryClientProvider, { client }, createElement(JobsList, { initialJobId })));
}

describe("/jobs?job=<id> after client-side navigation from the composer", () => {
  test("the job popup opens for that job on the first render, from the cache the composer left", () => {
    const html = renderJobsPage(cacheAfterCompare(), JOB_ID);
    expect(html).toContain('aria-label="Job details"');
    expect(html).toContain(JOB_ID);
    // The cached result is drawn straight away.
    expect(html).toContain("Measurement Results");
  });

  test("no popup without ?job=, or for a job that isn't in the list", () => {
    expect(renderJobsPage(cacheAfterCompare(), null)).not.toContain('aria-label="Job details"');
    expect(renderJobsPage(cacheAfterCompare(), "not-a-job")).not.toContain('aria-label="Job details"');
  });
});

/** Every .ts/.tsx file under src, tests excluded. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("effects return nothing or a cleanup function", () => {
  test("no useEffect or useLayoutEffect with an expression body (it returns that value as the cleanup)", () => {
    // e.g. useEffect(() => el.scrollIntoView(...), []): browsers now return a
    // Promise there, and React then throws "destroy is not a function" on
    // unmount. A block body returns nothing unless it says `return`.
    const pattern = /use(?:Layout)?Effect\(\s*(?:async\s*)?\(\s*\)\s*=>(?!\s*\{)/g;
    // Allowed: a call known to return the cleanup function itself.
    const allowed = [/use(?:Layout)?Effect\(\s*\(\s*\)\s*=>\s*beginProtectedWork\(\)/];
    const root = join(process.cwd(), "src");
    const offenders = sourceFiles(root).flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return [...text.matchAll(pattern)]
        .filter((m) => !allowed.some((a) => a.test(text.slice(m.index, m.index + 80))))
        .map((m) => `${file.slice(root.length + 1)}:${text.slice(0, m.index).split("\n").length}`);
    });
    expect(offenders).toEqual([]);
  });
});
