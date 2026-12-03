import { beforeEach, describe, expect, test, vi } from "vitest";

// Offline only. fetch is stubbed and only answers the fake qpu-proxy host;
// any other URL throws, so no test here can reach qpu-proxy or IonQ. The
// per-job tests use "ionq-forte-1" because that is the per-job path under
// test; nothing is ever sent anywhere.

const PROXY = "http://qpu-proxy.test";

const state = vi.hoisted(() => ({
  balance: 0,
  unlocked: true,
  calls: [] as string[],
  ledger: [] as { amountCents: number; reason: string }[],
  jobs: [] as Record<string, unknown>[],
  // The caller's reservation windows (our Reservation rows).
  reservations: [] as { customerId: string; startTime: Date; endTime: Date }[],
}));

vi.mock("@/lib/auth/resolveCustomer", () => ({
  resolveCustomerFromRequest: async () => ({ id: "cust_1", creditsBalanceCents: state.balance }),
}));
vi.mock("@/lib/billing/planCheck", () => ({
  hasUnlockedCredits: async () => state.unlocked,
  hasEnoughCredits: (c: { creditsBalanceCents: number }, cents: number) => c.creditsBalanceCents >= cents,
}));
vi.mock("@/lib/billing/referrals", () => ({ grantReferralRewardIfEligible: async () => {} }));
vi.mock("@/lib/billing/db", () => {
  const customer = {
    updateMany: async ({ where, data }: { where: { creditsBalanceCents: { gte: number } }; data: { creditsBalanceCents: { decrement: number } } }) => {
      state.calls.push("debit");
      if (state.balance < where.creditsBalanceCents.gte) return { count: 0 };
      state.balance -= data.creditsBalanceCents.decrement;
      return { count: 1 };
    },
    update: async ({ data }: { data: { creditsBalanceCents: { increment?: number; decrement?: number } } }) => {
      const d = data.creditsBalanceCents;
      state.balance += (d.increment ?? 0) - (d.decrement ?? 0);
      state.calls.push(d.increment ? "refund" : "decrement");
      return {};
    },
  };
  const creditLedgerEntry = {
    create: async ({ data }: { data: { amountCents: number; reason: string } }) => {
      state.ledger.push({ amountCents: data.amountCents, reason: data.reason });
      return {};
    },
  };
  const quantumJobSubmission = {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      state.jobs.push(data);
      return {};
    },
  };
  const reservation = {
    findFirst: async ({ where }: { where: { customerId: string; startTime: { lte: Date }; endTime: { gt: Date } } }) =>
      state.reservations.find(
        (r) => r.customerId === where.customerId && r.startTime <= where.startTime.lte && r.endTime > where.endTime.gt,
      ) ?? null,
  };
  const db = {
    reservation,
    customer,
    creditLedgerEntry,
    quantumJobSubmission,
    $transaction: async (arg: unknown) =>
      typeof arg === "function" ? (arg as (tx: unknown) => Promise<unknown>)(db) : Promise.all(arg as Promise<unknown>[]),
  };
  return { db };
});

let estimateUsd: number | null = 1; // -> 130 credits at the default 1.3 markup
let submitStatus = 200;
let submitDetail: unknown = "IonQ backend 'qpu.forte-1' is currently 'unavailable'";
let proxyDown = false; // the connection to qpu-proxy itself fails
let sentCircuits: unknown[] = []; // circuits as qpu-proxy received them

