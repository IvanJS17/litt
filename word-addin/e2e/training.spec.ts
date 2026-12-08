/**
 * LiTT training («Tu postura», docs/training.md) in the Word add-in: the composer
 * is a normal composer; sending a question from a pasante holds the send and
 * opens ONE card where they state their position; anybody else sees the composer
 * of today. The stage and the turn are mocked; no backend is used.
 */
import { test, expect } from "./support/fixtures";
import type { Page } from "@playwright/test";

const QUESTION = "¿En qué precepto se apoya la cláusula quinta?";
const ATTEMPT =
  "Creo que procede la rescisión por incumplimiento de la cláusula quinta.";

const POSITION = "Your position";
const STARTER = "Pretty sure…";
const REVEAL = "See the answer";
// The starter is written at the start of the position when it is chosen.
const WITH_STARTER = `Pretty sure ${ATTEMPT}`;
const positionField = (page: Page) => page.getByRole("textbox", { name: POSITION });

/** Sends the question: the card opens and the send is held. */
async function sendQuestion(page: Page, question = "¿Procede la rescisión?") {
  await page.getByPlaceholder("How can I help?").fill(question);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(positionField(page)).toBeVisible();
}

/** Gives the position in the card, starter first, and asks for the answer. */
async function givePosition(page: Page) {
  await page.getByRole("radio", { name: STARTER }).click();
  await positionField(page).fill(ATTEMPT);
  await page.getByRole("button", { name: REVEAL }).click();
}

