import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { authClient } = vi.hoisted(() => {
  process.env.TRUST_PROXY_HOPS = "1";
  process.env.FRONTEND_URL = "https://app.example.test";
  return {
    authClient: {
      auth: { mfa: { verify: vi.fn(), challengeAndVerify: vi.fn() } },
    },
  };
});

vi.mock("../../middleware/auth", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  requireAuth: (
    req: { header(name: string): string | undefined },
    res: { locals: Record<string, unknown> },
    next: () => void,
  ) => {
    res.locals.userId = req.header("x-test-user");
    res.locals.authClient = authClient;
    res.locals.authSource = "cookie";
    next();
  },
}));

import { app } from "../../app";

const origin = "https://app.example.test";
const factorId = "11111111-1111-4111-8111-111111111111";
const challengeId = "22222222-2222-4222-8222-222222222222";
const wrongCode = {
  data: null,
  error: { status: 422, code: "mfa_verification_failed", message: "Invalid TOTP code entered" },
};
const rightCode = {
  data: { user: { id: "u", email: "u@example.test" } },
  error: null,
};

// Every call comes from a different address, so only a count per person can
// stop the run.
let address = 0;
function verify(path: string, userId: string, code = "000000") {
  address += 1;
  return request(app)
    .post(path)
    .set("Origin", origin)
    .set("X-Forwarded-For", `198.51.100.${address % 250}`)
    .set("x-test-user", userId)
    .send({ factorId, challengeId, code });
}

describe.each(["/auth/mfa/verify", "/auth/mfa/challenge-and-verify"])(
  "%s per-person failure budget",
  (path) => {
    const method = path.endsWith("challenge-and-verify") ? "challengeAndVerify" : "verify";
    beforeEach(() => {
      authClient.auth.mfa[method].mockReset();
    });

    it("refuses one person's wrong codes sent from many addresses once the budget is spent", async () => {
      authClient.auth.mfa[method].mockResolvedValue(wrongCode);
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 14; attempt += 1) {
        statuses.push((await verify(path, `member-${method}`)).status);
      }

      expect(statuses).toEqual([
        ...Array<number>(10).fill(422),
        ...Array<number>(4).fill(429),
      ]);
      expect(authClient.auth.mfa[method]).toHaveBeenCalledTimes(10);
      // Another person is not affected.
      authClient.auth.mfa[method].mockResolvedValue(rightCode);
      expect((await verify(path, `colleague-${method}`, "123456")).status).toBe(200);
    });

    it("does not spend the budget on an identity-service outage", async () => {
      const user = `outage-${method}`;
      authClient.auth.mfa[method].mockResolvedValue({
        data: null,
        error: { status: 503, name: "AuthRetryableFetchError", message: "upstream unavailable" },
      });
      for (let attempt = 0; attempt < 12; attempt += 1) {
        expect((await verify(path, user)).status).toBeGreaterThanOrEqual(500);
      }
      authClient.auth.mfa[method].mockResolvedValue(rightCode);
      expect((await verify(path, user, "123456")).status).toBe(200);
    });
  },
);
