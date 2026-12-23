import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MikeApiError } from "@/app/lib/mikeApi";
import { toApiKeyUsage } from "@/app/lib/apiKeyUsage";
import { ApiKeyUsageSection } from "./ApiKeyUsageSection";

const api = vi.hoisted(() => ({ getApiKeyUsage: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (original) => ({
    ...(await original<typeof import("@/app/lib/mikeApi")>()),
    getApiKeyUsage: api.getApiKeyUsage,
}));

const row = (key: string, over: Record<string, unknown> = {}) => ({
    key,
    requests: 2,
    input_tokens: 2_000,
    output_tokens: 400,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    cost_micros: 1_250_000,
    cost_partial: false,
    ...over,
});

function usage(over: Record<string, unknown> = {}) {
    return toApiKeyUsage({
        org_id: "org-1",
        scope: "firm_keys",
        from: "2026-12-01T00:00:00.000Z",
        to: "2027-01-01T00:00:00.000Z",
        totals: row("total", {
            requests: 4,
            input_tokens: 4_000,
            output_tokens: 800,
            cost_micros: 2_500_000,
        }),
        by_day: [row("2026-12-02"), row("2026-12-08")],
        by_model: [
            row("claude-sonnet-5-5"),
            row("ollama/qwen3.6", { cost_micros: null }),
        ],
        by_provider: [row("claude", { requests: 4 })],
        by_key_source: [row("org", { requests: 4 })],
        by_feature: [row("chat"), row("chat_title")],
        by_member: [
            {
                ...row("user-1"),
                user_id: "user-1",
                name: "Ada Lovelace-Byron with an unusually long display name",
                email: "ada@example.com",
            },
        ],
        ...over,
    })!;
}

const now = new Date("2026-12-09T12:00:00Z");
const nbsp = (text: string) => text.replace(/\u00a0/g, " ");

beforeEach(() => {
    api.getApiKeyUsage.mockReset();
});

describe("ApiKeyUsageSection", () => {
    it("shows the daily total with its estimate, then each breakdown, in a firm", async () => {
        api.getApiKeyUsage.mockResolvedValue(usage());
        render(<ApiKeyUsageSection orgId="org-1" now={now} />);

        expect(screen.getByTestId("api-key-usage-loading")).toBeTruthy();
        expect(
            await screen.findByText(
                (text) => nbsp(text) === "4 requests, 4.8K tokens in total, about USD 2.50 at list price.",
            ),
        ).toBeTruthy();
        expect(api.getApiKeyUsage).toHaveBeenCalledWith({ orgId: "org-1" }, expect.any(AbortSignal));
        expect(screen.getByRole("heading", { name: "Use of the firm’s keys" })).toBeTruthy();

        // One column per day of the month, days to come described as such.
        const chart = screen.getByRole("list", { name: "Use of AI keys by day" });
        expect(within(chart).getAllByRole("listitem")).toHaveLength(31);
        expect(within(chart).getAllByText(/: still to come$/).length).toBeGreaterThan(0);

        for (const title of ["By model", "By provider", "By feature", "By member"])
            expect(screen.getByText(title)).toBeTruthy();
        // The firm's keys are one key; a card of its own would say nothing.
        expect(screen.queryByText("By key")).toBeNull();
        // A model without a price shows its tokens only; features and
        // providers are named in the page's words.
        expect(screen.getAllByText("2.4K tokens")).toHaveLength(1);
        expect(screen.getByText("Assistant")).toBeTruthy();
        expect(screen.getByText("Anthropic (Claude)")).toBeTruthy();
        expect(screen.getByText("Ada Lovelace-Byron with an unusually long display name")).toBeTruthy();
        // A month keeps the spaced bars.
        expect(chart.className).toContain("gap-1");
    });

    it("packs a 90-day chart so its bars still show on a phone", async () => {
        api.getApiKeyUsage.mockResolvedValue(
            usage({ from: "2026-09-11T00:00:00.000Z", to: "2026-12-10T00:00:00.000Z" }),
        );
        render(<ApiKeyUsageSection orgId="org-1" now={now} />);

        const chart = await screen.findByRole("list", { name: "Use of AI keys by day" });
        expect(within(chart).getAllByRole("listitem")).toHaveLength(90);
        expect(chart.className).toContain("gap-px");
        expect(chart.querySelector("span[aria-hidden]")?.className).toContain("w-full");
    });

    it("shows LandingAI's use in credits, named by its feature", async () => {
        api.getApiKeyUsage.mockResolvedValue(
            usage({
                by_feature: [row("scan_reading", { input_tokens: 0, output_tokens: 0, credits: 3.5, cost_micros: 35_000 })],
            }),
        );
        render(<ApiKeyUsageSection orgId="org-1" now={now} />);

        expect(await screen.findByText("Scan reading (LandingAI)")).toBeTruthy();
        expect(screen.getByText((text) => nbsp(text) === "3.5 LandingAI credits, USD 0.04 at list price")).toBeTruthy();
    });

    it("compares days of credits alone by amount, with no token bar and the model's id as it is", async () => {
        const credits = (key: string, amount: number) =>
            row(key, { input_tokens: 0, output_tokens: 0, credits: amount, cost_micros: amount * 10_000 });
        api.getApiKeyUsage.mockResolvedValue(
            usage({
                totals: credits("total", 27.8),
                by_day: [credits("2026-12-02", 5), credits("2026-12-08", 27.8)],
                by_model: [credits("dpt-3-pro-20261111", 27.8)],
                by_provider: [credits("landingai", 27.8)],
                by_key_source: [],
                by_feature: [],
                by_member: [],
            }),
        );
        render(<ApiKeyUsageSection orgId="org-1" now={now} />);

        const chart = await screen.findByRole("list", { name: "Use of AI keys by day" });
        const bars = [...chart.querySelectorAll<HTMLElement>("span[aria-hidden]")].map((bar) => bar.style.height);
        expect([bars[1], bars[7]]).toEqual(["18%", "100%"]);
        const model = screen.getByText("dpt-3-pro-20261111").closest("li")!;
        expect(model.querySelector("[aria-hidden]")).toBeNull();
    });

    it("shows a person their own use by key, with no member card", async () => {
        api.getApiKeyUsage.mockResolvedValue(
            usage({
                org_id: null,
                scope: "own",
                by_key_source: [row("user", { requests: 3 }), row("org", { requests: 1 })],
                by_member: [],
            }),
        );
        render(<ApiKeyUsageSection orgId={null} now={now} />);

        await screen.findByText(/in total/);
        expect(api.getApiKeyUsage).toHaveBeenCalledWith({ orgId: null }, expect.any(AbortSignal));
        expect(screen.getByRole("heading", { name: "Use of my AI keys" })).toBeTruthy();
        expect(screen.getByText("By key")).toBeTruthy();
        expect(screen.getByText("My key")).toBeTruthy();
        expect(screen.getByText("The firm’s key")).toBeTruthy();
        expect(screen.queryByText("By member")).toBeNull();
    });

    it("writes an amount that leaves unpriced models out as a floor, and says why", async () => {
        api.getApiKeyUsage.mockResolvedValue(
            usage({
                totals: row("total", {
                    requests: 4,
                    input_tokens: 4_000,
                    output_tokens: 800,
                    cost_micros: 2_500_000,
                    cost_partial: true,
                }),
            }),
        );
        render(<ApiKeyUsageSection orgId="org-1" now={now} />);

        expect(
            await screen.findByText(
                (text) => nbsp(text) === "4 requests, 4.8K tokens in total, at least USD 2.50 at list price.",
            ),
        ).toBeTruthy();
        expect(screen.getByText(/Some models have no list price/)).toBeTruthy();
    });

    it("says there is no use yet, with no breakdowns", async () => {
        api.getApiKeyUsage.mockResolvedValue(
            usage({
                totals: row("total", { requests: 0, input_tokens: 0, output_tokens: 0, cost_micros: null }),
                by_day: [],
                by_model: [],
                by_provider: [],
                by_key_source: [],
                by_feature: [],
                by_member: [],
            }),
        );
        render(<ApiKeyUsageSection orgId={null} now={now} />);

        expect(await screen.findByText("No use in this period yet.")).toBeTruthy();
        expect(screen.queryByText("By model")).toBeNull();
    });

    it("reads the chosen period", async () => {
        api.getApiKeyUsage.mockResolvedValue(usage());
        const user = userEvent.setup();
        render(<ApiKeyUsageSection orgId={null} now={now} />);
        await screen.findByText(/in total/);

        await user.click(screen.getByRole("button", { name: "Period: This month" }));
        await user.click(await screen.findByRole("menuitemradio", { name: "Last 7 days" }));

        await waitFor(() =>
            expect(api.getApiKeyUsage).toHaveBeenLastCalledWith(
                { orgId: null, from: expect.any(String), to: expect.any(String) },
                expect.any(AbortSignal),
            ),
        );
        expect(screen.getByRole("button", { name: "Period: Last 7 days" })).toBeTruthy();
    });

    it("offers a retry when the use cannot be read", async () => {
        api.getApiKeyUsage
            .mockRejectedValueOnce(new MikeApiError({ message: "Internal", status: 503 }))
            .mockResolvedValueOnce(usage());
        const user = userEvent.setup();
        render(<ApiKeyUsageSection orgId={null} now={now} />);

        const alert = await screen.findByRole("alert");
        expect(alert.textContent).not.toMatch(/Internal/);
        await user.click(screen.getByRole("button", { name: "Try again" }));
        expect(await screen.findByText(/in total/)).toBeTruthy();
    });
});