/** The optional ways to practise (hint, round) are folded in one line: open it. */
async function openMore(page: Page) {
  const summary = page.getByText("More ways to practice", { exact: true });
  const details = page.getByTestId("word-training-more");
  if (!(await details.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await summary.click();
  }
}

test.beforeEach(async ({ addin }) => {
  addin.seedToken("test-jwt-token");
});

test("a pasante sends their approach and mark with the turn and sees the verdict in the thread", async ({
  addin,
  page,
}) => {
  await addin.mockApiJson("GET", "**/training/stage**", {
    stage: "pasante",
    attempt_required: true,
    confidence_required: true,
  });
  await addin.mockChatStream(["Procede la rescisión."], { chatId: "training-chat" });
  // The approach is not part of the message: it is a private note the server
  // keeps beside the turn, read once the turn has finished.
  await addin.mockApiJson("GET", "**/training-notes/chats/training-chat", {
    notes: [
      {
        id: "note-1",
        org_id: "org-1",
        trainee_user_id: "test-user-id",
        chat_id: "training-chat",
        message_id: "user-message-1",
        // The note keeps what was sent: the starter is part of the position.
        attempt: WITH_STARTER,
        contrast: "Coincide: la cláusula quinta sostiene la rescisión.",
        contrast_status: "ready",
        created_at: "2026-11-06T12:00:00Z",
        confidence: 3,
        verdict: "coincide",
        verdict_source: "contrast",
        effective_verdict: "parcial",
        right_for_wrong_reason: true,
        foundation: "weak",
        foundation_question: QUESTION,
      },
    ],
  });
  await addin.mockApiJson("PUT", "**/training-notes/note-1/foundation-answer", {
    id: "note-1",
    foundation_answer: "Por la cláusula quinta, que enumera la mora como causa.",
    foundation_answered_at: "2026-11-06T12:05:00Z",
  });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  // A normal composer: no field, no thermometer and no counter until the question is sent.
  await expect(positionField(page)).toHaveCount(0);
  await expect(page.getByRole("radiogroup")).toHaveCount(0);
  // No fixed line either (as on the web): the kind line speaks once there is a message.
  await expect(page.getByText("When you send, LiTT will ask for your position before it answers.")).toHaveCount(0);
  await sendQuestion(page);
  const field = positionField(page);
  const group = page.getByRole("radiogroup", { name: "How you say it (how sure you are)" });
  await expect(group.getByRole("radio")).toHaveCount(4);

  // «See the answer» never fails in silence: it says what is missing.
  await page.getByRole("button", { name: REVEAL }).click();
  await expect(page.getByRole("alert").filter({ hasText: "write your full position" })).toBeVisible();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  // A long enough position is not a send without the starter.
  await field.fill(ATTEMPT);
  await page.getByRole("button", { name: REVEAL }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Pick how you say it" })).toBeVisible();

  await group.getByRole("radio", { name: STARTER }).click();
  await expect(group.getByRole("radio", { name: STARTER })).toBeChecked();
  const request = page.waitForRequest("**/word-chat");
  await page.getByRole("button", { name: REVEAL }).click();
  const body = (await request).postDataJSON();
  expect(body.attempt).toBe(WITH_STARTER);
  expect(body.confidence).toBe(3);
  // «La respuesta primero»: the result is one folded line AFTER the answer,
  // never between the question and the answer.
  const strip = page.getByRole("region", { name: "Your position against the answer" });
  await expect(strip.getByText("Your conclusion matches, but its support doesn't.")).toBeVisible();
  const answerText = page.getByText("Procede la rescisión.", { exact: true });
  const questionText = page.getByText("¿Procede la rescisión?", { exact: true });
  const [questionBox, answerBox0, stripBox] = await Promise.all([
    questionText.boundingBox(),
    answerText.boundingBox(),
    strip.boundingBox(),
  ]);
  expect(questionBox!.y + questionBox!.height).toBeLessThanOrEqual(answerBox0!.y + 1);
  expect(answerBox0!.y + answerBox0!.height).toBeLessThanOrEqual(stripBox!.y + 1);
  await expect(strip.getByRole("button", { name: "See where" })).toHaveAttribute("aria-expanded", "false");
  await strip.getByRole("button", { name: "See where" }).click();
  const note = page.getByRole("region", { name: "Private training notes" });
  await expect(note.getByText("The position you sent", { exact: true })).toBeVisible();
  await expect(note.getByText(WITH_STARTER, { exact: true })).toBeVisible();
  await expect(note.getByText("How you said it: Pretty sure…")).toBeVisible();
  await expect(
    note.getByText("Coincide: la cláusula quinta sostiene la rescisión."),
  ).toBeVisible();
  await expect(note.getByText("Partly matches")).toBeVisible();
  // One sentence, not two: the «why» line carries it, the old one is gone.
  await expect(note.getByText(/the reason you gave isn't enough to support it/)).toBeVisible();
  await expect(note.getByText("Right for the wrong reason.")).toHaveCount(0);
  await expect(note.getByText(QUESTION)).toBeVisible();
  // Only the note carries the approach; the thread shows it once.
  await expect(page.getByText(WITH_STARTER, { exact: true })).toHaveCount(1);
  // The card goes with the send: the next position starts afresh.
  await expect(positionField(page)).toHaveCount(0);

  // «Answer here» answers in the note: the composer is not touched and no turn is made.
  const reply = note.getByRole("button", { name: "Answer the question about your basis here" });
  // The floating composer must not cover the button the note offers: the detail is
  // taller than what the short pane leaves above the composer, so the person goes
  // to it (here by focusing it, as Tab does) and the pane scrolls it clear.
  await reply.focus();
  await expect
    .poll(() =>
      reply.evaluate((button) => {
        const box = button.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return button.contains(hit);
      }),
    )
    .toBe(true);
  await expect(note.getByRole("button", { name: /Reply/ })).toHaveCount(0);
  await reply.click();
  const answerBox = note.getByRole("textbox", { name: "Your answer to this question" });
  await expect(answerBox).toBeFocused();
  // No card, no starters: the answer has its own box and no turn is made.
  await expect(positionField(page)).toHaveCount(0);
  // The floating composer must not cover the box's buttons either.
  const save = note.getByRole("button", { name: "Save answer" });
  await expect.poll(() => isClear(save)).toBe(true);
  await save.click();
  await expect(note.getByRole("alert")).toHaveText("Write your answer to save it, or press Cancel.");
  const saved = page.waitForRequest(
    (request) => request.method() === "PUT" && request.url().includes("/training-notes/note-1/foundation-answer"),
  );
  await answerBox.fill("Por la cláusula quinta, que enumera la mora como causa.");
  await expect.poll(() => isClear(save)).toBe(true);
  await save.click();
  expect((await saved).postDataJSON()).toEqual({
    answer: "Por la cláusula quinta, que enumera la mora como causa.",
  });
  await expect(
    note.getByText("Answer saved. Your mentor will see it in your review."),
  ).toBeVisible();
  await expect(positionField(page)).toHaveCount(0);
});

test("the thermometer is asked only when the server asks for it", async ({
  addin,
  page,
}) => {
  // A server older than layer 3 sends no `confidence_required`.
  await addin.mockApiJson("GET", "**/training/stage**", { stage: "pasante" });
  await addin.mockChatStream(["Procede la rescisión."]);
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  await sendQuestion(page);
  await expect(page.getByRole("radiogroup")).toHaveCount(0);
  await positionField(page).fill(ATTEMPT);
  const request = page.waitForRequest("**/word-chat");
  await page.getByRole("button", { name: REVEAL }).click();
  const body = (await request).postDataJSON();
  expect(body.attempt).toBe(ATTEMPT);
  expect(body).not.toHaveProperty("confidence");
});

test("anybody without a pasante stage sees the composer of today", async ({
  addin,
  page,
}) => {
  await addin.mockChatStream(["Answer."]);
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  await expect(positionField(page)).toHaveCount(0);
  await page.getByPlaceholder("How can I help?").fill("¿Procede la rescisión?");
  const request = page.waitForRequest("**/word-chat");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(positionField(page)).toHaveCount(0);
  const sent = (await request).postDataJSON();
  expect(sent).not.toHaveProperty("attempt");
  expect(sent).not.toHaveProperty("confidence");
});

test("a refused turn brings the thermometer and keeps what the pasante wrote", async ({
  addin,
  page,
}) => {
  // The pane opened before the mentor switched the thermometer on: the stage
  // it read asks for the approach only.
  let confidenceRequired = false;
  await page.route("**/training/stage**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        stage: "pasante",
        attempt_required: true,
        confidence_required: confidenceRequired,
      }),
    }),
  );
  await addin.mockChatStream(["Procede la rescisión."], { chatId: "refused-chat" });
  // Routes run newest first: this one sees the turn before the stream mock.
  let refusals = 0;
  const bodies: Array<Record<string, unknown>> = [];
  await page.route("**/word-chat", (route, request) => {
    if (request.method() !== "POST") return route.fallback();
    const body = request.postDataJSON() as Record<string, unknown>;
    bodies.push(body);
    if (!("confidence" in body)) {
      refusals += 1;
      confidenceRequired = true;
      return route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({
          error: "Mark how sure you are of your approach.",
          code: "training_confidence_required",
        }),
      });
    }
    return route.fallback();
  });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  const prompt = page.getByPlaceholder("How can I help?");
  await sendQuestion(page);
  const field = positionField(page);
  await expect(page.getByRole("radiogroup")).toHaveCount(0);
  await field.fill(ATTEMPT);
  await page.getByRole("button", { name: REVEAL }).click();

  // The starters appear and nothing the person wrote is lost.
  const group = page.getByRole("radiogroup", { name: "How you say it (how sure you are)" });
  await expect(group.getByRole("radio")).toHaveCount(4);
  await expect(prompt).toHaveValue("¿Procede la rescisión?");
  await expect(field).toHaveValue(ATTEMPT);
  expect(refusals).toBe(1);

  // And the next send, with the starter, goes through.
  await group.getByRole("radio", { name: STARTER }).click();
  await page.getByRole("button", { name: REVEAL }).click();
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies[1]?.attempt).toBe(WITH_STARTER);
  expect(bodies[1]?.confidence).toBe(3);
  await expect(prompt).toHaveValue("");
});

