import { db } from "@/lib/billing/db";
import {
  isEmailConfigured,
  sendTemplateEmail,
  type TemplateRef,
} from "@/lib/email/postmark";
import { Prisma } from "@prisma/client";

/**
 * The welcome email every new Light Rider account receives — once — whichever
 * platform the person signed up on.
 *
 * WHY HERE, AND ONLY HERE. Every platform shares one Logto tenant, so a signup
 * anywhere raises the same Logto `User.Created` event, which reaches
 * POST /api/webhooks/logto/events in this app. Sending from that one place is
 * what makes "every signup, every site, exactly once" true without each
 * platform growing its own copy. PQC and future platforms need no code for
 * this. Do not add a second sender in another app's /callback: it would only
 * see sign-ins to that app, and would double-send to anyone who signs up on
 * one platform and later visits another.
 *
 * CONTENT LIVES IN POSTMARK. The copy and layout are the "New user welcome"
 * template in Postmark, so wording changes need no deploy. This module only
 * supplies the template's variables and guarantees once-per-user delivery.
 *
 * ONCE PER USER. Logto delivers webhooks at least once, and a webhook
 * subscribed to both User.Created and PostRegister gets two deliveries per
 * signup. The WelcomeEmail row (prisma/schema.prisma) is claimed BEFORE
 * sending, keyed on the Logto user id, so only one delivery ever sends.
 */

/**
 * The template's URL variables (every variable except current_year).
 * Production URLs on purpose, in every environment: the welcome email is a
 * real email to a real person, and a Preview deployment's links would be dead
 * to them.
 */
export const WELCOME_EMAIL_URLS = {
  logo_url:
    "https://cdn.prod.website-files.com/6925d25d1f0b6b611be71b51/6b0091c2efacbbe2abc9e58b_lightrider-cloud-logo-black.png",
  cloud_url: "https://cloud.lightriderinc.com",
  quantum_url: "https://quantum.lightriderinc.com",
  quantum_backends_url: "https://quantum.lightriderinc.com/backends",
  quantum_composer_url: "https://quantum.lightriderinc.com/composer",
  entropy_url: "https://entropy.lightriderinc.com",
  entropy_get_url: "https://entropy.lightriderinc.com/entropy",
  entropy_developers_url: "https://entropy.lightriderinc.com/developers",
  pqc_url: "https://pqc.lightriderinc.com",
  pqc_qsearch_url: "https://pqc.lightriderinc.com/qsearch",
  pqc_applications_url: "https://pqc.lightriderinc.com/applications",
  purchase_credits_url:
    "https://cloud.lightriderinc.com/settings/manage-credits/purchase",
  rewards_url: "https://cloud.lightriderinc.com/settings/rewards",
  account_url: "https://cloud.lightriderinc.com/settings/account",
  docs_url: "https://docs.lightriderinc.com/",
  contact_url: "https://www.lightriderinc.com/contact",
  terms_url: "https://cloud.lightriderinc.com/legal/terms",
  privacy_url: "https://cloud.lightriderinc.com/legal/privacy",
} as const;

export type WelcomeTemplateModel = Record<keyof typeof WELCOME_EMAIL_URLS, string> & {
  current_year: string;
};

/**
 * The "New user welcome" template in Postmark. Template IDs belong to one
 * Postmark server, so this is only valid with that server's
 * POSTMARK_SERVER_TOKEN; a send through any other server fails with a 422.
 */
export const WELCOME_EMAIL_TEMPLATE: TemplateRef = { id: 48752136 };

/** Postmark tag, so welcome emails can be filtered in Postmark's Activity and stats. */
export const WELCOME_EMAIL_TAG = "welcome";

/**
 * How long a claimed-but-unsent row blocks other deliveries. Long enough that
 * a send in flight is never duplicated; short enough that a crashed attempt
 * (function timeout between claim and send) is retried by Logto's next
 * delivery rather than leaving the user permanently un-welcomed.
 */
export const STALE_CLAIM_MS = 5 * 60 * 1000;

/**
 * Everything a welcome send needs, named per missing piece so a misconfigured
 * deployment says exactly what to set instead of failing inside Postmark.
 */
