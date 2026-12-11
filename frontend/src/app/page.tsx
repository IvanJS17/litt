import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import { LandingPage } from "@/app/components/landing/LandingPage";
import { landingJsonLd } from "@/app/lib/jsonLd";
import { hasSessionCookie } from "@/app/lib/sessionHint";
import { SITE_URL } from "@/app/lib/siteUrl";

// The public address (the same one app/layout.tsx puts in `metadataBase`).

/**
 * The start page's own title and description (the root layout's template would
 * add " · LiTT" to a name, and this one already starts with it). The share
 * image is the app's `public/link-image.jpg`. Public and indexable while the
 * beta stays invitation-only (lib/searchIndexing.ts): overrides the layout's
 * default noindex and sets its own canonical.
 */
export async function generateMetadata(): Promise<Metadata> {
    const [t, locale] = await Promise.all([getTranslations("landing.meta"), getLocale()]);
    const title = t("title");
    const description = t("description");
    return {
        title: { absolute: title },
        description,
        alternates: { canonical: SITE_URL },
        robots: { index: true, follow: true },
        openGraph: {
            type: "website",
            url: SITE_URL,
            siteName: "LiTT",
            locale: locale.replace("-", "_"),
            title,
            description,
            images: [{ url: "/link-image.jpg", width: 1200, height: 651, alt: "LiTT" }],
        },
        twitter: {
            card: "summary_large_image",
            title,
            description,
            images: ["/link-image.jpg"],
        },
    };
}

/**
 * `/` is the public page of LiTT, the same with or without a session (it used
 * to redirect to /assistant). Only the main button differs, and it is decided
 * here, from the session cookie, so the HTML already has the right one. The
 * installed app does not change: the manifest still starts at /assistant.
 *
 * The `SoftwareApplication`/`WebSite` structured data (lib/jsonLd.ts) is
 * rendered here, server-side, so a crawler that does not run JavaScript
 * still sees it in the HTML; the CSP's nonce (securityHeaders.ts) is
 * required even for a non-executable `application/ld+json` script.
 */
export default async function RootPage() {
    const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
    const names = cookieStore.getAll().map((cookie) => cookie.name);
    const nonce = headerStore.get("x-nonce") ?? undefined;
    return (
        <>
            <script
                type="application/ld+json"
                nonce={nonce}
                dangerouslySetInnerHTML={{ __html: JSON.stringify(landingJsonLd()) }}
            />
            <LandingPage signedIn={hasSessionCookie(names)} />
        </>
    );
}
