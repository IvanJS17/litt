// The newest rows of a query, up to a limit, and whether that limit was
// reached: for a bounded history that has to say when it is not all of it.

import { BatchedQueryError, selectInBatches } from "./batchedQuery";

export type NewestRows<T> = { rows: T[]; reachedLimit: boolean };

type Ordered<T> = PromiseLike<{ data: T[] | null; error: unknown; count?: number | null }> & {
  order(column: string, options: { ascending: boolean }): Ordered<T>;
  limit(count: number): Ordered<T>;
};

/**
 * `build` returns the filtered builder, its columns selected with
 * `{ count: "exact" }`, so a gateway that returns fewer rows than asked is not
 * a silent cut. Newest first by `column`. A failed read throws.
 */
export async function newestRows<T>(label: string, build: () => unknown, column: string, limit: number): Promise<NewestRows<T>> {
  const { data, error, count } = await (build() as Ordered<T>)
    .order(column, { ascending: false })
    .order("id", { ascending: true })
    .limit(limit);
  if (error) throw new BatchedQueryError(label, error);
  const rows = data ?? [];
  return { rows, reachedLimit: rows.length >= limit || (count ?? 0) > rows.length };
}

/** The same over an id list sent in batches: the limit is of all the batches together. */
export async function newestRowsInBatches<T extends Record<string, unknown>>(
  label: string,
  ids: readonly string[],
  build: (batch: string[]) => unknown,
  column: string,
  limit: number,
): Promise<NewestRows<T>> {
  let reachedLimit = false;
  const rows = await selectInBatches<T>(label, ids, async (batch) => {
    const read = await newestRows<T>(label, () => build(batch), column, limit);
    reachedLimit ||= read.reachedLimit;
    return read.rows;
  });
  rows.sort((a, b) => Date.parse(String(b[column])) - Date.parse(String(a[column])));
  return { rows: rows.slice(0, limit), reachedLimit: reachedLimit || rows.length >= limit };
}
