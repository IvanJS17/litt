import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrainingConfidenceLevel } from "@mike/contracts";
import {
  TrainingBetCardUI,
  trainingBetMeter,
  trainingBetProgress,
  trainingHedgeOf,
  trainingHedgeStart,
  withTrainingHedge,
  type TrainingBetHint,
} from "./TrainingBetCardUI";
import { betText } from "./trainingTestText";

afterEach(() => vi.clearAllMocks());

const LONG = "sí procede la rescisión, porque la cláusula quinta lo permite y la renta no se pagó.";

function Harness({
  start = "",
  startConfidence = null,
  onReveal = () => {},
  hint = null,
  showHold,
  holdKind,
  needsConfidence,
  voluntary,
  onBack,
  working,
  workflowRun,
  reveal,
}: {
  start?: string;
  startConfidence?: TrainingConfidenceLevel | null;
  onReveal?: () => void;
  hint?: TrainingBetHint | null;
  showHold?: boolean;
  holdKind?: "reveal" | "hint";
  needsConfidence?: boolean;
  voluntary?: boolean;
  onBack?: () => void;
  working?: "preparing" | "ready" | "saved" | null;
  workflowRun?: boolean;
  reveal?: boolean;
}) {
  const [attempt, setAttempt] = useState(start);
  const [confidence, setConfidence] = useState<TrainingConfidenceLevel | null>(startConfidence);
  return (
    <>
      <TrainingBetCardUI
        id="bet"
        attempt={attempt}
        onAttemptChange={setAttempt}
        confidence={confidence}
        onConfidenceChange={setConfidence}
        onReveal={onReveal}
        hint={hint}
        showHold={showHold}
        holdKind={holdKind}
        needsConfidence={needsConfidence}
        voluntary={voluntary}
        onBack={onBack}
        working={working}
        workflowRun={workflowRun}
        revealOnOpen={reveal}
        text={betText}
      />
      <output data-testid="state">{JSON.stringify({ attempt, confidence })}</output>
    </>
  );
}
const state = () => JSON.parse(screen.getByTestId("state").textContent ?? "{}") as { attempt: string; confidence: number | null };

describe("the sentence starters", () => {
  it("are the thermometer's four levels, in order, as a native radio group with a name", () => {
    render(<Harness />);
    const group = screen.getByRole("radiogroup", { name: "How you say it (how sure you are)" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => r.parentElement?.textContent)).toEqual([
      "No idea, but…",
      "I think…",
      "Pretty sure…",
      "No doubt,",
    ]);
    expect(radios.map((r) => (r as HTMLInputElement).value)).toEqual(["1", "2", "3", "4"]);
    for (const radio of radios) expect(radio.tagName).toBe("INPUT");
  });

  it("choosing one sets the confidence and begins the sentence with it", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("radio", { name: "I think…" }));
    expect(state()).toEqual({ attempt: "I think ", confidence: 2 });
    expect(screen.getByRole("radio", { name: "I think…" })).toBeChecked();
  });

  it("changing the starter replaces the old one and keeps what was written", () => {
    render(<Harness start="I think it does, because" startConfidence={2} />);
    fireEvent.click(screen.getByRole("radio", { name: "No doubt," }));
    expect(state()).toEqual({ attempt: "No doubt, it does, because", confidence: 4 });
  });

  it("writing a starter by hand is choosing it", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("textbox", { name: "Your position" }), {
      target: { value: "Pretty sure it does" },
    });
    expect(state().confidence).toBe(3);
    expect(screen.getByRole("radio", { name: "Pretty sure…" })).toBeChecked();
  });

  it("text that begins with no starter leaves the choice alone", () => {
    render(<Harness startConfidence={4} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Your position" }), { target: { value: "It does" } });
    expect(state().confidence).toBe(4);
  });

  it("each has a check mark besides its fill and a 44 px touch height", () => {
    render(<Harness startConfidence={3} />);
    const chip = screen.getByRole("radio", { name: "Pretty sure…" }).parentElement as HTMLElement;
    expect(chip.querySelector("svg")).not.toBeNull();
    expect(chip.className).toMatch(/min-h-11/);
    expect((screen.getByRole("radio", { name: "I think…" }).parentElement as HTMLElement).querySelector("svg")).toBeNull();
  });
});

