import { describe, expect, it } from "vitest";
import {
    applyFirmDefaults,
    offeredModelIds,
    parseFirmDefaults,
    toStoredFirmDefaults,
    type FirmModelSearchDefaults,
} from "../firmModelDefaults";
import { ROUTER_SLUGS, type RouterModelSelections } from "../routerModels";
import { DEFAULT_WEB_SEARCH_SETTINGS } from "../webSearch";

const NO_ROUTER_MODELS = Object.fromEntries(
    ROUTER_SLUGS.map((slug) => [slug, [] as string[]]),
) as RouterModelSelections;

// The firm holds a Claude key and an OpenAI key; a member's own Gemini key
// does not count here unless it is in the keys the caller passes.
const FIRM_KEYS = { claude: "sk-firm", openai: "sk-firm", brave: "b-firm" };

const member = (over: Record<string, unknown> = {}) => ({
    title_model: null,
    tabular_model: null,
    memory_curator_model: null,
    web_search: { ...DEFAULT_WEB_SEARCH_SETTINGS, enabled: true },
    ...over,
});
const firm = (over: Partial<FirmModelSearchDefaults> = {}): FirmModelSearchDefaults => ({
    models: {},
    donna_model: null,
    web_search: { enabled: true, backend: null },
    ...over,
});

describe("what the firm sets for its workspace", () => {
    it("keeps a member's own model when the firm offers it", () => {
        const result = applyFirmDefaults(
            member({ tabular_model: "gpt-6.1-sol" }),
            firm({ models: { tabular_model: "claude-sonnet-5-5" } }),
            FIRM_KEYS,
            NO_ROUTER_MODELS,
        );
        expect(result.tabular_model).toBe("gpt-6.1-sol");
    });

    it("gives the firm's default where the member's model is not offered or not chosen", () => {
        const result = applyFirmDefaults(
            member({ tabular_model: "gemini-3.8-flash", memory_curator_model: null }),
            firm({
                models: {
                    tabular_model: "claude-sonnet-5-5",
                    memory_curator_model: "claude-haiku-4-5",
                },
            }),
            FIRM_KEYS,
            NO_ROUTER_MODELS,
        );
        expect(result.tabular_model).toBe("claude-sonnet-5-5");
        expect(result.memory_curator_model).toBe("claude-haiku-4-5");
    });

    it("never hands out a default the firm no longer offers, nor keeps a choice that would stop the work", () => {
        const result = applyFirmDefaults(
            member({ title_model: "gemini-3.5-flash-lite" }),
            firm({ models: { title_model: "mistral-small-2603" } }),
            FIRM_KEYS,
            NO_ROUTER_MODELS,
        );
        expect(result.title_model).toBeNull();
    });

    it("turns web search off for everyone when the firm turns it off, and leaves it to the member otherwise", () => {
        const off = applyFirmDefaults(member(), firm({ web_search: { enabled: false, backend: null } }), FIRM_KEYS, NO_ROUTER_MODELS);
        expect(off.web_search.enabled).toBe(false);
        const on = applyFirmDefaults(member(), firm(), FIRM_KEYS, NO_ROUTER_MODELS);
        expect(on.web_search).toEqual(member().web_search);
        const notAllowedToTurnOn = applyFirmDefaults(
            member({ web_search: DEFAULT_WEB_SEARCH_SETTINGS }),
            firm(),
            FIRM_KEYS,
            NO_ROUTER_MODELS,
        );
        expect(notAllowedToTurnOn.web_search.enabled).toBe(false);
    });

    it("runs every search through the service the firm chose", () => {
        const result = applyFirmDefaults(
            member({ web_search: { ...DEFAULT_WEB_SEARCH_SETTINGS, enabled: true, other: "tavily" } }),
            firm({ web_search: { enabled: true, backend: "brave" } }),
            FIRM_KEYS,
            NO_ROUTER_MODELS,
        );
        expect(result.web_search).toEqual({ enabled: true, claude: "brave", openai: "brave", other: "brave" });
    });

    it("does not turn on a family the member turned off, and the firm's master off still wins", () => {
        const own = { ...DEFAULT_WEB_SEARCH_SETTINGS, enabled: true, claude: "provider", openai: "off", other: "off" } as const;
        const routed = applyFirmDefaults(
            member({ web_search: own }),
            firm({ web_search: { enabled: true, backend: "brave" } }),
            FIRM_KEYS,
            NO_ROUTER_MODELS,
        );
        expect(routed.web_search).toEqual({ enabled: true, claude: "brave", openai: "off", other: "off" });
        const off = applyFirmDefaults(
            member({ web_search: own }),
            firm({ web_search: { enabled: false, backend: "brave" } }),
            FIRM_KEYS,
            NO_ROUTER_MODELS,
        );
        expect(off.web_search.enabled).toBe(false);
    });

    it("ignores a stored subagent model: the firm sets none", () => {
        expect(parseFirmDefaults({ subagent_model: "claude-sonnet-5-5" }).models).toEqual({});
    });

    it("reads what is stored, and nothing else", () => {
        expect(parseFirmDefaults({})).toEqual(firm());
        expect(
            parseFirmDefaults({
                title_model: "claude-haiku-4-5",
                tabular_model: 7,
                web_search: { enabled: false, backend: "nope" },
                extra: true,
            }),
        ).toEqual({ models: { title_model: "claude-haiku-4-5" }, donna_model: null, web_search: { enabled: false, backend: null } });
        expect(parseFirmDefaults(null)).toEqual(firm());
    });

    it("lists the models the firm offers: those its keys run, and its router lists where it holds the key", () => {
        const none = offeredModelIds({ claude: "k" }, NO_ROUTER_MODELS);
        expect(none).toContain("claude-sonnet-5-5");
        expect(none).not.toContain("gpt-6.1-sol");
        const withRouter = offeredModelIds(
            { openrouter: "k" },
            { ...NO_ROUTER_MODELS, openrouter: ["vendor/model-a"] },
        );
        expect(withRouter).toEqual(["openrouter/vendor/model-a"]);
        // A router model outside the firm's list is not offered, key or not.
        expect(offeredModelIds({ openrouter: "k" }, NO_ROUTER_MODELS)).toEqual([]);
    });
});

describe("the firm's Donna model", () => {
    it("is stored beside the other settings, and is not a default a member's own choice falls back to", () => {
        const stored = toStoredFirmDefaults(firm({ donna_model: "claude-sonnet-5-5" }));
        expect(stored).toEqual({ donna_model: "claude-sonnet-5-5" });
        expect(parseFirmDefaults(stored).donna_model).toBe("claude-sonnet-5-5");
        expect(parseFirmDefaults({ donna_model: 7 }).donna_model).toBeNull();
        const applied = applyFirmDefaults(member(), firm({ donna_model: "claude-sonnet-5-5" }), FIRM_KEYS, NO_ROUTER_MODELS);
        expect(applied.title_model).toBeNull();
        expect(applied.tabular_model).toBeNull();
        expect(applied.memory_curator_model).toBeNull();
    });
});