test("a refused turn puts back the attached document (once) and the playbook", async ({
  addin,
  page,
}) => {
  let confidenceRequired = false;
  await page.route("**/training/stage**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        stage: "pasante",
        attempt_required: true,
        confidence_required: confidenceRequired,
      }),
    }),
  );
  await addin.mockApiJson("GET", "**/library/files?*", { documents: [], folders: [] });
  await addin.mockApiJson("GET", "**/library/templates?*", {
    documents: [
      {
        id: "template-1",
        filename: "NDA template.docx",
        file_type: "docx",
        size_bytes: 2048,
        created_at: "2026-08-08T00:00:00Z",
      },
    ],
    folders: [],
  });
  const PLAYBOOK_ID = "5d0c1c7e-8f0e-4c55-9a43-3c1d2f9f6b10";
  await page.route("**/playbooks?*", (route, request) =>
    request.method() !== "GET"
      ? route.fallback()
      : route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([
            {
              id: PLAYBOOK_ID,
              name: "NDA review",
              description: "Mutual NDAs",
              content: { documentTypes: ["NDA"] },
            },
          ]),
        }),
  );
  await addin.mockChatStream(["Procede."], { chatId: "restore-chat" });
  const bodies: Array<{ messages: Array<Record<string, unknown>> } & Record<string, unknown>> = [];
  await page.route("**/word-chat", (route, request) => {
    if (request.method() !== "POST") return route.fallback();
    const body = request.postDataJSON() as (typeof bodies)[number];
    bodies.push(body);
    if (!("confidence" in body)) {
      confidenceRequired = true;
      return route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({
          error: "Mark how sure you are of your approach.",
          code: "training_confidence_required",
        }),
      });
    }
    return route.fallback();
  });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  await page.getByRole("button", { name: "Add documents" }).click();
  await page.getByRole("menuitem", { name: "Web files" }).click();
  const files = page.getByRole("dialog", { name: "Add Documents" });
  await files.getByRole("button", { name: "Templates" }).click();
  await files.getByRole("button", { name: /NDA template\.docx/ }).click();
  await files.getByRole("button", { name: "Confirm" }).click();
  await page.getByRole("button", { name: "Add documents" }).click();
  await page.getByRole("menuitem", { name: "Playbooks" }).click();
  const playbooks = page.getByRole("dialog", { name: "Add playbook" });
  await playbooks.getByRole("button", { name: /NDA review/ }).click();
  await playbooks.getByRole("button", { name: "Use" }).click();

  const composer = page.getByTestId("chat-input");
  const document = composer.getByRole("button", { name: "Remove document NDA template.docx" });
  const playbook = composer.getByRole("button", { name: "Deactivate the playbook NDA review" });
  await expect(document).toHaveCount(1);
  await expect(playbook).toHaveCount(1);

  await sendQuestion(page);
  await positionField(page).fill(ATTEMPT);
  await page.getByRole("button", { name: REVEAL }).click();

  // The starters appear; the document is back once, and so is the playbook.
  const group = page.getByRole("radiogroup", { name: "How you say it (how sure you are)" });
  await expect(group.getByRole("radio")).toHaveCount(4);
  await expect(document).toHaveCount(1);
  await expect(playbook).toHaveCount(1);

  await group.getByRole("radio", { name: STARTER }).click();
  await page.getByRole("button", { name: REVEAL }).click();
  await expect.poll(() => bodies.length).toBe(2);
  const last = bodies[1]!.messages.at(-1) as { files?: unknown; playbook?: unknown };
  expect(last.files).toEqual([{ filename: "NDA template.docx", document_id: "template-1" }]);
  expect(last.playbook).toEqual({ id: PLAYBOOK_ID, title: "NDA review" });
});

// ── The note and the floating composer ───────────────────────────────────
// A short pane: the composer (with the card while it is open) covers most of it, so a
// tall note's «Answer here» only clears the composer if the thread is scrolled for it.

const LONG_ANSWER = Array.from(
  { length: 30 },
  (_, index) =>
    `Paragraph ${index + 1}: the clause supports the termination for breach and the analysis continues at length.`,
).join("\n\n");

