import { formatCredits } from "@/lib/billing/formatCredits";
import { resolveCustomerFromRequest } from "@/lib/auth/resolveCustomer";
import { QUANTUM_JOB_PREFIX, QUANTUM_JOB_REFUND_PREFIX } from "@/lib/billing/ledgerReasons";
import { hasEnoughCredits, hasUnlockedCredits } from "@/lib/billing/planCheck";
import { db } from "@/lib/billing/db";
import { grantReferralRewardIfEligible } from "@/lib/billing/referrals";
import { canUseIonqQpu } from "@/lib/quantum/ionqAccess";
import { IONQ_NOISY_SIM_BACKEND, IonqQuoteError, noisySimPriceCredits, quoteIonqJob } from "@/lib/quantum/ionqPricing";
import {
  isPricedPerJob,
  isValidBackend,
  perShotPriceCredits,
  QUANTUM_BACKENDS,
  qubitLimitError,
  shotsLimitError,
  type QuantumBackendId,
} from "@/lib/quantum/backends";
import { RESERVATION_REQUIRED_MESSAGE, requiresReservation } from "@/lib/quantum/reservations";
import { isTemplateName } from "@/lib/circuits/templates";
import { STORED_TEMPLATE_KEY } from "@/lib/jobs/details";
import type { Customer, Prisma } from "@prisma/client";
import { NextResponse } from "next/server";

const PURCHASE_REQUIRED = {
  error: "purchase_required",
  message:
    "Real QPU access requires purchasing credits first. Visit /settings/manage-credits/purchase to buy credits.",
} as const;

/**
 * POST /api/lr/quantum/submit
 *
 * Job submission to iqm-proxy. V2 product model: purely credit-balance
 * gated, no Pro subscription check anywhere in this path (Pro
 * infrastructure — isProCustomer(), the Stripe subscription flow,
 * resync-pro-role — stays in the codebase, just unreachable from here).
 * Mock backends cost 0 (see backends.ts), so hasEnoughCredits() is a
 * natural no-op for them. Accepts either a Logto browser session
 * (DemoCircuitModal, NewJobModal — in-app, same-origin calls) or an
 * `Authorization: Bearer lr_...` API key (external SDK/Colab callers) —
 * see resolveCustomer.ts. createIfMissing: true because this is commonly a
 * signed-in user's very first relevant request — that's also where their
 * free signup credit grant happens (see getOrCreateCustomer).
 */
