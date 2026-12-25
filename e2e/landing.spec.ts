import { test, expect } from "@playwright/test";

// The public start page (`/`): a complete HTML document that frontend/src/app/route.ts fills in for each
// visit (frontend/landing/, docs/design-system.md «Public start page»). This spec holds the contract of
// that document: what the server fills in, the legal links, and that a browser runs it under the real
// content security policy. The page's own design checks live with its designer. Every /api call is mocked: this
// spec needs no backend, and the page itself calls no API; a session is only a cookie.
//
// The licensed pictures are not in the repository (nor in CI), so every request for one is answered
// here with a one-pixel PNG: the page runs as it does in production, where the pictures exist. Without
// them the page throws two script errors and does not draw its city or its hand; that only happens in
// a build made without the pictures, which `litt-deploy.sh` refuses to deploy.

test.use({ storageState: { cookies: [], origins: [] } });

const PIXEL = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=",
    "base64",
);

test.beforeEach(async ({ page }) => {
    await page.route(/\/portada\/(art\/.+|og)\.png$/, (route) => route.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
    await page.route("**/api/**", (route) => route.fulfill({ status: 401, json: { detail: "Not signed in" } }));
});

test("a visitor gets the page: LiTT, the privacy notice and the terms, in the HTML, whatever the browser's language", async ({ request }) => {
    for (const language of ["es-MX", "en-US"]) {
        const response = await request.get("/", { headers: { "Accept-Language": language } });
        expect(response.status()).toBe(200);
        expect(response.headers()["content-type"]).toBe("text/html; charset=utf-8");
        expect(response.headers()["cache-control"]).toContain("no-store");
        const html = await response.text();
        expect(html).toContain('<html lang="es-MX">');
        expect(html).toMatch(/<a [^>]*href="\/privacidad"[^>]*>[^<]*Aviso de privacidad/);
        expect(html).toMatch(/<a [^>]*href="\/terminos"[^>]*>[^<]*Términos y condiciones/);
        expect(html).toContain('href="/login"');
        expect(html).not.toContain('href="/assistant"');
        expect(html).not.toMatch(/__LITT_[A-Z_]+__/);
    }
});

test("with a session cookie the button says «Abrir LiTT» and goes to /assistant, from the first byte", async ({ request }) => {
    const response = await request.get("/", { headers: { cookie: "mike-session=x" } });
    const html = await response.text();
    expect(html).toContain('href="/assistant"');
    expect(html).toContain("Abrir LiTT");
    expect(html).not.toContain('href="/login"');
});

test("the server fills in the nonce of the policy, the source of the running commit and the structured data", async ({ request }) => {
    const response = await request.get("/");
    const policy = response.headers()["content-security-policy"] ?? response.headers()["content-security-policy-report-only"];
    const nonce = /'nonce-([^']+)'/.exec(policy ?? "")?.[1];
    expect(nonce).toBeTruthy();
    const html = await response.text();
    const scripts = [...html.matchAll(/<script\b[^>]*>/gi)].map((match) => match[0]);
    expect(scripts.length).toBeGreaterThanOrEqual(4);
    for (const tag of scripts) expect(tag).toContain(`nonce="${nonce}"`);
    expect(html).toMatch(/href="https:\/\/github\.com\/IvanJS17\/litt(\/tree\/[0-9a-f]{40})?"[^>]*>Código fuente/);
    const jsonLd = /<script type="application\/ld\+json"[^>]*>([^]*?)<\/script>/.exec(html)?.[1] ?? "";
    expect(JSON.parse(jsonLd)["@context"]).toBe("https://schema.org");
});

test("a 390 × 844 phone runs the page under the policy: no errors, no sideways scroll, no call to the API", async ({ page }) => {
    const problems: string[] = [];
    const calls: string[] = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => {
        if (message.type() === "error") problems.push(message.text());
    });
    page.on("request", (request) => request.url().includes("/api/") && calls.push(request.url()));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    const widths = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(widths[0]).toBeLessThanOrEqual(widths[1]);
    expect(new URL(page.url()).pathname).toBe("/");
    expect(problems).toEqual([]);
    expect(calls).toEqual([]);
});

test("the page's styles and script are reachable by a crawler: /portada/ is allowed in robots.txt", async ({ request }) => {
    const robots = await (await request.get("/robots.txt")).text();
    expect(robots).toContain("Allow: /portada/");
    for (const file of ["estilo.css", "app.js", "datos.js"]) {
        expect((await request.get(`/portada/${file}`)).status()).toBe(200);
    }
});
