import { fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import esMX from "../../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import * as api from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { MentorReviewAudits } from "./MentorReviewAudits";
import { ReviewAuditOffer } from "./ReviewAuditOffer";
import { ReviewAuditPage } from "./ReviewAuditPage";
import { splitReasoning } from "./reviewAuditShared";
import { useReviewAuditEntry } from "./useReviewAuditEntry";

vi.mock("@/app/lib/mikeApi", () => ({
    getReviewAudit: vi.fn(),
    startReviewAudit: vi.fn(),
    markReviewAuditCell: vi.fn(),
    completeReviewAudit: vi.fn(),
    getPupilReviewAudits: vi.fn(),
    evaluateReviewAudit: vi.fn(),
}));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: vi.fn() }));
vi.mock("@/app/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));

const LONG = "Cláusula décima-primera-con-un-texto-largo-sin-espacios-que-no-cabe-en-320px-".repeat(4);
const columns: api.TrainingAuditColumn[] = [
    { index: 0, name: "Rescisión", prompt: "Resume la cláusula de rescisión del contrato" },
    { index: 1, name: "", prompt: "" },
];

function cell(overrides: Partial<api.TrainingAuditCell> = {}): api.TrainingAuditCell {
    return {
        row_id: "row-1",
        column_index: 0,
        column_name: "Rescisión",
        row_label: "Contrato Ruiz.pdf",
        summary: "Procede la rescisión por falta de pago",
        reasoning: "Se funda en la cláusula [[document:d1||page:3||quote:el arrendatario pagará dentro de los primeros cinco días]] del contrato.",
        withheld: false,
        mark: null,
        note: null,
        mentor_mark: null,
        ...overrides,
    };
}

function audit(overrides: Partial<api.TrainingReviewAudit> = {}): api.TrainingReviewAudit {
    return {
        id: "a1",
        tabular_review_id: "r1",
        status: "open",
        columns,
        lint: [{ code: "empty_instruction", column_index: 1 }],
        cells: [cell(), cell({ row_id: "row-2", column_index: 1, column_name: "", row_label: "Otro.pdf", summary: LONG, reasoning: "", withheld: false })],
        withheld: 0,
        created_at: "2026-11-08T10:00:00.000Z",
        completed_at: null,
        tally: null,
        evaluation: null,
        ...overrides,
    };
}

function state(overrides: Partial<api.TrainingReviewAuditState> = {}): api.TrainingReviewAuditState {
    return { applies: true, stage: "junior", sample_size: null, ready: true, columns, lint: [{ code: "no_format", column_index: 0 }], audit: null, ...overrides };
}

const renderEs = (ui: React.ReactElement) =>
    render(
        <IntlClientProvider locale="es-MX" messages={esMX}>
            {ui}
        </IntlClientProvider>,
    );

beforeEach(() => {
    vi.resetAllMocks();
});

describe("the pupil's page", () => {
    it("shows a skeleton, then says the audit does not apply", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValue({ applies: false, ready: false, columns: [], lint: [], audit: null });
        renderEs(<ReviewAuditPage reviewId="r1" />);
        expect(screen.getByLabelText("Cargando…")).toHaveAttribute("aria-busy", "true");
        expect(await screen.findByText(/Esta función es para pasantes y juniors/)).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Volver a la revisión" })).toHaveAttribute("href", "/tabular-reviews/r1");
        expect(screen.queryByRole("button", { name: "Empezar a revisar la muestra" })).toBeNull();
    });

    it("reads the load failure with notifyError and offers to retry", async () => {
        vi.mocked(api.getReviewAudit).mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(state());
        renderEs(<ReviewAuditPage reviewId="r1" />);
        expect(await screen.findByText("No se pudo cargar.")).toBeInTheDocument();
        expect(notifyError).toHaveBeenCalledWith(expect.any(Error), { action: "cargar la muestra", operation: "training.read" });
        fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
        expect(await screen.findByRole("heading", { name: "Muestra para revisar a mano" })).toBeInTheDocument();
    });

    it("reviews the questions with plain-text notes and starts the audit", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ lint: [{ code: "duplicate_name", column_index: 1, other_index: 0 }, { code: "empty_name", column_index: 1 }] }));
        vi.mocked(api.startReviewAudit).mockResolvedValue(audit());
        renderEs(<ReviewAuditPage reviewId="r1" />);
        expect(await screen.findByText("Columna 2 tiene el mismo nombre que “Rescisión”.")).toBeInTheDocument();
        expect(screen.getByText("Columna 2 no tiene nombre.")).toBeInTheDocument();
        expect(screen.getByText("Instrucción: Resume la cláusula de rescisión del contrato")).toBeInTheDocument();
        expect(screen.getByText("Sin instrucción")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Empezar a revisar la muestra" }));
        expect(await screen.findByText("Marcaste 0 de 2.")).toBeInTheDocument();
        expect(screen.getByText("LiTT eligió 2 respuestas", { exact: false })).toBeInTheDocument();
    });

    it("folds the notes on the questions for a pasante, and keeps them open for a junior", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ stage: "pasante" }));
        const view = renderEs(<ReviewAuditPage reviewId="r1" />);
        const summary = await screen.findByText("Observaciones sobre tus preguntas (1)");
        const details = summary.closest("details") as HTMLDetailsElement;
        expect(details.open).toBe(false);
        expect(screen.queryByRole("heading", { name: "Tus preguntas" })).toBeNull();
        // The sample comes first; the notes open on click.
        expect(screen.getByRole("button", { name: "Empezar a revisar la muestra" })).toBeInTheDocument();
        fireEvent.click(summary);
        expect(details.open).toBe(true);
        expect(within(details).getByText(/no tiene formato de respuesta/)).toBeInTheDocument();
        view.unmount();
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ stage: "junior" }));
        renderEs(<ReviewAuditPage reviewId="r1" />);
        expect(await screen.findByRole("heading", { name: "Tus preguntas" })).toBeInTheDocument();
        expect(screen.queryByText(/Observaciones sobre tus preguntas/)).toBeNull();
    });

    it("says there is nothing to audit before the review is generated", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ ready: false, lint: [] }));
        renderEs(<ReviewAuditPage reviewId="r1" />);
        expect(await screen.findByText(/Primero genera la tabla/)).toBeInTheDocument();
        expect(screen.getByText(/Sin observaciones/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Empezar a revisar la muestra" })).toBeNull();
    });

    it("shows each answer with its cited passage and saves a mark with its note", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ audit: audit() }));
        const marked = audit({ cells: [cell({ mark: "incorrect", note: "Falta el plazo" }), audit().cells[1]] });
        vi.mocked(api.markReviewAuditCell).mockResolvedValue(marked);
        renderEs(<ReviewAuditPage reviewId="r1" />);
        const card = (await screen.findByRole("article", { name: "Contrato Ruiz.pdf · “Rescisión”" })) as HTMLElement;
        expect(within(card).getByText("Procede la rescisión por falta de pago")).toBeInTheDocument();
        expect(within(card).getByText("el arrendatario pagará dentro de los primeros cinco días")).toBeInTheDocument();
        expect(within(card).getByText("página 3")).toBeInTheDocument();
        expect(within(card).getByText(/Se funda en la cláusula/)).toBeInTheDocument();
        fireEvent.change(within(card).getByLabelText("Tu nota (opcional)"), { target: { value: "  Falta el plazo " } });
        fireEvent.click(within(card).getByRole("radio", { name: "Incorrecta" }));
        await waitFor(() =>
            expect(api.markReviewAuditCell).toHaveBeenCalledWith("r1", expect.objectContaining({ row_id: "row-1", column_index: 0 }), {
                mark: "incorrect",
                note: "Falta el plazo",
            }),
        );
        expect(await screen.findByText("Marcaste 1 de 2.")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Terminar la revisión de la muestra" })).toBeDisabled();
        // A long unbroken answer is shown whole and wraps.
        expect(screen.getByText(LONG).className).toContain("break-words");
    });

    it("saves a changed note on blur only once the cell has a mark", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ audit: audit({ cells: [cell({ mark: "correct", note: "uno" }), audit().cells[1]] }) }));
        vi.mocked(api.markReviewAuditCell).mockResolvedValue(audit());
        renderEs(<ReviewAuditPage reviewId="r1" />);
        const notes = await screen.findAllByLabelText("Tu nota (opcional)");
        fireEvent.blur(notes[0]);
        expect(api.markReviewAuditCell).not.toHaveBeenCalled();
        fireEvent.change(notes[0], { target: { value: "dos" } });
        fireEvent.blur(notes[0]);
        await waitFor(() => expect(api.markReviewAuditCell).toHaveBeenCalledWith("r1", expect.anything(), { mark: "correct", note: "dos" }));
        // An unmarked cell keeps its note local until it is marked.
        fireEvent.change(notes[1], { target: { value: "algo" } });
        fireEvent.blur(notes[1]);
        expect(api.markReviewAuditCell).toHaveBeenCalledTimes(1);
    });

    it("finishes once every cell is marked and shows the counts of the same person", async () => {
        const full = audit({ cells: [cell({ mark: "incorrect" }), cell({ row_id: "row-2", column_index: 1, column_name: "", mark: "correct" })] });
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ audit: full }));
        vi.mocked(api.completeReviewAudit).mockResolvedValue({
            ...full,
            status: "complete",
            completed_at: "2026-11-08T11:00:00.000Z",
            tally: [
                { column_index: 0, column_name: "Rescisión", marked: 1, incorrect: 1, incomplete: 0 },
                { column_index: 1, column_name: "", marked: 1, incorrect: 0, incomplete: 0 },
            ],
            evaluation: { outcome: "needs_work", note: "Precisa el plazo", evaluated_at: "2026-11-09T10:00:00.000Z" },
        });
        renderEs(<ReviewAuditPage reviewId="r1" />);
        const finish = await screen.findByRole("button", { name: "Terminar la revisión de la muestra" });
        expect(finish).toBeEnabled();
        fireEvent.click(finish);
        expect(await screen.findByRole("heading", { name: "Tu resultado" })).toBeInTheDocument();
        expect(screen.getByText("“Rescisión”: marcadas 1, incorrectas 1, incompletas 0.")).toBeInTheDocument();
        expect(screen.getByText("Columna 2: marcadas 1, incorrectas 0, incompletas 0.")).toBeInTheDocument();
        expect(screen.getByText(/Terminaste de revisar esta muestra el/)).toBeInTheDocument();
        expect(screen.getByText("Lo que dijo tu mentor: Por mejorar")).toBeInTheDocument();
        expect(screen.getByText("Precisa el plazo")).toBeInTheDocument();
        // A finished audit cannot be marked any more.
        for (const radio of screen.getAllByRole("radio")) expect(radio).toBeDisabled();
    });

    it("shows a finished sample's result first, and no longer asks to mark each one (M4)", async () => {
        const done = audit({
            status: "complete",
            completed_at: "2026-11-08T11:00:00.000Z",
            cells: [cell({ mark: "incorrect" }), cell({ row_id: "row-2", column_index: 1, mark: "correct" })],
            tally: [{ column_index: 0, column_name: "Rescisión", marked: 1, incorrect: 1, incomplete: 0 }],
        });
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ audit: done }));
        renderEs(<ReviewAuditPage reviewId="r1" />);
        const result = await screen.findByRole("heading", { name: "Tu resultado" });
        expect(screen.queryByText(/Lee el pasaje citado y marca cada una/)).toBeNull();
        const firstCell = screen.getAllByRole("article")[0];
        expect(result.compareDocumentPosition(firstCell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(screen.getByRole("heading", { name: "Las respuestas que revisaste" })).toBeInTheDocument();
    });

    it("a finished sample is titled «Tu resultado» alone, with no «Muestra para revisar a mano» above it and no imperative entry text (m3)", async () => {
        const done = audit({
            status: "complete",
            completed_at: "2026-11-08T11:00:00.000Z",
            cells: [cell({ mark: "incorrect" })],
            tally: [{ column_index: 0, column_name: "Rescisión", marked: 1, incorrect: 1, incomplete: 0 }],
        });
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ audit: done }));
        renderEs(<ReviewAuditPage reviewId="r1" />);
        const result = await screen.findByRole("heading", { name: "Tu resultado", level: 2 });
        expect(screen.queryByRole("heading", { name: "Muestra para revisar a mano" })).toBeNull();
        expect(screen.queryByText(/Revisa a mano una muestra/)).toBeNull();
        expect(result.closest("section")).toHaveAccessibleName("Tu resultado");
    });

    it("while the sample is open (or not started) it keeps its title and the entry text", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ audit: audit() }));
        renderEs(<ReviewAuditPage reviewId="r1" />);
        expect(await screen.findByRole("heading", { name: "Muestra para revisar a mano", level: 2 })).toBeInTheDocument();
        expect(screen.getByText(/Revisa a mano una muestra/)).toBeInTheDocument();
    });

    it("still asks to mark each one while the sample is open", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ audit: audit() }));
        renderEs(<ReviewAuditPage reviewId="r1" />);
        expect(await screen.findByText(/Lee el pasaje citado y marca cada una/)).toBeInTheDocument();
        expect(screen.queryByRole("heading", { name: "Las respuestas que revisaste" })).toBeNull();
    });

    it("tells when the mentor corrected a mark and when an answer is withheld", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValue(
            state({
                audit: audit({
                    status: "complete",
                    cells: [cell({ mark: "correct", mentor_mark: "incorrect" }), cell({ row_id: "row-2", withheld: true, summary: null, reasoning: null })],
                    tally: [],
                }),
            }),
        );
        renderEs(<ReviewAuditPage reviewId="r1" />);
        expect(await screen.findByText("Tu mentor marcó esta respuesta como incorrecta.")).toBeInTheDocument();
        expect(screen.getByText("No puedes leer los documentos de esta respuesta, así que no se muestra.")).toBeInTheDocument();
    });

    it("explains an expired audit and draws another", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ audit: audit({ status: "stale", cells: [] }) }));
        vi.mocked(api.startReviewAudit).mockResolvedValue(audit({ id: "a2" }));
        renderEs(<ReviewAuditPage reviewId="r1" />);
        expect(await screen.findByText(/venció/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Elegir una muestra nueva" }));
        expect(await screen.findByText("Marcaste 0 de 2.")).toBeInTheDocument();
    });

    it("reports a failed mark with the stale-audit sentence and reads the audit again", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ audit: audit() }));
        vi.mocked(api.markReviewAuditCell).mockRejectedValue(new Error("stale"));
        renderEs(<ReviewAuditPage reviewId="r1" />);
        fireEvent.click((await screen.findAllByRole("radio", { name: "Correcta" }))[0]);
        await waitFor(() => expect(notifyError).toHaveBeenCalled());
        expect(vi.mocked(notifyError).mock.calls[0][1]).toEqual({
            action: "guardar tu marca",
            operation: "training.manage",
            codeMessages: { training_review_audit_stale: expect.stringContaining("Elige una muestra nueva") },
        });
        await waitFor(() => expect(api.getReviewAudit).toHaveBeenCalledTimes(2));
    });
});