export async function POST(req: Request) {
  // Captured before the proxy call (not read via Prisma's createdAt
  // @default(now()) at insert time, which happens after awaiting it) — a
  // synchronous backend (Rigetti mock, IQM mock) can fully finish before that
  // insert ever runs, which made our own createdAt structurally always land
  // after the proxy's own finishedAt, so every runtime calculation that pairs
  // this row's createdAt with the proxy's finishedAt came out negative.
  const submitStartedAt = new Date();

  const customer = await resolveCustomerFromRequest(req, { createIfMissing: true });
  if (!customer) {
    return NextResponse.json(
      { error: "Not signed in, and no valid API key provided." },
      { status: 401 },
    );
  }

  const body = await req.json();
  const { backend, circuit, shots, confirmedPriceCredits, templateName } = body;
  // What the job row keeps for its details: the circuit, the template it came
  // from (if any), and the name the user gave the job (if any).
  const stored: StoredJob = { circuit: storedCircuit(circuit, templateName), name: storedJobName(body.name) };

  if (!backend || !isValidBackend(backend)) {
    return NextResponse.json(
      {
        error: `Unknown backend '${backend}'. Valid options: ${Object.keys(QUANTUM_BACKENDS).join(", ")}`,
      },
      { status: 400 },
    );
  }

  // Same checks, and the same messages, as the submit popups and composer.
  const invalid = shotsLimitError(backend, shots ?? 1) ?? qubitLimitError(backend, circuit?.num_qubits);
  if (invalid) {
    return NextResponse.json({ error: "invalid_job", message: invalid }, { status: 400 });
  }

  // The real Cepheus runs only inside the caller's own reserved window (our
  // Reservation rows; qpu-proxy can't tell customers apart). Nothing is
  // charged or sent without one.
  if (requiresReservation(backend) && !(await hasActiveReservation(customer.id, submitStartedAt))) {
    return NextResponse.json({ error: "reservation_required", message: RESERVATION_REQUIRED_MESSAGE }, { status: 403 });
  }

  if (isPricedPerJob(backend)) {
    const deviceInstance = QUANTUM_BACKENDS[backend].deviceInstance;
    return submitWithConfirmedPrice(customer, backend, circuit, stored, shots ?? 1, confirmedPriceCredits, submitStartedAt, {
      canSubmit: () => canUseIonqQpu(customer.id),
      quote: async () => (await quoteIonqJob(deviceInstance, circuit, shots ?? 1)).priceCredits,
    });
  }

  // IonQ's noisy simulator: free (and handled like any free simulator below)
  // unless IONQ_NOISY_SIM_PRICE_PER_SHOT_USD sets a price. With a price it
  // takes the same confirm-then-charge path, without the real-QPU gate.
  if (backend === IONQ_NOISY_SIM_BACKEND) {
    const priceCredits = noisySimPriceCredits(shots ?? 1);
    if (priceCredits > 0) {
      return submitWithConfirmedPrice(customer, backend, circuit, stored, shots ?? 1, confirmedPriceCredits, submitStartedAt, {
        canSubmit: async () => true,
        quote: async () => priceCredits,
      });
    }
  }

  const config = QUANTUM_BACKENDS[backend];
  // Whole credits (costCents/amountCents are Int columns); the same function
  // the submit popups and composer use to show the price.
  const costCents = perShotPriceCredits(backend, shots ?? 1);

  // Real QPU access (any backend that actually costs credits) requires
  // having purchased credits at least once — the free signup grant alone
  // doesn't unlock it, even if it'd otherwise cover this job's cost. Mock/
  // sample-circuit backends (costPerShotCents: 0) are unaffected.
  if (config.costPerShotCents > 0 && !(await hasUnlockedCredits(customer.id))) {
    return NextResponse.json(PURCHASE_REQUIRED, { status: 402 });
  }

  if (costCents > 0 && !hasEnoughCredits(customer, costCents)) {
    return NextResponse.json(
      {
        error: "insufficient_credits",
        message: `This job costs ${formatCredits(costCents)}, but your balance is ${formatCredits(customer.creditsBalanceCents)}.`,
      },
      { status: 402 },
    );
  }

  const proxyRes = await fetch(`${process.env.QUANTUM_PROXY_URL}${config.proxyPath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.QUANTUM_PROXY_SERVICE_KEY}`,
    },
    // device_instance tells iqm-proxy's per-request device registry which
    // QPU alias to route to (see backends.ts) — auth is unchanged, same
    // QUANTUM_PROXY_SERVICE_KEY bearer token as before, just an added body
    // field.
    body: JSON.stringify({ circuit, shots, device_instance: config.deviceInstance }),
  }).catch((err) => {
    console.error("iqm-proxy unreachable:", err);
    return null;
  });

  if (!proxyRes) {
    return NextResponse.json(
      { error: "Job submission service is currently unreachable. Try again later." },
      { status: 502 },
    );
  }

  if (!proxyRes.ok) {
    const detail = await proxyErrorDetail(proxyRes);
    // Rigetti's availability gating: qpu-proxy rejects a submission outright
    // (503) when the device has no capacity, rather than queuing it. As of
    // 2026-08-12 the body is a free-text `detail` string, e.g.
    // 'no capacity available (next_available_at=2026-08-12T18:00:00Z)' — not
    // a structured field. Parsed defensively; ask qpu-proxy to switch to
    // {"status":"busy","next_available_at":"..."} instead of expanding this
    // regex further if the wording changes.
    if (proxyRes.status === 503) {
      const match = detail.match(/next_available_at=([^)]+)\)/);
      if (match) {
        return NextResponse.json({ error: "busy", nextAvailableAt: match[1] }, { status: 503 });
      }
    }
    // qpu-proxy answered, so the service is reachable: pass its reason on.
    const refusal = proxyRefusal(proxyRes.status, detail);
    return NextResponse.json({ error: refusal.error, message: refusal.message }, { status: refusal.status });
  }

  const data = await proxyRes.json();

  // iqm-proxy only sees our one shared QUANTUM_PROXY_SERVICE_KEY, so it can't
  // enforce per-customer ownership itself — this local record is what lets
  // GET /jobs/[id] (and /result) verify the caller actually owns this job.
  const jobId = data.job_uuid ?? data.uuid ?? data.id;

  const ops = [];
  if (jobId) {
    ops.push(
      db.quantumJobSubmission.create({
        data: {
          customerId: customer.id,
          jobId: String(jobId),
          backend,
          shots: shots ?? 1,
          status: typeof data.status === "string" ? data.status : "PENDING",
          costCents,
          createdAt: submitStartedAt,
          circuit: stored.circuit,
          name: stored.name,
        },
      }),
    );
  } else {
    console.error("iqm-proxy submit response had no recognizable job id:", data);
  }

  if (costCents > 0) {
    ops.push(
      db.customer.update({
        where: { id: customer.id },
        data: { creditsBalanceCents: { decrement: costCents } },
      }),
      db.creditLedgerEntry.create({
        data: {
          customerId: customer.id,
          amountCents: -costCents,
          reason: `${QUANTUM_JOB_PREFIX}${backend}`,
        },
      }),
    );
  }

  if (ops.length > 0) {
    await db.$transaction(ops);
  }

  // Qualifying event (a) for Refer & Earn: a real-hardware job that actually
  // debited. Placed AFTER the transaction resolved, so a proxy failure, a
  // rejected submission or a rolled-back debit can never pay a reward.
  // costCents > 0 is what makes this real hardware — every mock backend is
  // costPerShotCents: 0 (see backends.ts).
  //
  // Deliberately not awaited: the reward is a bonus and must never delay or
  // fail a job that already succeeded. grantReferralRewardIfEligible swallows
  // and logs its own errors; the .catch is belt-and-braces against an
  // unhandled rejection taking down the process.
  if (costCents > 0) {
    void grantReferralRewardIfEligible(customer.id, "first_qpu_job").catch(
      (err) => console.error("[referral] unexpected reward failure:", err),
    );
  }

  return NextResponse.json(data);
}

