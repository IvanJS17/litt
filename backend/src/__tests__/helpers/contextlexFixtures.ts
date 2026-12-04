// Synthetic answers shaped like ContextLex MX's contracts (get_provision,
// get_jurisprudence, validate_citation). No text here is real law and no call
// to the real service is ever made.

export const CONTEXTLEX_URL = "https://contextlex.test/mcp";
export const WORK = "/akn/mx/act/ley-ejemplo/2020-01-01";
export const EXPRESSION = `${WORK}/spa@2024-01-01`;
export const OFFICIAL_URL = "https://www.diputados.gob.mx/LeyesBiblio/pdf/EJEMPLO.pdf";
export const ARTICLE_TEXT =
  "Son causas de rescisión de la relación de trabajo sin responsabilidad para el patrón:";
export const FULL_TEXT = `${ARTICLE_TEXT}\nI. Engañarlo el trabajador con certificados falsos.\nII. Incurrir en faltas de probidad.`;

export function provisionPayload(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    provision_id: "p-1",
    instrument_id: "11111111-1111-4111-8111-111111111111",
    expression_id: "e-1",
    work: WORK,
    expression: EXPRESSION,
    eid: "art_47",
    uri: `${EXPRESSION}/~art_47`,
    kind: "article",
    label: "Artículo 47",
    hierarchy: ["Título Segundo"],
    text: ARTICLE_TEXT,
    full_text: FULL_TEXT,
    descendants: [],
    effective_from: "2024-01-01",
    effective_to: null,
    published_at: "2023-12-01",
    official_publication_url: OFFICIAL_URL,
    source_url: OFFICIAL_URL,
    source_role: "official_publication",
    warnings: [],
    ...over,
  };
}

export function jurisprudencePayload(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    registro_digital: 2031234,
    clave_tesis: "1a./J. 1/2024",
    rubro: "RESCISIÓN DE LA RELACIÓN DE TRABAJO. REQUISITOS DEL AVISO.",
    texto: "El aviso de rescisión debe contener la fecha y la causa de la separación.",
    precedentes: "Contradicción de tesis 1/2023.",
    published_at: "2024-02-02",
    source: { name: "Semanario Judicial de la Federación (SCJN)", official_url: "https://sjf2.scjn.gob.mx/detalle/tesis/2031234" },
    ...over,
  };
}

/** A tool result as the MCP client hands it over. */
export function mcpResult(payload: Record<string, unknown>): Record<string, unknown> {
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload };
}

export function mcpCall(
  toolName: string,
  args: Record<string, unknown>,
  payload: Record<string, unknown>,
  over: Record<string, unknown> = {},
) {
  return {
    connectorId: "connector-1",
    serverUrl: CONTEXTLEX_URL,
    toolName,
    arguments: args,
    result: mcpResult(payload),
    truncated: false,
    ...over,
  };
}
