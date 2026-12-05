import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { putFoundationAnswer } from "@/app/lib/mikeApi";
import { TrainingResultStrip } from "./TrainingResultStrip";

vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    putFoundationAnswer: vi.fn(async () => ({})),
}));

const note = {
    id: "note-1",
    chat_id: "chat-1",
    attempt: "Creo que sí, por incumplimiento de la cláusula quinta.",
    contrast: "Coincide: la cláusula quinta aplica.",
    contrast_status: "ready" as const,
    effective_verdict: "coincide" as const,
    foundation: "weak" as const,
    foundation_question: "¿En qué precepto se apoya la cláusula quinta?",
};
const draw = (value: Parameters<typeof TrainingResultStrip>[0]["note"] = note) =>
    render(
        <IntlClientProvider locale="es-MX" messages={esMX}>
            <TrainingResultStrip note={value} />
        </IntlClientProvider>,
    );
const strip = () => screen.getByRole("region", { name: "Tu postura frente a la respuesta" });

describe("TrainingResultStrip (web)", () => {
    it("says the result in one plain line, folded", () => {
        draw();
        expect(within(strip()).getByText("Coincidiste, con un apoyo flojo.")).toBeVisible();
        expect(within(strip()).getByRole("button", { name: "Ver en qué" })).toHaveAttribute("aria-expanded", "false");
        expect(within(strip()).getByText(note.attempt)).not.toBeVisible();
    });

    it("opens to the approach, the contrast, the verdict, the basis and the why line, in the user's language", async () => {
        const user = userEvent.setup();
        draw({ ...note, confidence: 4 });
        await user.click(within(strip()).getByRole("button", { name: "Ver en qué" }));
        const detail = within(screen.getByRole("region", { name: "Notas privadas de formación" }));
        expect(detail.getByText("Cómo lo dijiste: Sin duda")).toBeVisible();
        expect(detail.getByText("Coincide", { exact: true })).toBeVisible();
        expect(detail.getByText("Fundamento: débil")).toBeVisible();
        expect(detail.getByText(/Tu conclusión coincide, pero el porqué que diste no alcanza para sostenerla\./)).toBeVisible();
        expect(within(strip()).getByRole("button", { name: "Ocultar" })).toHaveAttribute("aria-expanded", "true");
    });

    it("says «acertaste por la razón equivocada» once: the why line carries it, the old sentence goes", async () => {
        const user = userEvent.setup();
        draw({ ...note, effective_verdict: "parcial", right_for_wrong_reason: true, foundation: "wrong" });
        expect(within(strip()).getByText("Tu conclusión coincide, pero no su apoyo.")).toBeVisible();
        await user.click(within(strip()).getByRole("button", { name: "Ver en qué" }));
        expect(screen.queryByText(/acertaste por la razón equivocada/)).toBeNull();
        expect(screen.getByText(/la apoyaste en algo que no la sostiene/)).toBeVisible();
    });

    describe("«Contestar aquí» (the pupil's own words: «como dice responder, yo me imaginé que yo tenía que contestarla»)", () => {
        it("is inside the fold, says it is optional, not a new query, and who reads it", async () => {
            const user = userEvent.setup();
            draw();
            expect(screen.getByRole("button", { name: /Contestar aquí/, hidden: true })).not.toBeVisible();
            await user.click(within(strip()).getByRole("button", { name: "Ver en qué" }));
            const detail = within(screen.getByRole("region", { name: "Notas privadas de formación" }));
            expect(detail.getByRole("heading", { name: "Para afinar tu criterio · opcional" })).toBeVisible();
            expect(detail.getByText(/No es una consulta nueva\./)).toBeVisible();
            expect(detail.getByText(/la lee tu mentor/)).toBeVisible();
            expect(detail.getByText(/No tienes que contestarla para seguir usando el chat\./)).toBeVisible();
            // Not «Responder»: that read as a new query (docs/training.md).
            expect(detail.queryByRole("button", { name: /Responder/ })).toBeNull();
            expect(detail.getByRole("button", { name: /Contestar aquí/ })).toHaveTextContent("Contestar aquí");
        });

        it("answers in the note itself, with no second window, and says who will read it", async () => {
            const user = userEvent.setup();
            draw();
            await user.click(within(strip()).getByRole("button", { name: "Ver en qué" }));
            await user.click(screen.getByRole("button", { name: /Contestar aquí/ }));
            expect(screen.getAllByRole("textbox")).toHaveLength(1);
            await user.type(
                screen.getByRole("textbox", { name: "Tu respuesta a esta pregunta" }),
                "En el artículo 47, porque exige aviso previo.",
            );
            await user.click(screen.getByRole("button", { name: "Guardar respuesta" }));
            expect(putFoundationAnswer).toHaveBeenCalledWith("note-1", "En el artículo 47, porque exige aviso previo.");
            expect(await screen.findByText("Respuesta guardada. La verá tu mentor en tu revisión.")).toBeVisible();
            expect(screen.getByRole("button", { name: /Editar/ })).toBeInTheDocument();
        });

        it("says in line that an empty answer can't be saved", async () => {
            const user = userEvent.setup();
            vi.mocked(putFoundationAnswer).mockClear();
            draw();
            await user.click(within(strip()).getByRole("button", { name: "Ver en qué" }));
            await user.click(screen.getByRole("button", { name: /Contestar aquí/ }));
            await user.click(screen.getByRole("button", { name: "Guardar respuesta" }));
            expect(screen.getByRole("alert")).toHaveTextContent("Escribe tu respuesta para guardarla, o pulsa Cancelar.");
            expect(putFoundationAnswer).not.toHaveBeenCalled();
        });

        it("keeps the field when saving fails, instead of losing the answer", async () => {
            vi.mocked(putFoundationAnswer).mockRejectedValueOnce(new Error("offline"));
            const user = userEvent.setup();
            draw();
            await user.click(within(strip()).getByRole("button", { name: "Ver en qué" }));
            await user.click(screen.getByRole("button", { name: /Contestar aquí/ }));
            await user.type(screen.getByRole("textbox"), "Una respuesta que no se guardó.");
            await user.click(screen.getByRole("button", { name: "Guardar respuesta" }));
            expect(await screen.findByRole("textbox")).toHaveValue("Una respuesta que no se guardó.");
            expect(screen.queryByText(/Respuesta guardada/)).toBeNull();
        });
    });
});
