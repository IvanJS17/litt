/**
 * Where the client goes after signing in: the portal, or, when they were sent here from the consent page of their own AI app (C7-6), back
 * to exactly that page. Only that one address is accepted (a path of this app with a request id): nothing else in `next` is ever followed.
 */
const CONSENT_RETURN = /^\/client\/connect\/authorize\?request=[A-Za-z0-9_-]{1,200}$/;

export function signInReturn(search: string): string {
    const next = new URLSearchParams(search).get("next");
    return next !== null && CONSENT_RETURN.test(next) ? next : "/client";
}
