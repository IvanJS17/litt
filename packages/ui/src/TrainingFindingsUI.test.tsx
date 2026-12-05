import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TrainingFinding } from "@mike/client";
import { TrainingFindingsUI, type TrainingFindingDecisions } from "./TrainingFindingsUI";
import { findingsLabels } from "./trainingTestText";

const FINDINGS: TrainingFinding[] = [
  { where: "Certificate 3 · RFC", finding: "It reads RUTM850412HK3; the register reads RUTM850421HK3.", source: "Share register, row 7" },
  { where: "Certificates 1 to 4", finding: "It reads “Clásula”; it should read “Cláusula”.", source: "Bylaws, article eight" },
  { where: "Certificate 4 · Series", finding: "Series B is not in article six.", source: "Bylaws, article six" },
];

function card(props: Partial<React.ComponentProps<typeof TrainingFindingsUI>> = {}) {
  const onDecide = vi.fn();
  const view = render(
    <TrainingFindingsUI
      state="ready"
      findings={FINDINGS}
      decisions={new Map()}
      persisted
      labels={findingsLabels}
      onDecide={onDecide}
      {...props}
    />,
  );
  return { onDecide, ...view };
}

const group = (n: number) => screen.getByRole("group", { name: `Your review of finding ${n}` });
const button = (n: number, name: string) => within(group(n)).getByRole("button", { name });

