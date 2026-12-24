import { createHash, randomBytes } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { ExtractionBusyError, runIsolatedExtraction, stopExtractionProcess } from "../isolated";
import { claimLargeFile, holdsLargeClaim, LARGE_FILE_BYTES, tryClaimLargeFile, withLargeClaim, withLargeFileTurn } from "../largeFile";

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

  it("is not downloaded until its turn comes; a smaller one does not wait", async () => {
    const release = tryClaimLargeFile()!;
    const download = vi.fn(async () => holdsLargeClaim());
    await expect(withLargeFileTurn(LARGE_FILE_BYTES + 1, download, 0)).rejects.toBeInstanceOf(ExtractionBusyError);
    expect(download).not.toHaveBeenCalled();
    await expect(withLargeFileTurn(LARGE_FILE_BYTES, download, 0)).resolves.toBe(false);

    const turn = withLargeFileTurn(LARGE_FILE_BYTES + 1, download);
    expect(download).toHaveBeenCalledTimes(1);
    release();
    await expect(turn).resolves.toBe(true);
    tryClaimLargeFile()!();
  });

  it("makes a small parse that runs LibreOffice wait too", async () => {
    const release = tryClaimLargeFile()!;
    let settled = false;
    // Not an Office file: once it is its turn, the parse fails without converting anything.
    const parse = runIsolatedExtraction("legacyOfficeText", async () => new ArrayBuffer(8))
      .then(() => {}, () => {})
      .finally(() => { settled = true; });
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(settled).toBe(false);
    release();
    await parse;
  }, 60_000);

  it("never leaves its holder waiting for a request slot that the parses waiting for the claim hold", async () => {
    const release = tryClaimLargeFile()!;
    // Three .doc/.ppt parses, one per request slot, each waiting for the claim.
    const readers = Array.from({ length: 3 }, () =>
      runIsolatedExtraction("legacyOfficeText", async () => new ArrayBuffer(8)).catch(() => {}));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const holder = withLargeClaim(release, () =>
        runIsolatedExtraction("markdownText", async () => new TextEncoder().encode("# held").buffer));
      const blocked = new Promise<string>((resolve) => { timer = setTimeout(() => resolve("blocked"), 30_000); });
      await expect(Promise.race([holder, blocked])).resolves.toBe("# held");
    } finally {
      clearTimeout(timer);
      release();
      await Promise.all(readers);
    }
  }, 90_000);

  it("is held by the call that took it, not by whatever else runs on the thread", async () => {
    let finish!: () => void;
    let inside: boolean | undefined;
    const holder = withLargeClaim(tryClaimLargeFile(), () => new Promise<void>((resolve) => {
      inside = holdsLargeClaim();
      finish = resolve;
    }));
    expect([inside, holdsLargeClaim()]).toEqual([true, false]);
    finish();
    await holder;
    tryClaimLargeFile()!();
  });
});
