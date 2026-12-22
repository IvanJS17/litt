import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { indexSummaryCitations } from "@/app/lib/documentSummaryCitations";
import type { DocumentSummaryState } from "@/app/lib/mikeApi";
import { state } from "./__fixtures__/documentSummary";
import { DocumentSummaryPanel } from "./DocumentSummaryPanel";

const renderPanel = (s: DocumentSummaryState | null, extra: Partial<Parameters<typeof DocumentSummaryPanel>[0]> = {}) => {
    const props = {
        state: s, loadFailed: false, busy: false, isCurrentVersion: true,
        index: s?.summary ? indexSummaryCitations(s.summary.content) : null,
        activeCitation: null, onSelectCitation: vi.fn(), onGenerate: vi.fn(), onReload: vi.fn(), ...extra,
    };
    render(<DocumentSummaryPanel {...props} />);
    return props;
};

describe("the summary tab states", () => {
  it("shows the summary with its key data, says what the document does not say, and a citation opens its page", () => {
    const props = renderPanel(state());
    expect(screen.getByText(/Sale deed of a house\./)).toBeInTheDocument();
    expect(screen.getByText("$1,800,000.00")).toBeInTheDocument();
    expect(screen.getByText("Not in the document")).toBeInTheDocument();
    expect(screen.getByText("Could not be confirmed in the document")).toBeInTheDocument();
    expect(screen.getByText(/Written by claude-sonnet-5-5, your tabular review model, with the firm's key, on version 2/)).toBeInTheDocument();
    expect(screen.getByText("Check each fact on the cited page before you rely on it.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^p\. 2.*View in the document$/ }));
    expect(props.onSelectCitation).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: "3, view citation" }));
    expect(props.onSelectCitation).toHaveBeenLastCalledWith(2);
  });

  it("asks for an AI key, with the way to add one, and offers no button that would call a model", () => {
    const props = renderPanel(state({ status: "none", summary: null, blocked: "key_required" }));
    expect(screen.getByText("An AI key is needed")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open My AI keys" })).toHaveAttribute("href", "/settings/byok");
    expect(screen.queryByRole("button")).toBeNull();
    expect(props.onGenerate).not.toHaveBeenCalled();
  });

  it("says why it failed inside the tab and retries from there", () => {
    const props = renderPanel(state({ status: "failed", summary: null, error_kind: "summary_unverified" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The summary could not be generated");
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing in the answer could be checked against the document");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(props.onGenerate).toHaveBeenCalledOnce();
  });
});