describe("the mentor's section", () => {
    const listed = (audits: api.TrainingPupilReviewAudits["audits"], without_access = 0): api.TrainingPupilReviewAudits => ({ audits, without_access });

    it("loads with a skeleton, an empty state and a failure with retry", async () => {
        vi.mocked(api.getPupilReviewAudits).mockRejectedValueOnce(new Error("x")).mockResolvedValueOnce(listed([]));
        renderEs(<MentorReviewAudits orgId="o1" pupilId="p1" />);
        expect(await screen.findByText("No se pudo cargar.")).toBeInTheDocument();
        expect(notifyError).toHaveBeenCalledWith(expect.any(Error), { action: "cargar las revisiones masivas", operation: "training.manage" });
        fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
        expect(await screen.findByText("Este aprendiz todavía no ha revisado ninguna muestra.")).toBeInTheDocument();
    });

    it("counts the audits of matters the mentor cannot open without showing them", async () => {
        vi.mocked(api.getPupilReviewAudits).mockResolvedValue(listed([], 2));
        renderEs(<MentorReviewAudits orgId="o1" pupilId="p1" />);
        expect(await screen.findByText(/2 muestras revisadas son de tablas en asuntos que no puedes abrir/)).toBeInTheDocument();
        expect(screen.queryByText("Este aprendiz todavía no ha revisado ninguna muestra.")).toBeNull();
    });

    it("waits for the pupil to finish and shows the sample as marked", async () => {
        vi.mocked(api.getPupilReviewAudits).mockResolvedValue(
            listed([{ ...audit({ cells: [cell({ mark: "correct", note: "bien" }), cell({ row_id: "row-2", mark: null, withheld: true, summary: null })], withheld: 1 }), review_title: null }]),
        );
        renderEs(<MentorReviewAudits orgId="o1" pupilId="p1" />);
        expect(await screen.findByText("Revisión sin título")).toBeInTheDocument();
        expect(screen.getByText(/En curso/)).toBeInTheDocument();
        expect(screen.getByText("Su marca: correcta")).toBeInTheDocument();
        expect(screen.getByText("Sin marcar todavía")).toBeInTheDocument();
        expect(screen.getByText("bien")).toBeInTheDocument();
        expect(screen.getByText("Podrás evaluarla cuando el aprendiz termine de revisar la muestra.")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Guardar evaluación" })).toBeNull();
    });

    it("evaluates a finished audit, correcting a mark as the mentor's", async () => {
        const done = {
            ...audit({
                status: "complete",
                completed_at: "2026-11-08T11:00:00.000Z",
                cells: [cell({ mark: "correct" }), cell({ row_id: "row-2", column_index: 1, mark: "incorrect", mentor_mark: "incomplete" })],
            }),
            review_title: "Contratos de arrendamiento",
        };
        vi.mocked(api.getPupilReviewAudits).mockResolvedValue(listed([done]));
        vi.mocked(api.evaluateReviewAudit).mockResolvedValue(done);
        renderEs(<MentorReviewAudits orgId="o1" pupilId="p1" />);
        expect(await screen.findByText("Contratos de arrendamiento")).toBeInTheDocument();
        const save = screen.getByRole("button", { name: "Guardar evaluación" });
        expect(save).toBeDisabled();
        const [first, second] = screen.getAllByLabelText("Tu marca");
        expect(second).toHaveValue("incomplete");
        fireEvent.change(first, { target: { value: "incorrect" } });
        fireEvent.change(first, { target: { value: "" } });
        fireEvent.change(first, { target: { value: "incorrect" } });
        fireEvent.click(screen.getByRole("radio", { name: "Por mejorar" }));
        fireEvent.change(screen.getByLabelText("Nota para el aprendiz (opcional)"), { target: { value: " Precisa el plazo " } });
        fireEvent.click(save);
        await waitFor(() =>
            expect(api.evaluateReviewAudit).toHaveBeenCalledWith("o1", "p1", "a1", {
                outcome: "needs_work",
                note: "Precisa el plazo",
                corrections: [{ row_id: "row-1", column_index: 0, mark: "incorrect" }],
            }),
        );
        await waitFor(() => expect(api.getPupilReviewAudits).toHaveBeenCalledTimes(2));
    });

    it("takes the mentor's own mark back with null", async () => {
        const done = {
            ...audit({
                status: "complete",
                completed_at: "2026-11-08T11:00:00.000Z",
                evaluation: { outcome: "adequate", note: null, evaluated_at: "2026-11-09T10:00:00.000Z" },
                cells: [cell({ mark: "correct" }), cell({ row_id: "row-2", column_index: 1, mark: "incorrect", mentor_mark: "incomplete" })],
            }),
            review_title: "Contratos de arrendamiento",
        };
        vi.mocked(api.getPupilReviewAudits).mockResolvedValue(listed([done]));
        vi.mocked(api.evaluateReviewAudit).mockResolvedValue(done);
        renderEs(<MentorReviewAudits orgId="o1" pupilId="p1" />);
        expect(await screen.findByText("Contratos de arrendamiento")).toBeInTheDocument();
        const [first, second] = screen.getAllByLabelText("Tu marca");
        // Only a cell with a mark of the mentor offers to take it back.
        expect(within(first).queryByRole("option", { name: "Quitar mi marca" })).toBeNull();
        fireEvent.change(second, { target: { value: "clear" } });
        fireEvent.click(screen.getByRole("button", { name: "Guardar evaluación" }));
        await waitFor(() =>
            expect(api.evaluateReviewAudit).toHaveBeenCalledWith("o1", "p1", "a1", {
                outcome: "adequate",
                note: null,
                corrections: [{ row_id: "row-2", column_index: 1, mark: null }],
            }),
        );
    });

    it("shows a recorded evaluation and reports a stale audit by its own sentence", async () => {
        const done = {
            ...audit({
                status: "complete",
                cells: [cell({ mark: "correct" })],
                evaluation: { outcome: "adequate", note: "Buen criterio", evaluated_at: "2026-11-09T10:00:00.000Z" },
            }),
            review_title: "Revisión",
        };
        vi.mocked(api.getPupilReviewAudits).mockResolvedValue(listed([done]));
        vi.mocked(api.evaluateReviewAudit).mockRejectedValue(new Error("stale"));
        renderEs(<MentorReviewAudits orgId="o1" pupilId="p1" />);
        expect(await screen.findByText(/Evaluada el/)).toBeInTheDocument();
        expect(screen.getByRole("radio", { name: "Adecuado" })).toBeChecked();
        expect(screen.getByLabelText("Nota para el aprendiz (opcional)")).toHaveValue("Buen criterio");
        fireEvent.click(screen.getByRole("button", { name: "Guardar evaluación" }));
        await waitFor(() => expect(notifyError).toHaveBeenCalled());
        expect(vi.mocked(notifyError).mock.calls[0][1]).toMatchObject({
            action: "guardar la evaluación",
            codeMessages: { training_review_audit_stale: expect.stringContaining("ya no se puede evaluar") },
        });
    });

    it("shows an expired audit as expired and offers no evaluation", async () => {
        vi.mocked(api.getPupilReviewAudits).mockResolvedValue(listed([{ ...audit({ status: "stale", cells: [] }), review_title: "R" }]));
        renderEs(<MentorReviewAudits orgId="o1" pupilId="p1" />);
        expect(await screen.findByText(/Vencida: la revisión se volvió a generar/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Guardar evaluación" })).toBeNull();
        expect(screen.queryByText("Podrás evaluarla cuando el aprendiz termine de revisar la muestra.")).toBeNull();
    });
});

describe("splitReasoning", () => {
    it("separates the prose from the cited passages", () => {
        expect(splitReasoning(null, "a.pdf")).toEqual({ prose: "", passages: [] });
        expect(splitReasoning("Sin cita.", "a.pdf")).toEqual({ prose: "Sin cita.", passages: [] });
        const cited = "Va [[page:2||quote:dice así]] y sigue.";
        expect(splitReasoning(cited, "a.pdf")).toEqual({ prose: "Va y sigue.", passages: [{ page: 2, quote: "dice así" }] });
        // A Word file has no page to name, whatever its marker says.
        expect(splitReasoning(cited, "a.docx").passages).toEqual([{ quote: "dice así" }]);
    });
});

describe("useReviewAuditEntry", () => {
    it("says what the caller audits and offers, and is quiet when it cannot know", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ stage: "pasante", sample_size: 5 }));
        const yes = renderHook(() => useReviewAuditEntry("r1"));
        await waitFor(() => expect(yes.result.current).toEqual({ applies: true, stage: "pasante", sampleSize: 5 }));
        vi.mocked(api.getReviewAudit).mockResolvedValue(state({ applies: false }));
        const no = renderHook(() => useReviewAuditEntry("r2"));
        await waitFor(() => expect(api.getReviewAudit).toHaveBeenCalledWith("r2"));
        expect(no.result.current).toEqual(NONE);
        vi.mocked(api.getReviewAudit).mockRejectedValue(new Error("x"));
        const failed = renderHook(() => useReviewAuditEntry("r3"));
        await waitFor(() => expect(api.getReviewAudit).toHaveBeenCalledWith("r3"));
        expect(failed.result.current).toEqual(NONE);
        const off = renderHook(() => useReviewAuditEntry("r4", false));
        expect(off.result.current).toEqual(NONE);
        expect(api.getReviewAudit).not.toHaveBeenCalledWith("r4");
    });

    it("asks again when the review finishes generating, so the offer counts the finished cells", async () => {
        vi.mocked(api.getReviewAudit).mockResolvedValueOnce(state({ stage: "pasante", sample_size: null }));
        const hook = renderHook(({ key }) => useReviewAuditEntry("r1", true, key), { initialProps: { key: true } });
        await waitFor(() => expect(hook.result.current.applies).toBe(true));
        expect(hook.result.current.sampleSize).toBeNull();
        vi.mocked(api.getReviewAudit).mockResolvedValueOnce(state({ stage: "pasante", sample_size: 7 }));
        hook.rerender({ key: false });
        await waitFor(() => expect(hook.result.current.sampleSize).toBe(7));
        expect(api.getReviewAudit).toHaveBeenCalledTimes(2);
    });
});