/**
 * Jobs whose price the user confirms before submitting: per-job priced
 * backends (IonQ Forte) and the IonQ noisy simulator when it has a price.
 * The order is what the user agreed to: they saw a quoted price and
 * confirmed it, the credits come off, then the job is sent.
 *
 *   0. `canSubmit`: who may use this backend at all (canUseIonqQpu for Forte).
 *   1. Re-quote server-side (`quote`; POST /jobs/estimate for Forte). The client's figure is
 *      only an upper bound the user agreed to: a higher price is refused
 *      (409 price_changed) so they can review it; a missing confirmation is
 *      refused too (409 price_confirmation_required, with the price), so an
 *      API caller can't run an expensive job without having seen its price.
 *   2. Debit with a compare-and-set (balance >= price in one statement, the
 *      same guard as transferCredits.ts), so concurrent submits can't
 *      overdraw.
 *   3. Send the job. If qpu-proxy refuses it (e.g. Forte went into
 *      maintenance after the quote) or is unreachable, the charge is
 *      refunded at once, under QUANTUM_JOB_REFUND_PREFIX. A job that was
 *      sent is never adjusted afterwards, whatever its outcome.
 */
async function submitWithConfirmedPrice(
  customer: Customer,
  backend: QuantumBackendId,
  circuit: unknown,
  stored: StoredJob,
  shots: number,
  confirmedPriceCredits: unknown,
  submitStartedAt: Date,
  pricing: { canSubmit: () => Promise<boolean>; quote: () => Promise<number> },
) {
  const config = QUANTUM_BACKENDS[backend];

  if (!(await pricing.canSubmit())) {
    return NextResponse.json(PURCHASE_REQUIRED, { status: 402 });
  }

  let priceCredits: number;
  try {
    priceCredits = await pricing.quote();
  } catch (err) {
    if (err instanceof IonqQuoteError) {
      return NextResponse.json({ error: "estimate_failed", message: err.message }, { status: err.status });
    }
    throw err;
  }

  const refused = priceConfirmationRefusal(priceCredits, confirmedPriceCredits, customer.creditsBalanceCents);
  if (refused) return refused;

  const debited = await db.$transaction(async (tx) => {
    const result = await tx.customer.updateMany({
      where: { id: customer.id, creditsBalanceCents: { gte: priceCredits } },
      data: { creditsBalanceCents: { decrement: priceCredits } },
    });
    if (result.count === 0) return false;
    await tx.creditLedgerEntry.create({
      data: { customerId: customer.id, amountCents: -priceCredits, reason: `${QUANTUM_JOB_PREFIX}${backend}` },
    });
    return true;
  });
  if (!debited) {
    return NextResponse.json(
      {
        error: "insufficient_credits",
        message: `This job costs ${formatCredits(priceCredits)}, but your balance is ${formatCredits(customer.creditsBalanceCents)}.`,
      },
      { status: 402 },
    );
  }

  const proxyRes = await fetch(`${process.env.QUANTUM_PROXY_URL}${config.proxyPath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.QUANTUM_PROXY_SERVICE_KEY}`,
    },
    body: JSON.stringify({ circuit, shots, device_instance: config.deviceInstance }),
  }).catch((err) => {
    console.error("qpu-proxy unreachable:", err);
    return null;
  });

  if (!proxyRes || !proxyRes.ok) {
    const detail = proxyRes ? await proxyErrorDetail(proxyRes) : "";
    if (proxyRes) console.error(`[ionq] qpu-proxy refused ${backend} job (HTTP ${proxyRes.status}):`, detail);
    const refunded = await refundPerJobCharge(customer.id, backend, priceCredits);
    const charge = refunded
      ? "Your credits were returned."
      : "Your credits will be returned; contact support if they don't appear.";
    if (!proxyRes) {
      return NextResponse.json(
        { error: "submission_failed", message: `Job submission service is currently unreachable. ${charge}` },
        { status: 502 },
      );
    }
    if (proxyRes.status === 503) {
      return NextResponse.json(
        { error: "unavailable", message: `This IonQ system is unavailable right now, for example during maintenance. ${charge}` },
        { status: 503 },
      );
    }
    const refusal = proxyRefusal(proxyRes.status, detail);
    return NextResponse.json({ error: refusal.error, message: `${refusal.message} ${charge}` }, { status: refusal.status });
  }

  const data = await proxyRes.json();
  const jobId = data.job_uuid ?? data.uuid ?? data.id;
  if (jobId) {
    await db.quantumJobSubmission.create({
      data: {
        customerId: customer.id,
        jobId: String(jobId),
        backend,
        shots,
        status: typeof data.status === "string" ? data.status : "PENDING",
        costCents: priceCredits,
        createdAt: submitStartedAt,
        circuit: stored.circuit,
        name: stored.name,
      },
    });
  } else {
    console.error("qpu-proxy submit response had no recognizable job id:", data);
  }

  // Same Refer & Earn qualifying event as a per-shot real-hardware job.
  void grantReferralRewardIfEligible(customer.id, "first_qpu_job").catch((err) =>
    console.error("[referral] unexpected reward failure:", err),
  );

  return NextResponse.json({ ...data, priceCredits });
}

