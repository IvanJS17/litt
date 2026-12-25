import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MatterRequestDetail, TriageCard as TriageCardData, TriageItem } from "@mike/contracts";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { MikeApiError } from "@/app/lib/mikeApi";
import { TriageCard } from "./TriageCard";

const mocks = vi.hoisted(() => ({
  getTriageCard: vi.fn(),
  runTriage: vi.fn(),
  decideTriageItem: vi.fn(),
  getMatterRequest: vi.fn(),
  updateMatterRequest: vi.fn(),
  addRequestMember: vi.fn(),
  notifyError: vi.fn(),
  onChanged: vi.fn(),
  onStale: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getTriageCard: mocks.getTriageCard,
  runTriage: mocks.runTriage,
  decideTriageItem: mocks.decideTriageItem,
  getMatterRequest: mocks.getMatterRequest,
  updateMatterRequest: mocks.updateMatterRequest,
  addRequestMember: mocks.addRequestMember,
}));
vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
  MfaVerificationPopup: ({ open, onVerified }: { open: boolean; onVerified: () => void }) =>
    open ? (
      <button type="button" onClick={onVerified}>
        Verify MFA
      </button>
    ) : null,
}));
const workspace = vi.hoisted(() => ({ role: "owner" as "owner" | "admin" | "member" }));
vi.mock("@/app/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({ activeOrganization: { id: "org-1", name: "Despacho Prueba", role: workspace.role } }),
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const TYPE_A = "type-a";
const TYPE_B = "type-b";
const ANA = "user-ana";
const types = [
  { id: TYPE_A, seed_key: "contracts_clients" as const, name: null, sort_order: 10, archived: false, formative: false },
  { id: TYPE_B, seed_key: null, name: "Poderes notariales", sort_order: 20, archived: false, formative: false },
];
const LUIS = "user-luis";
const assignees = [
  { user_id: ANA, display_name: "Ana Pérez", email: "ana@example.test", role: "matter_owner" as const, suggested_level: "partner" as const, load_status: "near" as const },
  { user_id: LUIS, display_name: "Luis Soto", email: "luis@example.test", role: "editor" as const, suggested_level: "junior" as const, load_status: "within" as const },
];
const request = {
  id: "req-1", matter_id: "m-1", type_id: TYPE_A, title: "Contrato de arrendamiento", complexity: "standard", status: "received",
  assignee_user_id: null, assignee_level: null, received_on: "2026-11-02", closed_on: null, round_count: 0, version: 3,
  created_at: "2026-11-02T10:00:00Z", updated_at: "2026-11-02T10:00:00Z", rounds: [], events: [],
} as MatterRequestDetail;

const item = (over: Partial<TriageItem>): TriageItem => ({
  id: "i-0", kind: "strategy", position: 0, type_id: null, enum_value: null, user_id: null, user_label: null,
  text: null, purpose: null, playbook: null, confidence: null, low_confidence: false, forced_by_alarm: false, cited: false, decision: null,
  ...over,
});
const card = (over: Partial<TriageCardData> = {}): TriageCardData => ({
  enabled: true,
  can_decide: true,
  pending: false,
  usage: { used: 3, limit: 1000 },
  run: {
    id: "run-1", trigger: "auto", created_at: "2026-11-02T10:00:00Z", classify_status: "ok", generative_status: "ok",
    docs_total: 1, docs_read: 1, docs_partial: 0, read_version_ids: [], unread: [], quotes_rejected: 0,
  },
  items: [
    item({ id: "i-type", kind: "type", type_id: TYPE_B, confidence: 0.9 }),
    item({ id: "i-complexity", kind: "complexity", enum_value: "complex", confidence: 0.8, low_confidence: true }),
    item({ id: "i-urgency", kind: "urgency", enum_value: "urgent", forced_by_alarm: true }),
    item({ id: "i-candidate", kind: "candidate", user_id: ANA, user_label: "Ana Pérez" }),
    item({ id: "i-s1", kind: "strategy", text: "Revisar la cláusula de rescisión", cited: true }),
    item({ id: "i-q1", kind: "question", text: "¿Hay anexos firmados?" }),
    item({ id: "i-d1", kind: "document", text: "Respuesta al cliente", purpose: "Contestar la consulta", playbook: { id: "p1", name: "Playbook laboral" } }),
  ],
  drafts_withheld: false,
  playbooks: [{ id: "p1", name: "Playbook laboral" }],
  suggested_owner: null,
  not_run_reason: null,
  ...over,
});

const renderCard = () =>
  render(
    <TriageCard projectId="p-1" matterId="m-1" request={request} types={types} assignees={assignees} onChanged={mocks.onChanged} onStale={mocks.onStale} />,
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getTriageCard.mockResolvedValue(card());
  mocks.getMatterRequest.mockResolvedValue(request);
});

