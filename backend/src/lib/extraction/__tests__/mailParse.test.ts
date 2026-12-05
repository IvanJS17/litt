import { describe, expect, it } from "vitest";
import { parseMail, safeAttachmentName } from "../mailParse";
import { EXTRACTION_OPS } from "../ops";

const buffer = (text: string) => {
  const bytes = Buffer.from(text.replace(/\n/g, "\r\n"), "utf8");
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

const part = (name: string, type: string, content: string, disposition = "attachment") =>
  `--B\nContent-Type: ${type}; name="${name}"\nContent-Disposition: ${disposition}; filename="${name}"\nContent-Transfer-Encoding: base64\n\n${Buffer.from(content).toString("base64")}\n`;

const mail = (parts: string[], body = "Hola, adjunto el contrato.") =>
  `From: Ana <ana@client.com>\nTo: solicitudes@firm.mx\nSubject: =?UTF-8?B?${Buffer.from("Revisión del contrato").toString("base64")}?=\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="B"\n\n--B\nContent-Type: text/plain; charset=utf-8\n\n${body}\n${parts.join("")}--B--\n`;

describe("reading an email", () => {
  it("decodes the subject and the text, and keeps the documents the product accepts", async () => {
    const result = await parseMail(buffer(mail([part("Contrato.pdf", "application/pdf", "%PDF-1.4 fake")])));
    expect(result.subject).toBe("Revisión del contrato");
    expect(result.text).toBe("Hola, adjunto el contrato.");
    expect(result.attachments.map((a) => [a.filename, a.fileType, Buffer.from(a.bytes).toString()])).toEqual([["Contrato.pdf", "pdf", "%PDF-1.4 fake"]]);
    expect(result.leftOut).toEqual({ type: 0, size: 0, count: 0 });
  });

  it("leaves out a file type the product does not store, and says so by count", async () => {
    const result = await parseMail(buffer(mail([part("setup.exe", "application/octet-stream", "MZ"), part("nota.md", "text/markdown", "# nota")])));
    expect(result.attachments.map((a) => a.filename)).toEqual(["nota.md"]);
    expect(result.leftOut).toEqual({ type: 1, size: 0, count: 0 });
  });

  it("leaves out a file bigger than the limit and the files beyond the count", async () => {
    const result = await parseMail(
      buffer(mail([part("grande.pdf", "application/pdf", "x".repeat(50)), part("a.pdf", "application/pdf", "1"), part("b.pdf", "application/pdf", "2"), part("c.pdf", "application/pdf", "3")])),
      { maxAttachmentBytes: 10, maxAttachments: 2 },
    );
    expect(result.attachments.map((a) => a.filename)).toEqual(["a.pdf", "b.pdf"]);
    expect(result.leftOut).toEqual({ type: 0, size: 1, count: 1 });
  });

  it("leaves out a Word file that is not a Word package, as an upload of it would be refused", async () => {
    const result = await parseMail(buffer(mail([part("falso.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "not a zip")])));
    expect(result.attachments).toEqual([]);
    expect(result.leftOut).toEqual({ type: 1, size: 0, count: 0 });
  });

  it("does not keep a picture shown inside the message (a logo, a signature)", async () => {
    const result = await parseMail(buffer(mail([part("logo.png", "image/png", "PNG", "inline")])));
    expect(result.attachments).toEqual([]);
    expect(result.leftOut.type).toBe(0);
  });

  it("cuts the text at the limit it was given", async () => {
    const result = await parseMail(buffer(mail([], "a".repeat(500))), { maxChars: 100 });
    expect(result.text).toHaveLength(100);
  });

  it("reads the text of an HTML-only message without its markup", async () => {
    const html = `From: a@b.com\nSubject: x\nContent-Type: text/html; charset=utf-8\n\n<html><body><p>Hola <b>mundo</b></p><script>alert(1)</script></body></html>\n`;
    const result = await parseMail(buffer(html));
    expect(result.text).toContain("Hola");
    expect(result.text).not.toMatch(/<|alert/);
  });

  it("is one of the isolated parser's operations, so it never runs in the API process", () => {
    expect(Object.keys(EXTRACTION_OPS)).toContain("mailParse");
  });
});

describe("a stored file name", () => {
  it.each([
    ["../../etc/passwd", "passwd"],
    ["C:\\Users\\x\\Contrato.docx", "Contrato.docx"],
    ["  ..  ", "adjunto-1"],
    ["", "adjunto-1"],
    ["a<b>:c|d?.pdf", "abcd.pdf"],
  ])("makes %j into %j", (raw, expected) => expect(safeAttachmentName(raw, 0)).toBe(expected));

  it("shortens a long name and keeps its extension", () => {
    const name = safeAttachmentName(`${"n".repeat(300)}.pdf`, 0);
    expect(name.length).toBeLessThanOrEqual(120);
    expect(name.endsWith(".pdf")).toBe(true);
  });
});
