import { describe, expect, it } from "vitest";
import { createTranslator } from "use-intl";
import enUS from "../../../../packages/i18n/messages/en-US.json";
import esMX from "../../../../packages/i18n/messages/es-MX.json";
import { tableReadLabel } from "./tableReadLabel";

const translate = (locale: "en-US" | "es-MX") => {
    const t = createTranslator({ locale, messages: locale === "en-US" ? enUS : esMX });
    return (key: "assistant.eventBlocks.tableCellsRead", values: { columns: number; rows: number }) => t(key, values);
};

// The backend's label (backend/src/modules/chat/engine/tools/tableCells.test.ts
// pins «1 column × 400 rows»); the client says it in the person's language.
describe("tableReadLabel", () => {
    it("says «Leído 1 columna × 1 fila» with the right plural in es-MX", () => {
        const es = translate("es-MX");
        expect(tableReadLabel("1 column × 1 row", es)).toBe("1 columna × 1 fila");
        expect(tableReadLabel("3 columns × 400 rows", es)).toBe("3 columnas × 400 filas");
    });

    it("keeps the singular and the plural in en-US", () => {
        const en = translate("en-US");
        expect(tableReadLabel("1 column × 1 row", en)).toBe("1 column × 1 row");
        expect(tableReadLabel("2 columns × 5 rows", en)).toBe("2 columns × 5 rows");
    });

    it("leaves any other label alone, such as a document's name", () => {
        expect(tableReadLabel("Contrato.docx", translate("es-MX"))).toBe("Contrato.docx");
    });
});
