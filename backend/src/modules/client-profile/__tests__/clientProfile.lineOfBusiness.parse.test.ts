import { describe, expect, it } from "vitest";
import { GIRO_MAX, hasLawAlertProfile, MATERIAS, parseLineOfBusiness } from "../client-profile.lineOfBusiness";

// What the lawyer may write in the ficha's «Giro y materias» block, before any
// database: one short text and ticks from a closed list.
describe("parseLineOfBusiness", () => {
  it("takes the giro trimmed and the materias in the order of the closed list, once each", () => {
    const parsed = parseLineOfBusiness({ giro: "  distribución de herramienta  ", materias: ["fiscal", "mercantil", "fiscal"] });
    expect(parsed).toEqual({ ok: true, value: { giro: "distribución de herramienta", materias: ["mercantil", "fiscal"] } });
  });

  it("lists exactly the eleven materias of ContextLex MX", () => {
    expect(MATERIAS).toEqual([
      "penal", "civil", "mercantil", "fiscal", "laboral", "administrativo",
      "electoral", "constitucional", "ambiental", "salud", "educacion",
    ]);
  });

  it("refuses a materia that is not in the list", () => {
    expect(parseLineOfBusiness({ giro: "x", materias: ["fiscal", "agrario"] })).toMatchObject({ ok: false, code: "invalid_line_of_business" });
    expect(parseLineOfBusiness({ giro: "x", materias: ["educación"] })).toMatchObject({ ok: false });
    expect(parseLineOfBusiness({ giro: "x", materias: "fiscal" })).toMatchObject({ ok: false });
    expect(parseLineOfBusiness({ giro: "x", materias: [1] })).toMatchObject({ ok: false });
  });

  it("bounds the giro at 120 characters (code points)", () => {
    expect(parseLineOfBusiness({ giro: "a".repeat(GIRO_MAX), materias: [] })).toMatchObject({ ok: true });
    expect(parseLineOfBusiness({ giro: "a".repeat(GIRO_MAX + 1), materias: [] })).toMatchObject({ ok: false, code: "invalid_line_of_business" });
    expect(parseLineOfBusiness({ giro: "😀".repeat(GIRO_MAX), materias: [] })).toMatchObject({ ok: true });
    expect(parseLineOfBusiness({ giro: 12, materias: [] })).toMatchObject({ ok: false });
  });

  it("takes an empty giro as nothing captured, and refuses a body that is not an object or has other keys", () => {
    expect(parseLineOfBusiness({ giro: "   ", materias: ["civil"] })).toEqual({ ok: true, value: { giro: null, materias: ["civil"] } });
    expect(parseLineOfBusiness(null)).toMatchObject({ ok: false });
    expect(parseLineOfBusiness([])).toMatchObject({ ok: false });
    expect(parseLineOfBusiness({ giro: "x", materias: [], captured_by: "someone" })).toMatchObject({ ok: false });
  });

  it("is ready for the radar only with a giro and at least one materia", () => {
    expect(hasLawAlertProfile({ giro: "x", materias: ["civil"] })).toBe(true);
    expect(hasLawAlertProfile({ giro: null, materias: ["civil"] })).toBe(false);
    expect(hasLawAlertProfile({ giro: "x", materias: [] })).toBe(false);
  });
});
