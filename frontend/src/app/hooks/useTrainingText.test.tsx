import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import enUS from "../../../../packages/i18n/messages/en-US.json";
import esMX from "../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { useTrainingText } from "./useTrainingText";

const inLocale = (locale: "en-US" | "es-MX", messages: typeof enUS) =>
    function Wrapper({ children }: { children: ReactNode }) {
        return (
            <IntlClientProvider locale={locale} messages={messages}>
                {children}
            </IntlClientProvider>
        );
    };

describe("useTrainingText", () => {
    it("gives the shared training components their words in es-MX, addressing the user as tú", () => {
        const { result } = renderHook(() => useTrainingText(), { wrapper: inLocale("es-MX", esMX as typeof enUS) });
        const { attempt, confidence, note } = result.current;
        expect(attempt.label).toBe("Tu planteamiento (2–3 líneas)");
        expect(attempt.tooShort({ length: 10, min: 60, missing: 50 })).toContain("Faltan 50 caracteres");
        expect(attempt.tooShort({ length: 59, min: 60, missing: 1 })).toContain("Falta 1 carácter");
        expect(attempt.tooLong({ length: 4001, max: 4000, excess: 1 })).toBe(
            "4001/4000 caracteres. Sobra 1 carácter.",
        );
        expect(confidence.legend).toBe("¿Qué tan seguro estás de tu planteamiento?");
        expect(Object.values(confidence.levels)).toEqual(["Ni idea, pero…", "Creo que…", "Casi seguro que…", "Sin duda"]);
        expect(note.verdicts).toEqual({
            coincide: "Coincide",
            parcial: "Coincide en parte",
            no_coincide: "No coincide",
        });
        expect(note.verdictHeading).toContain("según el contraste de la IA");
        expect(note.confidence("Sin duda")).toBe("Cómo lo dijiste: Sin duda");
    });

    it("words the hints and the counterparty round in es-MX, addressing the user as tú", () => {
        const { result } = renderHook(() => useTrainingText(), { wrapper: inLocale("es-MX", esMX as typeof enUS) });
        const { modes, note, closeMessage, needsQuestion } = result.current;
        expect(modes.hintButton).toBe("Pedir una pista");
        expect(modes.hintNext(2, modes.rungs[2])).toBe("Sigue: pista 2 de 3, Dónde buscar.");
        expect([1, 2, 3].map((rung) => modes.rungs[rung as 1 | 2 | 3])).toEqual([
            "Enfoque",
            "Dónde buscar",
            "Qué revisar",
        ]);
        expect(modes.rungState).toEqual({ used: "usada", next: "siguiente", pending: "pendiente" });
        expect(modes.counterpartStatus(3)).toBe("Turno 3 de 3 de esta ronda.");
        expect(modes.closeButton).toBe("Cerrar la ronda");
        expect(closeMessage).toBe("Cierro la ronda con el abogado de la contraparte.");
        expect(needsQuestion).toBe("Escribe primero tu pregunta.");
        expect(note.mode.hint(1)).toBe("Pista 1 de 3");
        expect(note.mode.counterpart(2)).toBe("Ronda con el abogado de la contraparte, turno 2 de 3");
        expect(note.closeHeading).toBe("Cómo salió la ronda");
    });

    it("words the optional basis question and its answer as the pupil needs it said", () => {
        const { result } = renderHook(() => useTrainingText(), { wrapper: inLocale("es-MX", esMX as typeof enUS) });
        const { note, questionRequired } = result.current;
        expect(note.questionHeading).toBe("Para afinar tu criterio · opcional");
        expect(note.questionExplain).toBe(
            "No es una consulta nueva. Si la contestas, tu respuesta se guarda con esta nota y la lee tu mentor. No tienes que contestarla para seguir usando el chat.",
        );
        expect(note.foundationWhy).toEqual({
            weak: "Tu conclusión coincide, pero el porqué que diste no alcanza para sostenerla. La pregunta de abajo te ayuda a revisarlo.",
            wrong: "Tu conclusión coincide, pero la apoyaste en algo que no la sostiene. La pregunta de abajo te ayuda a encontrarlo.",
        });
        expect(note.answer).toMatchObject({
            open: "Contestar aquí",
            label: "Tu respuesta a esta pregunta",
            help: "Unas líneas bastan.",
            save: "Guardar respuesta",
            cancel: "Cancelar",
            empty: "Escribe tu respuesta para guardarla, o pulsa Cancelar.",
            saved: "Respuesta guardada. La verá tu mentor en tu revisión.",
            edit: "Editar",
        });
        expect(questionRequired).toBe("Escribe tu pregunta en «¿En qué te ayudo?»");
    });

    it("words an urgency pass by the day it ends", () => {
        const { result } = renderHook(() => useTrainingText(), { wrapper: inLocale("es-MX", esMX as typeof enUS) });
        const today = new Date();
        today.setHours(23, 0, 0, 0);
        expect(result.current.urgencyPass(today.toISOString())).toMatch(/^Pase de urgencia vigente hasta las /);
        const later = new Date(Date.now() + 3 * 86_400_000);
        expect(result.current.urgencyPass(later.toISOString())).toMatch(/^Pase de urgencia vigente hasta el .*, a las /);
    });

    it("keeps the English source words in en-US", () => {
        const { result } = renderHook(() => useTrainingText(), { wrapper: inLocale("en-US", enUS) });
        expect(result.current.note.answer.open).toBe("Answer here");
        expect(result.current.questionRequired).toBe("Write your question in “How can I help?”");
        expect(result.current.confidence.levels[1]).toBe("No idea, but…");
    });
});
