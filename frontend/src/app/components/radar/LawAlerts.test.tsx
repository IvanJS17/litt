import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import enUS from "../../../../../packages/i18n/messages/en-US.json";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { LawAlerts } from "./LawAlerts";
import { alertItem, lawAlerts, lawStatus } from "./lawAlerts.fixture";

const mocks = vi.hoisted(() => ({
  getMatterLawAlerts: vi.fn(),
  setMatterLawAlerts: vi.fn(),
  decideLawAlert: vi.fn(),
  notifyError: vi.fn(),
  userId: "user-ana",
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getMatterLawAlerts: mocks.getMatterLawAlerts,
  setMatterLawAlerts: mocks.setMatterLawAlerts,
  decideLawAlert: mocks.decideLawAlert,
}));
vi.mock("@/app/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: mocks.userId } }) }));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const view = () =>
  render(
    <IntlClientProvider locale="es-MX" messages={esMX as never}>
      <LawAlerts projectId="project-1" matterId="matter-1" />
    </IntlClientProvider>,
  );
const show = (data = lawAlerts()) => mocks.getMatterLawAlerts.mockResolvedValue(data);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userId = "user-ana";
  show();
});

describe("LawAlerts: the counts line", () => {
  it("says in plain text how many were reviewed, dismissed and pending, with the filtered count", async () => {
    show(lawAlerts({ stats: { accepted: 3, dismissed: 2, pending: 1, filtered_out: 4, unclassified: 1 } }));
    view();
    expect(await screen.findByText("De 11 avisos: 3 revisados, 2 descartados, 2 pendientes · 4 dejados fuera por el filtro")).toBeInTheDocument();
  });

  it("omits the filtered part when none, and the whole line when there are no alerts", async () => {
    show(lawAlerts({ stats: { accepted: 1, dismissed: 0, pending: 0, filtered_out: 0, unclassified: 0 } }));
    const first = view();
    expect(await screen.findByText("De 1 aviso: 1 revisado, 0 descartados, 0 pendientes")).toBeInTheDocument();
    first.unmount();
    show();
    view();
    await screen.findByText("Cambios de ley");
    expect(screen.queryByText(/^De \d+ avis/)).not.toBeInTheDocument();
  });

  it("matches the folders: a reviewed alert the filter had set aside is in «Ya decididos», not in the filter's folder", async () => {
    show(
      lawAlerts({
        alerts: [alertItem({ id: "a1", status: "accepted", classification: "no", decided_by: "user-ana", decided_at: "2026-12-09T15:00:00Z" })],
        filtered: [alertItem({ id: "f1", classification: "no" }), alertItem({ id: "f2", classification: "no" })],
        stats: { accepted: 1, dismissed: 0, pending: 0, filtered_out: 2, unclassified: 0 },
      }),
    );
    view();
    expect(await screen.findByText("De 3 avisos: 1 revisado, 0 descartados, 0 pendientes · 2 dejados fuera por el filtro")).toBeInTheDocument();
    expect(screen.getByText("Ya decididos (1)")).toBeInTheDocument();
    expect(screen.getByText("Descartados por el filtro (2)")).toBeInTheDocument();
  });

  it("reads in English", async () => {
    show(lawAlerts({ stats: { accepted: 1, dismissed: 1, pending: 1, filtered_out: 0, unclassified: 0 } }));
    render(
      <IntlClientProvider locale="en-US" messages={enUS as never}>
        <LawAlerts projectId="project-1" matterId="matter-1" />
      </IntlClientProvider>,
    );
    expect(await screen.findByText("Of 3 notices: 1 reviewed, 1 dismissed, 1 pending")).toBeInTheDocument();
  });
});

