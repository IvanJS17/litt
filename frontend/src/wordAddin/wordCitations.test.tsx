/**
 * Citations behave in Word as in the web chat: the same «Registrando
 * citas…» step with the same keys, the stopped note, and a short «Citas»
 * list after the answer whose pills are tappable.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../word-addin/src/taskpane/lib/errorReporting", () => ({
    reportNetworkFailure: vi.fn(),
    reportApiFailure: vi.fn(),
    reportError: vi.fn(),
}));
import {
    citationsRecordedFrame,
    isRecordingCitations,
    recordingCitationsFrame,
} from "@mike/client";
import {
    completeAssistantEvents,
    openCitationsEvent,
    recordCitationsEvent,
} from "../../../word-addin/src/taskpane/lib/wordChatEvents";
import { configureMikeApiClient } from "../../../word-addin/src/taskpane/api/client";
import { streamAssistant } from "../../../word-addin/src/taskpane/api/stream";
import { AssistantMessage } from "../../../word-addin/src/taskpane/components/assistant/AssistantMessage";
import type { WordAssistantMessage } from "../../../word-addin/src/taskpane/lib/wordChatTypes";

const recorded = {
    type: "citations_recorded",
    refs: [1, 2],
    sources: [{ name: "Lease.docx", type: "docx", ref: 1 }],
    quotes_not_found: 0,
    rejected: 0,
};

function message(overrides: Partial<WordAssistantMessage>): WordAssistantMessage {
    return {
        id: "m1",
        role: "assistant",
        content: "",
        events: [],
        live: false,
        ...overrides,
    } as WordAssistantMessage;
}

function draw(turn: WordAssistantMessage, isStreaming = false, onLocateCitation = vi.fn()) {
    render(
        <AssistantMessage
            message={turn}
            isStreaming={isStreaming}
            editStateByKey={{}}
            onApplyEdit={vi.fn()}
            onViewEdit={vi.fn()}
            onResolveEdit={vi.fn()}
            onResolveAll={vi.fn()}
            onAcceptAndApplyEdit={vi.fn()}
            onLocateCitation={onLocateCitation}
        />,
    );
}

describe("the citations step in the Word stream", () => {
    it("opens once when the call starts and the result completes that same step", () => {
        let events = openCitationsEvent([]);
        events = openCitationsEvent(events);
        expect(events.filter((event) => isRecordingCitations(event))).toHaveLength(1);
        const key = events[0]?.key;

        events = recordCitationsEvent(events, citationsRecordedFrame(recorded));
        const steps = events.filter((event) => event.type === "citations_recorded");
        expect(steps).toHaveLength(1);
        expect(steps[0]).toMatchObject({ refs: [1, 2], key });
        expect(isRecordingCitations(steps[0]!)).toBe(false);
        // The model writes the answer next.
        expect(events.at(-1)).toMatchObject({ type: "thinking" });
    });

    it("a turn that ends with the step open keeps it as stopped, not spinning", () => {
        const events = completeAssistantEvents(openCitationsEvent([]), { endOfTurn: true });
        expect(events).toEqual([
            expect.objectContaining({ type: "citations_recorded", interrupted: true, isStreaming: false }),
        ]);
        // Mid-turn flushes leave an open step alone.
        expect(isRecordingCitations(completeAssistantEvents(openCitationsEvent([]))[0]!)).toBe(true);
    });
});

describe("the citations step in Word's message", () => {
    it("says «Recording citations…» while the call runs", () => {
        draw(message({ events: [{ ...recordingCitationsFrame(), key: "a" }] }), true);
        expect(screen.getByText("Recording citations...")).toBeVisible();
    });

    it("says what was recorded, from which source, once it finished", () => {
        draw(message({ events: [{ ...recorded, key: "a" }] }));
        expect(screen.getByText("Recorded 2 citations")).toBeVisible();
        expect(screen.getByText("Lease.docx")).toBeVisible();
    });

    it("keeps the stopped note after a reload (a stored interrupted step)", () => {
        draw(message({ events: [{ ...recorded, refs: [], sources: [], interrupted: true, key: "a" }] }));
        expect(screen.getByText("Citation recording stopped")).toBeVisible();
    });
});

describe("the «Citas» list after the answer", () => {
    const citations = [
        { ref: 1, quote: "Rent is due monthly", filename: "Lease.docx", document_id: "d1" },
        { ref: 2, quote: "Sixty days notice", filename: "Lease.docx", document_id: "d1" },
        { ref: 3, quote: "Governing law", filename: "Side letter.docx", document_id: "d2" },
    ];
    const events = [{ type: "content", text: "Rent is monthly [1]. Notice [2]. Law [3]." }];

    it("lists each source once with a named pill per citation, at least 24 px", async () => {
        const onLocate = vi.fn();
        draw(message({ events, citations }), false, onLocate);
        const list = screen.getByRole("region", { name: "Citations" });
        expect(within(list).getAllByRole("listitem")).toHaveLength(2);
        const pill = within(list).getByRole("button", { name: "Citation 2" });
        // m6: a pill that stands alone is a touch target.
        expect(pill.className).toContain("h-6");
        expect(pill.className).toContain("w-6");
        expect(pill.className).not.toContain("h-4");
        await userEvent.click(pill);
        expect(onLocate).toHaveBeenCalledWith("Sixty days notice");
    });

    it("waits for the end of the answer", () => {
        draw(message({ events, citations }), true);
        expect(screen.queryByRole("region", { name: "Citations" })).toBeNull();
    });
});

describe("the stream's citation frames", () => {
    it("reach the pane's handlers in order, start before result", async () => {
        const frames = [
            { type: "citations_recorded_start" },
            { ...recorded, junk: true },
            { type: "content_delta", text: "Hi [1]." },
        ];
        const body = frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("") + "data: [DONE]\n\n";
        configureMikeApiClient({
            baseUrl: "https://api.example.test",
            getAuthHeaders: async () => ({}),
            fetchImpl: async () =>
                new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
        });
        const seen: string[] = [];
        await streamAssistant(
            {
                messages: [{ role: "user", content: "q" }],
                model: "m",
                wordDocumentId: "d",
                documentName: "n",
                wordChatStorage: "cloud",
                onCitationsRecording: () => seen.push("start"),
                onCitationsRecorded: (frame) => seen.push(`recorded:${frame.refs.join(",")}`),
            },
            (text) => seen.push(`text:${text}`),
        );
        expect(seen).toEqual(["start", "recorded:1,2", "text:Hi [1]."]);
    });
});
