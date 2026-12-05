import { beforeEach, describe, expect, it, vi } from "vitest";

import { decideVerificationFinding, getVerificationFindings, MikeApiError } from "./mikeApi";

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("./authEvents", () => ({ authenticatedFetch: fetchMock }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => fetchMock.mockReset());

describe("findings of a review task API", () => {
  it("reads the findings of an answer by its message id, encoding it", async () => {
    fetchMock.mockResolvedValue(json({ turn_kind_id: "k1", answer_message_id: "m/1", findings: [] }));
    await expect(getVerificationFindings("m/1")).resolves.toMatchObject({ turn_kind_id: "k1" });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/training/verification/findings?answer_message_id=m%2F1");
  });

  it("treats the uniform 404 as no findings stored, and rethrows any other failure", async () => {
    fetchMock.mockResolvedValue(json({}, 404));
    await expect(getVerificationFindings("m1")).resolves.toBeNull();
    fetchMock.mockResolvedValue(json({}, 500));
    await expect(getVerificationFindings("m1")).rejects.toBeInstanceOf(MikeApiError);
  });

  it("decides one finding with a JSON body", async () => {
    fetchMock.mockResolvedValue(json({ ordinal: 2, decision: "other", note: "porque sí" }));
    await decideVerificationFinding("k/1", 2, { decision: "other", note: "porque sí" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/training/verification/k%2F1/findings/2");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ decision: "other", note: "porque sí" });
  });

  it("sends no note as an absent one", async () => {
    fetchMock.mockResolvedValue(json({ ordinal: 1 }));
    await decideVerificationFinding("k1", 1, { decision: "correct", note: null });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ decision: "correct" });
  });
});
