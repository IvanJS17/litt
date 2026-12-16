import { beforeAll, describe, expect, it } from "vitest";
import { createTranslator } from "use-intl";
import { loadMessages } from "@litt/i18n";
import {
    quickActionNameLabel,
    skillJurisdictionsLabel,
    skillPracticeLabel,
    skillTitleLabel,
    type SkillDisplayTranslate,
} from "./skillDisplay";

let t: SkillDisplayTranslate;
beforeAll(async () => {
    const translate = createTranslator({ locale: "es-MX", messages: await loadMessages("es-MX") });
    t = (key) => translate(key as never);
});

describe("skill display names (es-MX)", () => {
    it("translates starter skills and catalog values, and leaves anything else as saved", () => {
        expect(quickActionNameLabel({ name: "Proofread", skill: { title: "Proofread" } }, t)).toBe(
            "Revisar redacción",
        );
        expect(skillTitleLabel("Draft from Template", "draft-from-template", t)).toBe(
            "Redactar desde plantilla",
        );
        expect(skillPracticeLabel("Litigation", t)).toBe("Litigio");
        expect(skillJurisdictionsLabel(["United States", "Atlantis"], t)).toBe(
            "Estados Unidos, Atlantis",
        );
        // User-created skills, renamed actions and unknown values pass through.
        expect(skillTitleLabel("Proofread", null, t)).toBe("Proofread");
        expect(quickActionNameLabel({ name: "My proofread", skill: { title: "Proofread" } }, t)).toBe(
            "My proofread",
        );
        expect(skillPracticeLabel("Maritime", t)).toBe("Maritime");
        expect(skillPracticeLabel("toString", t)).toBe("toString");
    });
});
