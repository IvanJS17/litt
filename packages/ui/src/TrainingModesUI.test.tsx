import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TrainingModesUI, type TrainingModesState } from "./TrainingModesUI";
import { modesText } from "./trainingTestText";

const OPEN: TrainingModesState = {
  modes: ["hint", "counterpart"],
  nextHintLevel: 1,
  counterpartNextStep: 1,
};

const modes = (
  state: TrainingModesState = OPEN,
  props: Partial<React.ComponentProps<typeof TrainingModesUI>> = {},
) =>
  render(
    <TrainingModesUI id="m" state={state} text={modesText} onPick={vi.fn()} {...props} />,
  );

describe("TrainingModesUI", () => {
  it("offers a hint and a round, as buttons that do not submit a form", () => {
    modes();
    const hint = screen.getByRole("button", { name: "Ask for a hint" });
    const round = screen.getByRole("button", {
      name: "Test it against the counterparty's lawyer",
    });
    expect(hint).toHaveAttribute("type", "button");
    expect(round).toHaveAttribute("type", "button");
    expect(screen.queryByRole("button", { name: "Close the round" })).toBeNull();
    expect(screen.getByRole("region", { name: "Help for this turn" })).toBeInTheDocument();
  });

  it("asks for the mode that was clicked", () => {
    const onPick = vi.fn();
    modes({ ...OPEN, modes: ["hint", "counterpart", "counterpart_close"] }, { onPick });
    fireEvent.click(screen.getByRole("button", { name: "Ask for a hint" }));
    // With the round open, the same button answers the counterparty (F3).
    fireEvent.click(screen.getByRole("button", { name: "Reply to the counterparty (turn 1 of 3)" }));
    fireEvent.click(screen.getByRole("button", { name: "Close the round" }));
    expect(onPick.mock.calls.map(([mode]) => mode)).toEqual([
      "hint",
      "counterpart",
      "counterpart_close",
    ]);
  });

  it("says which rung is next in words, with the used ones marked and the next one as the current step", () => {
    modes({ ...OPEN, nextHintLevel: 2 });
    expect(screen.getByText("Next: hint 2 of 3, Where to look.")).toBeInTheDocument();
    const rungs = screen.getByRole("list", { name: "Rungs of the hint ladder" });
    const items = within(rungs).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Focus, used",
      "2Where to look, next",
      "3What to review, pending",
    ]);
    expect(items[0]).not.toHaveAttribute("aria-current");
    expect(items[1]).toHaveAttribute("aria-current", "step");
    expect(items[2]).not.toHaveAttribute("aria-current");
  });

  it("describes each button by its own explanation", () => {
    modes();
    const hint = screen.getByRole("button", { name: "Ask for a hint" });
    expect(hint).toHaveAccessibleDescription(
      "A hint never gives the answer. Next: hint 1 of 3, Focus.",
    );
    expect(
      screen.getByRole("button", { name: "Test it against the counterparty's lawyer" }),
    ).toHaveAccessibleDescription("The AI plays the other side. Turn 1 of 3.");
  });

  it("says the hints are used up and offers no hint button", () => {
    modes({ modes: ["counterpart"], nextHintLevel: null, counterpartNextStep: 2 });
    expect(screen.queryByRole("button", { name: "Ask for a hint" })).toBeNull();
    expect(screen.getByText("You already asked for all three hints.")).toBeInTheDocument();
    expect(screen.getByText("Turn 2 of 3.")).toBeInTheDocument();
  });

  it("offers only to close a round that is full", () => {
    modes({ modes: ["counterpart_close"], nextHintLevel: null, counterpartNextStep: null });
    expect(screen.getByText("This round already had three turns.")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Test it against the counterparty's lawyer" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Close the round" })).toBeInTheDocument();
  });

  it("draws nothing when no mode is open", () => {
    const { container } = modes({ modes: [], nextHintLevel: null, counterpartNextStep: null });
    expect(container).toBeEmptyDOMElement();
  });

  it("disables the buttons and says the guidance tied to them", () => {
    modes(OPEN, { disabled: true, error: "Write your question and press it again." });
    expect(screen.getByRole("button", { name: "Ask for a hint" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Write your question and press it again.");
    expect(screen.getByRole("button", { name: "Ask for a hint" })).toHaveAccessibleDescription(
      expect.stringContaining("Write your question and press it again."),
    );
  });
});

describe("TrainingModesUI without the hint (it lives in the stance card)", () => {
  it("draws only the round, and no «hints used up» line", () => {
    modes({ modes: ["counterpart"], nextHintLevel: null, counterpartNextStep: 1 }, { hideHint: true });
    expect(screen.queryByRole("button", { name: "Ask for a hint" })).toBeNull();
    expect(screen.queryByText(modesText.hintsDone)).toBeNull();
    expect(screen.getByRole("button", { name: "Test it against the counterparty's lawyer" })).toBeInTheDocument();
  });

  it("draws nothing when only a hint is open", () => {
    const { container } = modes({ modes: ["hint"], nextHintLevel: 1, counterpartNextStep: null }, { hideHint: true });
    expect(container).toBeEmptyDOMElement();
  });
});

// The offer under a criterion answer is one quiet line: it must not take the
// room of the answer it follows (the explanation is folded).
describe("TrainingModesUI compact offer", () => {
  const compact = () =>
    modes({ modes: ["counterpart"], nextHintLevel: null, counterpartNextStep: 1 }, { hideHint: true, compact: true });

  it("is one optional line, with the explanation folded behind «What is this?»", () => {
    compact();
    expect(screen.getByRole("button", { name: modesText.counterpartOffer })).toHaveAttribute("type", "button");
    expect(screen.queryByText(/The AI plays the other side/)).toBeNull();
    const what = screen.getByRole("button", { name: modesText.counterpartWhat });
    expect(what).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(what);
    expect(what).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/The AI plays the other side/)).toBeInTheDocument();
    expect(screen.getByText(modesText.counterpartStatus(1))).toBeInTheDocument();
  });

  it("sends the round when the line is pressed", () => {
    const onPick = vi.fn();
    modes({ modes: ["counterpart"], nextHintLevel: null, counterpartNextStep: 1 }, { hideHint: true, compact: true, onPick });
    fireEvent.click(screen.getByRole("button", { name: modesText.counterpartOffer }));
    expect(onPick).toHaveBeenCalledWith("counterpart");
  });
});

describe("TrainingModesUI guidance and the open round", () => {
  it("says what is missing as neutral guidance: never an alert and never in the error colour", () => {
    modes(OPEN, { error: "Write your question and press it again." });
    expect(screen.queryByRole("alert")).toBeNull();
    const note = screen.getByRole("status");
    expect(note).toHaveTextContent("Write your question and press it again.");
    expect(note.className).not.toMatch(/destructive|red-/);
    expect(note.className).toMatch(/text-foreground/);
  });

  it("names the button of an open round after the turn it answers", () => {
    modes({ modes: ["counterpart", "counterpart_close"], nextHintLevel: null, counterpartNextStep: 2 }, { hideHint: true });
    expect(screen.getByRole("button", { name: "Reply to the counterparty (turn 2 of 3)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Test it against the counterparty's lawyer" })).toBeNull();
  });
});
