/**
 * LiTT training, «La respuesta primero» in the Word task pane: the user's own
 * message paints no note, and the result of the question is one folded line, in
 * the pane's language. (That the line comes after the answer in the thread is
 * checked in word-addin/e2e/training.spec.ts: the pane's AssistantMessage
 * can't be rendered from the web app's type check.)
 */
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Locale } from "@litt/i18n";

// The pane measures its prose with a ResizeObserver, which jsdom lacks.
vi.stubGlobal(
    "ResizeObserver",
    class {
        observe() {}
        unobserve() {}
        disconnect() {}
    },
);

const { putFoundationAnswer } = vi.hoisted(() => ({ putFoundationAnswer: vi.fn(async () => ({})) }));
vi.mock("../../../word-addin/src/taskpane/api/client", () => ({
    putFoundationAnswer,
    getVerificationFindings: vi.fn(async () => null),
    decideVerificationFinding: vi.fn(),
}));
vi.mock("../../../word-addin/src/taskpane/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("../../../word-addin/src/taskpane/lib/errorReporting", () => ({
    reportError: vi.fn(),
    isReported: () => false,
}));

import { LocaleProvider } from "../../../word-addin/src/taskpane/i18n/LocaleProvider";
import { loadLocale } from "../../../word-addin/src/taskpane/i18n/loadLocale";
import { TrainingResultStrip } from "../../../word-addin/src/taskpane/components/assistant/TrainingResultStrip";
import { UserMessage } from "../../../word-addin/src/taskpane/components/assistant/UserMessage";

async function inPane(locale: Locale, ui: React.ReactElement) {
    const initial = await loadLocale(locale);
    return render(<LocaleProvider initial={initial}>{ui}</LocaleProvider>);
}

const note = {
    id: "note-1",
    attempt: "Creo que sí, por incumplimiento de la cláusula quinta.",
    contrast: "Coincide: la cláusula quinta aplica.",
    contrast_status: "ready" as const,
    effective_verdict: "coincide" as const,
    foundation: "weak" as const,
    foundation_question: "¿En qué precepto se apoya la cláusula quinta?",
};

describe("the training result strip in the Word pane", () => {
    it("is not painted by the user's own message", async () => {
        await inPane("es-MX", <UserMessage content="¿Puedo dar por terminado el contrato?" />);
        expect(screen.getByText("¿Puedo dar por terminado el contrato?")).toBeInTheDocument();
        expect(screen.queryByRole("region")).toBeNull();
        expect(screen.queryByText("Planteamiento que enviaste")).toBeNull();
    });

    it("is one folded line that opens to the detail, with «Contestar aquí» inside", async () => {
        await inPane("es-MX", <TrainingResultStrip note={note} />);
        const strip = screen.getByRole("region", { name: "Tu postura frente a la respuesta" });
        expect(within(strip).getByText("Coincidiste, con un apoyo flojo.")).toBeVisible();
        const toggle = within(strip).getByRole("button", { name: "Ver en qué" });
        expect(toggle).toHaveAttribute("aria-expanded", "false");
        expect(within(strip).getByText(note.attempt)).not.toBeVisible();
        fireEvent.click(toggle);
        expect(within(strip).getByRole("button", { name: "Ocultar" })).toHaveAttribute("aria-expanded", "true");
        expect(within(strip).getByText(note.attempt)).toBeVisible();
        fireEvent.click(within(strip).getByRole("button", { name: /Contestar aquí/ }));
        fireEvent.change(within(strip).getByRole("textbox", { name: "Tu respuesta a esta pregunta" }), {
            target: { value: "En el artículo 47, porque exige aviso previo." },
        });
        fireEvent.click(within(strip).getByRole("button", { name: "Guardar respuesta" }));
        expect(putFoundationAnswer).toHaveBeenCalledWith("note-1", "En el artículo 47, porque exige aviso previo.");
        expect(await within(strip).findByText("Respuesta guardada. La verá tu mentor en tu revisión.")).toBeVisible();
    });

    it("speaks en-US too", async () => {
        await inPane("en-US", <TrainingResultStrip note={note} />);
        expect(screen.getByRole("region", { name: "Your position against the answer" })).toBeInTheDocument();
        expect(screen.getByText("You matched, with weak support.")).toBeVisible();
    });
});
