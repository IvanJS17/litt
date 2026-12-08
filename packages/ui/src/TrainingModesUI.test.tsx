import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TrainingModesUI, type TrainingModesState } from "./TrainingModesUI";
import { modesText } from "./trainingTestText";

const OPEN: TrainingModesState = {
  modes: ["counterpart"],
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
  it("offers the round, as a button that does not submit a form, and draws no hint (it is no turn)", () => {
    modes();
    const round = screen.getByRole("button", {
      name: "Test it against the counterparty's lawyer",
    });
    expect(round).toHaveAttribute("type", "button");
    expect(screen.queryByRole("button", { name: "Close the round" })).toBeNull();
    expect(screen.queryByRole("button", { name: /hint/i })).toBeNull();
    expect(screen.getByRole("region", { name: "Help for this turn" })).toBeInTheDocument();
  });

  it("asks for the mode that was clicked", () => {
    const onPick = vi.fn();
    modes({ ...OPEN, modes: ["counterpart", "counterpart_close"] }, { onPick });
    // With the round open, the same button answers the counterparty (F3).
    fireEvent.click(screen.getByRole("button", { name: "Reply to the counterparty (turn 1 of 3)" }));
    fireEvent.click(screen.getByRole("button", { name: "Close the round" }));
    expect(onPick.mock.calls.map(([mode]) => mode)).toEqual(["counterpart", "counterpart_close"]);
  });

  it("describes the button by its own explanation", () => {
    modes();
    expect(
      screen.getByRole("button", { name: "Test it against the counterparty's lawyer" }),
    ).toHaveAccessibleDescription("The AI plays the other side. Turn 1 of 3.");
  });

  it("offers only to close a round that is full", () => {
    modes({ modes: ["counterpart_close"], nextHintLevel: null, counterpartNextStep: null });
    expect(screen.getByText("This round already had three turns.")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Test it against the counterparty's lawyer" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Close the round" })).toBeInTheDocument();
  });

  it("draws nothing when no mode is open, nor when only a hint's rung is (the hint lives in the stance card)", () => {
    expect(modes({ modes: [], nextHintLevel: null, counterpartNextStep: null }).container).toBeEmptyDOMElement();
    const { container } = modes({ modes: [], nextHintLevel: 1, counterpartNextStep: null });
    expect(container).toBeEmptyDOMElement();
  });

  it("disables the button and says the guidance tied to it", () => {
    modes(OPEN, { disabled: true, error: "Write your question and press it again." });
    const round = screen.getByRole("button", { name: "Test it against the counterparty's lawyer" });
    expect(round).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Write your question and press it again.");
    expect(round).toHaveAccessibleDescription(expect.stringContaining("Write your question and press it again."));
  });
});

// The offer under a criterion answer is one quiet line: it must not take the
// room of the answer it follows (the explanation is folded).
describe("TrainingModesUI compact offer", () => {
  const compact = () =>
    modes({ modes: ["counterpart"], nextHintLevel: null, counterpartNextStep: 1 }, { compact: true });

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
    modes({ modes: ["counterpart"], nextHintLevel: null, counterpartNextStep: 1 }, { compact: true, onPick });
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
    modes({ modes: ["counterpart", "counterpart_close"], nextHintLevel: null, counterpartNextStep: 2 }, {});
    expect(screen.getByRole("button", { name: "Reply to the counterparty (turn 2 of 3)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Test it against the counterparty's lawyer" })).toBeNull();
  });
});