/**
 * Jobs taking the confirm-then-charge path (Forte, the priced noisy
 * simulator) need a confirmed price: the client's figure is an upper bound
 * the user agreed to. Per-shot QPUs (IQM, Rigetti) don't: their price is
 * fixed by the shot count and shown on the submit button. Missing: 409 price_confirmation_required, with
 * the price, so an API caller can't run a paid job without having seen it.
 * Lower than the server's price: 409 price_changed. Null when it's fine.
 */
function priceConfirmationRefusal(priceCredits: number, confirmedPriceCredits: unknown, balanceCredits: number) {
  if (typeof confirmedPriceCredits !== "number" || !Number.isFinite(confirmedPriceCredits)) {
    return NextResponse.json(
      {
        error: "price_confirmation_required",
        priceCredits,
        balanceCredits,
        message: `This job costs ${formatCredits(priceCredits)}; resubmit with confirmedPriceCredits: ${priceCredits} to run it.`,
      },
      { status: 409 },
    );
  }
  if (priceCredits > confirmedPriceCredits) {
    return NextResponse.json(
      {
        error: "price_changed",
        priceCredits,
        message: `The price for this job is now ${formatCredits(priceCredits)}. Review the new price and confirm again.`,
      },
      { status: 409 },
    );
  }
  return null;
}

