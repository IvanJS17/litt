import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TrainingLevelLineUI } from "./TrainingLevelLineUI";
import { levelLineText } from "./trainingTestText";

describe("TrainingLevelLineUI", () => {
  it("says why no approach is asked and offers to state one anyway", () => {
    const onOptIn = vi.fn();
    render(<TrainingLevelLineUI text={levelLineText} onOptIn={onOptIn} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Level 2: you already stated your position in this chat, so LiTT answers right away.",
    );
    const button = screen.getByRole("button", { name: "State my position anyway" });
    expect(button).toHaveAttribute("type", "button");
    fireEvent.click(button);
    expect(onOptIn).toHaveBeenCalledTimes(1);
  });

  it("can be disabled with the composer", () => {
    render(<TrainingLevelLineUI text={levelLineText} onOptIn={vi.fn()} disabled />);
    expect(screen.getByRole("button", { name: "State my position anyway" })).toBeDisabled();
  });
});
