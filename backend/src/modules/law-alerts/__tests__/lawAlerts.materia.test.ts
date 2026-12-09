import { describe, expect, it } from "vitest";
import { materiaFromCoverage, normalizeMateria } from "../lawAlerts.materia";

// Synthetic coverage answers. The real shape has not been checked against the
// live service, so the reader is lenient about where the list sits and strict
// about what counts as a materia.

const WORK = "/akn/mx/act/ley/2020-01-01/lej";

describe("materia of a law from the coverage list", () => {
  it("reads the entry that is exactly the law", () => {
    const payload = { laws: [{ work: "/akn/otra", materia: "penal" }, { work: WORK, materia: "fiscal" }] };
    expect(materiaFromCoverage(payload, WORK)).toBe("fiscal");
  });
  it.each([["laws"], ["items"], ["results"], ["coverage"], ["data"]])("finds the list under %s, or at the top", (key) => {
    expect(materiaFromCoverage({ [key]: [{ work: WORK, materia: "laboral" }] }, WORK)).toBe("laboral");
    expect(materiaFromCoverage([{ work: WORK, materia: "laboral" }], WORK)).toBe("laboral");
  });
  it("accepts accents and case; refuses anything outside the eleven", () => {
    expect(normalizeMateria("Educación")).toBe("educacion");
    expect(normalizeMateria(" SALUD ")).toBe("salud");
    for (const bad of ["agrario", "", 5, null, "fiscal y civil"]) expect(normalizeMateria(bad)).toBeNull();
  });
  it("is no tag when the law is not there, has no materia, or the answer is not a list", () => {
    expect(materiaFromCoverage({ laws: [{ work: "/otra", materia: "civil" }] }, WORK)).toBeNull();
    expect(materiaFromCoverage({ laws: [{ work: WORK }] }, WORK)).toBeNull();
    expect(materiaFromCoverage({ laws: [{ work: WORK, materia: "marciana" }] }, WORK)).toBeNull();
    expect(materiaFromCoverage("x", WORK)).toBeNull();
    expect(materiaFromCoverage(null, WORK)).toBeNull();
    expect(materiaFromCoverage({ laws: "x" }, WORK)).toBeNull();
  });
});