export function missingWelcomeEmailConfig(): string[] {
  const missing: string[] = [];
  if (!isEmailConfigured()) missing.push("POSTMARK_SERVER_TOKEN / POSTMARK_FROM_EMAIL");
  return missing;
}

export function isWelcomeEmailConfigured(): boolean {
  return missingWelcomeEmailConfig().length === 0;
}

/**
 * The template's variables. `current_year` is computed per send: a hardcoded
 * year in the footer goes stale on 1 January with nobody noticing.
 */
export function buildWelcomeTemplateModel(now: Date = new Date()): WelcomeTemplateModel {
  return {
    ...WELCOME_EMAIL_URLS,
    current_year: String(now.getUTCFullYear()),
  };
}

export type WelcomeEmailResult =
  | { status: "sent"; messageId: string | null }
  /** A previous delivery already sent it. Nothing to do. */
  | { status: "already_sent" }
  /** Another delivery holds a fresh claim and is sending right now. */
  | { status: "in_progress" };

/**
 * Sends the welcome email to one user unless it has already gone (or is going)
 * out. Throws when the send itself fails, after releasing the claim, so the
 * caller can answer Logto with a 5xx and the retry gets a clean attempt.
 *
 * Callers must check isWelcomeEmailConfigured() first: a claim taken for a
 * send that could never succeed would only be released again.
 */
export async function sendWelcomeEmailOnce({
  logtoUserId,
  email,
}: {
  logtoUserId: string;
  email: string;
}): Promise<WelcomeEmailResult> {
  const claim = await claimWelcomeEmail(logtoUserId, email);
  if (claim !== "claimed") {
    return { status: claim };
  }

  let messageId: string | null;
  try {
    ({ messageId } = await sendTemplateEmail({
      to: email,
      template: WELCOME_EMAIL_TEMPLATE,
      templateModel: buildWelcomeTemplateModel(),
      tag: WELCOME_EMAIL_TAG,
      metadata: { logto_user_id: logtoUserId },
    }));
  } catch (err) {
    // Release only an unsent claim, so a release can never erase the record
    // of a welcome that did go out.
    await db.welcomeEmail
      .deleteMany({ where: { logtoUserId, sentAt: null } })
      .catch((releaseErr: unknown) => {
        console.error(
          `[welcome-email] could not release claim for ${logtoUserId}; a retry will wait out STALE_CLAIM_MS:`,
          releaseErr,
        );
      });
    throw err;
  }

  // The email has gone. If recording that fails, say so loudly but report
  // success anyway: throwing here would make Logto retry, and after
  // STALE_CLAIM_MS that retry would send a second welcome.
  await db.welcomeEmail
    .update({
      where: { logtoUserId },
      data: { sentAt: new Date(), postmarkMessageId: messageId },
    })
    .catch((recordErr: unknown) => {
      console.error(
        `[welcome-email] SENT to ${logtoUserId} (Postmark ${messageId}) but failed to record it:`,
        recordErr,
      );
    });

  return { status: "sent", messageId };
}

/**
 * Takes ownership of sending this user's welcome. Insert-first, so the unique
 * key on logtoUserId decides between two concurrent deliveries atomically;
 * nothing is read before the insert that a race could invalidate.
 */
async function claimWelcomeEmail(
  logtoUserId: string,
  email: string,
): Promise<"claimed" | "already_sent" | "in_progress"> {
  try {
    await db.welcomeEmail.create({ data: { logtoUserId, email } });
    return "claimed";
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) {
      throw err;
    }
  }

  // A row exists. Retake it only if it was never sent and its claim is stale
  // (the attempt that took it died before sending). Conditional update, so of
  // two deliveries racing to retake it, exactly one wins.
  const now = new Date();
  const retaken = await db.welcomeEmail.updateMany({
    where: {
      logtoUserId,
      sentAt: null,
      claimedAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) },
    },
    data: { claimedAt: now, email },
  });
  if (retaken.count === 1) {
    return "claimed";
  }

  const existing = await db.welcomeEmail.findUnique({ where: { logtoUserId } });
  return existing?.sentAt ? "already_sent" : "in_progress";
}
