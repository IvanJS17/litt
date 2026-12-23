import { beforeEach, describe, expect, it, vi } from "vitest";

const keys = vi.hoisted(() => vi.fn());
vi.mock("../../providerCredentials/index", () => ({ getEffectiveApiKeys: keys }));

import { bufferedUsageForTests, setUsageWriterForTests } from "../../llm/usageRecorder";
import { recordLandingAiUsage } from "../usage";

beforeEach(() => setUsageWriterForTests(async () => undefined));

describe("recordLandingAiUsage", () => {
  it("files the credits under the feature and under whose key LandingAI ran on", async () => {
    keys.mockResolvedValue({ landingai: "synthetic", keySources: { landingai: "org" } });
    const call = { userId: "u1", orgId: "o1", surface: "scan_reading" as const, model: "dpt-3-pro-20261111" };
    await recordLandingAiUsage({} as never, { ...call, credits: 1.5 });
    await recordLandingAiUsage({} as never, { ...call, credits: 2 });
    expect(bufferedUsageForTests()).toEqual([
      expect.objectContaining({
        user_id: "u1", org_id: "o1", provider: "landingai", key_source: "org",
        surface: "scan_reading", requests: 2, input_tokens: 0, credits: 3.5,
      }),
    ]);
  });
});
