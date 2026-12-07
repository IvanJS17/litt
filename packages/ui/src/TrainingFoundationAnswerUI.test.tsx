import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TrainingFoundationAnswerUI } from "./TrainingFoundationAnswerUI";
import { answerText } from "./trainingTestText";

const ANSWER = "Porque el artículo 47 exige aviso previo.";

const draw = (more: Partial<React.ComponentProps<typeof TrainingFoundationAnswerUI>> = {}) => {
  const onAnswer = vi.fn(async () => {});
  render(
    <TrainingFoundationAnswerUI
      noteId="note-1"
      saved={null}
      text={answerText}
      onAnswer={onAnswer}
      {...more}
    />,
  );
  return onAnswer;
};
const open = () => fireEvent.click(screen.getByRole("button", { name: "Answer the question about your basis here" }));
const box = () => screen.getByRole("textbox", { name: "Your answer to this question" });

describe("TrainingFoundationAnswerUI", () => {
  it("is closed at first: one button, no field", () => {
    draw();
    expect(screen.getByRole("button", { name: "Answer the question about your basis here" })).toHaveAttribute("type", "button");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("opens a field under the question, with its label and help, and puts the focus in it", () => {
    draw();
    open();
    expect(box()).toHaveFocus();
    expect(screen.getByText("A few lines are enough.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save answer" })).toHaveAttribute("type", "button");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("asks for nothing but the answer: no approach field, no mark", () => {
    draw();
    open();
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("Escape and Cancel close it without saving, and give the focus back", () => {
    const onAnswer = draw();
    open();
    fireEvent.change(box(), { target: { value: ANSWER } });
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Answer the question about your basis here" })).toHaveFocus();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("Escape closes it from the Save and Cancel buttons too, without saving", () => {
    const onAnswer = draw();
    for (const name of ["Save answer", "Cancel"]) {
      open();
      screen.getByRole("button", { name }).focus();
      fireEvent.keyDown(screen.getByRole("button", { name }), { key: "Escape" });
      expect(screen.queryByRole("textbox")).toBeNull();
    }
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("says in line, never silently, that an empty answer can't be saved", () => {
    const onAnswer = draw();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Write your answer to save it, or press Cancel.");
    expect(box()).toHaveAttribute("aria-invalid", "true");
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.change(box(), { target: { value: "algo" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says in line how short a too-short answer is", () => {
    const onAnswer = draw();
    open();
    fireEvent.change(box(), { target: { value: "  corta " } });
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Write at least 10 characters");
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("saves the trimmed answer for its note, then says who will read it, with the answer quoted and Edit", async () => {
    const onAnswer = draw();
    open();
    fireEvent.change(box(), { target: { value: `  ${ANSWER}  ` } });
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    expect(onAnswer).toHaveBeenCalledWith("note-1", ANSWER);
    expect(await screen.findByText("Answer saved. Your mentor will see it in your review.")).toBeInTheDocument();
    expect(screen.getByText(ANSWER)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Edit your answer to the question about your basis" })).toBeInTheDocument();
  });

  it("disables saving while it saves, so a double click saves once", async () => {
    let finish: () => void = () => {};
    const onAnswer = draw({ onAnswer: vi.fn(() => new Promise<void>((resolve) => (finish = resolve))) });
    void onAnswer;
    open();
    fireEvent.change(box(), { target: { value: ANSWER } });
    const save = screen.getByRole("button", { name: "Save answer" });
    fireEvent.click(save);
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    finish();
    await screen.findByText(/Answer saved/);
  });

  it("keeps the field and what was written when saving fails (the host says why)", async () => {
    draw({ onAnswer: vi.fn(async () => { throw new Error("boom"); }) });
    open();
    fireEvent.change(box(), { target: { value: ANSWER } });
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save answer" })).toBeEnabled());
    expect(box()).toHaveValue(ANSWER);
    expect(screen.queryByText(/Answer saved/)).toBeNull();
  });

  it("shows an answer saved before, and edits it starting from the saved text", async () => {
    const onAnswer = draw({ saved: ANSWER });
    expect(screen.getByText("Answer saved. Your mentor will see it in your review.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Answer the question about your basis here" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit your answer to the question about your basis" }));
    expect(box()).toHaveValue(ANSWER);
    fireEvent.change(box(), { target: { value: `${ANSWER} Y además la jurisprudencia.` } });
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith("note-1", `${ANSWER} Y además la jurisprudencia.`));
    expect(await screen.findByText(`${ANSWER} Y además la jurisprudencia.`)).toBeInTheDocument();
  });

  it("only shows the saved answer to a reader who can't answer (no button, no Edit)", () => {
    draw({ saved: ANSWER, onAnswer: undefined });
    expect(screen.getByText(ANSWER)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("draws nothing to a reader who can't answer when there is no answer", () => {
    const { container } = render(
      <TrainingFoundationAnswerUI noteId="n" saved={null} text={answerText} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  // Audit F5: at 390 px the box opened below the offer and the composer, and
  // «Guardar respuesta» was out of sight until the person scrolled.
  it("brings the whole box, with its save button, into view when it opens", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    draw();
    open();
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" }));
    const target = scrollIntoView.mock.instances[0] as HTMLElement;
    expect(target.contains(screen.getByRole("button", { name: "Save answer" }))).toBe(true);
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  // The thread pads its bottom with the height of the composer floating over it: the box
  // must clear that padding, not just the edge of the scroller (the first fix did not).
  it("scrolls the thread so the box clears the padding the floating composer leaves", async () => {
    const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 300, width: 300, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.hasAttribute("data-clear-of-composer")) return rect(450, 650);
      if (this.hasAttribute("data-thread")) return rect(0, 800);
      return original.call(this);
    };
    Element.prototype.scrollIntoView = vi.fn();
    render(
      <div data-thread style={{ overflowY: "auto", paddingBottom: "300px" }}>
        <TrainingFoundationAnswerUI noteId="note-1" saved={null} text={answerText} onAnswer={vi.fn(async () => {})} />
      </div>,
    );
    const thread = document.querySelector("[data-thread]") as HTMLElement;
    let top = 100;
    Object.defineProperty(thread, "scrollTop", { get: () => top, set: (value: number) => (top = value) });
    open();
    // The visible area ends at 800 - 300 = 500; the box ends at 650: it must scroll at least 150 px.
    await waitFor(() => expect(top).toBeGreaterThanOrEqual(250));
    HTMLElement.prototype.getBoundingClientRect = original;
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });
});
