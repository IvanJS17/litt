// A cookie session is client-written JSON and can pair one account's access
// token with another account's refresh token. requireAuth must take the user
// and the token it forwards to the second-factor checks from one read of that
// session, and a /auth handler acting through the request's cookie client
// must not refresh into a different account than the one requireAuth
// verified. Real requireAuth and @supabase/ssr against a stand-in GoTrue and
// PostgREST; the stand-in moves the clock forward while the first user lookup
// is in flight, which stands in for request latency near the refresh margin.
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import rateLimit from "express-rate-limit";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/log", () => ({ devLog: vi.fn(), isDev: false }));
import { LEGAL_VERSION as TERMS_VERSION } from "../../modules/user/user.service";

const realNow = Date.now.bind(Date);
let clockSkewMs = 0;

function part(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}
function jwt(sub: string): string {
  const exp = Math.floor(realNow() / 1000) + 3600;
  return `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub, exp, aal: "aal1", aud: "authenticated", role: "authenticated", session_id: `${sub}-session` })}.c2lnbmF0dXJl`;
}
function subjectOf(token: string): string {
  return (JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as { sub: string }).sub;
}
function authUser(id: string, factors: object[]) {
  return {
    id, aud: "authenticated", role: "authenticated", email: `${id}@example.test`,
    email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: {}, user_metadata: {},
    created_at: "2026-01-01T00:00:00Z", factors,
  };
}
const users: Record<string, ReturnType<typeof authUser>> = {
  member: authUser("member", [{ id: "member-totp", factor_type: "totp", status: "verified" }]),
  colleague: authUser("colleague", []),
};

let memberLoginMfa = true;
let advanceClockOnFirstLookup = false;
let truncatedRefreshes = 0;
let userlessRefreshes = 0;
const gotrueLog: string[] = [];
const standIn = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => { body += chunk; });
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.url?.startsWith("/auth/v1/token")) {
      const { refresh_token: refreshToken } = JSON.parse(body) as { refresh_token: string };
      gotrueLog.push(`refresh ${refreshToken}`);
      if (userlessRefreshes > 0) {
        userlessRefreshes -= 1;
        const exp = Math.floor(Date.now() / 1000) + 3600;
        res.end(JSON.stringify({ access_token: jwt("member"), refresh_token: "member-refresh-2", expires_in: 3600, expires_at: exp, token_type: "bearer" }));
        return;
      }
      if (truncatedRefreshes > 0) {
        truncatedRefreshes -= 1;
        res.end('{"access_token":');
        return;
      }
      const owner = refreshToken.replace(/-refresh$/, "");
      const exp = Math.floor(Date.now() / 1000) + 3600;
      res.end(JSON.stringify({ access_token: jwt(owner), refresh_token: `${owner}-refresh-2`, expires_in: 3600, expires_at: exp, token_type: "bearer", user: users[owner] }));
      return;
    }
    if (req.url?.startsWith("/auth/v1/user")) {
      const sub = subjectOf((req.headers.authorization ?? "").slice("Bearer ".length));
      if (req.method === "PUT") {
        gotrueLog.push(`update ${sub} ${["email", "password"].filter((field) => field in (JSON.parse(body) as object)).join(",")}`);
        res.end(JSON.stringify(users[sub]));
        return;
      }
      gotrueLog.push(`user ${sub}`);
      if (advanceClockOnFirstLookup) {
        advanceClockOnFirstLookup = false;
        clockSkewMs += 5_000;
      }
      res.end(JSON.stringify(users[sub]));
      return;
    }
    // PostgREST: every profile has accepted the current Terms; only the
    // member's carries a login MFA preference.
    if (req.url?.startsWith("/rest/v1/user_profiles")) {
      const row = req.url.includes("mfa_on_login")
        ? { mfa_on_login: req.url.includes("user_id=eq.member") && memberLoginMfa }
        : { terms_accepted_version: TERMS_VERSION };
      res.end(JSON.stringify(String(req.headers.accept).includes("pgrst.object") ? row : [row]));
      return;
    }
    res.end("[]");
  });
});

/** One account's aal1 access token with another's refresh token, 92 s from expiry. */
function mixedCookie(accessOwner = "member", refreshOwner = "colleague"): string {
  const session = {
    access_token: jwt(accessOwner), refresh_token: `${refreshOwner}-refresh`, token_type: "bearer",
    expires_in: 3600, expires_at: (Date.now() + 92_000) / 1000, user: users[accessOwner],
  };
  return `mike-session=base64-${part(session)}`;
}

let app: express.Express;
beforeAll(async () => {
  await new Promise<void>((resolve) => standIn.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("SUPABASE_URL", `http://127.0.0.1:${(standIn.address() as AddressInfo).port}`);
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "publishable-test-key");
  vi.stubEnv("SUPABASE_SECRET_KEY", "secret-test-key");
  vi.stubEnv("NODE_ENV", "development");
  vi.resetModules();
  const { requireAuth, requireMfaIfEnrolled } = await import("../../middleware/auth.js");
  app = express();
  // The stack as in production: the lane in front of the routes. Its ceiling is
  // far above this test's requests, so it never fires.
  app.use(rateLimit({ windowMs: 60_000, max: 10_000, validate: false }));
  const identity = (_req: express.Request, res: express.Response) => {
    res.json({ userId: res.locals.userId, tokenSubject: subjectOf(res.locals.token as string) });
  };
  app.get("/projects", requireAuth, identity);
  app.get("/step-up", requireAuth, requireMfaIfEnrolled, identity);
  const { authRouter } = await import("../../modules/auth/auth.routes.js");
  app.use("/auth", express.json(), authRouter);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolve) => standIn.close(() => resolve()));
});
beforeEach(() => {
  clockSkewMs = 0;
  gotrueLog.length = 0;
  memberLoginMfa = true;
  advanceClockOnFirstLookup = true;
  truncatedRefreshes = 0;
  userlessRefreshes = 0;
  vi.spyOn(Date, "now").mockImplementation(() => realNow() + clockSkewMs);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("a cookie session that pairs two accounts' tokens", () => {
  it("still asks for the second factor of the account whose token it holds", async () => {
    const res = await request(app).get("/projects").set("Cookie", mixedCookie());

    expect({ status: res.status, body: res.body }).toEqual({
      status: 403,
      body: { code: "mfa_verification_required", detail: "MFA verification required" },
    });
    expect(gotrueLog).not.toContain("refresh colleague-refresh");
  });
});

describe("an /auth handler acting through the cookie client", () => {
  it("changes only the email of the account requireAuth verified", async () => {
    const res = await request(app)
      .patch("/auth/email")
      .set("Cookie", mixedCookie("colleague", "member"))
      .set("Origin", "http://localhost:3000")
      .send({ email: "new-address@example.test" });

    // The colleague account's session is refused; auth-js keeps the verified one.
    expect(gotrueLog).toEqual(["user colleague", "refresh member-refresh", "update colleague email"]);
    expect(res.status).toBe(200);
    // The mixed cookie is cleared, and the update's own session write does
    // not put the refused refresh token back.
    const written = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
    expect(written.length).toBeGreaterThan(0);
    for (const cookie of written) expect(cookie).toMatch(/^mike-session[^=]*=;.*Max-Age=0/);
  });
});
