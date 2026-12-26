import { describe, expect, it } from "vitest";
import sharedCases from "../../../packages/download-naming/cases.json";
import { checkDownloadNaming, downloadName, type DownloadNaming } from "./downloadNaming";

describe("downloadName", () => {
    it.each(sharedCases)("$name", ({ naming, facts, expected }) => {
        expect(downloadName(naming as DownloadNaming | null, facts)).toBe(expected);
    });
});

describe("checkDownloadNaming", () => {
    it("refuses an unknown element, a repeated one and a list without the document", () => {
        const refused = (elements: string[]) => checkDownloadNaming({ elements, separator: "_", date: "DDMMYYYY" }).ok === false;
        expect(refused(["document", "email"])).toBe(true);
        expect(refused(["document", "version", "version"])).toBe(true);
        expect(refused(["version", "date"])).toBe(true);
        expect(refused(["document"])).toBe(false);
    });
});
