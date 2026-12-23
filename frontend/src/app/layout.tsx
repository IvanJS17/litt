import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
// Self-hosted Inter, Newsreader and Departure Mono; sets --font-inter,
// --font-newsreader and --font-departure-mono.
import "./fonts/fonts.css";
import "./globals.css";
import { preload } from "react-dom";
import interLatin from "./fonts/inter-latin.woff2";
import newsreaderLatin from "./fonts/newsreader-latin-opsz16-wght400-600.woff2";
import { Providers } from "@/app/components/providers";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { THEME_BOOT_SCRIPT } from "@/app/lib/theme";
import { TEXT_SIZE_BOOT_SCRIPT } from "@/app/lib/textSize";
import { TITLE_TEMPLATE } from "@/app/lib/documentTitle";
import { SITE_URL } from "@/app/lib/siteUrl";

// LiTT's public address (deploy/prod/README.md). MikeOSS, the upstream, is
// credited in the README.

// `cover` lets the page reach under the notch and the home indicator, so the
// safe-area insets (env(safe-area-inset-*)) start to mean something: the
// mobile header, chat composer, sidebar and notices keep clear of them. The
// zoom stays available (no maximum-scale).
export const viewport: Viewport = {
    viewportFit: "cover",
    // Android shrinks the page when the on-screen keyboard opens instead of
    // laying the keyboard over it, so the chat box stays above it (iOS
    // ignores it and scrolls the focused field into view).
    interactiveWidget: "resizes-content",
};

export async function generateMetadata(): Promise<Metadata> {
    const [t, locale] = await Promise.all([getTranslations("common.meta"), getLocale()]);
    const title = t("title");
    const description = t("description");
    return {
        metadataBase: new URL(SITE_URL),
        // A screen names itself; the template adds the product ("Settings · LiTT").
        // One with no name of its own keeps the full product title.
        title: { default: title, template: TITLE_TEMPLATE },
        description,
        // Invitation-only beta: noindex by default. Each public, indexable
        // page (lib/searchIndexing.ts) overrides this in its own metadata.
        robots: { index: false, follow: false },
        // "Add to Home Screen" (app/manifest.ts): a full-screen app named
        // LiTT. The status bar stays the system's ("default"), because the
        // page is light or dark by the person's choice, not the system's.
        appleWebApp: { capable: true, title: "LiTT", statusBarStyle: "default" },
        // The older Safari name for "capable"; the metadata API writes only
        // the standard `mobile-web-app-capable`.
        other: { "apple-mobile-web-app-capable": "yes" },
        icons: {
            icon: [
                { url: "/icon.svg", type: "image/svg+xml" },
                { url: "/favicon.ico" },
            ],
            apple: "/apple-touch-icon.png",
        },
        openGraph: {
            type: "website",
            url: SITE_URL,
            siteName: "LiTT",
            locale: locale.replace("-", "_"),
            title,
            description,
            images: [
                {
                    url: "/link-image.jpg",
                    width: 1200,
                    height: 651,
                    alt: "LiTT",
                },
            ],
        },
        twitter: {
            card: "summary_large_image",
            title,
            description,
            images: ["/link-image.jpg"],
        },
    };
}

export default async function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    // The locale request.ts resolved (cookie, browser, es-MX) and its catalog.
    const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
    // The nonce src/proxy.ts chose for this request: the policy lets this
    // inline script run only with it.
    const nonce = (await headers()).get("x-nonce") ?? undefined;
    // The two files a Spanish or English page really draws (the latin subset of
    // Inter and of Newsreader's roman), fetched with the HTML so the text does
    // not jump when the letters arrive. The rest stay lazy: fonts.css loads
    // them only for a page that has such a character (the italic only where
    // italic text is shown; Departure Mono only where an 11 px detail is).
    for (const href of [interLatin, newsreaderLatin])
        preload(href, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
    return (
        // The boot script may add `dark` and color-scheme to <html> before
        // React hydrates it; that difference is intended.
        <html lang={locale} suppressHydrationWarning>
            <head>
                <script
                    nonce={nonce}
                    dangerouslySetInnerHTML={{
                        __html: `${TEXT_SIZE_BOOT_SCRIPT};${THEME_BOOT_SCRIPT}`,
                    }}
                />
            </head>
            <body
                className="font-sans antialiased"
            >
                <IntlClientProvider locale={locale} messages={messages}>
                    <Providers>{children}</Providers>
                </IntlClientProvider>
            </body>
        </html>
    );
}
