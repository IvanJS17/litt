import { randomUUID } from "node:crypto";
import type { Db } from "../../lib/supabase";
import { scanReadingRpc } from "./scanReadingRpc";

type Row = Record<string, unknown>;

export type TableDbCall = {
  table: string;
  op: "select" | "update" | "delete" | "insert" | "upsert";
  /** Length of every `.in()` list the query carried. */
  inSizes: number[];
  /** Rows the response carried (after the max_rows cap). */
  returned: number;
};

/**
 * An in-memory PostgREST stand-in that enforces the two limits production
 * hides: a response is silently capped at `maxRows` (PostgREST `max_rows`),
 * and an `.in()` list longer than `maxInList` fails the way an over-long
 * request URL does at the gateway (a 414 with `data: null`). Tests built on
 * it observe truncation and dropped batches as wrong results, the way users
 * would, and can count round trips through `calls`.
 *
 * `cascade` mirrors ON DELETE CASCADE foreign keys (parent table -> child
 * tables and their referencing column), so a test sees a deleted row take its
 * children with it; `failSelects` makes every read of a table fail, to test
 * what a caller has (not) written by the time a read fails.
 *
 * Answers follow the real client: `.single()` fails (PGRST116, `data: null`)
 * unless exactly one row came back and `.maybeSingle()` unless at most one;
 * a write answers with rows only when it asked for them (`.select()`); a
 * plain `insert` that repeats a key is refused (23505) and stores nothing.
 * The double has no schema, so the keys it knows are `id` and the column
 * lists a test declares in `unique` (table -> list of column lists; a row
 * with a null in one of the columns does not collide, as in the database).
 */