function turnNote(status: "pending" | "ready") {
  return {
    id: "note-1",
    org_id: "org-1",
    trainee_user_id: "test-user-id",
    chat_id: "scroll-chat",
    message_id: "user-message-1",
    attempt: ATTEMPT,
    contrast: status === "ready" ? "Coincide: la cláusula quinta sostiene la rescisión. ".repeat(6) : null,
    contrast_status: status,
    created_at: "2026-11-06T12:00:00Z",
    confidence: 3,
    ...(status === "ready"
      ? {
          verdict: "coincide",
          verdict_source: "contrast",
          effective_verdict: "parcial",
          right_for_wrong_reason: true,
          foundation: "weak",
          foundation_question: QUESTION.repeat(3),
        }
      : {}),
  };
}

async function openNotedTurn(
  addin: import("./support/fixtures").Addin,
  page: import("@playwright/test").Page,
  notes: () => Promise<unknown> | unknown,
) {
  await page.setViewportSize({ width: 420, height: 600 });
  await addin.mockApiJson("GET", "**/training/stage**", {
    stage: "pasante",
    attempt_required: true,
    confidence_required: true,
  });
  await addin.mockChatStream([LONG_ANSWER], { chatId: "scroll-chat" });
  await page.route("**/training-notes/chats/scroll-chat", async (route) => {
    const body = await notes();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ notes: [body] }),
    });
  });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();
  await sendQuestion(page);
  await givePosition(page);
  await expect(page.getByText("Paragraph 30:")).toBeAttached();
}

const scrollTopOf = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const scroller = [...document.querySelectorAll<HTMLElement>("div")].find(
      (element) =>
        element.scrollHeight > element.clientHeight + 1 &&
        /auto|scroll/.test(getComputedStyle(element).overflowY) &&
        element.querySelector("[data-message-id]"),
    );
    return scroller ? Math.round(scroller.scrollTop) : -1;
  });

// A wheel scroll animates in WebKit: `scrollTop` is already past a threshold
// while the scroll is still running, and a later frame of it overrides a
// focus scroll made meanwhile. Resolve once the position has held across
// frames in two consecutive reads.
async function scrollSettled(page: import("@playwright/test").Page) {
  let previous: number | undefined;
  await expect
    .poll(async () => {
      const before = await scrollTopOf(page);
      await page.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      );
      const after = await scrollTopOf(page);
      const held = before === after && after === previous;
      previous = after;
      return held;
    })
    .toBe(true);
}

const isClear = (button: import("@playwright/test").Locator) =>
  button.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    return element.contains(hit);
  });

test("a result that grows from pending to ready keeps its place, and its detail opens above the composer", async ({
  addin,
  page,
}) => {
  let ready = false;
  await openNotedTurn(addin, page, () => turnNote(ready ? "ready" : "pending"));
  const strip = page.getByRole("region", { name: "Your position against the answer" });
  await expect(strip.getByRole("status")).toHaveText("LiTT is comparing your position with the answer…");
  const waiting = await strip.boundingBox();
  ready = true;
  // The pending note polls every 5 s.
  await expect(strip.getByText("Your conclusion matches, but its support doesn't.")).toBeVisible({ timeout: 15_000 });
  const arrived = await strip.boundingBox();
  // The line keeps its slot: neither the top nor the height of the strip changes.
  expect(Math.abs(arrived!.y - waiting!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(arrived!.height - waiting!.height)).toBeLessThanOrEqual(1);
  // Opening the detail is the person's own action; it brings the question above the composer.
  // From the keyboard: the strip is at the end of a long answer, under the floating
  // composer, and WebKit never finds a pointer target there that holds still.
  await strip.getByRole("button", { name: "See where" }).focus();
  await page.keyboard.press("Enter");
  const reply = page
    .getByRole("region", { name: "Private training notes" })
    .getByRole("button", { name: "Answer the question about your basis here" });
  await expect(reply).toBeVisible();
  // The detail is taller than what the short pane leaves above the composer:
  // the person goes to the button (focus, as Tab does) and the pane scrolls it clear.
  await reply.focus();
  await expect.poll(() => isClear(reply)).toBe(true);
});

test("a person reading further down is not pulled back when the note arrives or grows", async ({
  addin,
  page,
}) => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await openNotedTurn(addin, page, async () => {
    await gate;
    return turnNote("ready");
  });
  // The answer is long and the person is reading it a little below the top
  // of the turn when the note arrives, taller than that: it must not move them.
  await page.waitForTimeout(1500);
  await page.mouse.move(200, 120);
  await page.mouse.wheel(0, 60);
  await expect.poll(() => scrollTopOf(page)).toBeGreaterThan(30);
  await page.waitForTimeout(400);
  const before = await scrollTopOf(page);
  release();
  await expect(
    page.getByRole("region", { name: "Your position against the answer" }),
  ).toBeAttached();
  await page.waitForTimeout(800);
  expect(await scrollTopOf(page)).toBe(before);
});

