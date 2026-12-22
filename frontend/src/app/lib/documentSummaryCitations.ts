import type { SummaryCitation, SummaryContent } from "@/app/lib/mikeApi";

/**
 * Every citation of a summary in one order, so «Cita 2 de 10» and the ‹ › of the quote card walk the whole summary:
 * the sentences about the document, then the key data, then the main points. `about[i][j]` is the position of the
 * j-th citation of the i-th sentence in `list`; `keyData[i]` that of the i-th datum (null when it has none).
 */
export type SummaryCitationIndex = {
    list: SummaryCitation[];
    about: number[][];
    keyData: (number | null)[];
    points: number[][];
};

export function indexSummaryCitations(content: SummaryContent): SummaryCitationIndex {
    const list: SummaryCitation[] = [];
    const add = (citation: SummaryCitation) => list.push(citation) - 1;
    return {
        about: content.about.map((sentence) => sentence.citations.map(add)),
        keyData: content.key_data.map((datum) => (datum.status === "found" && datum.citation ? add(datum.citation) : null)),
        points: content.points.map((point) => point.citations.map(add)),
        list,
    };
}