describe("TriageCard", () => {
  it("shows a loading state of its own shape, then what Donna proposed as plain text", async () => {
    let resolve!: (value: TriageCardData) => void;
    mocks.getTriageCard.mockReturnValue(new Promise((done) => (resolve = done)));
    const { container } = renderCard();
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
    resolve(card());
    expect(await screen.findByText(/Poderes notariales/)).toBeInTheDocument();
    expect(screen.getByText(/Complexity:/).closest("li")).toHaveTextContent("Complex · low confidence");
    expect(screen.getByText(/Urgency:/).closest("li")).toHaveTextContent("Urgent · urgent because of an alarm word");
    expect(screen.getByText(/Ana Pérez/)).toBeInTheDocument();
    expect(screen.getByText("Revisar la cláusula de rescisión")).toBeInTheDocument();
    expect(screen.getByText(/¿Hay anexos firmados\?/)).toBeInTheDocument();
    expect(screen.getByText(/Respuesta al cliente/).closest("li")).toHaveTextContent("playbook: Playbook laboral");
    expect(screen.getByText("Read 1 of 1 documents.")).toBeInTheDocument();
    expect(screen.getByText("Playbooks linked to the type: Playbook laboral")).toBeInTheDocument();
    expect(screen.getByText("Firm runs this month: 3 of 1000")).toBeInTheDocument();
  });

  it("accepts a type through the request's version, then reads the request again", async () => {
    const user = userEvent.setup({ delay: null });
    mocks.decideTriageItem.mockResolvedValue(card({ items: card().items.map((one) => (one.id === "i-type" ? { ...one, decision: { action: "accepted", actor_user_id: ANA, created_at: "x", edited_type_id: null, edited_enum: null, edited_user_id: null, edited_text: null, edited_purpose: null } } : one)) }));
    renderCard();
    const row = (await screen.findByText(/Poderes notariales/)).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(mocks.decideTriageItem).toHaveBeenCalledWith("p-1", "m-1", "req-1", "i-type", { action: "accepted", version: 3 }));
    await waitFor(() => expect(mocks.getMatterRequest).toHaveBeenCalledWith("p-1", "m-1", "req-1"));
    expect(mocks.onChanged).toHaveBeenCalled();
    expect(await within(row).findByText("Accepted")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
  });

  it("edits a complexity from the closed list, and a draft with the lawyer's own words", async () => {
    const user = userEvent.setup({ delay: null });
    mocks.decideTriageItem.mockResolvedValue(card());
    renderCard();
    const complexity = (await screen.findByText(/Complexity:/)).closest("li")!;
    await user.click(within(complexity).getByRole("button", { name: "Edit" }));
    await user.selectOptions(within(complexity).getByLabelText("Complexity"), "routine");
    await user.click(within(complexity).getByRole("button", { name: "Save change" }));
    await waitFor(() =>
      expect(mocks.decideTriageItem).toHaveBeenCalledWith("p-1", "m-1", "req-1", "i-complexity", { action: "edited", complexity: "routine", version: 3 }),
    );
    const step = screen.getByText("Revisar la cláusula de rescisión").closest("li")!;
    await user.click(within(step).getByRole("button", { name: "Edit" }));
    const field = within(step).getByLabelText("Text");
    await user.clear(field);
    await user.type(field, "Mi propio paso");
    await user.click(within(step).getByRole("button", { name: "Save change" }));
    await waitFor(() =>
      expect(mocks.decideTriageItem).toHaveBeenCalledWith("p-1", "m-1", "req-1", "i-s1", { action: "edited", text: "Mi propio paso" }),
    );
  });

  it("discards a question without touching the request", async () => {
    const user = userEvent.setup({ delay: null });
    mocks.decideTriageItem.mockResolvedValue(card());
    renderCard();
    const question = (await screen.findByText(/¿Hay anexos firmados\?/)).closest("li")!;
    await user.click(within(question).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(mocks.decideTriageItem).toHaveBeenCalledWith("p-1", "m-1", "req-1", "i-q1", { action: "discarded" }));
    expect(mocks.getMatterRequest).not.toHaveBeenCalled();
  });

  it("tells the request is stale when another change came first", async () => {
    const user = userEvent.setup({ delay: null });
    mocks.decideTriageItem.mockRejectedValue({ code: "request_version_conflict" });
    renderCard();
    const row = (await screen.findByText(/Poderes notariales/)).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(mocks.onStale).toHaveBeenCalled());
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("lets a person in training read the card and offers no way to decide or run", async () => {
    mocks.getTriageCard.mockResolvedValue(card({ can_decide: false }));
    renderCard();
    expect(await screen.findByText(/Poderes notariales/)).toBeInTheDocument();
    for (const name of ["Accept", "Edit", "Discard", "Analyse again"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    expect(screen.getByText(/up to a responsible lawyer/)).toBeInTheDocument();
  });

  it("puts one plain line in place of drafts built on a document the reader can no longer open", async () => {
    const held = card().items.map((one) => (["strategy", "question", "document"].includes(one.kind) ? { ...one, text: null, purpose: null } : one));
    mocks.getTriageCard.mockResolvedValue(card({ drafts_withheld: true, items: held }));
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <TriageCard projectId="p-1" matterId="m-1" request={request} types={types} assignees={assignees} onChanged={mocks.onChanged} onStale={mocks.onStale} />
      </IntlClientProvider>,
    );
    expect(await screen.findByText("No puedes ver estos borradores porque ya no puedes abrir uno de los documentos que Donna leyó.")).toBeInTheDocument();
    expect(screen.getByText(/Poderes notariales/)).toBeInTheDocument();
    for (const heading of ["Estrategia", "Preguntas", "Documentos"]) expect(screen.queryByRole("heading", { name: new RegExp(heading) })).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: /Estrategia/ })).not.toBeInTheDocument();
    expect(document.querySelector("ol")).toBeNull();
  });

  it("says «clasificación no disponible» when Jev failed, and that no AI key means no drafts", async () => {
    mocks.getTriageCard.mockResolvedValue(
      card({
        items: [],
        run: { ...card().run!, classify_status: "unavailable", generative_status: "no_key" },
      }),
    );
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <TriageCard projectId="p-1" matterId="m-1" request={request} types={types} assignees={assignees} onChanged={mocks.onChanged} onStale={mocks.onStale} />
      </IntlClientProvider>,
    );
    expect(await screen.findByText(/Clasificación no disponible/)).toBeInTheDocument();
    expect(screen.getByText(/no tiene una llave de IA/)).toBeInTheDocument();
  });

  it("reports what was not read, and the points dropped for a citation that is not there", async () => {
    mocks.getTriageCard.mockResolvedValue(
      card({ run: { ...card().run!, docs_total: 3, docs_read: 1, docs_partial: 1, unread: [{ version_id: "v2", filename: "anexo.docx" }, { version_id: "v3", filename: null }], quotes_rejected: 2 } }),
    );
    renderCard();
    expect(await screen.findByText("Read 1 of 3 documents. One document was read only in part because of its size.")).toBeInTheDocument();
    expect(screen.getByText("Not read: anexo.docx, Untitled")).toBeInTheDocument();
    expect(screen.getByText("2 points were dropped because its citation is not in the document.")).toBeInTheDocument();
  });

  it("shows the states of a request with no run: analysing, off, and the cap", async () => {
    mocks.getTriageCard.mockResolvedValue(card({ run: null, items: [], pending: true }));
    const view = renderCard();
    expect(await screen.findByRole("status")).toHaveTextContent("Donna is analysing the request…");
    view.unmount();
    mocks.getTriageCard.mockResolvedValue(card({ run: null, items: [], enabled: false, can_decide: true }));
    const off = renderCard();
    expect(await screen.findByText(/Donna is off in this project/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Analyse now" })).not.toBeInTheDocument();
    off.unmount();
    mocks.getTriageCard.mockResolvedValue(card({ run: null, items: [], usage: { used: 1000, limit: 1000 } }));
    renderCard();
    expect(await screen.findByText(/monthly limit for this firm has been reached/)).toBeInTheDocument();
  });

  it("shows the cap message when a new run is refused with 429, and no error popup", async () => {
    const user = userEvent.setup({ delay: null });
    mocks.runTriage.mockRejectedValue({ code: "donna_monthly_cap" });
    renderCard();
    await user.click(await screen.findByRole("button", { name: "Analyse again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("monthly limit for this firm has been reached");
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("shows its own message, not the monthly one, when a person has used the day's runs", async () => {
    const user = userEvent.setup({ delay: null });
    mocks.runTriage.mockRejectedValue({ code: "donna_daily_cap" });
    renderCard();
    await user.click(await screen.findByRole("button", { name: "Analyse again" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("daily limit");
    expect(alert).not.toHaveTextContent("monthly limit");
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("offers to retry when the card cannot be loaded", async () => {
    const user = userEvent.setup({ delay: null });
    mocks.getTriageCard.mockRejectedValueOnce(new Error("down"));
    renderCard();
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Poderes notariales/)).toBeInTheDocument();
  });

  describe("who could take it", () => {
    const suggested = {
      training: [],
      options: [
        { user_id: ANA, user_label: "Ana Pérez", level: "partner" as const, jev: true, reasons: [{ code: "level_fits" as const, complexity: "complex" as const }, { code: "practice_match" as const, practice: "mercantil" }, { code: "load_within" as const }, { code: "history" as const, count: 2 }] },
        { user_id: "user-luis", user_label: "Luis Soto", level: null, jev: false, reasons: [{ code: "practice_no_data" as const }, { code: "load_near" as const }, { code: "load_no_data" as const }, { code: "mentor_in_matter" as const }, { code: "practice_other" as const }] },
      ],
    };

    it("lists each person with the reasons in words, Jev's pick marked, and no assign or accept button of its own", async () => {
      mocks.getTriageCard.mockResolvedValue(card({ suggested_owner: suggested }));
      renderCard();
      const section = (await screen.findByRole("heading", { name: "Who could take it" })).closest("section")!;
      const ana = within(section).getByText("Ana Pérez").closest("li")!;
      expect(ana).toHaveTextContent("Partner");
      expect(ana).toHaveTextContent("Jev's pick");
      for (const text of ["Their level suits a request of Complex complexity", "Covers the mercantil practice area", "Within their capacity", "Has closed 2 requests of this type in this matter"])
        expect(ana).toHaveTextContent(text);
      const luis = within(section).getByText("Luis Soto").closest("li")!;
      expect(luis).not.toHaveTextContent("Jev's pick");
      for (const text of ["Practice area: no data", "Near their capacity", "Capacity: no data", "Urgent: their mentor is on this matter", "Did not list this matter's practice area"])
        expect(luis).toHaveTextContent(text);
      expect(section).toHaveTextContent("not an evaluation of anyone");
      expect(section).not.toHaveTextContent(/hours|score|rating/i);
      expect(within(ana).queryByRole("button")).not.toBeInTheDocument();
    });

    it("says so when nobody fits, and shows nothing when the card carries no suggestion", async () => {
      mocks.getTriageCard.mockResolvedValue(card({ suggested_owner: { options: [], training: [] } }));
      const first = renderCard();
      expect(await screen.findByText("Nobody on this matter's team fits the rules for this request.")).toBeInTheDocument();
      first.unmount();
      mocks.getTriageCard.mockResolvedValue(card({ suggested_owner: null }));
      renderCard();
      await screen.findByText(/Poderes notariales/);
      expect(screen.queryByRole("heading", { name: "Who could take it" })).not.toBeInTheDocument();
    });
  });

  describe("good for training", () => {
    const MARTA = "user-marta";
    const route = (over: object = {}) => ({
      user_id: "user-pablo", user_label: "Pablo Ríos", stage: "pasante" as const, mentor_user_id: MARTA, mentor_label: "Marta Mentora", mentor_on_matter: true, ...over,
    });
    const withRoute = (...training: ReturnType<typeof route>[]) =>
      mocks.getTriageCard.mockResolvedValue(card({ suggested_owner: { options: [], training } }));

    it("names the pupil, their stage and their mentor, says it is only a suggestion, and has no assign button of its own", async () => {
      withRoute(route());
      renderCard();
      const section = (await screen.findByRole("heading", { name: "Good for training" })).closest("section")!;
      expect(section).toHaveTextContent("Pablo Ríos (Intern), with Marta Mentora as mentor");
      expect(section).toHaveTextContent("Nothing is assigned until you do it");
      expect(within(section).queryByRole("button")).not.toBeInTheDocument();
      expect(mocks.addRequestMember).not.toHaveBeenCalled();
    });

    it("shows nothing when the card carries no training route", async () => {
      withRoute();
      renderCard();
      await screen.findByText(/Poderes notariales/);
      expect(screen.queryByRole("heading", { name: "Good for training" })).not.toBeInTheDocument();
    });

    it("says the mentor cannot open the matter yet and adds only the mentor, after a confirmation, as an editor, never assigning", async () => {
      const user = userEvent.setup({ delay: null });
      withRoute(route({ mentor_on_matter: false }));
      mocks.addRequestMember.mockResolvedValue({ user_id: MARTA, role: "editor" });
      const onMemberAdded = vi.fn();
      render(<TriageCard projectId="p-1" matterId="m-1" request={request} types={types} assignees={assignees} canAddMember onMemberAdded={onMemberAdded} onChanged={mocks.onChanged} onStale={mocks.onStale} />);
      const section = (await screen.findByRole("heading", { name: "Good for training" })).closest("section")!;
      expect(section).toHaveTextContent("Their mentor, Marta Mentora, cannot open this matter yet");
      await user.click(within(section).getByRole("button", { name: "Add Marta Mentora to the matter" }));
      expect(mocks.addRequestMember).not.toHaveBeenCalled();
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent("Add Marta Mentora to this matter?");
      expect(dialog).toHaveTextContent("conflict of interest");
      await user.click(within(dialog).getByRole("button", { name: "Add" }));
      await waitFor(() => expect(mocks.addRequestMember).toHaveBeenCalledWith("p-1", "m-1", "req-1", { user_id: MARTA, confirm: true }));
      expect(mocks.updateMatterRequest).not.toHaveBeenCalled();
      await waitFor(() => expect(onMemberAdded).toHaveBeenCalled());
      await waitFor(() => expect(mocks.getTriageCard).toHaveBeenCalledTimes(2));
    });

    it("asks for the second factor when the server does, then adds the mentor", async () => {
      const user = userEvent.setup({ delay: null });
      withRoute(route({ mentor_on_matter: false }));
      mocks.addRequestMember.mockRejectedValueOnce(new MikeApiError({ message: "mfa", status: 403, code: "mfa_verification_required" })).mockResolvedValueOnce({ user_id: MARTA, role: "editor" });
      render(<TriageCard projectId="p-1" matterId="m-1" request={request} types={types} assignees={assignees} canAddMember onMemberAdded={vi.fn()} onChanged={mocks.onChanged} onStale={mocks.onStale} />);
      await user.click(await screen.findByRole("button", { name: "Add Marta Mentora to the matter" }));
      await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Add" }));
      await user.click(await screen.findByRole("button", { name: "Verify MFA" }));
      await waitFor(() => expect(mocks.addRequestMember).toHaveBeenCalledTimes(2));
      expect(mocks.notifyError).not.toHaveBeenCalled();
    });
  });

  describe("Assign to…", () => {
    const open = async (user: ReturnType<typeof userEvent.setup>) => {
      await screen.findByText(/Poderes notariales/);
      await user.click(screen.getByRole("button", { name: "Assign to…" }));
      return screen.getByRole("group", { name: "Assign to…" });
    };

    it("opens with nothing chosen, lists only the matter's candidates with where they stand, and cannot be confirmed yet", async () => {
      const user = userEvent.setup({ delay: null });
      renderCard();
      const panel = await open(user);
      const person = within(panel).getByLabelText("Person") as HTMLSelectElement;
      expect(person.value).toBe("");
      expect(within(person).getAllByRole("option").map((one) => one.textContent)).toEqual(["Choose a person", "Ana Pérez (Near capacity)", "Luis Soto (Within capacity)"]);
      expect(within(panel).getByRole("button", { name: "Assign" })).toBeDisabled();
      expect(mocks.updateMatterRequest).not.toHaveBeenCalled();
    });

    it("assigns with the request's version and the level, offering the person's suggested level but never choosing the person", async () => {
      const user = userEvent.setup({ delay: null });
      const next = { ...request, assignee_user_id: LUIS, assignee_level: "junior", version: 4 } as MatterRequestDetail;
      mocks.updateMatterRequest.mockResolvedValue(next);
      renderCard();
      const panel = await open(user);
      await user.selectOptions(within(panel).getByLabelText("Person"), LUIS);
      expect(within(panel).getByLabelText("Cost level")).toHaveValue("junior");
      await user.click(within(panel).getByRole("button", { name: "Assign" }));
      await waitFor(() => expect(mocks.updateMatterRequest).toHaveBeenCalledWith("p-1", "m-1", "req-1", { version: 3, assignee_user_id: LUIS, assignee_level: "junior" }));
      expect(mocks.onChanged).toHaveBeenCalledWith(next);
      expect(await screen.findByText("Assigned to Luis Soto.")).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Assign to…" })).not.toBeInTheDocument();
    });

    it("sends the level the lawyer chose when it differs from the suggestion", async () => {
      const user = userEvent.setup({ delay: null });
      mocks.updateMatterRequest.mockResolvedValue(request);
      renderCard();
      const panel = await open(user);
      await user.selectOptions(within(panel).getByLabelText("Person"), LUIS);
      await user.selectOptions(within(panel).getByLabelText("Cost level"), "senior");
      await user.click(within(panel).getByRole("button", { name: "Assign" }));
      await waitFor(() => expect(mocks.updateMatterRequest).toHaveBeenCalledWith("p-1", "m-1", "req-1", { version: 3, assignee_user_id: LUIS, assignee_level: "senior" }));
    });

    it("asks for the second factor when the server requires it, then assigns", async () => {
      const user = userEvent.setup({ delay: null });
      mocks.updateMatterRequest
        .mockRejectedValueOnce(new MikeApiError({ message: "MFA verification required", status: 403, code: "mfa_verification_required" }))
        .mockResolvedValueOnce({ ...request, assignee_user_id: LUIS, assignee_level: "junior", version: 4 });
      renderCard();
      const panel = await open(user);
      await user.selectOptions(within(panel).getByLabelText("Person"), LUIS);
      await user.click(within(panel).getByRole("button", { name: "Assign" }));
      await user.click(await screen.findByRole("button", { name: "Verify MFA" }));
      await waitFor(() => expect(mocks.updateMatterRequest).toHaveBeenCalledTimes(2));
      expect(await screen.findByText("Assigned to Luis Soto.")).toBeInTheDocument();
      expect(mocks.notifyError).not.toHaveBeenCalled();
    });

    it("reads the request again and says it changed when another change came first", async () => {
      const user = userEvent.setup({ delay: null });
      mocks.updateMatterRequest.mockRejectedValue({ code: "request_version_conflict" });
      renderCard();
      const panel = await open(user);
      await user.selectOptions(within(panel).getByLabelText("Person"), ANA);
      await user.click(within(panel).getByRole("button", { name: "Assign" }));
      await waitFor(() => expect(mocks.onStale).toHaveBeenCalled());
      expect(mocks.onChanged).not.toHaveBeenCalled();
      expect(mocks.notifyError).not.toHaveBeenCalled();
      expect(await screen.findByRole("alert")).toHaveTextContent("changed");
    });

    it("offers no button to somebody who cannot decide on the card, nor when nobody on the matter can take it", async () => {
      mocks.getTriageCard.mockResolvedValue(card({ can_decide: false }));
      const first = renderCard();
      await screen.findByText(/Poderes notariales/);
      expect(screen.queryByRole("button", { name: "Assign to…" })).not.toBeInTheDocument();
      first.unmount();
      mocks.getTriageCard.mockResolvedValue(card());
      render(<TriageCard projectId="p-1" matterId="m-1" request={request} types={types} assignees={[]} onChanged={mocks.onChanged} onStale={mocks.onStale} />);
      await screen.findByText(/Poderes notariales/);
      expect(screen.queryByRole("button", { name: "Assign to…" })).not.toBeInTheDocument();
    });
  });
});

describe("TriageCard: adding a person to the matter", () => {
  const withProp = (canAddMember?: boolean) =>
    render(
      <TriageCard projectId="p-1" matterId="m-1" request={request} types={types} assignees={assignees} canAddMember={canAddMember} onMemberAdded={vi.fn()} onChanged={mocks.onChanged} onStale={mocks.onStale} />,
    );

  it("offers «Add to the matter and assign» only to who may add people", async () => {
    withProp(true);
    expect(await screen.findByRole("button", { name: "Add to the matter and assign" })).toBeInTheDocument();
  });

  it("hides it from everybody else", async () => {
    withProp(false);
    await screen.findByRole("button", { name: "Assign to…" });
    expect(screen.queryByRole("button", { name: "Add to the matter and assign" })).not.toBeInTheDocument();
  });

  it("hides it from somebody who cannot decide on the card", async () => {
    mocks.getTriageCard.mockResolvedValue(card({ can_decide: false }));
    withProp(true);
    await screen.findByText(/Poderes notariales/);
    expect(screen.queryByRole("button", { name: "Add to the matter and assign" })).not.toBeInTheDocument();
  });
});

describe("TriageCard: a request a direct rule made that Donna did not read", () => {
  const renderEs = () =>
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <TriageCard projectId="p-1" matterId="m-1" request={request} types={types} assignees={assignees} onChanged={mocks.onChanged} onStale={mocks.onStale} />
      </IntlClientProvider>,
    );
  const noRun = (over: Partial<TriageCardData> = {}) => card({ run: null, items: [], not_run_reason: "donna_model_missing", ...over });

  beforeEach(() => {
    workspace.role = "owner";
  });

  it("says one plain line (no alert, not red) and gives an owner the link to the exact place", async () => {
    mocks.getTriageCard.mockResolvedValue(noRun());
    renderEs();
    const line = await screen.findByText(/Donna no trabajó esta solicitud: el despacho no ha elegido su modelo\./);
    expect(line).toHaveAttribute("role", "status");
    expect(line.className).not.toMatch(/red/);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(line).getByRole("link", { name: "Elegir el modelo" })).toHaveAttribute("href", expect.stringContaining("models-search"));
    expect(screen.queryByText(/Pídeselo a un administrador/)).toBeNull();
    // No pointless click: no button and no line about the monthly limit.
    expect(screen.queryByRole("button", { name: /Analizar ahora/i })).toBeNull();
    expect(screen.queryByText(/cuenta en el límite mensual/i)).toBeNull();
  });

  it("says that the key is missing when it is the key, with the admin link", async () => {
    workspace.role = "admin";
    mocks.getTriageCard.mockResolvedValue(noRun({ not_run_reason: "donna_key_missing" }));
    renderEs();
    const line = await screen.findByText(/el despacho no tiene guardada la llave de ese modelo\./);
    expect(within(line).getByRole("link", { name: "Revisar el modelo y las llaves" })).toBeInTheDocument();
  });

  it("tells a lawyer who is not an admin to ask one, with no link", async () => {
    workspace.role = "member";
    mocks.getTriageCard.mockResolvedValue(noRun());
    renderEs();
    const line = await screen.findByText(/Donna no trabajó esta solicitud/);
    expect(line).toHaveTextContent("Pídeselo a un administrador del despacho.");
    expect(within(line).queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: /Analizar ahora/i })).toBeNull();
    expect(screen.queryByText(/cuenta en el límite mensual/i)).toBeNull();
  });

  it("when still missing, «run Donna» shows the same line and never a raw error", async () => {
    mocks.getTriageCard.mockResolvedValue(noRun({ not_run_reason: null }));
    mocks.runTriage.mockRejectedValue(new MikeApiError({ message: "The firm's Donna model or its key is missing.", status: 409, code: "donna_key_missing" }));
    renderEs();
    await userEvent.click(await screen.findByRole("button", { name: /Analizar ahora/i }));
    expect(await screen.findByText(/el despacho no tiene guardada la llave de ese modelo\./)).toBeInTheDocument();
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: /Analizar ahora/i })).toBeNull();
  });

  it("with an earlier run, «Volver a analizar» refused for the missing model shows the line too (no silent click)", async () => {
    mocks.getTriageCard.mockResolvedValue(card());
    mocks.runTriage.mockRejectedValue(new MikeApiError({ message: "missing", status: 409, code: "donna_model_missing" }));
    renderEs();
    await userEvent.click(await screen.findByRole("button", { name: /Volver a analizar/i }));
    expect(await screen.findByText(/el despacho no ha elegido su modelo\./)).toBeInTheDocument();
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Volver a analizar/i })).toBeNull();
  });

  it("shows nothing of it once the firm set the model and no run exists", async () => {
    mocks.getTriageCard.mockResolvedValue(noRun({ not_run_reason: null }));
    renderEs();
    expect(await screen.findByText(/Donna no analizó esta solicitud/)).toBeInTheDocument();
    expect(screen.queryByText(/Donna no trabajó esta solicitud/)).toBeNull();
    expect(screen.getByRole("button", { name: /Analizar ahora/i })).toBeInTheDocument();
    expect(screen.getByText(/cuenta en el límite mensual/i)).toBeInTheDocument();
  });
});