beforeEach(() => {
  state.balance = 10_000;
  state.unlocked = true;
  state.calls = [];
  state.ledger = [];
  state.jobs = [];
  // The Cepheus tests run inside a reservation unless they say otherwise.
  state.reservations = [{ customerId: "cust_1", startTime: new Date(Date.now() - 60_000), endTime: new Date(Date.now() + 3_600_000) }];
  estimateUsd = 1;
  submitStatus = 200;
  submitDetail = "IonQ backend 'qpu.forte-1' is currently 'unavailable'";
  proxyDown = false;
  sentCircuits = [];
  vi.stubEnv("QUANTUM_PROXY_URL", PROXY);
  vi.stubEnv("QUANTUM_PROXY_SERVICE_KEY", "lr_test");
  vi.stubEnv("IONQ_PRICE_MARKUP", "");
  vi.stubEnv("IONQ_NOISY_SIM_PRICE_PER_SHOT_USD", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!String(url).startsWith(PROXY)) throw new Error(`test tried to reach ${url}`);
      const path = String(url).slice(PROXY.length);
      state.calls.push(`fetch ${path}`);
      if (path === "/jobs/estimate") {
        return Response.json({
          estimated_cost_usd: estimateUsd,
          ionq: { estimated_unit: "usd", rate_card: { rates: [{ job_cost_minimum: 25.79 }] } },
        });
      }
      if (path === "/jobs") {
        const body = JSON.parse(init?.body as string);
        state.calls.push(`device ${body.device_instance}`);
        sentCircuits.push(body.circuit);
        if (proxyDown) throw new TypeError("fetch failed");
        if (submitStatus !== 200) return Response.json({ detail: submitDetail }, { status: submitStatus });
        return Response.json({ job_uuid: "job-123", status: "PENDING" });
      }
      throw new Error(`unexpected path ${path}`);
    }),
  );
});

async function submit(body: Record<string, unknown>) {
  const { POST } = await import("./route");
  const res = await POST(new Request("http://app.test/api/lr/quantum/submit", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}

const CIRCUIT = { num_qubits: 1, instructions: [{ name: "h", qubits: [0] }, { name: "measure", qubits: [0], clbits: [0] }] };

describe("IonQ simulator (ionq:mock)", () => {
  test("free: no estimate, no charge, sent as device ionq:mock", async () => {
    const r = await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(200);
    expect(state.calls).toEqual(["fetch /jobs", "device ionq:mock"]);
    expect(state.ledger).toEqual([]);
    expect(state.jobs[0]).toMatchObject({ backend: "ionq-simulator", costCents: 0, circuit: CIRCUIT });
  });
});

describe("template name stored with the job (job details: \"Circuit: {name}\")", () => {
  test("a real template name is kept on the job's circuit; qpu-proxy gets the circuit as sent", async () => {
    await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 10, templateName: "Bell pair" });
    expect(state.jobs[0].circuit).toEqual({ ...CIRCUIT, lr_template: "Bell pair" });
    expect(sentCircuits[0]).toEqual(CIRCUIT);
  });

  test("the composer-only GHZ, and the per-job (Forte) path, too", async () => {
    await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 10, templateName: "GHZ (all qubits)" });
    await submit({ backend: "ionq-forte-1", circuit: CIRCUIT, shots: 100, confirmedPriceCredits: 130, templateName: "Superposition" });
    expect(state.jobs.map((j) => (j.circuit as { lr_template?: string }).lr_template)).toEqual(["GHZ (all qubits)", "Superposition"]);
  });

  test("no template, an unknown name, or one smuggled inside the circuit: plain circuit", async () => {
    await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 10 });
    await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 10, templateName: "My circuit" });
    await submit({ backend: "ionq-simulator", circuit: { ...CIRCUIT, lr_template: "Bell pair" }, shots: 10 });
    for (const j of state.jobs) expect(j.circuit).toEqual(CIRCUIT);
  });
});

describe("job name stored with the job (Jobs page)", () => {
  test("kept trimmed, on the free and the per-job (Forte) paths", async () => {
    await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 10, name: "  Bell   test run  " });
    await submit({ backend: "ionq-forte-1", circuit: CIRCUIT, shots: 100, confirmedPriceCredits: 130, name: "Forte run" });
    expect(state.jobs.map((j) => j.name)).toEqual(["Bell test run", "Forte run"]);
  });

  test("the per-shot path too", async () => {
    await submit({ backend: "iqm-garnet", circuit: CIRCUIT, shots: 1000, name: "Garnet" });
    expect(state.jobs.map((j) => j.name)).toEqual(["Garnet"]);
  });

  test("cut to 80 characters", async () => {
    await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 10, name: "x".repeat(79) + " " + "y".repeat(50) });
    expect(state.jobs[0].name).toBe("x".repeat(79));
    await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 10, name: "z".repeat(200) });
    expect(state.jobs[1].name).toBe("z".repeat(80));
  });

  test("missing, blank or not a string: no name", async () => {
    await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 10 });
    await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 10, name: "   " });
    await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 10, name: 42 });
    expect(state.jobs.map((j) => j.name)).toEqual([null, null, null]);
  });
});

