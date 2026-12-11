import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import RootPage, { generateMetadata } from "./page";

const jar: { names: string[] } = { names: [] };
vi.mock("next/headers", () => ({
    cookies: async () => ({ getAll: () => jar.names.map((name) => ({ name, value: "x" })) }),
    headers: async () => new Headers({ "x-nonce": "test-nonce" }),
}));
vi.mock("next-intl/server", () => ({
    getLocale: async () => "es-MX",
    getTranslations: async (namespace: string) => (key: string) => `${namespace}:${key}`,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/lib/localeActions", () => ({ setLocale: vi.fn() }));

beforeEach(() => {
    jar.names = [];
});

describe("/ is the public page, not a redirect", () => {
    it("shows «Sign in» to a visitor", async () => {
        render(await RootPage());
        expect(screen.getAllByRole("link", { name: "Sign in" })[0]).toHaveAttribute("href", "/login");
    });

    it.each(["mike-session", "__Host-mike-session", "__Host-mike-session.0"])(
        "shows «Open LiTT» when the %s cookie is there",
        async (name) => {
            jar.names = ["LITT_LOCALE", name];
            render(await RootPage());
            expect(screen.getAllByRole("link", { name: "Open LiTT" })[0]).toHaveAttribute("href", "/assistant");
            expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
        },
    );

    it("ignores other cookies", async () => {
        jar.names = ["LITT_LOCALE", "sb-other"];
        render(await RootPage());
        expect(screen.getAllByRole("link", { name: "Sign in" }).length).toBe(3);
    });

    it("renders the SoftwareApplication/WebSite JSON-LD in the server HTML, with the request's nonce", async () => {
        const { container } = render(await RootPage());
        const script = container.querySelector('script[type="application/ld+json"]');
        expect(script).not.toBeNull();
        expect(script).toHaveAttribute("nonce", "test-nonce");
        const data = JSON.parse(script?.innerHTML ?? "{}");
        expect(data["@context"]).toBe("https://schema.org");
        const types = (data["@graph"] as { "@type": string }[]).map((entry) => entry["@type"]);
        expect(types).toEqual(["SoftwareApplication", "WebSite"]);
    });
});

describe("metadata", () => {
    it("has its own title (not the template's), the description and the share image", async () => {
        const meta = await generateMetadata();
        expect(meta.title).toEqual({ absolute: "landing.meta:title" });
        expect(meta.description).toBe("landing.meta:description");
        expect(meta.openGraph).toMatchObject({
            locale: "es_MX",
            title: "landing.meta:title",
            images: [{ url: "/link-image.jpg" }],
        });
        expect(meta.twitter).toMatchObject({ images: ["/link-image.jpg"] });
        // Public and indexable, with its own canonical (lib/searchIndexing.ts).
        expect(meta.robots).toEqual({ index: true, follow: true });
        expect(meta.alternates).toEqual({ canonical: "https://litt.asteroitt.com" });
    });
});
