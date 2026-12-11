/**
 * The assistant's comments in the add-in (word-addin/src/taskpane/lib/wordComments.ts), against a small
 * in-memory Word host (the add-in package has no unit-test runner of its own). Covered: a Word with
 * WordApi 1.4 writes the comment on the one place its anchor finds, with the model's plain text; one
 * without it says «unsupported» and touches nothing; not found and ambiguous anchors are reported,
 * not guessed; a comment Word refuses does not take the others with it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { addWordComments, parseToolComment, supportsCommentWriting } from "../../../word-addin/src/taskpane/lib/wordComments";

type Placed = { anchor: string; at: number; text: string };

function installWord({ api14 = true, refuse = new Set<string>(), paragraphs = ["Uno alfa. El arrendatario pagará la renta.", "Dos beta. El arrendador entregará el inmueble.", "Tres gamma. Pagará la renta."] } = {}) {
  const placed: Placed[] = [];
  const searches: { text: string; options: unknown }[] = [];
  const sets: string[] = [];
  class Context {
    queue: Array<() => void> = [];
    async sync() {
      const queue = this.queue.splice(0);
      for (const command of queue) command();
    }
    document = {
      body: {
        search: (text: string, options: unknown) => {
          searches.push({ text, options });
          const hits: { at: number }[] = [];
          const all = paragraphs.join("\n");
          for (let from = all.indexOf(text); from >= 0 && text; from = all.indexOf(text, from + 1)) hits.push({ at: from });
          const collection = {
            items: [] as unknown[],
            load: () => { this.queue.push(() => { collection.items = hits.map((hit) => ({ insertComment: (content: string) => { this.queue.push(() => { if (refuse.has(content)) throw new Error("Word refused the comment"); placed.push({ anchor: text, at: hit.at, text: content }); }); } })); }); },
          };
          return collection;
        },
      },
    };
  }
  vi.stubGlobal("Office", { context: { requirements: { isSetSupported: (set: string, version: string) => { sets.push(`${set} ${version}`); return api14; } } } });
  vi.stubGlobal("Word", { run: async (cb: (context: Context) => Promise<unknown>) => cb(new Context()) });
  return { placed, searches, sets };
}
afterEach(() => vi.unstubAllGlobals());

describe("add_word_comments in the pane", () => {
  it("a Word with WordApi 1.4 writes each comment on the one place its anchor finds, with the plain text as given", async () => {
    const host = installWord();
    const text = "Ver *cláusula 9* [x](http://ejemplo.invalid) {=HYPERLINK}";
    const outcomes = await addWordComments([{ anchor: "El arrendador entregará", text }, { anchor: "Tres gamma", text: "Revisar." }]);
    expect(outcomes).toEqual([{ index: 0, status: "added", matches: 1 }, { index: 1, status: "added", matches: 1 }]);
    expect(host.placed.map((p) => [p.anchor, p.text])).toEqual([["El arrendador entregará", text], ["Tres gamma", "Revisar."]]);
    expect(host.sets).toContain("WordApi 1.4");
    expect(host.searches[0].options).toEqual({ matchCase: true });
  });

  it("a Word WITHOUT WordApi 1.4 says «unsupported» for every comment and does not touch the document", async () => {
    const host = installWord({ api14: false });
    expect(supportsCommentWriting()).toBe(false);
    const outcomes = await addWordComments([{ anchor: "Dos beta", text: "a" }, { anchor: "Uno alfa", text: "b" }]);
    expect(outcomes).toEqual([{ index: 0, status: "unsupported" }, { index: 1, status: "unsupported" }]);
    expect(host.searches).toEqual([]);
    expect(host.placed).toEqual([]);
  });

  it("reports an anchor that is not there or is in more than one place, and writes nothing for it", async () => {
    const host = installWord();
    const outcomes = await addWordComments([{ anchor: "no existe", text: "a" }, { anchor: "la renta", text: "b" }, { anchor: "Dos beta", text: "c" }]);
    expect(outcomes).toEqual([{ index: 0, status: "not-found", matches: 0 }, { index: 1, status: "ambiguous", matches: 2 }, { index: 2, status: "added", matches: 1 }]);
    expect(host.placed.map((p) => p.text)).toEqual(["c"]);
  });

  it("a comment Word refuses is an error for that one only", async () => {
    const host = installWord({ refuse: new Set(["mala"]) });
    const outcomes = await addWordComments([{ anchor: "Uno alfa", text: "mala" }, { anchor: "Dos beta", text: "buena" }]);
    expect(outcomes.map((o) => o.status)).toEqual(["error", "added"]);
    expect(outcomes[0].error).toMatch(/refused/);
    expect(host.placed.map((p) => p.text)).toEqual(["buena"]);
  });

  it("reads tool rows only when they are {anchor, text} text", () => {
    expect(parseToolComment({ anchor: "a", text: "b" })).toEqual({ anchor: "a", text: "b" });
    expect(parseToolComment({ anchor: "a" })).toBeNull();
    expect(parseToolComment({ anchor: "", text: "b" })).toBeNull();
    expect(parseToolComment("x")).toBeNull();
  });
});