describe("IonQ noisy simulator (forte-1:mock)", () => {
  test("free by default: no price, no charge, sent as device forte-1:mock", async () => {
    const r = await submit({ backend: "ionq-forte-1-simulator", circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(200);
    expect(state.calls).toEqual(["fetch /jobs", "device forte-1:mock"]);
    expect(state.ledger).toEqual([]);
    expect(state.jobs[0]).toMatchObject({ backend: "ionq-forte-1-simulator", costCents: 0 });
  });

  test("with a price set: 409 with the price first, nothing charged or sent", async () => {
    vi.stubEnv("IONQ_NOISY_SIM_PRICE_PER_SHOT_USD", "0.0003");
    const r = await submit({ backend: "ionq-forte-1-simulator", circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: "price_confirmation_required", priceCredits: 30, balanceCredits: 10_000 });
    expect(state.calls).toEqual([]);
    expect(state.ledger).toEqual([]);
  });

  test("with a price set and confirmed: guarded debit, ledger entry, then send; no purchase needed", async () => {
    vi.stubEnv("IONQ_NOISY_SIM_PRICE_PER_SHOT_USD", "0.0003");
    state.unlocked = false; // the real-QPU gate doesn't apply to a simulator
    const r = await submit({ backend: "ionq-forte-1-simulator", circuit: CIRCUIT, shots: 1000, confirmedPriceCredits: 30 });
    expect(r.status).toBe(200);
    expect(state.calls).toEqual(["debit", "fetch /jobs", "device forte-1:mock"]);
    expect(state.balance).toBe(10_000 - 30);
    expect(state.ledger).toEqual([{ amountCents: -30, reason: "quantum_job:ionq-forte-1-simulator" }]);
    expect(state.jobs[0]).toMatchObject({ backend: "ionq-forte-1-simulator", costCents: 30 });
  });

  test("estimate route: 0 while free, the price once set", async () => {
    const { POST } = await import("../estimate/route");
    const estimate = async () =>
      (
        await POST(
          new Request("http://app.test/api/lr/quantum/estimate", {
            method: "POST",
            body: JSON.stringify({ backend: "ionq-forte-1-simulator", circuit: CIRCUIT, shots: 1000 }),
          }),
        )
      ).json();
    expect(await estimate()).toMatchObject({ priceCredits: 0 });
    vi.stubEnv("IONQ_NOISY_SIM_PRICE_PER_SHOT_USD", "0.0003");
    expect(await estimate()).toMatchObject({ priceCredits: 30 });
    expect(state.calls).toEqual([]);
  });
});

describe("IonQ Forte: priced per job, charged before the job is sent", () => {
  test("no confirmed price: 409 with the price, nothing charged or sent", async () => {
    const r = await submit({ backend: "ionq-forte-1", circuit: CIRCUIT, shots: 100 });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: "price_confirmation_required", priceCredits: 130 });
    expect(state.calls).toEqual(["fetch /jobs/estimate"]);
    expect(state.ledger).toEqual([]);
  });

  test("server re-quote above the confirmed price: 409 price_changed, nothing charged or sent", async () => {
    estimateUsd = 2; // 260 credits now
    const r = await submit({ backend: "ionq-forte-1", circuit: CIRCUIT, shots: 100, confirmedPriceCredits: 130 });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: "price_changed", priceCredits: 260 });
    expect(state.calls).not.toContain("debit");
    expect(state.calls).not.toContain("fetch /jobs");
  });

  test("balance below the price: 402, nothing sent, balance untouched", async () => {
    state.balance = 100;
    const r = await submit({ backend: "ionq-forte-1", circuit: CIRCUIT, shots: 100, confirmedPriceCredits: 130 });
    expect(r.status).toBe(402);
    expect(r.body.error).toBe("insufficient_credits");
    expect(r.body.message).toBe("This job costs 130 Light Rider credits, but your balance is 100 Light Rider credits.");
    expect(state.balance).toBe(100);
    expect(state.calls).not.toContain("fetch /jobs");
  });

  test("canUseIonqQpu false (signup credit only): 402 purchase_required before any quote", async () => {
    state.unlocked = false;
    const r = await submit({ backend: "ionq-forte-1", circuit: CIRCUIT, shots: 100, confirmedPriceCredits: 130 });
    expect(r.status).toBe(402);
    expect(r.body.error).toBe("purchase_required");
    expect(state.calls).toEqual([]);
  });

  test("success: quote, guarded debit and ledger entry, then send; charged the server's price", async () => {
    const r = await submit({ backend: "ionq-forte-1", circuit: CIRCUIT, shots: 100, confirmedPriceCredits: 200 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ job_uuid: "job-123", priceCredits: 130 });
    expect(state.calls).toEqual(["fetch /jobs/estimate", "debit", "fetch /jobs", "device forte-1"]);
    expect(state.balance).toBe(10_000 - 130);
    expect(state.ledger).toEqual([{ amountCents: -130, reason: "quantum_job:ionq-forte-1" }]);
    expect(state.jobs[0]).toMatchObject({ jobId: "job-123", backend: "ionq-forte-1", costCents: 130, shots: 100, circuit: CIRCUIT });
  });

  test("qpu-proxy refuses (Forte went into maintenance): refunded at once, 503 says so", async () => {
    submitStatus = 503;
    const r = await submit({ backend: "ionq-forte-1", circuit: CIRCUIT, shots: 100, confirmedPriceCredits: 130 });
    expect(r.status).toBe(503);
    expect(r.body.message).toContain("unavailable");
    expect(r.body.message).toContain("credits were returned");
    expect(state.balance).toBe(10_000);
    expect(state.ledger).toEqual([
      { amountCents: -130, reason: "quantum_job:ionq-forte-1" },
      { amountCents: 130, reason: "quantum_job_refund:ionq-forte-1" },
    ]);
    expect(state.jobs).toEqual([]);
  });
});

