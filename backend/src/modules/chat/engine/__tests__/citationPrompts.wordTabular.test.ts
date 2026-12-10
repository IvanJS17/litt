/**
 * T17 stage 2: the Word chat and tabular prompts tell the model to record
 * citations with cite_sources, one quote per entry, and never mention a
 * <CITATIONS> block.
 */
import { describe, expect, it } from "vitest";

import { buildWordChatSystemPrompt, ACTIVE_WORD_DOCUMENT_ID } from "../wordPrompt";
import { buildTabularMessages } from "../../../tabular/tabular.chats";
import { citationHint, citationReminder } from "../tools/documentOps";
import { earlierTurnsPrompt, EARLIER_TURNS_PROMPT } from "../prompts";

describe("Word chat prompt", () => {
  it.each([false, true])("records citations with cite_sources (client tools: %s)", (clientTools) => {
    const prompt = buildWordChatSystemPrompt(clientTools);
    expect(prompt).not.toContain("<CITATIONS>");
    expect(prompt).toContain("ACTIVE DOCUMENT CITATIONS");
    expect(prompt).toContain("cite_sources");
    expect(prompt).toContain(`"doc_id":"${ACTIVE_WORD_DOCUMENT_ID}"`);
    // One marker, one entry, one quote.
    expect(prompt).toContain("One marker, one entry, one quote");
    expect(prompt).not.toContain('"quotes"');
  });

  it("still keeps the <EDITS> protocol where the pane has no client tools", () => {
    expect(buildWordChatSystemPrompt(false)).toContain("<EDITS>");
    expect(buildWordChatSystemPrompt(true)).not.toContain("raw <EDITS>");
  });
});

describe("tabular review prompt", () => {
  const store = {
    columns: [{ index: 0, name: "Rent" }],
    documents: [{ id: "row-a", filename: "Lease A.pdf" }],
    cells: new Map(),
  };

  it("asks for cell citations through cite_sources, before the answer", () => {
    const [system] = buildTabularMessages([], store, "Leases") as { content: string }[];
    expect(system.content).not.toContain("<CITATIONS>");
    expect(system.content).toContain("cite_sources");
    expect(system.content).toContain('{"ref": 1, "col_index": 0, "row_index": 2, "quote": "verbatim text from the cell"}');
    expect(system.content).toContain("BEFORE");
    expect(system.content).toContain("Only cite cells you have read via read_table_cells");
    expect(system.content).toContain("one continuous verbatim passage");
  });
});

describe("tool results and the earlier-turns note", () => {
  it("name cite_sources, never a final block", () => {
    expect(citationHint()).toContain("cite_sources");
    const reminder = citationReminder("doc-0", "Lease.pdf", "Lease.pdf");
    expect(reminder).toContain("cite_sources");
    expect(reminder).toContain('"page": "1", "quote"');
    expect(reminder).not.toContain("CITATIONS");
    expect(earlierTurnsPrompt()).toContain("record of what its [N] markers cite");
    expect(EARLIER_TURNS_PROMPT).not.toContain("CITATIONS");
  });
});