describe("the helpers", () => {
  const hedges = betText.hedges;
  it("write a starter without its dots, ready to go on from", () => {
    expect(trainingHedgeStart("Creo que…")).toBe("Creo que ");
    expect(trainingHedgeStart("Sin duda,")).toBe("Sin duda, ");
    expect(trainingHedgeStart("Creo que...")).toBe("Creo que ");
    expect(trainingHedgeStart("…")).toBe(" ");
  });
  it("read the longest starter the text begins with, in any case", () => {
    expect(trainingHedgeOf("  PRETTY SURE it does", hedges)).toBe(3);
    expect(trainingHedgeOf("I think so", hedges)).toBe(2);
    expect(trainingHedgeOf("Probably", hedges)).toBeNull();
  });
  it("put a starter in place of another", () => {
    expect(withTrainingHedge("I think it does", 4, hedges)).toBe("No doubt, it does");
    expect(withTrainingHedge("", 1, hedges)).toBe("No idea, but ");
    expect(withTrainingHedge("It does", 2, hedges)).toBe("I think It does");
  });
});

describe("the bar and the guiding line", () => {
  it("is a progressbar named by its purpose whose value text is the sentence, with no number on screen", () => {
    render(<Harness />);
    const bar = screen.getByRole("progressbar", { name: "How complete your position is" });
    expect(bar).toHaveAttribute("aria-valuetext", "One or two lines: what follows and why.");
    expect(bar).toHaveAttribute("aria-valuenow", "0");
    expect(document.body.textContent).not.toMatch(/\d+\s*\/\s*60|60 /);
  });

  it("goes from empty to ready with a different sentence at each step", () => {
    render(<Harness />);
    const field = screen.getByRole("textbox", { name: "Your position" });
    const bar = () => screen.getByRole("progressbar");
    fireEvent.change(field, { target: { value: "x".repeat(10) } });
    expect(bar()).toHaveAttribute("aria-valuetext", "Keep going: say what follows and why.");
    fireEvent.change(field, { target: { value: "x".repeat(40) } });
    expect(bar()).toHaveAttribute("aria-valuetext", "Almost: add the why.");
    fireEvent.change(field, { target: { value: "x".repeat(70) } });
    expect(bar()).toHaveAttribute("aria-valuetext", "Good. Pick how you say it (above).");
    expect(bar()).toHaveAttribute("aria-valuenow", "100");
    fireEvent.click(screen.getByRole("radio", { name: "I think…" }));
    expect(bar()).toHaveAttribute("aria-valuetext", "Ready.");
  });

  it("computes progress and meter as pure functions", () => {
    expect(trainingBetProgress("")).toBe(0);
    expect(trainingBetProgress("x".repeat(30))).toBe(0.5);
    expect(trainingBetProgress("x".repeat(500))).toBe(1);
    expect(trainingBetMeter("", null, true)).toBe(0);
    expect(trainingBetMeter("x".repeat(70), null, false)).toBe(4);
    expect(trainingBetMeter("x".repeat(70), null, true)).toBe(3);
    // quoted lines are not the person's own words
    expect(trainingBetMeter(`> ${"x".repeat(80)}`, 2, true)).toBe(0);
  });
});

