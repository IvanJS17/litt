import { describe, expect, it } from "vitest";
import type { DownloadNaming } from "@mike/contracts";
import sharedCases from "../../../../packages/download-naming/cases.json";
import { downloadName } from "./downloadNaming";

describe("downloadName", () => {
    it.each(sharedCases)("$name", ({ naming, facts, expected }) => {
        expect(downloadName(naming as DownloadNaming | null, facts)).toBe(expected);
    });
});
