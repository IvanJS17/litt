import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    GENERIC_FAILURE_MESSAGE,
    SUPPORT_EMAIL,
    UserVisibleError,
    buildSupportMailto,
    describeError,
    isNetworkError,
} from "./userError";

class FakeApiError extends Error {
    status: number;
    code: string | null;
    requestId: string | null;
    constructor(args: {
        message: string;
        status: number;
        code?: string | null;
        requestId?: string | null;
    }) {
        super(args.message);
        this.status = args.status;
        this.code = args.code ?? null;
        this.requestId = args.requestId ?? null;
    }
}

describe("SUPPORT_EMAIL", () => {
    it("is LiTT's support address, never upstream's", () => {
        expect(SUPPORT_EMAIL).toBe("soporte@asteroitt.com");
        expect(SUPPORT_EMAIL).not.toMatch(/mikeoss/i);
    });
});

describe("describeError", () => {

    it("tells a person who holds too much in progress to wait, and a retry is honest", () => {
        const described = describeError(
            new FakeApiError({
                message: "API error: 409",
                status: 409,
                code: "uploads_in_progress_limit",
            }),
        );
        expect(described.kind).toBe("conflict");
        expect(described.retryable).toBe(true);
        expect(described.message).toMatch(/uploads in progress/i);
        expect(described.message).toMatch(/wait for them to finish or cancel/i);
    });

    it("tells a person that the space is full, and offers no retry", () => {
        const described = describeError(
            new FakeApiError({
                message: "API error: 413",
                status: 413,
                code: "storage_quota_exceeded",
            }),
        );
        expect(described.kind).toBe("validation");
        expect(described.retryable).toBe(false);
        expect(described.supportable).toBe(false);
        expect(described.message).toMatch(/no storage space left/i);
        expect(described.message).toMatch(/administrator/i);
    });
    beforeEach(() => {
        vi.stubGlobal("navigator", { onLine: true, userAgent: "vitest" });
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("keeps the backend's 4xx detail because it is written for users", () => {
        const described = describeError(
            new FakeApiError({
                status: 400,
                message: "Password must be at most 72 characters.",
                code: "weak_password",
                requestId: "req-1",
            }),
            { action: "update your password" },
        );
        expect(described).toMatchObject({
            kind: "validation",
            title: "Couldn't update your password",
            message: "Password must be at most 72 characters.",
            retryable: false,
            supportable: false,
            status: 400,
            code: "weak_password",
            requestId: "req-1",
        });
    });

    it("drops trailing punctuation from the action title, in linear time", () => {
        const failure = new FakeApiError({ status: 500, message: "boom" });
        expect(describeError(failure, { action: " save the draft!.! " }).title).toBe(
            "Couldn't save the draft",
        );
        expect(describeError(failure, { action: "..." }).title).not.toMatch(/^Couldn't/);
        // A long run of "!" followed by anything else made /[.!]+$/ retry from
        // every "!" (~15 s here); vitest cannot time out a synchronous test,
        // so bound the elapsed time instead.
        const shouted = `${"!".repeat(100_000)}x`;
        const started = performance.now();
        expect(describeError(failure, { action: shouted }).title).toBe(`Couldn't ${shouted}`);
        expect(performance.now() - started).toBeLessThan(1_000);
    });

    it("never echoes a 5xx body and offers retry plus support", () => {
        const described = describeError(
            new FakeApiError({
                status: 500,
                message: "TypeError: Cannot read properties of undefined",
                code: "internal_error",
                requestId: "req-500",
            }),
        );
        expect(described.kind).toBe("server");
        expect(described.message).not.toMatch(/TypeError/);
        expect(described.message).toMatch(/Try again/);
        expect(described.retryable).toBe(true);
        expect(described.supportable).toBe(true);
        expect(described.requestId).toBe("req-500");
    });

    it("classifies a fetch TypeError as a network problem", () => {
        const described = describeError(new TypeError("Failed to fetch"), {
            action: "load documents",
        });
        expect(isNetworkError(new TypeError("Failed to fetch"))).toBe(true);
        expect(described.kind).toBe("network");
        expect(described.title).toBe("Couldn't load documents");
        expect(described.message).toMatch(/Check your connection/);
        expect(described.retryable).toBe(true);
    });

    it("reports offline before network when the browser says so", () => {
        vi.stubGlobal("navigator", { onLine: false, userAgent: "vitest" });
        const described = describeError(new TypeError("Failed to fetch"));
        expect(described.kind).toBe("offline");
        expect(described.message).toMatch(/offline/i);
    });

    it("does not call an ordinary TypeError a network error", () => {
        const described = describeError(
            new TypeError("Cannot read properties of null"),
        );
        expect(described.kind).toBe("unknown");
        expect(described.message).toBe(GENERIC_FAILURE_MESSAGE);
        expect(described.message).not.toMatch(/null/);
    });

    it("treats an aborted request as cancelled and not retryable", () => {
        const abort = new DOMException("The user aborted", "AbortError");
        const described = describeError(abort);
        expect(described.kind).toBe("aborted");
        expect(described.retryable).toBe(false);
        expect(described.supportable).toBe(false);
    });

    it.each([
        [401, "unauthenticated", /session has expired/i],
        [403, "forbidden", /permission/i],
        [404, "not_found", /no longer exists/i],
        [409, "conflict", /changed somewhere else/i],
        [413, "payload_too_large", /too large/i],
        [429, "rate_limited", /Too many requests/i],
        [503, "unavailable", /temporarily unavailable/i],
        [504, "timeout", /took too long/i],
    ] as const)(
        "maps HTTP %i with a bare status message to %s",
        (status, kind, pattern) => {
            const described = describeError(
                new FakeApiError({ status, message: `API error: ${status}` }),
            );
            expect(described.kind).toBe(kind);
            expect(described.message).toMatch(pattern);
            expect(described.message).not.toMatch(/API error/);
        },
    );

    it("lets a backend code override the status mapping", () => {
        const described = describeError(
            new FakeApiError({
                status: 400,
                code: "rate_limited",
                message: "Slow down.",
            }),
        );
        expect(described.kind).toBe("rate_limited");
        expect(described.retryable).toBe(true);
        // The backend's own wording still wins for a 4xx.
        expect(described.message).toBe("Slow down.");
    });

    it("prefers a call-site codeMessages entry over everything", () => {
        const described = describeError(
            new FakeApiError({
                status: 409,
                code: "name_taken",
                message: "duplicate key value violates unique constraint",
            }),
            { codeMessages: { name_taken: "A project with that name already exists." } },
        );
        expect(described.message).toBe(
            "A project with that name already exists.",
        );
    });

    it("shows a UserVisibleError verbatim and honours its retry flag", () => {
        const described = describeError(
            new UserVisibleError("Pick at least one file.", {
                kind: "validation",
                retryable: false,
            }),
        );
        expect(described.message).toBe("Pick at least one file.");
        expect(described.kind).toBe("validation");
        expect(described.retryable).toBe(false);
    });

    it("keeps a network UserVisibleError's own wording", () => {
        // The Word add-in names the server origin in its transport failures
        // ("...couldn't reach the server at http://localhost:3001"), which a
        // self-hoster needs. That only survives because an explicit
        // `kind: "network"` is classified without the message being replaced
        // by the generic line below.
        const described = describeError(
            new UserVisibleError(
                "LiTT couldn't reach the server at http://localhost:3001.",
                { kind: "network", retryable: true },
            ),
        );
        expect(described.message).toBe(
            "LiTT couldn't reach the server at http://localhost:3001.",
        );
        expect(described.kind).toBe("network");
        expect(described.retryable).toBe(true);
        expect(described.supportable).toBe(false);
    });

    it("replaces the message of anything named NetworkError", () => {
        // The counterpart of the rule above, and the reason the add-in's
        // transport error does NOT take that name: this path classifies by
        // name and always substitutes its own copy.
        const error = new Error("Load failed at http://localhost:3001");
        error.name = "NetworkError";
        const described = describeError(error);
        expect(described.kind).toBe("network");
        expect(described.message).not.toContain("Load failed");
    });

    it("uses the fallback only for unclassifiable failures", () => {
        expect(
            describeError(new Error("boom"), { fallback: "Couldn't load chats." })
                .message,
        ).toBe("Couldn't load chats.");
        expect(
            describeError(new FakeApiError({ status: 500, message: "x" }), {
                fallback: "Couldn't load chats.",
            }).message,
        ).not.toBe("Couldn't load chats.");
    });

    it("handles non-error throwables without crashing", () => {
        for (const value of [null, undefined, "string", 42, {}]) {
            const described = describeError(value);
            expect(described.kind).toBe("unknown");
            expect(described.message).toBe(GENERIC_FAILURE_MESSAGE);
        }
    });

    it("reads request ids from snake_case bodies as well", () => {
        const described = describeError({
            status: 500,
            message: "internal",
            request_id: "abc",
        });
        expect(described.requestId).toBe("abc");
    });
});

describe("buildSupportMailto", () => {
    beforeEach(() => {
        vi.stubGlobal("navigator", { onLine: true, userAgent: "TestBrowser/1" });
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("addresses support and carries the diagnostic fields", () => {
        const href = buildSupportMailto(
            {
                title: "Couldn't save the document",
                message: "Something went wrong on our side. Try again.",
                kind: "server",
                status: 500,
                code: "internal_error",
                requestId: "req-42",
            },
            {
                page: "https://litt.asteroitt.com/projects/1",
                product: "web",
                when: new Date("2026-09-17T10:00:00Z"),
            },
        );
        expect(href.startsWith(`mailto:${SUPPORT_EMAIL}?`)).toBe(true);
        const url = new URL(href);
        const params = new URLSearchParams(url.search);
        expect(params.get("subject")).toBe(
            "LiTT support: Couldn't save the document",
        );
        const body = params.get("body") ?? "";
        expect(body).toContain("Request ID: req-42");
        expect(body).toContain("Error code: internal_error");
        expect(body).toContain("HTTP status: 500");
        expect(body).toContain("Page: https://litt.asteroitt.com/projects/1");
        expect(body).toContain("Client: web");
        expect(body).toContain("Time: 2026-09-17T10:00:00.000Z");
        expect(body).toContain("Browser: TestBrowser/1");
        expect(href).not.toContain("+");
    });

    it("omits unknown fields instead of writing null", () => {
        const href = buildSupportMailto({
            title: "Connection problem",
            message: "m",
            kind: "network",
            status: null,
            code: null,
            requestId: null,
        });
        const body = new URLSearchParams(new URL(href).search).get("body") ?? "";
        expect(body).not.toMatch(/null|undefined/);
        expect(body).not.toContain("Request ID");
        expect(body).not.toContain("HTTP status");
    });
});

describe("support URL privacy", () => {
    it("omits query strings, fragments, and URL credentials", () => {
        const href = buildSupportMailto(describeError(new Error("internal")), {
            page: "https://user:password@app.example/auth/callback?code=secret#access_token=hidden",
        });
        const body = new URL(href).searchParams.get("body");
        expect(body).toContain("Page: https://app.example/auth/callback");
        expect(body).not.toMatch(/secret|hidden|password|user@/);
    });
});

describe("describeError for the fixed chat route and custom endpoints", () => {
    beforeEach(() => {
        vi.stubGlobal("navigator", { onLine: true, userAgent: "vitest" });
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it.each([
        [409, "chat_route_pinned", "validation", "This conversation is fixed to the model it was started with. Start a new conversation to use a different model."],
        [409, "chat_route_credential_unavailable", "validation", "The key this conversation was started with is no longer available. Start a new conversation with a key you can use."],
        [400, "chat_route_credential_required", "validation", "Choose which key this conversation should use."],
    ])("shows the server's own %s %s message without retry", (status, code, kind, message) => {
        const described = describeError(
            new FakeApiError({ status, code, message }),
            { action: "send your message" },
        );
        expect(described).toMatchObject({ kind, message, code, retryable: false, supportable: false });
    });

    // LiTT playbooks: a draft, and a copy with undecided changes, cannot be
    // fixed by retrying; a change proposed before its rule was edited can,
    // once the list is reloaded.
    it.each<[string, string, boolean, string]>([
        ["playbook_draft", "validation", false, "Este playbook es un borrador. Un editor debe marcarlo como listo antes de usarlo en revisiones."],
        ["playbook_changes_pending", "validation", false, "Este playbook tiene cambios propuestos sin decidir. Acepta o rechaza cada uno antes de marcarlo como listo."],
        ["playbook_model_empty", "validation", false, "Un playbook sin reglas no puede marcarse como modelo. Agrega al menos una regla."],
        ["playbook_change_stale", "conflict", true, "La regla cambió después de que se propuso este cambio. Recarga los cambios propuestos."],
        ["playbook_not_draft", "validation", false, "Solo un borrador puede recibir cambios propuestos. Usa este playbook como punto de partida para obtener una copia."],
        ["playbook_proposals_running", "conflict", true, "Se están calculando los cambios propuestos para este playbook. Espera a que terminen."],
        ["playbook_change_decided", "conflict", true, "Este cambio ya se decidió. Recarga los cambios propuestos."],
    ])("shows the server's own 409 %s message", (code, kind, retryable, message) => {
        const described = describeError(
            new FakeApiError({ status: 409, code, message }),
            { action: "run the review" },
        );
        expect(described).toMatchObject({ kind, message, code, retryable, supportable: false });
    });

    it("shows a rejected custom endpoint URL as a validation message", () => {
        const message =
            "A public https base URL (for example https://llm.example.com/v1) is required with an OpenAI-compatible endpoint key.";
        const described = describeError(
            new FakeApiError({ status: 400, message }),
            { action: "save your key" },
        );
        expect(described).toMatchObject({ kind: "validation", message, retryable: false });
    });
});

describe("describeError for an invitation the API refuses by code", () => {
    it("classifies a person who already belongs and a bad address as validation, never as retryable", () => {
        const member = describeError(
            new FakeApiError({
                message: "That person is already a member of this organization",
                status: 409,
                code: "invitation_already_member",
            }),
        );
        expect(member.kind).toBe("validation");
        expect(member.retryable).toBe(false);
        expect(member.code).toBe("invitation_already_member");
        expect(member.message).toBe("That person is already a member of this organization");

        const address = describeError(
            new FakeApiError({
                message: "A valid email address is required",
                status: 400,
                code: "invitation_email_invalid",
            }),
        );
        expect(address.kind).toBe("validation");
        expect(address.retryable).toBe(false);
    });
});

describe("the Terms refusal", () => {
    it("says to accept the current Terms in LiTT, from the code alone", () => {
        const refusal = new FakeApiError({ message: "Accept the current Terms in LiTT on the web to continue.", status: 403, code: "terms_acceptance_required" });
        expect(describeError(refusal).message).toBe("Accept the current Terms in LiTT on the web to continue.");
    });
});

describe("a declined second-factor verification", () => {
    it("is a refusal the person can fix: its sentence, no support hand-off and no retry", () => {
        const declined = new FakeApiError({ message: "MFA verification required", status: 403, code: "mfa_verification_required" });
        const described = describeError(declined, { action: "remove the mentor" });
        expect(described).toMatchObject({ kind: "forbidden", code: "mfa_verification_required", supportable: false, retryable: false });
        expect(described.message).toBe("MFA verification required"); // the API's own sentence in the source locale; the catalog has the Spanish one
        // Any other refusal keeps the support hand-off.
        expect(describeError(new FakeApiError({ message: "Forbidden", status: 403, code: "matter_write_required" })).supportable).toBe(true);
        expect(describeError(new FakeApiError({ message: "Forbidden", status: 403 })).supportable).toBe(true);
    });
});

describe("a limit that does not clear by trying again", () => {
    const LIMIT_CODES = ["firm_key_monthly_limit", "donna_monthly_cap", "donna_daily_cap"];
    it.each(LIMIT_CODES)("%s offers no retry, and says what it is", (code) => {
        const described = describeError(new FakeApiError({ message: "Límite alcanzado.", status: code.startsWith("donna") ? 429 : 409, code }));
        expect(described.retryable).toBe(false);
        expect(described.supportable).toBe(false);
    });

    it.each(LIMIT_CODES)("%s offers no support button even when the refusal arrives with no status", (code) => {
        const described = describeError(Object.assign(new Error("Límite alcanzado."), { code, userVisible: true }));
        expect(described.retryable).toBe(false);
        expect(described.supportable).toBe(false);
    });

    it("keeps the retry on a conflict that a retry can clear", () => {
        const described = describeError(new FakeApiError({ message: "A response is already being generated.", status: 409, code: "turn_in_progress" }));
        expect(described.retryable).toBe(true);
    });
});

describe("a code whose server sentence is Spanish", () => {
    const SPANISH_SENTENCE = "Alcanzaste el límite mensual de trabajo con la llave del despacho.";
    it("shows the English catalog sentence to an English reader, not the Spanish one", () => {
        const described = describeError(new FakeApiError({ message: SPANISH_SENTENCE, status: 409, code: "firm_key_monthly_limit" }));
        expect(described.message).toMatch(/^You have reached your monthly limit/);
        expect(described.message).not.toContain("Alcanzaste");
    });

    it.each(["donna_monthly_cap", "donna_daily_cap"])("does the same for %s", (code) => {
        const described = describeError(new FakeApiError({ message: "Límite alcanzado, en español.", status: 429, code }));
        expect(described.message).not.toContain("español");
    });

    it("still shows the server's own sentence for a code whose server sentence is English", () => {
        const described = describeError(new FakeApiError({ message: "A valid email address is required", status: 400, code: "invitation_email_invalid" }));
        expect(described.message).toBe("A valid email address is required");
    });

    it("says in words that a person in training does not assign, from the code alone", () => {
        const refused = new FakeApiError({ message: "API error: 403", status: 403, code: "assign_trainee" });
        const described = describeError(refused, { action: "assign the request" });
        expect(described.kind).toBe("forbidden");
        expect(described.message).toMatch(/training/i);
        expect(described.message).toMatch(/assign/i);
    });

    it("gives the codes of adding a person to a matter their own kind, from the code alone", () => {
        const kind = (status: number, code: string) => describeError(new FakeApiError({ message: `API error: ${status}`, status, code })).kind;
        expect(kind(403, "add_member_forbidden")).toBe("forbidden");
        expect(kind(400, "cannot_add_self")).toBe("validation");
        expect(kind(409, "already_member")).toBe("conflict");
    });
});