test("tabbing to a control under the composer scrolls it into view and stays there", async ({
  addin,
  page,
}) => {
  await openNotedTurn(addin, page, () => turnNote("ready"));
  // Opened from the keyboard: the strip sits at the end of a long answer, under the
  // floating composer until the pane is scrolled, and a pointer click would wait for that.
  const toggle = page
    .getByRole("region", { name: "Your position against the answer" })
    .getByRole("button", { name: "See where" });
  await toggle.focus();
  await page.keyboard.press("Enter");
  const note = page.getByRole("region", { name: "Private training notes" });
  const reply = note.getByRole("button", { name: "Answer the question about your basis here" });
  await expect(reply).toBeVisible();
  // The person went down to read the answer, then tabs back to the note.
  await page.mouse.move(200, 120);
  await page.mouse.wheel(0, 1200);
  await expect.poll(() => scrollTopOf(page)).toBeGreaterThan(300);
  await scrollSettled(page);
  // A keyboard user's way there: Tab, from wherever focus is, to the control.
  // A click on the answer text gives the page the keyboard, as it would.
  await page.mouse.click(200, 120);
  for (let step = 0; step < 40; step += 1) {
    if (await reply.evaluate((node) => node === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(reply).toBeFocused();
  await expect.poll(() => isClear(reply)).toBe(true);
  const settled = await scrollTopOf(page);
  await page.waitForTimeout(600);
  expect(await scrollTopOf(page)).toBe(settled);
});

// --- Hints and the counterparty's lawyer (layer 3, card 7) ---

type StageState = {
  modes: string[];
  next_hint_level: number | null;
  counterpart_next_step: number | null;
};

/** The stage the server answers, counted again on every read, as it would. */
async function mockModesStage(
  page: import("@playwright/test").Page,
  state: () => StageState,
) {
  const urls: string[] = [];
  await page.route("**/training/stage**", (route, request) => {
    urls.push(request.url());
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        stage: "pasante",
        attempt_required: true,
        confidence_required: true,
        ...state(),
      }),
    });
  });
  return urls;
}

test("a hint is asked from the card, on the FIRST question too: no turn, the question and the position stay, three rungs, one ladder", async ({
  addin,
  page,
}) => {
  let rung: number | null = 1;
  await mockModesStage(page, () => ({
    // A hint is no turn mode: the ladder's next rung says it is open.
    modes: ["counterpart"],
    next_hint_level: rung,
    counterpart_next_step: 1,
  }));
  await addin.mockChatStream(["Mira qué figura está en juego."], { chatId: "hint-chat" });
  const asked: Record<string, unknown>[] = [];
  await page.route("**/training-notes/hints", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    asked.push(body);
    const step = asked.length;
    rung = step < 3 ? step + 1 : null;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: `h${step}`,
        step,
        text: `Pista número ${step}, con **negritas**.`,
        next_hint_level: rung,
        // Only the first one starts the chat: the server made it, empty and pinned.
        ...(step === 1 ? { chat_id: "hint-chat", model: "gpt-6-luna" } : {}),
      }),
    });
  });
  const turns: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/word-chat")) turns.push(request.url());
  });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  // The FIRST question has no chat yet: the card offers the hint all the same.
  const question = "¿Procede la rescisión por falta de pago?";
  await sendQuestion(page, question);
  const hint = page.getByRole("button", { name: "Ask for a hint" });
  await expect(hint).toBeVisible();
  await expect(page.getByText("If you don't know where to start, there's a hint.")).toBeVisible();

  // A hint needs the position, and no mark: said, not failed in silence.
  await hint.click();
  await expect(page.getByRole("alert").filter({ hasText: "To ask for a hint" })).toBeVisible();
  const field = positionField(page);
  await field.fill(ATTEMPT);
  await hint.click();
  await expect(page.getByText("Hint 1 of 3")).toBeVisible();
  // No chat id: it says where the server starts the chat (the open document) and the model to pin.
  expect(asked[0]).toMatchObject({ surface: "word", attempt: ATTEMPT, question });
  expect(asked[0]?.chat_id).toBeUndefined();
  expect(typeof asked[0]?.document_id).toBe("string");
  await expect(page.getByRole("button", { name: "Show hint 2 of 3" })).toBeVisible();
  await expect(page.getByText("Want another one?")).toBeVisible();

  // Nothing was sent as a turn, and nothing was eaten: the question and the position are where they were.
  await expect(page.getByPlaceholder("How can I help?")).toHaveValue(question);
  await expect(field).toHaveValue(ATTEMPT);
  expect(turns).toEqual([]);

  // The next ones come from the same card on the chat the first one started; the ladder used up says so.
  await page.getByRole("button", { name: "Show hint 2 of 3" }).click();
  await expect(page.getByText("Hint 2 of 3")).toBeVisible();
  expect(asked[1]).toEqual({ chat_id: "hint-chat", attempt: ATTEMPT, question });
  await page.getByRole("button", { name: "Show hint 3 of 3" }).click();
  await expect(page.getByText("Hint 3 of 3")).toBeVisible();
  await expect(page.getByRole("button", { name: /Show hint|Ask for a hint/ })).toHaveCount(0);
  await expect(page.getByText("You've used all 3 hints.")).toBeVisible();
  await expect(page.getByPlaceholder("How can I help?")).toHaveValue(question);
  expect(turns).toEqual([]);

  // The question is then sent as a plain turn into the chat the hints were counted on.
  const request = page.waitForRequest("**/word-chat");
  await givePosition(page);
  const sent = (await request).postDataJSON();
  expect(sent.chat_id).toBe("hint-chat");
  expect(sent.training_mode).toBeUndefined();
  await expect(page.getByText("Mira qué figura está en juego.")).toBeVisible();
});

