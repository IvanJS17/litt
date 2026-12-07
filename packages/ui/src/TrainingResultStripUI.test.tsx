import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TrainingResultStripUI, trainingStripLine } from "./TrainingResultStripUI";
import { stripText } from "./trainingTestText";

afterEach(() => vi.clearAllMocks());

const ready = {
  attempt: "Creo que procede la rescisión.",
  contrast: "Coincide: la cláusula quinta aplica.",
  contrast_status: "ready" as const,
};

const strip = (
  note: React.ComponentProps<typeof TrainingResultStripUI>["note"],
  more: Partial<React.ComponentProps<typeof TrainingResultStripUI>> = {},
) => render(<TrainingResultStripUI note={note} text={stripText} {...more} />);

describe("TrainingResultStripUI", () => {
  it("is one plain line and a fold: the detail is closed and not in the page", () => {
    strip({ ...ready, effective_verdict: "coincide", foundation: "weak" });
    const region = screen.getByRole("region", { name: "Your position against the answer" });
    expect(within(region).getByText("You matched, with weak support.")).toBeInTheDocument();
    const toggle = within(region).getByRole("button", { name: "See where" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    // Closed: neither the approach nor the raw contrast are there to read or tab into.
    expect(screen.getByText(ready.attempt)).not.toBeVisible();
    expect(screen.getByText(ready.contrast)).not.toBeVisible();
    expect(screen.queryByRole("button", { name: "Hide" })).toBeNull();
  });

  it("opens and closes with a native button whose aria-controls names the detail", () => {
    strip({ ...ready, effective_verdict: "coincide", foundation: "weak" });
    const toggle = screen.getByRole("button", { name: "See where" });
    expect(toggle.tagName).toBe("BUTTON");
    expect(toggle).toHaveAttribute("type", "button");
    fireEvent.click(toggle);
    const hide = screen.getByRole("button", { name: "Hide" });
    expect(hide).toHaveAttribute("aria-expanded", "true");
    const detail = document.getElementById(hide.getAttribute("aria-controls") as string) as HTMLElement;
    expect(detail).not.toBeNull();
    expect(detail).toBeVisible();
    expect(within(detail).getByText(ready.attempt)).toBeInTheDocument();
    expect(within(detail).getByText("Coincide: la cláusula quinta aplica.")).toBeInTheDocument();
    fireEvent.click(hide);
    expect(screen.getByRole("button", { name: "See where" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText(ready.attempt)).not.toBeVisible();
  });

  it("keeps the focus ring visible on the toggle", () => {
    strip(ready);
    expect(screen.getByRole("button", { name: "See where" }).className).toMatch(/focus-visible:ring-2/);
  });

  it("holds «Contestar aquí» and the «why» line inside the fold, and saves the answer", async () => {
    const onAnswer = vi.fn(async () => {});
    strip(
      {
        ...ready,
        id: "n1",
        effective_verdict: "coincide",
        foundation: "weak",
        foundation_question: "¿En qué precepto se apoya?",
      },
      { onAnswer },
    );
    expect(screen.queryByRole("button", { name: "Answer the question about your basis here" })).toBeNull();
    expect(screen.getByText(/The question below helps you review it/)).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "See where" }));
    expect(screen.getByText(/The question below helps you review it/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Answer the question about your basis here" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Your answer to this question" }), {
      target: { value: "Porque la cláusula lo exige." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    expect(onAnswer).toHaveBeenCalledWith("n1", "Porque la cláusula lo exige.");
    expect(await screen.findByText("Answer saved. Your mentor will see it in your review.")).toBeInTheDocument();
  });

  it("keeps what was typed when the fold is closed and opened again", () => {
    strip({ ...ready, id: "n1", foundation_question: "¿Por qué?" }, { onAnswer: vi.fn() });
    const toggle = () => screen.getByRole("button", { name: /See where|Hide/ });
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole("button", { name: "Answer the question about your basis here" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Your answer to this question" }), {
      target: { value: "Una respuesta a medias" },
    });
    fireEvent.click(toggle());
    fireEvent.click(toggle());
    expect(screen.getByRole("textbox", { name: "Your answer to this question" })).toHaveValue("Una respuesta a medias");
  });

  it("says the old «right for the wrong reason» sentence once, never beside the «why» line", () => {
    strip({
      ...ready,
      id: "n1",
      effective_verdict: "parcial",
      right_for_wrong_reason: true,
      foundation: "wrong",
      foundation_question: "¿Por qué?",
    });
    fireEvent.click(screen.getByRole("button", { name: "See where" }));
    expect(screen.getByText(/you rested it on something that doesn't support it/)).toBeInTheDocument();
    expect(screen.queryByText("Right for the wrong reason.")).toBeNull();
  });

  it("keeps the old sentence when there is no question for the «why» line to point at", () => {
    strip({ ...ready, effective_verdict: "parcial", right_for_wrong_reason: true, foundation: "wrong" });
    fireEvent.click(screen.getByRole("button", { name: "See where" }));
    expect(screen.getByText("Right for the wrong reason.")).toBeInTheDocument();
  });

  it("reserves the height of a line while waiting, so the contrast arriving moves nothing", () => {
    const { rerender } = strip({ ...ready, contrast: null, contrast_status: "pending" });
    const region = screen.getByRole("region", { name: "Your position against the answer" });
    const slot = region.querySelector("[data-slot='training-result-strip-line']") as HTMLElement;
    expect(screen.getByRole("status")).toHaveTextContent("LiTT is comparing your position with the answer…");
    const reserved = slot.className.match(/min-h-\S+/)?.[0];
    expect(reserved).toBeTruthy();
    rerender(<TrainingResultStripUI note={{ ...ready, effective_verdict: "coincide" }} text={stripText} />);
    const after = screen
      .getByRole("region", { name: "Your position against the answer" })
      .querySelector("[data-slot='training-result-strip-line']") as HTMLElement;
    expect(after.className).toContain(reserved);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("opens the detail of a failed contrast on request", () => {
    strip({ ...ready, contrast: null, contrast_status: "failed" });
    expect(screen.getByText("Your position couldn't be compared with the answer.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "See where" }));
    expect(screen.getByText("The contrast couldn't be generated")).toBeVisible();
  });

  it("is a line for a hint or a round turn too, and says when one was not delivered", () => {
    const { unmount } = strip({ attempt: "x", contrast: null, contrast_status: "skipped", mode: "hint", step: 2 });
    expect(screen.getAllByText("Hint 2 of 3")[0]).toBeVisible();
    unmount();
    strip({ attempt: "x", contrast: null, contrast_status: "pending", mode: "counterpart", step: 1 });
    expect(screen.getAllByText("Not delivered")[0]).toBeVisible();
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("«te faltó» and «qué hacer» in the strip", () => {
  const withSteps = {
    ...ready,
    effective_verdict: "coincide" as const,
    foundation: "weak" as const,
    missing: "cuántos meses pide el contrato.",
    next_step: "lee la cláusula quinta.",
  };

  it("level 1: both lines are in the strip, visible, with no click", () => {
    strip({ ...withSteps, level: 1 });
    const region = screen.getByRole("region", { name: "Your position against the answer" });
    expect(within(region).getByText("What you missed:")).toBeVisible();
    expect(within(region).getByText("cuántos meses pide el contrato.")).toBeVisible();
    expect(within(region).getByText("What to do:")).toBeVisible();
    expect(within(region).getByText("lee la cláusula quinta.")).toBeVisible();
    expect(screen.getByRole("button", { name: "See where" })).toHaveAttribute("aria-expanded", "false");
  });

  it("with no level known they are visible too (an older server)", () => {
    strip(withSteps);
    expect(screen.getByText("cuántos meses pide el contrato.")).toBeVisible();
  });

  it("level 2: the strip is the line alone; both lines are folded until the person opens it", () => {
    strip({ ...withSteps, level: 2 });
    expect(screen.getByText("You matched, with weak support.")).toBeVisible();
    expect(screen.getByText("cuántos meses pide el contrato.")).not.toBeVisible();
    expect(screen.getByText("lee la cláusula quinta.")).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "See where" }));
    expect(screen.getByText("cuántos meses pide el contrato.")).toBeVisible();
    expect(screen.getByText("What to do:")).toBeVisible();
    // Said once: never in the strip and in the fold.
    expect(screen.getAllByText("cuántos meses pide el contrato.")).toHaveLength(1);
  });

  it("the level prop wins over the note's", () => {
    strip({ ...withSteps, level: 1 }, { level: 2 });
    expect(screen.getByText("lee la cláusula quinta.")).not.toBeVisible();
  });

  it("draws only the line a note has", () => {
    strip({ ...withSteps, next_step: null });
    expect(screen.getByText("What you missed:")).toBeVisible();
    expect(screen.queryByText("What to do:")).toBeNull();
  });

  it("an older note, without the fields, reads exactly as today", () => {
    strip({ ...ready, effective_verdict: "coincide", foundation: "weak" });
    expect(screen.queryByText("What you missed:")).toBeNull();
    expect(screen.queryByText("What to do:")).toBeNull();
  });

  it("says nothing of them while the contrast is pending or failed", () => {
    const { unmount } = strip({ ...withSteps, contrast: null, contrast_status: "pending" });
    expect(screen.queryByText("What you missed:")).toBeNull();
    unmount();
    strip({ ...withSteps, contrast: null, contrast_status: "failed" });
    expect(screen.queryByText("What you missed:")).toBeNull();
  });
});

describe("trainingStripLine", () => {
  it.each([
    [{ effective_verdict: "coincide", foundation: "solid" }, "You matched, with solid support."],
    [{ effective_verdict: "coincide", foundation: "weak" }, "You matched, with weak support."],
    [{ effective_verdict: "coincide", foundation: "wrong" }, "You matched, but on something that doesn't support it."],
    [{ effective_verdict: "coincide" }, "You matched."],
    [{ effective_verdict: "parcial" }, "You matched in part."],
    [{ effective_verdict: "parcial", right_for_wrong_reason: true }, "You matched in the conclusion, not in the support."],
    [{ effective_verdict: "no_coincide" }, "You didn't match this time."],
    [{}, "LiTT compared your position with the answer."],
  ] as const)("%j → %s", (fields, line) => {
    expect(trainingStripLine({ ...ready, ...fields }, stripText).text).toBe(line);
  });
});

describe("the close of a round with the counterparty's lawyer", () => {
  const closing = { attempt: "x", contrast: "Sostuviste dos objeciones.", mode: "counterpart_close" as const, step: 2 as const };

  it("says «How the round went», not «compared your position with the answer»", () => {
    strip({ ...closing, contrast_status: "ready" });
    expect(screen.getAllByText("How the round went")[0]).toBeVisible();
    expect(screen.queryByText("LiTT compared your position with the answer.")).toBeNull();
  });

  it("says it is working on the round, and when it could not tell", () => {
    const { unmount } = strip({ ...closing, contrast: null, contrast_status: "pending", created_at: new Date().toISOString() });
    expect(screen.getByRole("status")).toHaveTextContent("LiTT is looking at how the round went…");
    unmount();
    strip({ ...closing, contrast: null, contrast_status: "failed" });
    expect(screen.getByText("Couldn't tell how the round went.")).toBeVisible();
  });
});
