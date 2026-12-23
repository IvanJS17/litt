import { afterEach, describe, expect, it, vi } from "vitest";
import { bestEffort } from "../observability/report";

describe("bestEffort", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("passes a resolved value through", async () => {
    await expect(bestEffort(Promise.resolve("done"), { what: "tail" })).resolves.toBe(
      "done",
    );
  });

  it("swallows a rejection, logs it once, and resolves to undefined", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const documentId = "3f8b2c1a-9d4e-4f6a-8b7c-1a2b3c4d5e6f";
    const error = Object.assign(new Error("duplicate key: Contrato confidencial.docx"), {
      code: "23505",
      details: "Key (email)=(ana@cliente.mx) already exists.",
      access_token: "private-token",
    });

    await expect(
      bestEffort(Promise.reject(error), {
        what: "storage-delete:rollback",
        tags: { component: "storage", storage_operation: "delete" },
        extra: { documentId, filename: "Contrato confidencial.docx" },
      }),
    ).resolves.toBeUndefined();

    // A sanitized report line, then the local line.
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0]?.[0]).toBe("[report]");
    expect(String(warn.mock.calls[0]?.[1])).not.toContain(documentId);
    expect(warn).toHaveBeenCalledWith(
      "[best-effort] storage-delete:rollback failed",
      expect.objectContaining({
        component: "storage",
        storage_operation: "delete",
        documentId,
        error: expect.objectContaining({ code: "23505", name: "Error" }),
      }),
    );
    // No field of the document or of a credential reaches either line.
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/confidencial|ana@cliente|private-token|duplicate key/);
  });
});
