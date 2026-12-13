import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// What the migration of the lawyer's answers (20261213_03) must be, read as text (the database itself, with its triggers and its
// outbox function, is clientAnswers.postgres.test.ts, which only runs where a disposable PostgreSQL is given (CI’s `postgres` job does), so
// this file is what CI checks): re-runnable, in the ledger of schema.sql once, folded into schema.sql, the answer rows frozen and
// the record insert-only with their triggers named (also against TRUNCATE), RLS on, minimal grants, a fixed search_path on every
// function, no automatic deletion, and no check that compares a nullable column without `is [not] null`.
const NAME = "20261213_03_litt_client_answers.sql";
const sql = readFileSync(resolve(__dirname, "../../migrations", NAME), "utf8");
const schema = readFileSync(resolve(__dirname, "../../schema.sql"), "utf8");
const code = (text: string) => text.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
const body = code(sql);

describe("the migration of the lawyer's answers", () => {
  it("is re-runnable: nothing is created, added or replaced without its guard", () => {
    for (const match of body.matchAll(/create\s+(unique\s+)?(table|index)\s+(?!if not exists)/gi)) throw new Error(`unguarded ${match[0]}`);
    for (const match of body.matchAll(/add\s+column\s+(?!if not exists)/gi)) throw new Error(`unguarded ${match[0]}`);
    for (const match of body.matchAll(/create\s+function/gi)) throw new Error(`not create or replace: ${match[0]}`);
    for (const [, table, name] of body.matchAll(/alter table (public\.\w+)\s+add constraint (\w+)/gi))
      expect(body, `${name} is dropped before it is added`).toContain(`alter table ${table} drop constraint if exists ${name};`);
    for (const [, name, table] of body.matchAll(/create trigger (\w+)[\s\S]*?on (public\.\w+)/gi))
      expect(body, `${name} is dropped before it is created`).toContain(`drop trigger if exists ${name} on ${table};`);
    expect(sql.startsWith("-- Migration date: 2026-12-13")).toBe(true);
  });

  it("is in the ledger of schema.sql once, after the one before it, and its statements are folded into schema.sql", () => {
    expect(schema.split(`('${NAME}')`)).toHaveLength(2);
    expect(schema.indexOf(`('${NAME}')`)).toBeGreaterThan(schema.indexOf("('20261213_02_litt_donna_answer_cap.sql')"));
    const first = body.indexOf("alter table public.matter_requests");
    expect(first).toBeGreaterThan(-1);
    expect(code(schema)).toContain(body.slice(first).trim());
  });

  it("the answers are frozen once approved and never deleted or truncated; the record is insert-only: triggers named, RLS on, minimal grants", () => {
    for (const trigger of ["client_answers_guard_trigger", "client_answers_no_truncate_trigger", "client_answer_events_guard_trigger", "client_answer_events_no_truncate_trigger"])
      expect(body).toContain(`create trigger ${trigger}`);
    expect(body).toMatch(/before insert or update or delete on public\.client_answers/);
    expect(body).toMatch(/before truncate on public\.client_answers/);
    expect(body).toMatch(/before insert or update or delete on public\.client_answer_events/);
    expect(body).toMatch(/before truncate on public\.client_answer_events/);
    expect(body).toContain("an approved answer is frozen");
    expect(body).toContain("encode(sha256(convert_to(new.body, 'UTF8')), 'hex')");
    for (const table of ["client_answers", "client_answer_events"]) {
      expect(body).toContain(`alter table public.${table} enable row level security;`);
      expect(body).toContain(`revoke all on public.${table} from public, anon, authenticated;`);
    }
    expect(body).toContain("grant select, insert, update on public.client_answers to service_role;");
    expect(body).toContain("grant select, insert on public.client_answer_events to service_role;");
    expect(body).not.toMatch(/grant [^;]*\b(delete|truncate|all)\b[^;]* to service_role/i);
  });

  it("every function has a fixed search_path; the one the backend calls may be run only by the backend role", () => {
    const functions = [...body.matchAll(/create or replace function (public\.\w+)\(([\s\S]*?)\)\s*returns[\s\S]*?\$\$;/gi)];
    expect(functions.map((match) => match[1])).toEqual(["public.client_answers_guard", "public.client_answer_events_guard", "public.enqueue_client_answer_reply"]);
    for (const [whole, name] of functions) {
      expect(whole, `${name} fixes its search_path`).toContain("set search_path = public");
      expect(body, `${name} is not open to the public`).toMatch(new RegExp(`revoke all on function ${name.replace(".", "\\.")}\\([^)]*\\) from public, anon, authenticated;`));
    }
    expect(body).toMatch(/grant execute on function public\.enqueue_client_answer_reply\(uuid, text, uuid, uuid, timestamptz, integer, timestamptz\) to service_role;/);
  });

  it("the outbox function takes the SAME per-group lock as the door's own replies, so an approved answer counts in the hourly bound", () => {
    const lock = "pg_advisory_xact_lock(hashtextextended('whatsapp_donna_replies:' || p_org_id::text || ':' || p_group_jid, 0))";
    expect(body).toContain(lock);
    expect(schema).toContain(lock);
    expect(body).toMatch(/r\.status <> 'released' and r\.wa_message_id <> v_key/);
    expect(body).toContain("'answer:' || p_answer_id::text");
    expect(body).toMatch(/create unique index if not exists whatsapp_donna_replies_answer_once_idx\s+on public\.whatsapp_donna_replies \(answer_id\) where answer_id is not null/);
  });

  it("no check compares a nullable column with = or in without is not null / is not distinct from", () => {
    // The checks on columns that may be null: the shape of an approval, of an event, and of the question's WhatsApp ids.
    const approval = body.slice(body.indexOf("constraint client_answers_approval_shape"), body.indexOf("-- One open draft"));
    expect(approval).toContain("approved_at is not null and approved_by is not null");
    expect(approval).toContain("text_sha256 is not null and text_sha256 ~");
    expect(approval).toContain("title is not null and char_length(btrim(title)) between 1 and 200");
    const events = body.slice(body.indexOf("constraint client_answer_events_shape"), body.indexOf("create unique index if not exists client_answer_events_seq_idx"));
    for (const clause of events.split("or (").slice(1)) expect(clause).toMatch(/actor_user_id is (not )?null|wa_message_id is (not )?null|reason is (not )?null/);
    expect(events).not.toMatch(/\b(actor_user_id|text_sha256|as_piece|reason|wa_message_id)\s*(=|in\b)/);
    const question = body.slice(body.indexOf("add constraint matter_requests_client_donna_shape"), body.indexOf("create table if not exists public.client_answers"));
    expect(question).toContain("origin is not distinct from 'client_donna'");
    expect(question).not.toMatch(/\b(client_wa_group_jid|client_wa_message_id)\s*(=|in\b)/);
    expect(question).toContain("client_wa_group_jid is not null and client_wa_message_id is not null");
  });

  it("the question keeps ids of the group and the message only: no phone number column", () => {
    expect(body).not.toMatch(/\b(phone|number|msisdn|whatsapp_number)\b\s+text/i);
    expect(body).toContain("add column if not exists client_wa_group_jid text");
    expect(body).toContain("add column if not exists client_wa_message_id text");
  });

  it("deletes nothing automatically: no delete, truncate, drop table or schedule (retention is an open decision, TD-008)", () => {
    expect(body).not.toMatch(/\bdelete\s+from\b/i);
    expect(body).not.toMatch(/^\s*truncate\b/im);
    expect(body).not.toMatch(/\bdrop\s+table\b/i);
    expect(body).not.toMatch(/cron\.|pg_cron|\bschedule\b/i);
    expect(sql).toContain("TD-008");
  });
});
