import { render, screen, within } from "@testing-library/react";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import enUS from "../../../../../packages/i18n/messages/en-US.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { UserMessage } from "./UserMessage";

describe("UserMessage", () => {
    it("paints no training note: the result of a question is drawn after its answer, never above it", () => {
        render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <UserMessage content="¿Procede la rescisión?" />
            </IntlClientProvider>,
        );
        expect(screen.getByText("¿Procede la rescisión?")).toBeInTheDocument();
        expect(screen.queryByRole("region")).toBeNull();
        expect(screen.queryByText("Planteamiento que enviaste")).toBeNull();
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

// «Mientras LiTT trabaja»: a held answer that was lost before the stance
// (a restart, the run's 4 h limit) is said under the question, never silence.
describe("UserMessage whose held answer was lost", () => {
    it("says so under the question, in es-MX", () => {
        render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <UserMessage content="¿Procede la rescisión?" answerLost />
            </IntlClientProvider>,
        );
        const line = screen.getByText("La respuesta se perdió antes de que dieras tu postura. Vuelve a preguntar.");
        expect(line.tagName).toBe("P");
        expect(line.compareDocumentPosition(screen.getByText("¿Procede la rescisión?")) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    });

    it("says so in en-US", () => {
        render(
            <IntlClientProvider locale="en-US" messages={enUS}>
                <UserMessage content="Is it justified?" answerLost />
            </IntlClientProvider>,
        );
        expect(screen.getByText("The answer was lost before you gave your position. Ask again.")).toBeInTheDocument();
    });

    it("says nothing of it on any other question", () => {
        render(
            <IntlClientProvider locale="es-MX" messages={esMX}>
                <UserMessage content="hola" />
            </IntlClientProvider>,
        );
        expect(screen.queryByText(/se perdió/)).toBeNull();
    });

    // A workflow starts a chat with a fixed instruction the model reads; the
    // person does not wrote it, so the bubble carries the workflow's name and
    // only what the person added.
    it("names the workflow and hides its fixed instruction", () => {
        render(
            <UserMessage content="implement workflow" workflow={{ id: "wf-1", title: "Carta de rescisión" }} />,
        );
        expect(screen.queryByText("implement workflow")).toBeNull();
        expect(screen.getByText("Carta de rescisión")).toBeInTheDocument();
    });

    it("shows what the person added to a workflow, without the fixed instruction", () => {
        render(
            <UserMessage
                content={"implement workflow\nPara Comercializadora Ruiz."}
                workflow={{ id: "wf-1", title: "Carta de rescisión" }}
            />,
        );
        expect(screen.getByText("Para Comercializadora Ruiz.")).toBeInTheDocument();
        expect(screen.queryByText(/implement workflow/)).toBeNull();
    });

    it("keeps the words of a message that is not a workflow's", () => {
        render(<UserMessage content="implement workflow" />);
        expect(screen.getByText("implement workflow")).toBeInTheDocument();
    });
});
