/**
 * T17 stage 2: the tabular review records its citations with the cell variant
 * of cite_sources. Each entry names a cell the model read; the quote is
 * checked against that cell's summary when it is recorded and again at the end
 * of the turn, and a row the reader can no longer open is not served.
 */
import { describe, expect, it, vi } from "vitest";

import {
  CITE_TABLE_CELLS_TOOL,
  createCitationRecorder,
  tabularCitations,
} from "../citeSources";
import { loadToolInputChecker } from "../../../../lib/llm/toolInputValidation";
import type { TabularCellStore } from "../types";

const store = (): TabularCellStore => ({
  columns: [
    { index: 0, name: "Rent" },
    { index: 4, name: "Term" },
  ],
  documents: [
    { id: "row-a", filename: "Lease A.pdf" },
    { id: "row-b", filename: "Lease B.pdf" },
  ],
  cells: new Map([
    ["0:row-a", { summary: "Rent is $5,000 per month, payable in advance." }],
    ["4:row-a", { summary: "" }],
    ["0:row-b", { summary: "Rent is $7,500 per month." }],
  ]),
});

function setup(
  review: TabularCellStore = store(),
  readable: () => Promise<ReadonlySet<string> | null> = async () =>
    new Set(review.documents.map((d) => d.id)),
) {
  const readableRows = vi.fn(readable);
  const kind = tabularCitations(review, readableRows);
  const recorder = createCitationRecorder(kind);
  const events: unknown[] = [];
  return {
    kind,
    readableRows,
    events,
    rec: {
      citations: recorder.citations,
      record: async (input: unknown) => {
        const { content, event } = await recorder.record(input);
        events.push(event);
        return JSON.parse(content);
      },
    },
  };
}

const cell = (ref: number, quote: string, extra: Record<string, unknown> = {}) => ({
  ref,
  col_index: 0,
  row_index: 0,
  quote,
  ...extra,
});

describe("cite_sources, tabular cell variant", () => {
  it("records a cell the model read, checked against its summary, as a tabular citation", async () => {
    const { rec, events } = setup();
    const result = await rec.record({
      citations: [cell(1, "Rent is $5,000 per month"), cell(2, "$7,500 per month", { row_index: 1 })],
    });

    expect(result).toMatchObject({ recorded_refs: [1, 2] });
    expect(rec.citations()).toEqual([
      {
        type: "tabular_citation",
        ref: 1,
        col_index: 0,
        row_index: 0,
        col_name: "Rent",
        doc_name: "Lease A.pdf",
        quote: "Rent is $5,000 per month",
        verified: true,
      },
      expect.objectContaining({ ref: 2, row_index: 1, doc_name: "Lease B.pdf", verified: true }),
    ]);
    // One source per row, under its lowest ref.
    expect(events).toEqual([
      {
        type: "citations_recorded",
        refs: [1, 2],
        sources: [
          { name: "Lease A.pdf", type: "pdf", ref: 1 },
          { name: "Lease B.pdf", type: "pdf", ref: 2 },
        ],
        quotes_not_found: 0,
        rejected: 0,
      },
    ]);
  });

  it("flags a quote the cell does not contain and keeps it recorded as unverified", async () => {
    const { rec } = setup();
    const result = await rec.record({ citations: [cell(1, "Rent is $9,000 per month")] });

    expect(result.quotes_not_found).toEqual([{ ref: 1, quote: "Rent is $9,000 per month" }]);
    expect(result.next).toContain("not found");
    expect(rec.citations()).toMatchObject([{ ref: 1, verified: false }]);
  });

  it("refuses cells outside the review, unread, or empty, and says why", async () => {
    const { rec } = setup();
    const result = await rec.record({
      citations: [
        cell(1, "x", { col_index: 5 }),
        cell(2, "x", { col_index: 1 }),
        cell(3, "x", { col_index: 1, row_index: 0 }),
        { ref: 4, col_index: "0", row_index: 0, quote: "x" },
      ],
    });

    expect(rec.citations()).toEqual([]);
    expect(result.rejected).toEqual([
      { ref: 1, error: "COL:5 ROW:0 is not a cell of this review." },
      { ref: 2, error: "COL:1 ROW:0 is empty." },
      { ref: 3, error: "COL:1 ROW:0 is empty." },
      {
        ref: 4,
        error: "Each entry needs a positive integer ref, a col_index and row_index, and a quote.",
      },
    ]);
  });

  it("refuses a cell that was never read with read_table_cells", async () => {
    const review = store();
    review.cells.delete("0:row-b");
    const { rec } = setup(review);
    const result = await rec.record({ citations: [cell(1, "Rent", { row_index: 1 })] });
    expect(result.rejected).toEqual([
      { ref: 1, error: "Read COL:0 ROW:1 with read_table_cells before citing it." },
    ]);
  });

  it("does not serve a row the reader can no longer open (rule 2)", async () => {
    const review = store();
    // The row was readable when the cell was loaded; it is not now.
    const { rec, readableRows } = setup(review, async () => new Set(["row-b"]));
    const result = await rec.record({
      citations: [cell(1, "Rent is $5,000 per month"), cell(2, "$7,500 per month", { row_index: 1 })],
    });

    expect(readableRows).toHaveBeenCalledTimes(1);
    expect(result.rejected).toEqual([
      { ref: 1, error: "COL:0 ROW:0 is not a cell of this review." },
    ]);
    expect(rec.citations().map((c) => c.ref)).toEqual([2]);
  });

  it("serves no cell when the review cannot be checked at all", async () => {
    const { rec } = setup(store(), async () => null);
    const result = await rec.record({ citations: [cell(1, "Rent is $5,000 per month")] });
    expect(rec.citations()).toEqual([]);
    expect(result.rejected).toEqual([{ ref: 1, error: "The table could not be read." }]);
  });

  it("finalizes: drops what the reader can no longer open and checks the quotes again", async () => {
    const review = store();
    let open: ReadonlySet<string> = new Set(["row-a", "row-b"]);
    const { rec, kind } = setup(review, async () => open);
    await rec.record({
      citations: [cell(1, "Rent is $5,000 per month"), cell(2, "$7,500 per month", { row_index: 1 })],
    });

    // Between the call and the end of the turn: row-b is withdrawn and the
    // first cell is regenerated with other words.
    open = new Set(["row-a"]);
    review.cells.set("0:row-a", { summary: "Rent is $6,000 per month." });
    const closed = await kind.finalize!(rec.citations());

    expect(closed.map((c) => [c.ref, c.verified])).toEqual([[1, false]]);
  });

  it("keeps one quote per entry: an entry listing several is refused, and a ref twice in a call", async () => {
    const { rec } = setup();
    const result = await rec.record({
      citations: [
        { ...cell(1, "Rent is $5,000 per month"), quotes: ["a", "b"] },
        cell(2, "Rent is $5,000 per month"),
        cell(2, "payable in advance"),
      ],
    });
    expect(result.rejected).toEqual([
      { ref: 1, error: expect.stringContaining("one quote") },
      { ref: 2, error: expect.stringContaining("Ref 2 is already used") },
    ]);
    expect(rec.citations().map((c) => c.ref)).toEqual([2]);
  });

  it("is a tool whose input the enforced validator accepts", async () => {
    const checker = await loadToolInputChecker("enforce");
    const tool = CITE_TABLE_CELLS_TOOL.function;
    expect(tool.name).toBe("cite_sources");
    const check = checker(tool.name, tool.parameters);
    expect(
      check?.({
        citations: [{ ref: 1, col_index: 0, row_index: 2, quote: "verbatim text from the cell" }],
      }).success,
    ).toBe(true);
  });
});