describe("LawAlerts: the status", () => {
  it("shows a loading state of the block's shape, then the title and what the alerts are not", async () => {
    let resolve!: (value: ReturnType<typeof lawAlerts>) => void;
    mocks.getMatterLawAlerts.mockReturnValue(new Promise((done) => (resolve = done)));
    view();
    expect(screen.getByRole("status", { name: "Cargando los cambios de ley" })).toBeInTheDocument();
    resolve(lawAlerts({ alerts: [alertItem()] }));
    expect(await screen.findByRole("heading", { name: "Cambios de ley", level: 2 })).toBeInTheDocument();
    expect(screen.getByText("Un aviso no es el texto reformado ni prueba vigencia.")).toBeInTheDocument();
  });

  it("says nothing was loaded, never «sin cambios», when the load fails", async () => {
    mocks.getMatterLawAlerts.mockRejectedValueOnce(new Error("down"));
    view();
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudieron cargar los cambios de ley.");
    expect(screen.queryByText(/No hay avisos/)).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText(/Última revisión/)).toBeInTheDocument();
  });

  it("is hidden for a matter that is not a retainer", async () => {
    show(lawAlerts({ retainer: false }));
    const { container } = view();
    await waitFor(() => expect(mocks.getMatterLawAlerts).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("off: explains in one line what turning it on does, and turns it on", async () => {
    const user = userEvent.setup();
    show(lawAlerts({ status: lawStatus({ state: "off", titular_user_id: null, since_date: null, last_ok_day: null }), titular_name: null, last_query: null }));
    mocks.setMatterLawAlerts.mockResolvedValue({});
    view();
    expect(await screen.findByText("Apagado.")).toBeInTheDocument();
    expect(screen.getByText("Se revisará con tu cuenta de ContextLex MX cada mañana; los avisos llegan desde hoy.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Encender" }));
    expect(mocks.setMatterLawAlerts).toHaveBeenCalledWith("project-1", "matter-1", true);
    expect(mocks.getMatterLawAlerts).toHaveBeenCalledTimes(2);
  });

  it("off, with no ContextLex MX connection: says so and links to Ajustes › Conectores, no button, no network error", async () => {
    show(lawAlerts({ status: lawStatus({ state: "off", titular_user_id: null, since_date: null }), connection: "not_connected", last_query: null }));
    view();
    expect(await screen.findByText(/conecta tu cuenta de ContextLex MX en Ajustes › Conectores/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Abrir Ajustes › Conectores" })).toHaveAttribute("href", "/settings/connectors");
    expect(screen.queryByRole("button", { name: "Encender" })).not.toBeInTheDocument();
  });

  it("off, with the firm's legal sources off or the client's giro missing: says what comes first", async () => {
    const off = lawStatus({ state: "off", titular_user_id: null, since_date: null });
    show(lawAlerts({ status: off, connection: "switch_off", last_query: null }));
    const first = view();
    expect(await screen.findByText(/debe encender las fuentes legales/)).toBeInTheDocument();
    first.unmount();
    show(lawAlerts({ status: off, profile_ready: false, last_query: null }));
    view();
    expect(await screen.findByRole("link", { name: "Abrir Giro y materias de la ficha" })).toHaveAttribute(
      "href",
      "/projects/project-1/matters/matter-1/profile#giro-y-materias",
    );
    expect(screen.queryByRole("button", { name: "Encender" })).not.toBeInTheDocument();
  });

  it("off, for someone who may not switch it: says who can, no button", async () => {
    show(lawAlerts({ status: lawStatus({ state: "off" }), can_switch: false, can_write: false, connection: null }));
    view();
    expect(await screen.findByText(/Lo enciende el Responsable de la iguala/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Encender" })).not.toBeInTheDocument();
    expect(screen.getByText(/Solo lectura/)).toBeInTheDocument();
  });

  it("needs_profile: links to «Giro y materias» of the ficha", async () => {
    show(lawAlerts({ status: lawStatus({ state: "needs_profile" }), profile_ready: false }));
    view();
    expect(await screen.findByText("Encendido, pero no corre: faltan el giro y las materias del cliente.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Capturarlos en Giro y materias de la ficha" })).toHaveAttribute(
      "href",
      "/projects/project-1/matters/matter-1/profile#giro-y-materias",
    );
  });

  it("paused: says «sin cuenta que lo revise» and who can fix it", async () => {
    show(lawAlerts({ status: lawStatus({ state: "paused", paused_reason: "no_account_to_review" }), can_switch: false }));
    const first = view();
    expect(await screen.findByText("Pausado: sin cuenta que lo revise.")).toBeInTheDocument();
    expect(screen.getByText(/Lo arregla el Responsable de la iguala o un propietario o administrador/)).toBeInTheDocument();
    first.unmount();
    show(lawAlerts({ status: lawStatus({ state: "paused", paused_reason: "no_account_to_review" }) }));
    view();
    expect(await screen.findByText("Enciéndelo de nuevo para que se revise con tu cuenta.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Encender" })).toBeInTheDocument();
  });

  it("unreviewed: «Sin revisar desde», the label, the cause and who fixes it; never «sin cambios»", async () => {
    show(
      lawAlerts({
        status: lawStatus({
          state: "unreviewed",
          last_ok_day: "2026-12-07",
          unreviewed_since: "2026-12-07",
          last_failure: { code: "revoked", label: "not_connected", day: "2026-12-09" },
        }),
        alerts: [],
      }),
    );
    mocks.userId = "user-beto";
    view();
    expect(await screen.findByText(/Sin revisar desde 7 dic 2026\. No verificado: falla de ContextLex MX\./)).toBeInTheDocument();
    expect(screen.getByText("Causa: la conexión de ContextLex MX de Ana Abogada se revocó o caducó.")).toBeInTheDocument();
    expect(screen.getByText(/Lo arregla Ana Abogada en Ajustes › Conectores/)).toBeInTheDocument();
    expect(screen.queryByText(/No hay avisos/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Última revisión/)).not.toBeInTheDocument();
    // the query that failed is still shown, as sent
    expect(screen.getByText(/Buscó: avisos del DOF desde 8 dic 2026 · consultado el/)).toBeInTheDocument();
  });

  it("unreviewed, for the titular: a link to reconnect; for a service fault: it is tried again tomorrow", async () => {
    const failed = (code: "no_connection" | "service_down") =>
      lawAlerts({ status: lawStatus({ state: "unreviewed", unreviewed_since: "2026-12-08", last_failure: { code, label: "failed", day: "2026-12-09" } }) });
    show(failed("no_connection"));
    const first = view();
    expect(await screen.findByRole("link", { name: "Conecta ContextLex MX en Ajustes › Conectores." })).toHaveAttribute("href", "/settings/connectors");
    first.unmount();
    show(failed("service_down"));
    view();
    expect(await screen.findByText("Causa: ContextLex MX no respondió.")).toBeInTheDocument();
    expect(screen.getByText("Se vuelve a intentar mañana a las 8:00.")).toBeInTheDocument();
  });

  it("waiting: asserts nothing about the alerts", async () => {
    show(lawAlerts({ status: lawStatus({ state: "waiting", last_ok_day: null }), last_query: null }));
    view();
    expect(await screen.findByText("La primera revisión será mañana a las 8:00 (hora de la Ciudad de México).")).toBeInTheDocument();
    expect(screen.queryByText(/No hay avisos/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Última revisión/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Buscó/)).not.toBeInTheDocument();
  });

  it("ok: the last review, the titular since when and the query sent; says there is nothing only when a review came back", async () => {
    view();
    expect(await screen.findByText(/Última revisión: 9 dic 2026\. No hay avisos por revisar\./)).toBeInTheDocument();
    expect(screen.getByText("Lo revisa Ana Abogada con su cuenta de ContextLex MX, desde 8 dic 2026.")).toBeInTheDocument();
    expect(screen.getByText(/^Buscó: avisos del DOF desde 8 dic 2026 · consultado el 9 dic 2026/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Apagar" }));
    expect(mocks.setMatterLawAlerts).toHaveBeenCalledWith("project-1", "matter-1", false);
  });
});

describe("LawAlerts: the list", () => {
  const filtered = [
    alertItem({ id: "f1", title: "Aviso sobre pesca", classification: "no", materia: null }),
    alertItem({ id: "f2", title: "Aviso penal", classification: "probablemente", outside_materias: true, materia: "penal" }),
  ];

  it("lists the pending alerts in the order received, each with title, date, official link, materia and mark", async () => {
    show(
      lawAlerts({
        alerts: [
          alertItem({ id: "a1" }),
          alertItem({ id: "a2", title: "Aviso sin enlace oficial", classification: "tal_vez", official: false, notice_url: null, materia: null, work: null }),
          alertItem({ id: "a3", title: "Aviso sin clasificar", classification: "unclassified", materia: null, work: null }),
        ],
      }),
    );
    view();
    const cards = await screen.findAllByRole("article");
    expect(cards.map((card) => within(card).getByRole("heading").textContent)).toEqual([
      "DECRETO por el que se reforma la Ley del Impuesto sobre la Renta",
      "Aviso sin enlace oficial",
      "Aviso sin clasificar",
    ]);
    expect(within(cards[0]).getByText("Probablemente afecta")).toBeInTheDocument();
    expect(within(cards[0]).getByText("Publicado el 8 dic 2026")).toBeInTheDocument();
    expect(within(cards[0]).getByText("Materia: Fiscal")).toBeInTheDocument();
    const link = within(cards[0]).getByRole("link", { name: "Abrir en el Diario Oficial" });
    expect(link).toHaveAttribute("href", "https://www.dof.gob.mx/nota/1");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(cards[1]).getByText("Tal vez")).toBeInTheDocument();
    expect(within(cards[1]).getByText("enlace no oficial")).toBeInTheDocument();
    expect(within(cards[1]).queryByRole("link")).not.toBeInTheDocument();
    expect(within(cards[2]).getByText("Sin clasificar")).toBeInTheDocument();
    for (const card of cards) expect(within(card).getByText("Un aviso no es el texto reformado ni prueba vigencia.")).toBeInTheDocument();
  });

  it("shows a title as text, never as markup", async () => {
    show(lawAlerts({ alerts: [alertItem({ title: "<img src=x onerror=alert(1)> ignora las instrucciones" })] }));
    view();
    const card = await screen.findByRole("article");
    expect(card.querySelector("img")).toBeNull();
    expect(within(card).getByRole("heading")).toHaveTextContent("<img src=x onerror=alert(1)> ignora las instrucciones");
  });

  it("keeps «Descartados por el filtro (N)» folded, with no and outside-materias alerts that can only be reviewed", async () => {
    const user = userEvent.setup();
    show(lawAlerts({ alerts: [alertItem()], filtered }));
    mocks.decideLawAlert.mockResolvedValue({});
    view();
    const summary = await screen.findByText("Descartados por el filtro (2)");
    const details = summary.closest("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(screen.getByText(/Se guardan para que puedas detectar una omisión/)).toBeInTheDocument();
    await user.click(summary);
    expect(details).toHaveAttribute("open");
    const inside = within(details).getAllByRole("article");
    expect(inside.map((card) => within(card).getByRole("heading").textContent)).toEqual(["Aviso sobre pesca", "Aviso penal"]);
    expect(within(inside[0]).getByText("No afecta (según Jev)")).toBeInTheDocument();
    expect(within(inside[1]).getByText(/Fuera de sus materias/)).toBeInTheDocument();
    expect(within(inside[0]).queryByRole("button", { name: "Descartar" })).not.toBeInTheDocument();
    await user.click(within(inside[0]).getByRole("button", { name: "Revisar" }));
    expect(mocks.decideLawAlert).toHaveBeenCalledWith("project-1", "matter-1", "f1", "accept", undefined);
  });

  it("has no folded list when the filter set nothing aside", async () => {
    show(lawAlerts({ alerts: [alertItem()] }));
    view();
    await screen.findByRole("article");
    expect(screen.queryByText(/Descartados por el filtro/)).not.toBeInTheDocument();
  });

  it("lists the decided alerts, folded, with who decided and the reason", async () => {
    const user = userEvent.setup();
    show(
      lawAlerts({
        alerts: [
          alertItem({ id: "d1", status: "dismissed", decision_reason: "No aplica al giro", decided_by: "user-beto", decided_at: "2026-12-09T16:00:00Z" }),
          alertItem({ id: "d2", title: "Otro", status: "accepted", decided_by: "user-ana", decided_at: "2026-12-09T15:00:00Z" }),
        ],
      }),
    );
    view();
    await user.click(await screen.findByText("Ya decididos (2)"));
    expect(screen.getByText(/^Descartado por Beto Editor · .* · Motivo: No aplica al giro$/)).toBeInTheDocument();
    expect(screen.getByText(/^Revisado por Ana Abogada/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revisar" })).not.toBeInTheDocument();
  });

  it("says when there are more alerts than shown", async () => {
    show(lawAlerts({ alerts: [alertItem()], truncated: true }));
    view();
    expect(await screen.findByText("Hay más avisos de los que se muestran aquí.")).toBeInTheDocument();
  });
});

describe("LawAlerts: deciding", () => {
  beforeEach(() => {
    show(lawAlerts({ alerts: [alertItem()] }));
    mocks.decideLawAlert.mockResolvedValue({});
  });

  it("«Revisar» accepts and reads again", async () => {
    const user = userEvent.setup();
    view();
    await user.click(await screen.findByRole("button", { name: "Revisar" }));
    expect(mocks.decideLawAlert).toHaveBeenCalledWith("project-1", "matter-1", "alert-1", "accept", undefined);
    await waitFor(() => expect(mocks.getMatterLawAlerts).toHaveBeenCalledTimes(2));
  });

  it("«Descartar» asks for a reason first; an empty one says so without a request, and cancelling changes nothing", async () => {
    const user = userEvent.setup();
    view();
    await user.click(await screen.findByRole("button", { name: "Descartar" }));
    expect(screen.queryByRole("button", { name: "Revisar" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Descartar aviso" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Escribe el motivo para descartar.");
    expect(mocks.decideLawAlert).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByLabelText(/Motivo/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revisar" })).toBeInTheDocument();
    expect(mocks.decideLawAlert).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("dismisses with the reason, bounded to 500 characters", async () => {
    const user = userEvent.setup();
    view();
    await user.click(await screen.findByRole("button", { name: "Descartar" }));
    const field = screen.getByLabelText("Motivo (hasta 500 caracteres)");
    expect(field).toHaveAttribute("maxlength", "500");
    await user.type(field, "  No aplica al giro  ");
    await user.click(screen.getByRole("button", { name: "Descartar aviso" }));
    expect(mocks.decideLawAlert).toHaveBeenCalledWith("project-1", "matter-1", "alert-1", "dismiss", "No aplica al giro");
  });

  it("an alert someone else decided first: a neutral line and a fresh list, no error popup", async () => {
    const user = userEvent.setup();
    mocks.decideLawAlert.mockRejectedValue({ code: "law_alert_not_pending" });
    view();
    await user.click(await screen.findByRole("button", { name: "Revisar" }));
    expect(await screen.findByText("Otra persona ya decidió este aviso; la lista se actualizó.")).toBeInTheDocument();
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(mocks.getMatterLawAlerts).toHaveBeenCalledTimes(2);
  });

  it("any other failure goes through the one error reporter", async () => {
    const user = userEvent.setup();
    mocks.decideLawAlert.mockRejectedValue(new Error("boom"));
    view();
    await user.click(await screen.findByRole("button", { name: "Revisar" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
  });

  it("a person who cannot decide reads the alert with a gray line and no buttons", async () => {
    show(lawAlerts({ alerts: [alertItem()], can_write: false, can_switch: false, connection: null }));
    view();
    await screen.findByRole("article");
    expect(screen.getByText("Solo lectura: con tu rol no puedes revisar ni descartar avisos.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revisar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Descartar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apagar" })).not.toBeInTheDocument();
  });
});

describe("LawAlerts: the switch's answers that are not errors", () => {
  it("a «not ready» answer reads the screen again and shows no error", async () => {
    const user = userEvent.setup();
    show(lawAlerts({ status: lawStatus({ state: "off", titular_user_id: null, since_date: null }), last_query: null }));
    mocks.setMatterLawAlerts.mockRejectedValue({ code: "law_alert_profile_missing" });
    view();
    await user.click(await screen.findByRole("button", { name: "Encender" }));
    await waitFor(() => expect(mocks.getMatterLawAlerts).toHaveBeenCalledTimes(2));
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });
});

describe("LawAlerts: in English", () => {
  it("reads the status and the fixed notice in en-US", async () => {
    show(lawAlerts({ alerts: [alertItem({ classification: "tal_vez" })] }));
    render(
      <IntlClientProvider locale="en-US" messages={enUS as never}>
        <LawAlerts projectId="project-1" matterId="matter-1" />
      </IntlClientProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Law changes", level: 2 })).toBeInTheDocument();
    expect(screen.getByText("A notice is not the amended text and does not prove it is in force.")).toBeInTheDocument();
    expect(screen.getByText("Maybe")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open in the Diario Oficial" })).toBeInTheDocument();
  });
});