describe("«Ver la respuesta»", () => {
  it("asks the host to send, always: it never fails in silence", () => {
    const onReveal = vi.fn();
    render(<Harness onReveal={onReveal} />);
    fireEvent.click(screen.getByRole("button", { name: "See the answer" }));
    expect(onReveal).toHaveBeenCalledTimes(1);
  });

  it("looks unavailable but stays pressable, and points at the guiding line, until the position is complete", () => {
    render(<Harness />);
    const reveal = screen.getByRole("button", { name: "See the answer" });
    expect(reveal).toHaveAttribute("data-complete", "false");
    expect(reveal).not.toBeDisabled();
    expect(reveal).not.toHaveAttribute("aria-disabled");
    expect(document.getElementById(reveal.getAttribute("aria-describedby") as string)).toHaveTextContent(
      "One or two lines",
    );
  });

  it("is available once the position is long enough and has a starter", () => {
    render(<Harness start={`I think ${LONG}`} startConfidence={2} />);
    expect(screen.getByRole("button", { name: "See the answer" })).toHaveAttribute("data-complete", "true");
  });

  it("draws no starters and needs none from a server that asks for no mark", () => {
    render(<Harness start={LONG} needsConfidence={false} />);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByRole("button", { name: "See the answer" })).toHaveAttribute("data-complete", "true");
  });

  it("says what is missing, once refused: the text first, then the starter", () => {
    const { unmount } = render(<Harness showHold start="corto" />);
    expect(screen.getByRole("alert")).toHaveTextContent("write your full position");
    expect(screen.getByRole("textbox", { name: "Your position" })).toHaveAttribute("aria-invalid", "true");
    // Guidance, not a user error: the field never takes the error colour.
    expect(screen.getByRole("textbox", { name: "Your position" }).className).not.toMatch(/destructive|red-/);
    unmount();
    render(<Harness showHold start={LONG} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Pick how you say it");
  });

  it("brings the field and its refusal into view when a hint or the answer was refused", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { rerender } = render(<Harness start="corto" />);
    expect(scroll).not.toHaveBeenCalled();
    rerender(<Harness start="corto" showHold holdKind="hint" />);
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("says why a hint was refused, and says nothing when nothing is missing", () => {
    const { unmount } = render(<Harness showHold holdKind="hint" start="corto" />);
    expect(screen.getByRole("alert")).toHaveTextContent("To ask for a hint");
    unmount();
    render(<Harness showHold start={`I think ${LONG}`} startConfidence={2} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the hint, inside the card", () => {
  const ask = () => vi.fn();

  it("keeps the hint button beside «See the answer», in the one row of actions (both reachable without scrolling)", () => {
    render(<Harness onBack={() => {}} hint={{ level: 1, next: 1, onAsk: ask() }} />);
    const row = screen.getByRole("button", { name: "See the answer" }).closest("[data-slot=training-bet-actions]");
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByRole("button", { name: "Ask for a hint" })).toBeInTheDocument();
  });

  it("draws a hint with the host's renderer, so a model's Markdown is not shown raw", () => {
    const given = [{ step: 1, text: "**la figura** del contrato" }];
    render(
      <Harness
        hint={{ level: 1, next: 2, onAsk: ask(), given, renderText: (text) => <strong data-testid="rendered">{text.replaceAll("**", "")}</strong> }}
      />,
    );
    expect(screen.getByTestId("rendered")).toHaveTextContent("la figura del contrato");
    expect(screen.queryByText(/\*\*/)).toBeNull();
  });

  it("draws a hint as plain text when the host gives no renderer", () => {
    render(<Harness hint={{ level: 1, next: 2, onAsk: ask(), given: [{ step: 1, text: "Piensa en la figura." }] }} />);
    expect(screen.getByText("Piensa en la figura.")).toBeVisible();
  });

  it("level 1 offers it with a sentence and a button", () => {
    const onAsk = ask();
    render(<Harness hint={{ level: 1, next: 1, onAsk }} />);
    expect(screen.getByText("If you don't know where to start, there's a hint.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Ask for a hint" }));
    expect(onAsk).toHaveBeenCalledTimes(1);
  });

  it("level 2 has it on request only: the button, with no offer sentence", () => {
    render(<Harness hint={{ level: 2, next: 1, onAsk: ask() }} />);
    expect(screen.getByRole("button", { name: "Ask for a hint" })).toBeInTheDocument();
    expect(screen.queryByText("If you don't know where to start, there's a hint.")).toBeNull();
  });

  it("names the next rung after the first and says when they are used up", () => {
    const { unmount } = render(<Harness hint={{ level: 1, next: 2, onAsk: ask() }} />);
    expect(screen.getByText("Want another one?")).toBeVisible();
    expect(screen.getByRole("button", { name: "Show hint 2 of 3" })).toBeInTheDocument();
    unmount();
    render(<Harness hint={{ level: 1, next: null, onAsk: ask() }} />);
    expect(screen.getByText("You've used all 3 hints.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /hint/i })).toBeNull();
  });

  it("is absent when the host offers none", () => {
    render(<Harness />);
    expect(screen.queryByRole("button", { name: /hint/i })).toBeNull();
  });
});

describe("the card as a whole", () => {
  it("is one named region with the title, the reason and a privacy line", () => {
    render(<Harness />);
    const card = screen.getByRole("region", { name: "Before you see the answer: what would you say?" });
    expect(within(card).getByText(/When you send it, LiTT answers/)).toBeInTheDocument();
    expect(within(card).getByText("Only you and your mentor")).toBeInTheDocument();
  });

  it("says when the person chose to state a position at level 2", () => {
    render(<Harness voluntary />);
    expect(screen.getByRole("region", { name: "Your position, because you chose to state it" })).toBeInTheDocument();
  });

  it("can go back to the question", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);
    fireEvent.click(screen.getByRole("button", { name: "Change my question" }));
    expect(onBack).toHaveBeenCalled();
  });

  it("gives every control a visible focus ring", () => {
    render(<Harness onBack={() => {}} hint={{ level: 1, next: 1, onAsk: () => {} }} />);
    for (const name of ["See the answer", "Change my question", "Ask for a hint"])
      expect(screen.getByRole("button", { name }).className).toMatch(/focus-visible:ring/);
    expect(screen.getByRole("textbox", { name: "Your position" }).className).toMatch(/focus-visible:ring/);
  });
});

describe("while LiTT works on the answer", () => {
  const SENT = /When you send it, LiTT answers/;

  it("keeps the line that says LiTT answers when you send, until the question has been sent", () => {
    render(<Harness />);
    expect(screen.getByText(SENT)).toBeInTheDocument();
    expect(screen.queryByText(/already working/)).not.toBeInTheDocument();
  });

  it("says LiTT is working only once told so, and then no longer says it answers on sending", () => {
    render(<Harness working="preparing" />);
    expect(screen.getByText(/LiTT is already working on your question/)).toBeInTheDocument();
    expect(screen.queryByText(SENT)).not.toBeInTheDocument();
  });

  it("says the answer is ready, and that the position was saved", () => {
    const { rerender } = render(<Harness working="ready" />);
    expect(screen.getByText("The answer is ready. Set your position and you'll see it right away.")).toBeInTheDocument();
    rerender(<Harness working="saved" />);
    expect(screen.getByText("Position saved. Showing the answer…")).toBeInTheDocument();
  });

  it("offers no way back to the question: it has gone; the hint stays, it is not a turn", () => {
    render(<Harness working="preparing" onBack={() => {}} hint={{ level: 1, next: 1, onAsk: () => {} }} />);
    expect(screen.queryByRole("button", { name: "Change my question" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask for a hint" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "See the answer" })).toBeEnabled();
  });

  it("shows the hints given with their rung, says when one is being prepared, and says calmly when it failed", () => {
    const { rerender } = render(
      <Harness working="preparing" hint={{ level: 1, next: 2, onAsk: () => {}, given: [{ step: 1, text: "Piensa en la figura." }], busy: true }} />,
    );
    expect(screen.getByText("Hint 1 of 3")).toBeInTheDocument();
    expect(screen.getByText("Piensa en la figura.")).toBeInTheDocument();
    expect(screen.getByText("Preparing your hint…")).toHaveAttribute("role", "status");
    expect(screen.getByRole("button", { name: "Show hint 2 of 3" })).toBeDisabled();
    rerender(<Harness working="preparing" hint={{ level: 1, next: 2, onAsk: () => {}, failed: true }} />);
    expect(screen.getByText("We couldn't prepare the hint. None was used; try again.")).toHaveAttribute("role", "status");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("takes the hint away once the position was saved", () => {
    render(<Harness working="saved" hint={{ level: 1, next: 1, onAsk: () => {} }} />);
    expect(screen.queryByRole("button", { name: "Ask for a hint" })).not.toBeInTheDocument();
  });

  it("keeps the position field and the starters usable, and reveals through the same button", () => {
    const onReveal = vi.fn();
    render(<Harness working="ready" onReveal={onReveal} />);
    fireEvent.click(screen.getByRole("radio", { name: "I think…" }));
    fireEvent.click(screen.getByRole("button", { name: "See the answer" }));
    expect(onReveal).toHaveBeenCalled();
  });

  it("locks the card once the position was saved", () => {
    render(<Harness working="saved" />);
    expect(screen.getByRole("button", { name: "See the answer" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Your position" })).toBeDisabled();
  });
});

// A chat started from a workflow: the work is a draft, so the card speaks of
// what it should say, not of an answer to a question.
describe("a card for a workflow's work", () => {
  it("names the work instead of an answer, in the title and in every state", () => {
    const { rerender } = render(<Harness workflowRun working="preparing" />);
    expect(screen.getByRole("heading", { name: betText.workflow.title })).toBeInTheDocument();
    expect(screen.queryByText(betText.title)).not.toBeInTheDocument();
    expect(screen.getByText(betText.workflow.workingPreparing)).toBeInTheDocument();
    rerender(<Harness workflowRun working="ready" />);
    expect(screen.getByText(betText.workflow.workingReady)).toBeInTheDocument();
    rerender(<Harness workflowRun working="saved" />);
    expect(screen.getByText(betText.workflow.workingSaved)).toBeInTheDocument();
  });

  it("keeps the ordinary words for an ordinary question", () => {
    render(<Harness working="preparing" />);
    expect(screen.getByRole("heading", { name: betText.title })).toBeInTheDocument();
  });
});

describe("a hint that arrives under the sticky footer", () => {
  const scrolled = (scroll: ReturnType<typeof vi.fn>) =>
    scroll.mock.contexts.map((el) => (el as HTMLElement).dataset.slot ?? (el as HTMLElement).textContent);

  it("brings the newest hint into view, and not the ones already given", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const one = [{ step: 1, text: "Primera pista" }];
    const { rerender } = render(<Harness hint={{ level: 1, next: 2, onAsk: () => {}, given: one }} />);
    scroll.mockClear();
    rerender(<Harness hint={{ level: 1, next: 3, onAsk: () => {}, given: [...one, { step: 2, text: "Segunda pista" }] }} />);
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    const target = (scroll.mock.contexts as HTMLElement[]).find((el) => el.dataset.slot === "training-bet-hint-text") as HTMLElement;
    expect(target).toHaveTextContent("Segunda pista");
    expect(target).not.toHaveTextContent("Primera pista");
    // Kept clear of the sticky footer by its height at that moment.
    expect(target.style.scrollMarginBottom).toMatch(/^\d+px$/);
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("brings «preparing your hint» into view while it is asked, and the failure line when it fails", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const hint = { level: 1 as const, next: 1 as const, onAsk: () => {} };
    const { rerender } = render(<Harness hint={hint} />);
    scroll.mockClear();
    rerender(<Harness hint={{ ...hint, busy: true }} />);
    expect(scrolled(scroll).join("|")).toContain(betText.hintWorking);
    scroll.mockClear();
    rerender(<Harness hint={{ ...hint, failed: true }} />);
    expect(scrolled(scroll).join("|")).toContain(betText.hintFailed);
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("brings «you used all 3» into view with the third hint", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const two = [{ step: 1, text: "a" }, { step: 2, text: "b" }];
    const { rerender } = render(<Harness hint={{ level: 1, next: 3, onAsk: () => {}, given: two }} />);
    scroll.mockClear();
    rerender(<Harness hint={{ level: 1, next: null, onAsk: () => {}, given: [...two, { step: 3, text: "tercera" }] }} />);
    const all = scroll.mock.contexts.map((el) => (el as HTMLElement).textContent).join("|");
    expect(all).toContain("tercera");
    // The line that closes it is brought into view too, so it is not left under the footer…
    expect(all).toContain(betText.hintsUsed);
    // …but the hint is the last one: a long hint is read from its first line, never pushed out by the line.
    expect((scroll.mock.contexts.at(-1) as HTMLElement).textContent).toContain("tercera");
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });
});

// Row 1 of the audit: the card opens at its title, however short the room.
describe("opening at its title", () => {
  it("scrolls itself into view and to its top when it opens, if asked", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(<Harness reveal />);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    expect(screen.getByRole("region", { name: betText.title }).scrollTop).toBe(0);
  });

  it("scrolls nothing when not asked", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(<Harness />);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});

describe("a turn of the round with the counterparty's lawyer", () => {
  it("asks for the answer to the objection, not for a position before seeing the answer", () => {
    render(
      <TrainingBetCardUI id="bet" attempt="" onAttemptChange={() => {}} confidence={null} onConfidenceChange={() => {}} onReveal={() => {}} round text={betText} />,
    );
    expect(screen.getByRole("heading", { name: "Answer the objection: how do you defend your position?" })).toBeInTheDocument();
    expect(screen.queryByText(/where you matched|see the answer/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Send my answer" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "See the answer" })).toBeNull();
  });
});

describe("«It was a review task» in the card where LiTT works", () => {
  const card = (notReview: React.ComponentProps<typeof TrainingBetCardUI>["notReview"], working: "preparing" | "ready" | "saved" | null = "preparing") =>
    render(
      <TrainingBetCardUI id="bet" attempt="" onAttemptChange={() => {}} confidence={null} onConfidenceChange={() => {}} onReveal={() => {}} working={working} notReview={notReview} text={betText} />,
    );

  it("is a button with its reason in the card, and asks the host to switch", () => {
    const onSwitch = vi.fn();
    card({ onSwitch });
    const button = screen.getByRole("button", { name: "It was a review task" });
    expect(button).toHaveAccessibleDescription(expect.stringContaining("you don't need to set a position"));
    fireEvent.click(button);
    expect(onSwitch).toHaveBeenCalledTimes(1);
  });

  it("is not there where the mentor removed the option, before the question was sent, or once the position is saved", () => {
    const { unmount } = card(null);
    expect(screen.queryByRole("button", { name: "It was a review task" })).toBeNull();
    unmount();
    const second = card({ onSwitch: vi.fn() }, null);
    expect(screen.queryByRole("button", { name: "It was a review task" })).toBeNull();
    second.unmount();
    card({ onSwitch: vi.fn() }, "saved");
    expect(screen.queryByRole("button", { name: "It was a review task" })).toBeNull();
  });

  it("comes before the fields, so it is seen without scrolling inside the card", () => {
    card({ onSwitch: vi.fn() });
    const button = screen.getByRole("button", { name: "It was a review task" });
    const field = screen.getByRole("textbox");
    expect(button.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says a failed switch in neutral words, never in an alert or the error colour", () => {
    card({ onSwitch: vi.fn(), failed: true });
    const note = screen.getByText("Couldn't switch it to a review task. Try again or set your position.");
    expect(note.className).not.toMatch(/destructive|red-/);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
