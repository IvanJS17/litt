import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TrainingKindSignals } from "@mike/client";
import { TrainingKindLineUI } from "./TrainingKindLineUI";
import { kindLineText } from "./trainingTestText";
import { trainingKindLineText } from "./trainingText";
import { fakeTranslate } from "./trainingTestText";

const SIGNALS: TrainingKindSignals = {
  files: 3,
  verbs: ["revisa"],
  objects: ["rfc", "transcripcion", "errata", "folio", "fechas"],
  judgment: [],
};

const line = (props: Partial<React.ComponentProps<typeof TrainingKindLineUI>> = {}) =>
  render(
    <TrainingKindLineUI
      kind="verification"
      signals={SIGNALS}
      text={kindLineText}
      onSwitch={vi.fn()}
      {...props}
    />,
  );

describe("TrainingKindLineUI", () => {
  it("says a review task has no position and why, naming at most four signal words", () => {
    line();
    expect(screen.getByRole("status")).toHaveTextContent("Review task: no position needed");
    expect(screen.getByRole("status")).toHaveTextContent(
      "LiTT suggests it because of 3 documents and “revisa”, “rfc”, “transcripcion”, “errata”.",
    );
    expect(screen.getByRole("status")).not.toHaveTextContent("folio");
  });

  it("names the signal words as the person wrote them, with accents", () => {
    line({
      message: "Revisa la transcripción del RFC",
      signals: { files: 0, verbs: ["revisa"], objects: ["rfc", "transcripcion"], judgment: [] },
    });
    expect(screen.getByRole("status")).toHaveTextContent("“revisa”, “rfc”, “transcripción”");
    expect(screen.getByRole("status")).not.toHaveTextContent("transcripcion");
  });

  it("switches to criterion with one button that names what it switches to", () => {
    const onSwitch = vi.fn();
    line({ onSwitch });
    const button = screen.getByRole("button", { name: "It's a judgment question" });
    expect(button).toHaveAttribute("type", "button");
    fireEvent.click(button);
    expect(onSwitch).toHaveBeenCalledWith("criterion");
  });

  it("on a criterion line says the position will be asked and offers the review task", () => {
    const onSwitch = vi.fn();
    line({ kind: "criterion", onSwitch });
    expect(screen.getByRole("status")).toHaveTextContent("Judgment question: LiTT will ask for your position");
    expect(screen.getByRole("status")).not.toHaveTextContent("LiTT suggests");
    fireEvent.click(screen.getByRole("button", { name: "It's a review task" }));
    expect(onSwitch).toHaveBeenCalledWith("verification");
  });

  it("names no reason when the rule saw nothing, and can be disabled", () => {
    line({ signals: { files: 0, verbs: [], objects: [], judgment: [] }, disabled: true });
    expect(screen.getByRole("status")).not.toHaveTextContent("suggests");
    expect(screen.getByRole("button", { name: "It's a judgment question" })).toBeDisabled();
  });

  it("counts one document in the singular and joins words without documents", () => {
    const text = trainingKindLineText(fakeTranslate);
    expect(text.reviewWhy({ files: 1, verbs: ["revisa"], objects: [], judgment: [] })).toBe(
      "LiTT suggests it because of 1 document and “revisa”.",
    );
    expect(text.reviewWhy({ files: 0, verbs: ["revisa"], objects: ["rfc"], judgment: [] })).toBe(
      "LiTT suggests it because of “revisa”, “rfc”.",
    );
    expect(text.reviewWhy({ files: 2, verbs: [], objects: [], judgment: [] })).toBe(
      "LiTT suggests it because of 2 documents.",
    );
  });

  // The tabular review's chat (docs/training.md, "Tabular review").
  describe("on the tabular chat", () => {
    const NONE: TrainingKindSignals = { files: 3, verbs: [], objects: [], judgment: [] };

    it("a consultation says no position is needed, says why, and offers the judgment question", () => {
      const onSwitch = vi.fn();
      line({ kind: "consultation", signals: NONE, onSwitch });
      const status = screen.getByRole("status");
      expect(status).toHaveAttribute("data-training-kind", "consultation");
      expect(status).toHaveTextContent("Consultation: no position needed");
      expect(status).toHaveTextContent("It asks about the table, not for your judgment.");
      fireEvent.click(screen.getByRole("button", { name: "It's a judgment question" }));
      expect(onSwitch).toHaveBeenCalledWith("criterion");
    });

    it("a judgment question says which words made it one and offers the consultation", () => {
      const onSwitch = vi.fn();
      line({
        kind: "criterion",
        alternative: "consultation",
        message: "¿Es riesgoso el plazo?",
        signals: { files: 0, verbs: [], objects: [], judgment: ["riesgoso"] },
        onSwitch,
      });
      const status = screen.getByRole("status");
      expect(status).toHaveTextContent("Judgment question: LiTT will ask for your position");
      expect(status).toHaveTextContent("LiTT suggests it because of “riesgoso”.");
      fireEvent.click(screen.getByRole("button", { name: "It's a consultation" }));
      expect(onSwitch).toHaveBeenCalledWith("consultation");
    });

    it("a judgment question the mentor does not let skip has no button, and still says why", () => {
      line({
        kind: "criterion",
        alternative: null,
        signals: { files: 0, verbs: [], objects: [], judgment: ["conviene"] },
      });
      expect(screen.getByRole("status")).toHaveTextContent("because of “conviene”");
      expect(screen.queryByRole("button")).toBeNull();
    });
  });
});

describe("TrainingKindLineUI at level 2, after the chat's first position", () => {
  const SIGNALS_J: TrainingKindSignals = { files: 0, verbs: [], objects: [], judgment: [] };

  it("is one line: LiTT answers right away, with the way to state a position and the way to a review task", () => {
    const onOptIn = vi.fn();
    const onSwitch = vi.fn();
    line({ kind: "criterion", signals: SIGNALS_J, direct: { optIn: "State my position anyway", onOptIn }, onSwitch });
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Judgment question: at level 2 LiTT answers right away");
    // Never the line that says LiTT will ask for the position.
    expect(status).not.toHaveTextContent("LiTT will ask for your position");
    fireEvent.click(screen.getByRole("button", { name: "State my position anyway" }));
    expect(onOptIn).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "It's a review task" }));
    expect(onSwitch).toHaveBeenCalledWith("verification");
  });

  it("does not touch a review line", () => {
    line({ kind: "verification", direct: { optIn: "State my position anyway", onOptIn: vi.fn() } });
    expect(screen.getByRole("status")).toHaveTextContent("Review task: no position needed");
    expect(screen.queryByRole("button", { name: "State my position anyway" })).toBeNull();
  });
});
