import { backendOrigin } from "@/app/lib/backendOrigin";

/**
 * What the server said about the optional sign-in routes: the same two flags
 * `/auth/providers` returns (`google` is null when GoTrue could not be asked).
 */
export interface AuthProviderHint {
    sso: boolean;
    google: boolean | null;
}

/** How long a rendered sign-in screen may keep its hint before it is re-read. */
export const AUTH_PROVIDER_HINT_TTL_SECONDS = 60;

/**
 * Server-side read of the providers, so the login and sign-up screens are
 * rendered with their Google and SSO buttons already in place instead of
 * growing when the browser's own check answers.
 *
 * Only a hint: the browser still asks (useAuthProviders) and its answer
 * wins. `null` means "unknown" (no API at build time, an outage, a slow
 * answer) and the screens wait for the browser as before. `inviteOnly` is
 * left out on purpose: the footer is not worded until the browser has heard.
 */
export async function readAuthProviderHint(): Promise<AuthProviderHint | null> {
    try {
        const response = await fetch(`${backendOrigin()}/auth/providers`, {
            next: { revalidate: AUTH_PROVIDER_HINT_TTL_SECONDS },
            signal: AbortSignal.timeout(3_000),
        });
        if (!response.ok) return null;
        const body = (await response.json()) as { sso?: unknown; google?: unknown };
        if (typeof body.sso !== "boolean") return null;
        if (body.google !== null && typeof body.google !== "boolean") return null;
        return { sso: body.sso, google: body.google };
    } catch {
        return null;
    }
}
