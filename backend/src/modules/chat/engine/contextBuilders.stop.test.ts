import { describe, expect, it } from "vitest";
import { buildStoppedAssistantMessage } from "./contextBuilders";
import { deadlineMessage } from "../../../lib/streamRuns";
import { stoppedTurnAuditStatus } from "../../../lib/audit.js";

describe("stored stop outcomes", () => {
  it.each(["idle", "max_lifetime"] as const)(
    "preserves %s as a safe error with partial content and citations",
    (stopReason) => {
      const result = buildStoppedAssistantMessage({
        stopReason,
        events: [{ type: "content", text: "Partial answer" }],
        citations: [],
      });
      expect(result.events).toEqual([
        { type: "content", text: "Partial answer" },
        {
          type: "error",
          message: deadlineMessage(stopReason),
          safe_to_display: true,
        },
      ]);
      expect(result.citations).toEqual([]);
    },
  );

  it("keeps the citations the turn had recorded", () => {
    const recorded = [{ type: "citation_data", ref: 1, verified: true }];
    const result = buildStoppedAssistantMessage({
      stopReason: "user",
      events: [{ type: "content", text: "Partial [1]" }],
      citations: recorded,
    });
    expect(result.citations).toBe(recorded);
  });

  it("keeps explicit user cancellation distinct", () => {
    const result = buildStoppedAssistantMessage({
      stopReason: "user",
      events: [],
      citations: [],
    });
    expect(result.events).toEqual([
      { type: "stopped" },
    ]);
  });

  it("leaves the reserved row empty when a held answer is released: nothing shown, nothing failed", () => {
    const result = buildStoppedAssistantMessage({
      stopReason: "held_released",
      events: [{ type: "content", text: "RESPUESTA RETENIDA" }],
      citations: [],
    });
    expect(result).toEqual({ events: [], citations: [] });
  });

  it("does not audit a released held answer as a failure", () => {
    expect(stoppedTurnAuditStatus("held_released")).toBe("cancelled");
    expect(stoppedTurnAuditStatus("idle")).toBe("failed");
  });
});
