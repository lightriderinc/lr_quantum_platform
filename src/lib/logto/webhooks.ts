import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Logto webhooks (Logto Console -> Webhooks) — the tenant-wide event feed.
 *
 * NOT the same thing as back-channel logout (lib/logto/backchannel-logout.ts).
 * That is an OIDC mechanism configured per application, delivered as a
 * form-encoded `logout_token` JWT. These are Logto's own webhooks, configured
 * once per TENANT, delivered as signed JSON.
 *
 * Tenant-wide is the point: every Light Rider platform shares one Logto
 * tenant, so a signup on Cloud, PQC or any future platform raises the same
 * events here. Anything that must happen once per account, whichever site the
 * person signed up on, belongs behind this feed rather than in any one app's
 * /callback, which only sees sign-ins to that one app.
 *
 * Docs: https://docs.logto.io/developers/webhooks/webhooks-request
 */

/** Header carrying the hex HMAC-SHA256 of the raw request body. */
export const LOGTO_SIGNATURE_HEADER = "logto-signature-sha-256";

/**
 * The webhook's signing key, or null when not configured. Trimmed, because a
 * key pasted into a dashboard easily picks up an invisible trailing space or
 * newline, and one stray character makes every signature check fail. Same
 * placeholder guard as isEmailConfigured(): a literal "[SENSITIVE]" is a
 * configured-looking value that cannot work.
 */
export function logtoWebhookSigningKey(): string | null {
  const key = process.env.LOGTO_WEBHOOK_SIGNING_KEY?.trim();
  return key && key !== "[SENSITIVE]" ? key : null;
}

/**
 * A short, non-reversible fingerprint of a signing key (first 8 hex chars of
 * its SHA-256, plus its length), for logs. Lets someone confirm which key a
 * deployment actually loaded — by computing the same fingerprint from the key
 * shown in Logto — without the key itself ever being logged.
 */
export function signingKeyFingerprint(key: string): string {
  const digest = createHash("sha256").update(key).digest("hex");
  return `sha256:${digest.slice(0, 8)} length:${key.length}`;
}

/**
 * Verifies `logto-signature-sha-256`: the lowercase hex HMAC-SHA256 of the
 * exact raw body bytes, keyed with the webhook's signing key. Must be given
 * the bytes as received — re-serialising parsed JSON changes them.
 * Constant-time comparison, so the check leaks nothing about the expected value.
 */
export function verifyLogtoWebhookSignature(
  rawBody: Uint8Array,
  signature: string | null,
  signingKey: string,
): boolean {
  const provided = signature?.trim() ?? "";
  if (!/^[0-9a-f]{64}$/i.test(provided)) {
    return false;
  }
  const expected = createHmac("sha256", signingKey).update(rawBody).digest();
  return timingSafeEqual(Buffer.from(provided, "hex"), expected);
}

/** The user object Logto embeds in user-flow and User.* events. */
export type LogtoUserEntity = {
  id: string;
  username?: string | null;
  primaryEmail?: string | null;
  name?: string | null;
  applicationId?: string | null;
};

/**
 * The fields of a webhook body this app reads. Logto sends more; only what is
 * used is typed, so an unexpected shape fails loudly at the narrowing below
 * rather than being trusted because a type said so.
 */
export type LogtoWebhookPayload = {
  hookId?: string;
  /** Stable across Logto's retries and manual redeliveries of one delivery. */
  deliveryId?: string;
  event: string;
  createdAt?: string;
  /** User-flow events (PostRegister, PostSignIn, …). */
  user?: LogtoUserEntity;
  userId?: string;
  /** Data-mutation events (User.Created, …): the affected entity. */
  data?: unknown;
  /** Present when the event came from a sign-in experience. */
  applicationId?: string;
};

/** Parses a webhook body, or returns null when it is not an event at all. */
export function parseLogtoWebhookPayload(body: string): LogtoWebhookPayload | null {
  try {
    const parsed: unknown = JSON.parse(body);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as { event?: unknown }).event === "string"
    ) {
      return parsed as LogtoWebhookPayload;
    }
  } catch {
    // fall through
  }
  return null;
}

/**
 * Both events that announce a new account. They overlap on purpose:
 *   - User.Created fires for EVERY new account — self-service sign-up and
 *     accounts created through the Management API / Console alike.
 *   - PostRegister fires only for self-service sign-up, but carries the
 *     application the person signed up through.
 * Handlers must therefore be idempotent per user id, never per delivery: a
 * webhook subscribed to both receives two deliveries for one signup.
 */
export const USER_CREATION_EVENTS = ["User.Created", "PostRegister"] as const;

export type CreatedUser = {
  id: string;
  primaryEmail: string | null;
  name: string | null;
  /** The Logto application the user signed up through, when known. */
  applicationId: string | null;
};

/**
 * The new account a user-creation event is about, or null for any other
 * event or a body missing the user's id.
 */
export function getCreatedUser(payload: LogtoWebhookPayload): CreatedUser | null {
  let entity: Partial<LogtoUserEntity> | undefined;
  if (payload.event === "User.Created") {
    entity = (payload.data ?? undefined) as Partial<LogtoUserEntity> | undefined;
  } else if (payload.event === "PostRegister") {
    entity = payload.user ?? (payload.userId ? { id: payload.userId } : undefined);
  } else {
    return null;
  }

  if (!entity || typeof entity.id !== "string" || !entity.id) {
    return null;
  }

  const email = typeof entity.primaryEmail === "string" ? entity.primaryEmail.trim() : "";
  return {
    id: entity.id,
    primaryEmail: email.includes("@") ? email : null,
    name: typeof entity.name === "string" && entity.name.trim() ? entity.name.trim() : null,
    applicationId: payload.applicationId ?? entity.applicationId ?? null,
  };
}
