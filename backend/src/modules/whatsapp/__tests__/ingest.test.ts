import { beforeEach, describe, expect, it, vi } from "vitest";
import { createIngest, dropAssignedMessage } from "../whatsapp.ingest";
import { PROJECT, ORG, OTHER_ORG, world } from "./world";

const GROUP = "120363111@g.us";
let db: ReturnType<typeof world>;
let clock = 0;

beforeEach(() => {
  clock = 1_000;
  db = world({
    whatsapp_groups: [
      { id: "g1", org_id: ORG, group_jid: GROUP, subject: "Acme", participant_count: 3, project_id: PROJECT },
      { id: "g2", org_id: ORG, group_jid: "120363222@g.us", subject: "Sin asignar", participant_count: 3, project_id: null },
      { id: "g3", org_id: OTHER_ORG, group_jid: "120363333@g.us", subject: "Otro despacho", participant_count: 3, project_id: PROJECT },
    ],
  });
});

const snapshot = () => JSON.stringify(db.tables);
const text = (chatJid: string, body = "mensaje privado del cliente") => ({ chatJid, fromMe: false, raw: { body } });

describe("the ingestion boundary", () => {
  it.each([
    ["a person's own chat", "5215512345678@s.whatsapp.net"],
    ["a chat by hidden number", "123456789@lid"],
    ["the status updates", "status@broadcast"],
    ["a broadcast list", "1700000000@broadcast"],
    ["a channel", "120363444@newsletter"],
    ["nothing at all", ""],
  ])("drops %s without looking at it and without storing anything", async (_label, chatJid) => {
    const sink = vi.fn();
    const before = snapshot();
    const decision = await createIngest({ db: db.db, sink }).handle(ORG, text(chatJid));
    expect(decision).toEqual({ kind: "dropped", reason: "not_group" });
    expect(sink).not.toHaveBeenCalled();
    expect(snapshot()).toBe(before);
  });

  it("drops a group that is not assigned, and a group assigned in another firm", async () => {
    const sink = vi.fn();
    const ingest = createIngest({ db: db.db, sink });
    const before = snapshot();
    expect(await ingest.handle(ORG, text("120363222@g.us"))).toEqual({ kind: "dropped", reason: "unassigned" });
    expect(await ingest.handle(ORG, text("120363333@g.us"))).toEqual({ kind: "dropped", reason: "unassigned" });
    expect(await ingest.handle(ORG, text("999@g.us"))).toEqual({ kind: "dropped", reason: "unassigned" });
    expect(sink).not.toHaveBeenCalled();
    expect(snapshot()).toBe(before);
  });

  it("hands a message of an assigned group to the one sink, with where it goes, and nothing else", async () => {
    const sink = vi.fn(async () => {});
    const message = text(GROUP);
    const decision = await createIngest({ db: db.db, sink }).handle(ORG, message);
    expect(decision).toEqual({ kind: "assigned", orgId: ORG, groupJid: GROUP, projectId: PROJECT });
    expect(sink).toHaveBeenCalledTimes(1);
    expect(sink).toHaveBeenCalledWith({ orgId: ORG, groupJid: GROUP, projectId: PROJECT }, message);
  });

  it("in this slice the message of an assigned group is dropped too: no message content is stored anywhere", async () => {
    const before = snapshot();
    const decision = await createIngest({ db: db.db }).handle(ORG, text(GROUP, "texto que no debe guardarse"));
    expect(decision.kind).toBe("assigned");
    expect(snapshot()).toBe(before);
    expect(snapshot()).not.toContain("texto que no debe guardarse");
    await expect(dropAssignedMessage({ orgId: ORG, groupJid: GROUP, projectId: PROJECT }, text(GROUP))).resolves.toBeUndefined();
  });

  it("learns of a change of assignment within seconds, or at once when told", async () => {
    const ingest = createIngest({ db: db.db, now: () => clock });
    expect((await ingest.handle(ORG, text(GROUP))).kind).toBe("assigned");
    db.tables.whatsapp_groups![0]!.project_id = null;
    expect((await ingest.handle(ORG, text(GROUP))).kind).toBe("assigned");
    clock += 6_000;
    expect((await ingest.handle(ORG, text(GROUP))).kind).toBe("dropped");
    db.tables.whatsapp_groups![0]!.project_id = PROJECT;
    ingest.forget(ORG);
    expect((await ingest.handle(ORG, text(GROUP))).kind).toBe("assigned");
  });

  it("only reads which groups are assigned: one read per few seconds, never the messages", async () => {
    const from = vi.spyOn(db.db, "from");
    const ingest = createIngest({ db: db.db, now: () => clock });
    for (let i = 0; i < 50; i++) await ingest.handle(ORG, text(GROUP));
    expect(from).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledWith("whatsapp_groups");
  });
});
