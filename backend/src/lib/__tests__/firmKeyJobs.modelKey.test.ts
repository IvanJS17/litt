// A job counts against the member's monthly limit exactly when the call for
// its model sends the firm's key. The decision and the call read the same
// resolution, for every kind of provider and every way a declared model can
// name its key.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { modelRunsOnFirmKey } from "../firmKeyJobs";
import type { UserApiKeys } from "../llm";
import { apiKeyForConfiguredModel, getConfiguredModel, resetModelRegistryCache } from "../llm/registry";

const FIRM = "firm-secret";
const ENV_VAR = "FIRM_KEY_TABLE_FALLBACK";
const saved = process.env.MIKE_MODEL_CONFIG_JSON;

function declare(fields: Record<string, unknown>) {
    process.env.MIKE_MODEL_CONFIG_JSON = JSON.stringify({
        models: [
            { id: "table/model", provider: "openai-compatible", location: "cloud", baseUrl: "https://api.example.com/v1", ...fields },
        ],
    });
    resetModelRegistryCache();
}

beforeEach(() => {
    process.env[ENV_VAR] = "deployment-fallback";
});
afterEach(() => {
    if (saved === undefined) delete process.env.MIKE_MODEL_CONFIG_JSON;
    else process.env.MIKE_MODEL_CONFIG_JSON = saved;
    delete process.env[ENV_VAR];
    resetModelRegistryCache();
});

const bagFor = (slot: string, source: "org" | "user" | "env" | "empty"): UserApiKeys =>
    (source === "empty"
        ? { keySources: {} }
        : { [slot]: source === "org" ? FIRM : `${source}-secret`, keySources: { [slot]: source } }) as unknown as UserApiKeys;

describe("a tabular run is reserved exactly when the call sends the firm's key", () => {
    it("a declared model with both a saved-key provider and an environment key", () => {
        declare({ apiKeyProvider: "openai", apiKeyEnv: ENV_VAR });
        const bag = bagFor("openai", "org");
        expect(apiKeyForConfiguredModel(getConfiguredModel("table/model")!, bag)).toBe(FIRM);
        expect(modelRunsOnFirmKey("table/model", bag)).toBe(true);
    });

    const apiKeyFields = [undefined, "literal-key"];
    const providerFields = [undefined, "openai", "mistral"];
    const envFields = [undefined, ENV_VAR, "FIRM_KEY_TABLE_UNSET"];
    const sources = ["org", "user", "env", "empty"] as const;

    for (const apiKey of apiKeyFields) {
        for (const apiKeyProvider of providerFields) {
            for (const apiKeyEnv of envFields) {
                for (const source of sources) {
                    const name = `apiKey=${apiKey ?? "-"} provider=${apiKeyProvider ?? "-"} env=${apiKeyEnv ?? "-"} bag=${source}`;
                    it(`declared model ${name}`, () => {
                        declare({ apiKey, apiKeyProvider, apiKeyEnv });
                        const bag = bagFor(apiKeyProvider ?? "openai", source);
                        const sent = apiKeyForConfiguredModel(getConfiguredModel("table/model")!, bag);
                        expect(modelRunsOnFirmKey("table/model", bag)).toBe(sent === FIRM);
                    });
                }
            }
        }
    }

    const builtIn: Array<[string, string]> = [
        ["claude-sonnet-5-5", "claude"],
        ["gemini-3.8-flash", "gemini"],
        ["gpt-6.1-sol", "openai"],
        ["mistral-medium-3-5", "mistral"],
        ["xai/grok-4", "xai"],
        ["openrouter/vendor/model", "openrouter"],
        ["vercel/vendor/model", "vercel"],
        ["opencode-go/model", "opencode-go"],
        ["bedrock/anthropic.claude-sonnet", "bedrock"],
        ["azure/deployment", "azure"],
        ["azure-foundry/model", "azure-foundry"],
        ["vertex/gemini-3.8-flash", "vertex"],
        ["custom/model", "custom"],
        ["deepseek/deepseek-chat", "deepseek"],
    ];
    for (const [model, slot] of builtIn) {
        for (const source of sources) {
            it(`${model} with the ${slot} slot ${source === "empty" ? "empty" : `from ${source}`}`, () => {
                expect(modelRunsOnFirmKey(model, bagFor(slot, source))).toBe(source === "org");
            });
        }
    }

    it("a local model never runs on the firm's key", () => {
        expect(modelRunsOnFirmKey("ollama/qwen", bagFor("claude", "org"))).toBe(false);
    });

    it("an unknown model id is not the firm's", () => {
        expect(modelRunsOnFirmKey("no-such-model", bagFor("claude", "org"))).toBe(false);
    });
});
