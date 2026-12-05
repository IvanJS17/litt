import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistantEvent } from "../shared/types";

const { getVerificationFindings, decideVerificationFinding, notifyError, downloadResponseMarkdown } = vi.hoisted(() => ({
    getVerificationFindings: vi.fn(),
    decideVerificationFinding: vi.fn(),
    notifyError: vi.fn(),
    downloadResponseMarkdown: vi.fn(),
}));
vi.mock("@/app/lib/assistantMarkdownExport", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/assistantMarkdownExport")>()),
    downloadResponseMarkdown,
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
    getVerificationFindings,
    decideVerificationFinding,
}));
vi.mock("@/app/lib/userFacingError", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/lib/userFacingError")>()),
    notifyError,
}));

import { AssistantMessage } from "./AssistantMessage";

const FENCE = "```";
const BLOCK = `${FENCE}litt-findings\n${JSON.stringify([
    { where: "Certificate 3 · RFC", finding: "It reads RUTM850412HK3.", source: "Share register, row 7" },
    { where: "Certificates 1 to 4", finding: "It reads «Clásula».", source: "Bylaws, article eight" },
])}\n${FENCE}`;
const PROSE = "I checked the four certificates against the bylaws.";
const content = (text: string): AssistantEvent => ({ type: "content", text }) as AssistantEvent;

const stored = (decisions: Record<number, { decision: string; note?: string }> = {}) => ({
    turn_kind_id: "turn-1",
    answer_message_id: "msg-1",
    findings: [1, 2].map((ordinal) => ({
        ordinal,
        where: `T${ordinal}`,
        finding: `F${ordinal}`,
        source: "S",
        decision: decisions[ordinal]?.decision ?? null,
        note: decisions[ordinal]?.note ?? null,
        decided_at: decisions[ordinal] ? "2026-12-05T10:00:00Z" : null,
        mentor_verdict: null,
        mentor_note: null,
    })),
});

beforeEach(() => {
    getVerificationFindings.mockReset().mockResolvedValue(null);
    decideVerificationFinding.mockReset();
    notifyError.mockReset();
    downloadResponseMarkdown.mockReset();
});

const never = (container: HTMLElement) => {
    expect(container.textContent).not.toContain("litt-findings");
    expect(container.textContent).not.toContain('"finding"');
    expect(container.textContent).not.toContain("RUTM850412HK3\"");
};