describe("per-shot paid QPUs (IQM, Rigetti): one click, no price confirmation", () => {
  // 1000 shots at 0.2 credits a shot = 200 credits.
  test.each([
    ["iqm-garnet", "garnet"],
    ["rigetti-cepheus", "Cepheus-1-108Q"],
  ])("%s without confirmedPriceCredits: sent, then charged shots times the rate", async (backend, device) => {
    const r = await submit({ backend, circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(200);
    expect(state.calls).toEqual(["fetch /jobs", `device ${device}`, "decrement"]);
    expect(state.balance).toBe(10_000 - 200);
    expect(state.ledger).toEqual([{ amountCents: -200, reason: `quantum_job:${backend}` }]);
    expect(state.jobs[0]).toMatchObject({ backend, costCents: 200, shots: 1000, circuit: CIRCUIT });
  });

  test("a confirmedPriceCredits sent anyway is ignored: no 409, charged the server's price", async () => {
    const r = await submit({ backend: "iqm-garnet", circuit: CIRCUIT, shots: 1000, confirmedPriceCredits: 100 });
    expect(r.status).toBe(200);
    expect(state.ledger).toEqual([{ amountCents: -200, reason: "quantum_job:iqm-garnet" }]);
  });

  test("purchase gate and balance check still apply", async () => {
    state.unlocked = false;
    let r = await submit({ backend: "rigetti-cepheus", circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(402);
    expect(r.body.error).toBe("purchase_required");

    state.unlocked = true;
    state.balance = 150;
    r = await submit({ backend: "rigetti-cepheus", circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(402);
    expect(r.body.error).toBe("insufficient_credits");
    expect(state.calls).toEqual([]);
    expect(state.balance).toBe(150);
  });

  test.each([
    ["iqm-garnet-mock", "garnet:mock"],
    ["rigetti-cepheus-mock", "rigetti:mock"],
    ["ionq-simulator", "ionq:mock"],
  ])("free simulator %s: one click, nothing charged", async (backend, device) => {
    const r = await submit({ backend, circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(200);
    expect(state.calls).toEqual(["fetch /jobs", `device ${device}`]);
    expect(state.ledger).toEqual([]);
  });

  test("estimate route prices them with the same function", async () => {
    const { POST } = await import("../estimate/route");
    const res = await POST(
      new Request("http://app.test/api/lr/quantum/estimate", {
        method: "POST",
        body: JSON.stringify({ backend: "iqm-emerald", circuit: CIRCUIT, shots: 333 }),
      }),
    );
    expect(await res.json()).toEqual({ backend: "iqm-emerald", shots: 333, priceCredits: 67, balanceCredits: 10_000 });
    expect(state.calls).toEqual([]);
  });
});

describe("estimate route", () => {
  test("prices a Forte job with its minimum; returns only credits, never IonQ's USD or the markup", async () => {
    const { POST } = await import("../estimate/route");
    const res = await POST(
      new Request("http://app.test/api/lr/quantum/estimate", {
        method: "POST",
        body: JSON.stringify({ backend: "ionq-forte-1", circuit: CIRCUIT, shots: 100 }),
      }),
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toEqual({ backend: "ionq-forte-1", shots: 100, priceCredits: 130, minimumCredits: 3353, balanceCredits: 10_000 });
    expect(state.calls).toEqual(["fetch /jobs/estimate"]);
  });

  test("refuses backends that are not priced per job", async () => {
    const { POST } = await import("../estimate/route");
    const res = await POST(
      new Request("http://app.test/api/lr/quantum/estimate", {
        method: "POST",
        body: JSON.stringify({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 100 }),
      }),
    );
    expect(res.status).toBe(400);
    expect(state.calls).toEqual([]);
  });
});

describe("pre-submit validation: qubits and shots", () => {
  const wide = (n: number) => ({
    num_qubits: n,
    instructions: [{ name: "h", qubits: [0] }, { name: "measure", qubits: [0], clbits: [0] }],
  });

  test("a circuit wider than the backend: 400 with the shared message, nothing sent or charged", async () => {
    const r = await submit({ backend: "iqm-garnet-mock", circuit: wide(13), shots: 100 });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: "invalid_job", message: "This circuit has 13 qubits. IQM Garnet (mock) supports up to 12." });
    expect(state.calls).toEqual([]);
    expect(state.ledger).toEqual([]);
  });

  test("Forte: an oversized circuit is refused before any estimate", async () => {
    const r = await submit({ backend: "ionq-forte-1", circuit: wide(37), shots: 100, confirmedPriceCredits: 999 });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("This circuit has 37 qubits. IonQ Forte-1 supports up to 36.");
    expect(state.calls).toEqual([]);
  });

  test("shots over the backend's max, or below 1: 400, nothing sent", async () => {
    let r = await submit({ backend: "rigetti-cepheus", circuit: CIRCUIT, shots: 100_001 });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("Max 100,000 shots on Rigetti Cepheus-1-108Q");
    r = await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 0 });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("At least 1 shot");
    r = await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 2.5 });
    expect(r.status).toBe(400);
    expect(state.calls).toEqual([]);
  });

  test("valid jobs at the limits go through unchanged", async () => {
    let r = await submit({ backend: "iqm-garnet-mock", circuit: wide(12), shots: 100_000 });
    expect(r.status).toBe(200);
    r = await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 1 });
    expect(r.status).toBe(200);
    // No shots given: defaults to 1, as before.
    r = await submit({ backend: "ionq-simulator", circuit: CIRCUIT });
    expect(r.status).toBe(200);
  });
});

describe("qpu-proxy errors: 'unreachable' only for a failed connection", () => {
  test("a 400 from qpu-proxy is passed on with its own message, nothing charged", async () => {
    submitStatus = 400;
    submitDetail = "instruction 2 (h): gates after measurement are not supported";
    const r = await submit({ backend: "iqm-garnet", circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: "rejected", message: "instruction 2 (h): gates after measurement are not supported" });
    expect(state.ledger).toEqual([]);
    expect(state.balance).toBe(10_000);
  });

  test("a 422 validation error lists FastAPI's messages", async () => {
    submitStatus = 422;
    submitDetail = [{ loc: ["body", "shots"], msg: "Input should be less than or equal to 100000" }];
    const r = await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("Input should be less than or equal to 100000");
  });

  test("a 500 from qpu-proxy is a service error, not 'unreachable'", async () => {
    submitStatus = 500;
    submitDetail = "boom";
    const r = await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(502);
    expect(r.body.message).toBe("The job service returned an error (HTTP 500). Try again later.");
    expect(JSON.stringify(r.body)).not.toContain("unreachable");
  });

  test("a failed connection still says unreachable", async () => {
    proxyDown = true;
    const r = await submit({ backend: "ionq-simulator", circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(502);
    expect(r.body.error).toContain("unreachable");
  });

  test("Forte: a 400 from qpu-proxy is passed on and the charge refunded", async () => {
    submitStatus = 400;
    submitDetail = "unsupported circuit format 'x'";
    const r = await submit({ backend: "ionq-forte-1", circuit: CIRCUIT, shots: 100, confirmedPriceCredits: 130 });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("unsupported circuit format 'x' Your credits were returned.");
    expect(state.balance).toBe(10_000);
  });

  test("Forte: a failed connection says unreachable and refunds", async () => {
    proxyDown = true;
    const r = await submit({ backend: "ionq-forte-1", circuit: CIRCUIT, shots: 100, confirmedPriceCredits: 130 });
    expect(r.status).toBe(502);
    expect(r.body.message).toContain("unreachable");
    expect(state.balance).toBe(10_000);
  });
});

describe("Rigetti Cepheus-1-108Q runs only inside the caller's reservation", () => {
  const minutes = (m: number) => new Date(Date.now() + m * 60_000);

  test("inside the window: sent to Cepheus-1-108Q and charged as before", async () => {
    const r = await submit({ backend: "rigetti-cepheus", circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(200);
    expect(state.calls).toEqual(["fetch /jobs", "device Cepheus-1-108Q", "decrement"]);
  });

  test.each([
    ["no reservation", []],
    ["one later today", [{ customerId: "cust_1", startTime: minutes(30), endTime: minutes(45) }]],
    ["one that has ended", [{ customerId: "cust_1", startTime: minutes(-45), endTime: minutes(-1) }]],
    ["someone else's", [{ customerId: "cust_2", startTime: minutes(-5), endTime: minutes(10) }]],
  ])("%s: 403 reservation_required, nothing sent or charged", async (_, reservations) => {
    state.reservations = reservations;
    const r = await submit({ backend: "rigetti-cepheus", circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(403);
    expect(r.body).toEqual({
      error: "reservation_required",
      message: "Rigetti Cepheus-1-108Q runs only during your reserved time slot. Book a slot to run on it.",
    });
    expect(state.calls).toEqual([]);
    expect(state.ledger).toEqual([]);
    expect(state.balance).toBe(10_000);
  });

  test("the Rigetti mock needs no reservation", async () => {
    state.reservations = [];
    const r = await submit({ backend: "rigetti-cepheus-mock", circuit: CIRCUIT, shots: 1000 });
    expect(r.status).toBe(200);
    expect(state.calls).toEqual(["fetch /jobs", "device rigetti:mock"]);
  });
});
