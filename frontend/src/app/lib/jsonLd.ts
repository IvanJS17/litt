import { SITE_URL } from "@/app/lib/siteUrl";

/** Asteroitt's own site, LiTT's maker — the exact URL the JSON-LD organization uses. */
const ASTEROITT_URL = "https://asteroitt.com/";

/**
 * The start page's structured data, rendered server-side as a single
 * `<script type="application/ld+json">` (the `/` route handler, route.ts), not injected by client
 * code: a crawler that does not run JavaScript must still see it in the
 * HTML the server sends. No `FAQPage` entry: the landing shows no visible
 * question-and-answer content (only one when it does).
 *
 * No `offers`: LiTT has no public price (invitation-only beta).
 */
export function landingJsonLd(): Record<string, unknown> {
    const publisher = { "@type": "Organization", name: "Asteroitt", url: ASTEROITT_URL };
    return {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "SoftwareApplication",
                name: "LiTT",
                url: SITE_URL,
                applicationCategory: "BusinessApplication",
                operatingSystem: "Web",
                creator: publisher,
                publisher,
            },
            {
                "@type": "WebSite",
                name: "LiTT",
                url: SITE_URL,
            },
        ],
    };
}