test("a counterparty round waits for the position, takes its turns and is closed with a line of its own", async ({
  addin,
  page,
}) => {
  let turns = 0;
  await mockModesStage(page, () => ({
    modes: [
      ...(turns < 3 ? ["counterpart"] : []),
      ...(turns > 0 ? ["counterpart_close"] : []),
    ],
    next_hint_level: 1,
    counterpart_next_step: turns < 3 ? turns + 1 : null,
  }));
  await addin.mockChatStream(["1. La cláusula no exige aviso."], { chatId: "round-chat" });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  // Inside the composer sheet, folded: a quiet action next to the composer.
  await openMore(page);
  const round = page.getByRole("button", {
    name: "Test it against the counterparty's lawyer",
  });
  await expect(page.getByText("Turn 1 of 3 in this round.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Close the round" })).toHaveCount(0);
  await page.getByPlaceholder("How can I help?").fill("Procede por el impago.");
  await round.click();
  // The round is held until the position is given; the card opens.
  await expect(positionField(page)).toBeVisible();
  await expect(page.getByRole("region", { name: /Before you see the answer/ }).getByRole("button", { name: "Test it against the counterparty's lawyer" })).toHaveCount(0);
  turns = 1;
  let request = page.waitForRequest("**/word-chat");
  // A round turn asks for the answer to the objection, and its button says so.
  await page.getByRole("radio", { name: STARTER }).click();
  await positionField(page).fill(ATTEMPT);
  await page.getByRole("button", { name: "Send my answer" }).click();
  let body = (await request).postDataJSON();
  expect(body.training_mode).toBe("counterpart");
  expect(body.confidence).toBe(3);

  // A round turn is a whole turn: the next owes its own position.
  await openMore(page);
  await expect(page.getByText("Turn 2 of 3 in this round.")).toBeVisible();
  await expect(positionField(page)).toHaveCount(0);
  const close = page.getByRole("button", { name: "Close the round" });
  await expect(close).toBeVisible();
  request = page.waitForRequest("**/word-chat");
  await close.click();
  // Closing the round asks for no position: it goes with its own line.
  await expect(positionField(page)).toHaveCount(0);
  body = (await request).postDataJSON();
  expect(body.training_mode).toBe("counterpart_close");
  expect(body.attempt).toBeUndefined();
  expect(body.messages.at(-1).content).toBe(
    "I'm closing the round with the counterparty's lawyer.",
  );
});

test("level 2: a round already open keeps its next turn and its close, and neither asks for a position", async ({
  addin,
  page,
}) => {
  await page.route("**/training/stage**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        stage: "pasante",
        attempt_required: true,
        confidence_required: true,
        verification_allowed: true,
        level: 2,
        criterion_attempt_owed: false,
        modes: ["counterpart", "counterpart_close"],
        next_hint_level: null,
        counterpart_next_step: 2,
      }),
    }),
  );
  await addin.mockChatStream(["2. Falta la notificación."], { chatId: "round2-chat" });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  await openMore(page);
  await expect(page.getByText("Turn 2 of 3 in this round.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Close the round" })).toBeVisible();
  await page.getByPlaceholder("Answer opposing counsel's objection…").fill("Respondo la primera objeción.");
  const request = page.waitForRequest("**/word-chat");
  // With the round open the button names the turn it answers.
  await page.getByRole("button", { name: "Reply to opposing counsel (turn 2 of 3)" }).click();
  const body = (await request).postDataJSON();
  expect(body.training_mode).toBe("counterpart");
  expect(body.attempt).toBeUndefined();
  await expect(positionField(page)).toHaveCount(0);
});