export function tableDb(
  tables: Record<string, Row[]>,
  {
    maxRows = 1000,
    maxInList = 50,
    cascade = {},
    failSelects = [],
    unique = {},
  }: {
    maxRows?: number;
    maxInList?: number;
    cascade?: Record<string, Array<[table: string, column: string]>>;
    failSelects?: string[];
    unique?: Record<string, string[][]>;
  } = {},
) {
  const calls: TableDbCall[] = [];
  const from = (table: string) => {
    tables[table] ??= [];
    const preds: Array<(row: Row) => boolean> = [];
    const orders: Array<[string, boolean]> = [];
    let limit = Infinity;
    let offset = 0;
    let op: TableDbCall["op"] = "select";
    let payload: unknown;
    let ignoreDuplicates = false;
    let onConflict = ["id"];
    let returning = false;
    let tooLong = false;
    const inSizes: number[] = [];
    const settle = (one: false | "single" | "maybeSingle") => {
      // The answer of `.single()` / `.maybeSingle()` over the rows a statement produced.
      const answer = (found: Row[]) => {
        if (!one) return { data: found, error: null };
        if (found.length > 1 || (one === "single" && found.length === 0))
          return {
            data: null,
            error: {
              code: "PGRST116",
              message: "JSON object requested, multiple (or no) rows returned",
              details: `The result contains ${found.length} rows`,
            },
          };
        return { data: found[0] ?? null, error: null };
      };
      const rows = tables[table];
      const call: TableDbCall = { table, op, inSizes, returned: 0 };
      calls.push(call);
      if (tooLong) {
        return Promise.resolve({ data: null, error: { message: "Request-URI Too Large", code: "414" } });
      }
      if (op === "insert" || op === "upsert") {
        const sent = (Array.isArray(payload) ? payload : [payload]) as Row[];
        if (op === "insert") {
          // One statement: a refused row refuses them all.
          const keys = [["id"], ...(unique[table] ?? [])];
          const taken: Row[] = [...rows];
          for (const sentRow of sent) {
            const clash = keys.some(
              (columns) =>
                columns.every((column) => sentRow[column] != null) &&
                taken.some((row) => columns.every((column) => row[column] === sentRow[column])),
            );
            if (clash)
              return Promise.resolve({
                data: null,
                error: { code: "23505", message: `duplicate key value violates unique constraint on ${table}` },
              });
            taken.push(sentRow);
          }
        }
        // The rows as stored after the statement; a skipped duplicate is not among them.
        const stored: Row[] = [];
        for (const sentRow of sent) {
          const row: Row = { id: randomUUID(), ...sentRow };
          const existing =
            op === "upsert" ? rows.find((r) => onConflict.every((column) => r[column] === row[column])) : undefined;
          if (existing && ignoreDuplicates) continue;
          // The row that was there keeps its id unless the caller sent one.
          if (existing) Object.assign(existing, sentRow);
          else rows.push(row);
          stored.push(existing ?? row);
        }
        // The rows come back only when the statement asked for them (`.select()`).
        if (!returning) return Promise.resolve({ data: null, error: null });
        return Promise.resolve(answer(stored.map((row) => ({ ...row }))));
      }
      let matched = rows.filter((row) => preds.every((pred) => pred(row)));
      if (op === "delete") {
        tables[table] = rows.filter((row) => !matched.includes(row));
        const removed = new Set(matched.map((row) => row.id));
        for (const [child, column] of cascade[table] ?? [])
          tables[child] = (tables[child] ?? []).filter((row) => !removed.has(row[column]));
        return Promise.resolve(
          // A delete answers with the rows only when it asked for them (`.select()`).
          !returning ? { data: null, error: null } : answer(matched.map((row) => ({ ...row }))),
        );
      }
      if (op === "update") {
        for (const row of matched) Object.assign(row, payload);
        if (!returning) return Promise.resolve({ data: null, error: null });
        return Promise.resolve(answer(matched.map((row) => ({ ...row }))));
      }
      if (failSelects.includes(table))
        return Promise.resolve({ data: null, error: { message: `${table} unavailable` } });
      matched = [...matched].sort((a, b) => {
        for (const [column, ascending] of orders) {
          const left = a[column] as string | number;
          const right = b[column] as string | number;
          if (left === right) continue;
          return (left < right ? -1 : 1) * (ascending ? 1 : -1);
        }
        return 0;
      });
      // Copies, like rows decoded from a real response.
      const data = matched.slice(offset, offset + Math.min(limit, maxRows)).map((row) => ({ ...row }));
      call.returned = data.length;
      return Promise.resolve(answer(data));
    };
    const builder: Record<string, unknown> = {
      select: () => ((returning = true), builder),
      eq: (c: string, v: unknown) => (preds.push((r) => r[c] === v), builder),
      neq: (c: string, v: unknown) => (preds.push((r) => r[c] !== v), builder),
      gt: (c: string, v: never) => (preds.push((r) => (r[c] as never) > v), builder),
      lt: (c: string, v: never) => (preds.push((r) => (r[c] as never) < v), builder),
      is: (c: string, v: unknown) => (preds.push((r) => (r[c] ?? null) === v), builder),
      not: (c: string, o: string, v: unknown) =>
        (preds.push((r) => !(o === "is" ? (r[c] ?? null) === v : r[c] === v)), builder),
      in: (c: string, values: unknown[]) => {
        inSizes.push(values.length);
        if (values.length > maxInList) tooLong = true;
        preds.push((r) => values.includes(r[c]));
        return builder;
      },
      order: (c: string, o?: { ascending?: boolean }) => (orders.push([c, o?.ascending !== false]), builder),
      limit: (n: number) => ((limit = n), builder),
      range: (start: number, end: number) => ((offset = start), (limit = end - start + 1), builder),
      single: () => settle("single"),
      maybeSingle: () => settle("maybeSingle"),
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        settle(false).then(resolve, reject),
    };
    for (const name of ["update", "delete", "insert", "upsert"] as const) {
      builder[name] = (value?: unknown, options?: { ignoreDuplicates?: boolean; onConflict?: string }) => (
        (op = name),
        (payload = value),
        (ignoreDuplicates = !!options?.ignoreDuplicates),
        (onConflict = options?.onConflict?.split(",").map((column) => column.trim()) ?? ["id"]),
        builder
      );
    }
    return builder;
  };
  // The only functions this stand-in answers: the two reads of a scan reading, over its table.
  const readings = scanReadingRpc(() => tables.document_version_ocr ?? []);
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const handler = (readings as Record<string, (a: Record<string, unknown>) => Promise<unknown>>)[name];
    if (!handler) return { data: null, error: { message: `no rpc ${name}` } };
    return { data: await handler(args), error: null };
  };
  return { db: { from, rpc } as unknown as Db, calls, tables };
}
