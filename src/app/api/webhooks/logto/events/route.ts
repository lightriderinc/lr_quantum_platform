import {
  isWelcomeEmailConfigured,
  missingWelcomeEmailConfig,
  sendWelcomeEmailOnce,
} from "@/lib/email/welcomeEmail";
import {
  LOGTO_SIGNATURE_HEADER,
  getCreatedUser,
  logtoWebhookSigningKey,
  parseLogtoWebhookPayload,
  signingKeyFingerprint,
  verifyLogtoWebhookSignature,
  type LogtoWebhookPayload,
} from "@/lib/logto/webhooks";
import { NextResponse } from "next/server";

// Raw body bytes are needed to verify the signature.
export const runtime = "nodejs";

/**
 * Logto's tenant-wide webhook (Logto Console -> Webhooks), as opposed to the
 * per-app back-channel logout one level up at /api/webhooks/logto. Because the
 * tenant is shared by every platform, this is where per-ACCOUNT side effects
 * go: a signup on any Light Rider site lands here.
 *
 * Today that is one thing — the welcome email (see lib/email/welcomeEmail.ts).
 * New per-account reactions are added to EVENT_HANDLERS, not as new endpoints:
 * one endpoint means one signing key and one delivery log to watch in Logto.
 *
 * Setup: Logto Console -> Webhooks -> Create. Endpoint
 * `https://quantum.lightriderinc.com/api/webhooks/logto/events` (production;
 * see PRODUCTION_ORIGIN in lib/billing/invites.ts), event `User.Created`.
 * Copy the webhook's signing key into LOGTO_WEBHOOK_SIGNING_KEY.
 *
 * Status codes are what Logto acts on: any non-2xx is retried (and shows as
 * failed in the webhook's delivery log, where it can be redelivered by hand),
 * so 5xx is reserved for "try again later" and every deliberate skip is a 2xx.
 */

type EventHandler = (payload: LogtoWebhookPayload) => Promise<NextResponse>;

const EVENT_HANDLERS: Record<string, EventHandler> = {
  "User.Created": handleUserCreated,
  PostRegister: handleUserCreated,
};

export async function POST(request: Request) {
  const signingKey = logtoWebhookSigningKey();
  if (!signingKey) {
    console.error("[logto-events] LOGTO_WEBHOOK_SIGNING_KEY is not configured; rejecting delivery.");
    return json({ error: "Webhook is not configured." }, 503);
  }

  const rawBody = new Uint8Array(await request.arrayBuffer());
  const signature = request.headers.get(LOGTO_SIGNATURE_HEADER);
  if (!verifyLogtoWebhookSignature(rawBody, signature, signingKey)) {
    // The fingerprint identifies which key this deployment loaded, so a
    // mismatch with the key shown in Logto can be confirmed from the logs.
    console.error(
      `[logto-events] signature verification failed (loaded key ${signingKeyFingerprint(signingKey)}; signature header ${signature ? "present" : "missing"}).`,
    );
    return json({ error: "Invalid signature." }, 401);
  }

  const payload = parseLogtoWebhookPayload(new TextDecoder().decode(rawBody));
  if (!payload) {
    return json({ error: "Body is not a Logto event." }, 400);
  }

  const handler = EVENT_HANDLERS[payload.event];
  if (!handler) {
    // Subscribed to more than this app handles. Ack so Logto doesn't retry.
    return json({ received: true, ignored: payload.event });
  }

  return handler(payload);
}

async function handleUserCreated(payload: LogtoWebhookPayload): Promise<NextResponse> {
  const user = getCreatedUser(payload);
  if (!user) {
    console.warn(
      `[logto-events] ${payload.event} without a user id (delivery ${payload.deliveryId ?? "?"}); skipped.`,
    );
    return json({ received: true, skipped: "no_user" });
  }

  if (!user.primaryEmail) {
    // Username- or phone-only signups. Nothing to send to; not an error.
    console.warn(`[logto-events] new user ${user.id} has no primary email; welcome email skipped.`);
    return json({ received: true, skipped: "no_email" });
  }

  if (!isWelcomeEmailConfigured()) {
    // 503 rather than a silent 200: the delivery stays visible as failed in
    // Logto, so once the config is fixed it can be redelivered from there.
    console.error(
      `[logto-events] welcome email not configured (missing ${missingWelcomeEmailConfig().join(", ")}); user ${user.id} not welcomed.`,
    );
    return json({ error: "Welcome email is not configured." }, 503);
  }

  try {
    const result = await sendWelcomeEmailOnce({
      logtoUserId: user.id,
      email: user.primaryEmail,
    });
    return json({ received: true, welcomeEmail: result.status });
  } catch (err) {
    console.error(`[logto-events] welcome email to user ${user.id} failed:`, err);
    return json({ error: "Welcome email failed." }, 502);
  }
}

function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
