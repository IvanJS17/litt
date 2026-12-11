import { NextResponse } from "next/server";
import {
    ACCESS_FORM_URL,
    ASTEROITT_PRODUCT_URL,
    SUPPORT_EMAIL,
} from "@/app/components/landing/landingConstants";

/**
 * The access link this file sends an AI crawler to, distinguished in Tally's
 * own stats from the landing page's buttons (`origen=acceso`/`inhouse`/…).
 */
const ACCESS_URL = `${ACCESS_FORM_URL}?origen=llms`;

/**
 * `llms.txt` (`https://llmstxt.org`): a short, plain-text summary for an AI
 * crawler or assistant, served at the site root next to `robots.txt`. Kept
 * in sync by hand with the landing page's own copy (`landingConstants.ts`,
 * `packages/i18n/messages/es-MX.json`'s `landing.features.*`), since this
 * file is plain text, not a page `next-intl` renders.
 */
function llmsTxt(): string {
    return `# LiTT

> LiTT es un asistente jurídico con IA para despachos jurídicos chicos y medianos en México. Lee los documentos del asunto y responde citando la fuente, redacta y edita en Word, corre flujos de varios pasos y revisa cientos de documentos en una sola tabla.

LiTT está en **Beta por invitación**: por ahora nadie se registra sin invitación y el producto no se abre al público. Para solicitar acceso: ${ACCESS_URL}

## Funciones de la beta

- Asistente: un chat que lee los documentos del asunto, cita la fuente de cada respuesta, corre flujos de varios pasos y redacta y edita contratos de principio a fin. También dentro de Word, con control de cambios y los playbooks del despacho.
- Proyectos: un proyecto por asunto, con los contratos, escrituras y expedientes del caso; el asistente conserva el contexto en cada conversación y cada documento.
- Revisión tabular: la misma pregunta a cientos de documentos, devuelta en una sola tabla; cada celda cita la página y el texto de donde sale.
- Flujos y playbooks: lo que el despacho hace una y otra vez, guardado como flujo que corre con un clic; los playbooks convierten los criterios del despacho en reglas que revisan cada contrato igual.
- Fuentes legales (con ContextLex MX): el asistente consulta leyes, artículos y jurisprudencia de México, compara un artículo entre dos fechas y revisa que el artículo exista, no esté derogado y tenga texto.

## Soporte

${SUPPORT_EMAIL}

## Créditos

Hecho por Asteroitt: ${ASTEROITT_PRODUCT_URL}
`;
}

export function GET() {
    return new NextResponse(llmsTxt(), {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
}
