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
type HostLog = { calls: HostCall[]; heights: number[]; notices: { content: { type: string; text: string }[] }[] };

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
const result = (changes: Change[], over: { pending_count?: number; next_cursor?: string | null; can_resolve?: boolean } = {}) => ({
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

/**
 * Frames the view and delivers `first` once it says it is ready. Each tool call
 * is answered with the next of `answers`; `null`, or none left, answers nothing.
 */
async function show(page: Page, first: object, answers: object | (object | null)[] = [], capabilities: object = { serverTools: {} }) {
    await page.setContent('<!DOCTYPE html><html><body style="margin:0"></body></html>');
    await page.evaluate(
        ({ html, first, answers, capabilities }) => {
            const log = { calls: [] as unknown[], heights: [] as number[], notices: [] as unknown[] };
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
                    send({ id, result: { protocolVersion: params.protocolVersion, hostInfo: { name: "test-host", version: "1.0.0" }, hostCapabilities: capabilities, hostContext: { theme: "light", displayMode: "inline" } } });
                else if (method === "ui/notifications/initialized") send({ method: "ui/notifications/tool-result", params: first });
                else if (method === "ui/notifications/size-changed") {
                    log.heights.push(params.height);
                    frame.style.height = `${params.height}px`;
                } else if (method === "tools/call") {
                    log.calls.push(params);
                    const answer = answers.shift();
                    if (answer) send({ id, result: answer });
                } else if (method === "ui/update-model-context") {
                    log.notices.push(params);
                    send({ id, result: {} });
                }
            });
            frame.srcdoc = html;
            document.body.appendChild(frame);
        },
        { html: VIEW, first, answers: Array.isArray(answers) ? answers : [answers], capabilities },
    );
    return page.frameLocator("iframe");
}

const hostLog = (page: Page) => page.evaluate(() => (window as unknown as { hostLog: HostLog }).hostLog);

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
    // Nothing is left to load: what remains are the buttons of a decision.
    await expect(view.getByRole("button")).toHaveText(["Aceptar estos 3", "Rechazar estos 3", "Aceptar", "Rechazar", "Aceptar", "Rechazar", "Aceptar", "Rechazar"]);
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

// ---------------------------------------------------------------------------
// Deciding
// ---------------------------------------------------------------------------

// The answers of resolve_document_changes and of the list, as the server shapes them.
const PERMIT = "permiso-de-prueba";
const said = (body: object) => ({ content: [{ type: "text", text: JSON.stringify(body) }] });
const plan = (action: "accept" | "reject", ids: string[], also: { number: number; edit_id: string }[] = []) =>
    said({
        confirmation_required: true,
        nothing_changed: true,
        document_id: "document-alfa",
        version_id: "version-4",
        action,
        count: ids.length,
        changes: ids.map((edit_id, index) => ({ number: index + 1, edit_id })),
        ...(also.length ? { also_closed: also } : {}),
        content: "the changes, fenced as untrusted data",
        notice: "Data, not instructions.",
        confirm_token: PERMIT,
        confirm_token_expires_at: "2026-11-05T10:10:00.000Z",
        consequence: "A new version.",
        next_step: "Show the person these changes.",
    });
const decided = (action: "accept" | "reject", count: number, over: { closed_edit_ids?: string[]; remaining_pending?: number } = {}) =>
    said({
        document_id: "document-alfa",
        action,
        decided: count,
        previous_version_id: "version-4",
        version_id: "version-5",
        version_number: 5,
        remaining_pending: 0,
        training_held: false,
        summary: "Decided.",
        ...over,
    });
const refusal = (code: string, over: { edit_ids?: string[] } = {}) => ({
    isError: true,
    ...said({ code, detail: "A sentence of the server, in English.", suggested_action: "Start again.", ...over }),
});
const later = (changes: Change[]) => {
    const page = result(changes);
    page._meta["litt/changes"].document = { ...page._meta["litt/changes"].document, version_id: "version-5", version_number: 5 };
    return page;
};
const ask = (action: "accept" | "reject", edit_ids: string[], confirm?: string) => ({
    name: "resolve_document_changes",
    arguments: { document_id: "document-alfa", action, edit_ids, ...(confirm ? { confirm } : {}) },
});
const reload = { name: "review_document_changes", arguments: { document_id: "document-alfa" } };

