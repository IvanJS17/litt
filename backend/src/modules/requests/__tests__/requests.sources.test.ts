import { describe, expect, it } from "vitest";
import { memoryDb } from "../../../__tests__/helpers/memoryDb";
import { loadRequestSources } from "../requests.intake";

describe("where a request came from, for the screen", () => {
  const store = memoryDb({
    whatsapp_messages: [
      { id: "m1", request_id: "r-1", starts_request: true, org_id: "o", group_jid: "1@g.us" },
      { id: "m2", request_id: "r-1", starts_request: true, org_id: "o", group_jid: "1@g.us" },
      { id: "m3", request_id: "r-2", starts_request: false, org_id: "o", group_jid: "1@g.us" },
    ],
    whatsapp_groups: [
      { org_id: "o", group_jid: "1@g.us", subject: "Iguala Acme" },
      { org_id: "other", group_jid: "1@g.us", subject: "Otro despacho" },
    ],
  });
  it("names the group that made it, once; a request a group only added material to has no source", async () => {
    const sources = await loadRequestSources(store.db, ["r-1", "r-2", "r-3"]);
    expect([...sources.entries()]).toEqual([["r-1", { kind: "whatsapp", group: "Iguala Acme" }]]);
    expect((await loadRequestSources(store.db, [])).size).toBe(0);
  });
});
