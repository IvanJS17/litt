import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LEGAL_VERSION } from "./version";

const read = (file: string) => readFileSync(path.join(process.cwd(), "src/content/legal", file), "utf8");

describe("LEGAL_VERSION", () => {
    it("is the same in the backend and the frontend (raise both together)", () => {
        const backend = readFileSync(
            path.join(process.cwd(), "../backend/src/lib/legalVersion.ts"),
            "utf8",
        ).match(/export const LEGAL_VERSION = "([^"]+)";/);
        expect(backend?.[1]).toBe(LEGAL_VERSION);
        expect(LEGAL_VERSION).toBe("2026-12-25");
    });

    it("both texts carry the date of the version as their last update and entry into force", () => {
        for (const file of ["terminos-y-condiciones.md", "aviso-de-privacidad.md"]) {
            const markdown = read(file);
            expect(markdown).toContain("**Última actualización:** 25 de diciembre de 2026");
            expect(markdown).toContain("**Entrada en vigor:** 25 de diciembre de 2026");
        }
    });

    it("the texts carry Donna and ContextLex MX, on in every project, with no waiting period", () => {
        const terms = read("terminos-y-condiciones.md");
        const privacy = read("aviso-de-privacidad.md");
        expect(terms).toContain("15. **Donna en las solicitudes.**");
        expect(terms).toContain("16. **ContextLex MX.**");
        expect(privacy).toContain("**Clasificación de solicitudes con TypeSafe.**");
        expect(privacy).toContain("**ContextLex MX.**");
        for (const markdown of [terms, privacy, read("avisoSimplificado.ts")]) {
            expect(markdown).not.toMatch(/6 de diciembre|desmarcad[ao]s? en los (asuntos|proyectos)|NOTA/);
        }
        expect(read("avisoSimplificado.ts")).toContain("En los proyectos con Donna activada");
    });

    it("the texts name Sentry as the error-monitoring processor, and no longer promise no telemetry", () => {
        const terms = read("terminos-y-condiciones.md");
        const privacy = read("aviso-de-privacidad.md");
        expect(privacy).toContain("| Functional Software, Inc. (Sentry) |");
        expect(privacy).toContain("**Monitoreo de errores con Sentry.**");
        // The text is wrapped at about 100 columns: compare it as running prose.
        expect(terms.replace(/\s+/g, " ")).toContain("Esa lista incluye también a Sentry");
        for (const markdown of [terms, privacy]) {
            expect(markdown).not.toMatch(/Sin telemetría de terceros|flujos de trabajo/);
        }
    });
});
