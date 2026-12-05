import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import type { AssistantEvent } from "../shared/types";
import { AssistantMessage } from "./AssistantMessage";
import { UserMessage } from "./UserMessage";

// «La respuesta primero» (docs/training.md): the note used to sit between the
// question and the answer and pushed the answer off screen. It is now one
// folded line after the answer.

const ANSWER = "Para terminar el arrendamiento por falta de pago necesitas acreditar tres cosas.";
const events = [{ type: "content", text: ANSWER }] as AssistantEvent[];
const note = {
    id: "note-1",
    chat_id: "chat-1",
    attempt: "Creo que sí, por incumplimiento de la cláusula quinta.",
    contrast: "Coincide: la cláusula quinta aplica.",
    contrast_status: "ready" as const,
    effective_verdict: "coincide" as const,
    foundation: "weak" as const,
};

const thread = (props: Partial<React.ComponentProps<typeof AssistantMessage>> = {}, withNote = true) =>
    render(
        <IntlClientProvider locale="es-MX" messages={esMX}>
            <div data-testid="thread">
                <UserMessage content="¿Puedo dar por terminado el contrato?" />
                <AssistantMessage events={events} trainingNote={withNote ? note : undefined} {...props} />
            </div>
        </IntlClientProvider>,
    );

const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("the training result strip under the answer", () => {
    it("is drawn after the answer and after the question, never between them", () => {
        thread();
        const question = screen.getByText("¿Puedo dar por terminado el contrato?");
        const answer = screen.getByText(ANSWER);
        const strip = screen.getByRole("region", { name: "Tu postura frente a la respuesta" });
        expect(follows(question, answer)).toBe(true);
        expect(follows(answer, strip)).toBe(true);
        // Nothing of the note is in the user's own message.
        expect(within(question.closest("div") as HTMLElement).queryByRole("region")).toBeNull();
    });

    it("is one line with a fold that opens and closes", async () => {
        const user = userEvent.setup();
        thread();
        const strip = screen.getByRole("region", { name: "Tu postura frente a la respuesta" });
        expect(within(strip).getByText("Coincidiste, con un apoyo flojo.")).toBeVisible();
        const toggle = within(strip).getByRole("button", { name: "Ver en qué" });
        expect(toggle).toHaveAttribute("aria-expanded", "false");
        await user.click(toggle);
        expect(within(strip).getByRole("button", { name: "Ocultar" })).toHaveAttribute("aria-expanded", "true");
        expect(within(strip).getByText(note.attempt)).toBeVisible();
        await user.click(within(strip).getByRole("button", { name: "Ocultar" }));
        expect(within(strip).getByText(note.attempt)).not.toBeVisible();
    });

    it("waits as a status line, in the slot the result will take", () => {
        thread({ trainingNote: { ...note, contrast: null, contrast_status: "pending", effective_verdict: undefined } });
        expect(screen.getByRole("status")).toHaveTextContent("LiTT está comparando tu planteamiento con la respuesta…");
    });

    it("is not drawn without a note, nor while the answer is still streaming", () => {
        const { unmount } = thread({}, false);
        expect(screen.queryByRole("region", { name: "Tu postura frente a la respuesta" })).toBeNull();
        unmount();
        thread({ isStreaming: true });
        expect(screen.queryByRole("region", { name: "Tu postura frente a la respuesta" })).toBeNull();
    });
});