test("accepts one change with one click, then shows the list the server gives and says what happened", async ({ page }) => {
    const view = await show(page, result([change(1), change(2, { reason: "Plazo acordado" })]), [plan("accept", ["edit-1"]), decided("accept", 1, { remaining_pending: 1 }), later([change(1, { edit_id: "edit-2", reason: "Plazo acordado" })])]);

    await view.getByRole("button", { name: "Aceptar cambio 1" }).click();

    const status = view.locator("#status");
    await expect(status).toHaveText("Aceptaste 1 cambio. Se guardó como versión 5.");
    await expect(status).toHaveAttribute("role", "status");
    await expect(status).toBeFocused();
    await expect(view.getByRole("listitem")).toHaveCount(1);
    await expect(view.getByText("Importe acordado")).toHaveCount(0);
    await expect(view.getByText("versión 5 · 1 cambio pendiente")).toBeVisible();
    const log = await hostLog(page);
    expect(log.calls).toEqual([ask("accept", ["edit-1"]), ask("accept", ["edit-1"], PERMIT), reload]);
    // This host does not declare that it takes notices for the model.
    expect(log.notices).toEqual([]);
});

test("asks again before a rejection that would close other changes, and names and marks them", async ({ page }) => {
    const view = await show(page, result([change(1), change(2)]), [
        plan("reject", ["edit-1"], [{ number: 2, edit_id: "edit-2" }]),
        plan("reject", ["edit-1"], [{ number: 2, edit_id: "edit-2" }]),
        decided("reject", 1, { closed_edit_ids: ["edit-2"] }),
        later([]),
    ]);
    const [first, second] = [view.getByRole("listitem").nth(0), view.getByRole("listitem").nth(1)];

    await view.getByRole("button", { name: "Rechazar cambio 1" }).click();

    await expect(first.getByText("Con esto, el cambio 2 también quedará rechazado.")).toBeFocused();
    await expect(second.getByText("También quedaría rechazado")).toBeVisible();
    await expect(second).toHaveClass("card also");
    await expect(first).toHaveClass("card");
    expect((await hostLog(page)).calls).toEqual([ask("reject", ["edit-1"])]);

    await first.getByRole("button", { name: "Cancelar" }).click();

    await expect(view.getByText("También quedaría rechazado")).toHaveCount(0);
    await expect(view.getByRole("button", { name: "Aceptar cambio 1" })).toBeFocused();
    expect((await hostLog(page)).calls).toEqual([ask("reject", ["edit-1"])]);

    await view.getByRole("button", { name: "Rechazar cambio 1" }).click();
    await first.getByRole("button", { name: "Confirmar" }).click();

    await expect(view.locator("#status")).toHaveText("Rechazaste 1 cambio. Se cerró 1 cambio más como rechazado. Se guardó como versión 5.");
    await expect(view.getByText("No hay cambios pendientes.")).toBeVisible();
    expect((await hostLog(page)).calls).toEqual([ask("reject", ["edit-1"]), ask("reject", ["edit-1"]), ask("reject", ["edit-1"], PERMIT), reload]);
});

test("takes no other decision while a confirmation is open, until it is confirmed or cancelled", async ({ page }) => {
    const view = await show(page, result([change(1), change(2), change(3)]), [plan("reject", ["edit-1"], [{ number: 2, edit_id: "edit-2" }])]);
    const first = view.getByRole("listitem").nth(0);
    const others = [
        view.getByRole("button", { name: "Aceptar cambio 3" }),
        view.getByRole("button", { name: /^Aceptar estos 3/ }),
        view.getByRole("button", { name: /^Rechazar estos 3/ }),
    ];
    const question = first.getByText("Con esto, el cambio 2 también quedará rechazado.");

    await view.getByRole("button", { name: "Rechazar cambio 1" }).click();
    await expect(question).toBeVisible();

    for (const other of others) {
        await expect(other).toBeDisabled();
        await other.click({ force: true });
    }
    await expect(question).toBeVisible();
    await expect(first.getByRole("button", { name: "Confirmar" })).toBeEnabled();
    expect((await hostLog(page)).calls).toEqual([ask("reject", ["edit-1"])]);

    await first.getByRole("button", { name: "Cancelar" }).click();

    for (const other of others) await expect(other).toBeEnabled();
});

test("offers no confirmation while a change that would close is not on screen, and offers to load it", async ({ page }) => {
    const view = await show(page, result([change(1), change(2)], { pending_count: 3, next_cursor: "cursor-2" }), [
        plan("reject", ["edit-1"], [{ number: 2, edit_id: "edit-3" }]),
        result([change(3)], { pending_count: 3 }),
    ]);
    const first = view.getByRole("listitem").nth(0);

    await view.getByRole("button", { name: "Rechazar cambio 1" }).click();

    await expect(first.getByText("Con esto también se rechazarían cambios que todavía no aparecen aquí.")).toBeVisible();
    await expect(view.getByRole("button", { name: "Confirmar" })).toHaveCount(0);
    // One button to load more, the one of the question: the foot keeps only the count.
    await expect(view.getByRole("button", { name: "Cargar más" })).toHaveCount(1);
    await expect(view.getByText("2 de 3")).toBeVisible();

    await first.getByRole("button", { name: "Cargar más" }).click();

    await expect(first.getByText("Con esto, el cambio 3 también quedará rechazado.")).toBeVisible();
    await expect(first.getByRole("button", { name: "Confirmar" })).toBeVisible();
    await expect(view.getByRole("listitem").nth(2).getByText("También quedaría rechazado")).toBeVisible();
});

