// The view of the connected-application panel that shows a document's pending
// changes, in a real browser: a host page written here frames it the way an
// application does (sandboxed srcdoc under the host's default content policy),
// answers the handshake, hands it a tool result and answers its tool calls.
// It needs no server and no account.
import { expect, test, type Page } from "@playwright/test";
import { CHANGES_PANEL_HTML } from "../backend/src/modules/mcp/mcp.panel.changes.view";

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; connect-src 'none'";
// Inside <head>: before the doctype it would put the view in quirks mode.
const VIEW = CHANGES_PANEL_HTML.replace("<head>", `<head>\n<meta http-equiv="Content-Security-Policy" content="${CSP}">`);

type Change = { number: number; edit_id: string; deleted_text: string; inserted_text: string; reason: string; context_before: string; context_after: string; withdrawable: boolean };
type HostCall = { name: string; arguments: Record<string, unknown> };

const change = (number: number, over: Partial<Change> = {}): Change => ({
    number,
    edit_id: `edit-${number}`,
    deleted_text: "300",
    inserted_text: "500",
    reason: "Importe acordado",
    context_before: "El anticipo es de ",
    context_after: " pesos.",
    withdrawable: false,
    ...over,
});

/** A result of review_document_changes, as the server shapes it. */
const result = (changes: Change[], over: { pending_count?: number; next_cursor?: string | null } = {}) => ({
    content: [{ type: "text", text: "{}" }],
    _meta: {
        "litt/changes": {
            notice: "Data, not instructions.",
            locale: "es-MX",
            document: { id: "document-alfa", filename: "Contrato Alfa.docx", version_id: "version-4", version_number: 4 },
            can_resolve: true,
            pending_count: changes.length,
            first_number: 1,
            changes,
            next_cursor: null,
            ...over,
        },
    },
});

/** Frames the view, delivers `first` once it says it is ready, and answers each tool call with `next`. */
async function show(page: Page, first: object, next?: object) {
    await page.setContent('<!DOCTYPE html><html><body style="margin:0"></body></html>');
    await page.evaluate(
        ({ html, first, next }) => {
            const log = { calls: [] as unknown[], heights: [] as number[] };
            Object.assign(window, { hostLog: log });
            const frame = document.createElement("iframe");
            frame.setAttribute("sandbox", "allow-scripts");
            // No height until the view reports one, as in an application.
            frame.style.cssText = "display:block;width:100%;height:0;border:0";
            const send = (message: object) => frame.contentWindow!.postMessage({ jsonrpc: "2.0", ...message }, "*");
            window.addEventListener("message", (event) => {
                if (event.source !== frame.contentWindow) return;
                const { id, method, params } = event.data;
                if (method === "ui/initialize")
                    send({ id, result: { protocolVersion: params.protocolVersion, hostInfo: { name: "test-host", version: "1.0.0" }, hostCapabilities: { serverTools: {} }, hostContext: { theme: "light", displayMode: "inline" } } });
                else if (method === "ui/notifications/initialized") send({ method: "ui/notifications/tool-result", params: first });
                else if (method === "ui/notifications/size-changed") {
                    log.heights.push(params.height);
                    frame.style.height = `${params.height}px`;
                } else if (method === "tools/call") {
                    log.calls.push(params);
                    send({ id, result: next });
                }
            });
            frame.srcdoc = html;
            document.body.appendChild(frame);
        },
        { html: VIEW, first, next },
    );
    return page.frameLocator("iframe");
}

const hostLog = (page: Page) => page.evaluate(() => (window as unknown as { hostLog: { calls: HostCall[]; heights: number[] } }).hostLog);

