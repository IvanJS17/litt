import type { Row, RpcHandler } from "./memoryDb";

/**
 * The database functions of 20261213_01, 20261213_02 and 20261213_03, answered from the same tables, line for line as the SQL
 * does them. In the database the per-matter / per-group advisory lock makes each call atomic; here a handler is synchronous, so it
 * is atomic too. The SQL itself (the lock, the counts, the grants) is covered by donnaAnswerCap.postgres.test.ts and clientAnswers.postgres.test.ts,
 * which only run where a disposable PostgreSQL is given (CI’s `postgres` job gives one).
 */
export const donnaRpcs: Record<string, RpcHandler> = {
  reserve_client_assistant_answer: (args, tables) => {
    const matterId = args.p_matter_id as string;
    const start = String(args.p_month_start);
    const end = String(args.p_month_end);
    const nowMs = Date.parse(String(args.p_now));
    const holdMs = Number(args.p_hold_seconds) * 1000;
    const caps = (tables.client_assistant_cap_events ?? []).filter((row) => row.matter_id === matterId);
    const latest = caps.sort((a, b) => Number(b.seq) - Number(a.seq))[0];
    const cap = latest ? Number(latest.monthly_cap) : Number(args.p_default_cap);
    const events = tables.client_assistant_events ?? [];
    const inMonth = (at: unknown) => String(at) >= start && String(at) < end;
    const used = events.filter((row) => row.matter_id === matterId && row.result === "answered" && row.door !== "prueba" && inMonth(row.created_at)).length;
    const held = (tables.client_assistant_reservations ?? []).filter(
      (row) =>
        row.matter_id === matterId &&
        inMonth(row.created_at) &&
        Date.parse(String(row.created_at)) > nowMs - holdMs &&
        !events.some((event) => event.reservation_id === row.id),
    ).length;
    if (args.p_reserve !== true) return [{ o_allowed: used + held < cap, o_used: used + held, o_cap: cap, o_reservation_id: null }];
    if (used + held >= cap) return [{ o_allowed: false, o_used: used + held, o_cap: cap, o_reservation_id: null }];
    const id = crypto.randomUUID();
    (tables.client_assistant_reservations ??= []).push({ id, matter_id: matterId, door: args.p_door, created_at: args.p_now });
    return [{ o_allowed: true, o_used: used + held + 1, o_cap: cap, o_reservation_id: id }];
  },
  reserve_whatsapp_donna_reply: (args, tables) => {
    const rows: Row[] = (tables.whatsapp_donna_replies ??= []);
    const sameGroup = (row: Row) => row.org_id === args.p_org_id && row.group_jid === args.p_group_jid;
    if (rows.some((row) => sameGroup(row) && row.wa_message_id === args.p_wa_message_id)) return false;
    const count = rows.filter((row) => sameGroup(row) && String(row.created_at) >= String(args.p_since) && row.status !== "released").length;
    if (count >= Number(args.p_limit)) return false;
    rows.push({
      id: crypto.randomUUID(),
      org_id: args.p_org_id,
      group_jid: args.p_group_jid,
      project_id: args.p_project_id,
      wa_message_id: args.p_wa_message_id,
      status: "reserved",
      reply_text: null,
      attempts: 0,
      created_at: args.p_now,
      updated_at: args.p_now,
    });
    return true;
  },
  // Queues an approved answer in the door's outbox, once, under the same hourly bound (20261213_03).
  enqueue_client_answer_reply: (args, tables) => {
    const rows: Row[] = (tables.whatsapp_donna_replies ??= []);
    const key = `answer:${args.p_answer_id}`;
    const sameGroup = (row: Row) => row.org_id === args.p_org_id && row.group_jid === args.p_group_jid;
    const mine = rows.find((row) => sameGroup(row) && row.wa_message_id === key);
    if (mine && ["reserved", "pending", "sent"].includes(String(mine.status))) return "exists";
    const count = rows.filter(
      (row) => sameGroup(row) && String(row.created_at) >= String(args.p_since) && row.status !== "released" && row.wa_message_id !== key,
    ).length;
    if (count >= Number(args.p_limit)) return "bound";
    if (mine) Object.assign(mine, { status: "reserved", reply_text: null, attempts: 0, sent_wa_message_id: null, created_at: args.p_now, updated_at: args.p_now });
    else
      rows.push({
        id: crypto.randomUUID(),
        org_id: args.p_org_id,
        group_jid: args.p_group_jid,
        project_id: args.p_project_id,
        wa_message_id: key,
        answer_id: args.p_answer_id,
        status: "reserved",
        reply_text: null,
        attempts: 0,
        created_at: args.p_now,
        updated_at: args.p_now,
      });
    return "queued";
  },
};
