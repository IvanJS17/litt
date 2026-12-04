import { describe, expect, it } from "vitest";
import type { Citation, DocumentCitation } from "../../shared/types";
import {
  citationVerificationAriaLabel,
  citationVerificationPillClassName,
  citationVerificationState,
} from "./citationVerification";
import { sourceTranslator } from "@mike/client";
import type { AppTranslate } from "@/i18n/Translate";

const t = sourceTranslator as unknown as AppTranslate;

function documentCitation(verified?: boolean): DocumentCitation {
  return {
    type: "citation_data",
    kind: "document",
    ref: 1,
    doc_id: "doc-0",
    document_id: "document-1",
    filename: "agreement.pdf",
    page: 2,
    quote: "Exact source text",
    ...(verified === undefined ? {} : { verified }),
  };
}

const caseCitation: Citation = {
  type: "citation_data",
  kind: "case",
  ref: 2,
  cluster_id: 123,
  case_name: "Example v Example",
  quote: "The holding",
};

describe("citation verification presentation", () => {
  it("leaves verified document citations in their original gray style", () => {
    const citation = documentCitation(true);
    expect(citationVerificationState(citation)).toBe("verified");
    expect(citationVerificationAriaLabel(citation, t)).toBe("Citation 1");
    expect(citationVerificationPillClassName(citation)).toBe("");
  });

  it("uses the red error style for unverified citations", () => {
    const citation = documentCitation(false);
    expect(citationVerificationState(citation)).toBe("unverified");
    expect(citationVerificationAriaLabel(citation, t)).toBe(
      "Citation 1. Could not verify quote",
    );
    expect(citationVerificationPillClassName(citation)).toContain(
      "!bg-red-100/85",
    );
    expect(citationVerificationPillClassName(citation)).toContain(
      "!text-red-800",
    );
    expect(citationVerificationPillClassName(citation)).toContain(
      "dark:!bg-red-950",
    );
    expect(citationVerificationPillClassName(citation)).toContain(
      "dark:!text-white",
    );
  });

  it("leaves citations neutral while verification is not yet available", () => {
    const citation = documentCitation();
    expect(citationVerificationState(citation)).toBe("verified");
    expect(citationVerificationAriaLabel(citation, t)).toBe("Citation 1");
    expect(citationVerificationPillClassName(citation)).toBe("");
  });

  it("applies source verification semantics to case citations", () => {
    expect(citationVerificationState(caseCitation)).toBe("verified");
    expect(citationVerificationAriaLabel(caseCitation, t)).toBe("Citation 2");
    expect(citationVerificationPillClassName(caseCitation)).toBe("");

    const unverifiedCase = { ...caseCitation, verified: false };
    expect(citationVerificationState(unverifiedCase)).toBe("unverified");
    expect(citationVerificationAriaLabel(unverifiedCase, t)).toBe(
      "Citation 2. Could not verify quote",
    );
  });
});