/**
 * The submitted circuit, kept with the job for its details (shown as
 * OpenQASM 3). Only a JSON object is stored. A job run from a template,
 * unedited, also keeps the template's name under STORED_TEMPLATE_KEY, but
 * only a real template name (isTemplateName); any such key sent inside the
 * circuit itself is dropped. qpu-proxy gets the circuit as sent, without it.
 */
/** What the job row keeps beyond the submit itself. */
interface StoredJob {
  circuit: Prisma.InputJsonValue | undefined;
  name: string | null;
}

/** Longest job name kept; longer names are cut to this. */
const JOB_NAME_MAX = 80;

/** The job's optional name: trimmed, inner whitespace collapsed, at most JOB_NAME_MAX characters; empty or not a string is null. */
function storedJobName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const clean = name.replace(/\s+/g, " ").trim();
  return clean ? [...clean].slice(0, JOB_NAME_MAX).join("").trim() : null;
}

function storedCircuit(circuit: unknown, templateName: unknown): Prisma.InputJsonValue | undefined {
  if (!circuit || typeof circuit !== "object" || Array.isArray(circuit)) return undefined;
  const stored: Record<string, unknown> = { ...circuit };
  delete stored[STORED_TEMPLATE_KEY];
  if (isTemplateName(templateName)) stored[STORED_TEMPLATE_KEY] = templateName;
  return stored as Prisma.InputJsonValue;
}

/**
 * qpu-proxy's reason for refusing a job: FastAPI's `detail`, a string for
 * its own 400s, or a list of {msg} for request validation (422).
 */
async function proxyErrorDetail(res: Response): Promise<string> {
  const body: { detail?: unknown } = await res.json().catch(() => ({}));
  if (typeof body.detail === "string") return body.detail;
  if (Array.isArray(body.detail)) {
    return body.detail
      .map((d) => (d && typeof d === "object" && "msg" in d ? String((d as { msg: unknown }).msg) : ""))
      .filter(Boolean)
      .join("; ");
  }
  return "";
}

/**
 * What to tell the caller when qpu-proxy answered but refused the job. It
 * answered, so this is never "unreachable" (that is only for a failed
 * connection). 400/422: the job itself is wrong, so its own message, as a
 * 400. Anything else: a service error.
 */
function proxyRefusal(status: number, detail: string): { status: number; error: string; message: string } {
  if (status === 400 || status === 422) {
    return { status: 400, error: "rejected", message: detail || "The backend rejected this job." };
  }
  return { status: 502, error: "submission_failed", message: `The job service returned an error (HTTP ${status}). Try again later.` };
}

/** Returns a per-job charge for a job qpu-proxy never accepted. False if the refund itself failed (logged for manual follow-up). */
async function refundPerJobCharge(customerId: string, backend: QuantumBackendId, priceCredits: number): Promise<boolean> {
  try {
    await db.$transaction([
      db.customer.update({
        where: { id: customerId },
        data: { creditsBalanceCents: { increment: priceCredits } },
      }),
      db.creditLedgerEntry.create({
        data: { customerId, amountCents: priceCredits, reason: `${QUANTUM_JOB_REFUND_PREFIX}${backend}` },
      }),
    ]);
    return true;
  } catch (err) {
    console.error(
      `[ionq] REFUND FAILED: customer ${customerId} was charged ${priceCredits} credits for a ${backend} job that was never sent:`,
      err,
    );
    return false;
  }
}

/**
 * True when the customer has a reservation whose window holds `at` (start
 * inclusive, end exclusive). Cepheus is the only reservable device, so any of
 * their reservations counts, the same rule as the UI (activeReservation).
 */
async function hasActiveReservation(customerId: string, at: Date): Promise<boolean> {
  const row = await db.reservation.findFirst({
    where: { customerId, startTime: { lte: at }, endTime: { gt: at } },
    select: { id: true },
  });
  return row !== null;
}
