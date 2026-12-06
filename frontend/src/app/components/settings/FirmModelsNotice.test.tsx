import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgModelDefaults } from "@/app/lib/mikeApi";
import { FirmDefaultLine, FirmModelsNotice } from "./FirmModelsNotice";

const workspace = vi.hoisted(() => ({
  firm: null as null | { id: string; name: string; role: string },
}));
vi.mock("@/app/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({ activeOrganization: workspace.firm }),
}));

const NOTHING: OrgModelDefaults = {
  models: { title_model: null, tabular_model: null, memory_curator_model: null },
  donna_model: null,
  donna_status: "no_model",
  web_search: { enabled: true, backend: null },
  can_manage: false,
  effective_tabular_model: null,
};

const FIRM_SET_A_MODEL: OrgModelDefaults = {
  ...NOTHING,
  models: { ...NOTHING.models, title_model: "claude-haiku-4-5" },
  donna_model: null,
  donna_status: "no_model",
};

beforeEach(() => {
  workspace.firm = { id: "org-1", name: "Socium", role: "member" };
});

describe("what the firm limits, in the person's own Settings", () => {
  it("says nothing outside a firm's space and nothing before the firm's settings are known", () => {
    workspace.firm = null;
    const { container, rerender } = render(<FirmModelsNotice kind="models" settings={NOTHING} />);
    expect(container).toBeEmptyDOMElement();
    workspace.firm = { id: "org-1", name: "Socium", role: "member" };
    rerender(<FirmModelsNotice kind="models" settings={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("says nothing about models when the firm set no model default", () => {
    const { container } = render(<FirmModelsNotice kind="models" settings={NOTHING} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("tells a member that the firm decides the models, and whom to ask", () => {
    render(<FirmModelsNotice kind="models" settings={FIRM_SET_A_MODEL} />);
    expect(screen.getByText(/decides the models of these tasks/)).toBeInTheDocument();
    expect(screen.getByText(/Ask an owner or administrator of Socium/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("leads an administrator to the firm's tab", () => {
    workspace.firm = { id: "org-1", name: "Socium", role: "admin" };
    render(<FirmModelsNotice kind="models" settings={FIRM_SET_A_MODEL} />);
    expect(screen.getByRole("link", { name: "Firm models and search" })).toHaveAttribute(
      "href",
      "/organizations/org-1/settings/models-search",
    );
  });

  it("says when the firm turned web search off, and which service it chose", () => {
    const { rerender } = render(
      <FirmModelsNotice kind="search" settings={{ ...NOTHING, web_search: { enabled: false, backend: null } }} />,
    );
    expect(screen.getByText(/turned web search off/)).toBeInTheDocument();
    rerender(
      <FirmModelsNotice kind="search" settings={{ ...NOTHING, web_search: { enabled: true, backend: "brave" } }} />,
    );
    expect(screen.getByText(/chose the search service/)).toBeInTheDocument();
    expect(screen.getByText(/Brave Search/)).toBeInTheDocument();
  });

  it("says nothing about web search when the firm limits nothing", () => {
    const { container } = render(<FirmModelsNotice kind="search" settings={NOTHING} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("names the firm's default model under its task, if there is one", () => {
    const { container, rerender } = render(<FirmDefaultLine model={null} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<FirmDefaultLine model="claude-sonnet-5-5" />);
    expect(screen.getByText(/Firm default: .*Sonnet/)).toBeInTheDocument();
    rerender(<FirmDefaultLine model="openrouter/some/model" />);
    expect(screen.getByText("Firm default: openrouter/some/model")).toBeInTheDocument();
  });
});
