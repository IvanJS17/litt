import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { USAGE_SURFACES } from "../../../lib/llm/types";

// A model turn that is not filed under a surface is a turn nobody sees in
// «Uso de mis llaves»: every place that starts one names where it runs.
const src = path.resolve(__dirname, "../../..");
const read = (relative: string) => readFileSync(path.join(src, relative), "utf8");

describe("the use of AI keys is filed for every kind of turn", () => {
  const callers: [string, string][] = [
    ["modules/chat/chat.turn.ts", "chat"],
    ["modules/project-chat/projectChat.turn.ts", "project_chat"],
    ["modules/word-chat/wordChat.routes.ts", "word_chat"],
    ["modules/tabular/tabular.chatTurn.ts", "tabular_chat"],
    ["modules/chat/engine/streaming.ts", "subagent"],
  ];

  it.each(callers)("%s files its turns under %s", (file, surface) => {
    expect(read(file)).toContain(`usageSurface: "${surface}"`);
    expect(USAGE_SURFACES).toContain(surface);
  });

  it("gives every runLLMStream call a surface", () => {
    for (const [file] of callers) {
      const text = read(file);
      const calls = text.match(/runLLMStream\(\{/g)?.length ?? 0;
      const surfaces = text.match(/usageSurface: "/g)?.length ?? 0;
      expect(surfaces, file).toBeGreaterThanOrEqual(calls);
    }
  });
});
