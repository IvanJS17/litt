import { describe, expect, it } from "vitest";
import { createPdfQuoteMatcher, locatePdfQuoteSegment, normalizePdfQuoteText } from "./pdfQuoteSearch";
describe("batched PDF quote search", () => {
    it("handles overlapping prefixes, duplicate quotes, segments and first-page preference", () => {
        const matcher = createPdfQuoteMatcher(["she", "he", "she", "absent…hers", "never"]);
        matcher.scan(normalizePdfQuoteText("She is here, hers."), 2);
        matcher.scan("she", 3);
        expect([...matcher.whole]).toEqual([[0,2],[2,2],[1,2],[3,2]]);
    });
    it.each([100,200,400])("scans a page once for %i missing quotes", n => {
        const matcher = createPdfQuoteMatcher(Array.from({length:n}, (_,i) => `missing${i}`));
        let reads = 0;
        const text = { *[Symbol.iterator]() { for (let i=0; i<1000; i++) {reads++; yield "a";} } } as unknown as string;
        matcher.scan(text, 1);
        expect(reads).toBe(1000);
        expect(matcher.whole.size + matcher.partial.size).toBe(0);
    });
    it("keeps looking for the whole quote past a page that only starts like it, and across a page end", () => {
        const quote = normalizePdfQuoteText("El Arrendatario pagará una renta mensual de treinta mil pesos");
        const other = normalizePdfQuoteText("El Arrendatario pagará una renta mensual y el mantenimiento");
        const matcher = createPdfQuoteMatcher([quote]);
        matcher.scan(other, 1);
        matcher.scan(`x${quote.slice(0, 40)}`, 2);
        matcher.scan(`${quote.slice(40)}y`, 3);
        expect([matcher.partial.get(0), matcher.whole.get(0)]).toEqual([1, 2]);
        expect(locatePdfQuoteSegment(`${other}${quote}`, quote)).toEqual({ at: other.length, length: quote.length });
        // Cut by the end of the page: what there is of it. A clause that only starts alike: nothing.
        expect(locatePdfQuoteSegment(`x${quote.slice(0, 40)}`, quote)).toEqual({ at: 1, length: 40 });
        expect(locatePdfQuoteSegment(`${quote.slice(0, 32)}zzz`, quote.repeat(2))).toBeNull();
        // The page may end within its first words, but a letter or two in common is nothing.
        expect(locatePdfQuoteSegment(`x${quote.slice(0, 15)}`, quote, 0, false, quote.slice(15))).toEqual({ at: 1, length: 15 });
        expect(locatePdfQuoteSegment(`x${quote.slice(0, 5)}`, quote)).toBeNull();
    });
    it("counts a few letters at the end of a page only when the next page goes on with the quote", () => {
        const quote = normalizePdfQuoteText("La renta mensual será pagadera por adelantado");
        const page = `clausulasegunda${quote.slice(0, 15)}`;
        const at = page.length - 15;
        expect(locatePdfQuoteSegment(page, quote)).toBeNull();
        expect(locatePdfQuoteSegment(page, quote, 0, false, "anexounoinventariodebienes")).toBeNull();
        // The next page may open with its own header before the sentence goes on.
        expect(locatePdfQuoteSegment(page, quote, 0, false, `hoja2${quote.slice(15)}`)).toEqual({ at, length: 15 });
    });
});
