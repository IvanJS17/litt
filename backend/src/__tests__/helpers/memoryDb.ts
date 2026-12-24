import { randomUUID } from "node:crypto";
import type { Db } from "../../lib/supabase";

/**
 * A tiny in-memory PostgREST stand-in: rows per table, with the filters and
 * writes the training module uses (eq, is, in, gt, gte, order, limit, insert,
 * update, delete, select-after-write, maybeSingle). `gt` and `order` let
 * keyset-paged reads (lib/batchedQuery.ts) run against it. Enough to assert what a service
 * leaves in its tables; it fills a missing `id` but enforces no constraints, so a suite
 * that needs a database error scripts it through `failNext`. `rpc` answers
 * the functions a suite stands in for, from the same tables.
 */
export type Row = Record<string, unknown>;

export type RpcHandler = (args: Record<string, unknown>, tables: Record<string, Row[]>) => unknown;

/** Orders two column values as the database does: numbers as numbers (a sequence cursor), everything else (timestamps, ids) as text. */
const order = (a: unknown, b: unknown): number => {
    if (typeof a === "number" && typeof b === "number") return a - b;
    const [x, y] = [String(a ?? ""), String(b)];
    return x < y ? -1 : x > y ? 1 : 0;
};

/** One condition of a PostgREST `or(...)` list: `column.eq|gt|lt|like.value` (`*` is `like`'s wildcard; a value may come in double quotes), or a nested `and(...)` of them. */
const orTerm = (term: string): ((row: Row) => boolean) => {
    if (term.startsWith("and(") && term.endsWith(")")) {
        const all = splitOr(term.slice(4, -1)).map(orTerm);
        return (row) => all.every((one) => one(row));
    }
    const [, column, operator, written] = /^(\w+)\.(eq|gt|lt|like)\.(.*)$/.exec(term) ?? [];
    if (!column) throw new Error(`memoryDb: or term unsupported: ${term}`);
    const value = written.replace(/^"(.*)"$/, "$1");
    if (operator === "eq") return (row) => String(row[column] ?? "") === value;
    if (operator === "gt") return (row) => row[column] != null && order(row[column], value) > 0;
    if (operator === "lt") return (row) => row[column] != null && order(row[column], value) < 0;
    const pattern = new RegExp(`^${value.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
    return (row) => typeof row[column] === "string" && pattern.test(row[column] as string);
};
const splitOr = (list: string): string[] => {
    const terms: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < list.length; i += 1) {
        if (list[i] === "(") depth += 1;
        else if (list[i] === ")") depth -= 1;
        else if (list[i] === "," && depth === 0) {
            terms.push(list.slice(start, i));
            start = i + 1;
        }
    }
    terms.push(list.slice(start));
    return terms;
};

export function memoryDb(
    tables: Record<string, Row[]>,
    rpcs: Record<string, RpcHandler> = {},
    /** PostgREST's `max_rows`: a select returns at most this many rows, silently. */
    options: { maxRows?: number; /** Columns that are unique together, by table: an insert that repeats them fails with 23505. */ unique?: Record<string, string[]>; /** Like `unique`, but a row with a null in one of the columns conflicts with nothing (a partial unique index `where col is not null`). */ uniqueWhenSet?: Record<string, string[]>; /** An identity column by table: an insert numbers it, 1, 2, 3 ... as `generated always as identity` does. */ identity?: Record<string, string>; /** Column defaults by table, evaluated at each insert (`default now()`): a row that sets the column itself wins. */ defaults?: Record<string, () => Row>; /** What a database trigger does on an insert (`after insert`/`before insert`), by table: it may write other tables and returns a database error to refuse the row. */ triggers?: Record<string, (row: Row, tables: Record<string, Row[]>) => { code: string; message: string } | void> } = {},
) {
    const failures: { table: string; op: string; error: unknown }[] = [];
    const from = (table: string) => {
        const rows = (tables[table] ??= []);
        const filters: ((row: Row) => boolean)[] = [];
        let op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
        let conflict: string[] = ["id"];
        let payload: Row | Row[] | undefined;
        let limit = Infinity;
        let skip = 0;
        const orders: [string, boolean][] = [];
        let columns: string[] | null = null;
        let wantCount = false;
        // Copies, projected to the selected columns, as PostgREST returns them.
        const project = (row: Row): Row =>
            columns ? Object.fromEntries(columns.map((c) => [c, row[c] ?? null])) : { ...row };
        const run = () => {
            const failure = failures.findIndex((f) => f.table === table && f.op === op);
            if (failure >= 0) {
                const [{ error }] = failures.splice(failure, 1);
                return { data: null, error };
            }
            const matches = rows.filter((row) => filters.every((f) => f(row)));
            if (op === "insert") {
                const identity = options.identity?.[table];
                const inserted = (Array.isArray(payload) ? payload : [payload!]).map((r) => ({
                    id: randomUUID(),
                    ...(options.defaults?.[table]?.() ?? {}),
                    ...r,
                    ...(identity ? { [identity]: Math.max(0, ...rows.map((existing) => Number(existing[identity]) || 0)) + 1 } : {}),
                }));
                const unique = options.unique?.[table];
                if (unique && inserted.some((row) => rows.some((existing) => unique.every((column) => existing[column] === (row as Row)[column]))))
                    return { data: null, error: { code: "23505", message: `duplicate key value violates unique constraint on ${table}` } };
                const partial = options.uniqueWhenSet?.[table];
                if (partial && inserted.some((row) => partial.every((column) => (row as Row)[column] != null) && rows.some((existing) => partial.every((column) => existing[column] === (row as Row)[column]))))
                    return { data: null, error: { code: "23505", message: `duplicate key value violates unique constraint on ${table}` } };
                const refuse = options.triggers?.[table];
                if (refuse)
                    for (const row of inserted) {
                        const error = refuse(row, tables);
                        if (error) return { data: null, error };
                    }
                rows.push(...inserted);
                return { data: inserted.map(project), error: null };
            }
            if (op === "upsert") {
                // As PostgREST's upsert: the row that repeats the conflict columns is updated, otherwise one is added.
                const written = (Array.isArray(payload) ? payload : [payload!]).map((r) => {
                    const existing = rows.find((row) => conflict.every((column) => row[column] === r[column]));
                    if (existing) return Object.assign(existing, r);
                    const added = { id: randomUUID(), ...r };
                    rows.push(added);
                    return added;
                });
                return { data: written.map(project), error: null };
            }
            if (op === "update") {
                for (const row of matches) Object.assign(row, payload);
                return { data: matches.map(project), error: null };
            }
            if (op === "delete") {
                for (const row of matches) rows.splice(rows.indexOf(row), 1);
                return { data: matches.map(project), error: null };
            }
            const sorted = orders.length
                ? [...matches].sort((a, b) => {
                      for (const [column, ascending] of orders) {
                          if (typeof a[column] === "number" && typeof b[column] === "number") {
                              if (a[column] !== b[column]) return ((a[column] as number) < (b[column] as number) ? -1 : 1) * (ascending ? 1 : -1);
                              continue;
                          }
                          const x = String(a[column] ?? ""), y = String(b[column] ?? "");
                          if (x !== y) return (x < y ? -1 : 1) * (ascending ? 1 : -1);
                      }
                      return 0;
                  })
                : matches;
            const page = sorted.slice(skip, skip + Math.min(limit, options.maxRows ?? Infinity)).map(project);
            return wantCount ? { data: page, error: null, count: matches.length } : { data: page, error: null };
        };
        const builder: Record<string, unknown> = {
            select: (list?: string, options?: { count?: string }) => {
                // `{ count: "exact" }` answers the number of rows before the page.
                wantCount = options?.count === "exact";
                columns =
                    list && list !== "*"
                        ? list.split(",").map((c) => c.trim()).filter((c) => /^\w+$/.test(c))
                        : null;
                return builder;
            },
            eq: (column: string, value: unknown) => {
                filters.push((row) => row[column] === value);
                return builder;
            },
            neq: (column: string, value: unknown) => {
                filters.push((row) => row[column] !== value);
                return builder;
            },
            is: (column: string, value: unknown) => {
                filters.push((row) => (row[column] ?? null) === value);
                return builder;
            },
            // Only the `not(column, "is", null)` form.
            not: (column: string, operator: string, value: unknown) => {
                if (operator !== "is" || value !== null) throw new Error(`memoryDb: not ${operator} unsupported`);
                filters.push((row) => (row[column] ?? null) !== null);
                return builder;
            },
            in: (column: string, values: unknown[]) => {
                filters.push((row) => values.includes(row[column]));
                return builder;
            },
            gt: (column: string, value: unknown) => {
                filters.push((row) => order(row[column], value) > 0);
                return builder;
            },
            gte: (column: string, value: unknown) => {
                filters.push((row) => order(row[column], value) >= 0);
                return builder;
            },
            lt: (column: string, value: unknown) => {
                filters.push((row) => order(row[column], value) < 0);
                return builder;
            },
            lte: (column: string, value: unknown) => {
                filters.push((row) => order(row[column], value) <= 0);
                return builder;
            },
            // A PostgREST `or=(a,b,and(c,d))`: calling it twice ANDs the two lists, as two `or` parameters do.
            or: (list: string) => {
                const any = splitOr(list).map(orTerm);
                filters.push((row) => any.some((one) => one(row)));
                return builder;
            },
            order: (column: string, options?: { ascending?: boolean }) => {
                orders.push([column, options?.ascending !== false]);
                return builder;
            },
            limit: (n: number) => {
                limit = n;
                return builder;
            },
            // Inclusive on both ends, as PostgREST's range().
            range: (first: number, last: number) => {
                skip = first;
                limit = last - first + 1;
                return builder;
            },
            insert: (value: Row | Row[]) => {
                op = "insert";
                payload = value;
                return builder;
            },
            upsert: (value: Row | Row[], options?: { onConflict?: string }) => {
                op = "upsert";
                payload = value;
                conflict = options?.onConflict ? options.onConflict.split(",").map((c) => c.trim()) : ["id"];
                return builder;
            },
            update: (value: Row) => {
                op = "update";
                payload = value;
                return builder;
            },
            delete: () => {
                op = "delete";
                return builder;
            },
            maybeSingle: () => {
                const result = run();
                if (result.error) return Promise.resolve(result);
                const data = result.data as Row[];
                return Promise.resolve({ data: data[0] ?? null, error: null });
            },
            single: () => {
                const result = run();
                if (result.error) return Promise.resolve(result);
                const data = result.data as Row[];
                return Promise.resolve(
                    data[0]
                        ? { data: data[0], error: null }
                        : { data: null, error: { message: "no rows" } },
                );
            },
            then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
                Promise.resolve(run()).then(resolve, reject),
        };
        return builder;
    };
    const rpc = async (fn: string, args: Record<string, unknown>) => {
        const failure = failures.findIndex((f) => f.table === fn && f.op === "rpc");
        if (failure >= 0) return { data: null, error: failures.splice(failure, 1)[0].error };
        const handler = rpcs[fn];
        if (!handler) return { data: null, error: { message: `no rpc ${fn}` } };
        return { data: handler(args, tables), error: null };
    };
    return {
        db: { from, rpc } as unknown as Db,
        tables,
        failNext(table: string, op: string, error: unknown) {
            failures.push({ table, op, error });
        },
    };
}
