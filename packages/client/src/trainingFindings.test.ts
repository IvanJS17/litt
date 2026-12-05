import { describe, expect, it } from "vitest";
import shared from "../../training-findings/cases.json";
import {
  TRAINING_FINDINGS_LIMITS,
  readTrainingFindings,
  splitTrainingFindings,
} from "./trainingFindings";

// Shared with backend/src/lib/trainingTurn/verification.test.ts: both walk the
// same file so the two copies of the rule cannot drift. See
// packages/training-findings/README.md.
type Case = {
  name: string;
  reply?: string;
  generate?: { count: number };
  status: "parsed" | "unparsed" | "none";
  findings?: { where: string; finding: string; source: string }[];
  count?: number;
};

const FENCE = "```";
const generated = (count: number) =>
  `Listo.\n\n${FENCE}litt-findings\n${JSON.stringify(
    Array.from({ length: count }, (_, i) => ({ where: `Título ${i + 1}`, finding: `Hallazgo ${i + 1}`, source: "Estatutos" })),
  )}\n${FENCE}`;

describe("readTrainingFindings (shared cases)", () => {
  it("uses the same limits as the server copy", () => {
    expect(TRAINING_FINDINGS_LIMITS).toEqual(shared.limits);
  });
  for (const testCase of shared.cases as Case[]) {
    it(testCase.name, () => {
      const reply = testCase.generate ? generated(testCase.generate.count) : (testCase.reply as string);
      const read = readTrainingFindings(reply);
      expect(read.status).toBe(testCase.status);
      if (testCase.findings) expect(read.findings).toEqual(testCase.findings);
      if (testCase.count !== undefined) expect(read.findings).toHaveLength(testCase.count);
    });
  }
});

const one = `${FENCE}litt-findings\n[{"where":"Título 3","finding":"RFC distinto","source":"Libro"}]\n${FENCE}`;

describe("splitTrainingFindings", () => {
  it("returns an answer with no block as it is", () => {
    const text = "Revisé los documentos.\n\n```json\n{}\n```";
    expect(splitTrainingFindings(text)).toEqual({ prose: text, state: "none", findings: [] });
    expect(splitTrainingFindings(text, { streaming: true }).prose).toBe(text);
  });

  it("takes the block out of the prose and hands over the findings", () => {
    const view = splitTrainingFindings(`Revisé los títulos.\n\n${one}`);
    expect(view).toEqual({
      prose: "Revisé los títulos.",
      state: "ready",
      findings: [{ where: "Título 3", finding: "RFC distinto", source: "Libro" }],
    });
  });

  it("keeps the text that follows the block, joined to the text before it", () => {
    const view = splitTrainingFindings(`Antes.\n\n${one}\n\nDespués.`);
    expect(view.prose).toBe("Antes.\n\nDespués.");
    expect(view.state).toBe("ready");
  });

  it("while the block arrives says «preparing» and shows none of it", () => {
    for (const streamed of [
      `Revisé.\n\n${FENCE}litt-findings`,
      `Revisé.\n\n${FENCE}litt-findings\n[{"where":"Tít`,
      `Revisé.\n\n${FENCE}litt-findings\n[{"where":"T","finding":"x","source":"y"}]`,
      `Revisé.\n\n${FENCE}litt-fin`,
    ]) {
      const view = splitTrainingFindings(streamed, { streaming: true });
      expect(view.state, streamed).toBe("preparing");
      expect(view.prose, streamed).toBe("Revisé.");
      expect(view.findings).toEqual([]);
    }
  });

  it("a block that ends open once the answer stopped is unparsed, not preparing", () => {
    const view = splitTrainingFindings(`Revisé.\n\n${FENCE}litt-findings\n[{"where":"Tít`, { streaming: false });
    expect(view).toEqual({ prose: "Revisé.", state: "unparsed", findings: [] });
  });

  it("a block that is not a list is unparsed and still never in the prose", () => {
    const view = splitTrainingFindings(`Listo.\n\n${FENCE}litt-findings\n{"no":"lista"}\n${FENCE}`);
    expect(view).toEqual({ prose: "Listo.", state: "unparsed", findings: [] });
  });

  it("an empty list is no findings, and the block still goes", () => {
    expect(splitTrainingFindings(`Todo coincide.\n\n${FENCE}litt-findings\n[]\n${FENCE}`)).toEqual({
      prose: "Todo coincide.",
      state: "none",
      findings: [],
    });
  });

  it("a bare three-backtick line while streaming is not mistaken for the block", () => {
    const view = splitTrainingFindings("Mira:\n\n```", { streaming: true });
    expect(view).toEqual({ prose: "Mira:\n\n```", state: "none", findings: [] });
  });

  it("only the last block is read, and the earlier one is not shown either as findings", () => {
    const text = `${FENCE}litt-findings\n[{"where":"x","finding":"FALSO","source":"y"}]\n${FENCE}\n\nMis hallazgos:\n\n${one}`;
    const view = splitTrainingFindings(text);
    expect(view.findings.map((item) => item.finding)).toEqual(["RFC distinto"]);
  });

  it("never lets the label or the JSON into the prose, whatever the shape", () => {
    const shapes = [
      one,
      `${FENCE}litt-findings\n[{"where":"a","finding":"b","source":"c"}`,
      `${FENCE}litt-findings\n[1,2]\n${FENCE}`,
      `${FENCE}litt-findings \r\n[{"where":"a","finding":"b","source":"c"}]\r\n${FENCE}\r\n`,
    ];
    for (const shape of shapes) {
      for (const streaming of [true, false]) {
        const { prose } = splitTrainingFindings(`Hola.\n\n${shape}`, { streaming });
        expect(prose).not.toContain("litt-findings");
        expect(prose).not.toContain('"finding"');
        expect(prose).toBe("Hola.");
      }
    }
  });

  it("reads a long answer in time proportional to its length", () => {
    const noise = `${FENCE}litt-findings\n`.repeat(20000);
    const started = Date.now();
    splitTrainingFindings(`${noise}\n${generated(3)}`);
    splitTrainingFindings(`${FENCE}litt-findings\n${"[".repeat(200000)}\n${FENCE}`);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
