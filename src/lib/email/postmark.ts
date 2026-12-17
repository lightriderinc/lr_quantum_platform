/**
 * Minimal Postmark client — the app's only outbound-email path.
 *
 * Raw fetch rather than the `postmark` package: sending a message is one POST
 * with one header, and hand-rolled fetch is what every other outbound
 * integration here already does (see lib/logto/management.ts, the iqm-proxy
 * and qpu-proxy calls). Server-only — POSTMARK_SERVER_TOKEN must never reach
 * a client component.
 *
 * Two ways to send, sharing one request path:
 *   - sendEmail()         — subject and bodies rendered here (the invite email).
 *   - sendTemplateEmail() — a template stored in Postmark, filled from a model
 *                           (the welcome email). Content lives in Postmark, so
 *                           copy changes need no deploy.
 *
 * Both env vars are set manually in Vercel; neither has a sensible default.
 * POSTMARK_FROM_EMAIL in particular must be a verified Sender Signature (or on
 * a verified domain), otherwise Postmark rejects the send with a 422 — a
 * hardcoded address would fail at send time rather than at configuration time.
 */

const POSTMARK_API = "https://api.postmarkapp.com";

/**
 * Whether email can be sent at all. Callers check this BEFORE writing any
 * database rows, so a misconfigured deployment never leaves an invite record
 * behind for a mail that could never go out.
 *
 * Guards against a placeholder value as well as an absent one, the same way
 * isManagementApiConfigured() does: an env file carrying literal "[SENSITIVE]"
 * is a configured-looking value that cannot work.
 */
export function isEmailConfigured(): boolean {
  const token = process.env.POSTMARK_SERVER_TOKEN;
  const from = process.env.POSTMARK_FROM_EMAIL;
  return (
    Boolean(token) &&
    token !== "[SENSITIVE]" &&
    Boolean(from) &&
    from !== "[SENSITIVE]" &&
    from!.includes("@")
  );
}

export type SendEmailInput = {
  to: string;
  subject: string;
  /**
   * Always required, even when htmlBody is supplied. Some clients render the
   * text part by preference, some fall back to it when HTML is blocked, and
   * sending HTML alone hurts deliverability — so this is never optional.
   */
  textBody: string;
  /** Optional HTML part. Postmark sends multipart/alternative when both exist. */
  htmlBody?: string;
};

/**
 * Sends one email. Throws on any non-2xx so callers can distinguish "sent"
 * from "not sent" — an invite whose mail silently failed is worse than a
 * visible error, because the recipient is never coming.
 */
export async function sendEmail({
  to,
  subject,
  textBody,
  htmlBody,
}: SendEmailInput): Promise<void> {
  await postToPostmark("/email", {
    To: to,
    Subject: subject,
    TextBody: textBody,
    ...(htmlBody ? { HtmlBody: htmlBody } : {}),
  });
}

/**
 * A template stored in Postmark, named either by its numeric ID or by its
 * alias. Postmark's API accepts exactly one of the two; the template's display
 * name (e.g. "New user welcome") is NOT accepted by the API.
 */
export type TemplateRef = { id: number } | { alias: string };

export type SendTemplateEmailInput = {
  to: string;
  template: TemplateRef;
  /** Values for the template's {{variables}}. Unused keys are ignored by Postmark. */
  templateModel: Record<string, string>;
  /** Postmark tag, for filtering the Activity feed and stats per email type. */
  tag?: string;
  /** Searchable key/value pairs stored with the message in Postmark (max 10). */
  metadata?: Record<string, string>;
};

/**
 * Sends one email from a Postmark-stored template. Same failure contract as
 * sendEmail(): throws on any non-2xx. Returns Postmark's MessageID so the
 * caller can record exactly which message went out.
 */
export async function sendTemplateEmail({
  to,
  template,
  templateModel,
  tag,
  metadata,
}: SendTemplateEmailInput): Promise<{ messageId: string | null }> {
  const result = await postToPostmark("/email/withTemplate", {
    To: to,
    ...("id" in template
      ? { TemplateId: template.id }
      : { TemplateAlias: template.alias }),
    TemplateModel: templateModel,
    ...(tag ? { Tag: tag } : {}),
    ...(metadata ? { Metadata: metadata } : {}),
  });
  return { messageId: result.MessageID ?? null };
}

/**
 * The single request path for every send: auth header, From address and
 * message stream are set here once, so the two send functions cannot drift
 * apart on any of them.
 */
async function postToPostmark(
  path: string,
  message: Record<string, unknown>,
): Promise<{ MessageID?: string }> {
  const token = process.env.POSTMARK_SERVER_TOKEN;
  const from = process.env.POSTMARK_FROM_EMAIL;

  if (!token || !from) {
    throw new Error(
      "POSTMARK_SERVER_TOKEN / POSTMARK_FROM_EMAIL are not configured.",
    );
  }

  const res = await fetch(`${POSTMARK_API}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Postmark-Server-Token": token,
    },
    body: JSON.stringify({
      From: from,
      ...message,
      MessageStream: "outbound",
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    // The sender is named because a 422 here is almost always an unverified
    // From address (or, for templates, a wrong ID/alias), which is invisible
    // from the response status alone.
    throw new Error(
      `Postmark send failed (${res.status}) ${path} from=${from}: ${detail}`,
    );
  }

  return (await res.json().catch(() => ({}))) as { MessageID?: string };
}
