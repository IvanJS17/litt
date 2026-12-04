import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LegalSourceInfo } from "./LegalSourceInfo";
import { DocumentTitleRow } from "./DocumentTitleRow";
import type { PanelDocument } from "./types";

type Info = NonNullable<PanelDocument["legal_source"]>;
const info = (extra: Partial<Info> = {}): Info => ({
  source: "contextlex-mx",
  kind: "provision",
  consulted_at: "2026-12-03T18:30:00Z",
  searched: "Ley Federal del Trabajo · 47",
  effective_from: "2024-01-01",
  ...extra,
});

describe("LegalSourceInfo", () => {
  it("shows what was searched, when it was asked and the date the source accredits", () => {
    render(<LegalSourceInfo info={info()} />);
    expect(screen.getByText("Searched: Ley Federal del Trabajo · 47")).toBeInTheDocument();
    expect(screen.getByText(/Consulted on/)).toBeInTheDocument();
    expect(screen.getByText(/In force since January 1, 2024/)).toBeInTheDocument();
  });

  it("never says in force without an accredited date", () => {
    render(<LegalSourceInfo info={info({ effective_from: null, validity_unaccredited: true })} />);
    expect(screen.getByText("Validity not accredited by ContextLex MX")).toBeInTheDocument();
    expect(screen.queryByText(/In force since/)).not.toBeInTheDocument();
  });

  it.each([
    ["repealed", "Repealed: it cannot be cited as in force."],
    ["without_text", "ContextLex MX holds this provision without its text."],
    ["not_found", "ContextLex MX did not find this provision."],
    ["unchecked", "Could not be checked with ContextLex MX."],
    ["valid", "Checked with ContextLex MX."],
  ] as const)("marks the citation %s", (check, text) => {
    render(<LegalSourceInfo info={info({ check })} />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});

describe("the link of a legal source", () => {
  const document = (official: boolean): PanelDocument => ({
    document_id: "mcp:c:1:a:1:b",
    title: "Artículo 47",
    type: "legislation",
    provider: "contextlex_mx",
    legal_source: info({ official_link: official }),
    metadata: [],
    quotes: [],
    actions: [{ type: "link", url: "https://example.org/x.pdf" }],
  });

  it("is called official only when the source gave the official publication", () => {
    const official = render(
      <DocumentTitleRow document={document(true)} isReloading={false} compactActions={false} />,
    );
    expect(screen.getByRole("link", { name: "Official source" })).toHaveAttribute("href", "https://example.org/x.pdf");
    official.unmount();
    render(<DocumentTitleRow document={document(false)} isReloading={false} compactActions={false} />);
    expect(screen.queryByRole("link", { name: "Official source" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open link" })).toBeInTheDocument();
  });
});
