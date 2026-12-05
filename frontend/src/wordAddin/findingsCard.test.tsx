/**
 * LiTT training, «Tu postura» in the Word task pane: the findings card under a
 * review task's answer, in the pane's language. The `litt-findings` block is
 * never drawn; the card saves the decisions of a chat kept in the cloud and,
 * for a chat kept on the device, says nothing is saved.
 */
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "@litt/i18n";

const { getVerificationFindings, decideVerificationFinding, notifyError } = vi.hoisted(() => ({
    getVerificationFindings: vi.fn(),
    decideVerificationFinding: vi.fn(),
    notifyError: vi.fn(),
}));
vi.mock("../../../word-addin/src/taskpane/api/client", () => ({ getVerificationFindings, decideVerificationFinding }));
vi.mock("../../../word-addin/src/taskpane/lib/notify", () => ({ notifyError }));
vi.mock("../../../word-addin/src/taskpane/lib/errorReporting", () => ({
    reportError: vi.fn(),
    isReported: () => false,
}));

import { LocaleProvider } from "../../../word-addin/src/taskpane/i18n/LocaleProvider";
import { loadLocale } from "../../../word-addin/src/taskpane/i18n/loadLocale";
import { ProseBlock } from "../../../word-addin/src/taskpane/components/assistant/message/ProseBlock";

async function inPane(locale: Locale, ui: React.ReactElement) {
    const initial = await loadLocale(locale);
    return render(<LocaleProvider initial={initial}>{ui}</LocaleProvider>);
}

const FENCE = "```";
const BLOCK = `${FENCE}litt-findings\n${JSON.stringify([
    { where: "Título 3 · RFC", finding: "Dice RUTM850412HK3.", source: "Libro de registro, renglón 7" },
    { where: "Títulos 1 a 4", finding: "Dice «Clásula».", source: "Estatutos, artículo octavo" },
])}\n${FENCE}`;
const PROSE = "Revisé los títulos contra los estatutos.";

const prose = (text: string, over: Partial<React.ComponentProps<typeof ProseBlock>> = {}) => (
    <ProseBlock
        text={text}
        citations={[]}
        onClick={() => {}}
        isStreaming={false}
        findings={{ messageId: "message-1", persisted: true }}
        {...over}
    />
);

const stored = {
    turn_kind_id: "turn-1",
    answer_message_id: "message-1",
    findings: [1, 2].map((ordinal) => ({
        ordinal, where: `T${ordinal}`, finding: `F${ordinal}`, source: "S",
        decision: null, note: null, decided_at: null, mentor_verdict: null, mentor_note: null,
    })),
};

beforeEach(() => {
    getVerificationFindings.mockReset().mockResolvedValue(null);
    decideVerificationFinding.mockReset();
    notifyError.mockReset();
});

describe("the findings card in the Word pane", () => {
    it("speaks es-MX, takes the block out of the text and shows the findings as a card", async () => {
        const { container } = await inPane("es-MX", prose(`${PROSE}\n\n${BLOCK}`));
        expect(screen.getByText(PROSE)).toBeInTheDocument();
        const card = screen.getByRole("region", { name: "Hallazgos de LiTT" });
        expect(within(card).getAllByRole("listitem")).toHaveLength(2);
        expect(within(card).getAllByRole("button", { name: "No es error" })).toHaveLength(2);
        expect(screen.getByText("Fuente: Libro de registro, renglón 7")).toBeInTheDocument();
        expect(container.textContent).not.toContain("litt-findings");
        expect(container.textContent).not.toContain('"finding"');
        expect(container.querySelector("pre")).toBeNull();
    });

    it("speaks en-US in an English pane", async () => {
        await inPane("en-US", prose(`${PROSE}\n\n${BLOCK}`));
        expect(screen.getByRole("region", { name: "LiTT's findings" })).toBeInTheDocument();
        expect(screen.getAllByRole("button", { name: "Not an error" })).toHaveLength(2);
    });

    it("while the block arrives says LiTT is preparing the findings, in Spanish, and shows none of it", async () => {
        const { container } = await inPane(
            "es-MX",
            prose(`${PROSE}\n\n${FENCE}litt-findings\n[{"where":"Tít`, { isStreaming: true, findings: { messageId: "message-1", persisted: true } }),
        );
        expect(screen.getByText("LiTT prepara los hallazgos…")).toBeInTheDocument();
        expect(container.textContent).not.toContain("litt-findings");
        expect(container.textContent).not.toContain("Tít");
    });

    it("a block that cannot be read says so, never the JSON", async () => {
        const { container } = await inPane("es-MX", prose(`${PROSE}\n\n${FENCE}litt-findings\n{"no":"lista"}\n${FENCE}`));
        expect(screen.getByText(/LiTT no pudo preparar la lista de hallazgos/)).toBeInTheDocument();
        expect(container.textContent).not.toContain("lista\"");
    });

    it("saves a decision of a cloud chat and shows it", async () => {
        getVerificationFindings.mockResolvedValue(stored);
        decideVerificationFinding.mockResolvedValue({ ordinal: 1, decision: "correct", note: null });
        await inPane("es-MX", prose(BLOCK));
        await waitFor(() => expect(getVerificationFindings).toHaveBeenCalledWith("message-1"));
        const group = screen.getByRole("group", { name: "Tu revisión del hallazgo 1" });
        await act(async () => {
            fireEvent.click(within(group).getByRole("button", { name: "Correcto" }));
        });
        expect(decideVerificationFinding).toHaveBeenCalledWith("turn-1", 1, { decision: "correct", note: null });
        expect(within(group).getByRole("button", { name: "Correcto" })).toHaveAttribute("aria-pressed", "true");
        expect(screen.getByText("Revisaste 1 de 2")).toBeInTheDocument();
    });

    it("tells the person, in their language, why a decision was not saved, and puts it back", async () => {
        getVerificationFindings.mockResolvedValue(stored);
        decideVerificationFinding.mockRejectedValue(new Error("network"));
        await inPane("es-MX", prose(BLOCK));
        await waitFor(() => expect(getVerificationFindings).toHaveBeenCalled());
        const group = screen.getByRole("group", { name: "Tu revisión del hallazgo 1" });
        await act(async () => {
            fireEvent.click(within(group).getByRole("button", { name: "Correcto" }));
        });
        expect(notifyError).toHaveBeenCalledWith(expect.any(Error), {
            action: "guardar tu decisión",
            page: "Assistant",
            operation: "training.read",
        });
        expect(within(group).getByRole("button", { name: "Correcto" })).toHaveAttribute("aria-pressed", "false");
    });

    it("in a chat kept on the device lets the person decide, says it is not saved, and calls nothing", async () => {
        await inPane("es-MX", prose(BLOCK, { findings: { messageId: "message-1", persisted: false } }));
        expect(screen.getByText(/Este chat solo está en este equipo/)).toBeInTheDocument();
        const group = screen.getByRole("group", { name: "Tu revisión del hallazgo 2" });
        await act(async () => {
            fireEvent.click(within(group).getByRole("button", { name: "Otro" }));
        });
        expect(within(group).getByRole("button", { name: "Otro" })).toHaveAttribute("aria-pressed", "true");
        expect(screen.getByRole("textbox", { name: "Tu nota" })).toHaveFocus();
        expect(getVerificationFindings).not.toHaveBeenCalled();
        expect(decideVerificationFinding).not.toHaveBeenCalled();
    });

    it("an answer with no block is drawn as before", async () => {
        await inPane("es-MX", prose(PROSE));
        expect(screen.getByText(PROSE)).toBeInTheDocument();
        expect(screen.queryByRole("region")).toBeNull();
    });
});