describe("TrainingFindingsUI", () => {
  it("while the findings arrive says so and shows no finding and no button", () => {
    card({ state: "preparing", findings: [] });
    expect(screen.getByRole("status")).toHaveTextContent("LiTT is preparing the findings…");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("when the block could not be read says LiTT could not prepare the list, and shows nothing else", () => {
    const { container } = card({ state: "unparsed", findings: [] });
    expect(screen.getByRole("status")).toHaveTextContent("LiTT couldn't prepare the list of findings.");
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.textContent).not.toContain("litt-findings");
    expect(container.textContent).not.toContain("{");
  });

  it("lists each finding with where, what and the source, and the three decisions", () => {
    card();
    expect(screen.getByRole("heading", { name: "LiTT's findings" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("Certificate 3 · RFC")).toBeInTheDocument();
    expect(screen.getByText(/It reads RUTM850412HK3/)).toBeInTheDocument();
    expect(screen.getByText("Source: Share register, row 7")).toBeInTheDocument();
    for (const n of [1, 2, 3]) {
      for (const name of ["Correct", "Not an error", "Other"]) {
        expect(button(n, name)).toHaveAttribute("type", "button");
        expect(button(n, name)).toHaveAttribute("aria-pressed", "false");
      }
    }
    expect(screen.getByText("AI makes mistakes too.", { exact: false })).toBeInTheDocument();
  });

  it("shows text of the model as text, never as markup", () => {
    card({ findings: [{ where: "<b>x</b>", finding: "<img src=x onerror=alert(1)> **no**", source: "[s](http://x)" }] });
    expect(screen.getByText("<b>x</b>")).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
  });

  it("deciding calls onDecide with the ordinal and no note", async () => {
    const { onDecide } = card();
    await userEvent.click(button(2, "Correct"));
    expect(onDecide).toHaveBeenCalledWith(2, { decision: "correct", note: null });
    await userEvent.click(button(3, "Not an error"));
    expect(onDecide).toHaveBeenLastCalledWith(3, { decision: "not_error", note: null });
  });

  it("marks the chosen decision with aria-pressed, from what the host says is decided", () => {
    const decisions: TrainingFindingDecisions = new Map([[2, { decision: "not_error", note: null }]]);
    card({ decisions });
    expect(button(2, "Not an error")).toHaveAttribute("aria-pressed", "true");
    expect(button(2, "Correct")).toHaveAttribute("aria-pressed", "false");
    expect(button(1, "Correct")).toHaveAttribute("aria-pressed", "false");
  });

  describe("the mentor's verdict", () => {
    const agreed: TrainingFindingDecisions = new Map([
      [2, { decision: "not_error", note: "Es el formato", mentor: { verdict: "agree", note: null } }],
    ]);
    const wasError: TrainingFindingDecisions = new Map([
      [3, { decision: "not_error", note: null, mentor: { verdict: "disagree", note: "Pide la fecha correcta al notario." } }],
    ]);

    it("says «rightly dismissed» under the finding, and shows no verdict where there is none", () => {
      card({ decisions: agreed });
      const item = document.querySelector('[data-finding="2"]') as HTMLElement;
      expect(within(item).getByText("Your mentor: rightly dismissed.")).toBeInTheDocument();
      expect(document.querySelector('[data-finding="1"]')!.textContent).not.toContain("Your mentor:");
    });

    it("says «it was an error» with the mentor's note, which the pupil cannot edit", () => {
      card({ decisions: wasError });
      const item = document.querySelector('[data-finding="3"]') as HTMLElement;
      expect(within(item).getByText("Your mentor: it was an error.")).toBeInTheDocument();
      expect(within(item).getByText("Pide la fecha correcta al notario.")).toBeInTheDocument();
      expect(within(item).getByText(/Your mentor's note/)).toBeInTheDocument();
      expect(within(item).queryByRole("button", { name: /note/i })).toBeNull();
    });

    it("closes the decision on that finding: its buttons are disabled and a click sends nothing", async () => {
      const { onDecide } = card({ decisions: wasError });
      for (const name of ["Correct", "Not an error", "Other"]) expect(button(3, name)).toBeDisabled();
      await userEvent.click(button(3, "Correct"));
      expect(onDecide).not.toHaveBeenCalled();
      expect(button(1, "Correct")).toBeEnabled();
    });

    it("announces the verdict as part of the finding, not only by colour", () => {
      card({ decisions: wasError });
      const item = document.querySelector('[data-finding="3"]') as HTMLElement;
      expect(item.querySelector("[data-mentor-verdict='disagree']")).not.toBeNull();
    });
  });

  it("choosing the one already chosen does not send it again", async () => {
    const { onDecide } = card({ decisions: new Map([[1, { decision: "correct", note: null }]]) });
    await userEvent.click(button(1, "Correct"));
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("«Other» saves the decision and opens the note at once, with the focus in it", async () => {
    const { onDecide, rerender } = card();
    await userEvent.click(button(3, "Other"));
    expect(onDecide).toHaveBeenCalledWith(3, { decision: "other", note: null });
    // The host answers with the decision it kept.
    rerender(
      <TrainingFindingsUI
        state="ready"
        findings={FINDINGS}
        decisions={new Map([[3, { decision: "other", note: null }]])}
        persisted
        labels={findingsLabels}
        onDecide={onDecide}
      />,
    );
    const note = screen.getByRole("textbox", { name: "Your note" });
    expect(note).toHaveFocus();
    expect(note).toHaveAttribute("placeholder", "Optional. What you saw in the document.");
    expect(note).toHaveAttribute("maxlength", "500");
  });

  it("saves the note with the decision, and keeps it shown with a way to edit it", async () => {
    const { onDecide, rerender } = card({ decisions: new Map([[3, { decision: "other", note: null }]]) });
    await userEvent.click(screen.getAllByRole("button", { name: "Add a note" })[0]);
    await userEvent.type(screen.getByRole("textbox", { name: "Your note" }), "  Series B is for the variable capital  ");
    await userEvent.click(screen.getByRole("button", { name: "Save note" }));
    expect(onDecide).toHaveBeenCalledWith(3, { decision: "other", note: "Series B is for the variable capital" });
    expect(screen.queryByRole("textbox")).toBeNull();
    rerender(
      <TrainingFindingsUI
        state="ready"
        findings={FINDINGS}
        decisions={new Map([[3, { decision: "other", note: "Series B is for the variable capital" }]])}
        persisted
        labels={findingsLabels}
        onDecide={onDecide}
      />,
    );
    expect(screen.getByText("Series B is for the variable capital")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit note" })).toBeInTheDocument();
  });

  it("changing the decision keeps the note the person wrote", async () => {
    const { onDecide } = card({ decisions: new Map([[1, { decision: "other", note: "Mi nota" }]]) });
    await userEvent.click(button(1, "Correct"));
    expect(onDecide).toHaveBeenCalledWith(1, { decision: "correct", note: "Mi nota" });
  });

  it("offers a note only once there is a decision", () => {
    card({ decisions: new Map([[2, { decision: "correct", note: null }]]) });
    expect(screen.getAllByRole("button", { name: "Add a note" })).toHaveLength(1);
  });

  it("Cancel and Escape close the note without saving, and the focus returns to the decision", async () => {
    const { onDecide } = card({ decisions: new Map([[2, { decision: "correct", note: null }]]) });
    await userEvent.click(screen.getByRole("button", { name: "Add a note" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Your note" }), "algo");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onDecide).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Add a note" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(button(2, "Correct")).toHaveFocus();
  });

  it("the progress is a polite live region that follows the decisions", () => {
    const { rerender, onDecide } = card({ decisions: new Map([[1, { decision: "correct", note: null }]]) });
    const progress = screen.getByText("Reviewed 1 of 3");
    expect(progress.closest("[role=status]")).toHaveAttribute("aria-live", "polite");
    rerender(
      <TrainingFindingsUI
        state="ready"
        findings={FINDINGS}
        decisions={new Map([[1, { decision: "correct", note: null }], [2, { decision: "other", note: null }]])}
        persisted
        labels={findingsLabels}
        onDecide={onDecide}
      />,
    );
    expect(screen.getByText("Reviewed 2 of 3")).toBeInTheDocument();
  });

  it("until everything is reviewed says the chat can go on; at the end, a closing line with the counts", () => {
    const { rerender, onDecide } = card({ decisions: new Map([[1, { decision: "correct", note: null }]]) });
    expect(screen.getByText(/You can keep using the chat\./)).toBeInTheDocument();
    expect(screen.queryByText("Done.")).toBeNull();
    rerender(
      <TrainingFindingsUI
        state="ready"
        findings={FINDINGS}
        decisions={
          new Map([
            [1, { decision: "correct", note: null }],
            [2, { decision: "not_error", note: null }],
            [3, { decision: "other", note: null }],
          ])
        }
        persisted
        labels={findingsLabels}
        onDecide={onDecide}
      />,
    );
    const done = screen.getByText("Done.").closest("[role=status]");
    expect(done).toHaveTextContent("You confirmed 1, dismissed 1 and marked 1 as “Other”. Your mentor will see your decisions in your review.");
    expect(screen.queryByText(/You can keep using the chat\./)).toBeNull();
  });

  it("says the seal does not change and who sees the decisions", () => {
    card();
    expect(screen.getByText("Anything you draft from this stays sealed until your mentor approves it.")).toBeInTheDocument();
    expect(screen.getByText("Only you and your mentor")).toBeInTheDocument();
  });

  it("in a chat kept on the device says the decisions are not saved, and the closing line does not promise the mentor will see them", () => {
    card({
      persisted: false,
      decisions: new Map(FINDINGS.map((_, i) => [i + 1, { decision: "correct" as const, note: null }])),
    });
    expect(screen.getByText(/This chat lives only on this device/)).toBeInTheDocument();
    expect(screen.getByText("Done.").closest("[role=status]")).toHaveTextContent("These decisions were not saved.");
    expect(screen.queryByText("Only you and your mentor")).toBeNull();
    expect(screen.queryByText(/Your mentor will see/)).toBeNull();
  });

  describe("keyboard", () => {
    it("Tab reaches each button; Enter and Space decide", async () => {
      const { onDecide } = card();
      await userEvent.tab();
      expect(button(1, "Correct")).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      expect(onDecide).toHaveBeenCalledWith(1, { decision: "correct", note: null });
      await userEvent.tab();
      await userEvent.keyboard(" ");
      expect(onDecide).toHaveBeenLastCalledWith(1, { decision: "not_error", note: null });
    });

    it("the arrows move among the three decisions of a finding and wrap", async () => {
      card();
      button(1, "Correct").focus();
      await userEvent.keyboard("{ArrowRight}");
      expect(button(1, "Not an error")).toHaveFocus();
      await userEvent.keyboard("{ArrowRight}");
      expect(button(1, "Other")).toHaveFocus();
      await userEvent.keyboard("{ArrowRight}");
      expect(button(1, "Correct")).toHaveFocus();
      await userEvent.keyboard("{ArrowLeft}");
      expect(button(1, "Other")).toHaveFocus();
    });

    it("the arrows only move the focus; they decide nothing", async () => {
      const { onDecide } = card();
      button(1, "Correct").focus();
      await userEvent.keyboard("{ArrowRight}{ArrowRight}");
      expect(onDecide).not.toHaveBeenCalled();
    });

    it("every control has a visible focus ring", () => {
      card({ decisions: new Map([[1, { decision: "correct", note: null }]]) });
      for (const control of screen.getAllByRole("button")) expect(control.className).toMatch(/focus-visible:ring/);
    });
  });

  it("lets a host shorten nothing: a long finding wraps instead of being cut", () => {
    card({ findings: [{ where: "w".repeat(300), finding: "f".repeat(1000), source: "s".repeat(200) }] });
    const text = screen.getByText("f".repeat(1000));
    expect(text.className).toMatch(/break-words/);
    expect(text.className).not.toMatch(/truncate/);
  });

  it("is a labelled region", () => {
    card();
    fireEvent.focus(document.body);
    expect(screen.getByRole("region", { name: "LiTT's findings" })).toBeInTheDocument();
  });
});
