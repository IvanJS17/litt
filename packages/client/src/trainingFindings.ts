// LiTT training, «Tu postura» (docs/training.md, "The findings of a review
// task"): the card in a verification turn's answer reads the same closing
// `litt-findings` block the server stored. Two copies of the rule, on purpose:
// this one (the browser and the Word pane) and
// backend/src/lib/trainingTurn/verification.ts (authoritative); both walk
// packages/training-findings/cases.json, so they cannot drift.
//
// Unlike the server, which reads a finished reply, the card also sees an answer
// that is still arriving: a block that is open (not closed yet) is `preparing`,
// and the raw block is never part of the text the person reads.

/** One finding LiTT closed its answer with. */
export type TrainingFinding = { where: string; finding: string; source: string };

/** The shared limits (packages/training-findings/cases.json). */
export const TRAINING_FINDINGS_LIMITS = { maxFindings: 50, where: 200, finding: 1000, source: 200 } as const;

export const TRAINING_FINDINGS_FENCE_LABEL = "litt-findings";

/** 50 findings at their longest, with room for the JSON around them. */
const BLOCK_MAX_CHARS = 100_000;
const FENCE = "```";
const OPEN = `${FENCE}${TRAINING_FINDINGS_FENCE_LABEL}`;

export type TrainingFindingsRead = { status: "parsed" | "unparsed" | "none"; findings: TrainingFinding[] };

/**
 * What the card shows for an answer:
 *  - `none`: no findings (no block, or an empty list)
 *  - `preparing`: the block is arriving
 *  - `ready`: the findings to decide
 *  - `unparsed`: the block could not be read; the card says so, never the JSON
 */
export type TrainingFindingsView = {
  /** The answer without the block: what goes to the Markdown renderer. */
  prose: string;
  state: "none" | "preparing" | "ready" | "unparsed";
  findings: TrainingFinding[];
};

const isBlank = (code: number) => code === 32 || code === 9 || code === 13;

function cut(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return [...trimmed.slice(0, max * 2)].slice(0, max).join("").trim();
}

function readItem(item: unknown): TrainingFinding | null {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const { where, finding, source } = item as Record<string, unknown>;
  if (typeof finding !== "string" || finding.trim() === "") return null;
  if (where !== undefined && typeof where !== "string") return null;
  if (source !== undefined && typeof source !== "string") return null;
  return {
    where: cut(where ?? "", TRAINING_FINDINGS_LIMITS.where),
    finding: cut(finding, TRAINING_FINDINGS_LIMITS.finding),
    source: cut(source ?? "", TRAINING_FINDINGS_LIMITS.source),
  };
}

type Located = { start: number; end: number; closed: boolean; body: string | null };

/** Where the last block is: its start, its end (past the closing fence) and its body; null when there is none. */
function locate(text: string): Located | null {
  let at = text.lastIndexOf(OPEN);
  while (at > 0 && text.charCodeAt(at - 1) !== 10) at = text.lastIndexOf(OPEN, at - 1);
  if (at < 0) return null;
  const bodyFrom = text.indexOf("\n", at);
  // The opening line is still arriving.
  if (bodyFrom < 0) return { start: at, end: text.length, closed: false, body: null };
  for (let i = at + OPEN.length; i < bodyFrom; i++) if (!isBlank(text.charCodeAt(i))) return null;
  const close = text.indexOf(`\n${FENCE}`, bodyFrom);
  if (close < 0) return { start: at, end: text.length, closed: false, body: null };
  let end = close + 1 + FENCE.length;
  let tidy = true;
  while (end < text.length && text.charCodeAt(end) !== 10) {
    if (!isBlank(text.charCodeAt(end))) tidy = false;
    end++;
  }
  // A fence followed by text is not a closing fence: the block is unreadable.
  return { start: at, end, closed: true, body: tidy ? text.slice(bodyFrom + 1, close) : null };
}

function readBody(body: string | null, length: number): TrainingFindingsRead {
  if (body === null || length > BLOCK_MAX_CHARS) return { status: "unparsed", findings: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { status: "unparsed", findings: [] };
  }
  if (!Array.isArray(parsed)) return { status: "unparsed", findings: [] };
  if (parsed.length === 0) return { status: "none", findings: [] };
  if (parsed.length > TRAINING_FINDINGS_LIMITS.maxFindings) return { status: "unparsed", findings: [] };
  const findings: TrainingFinding[] = [];
  for (const item of parsed) {
    const read = readItem(item);
    if (!read) return { status: "unparsed", findings: [] };
    findings.push(read);
  }
  return { status: "parsed", findings };
}

/** The findings of a finished reply, as the server reads them. */
export function readTrainingFindings(reply: string): TrainingFindingsRead {
  const block = locate(reply);
  if (!block) return { status: "none", findings: [] };
  if (!block.closed) return { status: "unparsed", findings: [] };
  return readBody(block.body, block.body?.length ?? 0);
}

/** The partial opening fence a streaming answer ends with («```litt-fi»), cut off so it is never drawn; -1 when none. */
function partialFenceAt(text: string): number {
  const lineStart = text.lastIndexOf("\n") + 1;
  const tail = text.slice(lineStart).trimEnd();
  return tail.length > FENCE.length && OPEN.startsWith(tail) ? lineStart : -1;
}

/**
 * Splits an assistant answer into what to read and what to decide. A text with
 * no block is returned as it is (one `indexOf`), so every answer can go through
 * here as it streams.
 */
export function splitTrainingFindings(text: string, options: { streaming?: boolean } = {}): TrainingFindingsView {
  if (!text.includes(FENCE)) return { prose: text, state: "none", findings: [] };
  const block = locate(text);
  if (!block) {
    const partial = options.streaming ? partialFenceAt(text) : -1;
    return partial < 0
      ? { prose: text, state: "none", findings: [] }
      : { prose: text.slice(0, partial).trimEnd(), state: "preparing", findings: [] };
  }
  const before = text.slice(0, block.start).trimEnd();
  const after = block.closed ? text.slice(block.end).trim() : "";
  const prose = after ? (before ? `${before}\n\n${after}` : after) : before;
  if (!block.closed) return { prose, state: options.streaming ? "preparing" : "unparsed", findings: [] };
  const read = readBody(block.body, block.body?.length ?? 0);
  if (read.status === "parsed") return { prose, state: "ready", findings: read.findings };
  return { prose, state: read.status === "none" ? "none" : "unparsed", findings: [] };
}