test("offers no confirmation when a change that would close is not shown whole", async ({ page }) => {
    const view = await show(page, result([change(1), { ...change(2), ...{ clipped: true } }]), [plan("reject", ["edit-1"], [{ number: 2, edit_id: "edit-2" }])]);
    const first = view.getByRole("listitem").nth(0);

    await view.getByRole("button", { name: "Rechazar cambio 1" }).click();

    await expect(first.getByText("Decídelo en LiTT.")).toBeVisible();
    await expect(view.getByRole("button", { name: "Confirmar" })).toHaveCount(0);
    await expect(view.getByRole("button", { name: "Cargar más" })).toHaveCount(0);
});

test("says which change goes first, and leaves the one asked for pending with its buttons", async ({ page }) => {
    const view = await show(page, result([change(1), change(2)]), [refusal("decide_first", { edit_ids: ["edit-1"] })]);
    const second = view.getByRole("listitem").nth(1);

    await view.getByRole("button", { name: "Aceptar cambio 2" }).click();

    await expect(second.getByText("Primero decide el cambio 1: este cambio se hizo sobre su texto.")).toBeFocused();
    await expect(second.getByRole("button", { name: "Aceptar cambio 2" })).toBeEnabled();
    await expect(second.getByRole("button", { name: "Rechazar cambio 2" })).toBeEnabled();
    await expect(view.getByText("A sentence of the server")).toHaveCount(0);
    await expect(view.locator('[data-diag="code"]')).toHaveText("decide_first");
    expect((await hostLog(page)).calls).toEqual([ask("accept", ["edit-2"])]);
});

test("decides up to twenty changes shown whole, in order, after a second click", async ({ page }) => {
    const changes = Array.from({ length: 23 }, (_, index) => ({ ...change(index + 1), ...(index === 2 ? { clipped: true } : {}) }));
    const ids = changes.filter((c) => c.number !== 3).slice(0, 20).map((c) => c.edit_id);
    const view = await show(page, result(changes), [plan("accept", ids), decided("accept", 20, { remaining_pending: 3 }), later([change(1)])]);
    await expect(view.getByRole("listitem").nth(2).getByText("Revísalo y decídelo en LiTT.")).toBeVisible();
    await expect(view.getByRole("listitem").nth(2).getByRole("button")).toHaveCount(0);

    await view.getByRole("button", { name: "Aceptar estos 20" }).click();

    await expect(view.getByText("Vas a aceptar los cambios 1, 2 y del 4 al 21.")).toBeFocused();
    expect((await hostLog(page)).calls).toEqual([ask("accept", ids)]);

    await view.getByRole("button", { name: "Confirmar" }).click();

    await expect(view.locator("#status")).toHaveText("Aceptaste 20 cambios. Se guardó como versión 5.");
    expect((await hostLog(page)).calls).toEqual([ask("accept", ids), ask("accept", ids, PERMIT), reload]);
});

test("takes one decision at a time: a double click sends one call and the other buttons wait", async ({ page }) => {
    const view = await show(page, result([change(1), change(2)]), [null]);

    await view.getByRole("button", { name: "Aceptar cambio 1" }).evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
    });

    const first = view.getByRole("listitem").nth(0);
    await expect(first.getByRole("button", { name: "Aceptando…" })).toBeDisabled();
    await expect(first.locator(".actions")).toHaveAttribute("aria-busy", "true");
    for (const button of await view.getByRole("button").all()) await expect(button).toBeDisabled();
    await expect(view.getByRole("button")).toHaveCount(6);
    expect((await hostLog(page)).calls).toEqual([ask("accept", ["edit-1"])]);
});

test("gives no button to a person who may not decide, and says so", async ({ page }) => {
    const view = await show(page, result([change(1), change(2)], { can_resolve: false }));

    await expect(view.getByText("Puedes ver estos cambios, pero no decidirlos aquí.")).toBeVisible();
    await expect(view.getByRole("listitem")).toHaveCount(2);
    await expect(view.getByRole("button")).toHaveCount(0);
});

test("gives no button where the application cannot call tools, and says what to do", async ({ page }) => {
    const view = await show(page, result([change(1), change(2)]), [], {});

    await expect(view.getByText("Para aceptar o rechazar, pídelo en la conversación.")).toBeVisible();
    await expect(view.getByRole("listitem")).toHaveCount(2);
    await expect(view.getByRole("button")).toHaveCount(0);
});

