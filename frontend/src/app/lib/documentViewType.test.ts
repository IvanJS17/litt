import { describe, expect, it } from "vitest";

import { resolveDocumentViewType, resolvePanelDocumentType } from "./documentViewType";

describe("resolveDocumentViewType", () => {
  it.each([
    ["contract.docx", null, "docx"],
    ["contract.doc", null, "pdf"],
    ["model.xlsx", null, "spreadsheet"],
    ["model.xlsm", null, "spreadsheet"],
    ["model.xls", null, "spreadsheet"],
    ["filing.pdf", null, "pdf"],
    ["deck.pptx", null, "presentation"],
    ["deck.ppt", null, "pdf"],
    ["unknown.bin", null, "pdf"],
    [null, "spreadsheet", "spreadsheet"],
    [null, "application/vnd.ms-excel", "spreadsheet"],
    [null, "application/msword", "pdf"],
    [
      null,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "docx",
    ],
    [
      null,
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "presentation",
    ],
    [null, "application/vnd.ms-powerpoint", "pdf"],
    [null, "application/pdf", "pdf"],
    ["notes.md", null, "markdown"],
    ["NOTES.MD", null, "markdown"],
    [null, "md", "markdown"],
    [null, "text/markdown", "markdown"],
    [null, "text/markdown; charset=utf-8", "markdown"],
    [null, "Text/Markdown ;charset=UTF-8", "markdown"],
    ["readme.markdown", null, "markdown"],
  ] as const)(
    "resolves filename %s and file type %s to %s",
    (filename, fileType, expected) => {
      expect(resolveDocumentViewType({ filename, fileType })).toBe(expected);
    },
  );

  it("allows a caller to override the legacy Word viewer", () => {
    expect(
      resolveDocumentViewType({
        filename: "contract.doc",
        legacyDocViewType: "docx",
      }),
    ).toBe("docx");
  });

  it("prefers an available PDF rendition for Word documents", () => {
    expect(
      resolveDocumentViewType({
        filename: "contract.docx",
        preferPdfForWord: true,
      }),
    ).toBe("pdf");
  });

  it("keeps spreadsheets in the spreadsheet viewer when a PDF rendition exists", () => {
    expect(
      resolveDocumentViewType({
        filename: "model.xlsx",
        preferPdfForWord: true,
      }),
    ).toBe("spreadsheet");
  });

  it("gives pictures and voice notes their own viewer, by name or by type", () => {
    for (const filename of ["foto.jpg", "captura.PNG", "imagen.webp", "x.jpeg"]) expect(resolveDocumentViewType({ filename })).toBe("image");
    expect(resolveDocumentViewType({ fileType: "image/png" })).toBe("image");
    for (const filename of ["nota.ogg", "nota.opus", "nota.m4a", "nota.mp3", "nota.wav"]) expect(resolveDocumentViewType({ filename })).toBe("audio");
    expect(resolveDocumentViewType({ fileType: "audio/ogg; codecs=opus" })).toBe("audio");
    expect(resolveDocumentViewType({ filename: "contrato.pdf" })).toBe("pdf");
  });
});

describe("resolvePanelDocumentType", () => {
  it("sends a deck over the wire as a pdf, which its title tells apart again", () => {
    expect(resolvePanelDocumentType({ filename: "deck.pptx" })).toBe("pdf");
    expect(
      resolveDocumentViewType({ filename: "deck.pptx", fileType: "pdf" }),
    ).toBe("presentation");
  });
});
