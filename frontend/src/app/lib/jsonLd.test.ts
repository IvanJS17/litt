import { describe, expect, it } from "vitest";
import { landingJsonLd } from "./jsonLd";
import { SITE_URL } from "./siteUrl";

describe("landingJsonLd", () => {
    it("describes LiTT as a SoftwareApplication and a WebSite, with Asteroitt as creator/publisher and no price", () => {
        const data = landingJsonLd() as { "@context": string; "@graph": Record<string, unknown>[] };
        expect(data["@context"]).toBe("https://schema.org");
        const [app, site] = data["@graph"];
        expect(app).toMatchObject({
            "@type": "SoftwareApplication",
            name: "LiTT",
            url: SITE_URL,
            applicationCategory: "BusinessApplication",
            operatingSystem: "Web",
            creator: { "@type": "Organization", name: "Asteroitt", url: "https://asteroitt.com/" },
            publisher: { "@type": "Organization", name: "Asteroitt", url: "https://asteroitt.com/" },
        });
        expect(app).not.toHaveProperty("offers");
        expect(site).toEqual({ "@type": "WebSite", name: "LiTT", url: SITE_URL });
        // No FAQPage: the landing shows no visible question-and-answer content.
        expect(data["@graph"].some((entry) => entry["@type"] === "FAQPage")).toBe(false);
    });
});
