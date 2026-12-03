import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
  sent: [] as { to: string; subject: string; textBody: string }[],
  configured: true,
  fail: false,
  claims: { email: "me@lr.test", sub: "u1" } as { email?: string; sub?: string } | undefined,
  signedIn: true,
}));

vi.mock("@/app/logto", () => ({ logtoConfig: {} }));
vi.mock("@logto/next/server-actions", () => ({
  getLogtoContext: async () => ({ isAuthenticated: state.signedIn, claims: state.signedIn ? state.claims : undefined }),
}));
vi.mock("@/lib/email/postmark", () => ({
  isEmailConfigured: () => state.configured,
  sendEmail: async (m: { to: string; subject: string; textBody: string }) => {
    if (state.fail) throw new Error("postmark down");
    state.sent.push(m);
  },
}));

const { POST } = await import("./route");
const { FEEDBACK_MAX_LENGTH } = await import("@/lib/feedback");

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/feedback", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  Object.assign(state, { sent: [], configured: true, fail: false, claims: { email: "me@lr.test", sub: "u1" }, signedIn: true });
  vi.stubEnv("FEEDBACK_EMAIL_TO", "feedback@example.test");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/feedback", () => {
  test("signed out: 401, nothing sent", async () => {
    state.signedIn = false;
    const res = await post({ message: "Hi", email: "a@b.co" });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Log in to send feedback." });
    expect(state.sent).toHaveLength(0);
  });

  test("sends the message to the feedback inbox, with the given reply address", async () => {
    const res = await post({ message: "  Love the Q-sphere  ", email: "a@b.co", page: "/composer" });
    expect(res.status).toBe(200);
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0].to).toBe("feedback@example.test");
    expect(state.sent[0].subject).toContain("a@b.co");
    expect(state.sent[0].textBody).toMatch(/^Love the Q-sphere\n/);
    expect(state.sent[0].textBody).toContain("Page: /composer");
  });

  test("no email given: replies go to the account email", async () => {
    await post({ message: "Hi" });
    expect(state.sent[0].textBody).toContain("Reply to: me@lr.test");
  });

  test("rejects an empty message, a bad email, or one too long; sends nothing", async () => {
    expect((await post({ message: "   " })).status).toBe(400);
    expect((await post({ message: "x", email: "nope" })).status).toBe(400);
    expect((await post({ message: "x".repeat(FEEDBACK_MAX_LENGTH + 1) })).status).toBe(400);
    expect(state.sent).toHaveLength(0);
  });

  test("not configured or Postmark failing: a plain error, never a crash", async () => {
    vi.stubEnv("FEEDBACK_EMAIL_TO", "");
    expect((await post({ message: "x" })).status).toBe(503);
    vi.stubEnv("FEEDBACK_EMAIL_TO", "feedback@example.test");
    state.configured = false;
    expect((await post({ message: "x" })).status).toBe(503);
    state.configured = true;
    state.fail = true;
    expect((await post({ message: "x" })).status).toBe(502);
  });
});
