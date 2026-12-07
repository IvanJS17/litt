import { describe, expect, it } from "vitest";
import { fakeTranslate, noteText, modesText } from "./trainingTestText";
import {
  trainingBetText,
  trainingCloseMessage,
  trainingMoreText,
  trainingNoComparisonText,
  trainingNeedsQuestionText,
  trainingUrgencyPassText,
} from "./trainingText";

describe("trainingText", () => {
  it("builds the words of each component from the host's translator", () => {
    expect(noteText.confidence("Sure")).toBe("Your mark: Sure");
    expect(noteText.foundation("weak")).toBe("Basis: weak");
    expect(noteText.verdicts.no_coincide).toBe("Doesn't match");
    expect(noteText.confidenceLevels[1]).toBe("Almost a guess");
  });

  it("builds the words of the hint ladder and the counterparty round", () => {
    expect(modesText.hintButton).toBe("Ask for a hint");
    expect(modesText.hintNext(3, modesText.rungs[3])).toBe("Next: hint 3 of 3, What to review.");
    expect(modesText.counterpartStatus(2)).toBe("Turn 2 of 3.");
    expect(modesText.rungState.used).toBe("used");
    expect(noteText.mode.hint(2)).toBe("Hint 2 of 3");
    expect(noteText.mode.counterpart(1)).toBe("Round, turn 1 of 3");
    expect(noteText.mode.counterpart_close).toBe("Close of the round");
    expect(noteText.closeHeading).toBe("How the round went");
    expect(trainingCloseMessage(fakeTranslate)).toBe("I'm closing the round.");
    expect(trainingNeedsQuestionText(fakeTranslate)).toBe("Write your question and press it again.");
  });

  it("says the truth of a chat kept on this device: no comparison, and the mentor does not see it", () => {
    const bet = trainingBetText(fakeTranslate);
    expect(bet.why).toContain("you'll see where you matched");
    expect(bet.whyLocal).toContain("no comparison");
    expect(bet.whyLocal).toContain("your mentor won't see it");
    expect(bet.whyLocal).not.toContain("you'll see where you matched");
    expect(trainingNoComparisonText(fakeTranslate)).toMatch(/^No comparison: this chat is only on this device/);
    expect(trainingMoreText(fakeTranslate)).toBe("More ways to practice");
  });

  it("says only the time when an urgency pass ends today, and the date as well otherwise", () => {
    const now = new Date(2026, 10, 7, 9, 0);
    const today = new Date(2026, 10, 7, 17, 30);
    const later = new Date(2026, 10, 9, 8, 5);
    expect(trainingUrgencyPassText(fakeTranslate, today.toISOString(), now)).toBe(
      `today until ${today.toISOString()}`,
    );
    expect(trainingUrgencyPassText(fakeTranslate, later.toISOString(), now)).toBe(
      `later until ${later.toISOString()}`,
    );
    expect(trainingUrgencyPassText(fakeTranslate, "not a date", now)).toBe("");
    expect(trainingUrgencyPassText(fakeTranslate, today.toISOString())).toMatch(/until/);
  });
});