const NONE = { applies: false, stage: null, sampleSize: null };

describe("the audit offer on the review", () => {
    beforeEach(() => window.localStorage.clear());

    it("says what is asked, why, and that it is optional, with one way in and one way out", () => {
        renderEs(<ReviewAuditOffer reviewId="r1" sampleSize={8} />);
        const note = screen.getByRole("note");
        expect(note).toHaveTextContent(
            "Revisa una muestra de 8 celdas: así aprendes a verificar lo que extrajo la IA. Opcional.",
        );
        expect(within(note).getByRole("link", { name: "Revisar la muestra" })).toHaveAttribute("href", "/tabular-reviews/r1/audit");
        expect(within(note).getAllByRole("button")).toHaveLength(1);
        expect(within(note).getAllByRole("link")).toHaveLength(1);
    });

    it("counts one cell in the singular", () => {
        renderEs(<ReviewAuditOffer reviewId="r1" sampleSize={1} />);
        expect(screen.getByRole("note")).toHaveTextContent("Revisa una muestra de 1 celda:");
    });

    it("goes away with «Ahora no» and stays away on this device, per review", () => {
        const first = renderEs(<ReviewAuditOffer reviewId="r1" sampleSize={8} />);
        fireEvent.click(screen.getByRole("button", { name: "Ahora no" }));
        expect(screen.queryByRole("note")).toBeNull();
        first.unmount();
        renderEs(<ReviewAuditOffer reviewId="r1" sampleSize={8} />);
        expect(screen.queryByRole("note")).toBeNull();
        renderEs(<ReviewAuditOffer reviewId="r2" sampleSize={8} />);
        expect(screen.getByRole("note")).toBeInTheDocument();
    });
});