test("a chat kept on this device only is offered no hint and no round", async ({
  addin,
  page,
}) => {
  const urls = await mockModesStage(page, () => ({
    modes: ["counterpart"],
    next_hint_level: 1,
    counterpart_next_step: 1,
  }));
  await addin.mockChatStream(["Answer."]);
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();
  await openMore(page);
  await expect(page.getByRole("button", { name: "Test it against the counterparty's lawyer" })).toBeVisible();

  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await page.getByRole("switch", { name: "Save chats in the cloud" }).click();
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("menuitem", { name: "Assistant" }).click();

  await sendQuestion(page);
  await expect(page.getByRole("button", { name: "Ask for a hint" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Test it against the counterparty's lawyer" })).toHaveCount(0);
  await expect(page.getByText("More ways to practice", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Help for this turn" })).toHaveCount(0);
  expect(urls.at(-1)).toContain("storage=local");
  expect(urls.at(-1)).not.toContain("chat_id=");
});

const CRITERION = {
  id: "crit-1",
  kind: "criterio",
  practice: "laboral",
  topic: "Prescripción de la rescisión",
  position: "En este despacho se cuenta desde que el patrón conoce la falta.",
  author_name: "Ana Torres",
  playbook_id: null,
  rule_id: null,
  created_at: "2026-11-01T12:00:00Z",
};

test("the criteria the assistant consulted are shown under the answer, with their author", async ({
  addin,
  page,
}) => {
  await addin.mockApiJson("GET", "**/training/stage**", { stage: "junior" });
  await addin.mockChatStream(["Procede la rescisión."], {
    chatId: "criteria-chat",
    firmCriteria: [
      {
        call_id: "call-1",
        practice: "laboral",
        topic: "prescripción",
        criteria: [CRITERION],
        truncated: false,
      },
    ],
  });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();
  await page.getByPlaceholder("How can I help?").fill("¿Prescribió la acción?");
  await page.getByRole("button", { name: "Send" }).click();

  const panel = page.getByTestId("firm-criteria-consulted");
  await expect(panel).toBeVisible();
  await expect(panel.getByText("1 criterion consulted")).toBeVisible();
  await panel.getByText("1 criterion consulted").click();
  await expect(panel.getByText("Prescripción de la rescisión")).toBeVisible();
  await expect(panel.getByText(/According to Ana Torres/)).toBeVisible();
  await expect(panel.getByText(/They are not law/)).toBeVisible();
});

test("the consulted criteria read in Spanish and say so when the firm wrote none", async ({
  addin,
  page,
}) => {
  await page.addInitScript(() => window.localStorage.setItem("litt.locale", "es-MX"));
  await addin.mockApiJson("GET", "**/training/stage**", { stage: "junior" });
  await addin.mockChatStream(["Respuesta."], {
    chatId: "criteria-chat-es",
    firmCriteria: [
      { call_id: "call-2", practice: null, topic: "mora", criteria: [], truncated: false },
    ],
  });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();
  await page.getByTestId("chat-input").locator("textarea").fill("¿Hay mora?");
  await page.getByTestId("chat-send").click();

  const panel = page.getByTestId("firm-criteria-consulted");
  await expect(panel).toBeVisible();
  await panel.locator("summary").click();
  await expect(panel.getByText("Tu despacho no ha escrito un criterio sobre este tema.")).toBeVisible();
});

/** Leaves the card and goes back to the question. */
async function fixtureBack(page: Page) {
  await page.getByRole("button", { name: "Change my question" }).click();
  await expect(positionField(page)).toHaveCount(0);
}

test("a review task is proposed from the text and sent without a position, and one click turns it into a judgment question", async ({
  addin,
  page,
}) => {
  await addin.mockApiJson("GET", "**/training/stage**", {
    stage: "pasante",
    attempt_required: true,
    confidence_required: true,
    verification_allowed: true,
  });
  await addin.mockChatStream(["Revisé el contrato."], { chatId: "review-chat" });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  const box = page.getByPlaceholder("How can I help?");
  await box.fill("Check the spelling and the typos in the lease");
  const line = page.getByRole("status").filter({ hasText: "Review task: no position needed" });
  await expect(line).toBeVisible();
  await expect(line).toContainText("LiTT suggests it because of");

  // One click and the position is asked again, when the question is sent.
  await line.getByRole("button", { name: "It's a judgment question" }).click();
  await page.getByRole("button", { name: "Send" }).click();
  await expect(positionField(page)).toBeVisible();
  await fixtureBack(page);
  await page.getByRole("status").getByRole("button", { name: "It's a review task" }).click();
  await expect(positionField(page)).toHaveCount(0);

  const request = page.waitForRequest("**/word-chat");
  await page.getByRole("button", { name: "Send" }).click();
  const body = (await request).postDataJSON();
  expect(body.message_kind).toBe("verification");
  expect(body).not.toHaveProperty("attempt");
  expect(body).not.toHaveProperty("confidence");
});

test("without the option there is no line and the position is asked as before", async ({
  addin,
  page,
}) => {
  await addin.mockApiJson("GET", "**/training/stage**", {
    stage: "pasante",
    attempt_required: true,
    confidence_required: true,
    verification_allowed: false,
  });
  await addin.mockChatStream(["Respuesta."]);
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  await sendQuestion(page, "Check the spelling and the typos in the lease");
  await expect(page.getByRole("status").filter({ hasText: "Review task" })).toHaveCount(0);
});

test("level 2: the chat's second question opens no block, says why, and the pasante can state a position anyway", async ({
  addin,
  page,
}) => {
  let owed = true;
  await page.route("**/training/stage**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        stage: "pasante",
        attempt_required: true,
        confidence_required: true,
        verification_allowed: true,
        level: 2,
        criterion_attempt_owed: owed,
      }),
    }),
  );
  await addin.mockChatStream(["Procede."], { chatId: "level-chat" });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  // First question: the position is owed, as at level 1.
  await sendQuestion(page);
  const first = page.waitForRequest("**/word-chat");
  await givePosition(page);
  expect((await first).postDataJSON().attempt).toBe(ATTEMPT);

  // The chat now holds one: the server stops owing it.
  owed = false;
  await page.getByPlaceholder("How can I help?").fill("¿Y si subarrendó?");
  await expect(page.getByText(/^Level 2: you already stated your position/)).toBeVisible({ timeout: 10_000 });
  await expect(positionField(page)).toHaveCount(0);
  await page.getByRole("button", { name: "State my position anyway" }).click();
  await expect(positionField(page)).toBeVisible();
  await expect(page.getByText(/^Level 2: you already stated your position/)).toHaveCount(0);
});

// --- The training lines live inside the composer sheet (audit t_7782b41f, row 4) ---

const PANE = { width: 350, height: 720 };

test("at 350 px the training lines sit inside the composer sheet, one at a time, with the extras folded", async ({
  addin,
  page,
}) => {
  await page.setViewportSize(PANE);
  await mockModesStage(page, () => ({
    verification_allowed: true,
    modes: ["counterpart"],
    next_hint_level: 1,
    counterpart_next_step: 1,
  }));
  await addin.mockChatStream(["Answer."]);
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  const sheet = page.getByTestId("chat-input");
  const lines = page.getByTestId("word-training-lines");
  // Empty composer: no fixed line about sending (the kind line speaks once there is a message); the round is folded.
  await expect(lines.getByText("When you send, LiTT will ask for your position before it answers.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Test it against the counterparty's lawyer" })).toBeHidden();
  await expect(page.getByText("Turn 1 of 3 in this round.")).toBeHidden();

  // Everything the pane says about training is inside the sheet.
  const sheetBox = (await sheet.boundingBox())!;
  const linesBox = (await lines.boundingBox())!;
  expect(linesBox.y).toBeGreaterThanOrEqual(sheetBox.y - 1);
  expect(linesBox.y + linesBox.height).toBeLessThanOrEqual(sheetBox.y + sheetBox.height + 1);
  expect(linesBox.x).toBeGreaterThanOrEqual(sheetBox.x - 1);
  expect(linesBox.x + linesBox.width).toBeLessThanOrEqual(sheetBox.x + sheetBox.width + 1);

  // The folded round opens on demand and stays inside the sheet.
  await openMore(page);
  await expect(page.getByRole("button", { name: "Test it against the counterparty's lawyer" })).toBeVisible();
  const round = (await page.getByRole("button", { name: "Test it against the counterparty's lawyer" }).boundingBox())!;
  const after = (await sheet.boundingBox())!;
  expect(round.y).toBeGreaterThanOrEqual(after.y - 1);
  expect(round.y + round.height).toBeLessThanOrEqual(after.y + after.height + 1);

  // Writing a question: the kind line speaks; there is no heads-up to replace.
  await page.getByPlaceholder("How can I help?").fill("Check the spelling and the typos in the lease");
  await expect(lines.getByRole("status").filter({ hasText: "Review task: no position needed" })).toBeVisible();
  await expect(page.getByText("When you send, LiTT will ask for your position before it answers.")).toHaveCount(0);
});

