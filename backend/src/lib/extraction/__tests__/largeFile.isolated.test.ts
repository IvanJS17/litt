import { createHash, randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { ExtractionBusyError, runIsolatedExtraction, stopExtractionProcess } from "../isolated";
import { claimLargeFile, LARGE_FILE_BYTES, tryClaimLargeFile } from "../largeFile";

afterAll(() => stopExtractionProcess());

describe("a large file", () => {
  it("reaches the parser in pieces, byte for byte", async () => {
    const attached = randomBytes(LARGE_FILE_BYTES);
    const source = Buffer.from(
      `Subject: x\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: application/pdf\r\n` +
      `Content-Disposition: attachment; filename="a.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${attached.toString("base64")}\r\n--b--\r\n`,
    );
    const result = await runIsolatedExtraction("mailParse", async () => new Uint8Array(source).buffer, {
      args: { maxAttachmentBytes: 2 * LARGE_FILE_BYTES },
    });
    const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
    expect(result.attachments.map((attachment) => sha(attachment.bytes))).toEqual([sha(attached)]);
  }, 60_000);

  it("is read one at a time: a second claim waits and then answers busy, not failed", async () => {
    const release = tryClaimLargeFile()!;
    expect(tryClaimLargeFile()).toBeNull();
    await expect(claimLargeFile(0)).rejects.toBeInstanceOf(ExtractionBusyError);
    release();
    (await claimLargeFile(0))();
  });
});
