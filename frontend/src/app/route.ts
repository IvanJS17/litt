import { cookies, headers } from "next/headers";
import { SOURCE_REPOSITORY_URL, sourceCodeUrl } from "@mike/client";
import { PORTADA_HTML } from "@/landing/portada.generated";
import { landingJsonLd } from "@/app/lib/jsonLd";
import { hasSessionCookie } from "@/app/lib/sessionHint";

/**
 * `/` is the public page of LiTT: a complete HTML document (frontend/landing/,
 * assembled by scripts/buildLanding.mjs into `PORTADA_HTML`), not a React page.
 * Inside the root layout, globals.css and Tailwind's reset would change its
 * measures, and the page was approved as drawn. A route handler and a page
 * cannot share a segment, so this file replaces the old `page.tsx`.
 *
 * What changes with each visit is filled in here, in the `__LITT_…__` tokens
 * of the document:
 * - the CSP nonce of src/proxy.ts, without which the policy blocks its three scripts;
 * - the main button: «Iniciar sesión» → /login, or «Abrir LiTT» → /assistant when
 *   the request carries a session cookie. It is a hint (lib/sessionHint.ts), not
 *   a check, the same as before;
 * - the link to the source of the exact commit that runs (AGPL-3.0 §13);
 * - the structured data (lib/jsonLd.ts), with `<` escaped so it cannot close its script.
 *
 * The page is in Spanish only and is shown to everyone, whatever the browser's
 * language. The app keeps its language switch in Ajustes.
 */
const fill = (html: string, values: Record<string, string>) =>
    Object.entries(values).reduce((out, [token, value]) => out.replaceAll(token, () => value), html);

const jsonForScript = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");

export async function GET() {
    const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
    const signedIn = hasSessionCookie(cookieStore.getAll().map((cookie) => cookie.name));
    const html = fill(PORTADA_HTML, {
        __LITT_NONCE__: headerStore.get("x-nonce") ?? "",
        __LITT_ENTER_HREF__: signedIn ? "/assistant" : "/login",
        __LITT_ENTER_LABEL__: signedIn ? "Abrir LiTT" : "Iniciar sesión",
        __LITT_SOURCE_HREF__: sourceCodeUrl(process.env.LITT_SOURCE_COMMIT) ?? SOURCE_REPOSITORY_URL,
        __LITT_JSONLD__: jsonForScript(landingJsonLd()),
    });
    return new Response(html, {
        headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "private, no-store",
        },
    });
}