describe("the findings card under a review task's answer", () => {
    it("while the block arrives says LiTT is preparing the findings and shows none of it", () => {
        const { container } = render(
            <AssistantMessage
                events={[content(`${PROSE}\n\n${FENCE}litt-findings\n[{"where":"Certificate 3","finding":"It re`)]}
                isStreaming
                findings={{ messageId: undefined, persisted: true }}
            />,
        );
        expect(screen.getByText("LiTT is preparing the findings…")).toBeInTheDocument();
        expect(screen.getByText(PROSE)).toBeInTheDocument();
        never(container);
        expect(screen.queryByRole("button", { name: "Correct" })).toBeNull();
    });

    it("once the answer is final draws the findings as a card, not as a code block", () => {
        const { container } = render(
            <AssistantMessage events={[content(`${PROSE}\n\n${BLOCK}`)]} findings={{ messageId: "msg-1", persisted: true }} />,
        );
        const card = screen.getByRole("region", { name: "LiTT's findings" });
        expect(within(card).getAllByRole("listitem")).toHaveLength(2);
        expect(within(card).getAllByRole("button", { name: "Correct" })).toHaveLength(2);
        expect(screen.getByText(PROSE)).toBeInTheDocument();
        expect(container.querySelector("pre")).toBeNull();
        never(container);
    });

    it("a block that cannot be read says so and still shows no JSON", () => {
        const { container } = render(
            <AssistantMessage
                events={[content(`${PROSE}\n\n${FENCE}litt-findings\n{"not":"a list"}\n${FENCE}`)]}
                findings={{ messageId: "msg-1", persisted: true }}
            />,
        );
        expect(screen.getByText(/LiTT couldn't prepare the list of findings/)).toBeInTheDocument();
        never(container);
        expect(container.textContent).not.toContain("not");
    });

    it("an answer with no block is drawn as before, with no card", () => {
        render(<AssistantMessage events={[content(PROSE)]} findings={{ messageId: "msg-1", persisted: true }} />);
        expect(screen.getByText(PROSE)).toBeInTheDocument();
        expect(screen.queryByRole("region", { name: "LiTT's findings" })).toBeNull();
        expect(getVerificationFindings).not.toHaveBeenCalled();
    });

    it("reads the decisions already stored for the message", async () => {
        getVerificationFindings.mockResolvedValue(stored({ 1: { decision: "correct" }, 2: { decision: "other", note: "mi nota" } }));
        render(<AssistantMessage events={[content(BLOCK)]} findings={{ messageId: "msg-1", persisted: true }} />);
        await waitFor(() => expect(screen.getByText("Reviewed 2 of 2")).toBeInTheDocument());
        expect(getVerificationFindings).toHaveBeenCalledWith("msg-1");
        const group = screen.getByRole("group", { name: "Your review of finding 2" });
        expect(within(group).getByRole("button", { name: "Other" })).toHaveAttribute("aria-pressed", "true");
        expect(screen.getByText("mi nota")).toBeInTheDocument();
        expect(screen.getByText("Done.")).toBeInTheDocument();
    });

    it("saves a decision on the server and keeps it", async () => {
        getVerificationFindings.mockResolvedValue(stored());
        decideVerificationFinding.mockResolvedValue({ ordinal: 1, decision: "correct", note: null });
        render(<AssistantMessage events={[content(BLOCK)]} findings={{ messageId: "msg-1", persisted: true }} />);
        await waitFor(() => expect(getVerificationFindings).toHaveBeenCalled());
        const group = screen.getByRole("group", { name: "Your review of finding 1" });
        await act(async () => {
            fireEvent.click(within(group).getByRole("button", { name: "Correct" }));
        });
        expect(decideVerificationFinding).toHaveBeenCalledWith("turn-1", 1, { decision: "correct", note: null });
        expect(within(group).getByRole("button", { name: "Correct" })).toHaveAttribute("aria-pressed", "true");
        expect(screen.getByText("Reviewed 1 of 2")).toBeInTheDocument();
    });

    it("reports a refusal in the person's words and puts the decision back", async () => {
        getVerificationFindings.mockResolvedValue(stored());
        const failure = new Error("refused");
        decideVerificationFinding.mockRejectedValue(failure);
        render(<AssistantMessage events={[content(BLOCK)]} findings={{ messageId: "msg-1", persisted: true }} />);
        await waitFor(() => expect(getVerificationFindings).toHaveBeenCalled());
        const group = screen.getByRole("group", { name: "Your review of finding 1" });
        await act(async () => {
            fireEvent.click(within(group).getByRole("button", { name: "Correct" }));
        });
        expect(notifyError).toHaveBeenCalledWith(failure, expect.objectContaining({ action: "save your decision" }));
        expect(within(group).getByRole("button", { name: "Correct" })).toHaveAttribute("aria-pressed", "false");
    });

    it("a chat that is not kept on the server lets the person decide, says nothing is saved, and calls nothing", async () => {
        render(<AssistantMessage events={[content(BLOCK)]} findings={{ messageId: undefined, persisted: false }} />);
        expect(screen.getByText(/This chat lives only on this device/)).toBeInTheDocument();
        const group = screen.getByRole("group", { name: "Your review of finding 1" });
        await act(async () => {
            fireEvent.click(within(group).getByRole("button", { name: "Not an error" }));
        });
        expect(within(group).getByRole("button", { name: "Not an error" })).toHaveAttribute("aria-pressed", "true");
        expect(getVerificationFindings).not.toHaveBeenCalled();
        expect(decideVerificationFinding).not.toHaveBeenCalled();
    });

    it("the downloaded answer carries the prose, not the block", () => {
        render(<AssistantMessage events={[content(`${PROSE}\n\n${BLOCK}`)]} findings={{ messageId: "msg-1", persisted: true }} />);
        fireEvent.click(screen.getByRole("button", { name: /Download/ }));
        expect(downloadResponseMarkdown).toHaveBeenCalledTimes(1);
        const markdown = downloadResponseMarkdown.mock.calls[0][0] as string;
        expect(markdown).toContain(PROSE);
        expect(markdown).not.toContain("litt-findings");
        expect(markdown).not.toContain("RUTM850412HK3");
    });
});
