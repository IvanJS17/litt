import { describe, expect, it } from "vitest";
import { boundSummarySource, checkSummaryAnswer } from "../summaries.check";
import { SUMMARY_INPUT_MAX_CHARS } from "../summaries.shared";

const SOURCE = [
  "[Page 1]\nEscritura pública número 4,872. En la ciudad de Santiago de Querétaro, a los doce días del mes de agosto de dos mil veintidós.",
  "[Page 2]\nEl precio pactado es la cantidad de $1,800,000.00 pesos, que se cubre con un enganche.",
].join("\n");

const answer = (patch: Record<string, unknown>) =>
  JSON.stringify({ about: [], key_data: [], points: [], ...patch });

describe("checking a summary against its text", () => {
  it("drops what no quote proves, keeps what one does, and never keeps the value of a datum it cannot confirm", () => {
    const checked = checkSummaryAnswer(
      answer({
        about: [{ text: "Escritura de compraventa.", citations: [{ page: 1, quote: "Escritura pública número 4,872" }] }],
        key_data: [
          { field: "amount", label: null, value: "$1,800,000.00", citation: { page: 2, quote: "la cantidad de $1,800,000.00 pesos" } },
          { field: "date", label: null, value: "1 de enero de 2020", citation: { page: 1, quote: "el primero de enero de dos mil veinte" } },
          { field: "notary", label: null, value: null, citation: null },
        ],
        points: [
          { section: null, title: "Precio", text: "Se pactó un precio.", citations: [{ page: 2, quote: "El precio pactado es la cantidad" }] },
          { section: null, title: "Inventado", text: "Algo que no está.", citations: [{ page: 2, quote: "la vendedora renuncia a todo derecho" }] },
        ],
      }),
      SOURCE,
    );
    expect(checked?.about).toHaveLength(1);
    expect(checked?.points.map((p) => p.title)).toEqual(["Precio"]);
    expect(checked?.points[0].citations[0]).toEqual({ page: 2, quote: "El precio pactado es la cantidad" });
    expect(checked?.key_data).toEqual([
      expect.objectContaining({ field: "amount", status: "found", value: "$1,800,000.00", citation: { page: 2, quote: "la cantidad de $1,800,000.00 pesos" } }),
      { field: "date", label: null, status: "unconfirmed", value: null, citation: null },
      { field: "notary", label: null, status: "absent", value: null, citation: null },
    ]);
    expect(JSON.stringify(checked)).not.toContain("1 de enero de 2020");
    expect(JSON.stringify(checked)).not.toContain("la vendedora");
  });

  it("is null when nothing survives or the answer is not the JSON asked for", () => {
    expect(checkSummaryAnswer(answer({ points: [{ title: "x", text: "y", citations: [{ page: 1, quote: "texto que no existe en el documento" }] }] }), SOURCE)).toBeNull();
    expect(checkSummaryAnswer("Claro, aquí está el resumen", SOURCE)).toBeNull();
  });

  it("cuts a text over the bound at a page and says which page was the last one read", () => {
    const page = (n: number) => `[Page ${n}]\n${"palabra ".repeat(40_000)}`;
    const bounded = boundSummarySource([page(1), page(2), page(3)].join("\n"));
    expect(bounded.text.length).toBeLessThanOrEqual(SUMMARY_INPUT_MAX_CHARS);
    expect(bounded.truncated).toEqual({ last_page: 1 });
    expect(boundSummarySource("[Page 1]\ncorto").truncated).toBeNull();
  });
});