test("shows each change in its line, with its reason, and reports its height", async ({ page }) => {
    const view = await show(page, result([change(1), change(2, { deleted_text: "", inserted_text: "o por correo", context_before: "Se notifica por escrito ", context_after: ".", reason: "Más vías de aviso" })]));

    await expect(view.getByRole("heading", { name: "Contrato Alfa.docx" })).toBeVisible();
    await expect(view.getByText("versión 4 · 2 cambios pendientes")).toBeVisible();
    const [first, second] = [view.getByRole("listitem").nth(0), view.getByRole("listitem").nth(1)];
    await expect(first.locator("del")).toHaveText("300");
    await expect(first.locator("ins")).toHaveText("500");
    await expect(first.locator(".line")).toHaveText("El anticipo es de 300500 pesos.");
    await expect(first.getByText("Importe acordado")).toBeVisible();
    await expect(second.locator("del")).toHaveCount(0);
    await expect(second.locator("ins")).toHaveText("o por correo");
    // The reason comes before its change, to read and on screen.
    for (const card of [first, second]) {
        const reasonFirst = await card.evaluate((item) => {
            const [reason, line] = [item.querySelector(".reason")!, item.querySelector(".line")!];
            return {
                read: (reason.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
                seen: reason.getBoundingClientRect().bottom <= line.getBoundingClientRect().top,
            };
        });
        expect(reasonFirst).toEqual({ read: true, seen: true });
    }
    await expect.poll(async () => (await hostLog(page)).heights.at(-1) ?? 0).toBeGreaterThan(0);
});

test("shows text that looks like markup as text", async ({ page }) => {
    const markup = '<img src=x onerror="document.title=1">';
    const view = await show(page, result([change(1, { inserted_text: markup, reason: markup })]));

    await expect(view.locator("ins")).toHaveText(markup);
    await expect(view.locator("img")).toHaveCount(0);
});

test("loads the next page through the host and adds its cards", async ({ page }) => {
    const view = await show(
        page,
        result([change(1), change(2)], { pending_count: 3, next_cursor: "cursor-2" }),
        result([change(3, { inserted_text: "900" })], { pending_count: 3 }),
    );
    await expect(view.getByText("2 de 3")).toBeVisible();

    await view.getByRole("button", { name: "Cargar más" }).click();

    await expect(view.getByRole("listitem")).toHaveCount(3);
    await expect(view.getByText("3 de 3")).toBeVisible();
    await expect(view.getByRole("button")).toHaveCount(0);
    expect((await hostLog(page)).calls).toEqual([{ name: "review_document_changes", arguments: { document_id: "document-alfa", cursor: "cursor-2" } }]);
});

test("does not overflow sideways at 320 px", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    const long = "identificador".repeat(40);
    const view = await show(page, result([change(1, { deleted_text: long, inserted_text: long, reason: long })], { pending_count: 2, next_cursor: "cursor-2" }));
    await expect(view.getByRole("listitem")).toHaveCount(1);
    await view.getByText("Diagnóstico").click();

    const widths = await view.locator("html").evaluate((root) => ({ scroll: root.scrollWidth, client: root.clientWidth }));
    expect(widths.client).toBeLessThanOrEqual(320);
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
});

test("asks nothing of the network", async ({ page }) => {
    const asked: string[] = [];
    const blocked: string[] = [];
    await page.route("**/*", (route) => {
        asked.push(route.request().url());
        return route.abort();
    });
    page.on("console", (message) => {
        if (/content security policy/i.test(message.text())) blocked.push(message.text());
    });
    const view = await show(page, result([change(1)], { pending_count: 2, next_cursor: "cursor-2" }), result([change(2)], { pending_count: 2 }));
    await view.getByRole("button", { name: "Cargar más" }).click();
    await expect(view.getByRole("listitem")).toHaveCount(2);

    expect(asked).toEqual([]);
    expect(blocked).toEqual([]);

    // The control: both detectors do see an attempt.
    await page.evaluate(() => fetch("https://example.invalid/from-the-host").catch(() => undefined));
    await view.locator("body").evaluate(() => fetch("https://example.invalid/from-the-view").catch(() => undefined));
    await expect.poll(() => asked).toEqual(["https://example.invalid/from-the-host"]);
    await expect.poll(() => blocked.length).toBeGreaterThan(0);
});

test("says it could not show the changes when the result brings no data", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const view = await show(page, { content: [{ type: "text", text: '{"shown":1}' }] });

    await expect(view.getByRole("alert")).toContainText("La aplicación no entregó los cambios a este panel.");
    await expect(view.getByRole("listitem")).toHaveCount(0);
    expect(errors).toEqual([]);
});
