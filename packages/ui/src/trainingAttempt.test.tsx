import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  TRAINING_ATTEMPT_MAX_CHARS,
  TrainingUrgencyPassLineUI,
  isTrainingAttemptReady,
  trainingAttemptLength,
  trainingAttemptOwnLength,
} from "./trainingAttempt";

describe("training attempt length", () => {
  it("counts Unicode code points after trimming, like the server", () => {
    expect(trainingAttemptLength("  😀😀a ")).toBe(3);
    expect(isTrainingAttemptReady("😀".repeat(60))).toBe(true);
    expect(isTrainingAttemptReady("😀".repeat(59))).toBe(false);
    expect(isTrainingAttemptReady("a".repeat(TRAINING_ATTEMPT_MAX_CHARS))).toBe(true);
    expect(isTrainingAttemptReady("a".repeat(TRAINING_ATTEMPT_MAX_CHARS + 1))).toBe(false);
  });

  it("does not count a quoted question towards the minimum", () => {
    const quote = `> ${"¿En qué precepto se apoya la rescisión? ".repeat(3)}`;
    expect(trainingAttemptLength(quote)).toBeGreaterThan(60);
    expect(trainingAttemptOwnLength(`${quote}\n\nMuy corto`)).toBe(9);
    expect(isTrainingAttemptReady(`${quote}\n\nMuy corto`)).toBe(false);
    expect(isTrainingAttemptReady(`${quote}\n\n${"a".repeat(60)}`)).toBe(true);
    // The server counts everything: the quote still counts towards the limit.
    expect(isTrainingAttemptReady(`${quote}\n\n${"a".repeat(TRAINING_ATTEMPT_MAX_CHARS)}`)).toBe(false);
  });
});

describe("TrainingUrgencyPassLineUI", () => {
  it("draws the sentence the host wrote, as plain text", () => {
    const { container } = render(<TrainingUrgencyPassLineUI text="Pase vigente." className="x" />);
    expect(container.textContent).toBe("Pase vigente.");
    expect(container.querySelector("button, [role=status]")).toBeNull();
  });
});
