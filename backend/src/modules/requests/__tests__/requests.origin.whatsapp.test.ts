import { describe, expect, it } from "vitest";
import { memoryDb } from "../../../__tests__/helpers/memoryDb";
import { isDirectRuleRequest } from "../requests.triage.origin";

describe("where a request came from", () => {
  const store = memoryDb({
    email_intake_messages: [],
    whatsapp_messages: [
      { id: "m1", request_id: "made-by-group", starts_request: true },
      { id: "m2", request_id: "followed-by-group", starts_request: false },
    ],
  });
  it("a request a WhatsApp group made has no person behind it: Donna's channel work", async () => {
    expect(await isDirectRuleRequest(store.db, "made-by-group")).toEqual({ ok: true, data: true });
  });
  it("a request somebody else made stays theirs when a group only adds material to it", async () => {
    expect(await isDirectRuleRequest(store.db, "followed-by-group")).toEqual({ ok: true, data: false });
    expect(await isDirectRuleRequest(store.db, "by-hand")).toEqual({ ok: true, data: false });
  });
});
