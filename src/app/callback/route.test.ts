import { LogtoClientError, LogtoError, LogtoRequestError } from "@logto/node";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { redirect } from "next/navigation";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Offline: the Logto SDK, cookies and invite linking are stubbed.

const state = vi.hoisted(() => ({
  signIn: (async () => {}) as () => Promise<void>,
  signInCalls: 0,
  isAuthenticated: false,
  contextThrows: false,
  linked: 0,
}));

vi.mock("@/app/logto", () => ({
  logtoConfig: { appId: "app", baseUrl: "http://localhost:3001", cookieSecure: false },
}));
vi.mock("@logto/next/server-actions", () => ({
  handleSignIn: async () => {
    state.signInCalls += 1;
    await state.signIn();
  },
  getLogtoContext: async () => {
    if (state.contextThrows) throw new Error("userinfo failed");
    return { isAuthenticated: state.isAuthenticated, claims: state.isAuthenticated ? { sub: "user_1" } : undefined };
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));
vi.mock("@/lib/billing/acceptInvite", () => ({
  linkInviteOnSignIn: async () => {
    state.linked += 1;
  },
}));

const { GET, HEAD } = await import("./route");

const callback = (query = "code=abc&state=xyz") => new NextRequest(`http://localhost:3001/callback?${query}`);

/** Where a response, or a thrown Next redirect, sends the browser. */
async function landing(run: () => Promise<Response>): Promise<{ location: string; status: number }> {
  try {
    const res = await run();
    return { location: res.headers.get("location") ?? "", status: res.status };
  } catch (err) {
    if (!isRedirectError(err)) throw err;
    return { location: err.digest.split(";")[2], status: Number(err.digest.split(";")[3]) };
  }
}

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  Object.assign(state, { signIn: async () => {}, signInCalls: 0, isAuthenticated: false, contextThrows: false, linked: 0 });
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("/callback: failed sign-ins never 500", () => {
  const cases: [string, () => Error][] = [
    ["callback_uri_verification.state_mismatched", () => new LogtoError("callback_uri_verification.state_mismatched")],
    ["sign_in_session.not_found", () => new LogtoClientError("sign_in_session.not_found")],
    ["oidc.invalid_grant", () => new LogtoRequestError("oidc.invalid_grant", "Grant request is invalid.")],
  ];

  for (const [code, make] of cases) {
    test(`${code}: warns with the code and goes home, signed out`, async () => {
      state.signIn = async () => {
        throw make();
      };
      const r = await landing(() => GET(callback()));
      expect(r.location).toBe("http://localhost:3001/");
      expect(r.status).toBeLessThan(400);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(code));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("signed out"));
      // No new sign-in was started and nothing was linked.
      expect(state.signInCalls).toBe(1);
      expect(state.linked).toBe(0);
    });
  }

  test("a surviving session: home, still signed in", async () => {
    state.isAuthenticated = true;
    state.signIn = async () => {
      throw new LogtoError("callback_uri_verification.state_mismatched");
    };
    const r = await landing(() => GET(callback()));
    expect(r.location).toBe("http://localhost:3001/");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("with the existing session"));
  });

  test("an unreadable session counts as signed out", async () => {
    state.contextThrows = true;
    state.signIn = async () => {
      throw new LogtoClientError("sign_in_session.not_found");
    };
    const r = await landing(() => GET(callback()));
    expect(r.location).toBe("http://localhost:3001/");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("signed out"));
  });

  test("any other error: logged, home", async () => {
    state.signIn = async () => {
      throw new TypeError("boom");
    };
    const r = await landing(() => GET(callback()));
    expect(r.location).toBe("http://localhost:3001/");
    expect(r.status).toBeLessThan(400);
    expect(error).toHaveBeenCalled();
  });
});

describe("/callback: unchanged paths", () => {
  test("success still follows the SDK's redirect, after invite linking", async () => {
    state.isAuthenticated = true;
    state.signIn = async () => redirect("http://localhost:3001/composer");
    const r = await landing(() => GET(callback()));
    expect(r.location).toBe("http://localhost:3001/composer");
    expect(state.linked).toBe(1);
  });

  test("consent_required still retries through the silent check", async () => {
    const r = await landing(() => GET(callback("error=consent_required")));
    expect(r.location).toMatch(/^http:\/\/localhost:3001\/api\/auth\/silent-check\?/);
    expect(state.signInCalls).toBe(0);
  });
});

describe("/callback: HEAD", () => {
  test("plain redirect home without touching the sign-in", async () => {
    const r = await landing(() => HEAD(callback()));
    expect(r.location).toBe("http://localhost:3001/");
    expect(state.signInCalls).toBe(0);
  });
});
