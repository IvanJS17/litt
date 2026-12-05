import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "./fixtures";
import type { Page, Route } from "@playwright/test";

// «Mientras LiTT trabaja» (docs/training.md): the pupil sends the question at once,
// LiTT starts working, the stance is given in the card meanwhile, and the answer is
// shown only after the stance is stored. The API is answered from here; the turn's
// stream is a real held event stream (a local server) so the answer is genuinely
// absent from the page until the stance's PUT is answered. Layout is the real browser's.

test.use({ storageState: { cookies: [], origins: [] } });

const PROJECT_ID = "training-project";
const CHAT_ID = "training-chat";
const USER_MESSAGE_ID = "user-1";
const QUESTION = "Is termination of the lease justified?";
const STANCE =
    "I would first check whether the fifth clause allows termination for breach, then whether notice was given in writing.";
const ANSWER =
    "Termination is available only if the breach is substantial and the tenant was given written notice with a reasonable time to cure it.";
const PASANTE = {
    stage: "pasante",
    attempt_required: true,
    confidence_required: true,
    urgency_pass: null,
    modes: [],
    next_hint_level: null,
    counterpart_next_step: null,
};
const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
const frame = (data: object) => `data: ${JSON.stringify(data)}\n\n`;

/** A held event stream: the preparing frames now, the answer when `release()` is called. */
async function heldStream() {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const server: Server = createServer((_request, response) => {
        response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        response.write(frame({ type: "chat_id", chatId: CHAT_ID, assistantMessageId: "answer-1" }));
        response.write(frame({ type: "training_hold", state: "preparing", messageId: USER_MESSAGE_ID }));
        setTimeout(() => response.write(frame({ type: "training_hold", state: "ready", messageId: USER_MESSAGE_ID })), 400);
        void gate.then(() => {
            response.write(frame({ type: "training_hold", state: "released", messageId: USER_MESSAGE_ID }));
            response.write(frame({ type: "content_delta", text: ANSWER }));
            response.write("data: [DONE]\n\n");
            response.end();
        });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/stream`, release: () => release(), close: () => server.close() };
}

async function server(page: Page, stream: { url: string; release: () => void }) {
    const state = { sent: [] as Record<string, unknown>[], stances: [] as Record<string, unknown>[], answered: false };
    const chat = {
        id: CHAT_ID, title: "Lease termination", user_id: "trainee", project_id: PROJECT_ID,
        model: "claude-sonnet-5-5", created_at: "2026-11-25T00:00:00Z", is_owner: true, access_role: "owner",
    };
    await page.route(
        (url) => url.pathname.startsWith("/api/"),
        async (route) => {
            const request = route.request();
            const path = new URL(request.url()).pathname;
            const method = request.method();
            if (path === "/api/auth/session") return json(route, { user: { id: "trainee", email: "trainee@example.test" } });
            if (path === "/api/user/profile")
                return json(route, { onboardingComplete: true, displayName: "Trainee", lastSelectedChatModel: "claude-sonnet-5-5", apiKeyStatus: { claude: true }, creditsRemaining: 100 });
            if (path.startsWith("/api/models/")) return json(route, { models: [] });
            if (path === "/api/training/stage") return json(route, PASANTE);
            if (path === `/api/training-notes/turns/${USER_MESSAGE_ID}/attempt` && method === "PUT") {
                state.stances.push(request.postDataJSON());
                // The stance is stored: the held turn finds it and lets the answer out.
                stream.release();
                state.answered = true;
                return json(route, { id: "note-1", message_id: USER_MESSAGE_ID, chat_id: CHAT_ID });
            }
            if (path.startsWith("/api/training-notes/")) return json(route, { detail: "Training notes not found" }, 404);
            if (path === `/api/projects/${PROJECT_ID}`)
                return json(route, { id: PROJECT_ID, name: "Lease dispute", documents: [], folders: [], is_owner: false, access_role: "editor", user_id: "owner" });
            if (path === `/api/projects/${PROJECT_ID}/chats`) return json(route, state.answered ? [chat] : []);
            if (path === `/api/chat/${CHAT_ID}`)
                return json(route, {
                    chat, is_owner: true, access_role: "owner",
                    messages: state.answered
                        ? [{ id: USER_MESSAGE_ID, role: "user", content: QUESTION }, { id: "answer-1", role: "assistant", content: [{ type: "content", text: ANSWER }] }]
                        : [{ id: USER_MESSAGE_ID, role: "user", content: QUESTION }],
                });
            if (path === `/api/projects/${PROJECT_ID}/chat` && method === "POST") {
                state.sent.push(request.postDataJSON());
                return route.continue({ url: stream.url });
            }
            return json(route, []);
        },
    );
    return state;
}

const SIZES = [
    { name: "1440x900", width: 1440, height: 900 },
    { name: "390x844", width: 390, height: 844 },
];

for (const size of SIZES) {
    test(`the answer is shown only after the stance is given, at ${size.name}`, async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.setViewportSize({ width: size.width, height: size.height });
        const stream = await heldStream();
        const state = await server(page, stream);
        const shot = (name: string) =>
            process.env.TRAINING_SHOTS
                ? page.screenshot({ path: `${process.env.TRAINING_SHOTS}-${size.name}-${name}.png`, fullPage: false })
                : Promise.resolve(undefined);
        try {
            await page.goto(`/projects/${PROJECT_ID}/assistant/chat`);
            const input = page.getByPlaceholder("How can I help?");
            await expect(input).toBeVisible();
            await expect(page.getByText(/starts preparing the answer and, meanwhile, asks for your position/)).toBeVisible();
            await shot("1-before-sending");

            // 1. The question goes at once, with no stance and no waiting card.
            await input.fill(QUESTION);
            await input.press("Enter");
            await expect.poll(() => state.sent.length).toBe(1);
            expect(state.sent[0]).toMatchObject({ attempt_later: true });
            expect(state.sent[0]).not.toHaveProperty("attempt");
            expect(state.sent[0]).not.toHaveProperty("confidence");

            // 2. The server says it holds the answer: only then the card says LiTT is working.
            const position = page.getByRole("textbox", { name: "Your position" });
            await expect(position).toBeVisible();
            await expect(page.getByText(/LiTT is already working on your question/).or(page.getByText(/The answer is ready/))).toBeVisible();
            await expect(page.getByRole("button", { name: "Change my question" })).toHaveCount(0);
            await shot("2-working");
            await expect(page.getByText(/The answer is ready/)).toBeVisible();
            await shot("3-ready");

            // 3. The answer is genuinely not on the page while the stance is missing.
            await page.waitForTimeout(500);
            await expect(page.getByText("Termination is available only", { exact: false })).toHaveCount(0);
            expect(await page.evaluate(() => document.body.innerText)).not.toContain("Termination is available only");

            // 4. The position is incomplete: the button says what is missing and stores nothing.
            await page.getByRole("button", { name: "See the answer" }).click();
            await expect(page.getByRole("alert")).toContainText("write your full position");
            expect(state.stances).toHaveLength(0);
            await expect(page.getByText("Termination is available only", { exact: false })).toHaveCount(0);

            // 5. The stance is given; only then the answer arrives and the card is gone.
            await page.getByRole("radio", { name: "Pretty sure…" }).click();
            await position.fill(STANCE);
            await shot("4-stance-written");
            await page.getByRole("button", { name: "See the answer" }).click();
            await expect.poll(() => state.stances.length).toBe(1);
            expect(state.stances[0]).toMatchObject({ confidence: 3 });
            expect(String(state.stances[0].attempt)).toContain("fifth clause");
            await expect(page.getByText("Termination is available only", { exact: false })).toBeVisible();
            await expect(page.getByRole("textbox", { name: "Your position" })).toHaveCount(0);
            await shot("5-answer");
            expect(errors).toEqual([]);
        } finally {
            stream.close();
        }
    });
}
