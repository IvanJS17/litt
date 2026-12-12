/**
 * The timeline step for a table read, in the person's language. The server
 * names the step «1 column × 400 rows» (`renderTableCells`, the label of its
 * `doc_read` event: the model-facing text and what is stored); the client
 * turns that count into the localized ICU plural. A label that is not in that
 * shape (a document's name, an older stored turn) is returned as it is.
 */
const TABLE_READ_LABEL = /^(\d+) columns? × (\d+) rows?$/;

export function tableReadLabel(
    label: string,
    t: (key: "assistant.eventBlocks.tableCellsRead", values: { columns: number; rows: number }) => string,
): string {
    const match = TABLE_READ_LABEL.exec(label);
    if (!match) return label;
    return t("assistant.eventBlocks.tableCellsRead", { columns: Number(match[1]), rows: Number(match[2]) });
}