test("at 350 px the stance card opens with its title in view", async ({ addin, page }) => {
  await page.setViewportSize(PANE);
  await mockModesStage(page, () => ({
    modes: ["counterpart"],
    next_hint_level: 1,
    counterpart_next_step: 1,
  }));
  await addin.mockChatStream(["Answer."]);
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();

  await sendQuestion(page);
  const card = page.getByTestId("word-training-stance");
  const title = card.getByRole("heading", { name: "Before you see the answer: what would you say?" });
  await expect(title).toBeInViewport({ ratio: 1 });
  // Bounded: the card scrolls inside itself and never grows past the pane.
  const box = (await card.boundingBox())!;
  expect(box.height).toBeLessThanOrEqual(PANE.height * 0.6 + 1);
  expect(await card.evaluate((el) => el.scrollTop)).toBe(0);
});

// --- A chat kept on this device compares nothing, and says so (audit row 5) ---

test("a chat kept on this device says the position is not compared, and says it again under the answer", async ({
  addin,
  page,
}) => {
  await page.setViewportSize(PANE);
  await mockModesStage(page, () => ({ modes: ["counterpart"], next_hint_level: 1, counterpart_next_step: 1 }));
  await addin.mockChatStream(["Procede la rescisión."]);
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await page.getByRole("switch", { name: "Save chats in the cloud" }).click();
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("menuitem", { name: "Assistant" }).click();

  await sendQuestion(page);
  const card = page.getByTestId("word-training-stance");
  await expect(card).toContainText("This chat is kept only on this device: there will be no comparison and your mentor won't see it.");
  await expect(card).not.toContainText("you'll see where you matched");

  await givePosition(page);
  await expect(page.getByText("Procede la rescisión.")).toBeVisible();
  await expect(page.getByTestId("training-no-comparison")).toHaveText(
    "No comparison: this chat is only on this device. To get one, save chats in the cloud in Settings.",
  );
});

test("a cloud chat keeps promising the comparison and shows no «no comparison» line", async ({ addin, page }) => {
  await addin.mockApiJson("GET", "**/training/stage**", {
    stage: "pasante",
    attempt_required: true,
    confidence_required: true,
  });
  await addin.mockChatStream(["Procede la rescisión."], { chatId: "cloud-chat" });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();
  await sendQuestion(page);
  await expect(page.getByTestId("word-training-stance")).toContainText("you'll see where you matched");
  await givePosition(page);
  await expect(page.getByText("Procede la rescisión.")).toBeVisible();
  await expect(page.getByTestId("training-no-comparison")).toHaveCount(0);
});

test("level 2 with review tasks allowed: one line only, the level line wins over the kind line", async ({
  addin,
  page,
}) => {
  await page.setViewportSize(PANE);
  await page.route("**/training/stage**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        stage: "pasante",
        attempt_required: true,
        confidence_required: true,
        verification_allowed: true,
        level: 2,
        criterion_attempt_owed: false,
      }),
    }),
  );
  await addin.mockChatStream(["Procede."], { chatId: "l2-chat" });
  await addin.gotoTaskpane();
  await addin.expectAuthedShell();
  // The chat already holds a position: the question is a judgment one.
  await page.getByPlaceholder("How can I help?").fill("¿Y si subarrendó el local?");
  const lines = page.getByTestId("word-training-lines");
  await expect(lines.getByText(/^Level 2: you already stated your position/)).toBeVisible({ timeout: 10_000 });
  await expect(lines.getByRole("status").filter({ hasText: "Judgment question" })).toHaveCount(0);
  await expect(lines.locator("> *")).toHaveCount(1);
});
