import { describe, expect, it } from "vitest";
import { buildStoppedAssistantMessage } from "./contextBuilders";
import { deadlineMessage } from "../../../lib/streamRuns";

describe("stored stop outcomes", () => {
  it.each(["idle", "max_lifetime"] as const)(
    "preserves %s as a safe error with partial content and citations",
    (stopReason) => {
      const result = buildStoppedAssistantMessage({
        stopReason,
        fullText: "Partial answer",
        events: [{ type: "content", text: "Partial answer" }],
        buildCitations: () => [],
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

  it("keeps explicit user cancellation distinct", () => {
    const result = buildStoppedAssistantMessage({
      stopReason: "user",
      fullText: "",
      events: [],
      buildCitations: () => [],
    });
    expect(result.events).toEqual([
      { type: "stopped" },
    ]);
  });

  it("leaves the reserved row empty when a held answer is released: nothing shown, nothing failed", () => {
    const result = buildStoppedAssistantMessage({
      stopReason: "held_released",
      fullText: "",
      events: [{ type: "content", text: "RESPUESTA RETENIDA" }],
      buildCitations: () => [],
    });
    expect(result).toEqual({ events: [], citations: [] });
  });

  it("does not audit a released held answer as a failure", async () => {
    const { stoppedTurnAuditStatus } = await import("../../../lib/audit");
    expect(stoppedTurnAuditStatus("held_released")).toBe("cancelled");
    expect(stoppedTurnAuditStatus("idle")).toBe("failed");
  });
});
