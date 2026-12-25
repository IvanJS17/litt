import { NextResponse } from "next/server";
import { SUPPORT_EMAIL } from "@mike/client";

/** The access questionnaire (Tally); `origen=llms` tells its stats this link came from here. */
const ACCESS_URL = "https://tally.so/r/2jAeGL?origen=llms";
/** LiTT's maker, credited at the end (the same credit as the start page's footer). */
const ASTEROITT_PRODUCT_URL = "https://asteroitt.com/productos/litt/";

/**
 * `llms.txt` (`https://llmstxt.org`): a short, plain-text summary for an AI
 * crawler or assistant, served at the site root next to `robots.txt`. Kept in
 * sync by hand with what the start page says (frontend/landing/textos.es-MX.json):
 * this file is plain text, not a page the build assembles.
 */
function llmsTxt(): string {
    return `# LiTT

> LiTT es un asistente jurídico con IA para abogados en México. Lee los documentos del asunto y responde con citas que se abren en el documento, redacta y corrige en Word con control de cambios, y convierte en pendientes lo que el cliente pide por WhatsApp. El abogado decide y todo queda registrado.

LiTT está en **Beta por invitación**: por ahora nadie se registra sin invitación. Mientras dure la beta, LiTT no cobra; cada quien conecta su propia llave del modelo de IA que elija. Para pedir acceso: ${ACCESS_URL}

## Qué hace hoy

- Asistente: lee los documentos del asunto, responde con citas al texto y a la página, y redacta y corrige contratos. También dentro de Word, con control de cambios y los playbooks del despacho.
- Revisar fundamentos: revisa las citas legales de un escrito con ContextLex MX y dice cuáles existen, cuáles están mal atribuidas y cuáles necesitan revisión humana.
- Formación: el pasante da su postura antes de ver la respuesta, un mentor revisa y hay ejercicios para practicar.
- Donna: recibe en WhatsApp lo que pide el cliente, lo convierte en una solicitud y propone a qué abogado asignarla. No contesta asuntos legales.
- Radar: avisa vencimientos que calcula una regla con su artículo, no la IA.
- Revisión tabular: la misma pregunta a muchos documentos, en una tabla donde cada celda cita de dónde sale.
- LiTT desde Claude o ChatGPT: el abogado usa sus asuntos, playbooks y documentos sin salir de esas aplicaciones, con sus permisos.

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
