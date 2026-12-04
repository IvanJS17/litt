import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AssistantMessage } from "./AssistantMessage";
import type { AssistantEvent } from "../shared/types";

const call = (extra: Record<string, unknown> = {}): AssistantEvent =>
    ({
        type: "mcp_tool_call",
        connector_id: "connector-1",
        connector_name: "ContextLex MX",
        tool_name: "search_legislation",
        openai_tool_name: "mcp_search_legislation",
        status: "ok",
        legal_source: "contextlex-mx",
        searched: "despido injustificado",
        ...extra,
    }) as AssistantEvent;
const answer: AssistantEvent = { type: "content", text: "El despido injustificado se rige por la ley." };

describe("an answer built on ContextLex MX", () => {
    const openSteps = () =>
        fireEvent.click(screen.getByRole("button", { name: /Completed in 1 step/ }));

    it("says what was searched, and carries no label when the source answered", () => {
        render(<AssistantMessage events={[call(), answer]} />);
        openSteps();
        expect(screen.getByText("Searched: despido injustificado")).toBeInTheDocument();
        expect(screen.queryByText("not verified: ContextLex MX failed")).not.toBeInTheDocument();
    });

    it("carries the label, set from the server's record of the failed call, and says it failed", () => {
        render(
            <AssistantMessage
                events={[call({ status: "error", error: "Something went wrong", failure: "failed" }), answer]}
            />,
        );
        const note = screen.getByRole("note");
        expect(note).toHaveTextContent("not verified: ContextLex MX failed");
        expect(note).toHaveTextContent("Searched: despido injustificado · failed");
        // The answer text cannot take the label off: it does not depend on it.
        expect(screen.getByText(/El despido injustificado/)).toBeInTheDocument();
    });

    it("tells the person to connect ContextLex MX when they have no connection, with the same label", () => {
        render(
            <AssistantMessage
                events={[call({ status: "error", error: "x", failure: "not_connected" }), answer]}
            />,
        );
        openSteps();
        expect(screen.getByText("Connect ContextLex MX in Settings → Connectors.")).toBeInTheDocument();
        expect(screen.getByRole("note")).toHaveTextContent("not verified: ContextLex MX failed");
    });

    it("explains a spent query limit", () => {
        render(<AssistantMessage events={[call({ status: "error", error: "x", failure: "quota" }), answer]} />);
        openSteps();
        expect(screen.getByText("The query limit of your ContextLex MX account was reached.")).toBeInTheDocument();
    });
});
