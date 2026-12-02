import { logtoConfig } from "@/app/logto";
import { isEmailConfigured, sendEmail } from "@/lib/email/postmark";
import { FEEDBACK_MAX_LENGTH } from "@/lib/feedback";
import { getLogtoContext } from "@logto/next/server-actions";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * POST /api/feedback  { message, email?, page? }
 *
 * "Send feedback" in the composer's toolbar menu. There is no support desk
 * or contact API in this app, so it goes out through the one outbound path
 * it has, Postmark (lib/email/postmark.ts), to FEEDBACK_EMAIL_TO. Signed-in
 * users only (401 otherwise). The reply address is the one given, else the
 * account's.
 */
export async function POST(req: Request) {
  const { isAuthenticated, claims } = await getLogtoContext(logtoConfig).catch(() => ({
    isAuthenticated: false,
    claims: undefined,
  }));
  if (!isAuthenticated) return NextResponse.json({ error: "Log in to send feedback." }, { status: 401 });

  const to = process.env.FEEDBACK_EMAIL_TO?.trim();
  if (!to || to === "[SENSITIVE]" || !to.includes("@") || !isEmailConfigured()) {
    return NextResponse.json({ error: "Feedback can't be sent right now." }, { status: 503 });
  }

  const body = (await req.json().catch(() => null)) as { message?: unknown; email?: unknown; page?: unknown } | null;
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) return NextResponse.json({ error: "Write a message first." }, { status: 400 });
  if (message.length > FEEDBACK_MAX_LENGTH) {
    return NextResponse.json({ error: `Keep it under ${FEEDBACK_MAX_LENGTH.toLocaleString("en-US")} characters.` }, { status: 400 });
  }
  const given = typeof body?.email === "string" ? body.email.trim() : "";
  if (given && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(given)) {
    return NextResponse.json({ error: "That email doesn't look right." }, { status: 400 });
  }
  const page = typeof body?.page === "string" ? body.page.slice(0, 200) : "";

  const account = typeof claims?.email === "string" ? claims.email : null;
  const replyTo = given || account || "not given";

  try {
    await sendEmail({
      to,
      subject: `Composer feedback from ${replyTo}`,
      textBody: [
        message,
        "",
        "---",
        `Reply to: ${replyTo}`,
        `Account: ${account ?? claims?.sub ?? "unknown"}`,
        page ? `Page: ${page}` : null,
      ]
        .filter((l) => l !== null)
        .join("\n"),
    });
  } catch (err) {
    console.error("[feedback] send failed:", err);
    return NextResponse.json({ error: "Feedback can't be sent right now." }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