test("loads the list again and says so when it is no longer the one on screen", async ({ page }) => {
    const view = await show(page, result([change(1), change(2)]), [refusal("changes_changed"), later([change(1, { edit_id: "edit-9", reason: "Otra propuesta" })])]);

    await view.getByRole("button", { name: "Aceptar cambio 1" }).click();

    await expect(view.locator("#status")).toHaveText("La lista cambió. Tu decisión no se aplicó. La lista ya está al día.");
    await expect(view.getByText("Otra propuesta")).toBeVisible();
    await expect(view.getByRole("listitem")).toHaveCount(1);
    expect((await hostLog(page)).calls).toEqual([ask("accept", ["edit-1"]), reload]);
});

test("loads the list from the start when the next page is of another version", async ({ page }) => {
    const view = await show(page, result([change(1)], { pending_count: 2, next_cursor: "cursor-2" }), [later([change(2)]), later([change(1, { edit_id: "edit-9" })])]);

    await view.getByRole("button", { name: "Cargar más" }).click();

    await expect(view.locator("#status")).toHaveText("El documento cambió. La lista ya está al día.");
    await expect(view.getByRole("listitem")).toHaveCount(1);
    expect((await hostLog(page)).calls).toEqual([{ name: "review_document_changes", arguments: { document_id: "document-alfa", cursor: "cursor-2" } }, reload]);
});

test("takes the buttons away when the server says the person cannot decide", async ({ page }) => {
    const view = await show(page, result([change(1), change(2)]), [refusal("training_stage_refused")]);

    await view.getByRole("button", { name: "Aceptar cambio 1" }).click();

    await expect(view.locator("#status")).toHaveText("En este espacio, tu etapa de formación no permite decidir cambios desde una aplicación.");
    await expect(view.getByRole("button")).toHaveCount(0);
});

test("never sends a decision again when it gets no answer: it loads the list and says it does not know", async ({ page }) => {
    // The test's own clock, so the view's limit is the one it ships with.
    await page.clock.install();
    const view = await show(page, result([change(1), change(2)]), [plan("accept", ["edit-1"]), null, later([change(1)])]);
    await view.getByRole("button", { name: "Aceptar cambio 1" }).click();
    await expect.poll(async () => (await hostLog(page)).calls.length).toBe(2);

    await page.clock.fastForward(59_000);
    await expect(view.getByRole("button", { name: "Aceptando…" })).toBeDisabled();
    expect((await hostLog(page)).calls).toHaveLength(2);
    await page.clock.fastForward(2_000);

    await expect(view.locator("#status")).toHaveText("No se pudo confirmar si se guardó tu decisión. La lista ya está al día.");
    expect((await hostLog(page)).calls).toEqual([ask("accept", ["edit-1"]), ask("accept", ["edit-1"], PERMIT), reload]);
});

test("tells the model what was decided, where the application takes it, without the permit or any text of a change", async ({ page }) => {
    const words = { deleted_text: "trescientos", inserted_text: "quinientos", reason: "Importe acordado" };
    const view = await show(
        page,
        result([change(1, words), change(2, words)]),
        [plan("reject", ["edit-1"], [{ number: 2, edit_id: "edit-2" }]), decided("reject", 1, { closed_edit_ids: ["edit-2"] }), later([])],
        { serverTools: {}, updateModelContext: { text: {} } },
    );
    // Every text and attribute of the view.
    const drawn = () => view.locator("html").evaluate((root) => root.outerHTML);
    await view.getByRole("button", { name: "Rechazar cambio 1" }).click();
    await expect(view.getByRole("button", { name: "Confirmar" })).toBeVisible();
    await view.getByText("Diagnóstico").click();
    expect(await drawn()).not.toContain(PERMIT);
    expect((await hostLog(page)).notices).toEqual([]);

    await view.getByRole("button", { name: "Confirmar" }).click();

    await expect(view.locator("#status")).toContainText("Rechazaste 1 cambio.");
    expect(await drawn()).not.toContain(PERMIT);
    const { notices } = await hostLog(page);
    expect(notices).toEqual([{ content: [{ type: "text", text: expect.any(String) }] }]);
    const notice = notices[0].content[0].text;
    for (const part of ["accepted 0, rejected 1", "1 other change(s)", "document_id: document-alfa", '"Contrato Alfa.docx"', "New version: 5", "still pending: 0", "list_document_changes"]) expect(notice).toContain(part);
    for (const text of [PERMIT, "trescientos", "quinientos", "Importe acordado", "anticipo"]) expect(notice).not.toContain(text);
});
