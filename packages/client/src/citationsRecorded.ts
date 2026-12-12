// The "Recording citations…" step of an answer, as the web chat, the matter
// chat, the table chat and the Word add-in all build it from the stream:
// a citations_recorded_start frame opens it, the citations_recorded frame
// completes it, and a turn stopped in between keeps it marked interrupted.
// Framework-free: each client types the result against its own event union.

/** What a cite_sources call recorded; structurally the contracts' event. */
export interface CitationsRecordedFrame {
  type: "citations_recorded";
  /** Refs of previous calls this one removed. */
  removed_refs?: number[];
  refs: number[];
  /** What the refs cite, once each; `ref` is the first ref citing it. */
  sources: { name: string; type: string; ref: number }[];
  quotes_not_found: number;
  rejected: number;
}

export type CitationsRecordedStep = CitationsRecordedFrame & {
  /** Open: the model is writing the call or the server is checking it. */
  isStreaming?: boolean;
  /** The turn ended before the call reported its result. */
  interrupted?: boolean;
};

/** The step a citations_recorded_start frame opens, until its result arrives. */
export function recordingCitationsFrame(): CitationsRecordedStep {
  return {
    type: "citations_recorded",
    refs: [],
    sources: [],
    quotes_not_found: 0,
    rejected: 0,
    isStreaming: true,
  };
}

const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

/** A citations_recorded frame as a step, keeping only well-formed fields. */
export function citationsRecordedFrame(
  data: Record<string, unknown>,
): CitationsRecordedFrame {
  return {
    type: "citations_recorded",
    refs: Array.isArray(data.refs)
      ? data.refs.filter((ref): ref is number => typeof ref === "number")
      : [],
    ...(Array.isArray(data.removed_refs)
      ? {
          removed_refs: data.removed_refs.filter(
            (ref): ref is number => typeof ref === "number",
          ),
        }
      : {}),
    sources: Array.isArray(data.sources)
      ? data.sources.flatMap((raw: unknown) => {
          const source = raw as Record<string, unknown> | null;
          return source &&
            typeof source.name === "string" &&
            typeof source.type === "string" &&
            typeof source.ref === "number"
            ? [{ name: source.name, type: source.type, ref: source.ref }]
            : [];
        })
      : [],
    quotes_not_found: count(data.quotes_not_found),
    rejected: count(data.rejected),
  };
}

/** Whether `event` is the citations step still waiting for its result. */
export const isRecordingCitations = (event: {
  type: string;
  isStreaming?: unknown;
}) => event.type === "citations_recorded" && !!event.isStreaming;
