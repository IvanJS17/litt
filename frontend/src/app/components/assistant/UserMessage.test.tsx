import { render, screen, within } from "@testing-library/react";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { putFoundationAnswer } from "@/app/lib/mikeApi";
import { UserMessage } from "./UserMessage";

vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    putFoundationAnswer: vi.fn(async () => ({})),
}));

describe("UserMessage", () => {
    it("shows the private training note beside the message", () => {
        render(
            <UserMessage
                content="¿Procede la rescisión?"
                trainingNote={{
                    attempt: "Creo que sí, por incumplimiento de la cláusula quinta.",
                    contrast: "Coincide: la cláusula quinta aplica.",
                    contrast_status: "ready",
                }}
            />,
        );
        expect(screen.getByText("The approach you sent")).toBeInTheDocument();
        expect(
            screen.getByText("Coincide: la cláusula quinta aplica."),
        ).toBeInTheDocument();
    });

    it("shows the verdict and the basis question in the user's language", () => {
        render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <UserMessage
                    content="¿Procede la rescisión?"
                    trainingNote={{
                        id: "note-1",
                        chat_id: "chat-1",
                        attempt: "Creo que sí, por incumplimiento de la cláusula quinta.",
                        contrast: "Coincide: la cláusula quinta aplica.",
                        contrast_status: "ready",
                        confidence: 4,
                        effective_verdict: "parcial",
                        right_for_wrong_reason: true,
                        foundation: "wrong",
                        foundation_question: "¿En qué precepto se apoya la cláusula quinta?",
                    }}
                />
            </IntlClientProvider>,
        );
        const note = screen.getByRole("region", { name: "Notas privadas de formación" });
        expect(within(note).getByText("Tu marca: Seguro")).toBeInTheDocument();
        expect(within(note).getByText("Coincide en parte")).toBeInTheDocument();
        expect(within(note).getByText("Fundamento: equivocado")).toBeInTheDocument();
        expect(within(note).getByText(/acertaste por la razón equivocada/)).toBeInTheDocument();
        // Not «Responder»: that read as a new query (docs/training.md).
        expect(within(note).queryByRole("button", { name: /Responder/ })).toBeNull();
        expect(within(note).getByRole("button", { name: /Contestar aquí/ })).toHaveTextContent("Contestar aquí");
    });

    describe("«Contestar aquí» (the pupil's own words: «como dice responder, yo me imaginé que yo tenía que contestarla»)", () => {
        const question = {
            id: "note-1",
            chat_id: "chat-1",
            attempt: "Creo que sí, por incumplimiento de la cláusula quinta.",
            contrast: "Coincide: la cláusula quinta aplica.",
            contrast_status: "ready" as const,
            effective_verdict: "coincide" as const,
            foundation: "weak" as const,
            foundation_question: "¿En qué precepto se apoya la cláusula quinta?",
        };
        const draw = (note = question) =>
            render(
                <IntlClientProvider locale="es-MX" messages={esMX}>
                    <UserMessage content="¿Procede la rescisión?" trainingNote={note} />
                </IntlClientProvider>,
            );

        it("says it is optional, that it is not a new query and that the chat can be used without it", () => {
            draw();
            const note = screen.getByRole("region", { name: "Notas privadas de formación" });
            expect(within(note).getByRole("heading", { name: "Para afinar tu criterio · opcional" })).toBeInTheDocument();
            expect(within(note).getByText(/No es una consulta nueva\./)).toBeInTheDocument();
            expect(within(note).getByText(/la lee tu mentor/)).toBeInTheDocument();
            expect(within(note).getByText(/No tienes que contestarla para seguir usando el chat\./)).toBeInTheDocument();
            expect(
                within(note).getByText(/Tu conclusión coincide, pero el porqué que diste no alcanza para sostenerla\./),
            ).toBeInTheDocument();
        });

        it("answers in the note itself, with no second window, and says who will read it", async () => {
            const user = userEvent.setup();
            draw();
            const note = screen.getByRole("region", { name: "Notas privadas de formación" });
            await user.click(within(note).getByRole("button", { name: /Contestar aquí/ }));
            const box = within(note).getByRole("textbox", { name: "Tu respuesta a esta pregunta" });
            expect(screen.getAllByRole("textbox")).toHaveLength(1);
            await user.type(box, "En el artículo 47, porque exige aviso previo.");
            await user.click(within(note).getByRole("button", { name: "Guardar respuesta" }));
            expect(putFoundationAnswer).toHaveBeenCalledWith("note-1", "En el artículo 47, porque exige aviso previo.");
            expect(await within(note).findByText("Respuesta guardada. La verá tu mentor en tu revisión.")).toBeInTheDocument();
            expect(within(note).getByRole("button", { name: /Editar/ })).toBeInTheDocument();
        });

        it("says in line that an empty answer can't be saved", async () => {
            const user = userEvent.setup();
            draw();
            await user.click(screen.getByRole("button", { name: /Contestar aquí/ }));
            await user.click(screen.getByRole("button", { name: "Guardar respuesta" }));
            expect(screen.getByRole("alert")).toHaveTextContent("Escribe tu respuesta para guardarla, o pulsa Cancelar.");
            expect(putFoundationAnswer).not.toHaveBeenCalled();
        });

        it("keeps the field when saving fails, instead of losing the answer", async () => {
            vi.mocked(putFoundationAnswer).mockRejectedValueOnce(new Error("offline"));
            const user = userEvent.setup();
            draw();
            await user.click(screen.getByRole("button", { name: /Contestar aquí/ }));
            await user.type(screen.getByRole("textbox"), "Una respuesta que no se guardó.");
            await user.click(screen.getByRole("button", { name: "Guardar respuesta" }));
            expect(await screen.findByRole("textbox")).toHaveValue("Una respuesta que no se guardó.");
            expect(screen.queryByText(/Respuesta guardada/)).toBeNull();
        });
    });

    it("shows nothing extra without a note", () => {
        render(<UserMessage content="¿Procede la rescisión?" />);
        expect(screen.queryByText("The approach you sent")).toBeNull();
    });

    it("opens a document-backed file pill", async () => {
        const onFileClick = vi.fn();
        const user = userEvent.setup();
        const file = {
            filename: "agreement.docx",
            document_id: "document-1",
        };

        render(
            <UserMessage
                content="Review this"
                files={[file]}
                onFileClick={onFileClick}
            />,
        );

        await user.click(
            screen.getByRole("button", { name: "Open agreement.docx" }),
        );
        expect(onFileClick).toHaveBeenCalledWith(file);
    });

    it("reveals the workflow behind the pill", async () => {
        const user = userEvent.setup();
        const onWorkflowClick = vi.fn();
        render(
            <UserMessage
                content="Run the diligence review"
                workflow={{ id: "wf-1", title: "Diligence review" }}
                onWorkflowClick={onWorkflowClick}
            />,
        );

        await user.click(
            screen.getByRole("button", {
                name: "Open the active workflow Diligence review",
            }),
        );

        expect(onWorkflowClick).toHaveBeenCalledWith({
            id: "wf-1",
            title: "Diligence review",
        });
    });

    it("shows excerpts as pills that open the passage and its note", async () => {
        const user = userEvent.setup();
        render(
            <UserMessage
                content={
                    "> Notice is 30 days.\nNote: Is that standard?\n\n> Clause 4\n\nExplain."
                }
            />,
        );

        expect(screen.getByText("Explain.")).toBeInTheDocument();
        expect(screen.getByText("Annotated Excerpt")).toBeInTheDocument();
        expect(screen.getByText("Excerpt")).toBeInTheDocument();
        // The passage and note stay out of the bubble until a pill is opened.
        expect(screen.queryByText("Notice is 30 days.")).toBeNull();
        expect(screen.queryByText(/^>/)).toBeNull();

        await user.click(
            screen.getByRole("button", {
                name: "View excerpt: Notice is 30 days.",
            }),
        );
        const dialog = await screen.findByRole("dialog", {
            name: "Annotated Excerpt",
        });
        expect(within(dialog).getByText("Notice is 30 days.")).toBeVisible();
        expect(within(dialog).getByText("Is that standard?")).toBeVisible();
    });

    it("shows only the pill for an annotated excerpt sent on its own", () => {
        const { container } = render(
            <UserMessage content={"> Clause 4\nNote: Why?"} />,
        );

        expect(screen.getByText("Annotated Excerpt")).toBeInTheDocument();
        expect(container.querySelector("p")).toBeNull();
    });
});

describe("UserMessage written by a connected app", () => {
    it("says in plain text which app the message came from", () => {
        render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <UserMessage content="¿Procede?" fromApp={{ name: "Claude" }} />
            </IntlClientProvider>,
        );
        const line = screen.getByText("Desde Claude");
        expect(line.tagName).toBe("P");
        expect(line.className).toContain("break-words");
    });

    it("says it came from a connected app when the name is missing", () => {
        render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <UserMessage content="¿Procede?" fromApp={{ name: null }} />
            </IntlClientProvider>,
        );
        expect(screen.getByText("Desde una app conectada")).toBeInTheDocument();
    });

    it("shows the name as text, wrapped, never as markup", () => {
        const name = "<b>Mi app</b> " + "muylargo".repeat(20);
        const { container } = render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <UserMessage content="hola" fromApp={{ name }} />
            </IntlClientProvider>,
        );
        expect(container.querySelector("b")).toBeNull();
        expect(screen.getByText(`Desde ${name}`)).toHaveClass("break-words");
    });

    it("adds nothing to an ordinary message", () => {
        render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <UserMessage content="hola" />
            </IntlClientProvider>,
        );
        expect(screen.queryByText(/^Desde /)).toBeNull();
    });
});
