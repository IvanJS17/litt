import { describe, expect, it } from "vitest";
import { tableDb } from "./helpers/tableDb";

// The in-memory table double must answer the way the real client does, or a
// test built on it passes on behaviour production does not have.
describe("tableDb", () => {
  const seed = () => ({
    items: [
      { id: "a", slug: "one", n: 1 },
      { id: "b", slug: "two", n: 2 },
    ],
  });

  it("returns no rows for a delete that did not ask for them", async () => {
    const { db, tables } = tableDb(seed());
    const plain = await db.from("items").delete().eq("id", "a");
    expect(plain).toEqual({ data: null, error: null });
    expect(tables.items.map((row) => row.id)).toEqual(["b"]);
    const single = await db.from("items").delete().eq("id", "b").maybeSingle();
    expect(single.data).toBeNull();
    expect(tables.items).toEqual([]);
  });

  it("returns the deleted rows when the delete asks for them", async () => {
    const { db } = tableDb(seed());
    const many = await db.from("items").delete().neq("id", "none").select();
    expect(many.data).toEqual([
      { id: "a", slug: "one", n: 1 },
      { id: "b", slug: "two", n: 2 },
    ]);
    const { db: other } = tableDb(seed());
    const one = await other.from("items").delete().eq("id", "b").select().single();
    expect(one.data).toEqual({ id: "b", slug: "two", n: 2 });
  });

  it("upserts on the conflict columns it is given, keeping the existing row's id", async () => {
    const { db, tables } = tableDb(seed());
    await db.from("items").upsert({ slug: "two", n: 20 }, { onConflict: "slug" });
    expect(tables.items).toEqual([
      { id: "a", slug: "one", n: 1 },
      { id: "b", slug: "two", n: 20 },
    ]);
    await db.from("items").upsert({ slug: "three", n: 3 }, { onConflict: "slug" });
    expect(tables.items.map((row) => row.slug)).toEqual(["one", "two", "three"]);
  });

  it("leaves a conflicting row as it is when duplicates are ignored", async () => {
    const { db, tables } = tableDb(seed());
    await db.from("items").upsert({ slug: "one", n: 99 }, { onConflict: "slug", ignoreDuplicates: true });
    expect(tables.items).toHaveLength(2);
    expect(tables.items[0]).toEqual({ id: "a", slug: "one", n: 1 });
  });

  it("matches on several conflict columns together", async () => {
    const { db, tables } = tableDb({ pairs: [{ id: "p", a: 1, b: 1, v: "old" }] });
    await db.from("pairs").upsert([{ a: 1, b: 2, v: "new-pair" }, { a: 1, b: 1, v: "same-pair" }], { onConflict: "a,b" });
    expect(tables.pairs.map((row) => [row.a, row.b, row.v])).toEqual([
      [1, 1, "same-pair"],
      [1, 2, "new-pair"],
    ]);
  });

  it("answers an upsert with the rows now stored, not with rows it generated", async () => {
    const { db, tables } = tableDb(seed());
    const merged = await db.from("items").upsert({ slug: "two", n: 20 }, { onConflict: "slug" }).select();
    expect(merged.data).toEqual([{ id: "b", slug: "two", n: 20 }]);
    const added = await db.from("items").upsert({ slug: "three", n: 3 }, { onConflict: "slug" }).select();
    expect(added.data).toHaveLength(1);
    expect(tables.items.find((row) => row.slug === "three")).toEqual(added.data![0]);
    expect(tables.items).toContainEqual(added.data![0]);
  });

  it("leaves a skipped duplicate out of the answer when duplicates are ignored", async () => {
    const { db, tables } = tableDb(seed());
    const answer = await db
      .from("items")
      .upsert([{ slug: "one", n: 99 }, { slug: "four", n: 4 }], { onConflict: "slug", ignoreDuplicates: true })
      .select();
    expect(answer.data).toHaveLength(1);
    expect(answer.data![0]).toMatchObject({ slug: "four", n: 4 });
    expect(tables.items).toContainEqual(answer.data![0]);
    const none = await db.from("items").upsert({ slug: "one", n: 5 }, { onConflict: "slug", ignoreDuplicates: true }).select();
    expect(none.data).toEqual([]);
  });

  it("answers one object when an insert or an upsert asks for a single row", async () => {
    const { db, tables } = tableDb(seed());
    const inserted = await db.from("items").insert({ slug: "five", n: 5 }).select().single();
    expect(inserted.data).toEqual(tables.items.find((row) => row.slug === "five"));
    const upserted = await db.from("items").upsert({ slug: "one", n: 11 }, { onConflict: "slug" }).select().single();
    expect(upserted.data).toEqual({ id: "a", slug: "one", n: 11 });
    const maybe = await db.from("items").insert({ slug: "six", n: 6 }).select().maybeSingle();
    expect(Array.isArray(maybe.data)).toBe(false);
    expect(maybe.data).toMatchObject({ slug: "six" });
  });

  it("fails a single-row read unless exactly one row came back, with no data", async () => {
    const { db } = tableDb(seed());
    const none = await db.from("items").select().eq("slug", "absent").single();
    expect(none.data).toBeNull();
    expect(none.error).toMatchObject({ code: "PGRST116" });
    const many = await db.from("items").select().single();
    expect(many.data).toBeNull();
    expect(many.error).toMatchObject({ code: "PGRST116" });
    const one = await db.from("items").select().eq("slug", "one").single();
    expect(one.error).toBeNull();
    expect(one.data).toMatchObject({ id: "a" });
  });

  it("answers a maybe-single read with nothing for no row and fails for several", async () => {
    const { db } = tableDb(seed());
    const none = await db.from("items").select().eq("slug", "absent").maybeSingle();
    expect(none).toEqual({ data: null, error: null });
    const many = await db.from("items").select().maybeSingle();
    expect(many.data).toBeNull();
    expect(many.error).toMatchObject({ code: "PGRST116" });
  });

  it("applies the single-row rule to a write that asked for its rows", async () => {
    const { db } = tableDb(seed());
    const updated = await db.from("items").update({ n: 0 }).select().single();
    expect(updated.data).toBeNull();
    expect(updated.error).toMatchObject({ code: "PGRST116" });
    const missed = await db.from("items").update({ n: 0 }).eq("slug", "absent").select().single();
    expect(missed.error).toMatchObject({ code: "PGRST116" });
  });

  it("answers a write with no rows unless it asked for them", async () => {
    const { db, tables } = tableDb(seed());
    expect(await db.from("items").update({ n: 5 }).eq("slug", "one")).toEqual({ data: null, error: null });
    expect(await db.from("items").insert({ slug: "three", n: 3 })).toEqual({ data: null, error: null });
    expect(await db.from("items").upsert({ slug: "four", n: 4 })).toEqual({ data: null, error: null });
    expect(tables.items.map((row) => row.slug)).toEqual(["one", "two", "three", "four"]);
    expect(tables.items[0].n).toBe(5);
    const asked = await db.from("items").update({ n: 6 }).eq("slug", "one").select();
    expect(asked.data).toEqual([{ id: "a", slug: "one", n: 6 }]);
  });

  it("refuses a plain insert that repeats a key, and stores none of the statement", async () => {
    const { db, tables } = tableDb(seed(), { unique: { items: [["slug"]] } });
    const sameId = await db.from("items").insert({ id: "a", slug: "fresh", n: 9 });
    expect(sameId.data).toBeNull();
    expect(sameId.error).toMatchObject({ code: "23505" });
    const sameSlug = await db.from("items").insert([{ slug: "fresh", n: 1 }, { slug: "two", n: 2 }]);
    expect(sameSlug.error).toMatchObject({ code: "23505" });
    const twice = await db.from("items").insert([{ slug: "dup", n: 1 }, { slug: "dup", n: 2 }]);
    expect(twice.error).toMatchObject({ code: "23505" });
    expect(tables.items).toHaveLength(2);
    expect((await db.from("items").insert({ slug: "fresh", n: 1 })).error).toBeNull();
  });

  it("knows no key besides id until a test declares one, and lets a null not collide", async () => {
    const open = tableDb({ pairs: [{ id: "p", a: 1 }] });
    expect((await open.db.from("pairs").insert({ a: 1 })).error).toBeNull();
    const declared = tableDb({ pairs: [{ id: "p", a: null }] }, { unique: { pairs: [["a"]] } });
    expect((await declared.db.from("pairs").insert({ a: null })).error).toBeNull();
  });
});
