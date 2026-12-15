# Glosario de la interfaz (es-MX)

> **Estado: aprobado por Iván el 2026-11-07.** Lo puede ajustar cuando lo vea en
> pantalla; un cambio de término se aplica en los dos catálogos y en esta tabla.

Términos fijos para traducir la interfaz de LiTT del inglés (`messages/en-US.json`,
la fuente) al español de México (`messages/es-MX.json`). Un término se traduce
siempre igual en la web y en Word.

## Trato

Se trata al usuario de **tú** («Guarda tus cambios», «Elige tu idioma»), como ya
hacen las piezas propias de LiTT. No se usa «usted».

## Estilo

Reglas cortas, sacadas de lo que ya hace el catálogo:

- Verbos directos de trato «tú»: «Escribe», no «Ingresa»; «Pide», no «Solicita».
- Pretérito simple, no perfecto compuesto: «expiró», no «ha expirado».
- Sin calcos del inglés: nada de «proporcionada» («la información que diste») ni de «en su lugar» cuando solo calca *in place* o *instead* y sobra. Un uso legítimo sí se queda: «No se usa otra llave en su lugar».
- «app», no «aplicación» («tu app de autenticación», «la app web»). «Aplicación» solo dentro de un nombre propio.
- Quitar algo sin borrarlo para siempre es «Quita» / «Quitar» (*Remove*): «Quita uno primero», «Quitar el criterio». «Borra» / «Borrar» y «Elimina» / «Eliminar» (*Delete*) solo cuando se borra para siempre. Como ya hace el catálogo: «Borrar» para un elemento que el usuario creó (un caso, un borrador); «Eliminar» para la cuenta, un usuario o un comprobante («usuario eliminado», «comprobante de eliminación»).
- «correo» basta cuando el contexto es claro; no se repite «correo electrónico» en cada mensaje.
- «verificación en dos pasos», no «verificación de dos factores».
- Frases cortas.
- Elipsis: … (un carácter).

## Términos

| Inglés | Español (es-MX) | Nota |
|---|---|---|
| matter | asunto | Plural: asuntos. |
| request (of a retainer matter) | solicitud | Lo que el cliente pide dentro de una iguala. Plural: solicitudes. |
| retainer (matter) | iguala | El asunto de servicio continuo de un cliente; solo estos asuntos reciben solicitudes. |
| negotiation round | ronda de negociación | Una versión de documento ligada a una solicitud; el número de rondas mide el esfuerzo, nunca horas. |
| request type | tipo de solicitud | Catálogo editable por despacho. |
| client portal | portal del cliente | La página donde una persona autorizada del cliente entra con su cuenta, pregunta a Donna y lee las piezas. |
| connected app (of the client) | app conectada | Claude, ChatGPT u otra app de IA que el cliente conectó a su portal («Apps conectadas»). Se le quita el acceso, no se «borra». |
| unreviewed draft (of the client) | borrador sin revisar | Lo que el cliente redacta con su app y manda al abogado: no es postura del despacho hasta que el abogado lo revisa. |
| piece (marked for the client) | pieza | Un documento, en la versión que el despacho marcó «para el cliente», o una respuesta del abogado guardada como pieza. Plural: piezas. Donna responde solo con ellas. |
| client profile | ficha del cliente | Los datos del cliente de una iguala, cada uno con su cita. |
| fact (of the client profile) | dato | Plural: datos. Un contrato, una fecha, un poder, una obligación u otro. |
| awaiting confirmation | por confirmar | Dato capturado que ningún abogado ha confirmado. |
| confirmed | confirmado | Un abogado lo confirmó contra la cita. |
| out of date (stale) | obsoleto | El texto citado cambió o ya no existe; el dato no cuenta como confirmado. |
| deadline radar | radar de vencimientos | Fechas calculadas por código a partir de datos confirmados; ayuda de planeación, no un término legal. |
| to review (radar) | por revisar | Vencimiento sin fecha calculada, p. ej. un aviso en días hábiles. |
| dismiss (radar item) | descartar | Exige un motivo. |
| workspace | espacio de trabajo | |
| tabular review | revisión tabular | |
| playbook | playbook | Se queda en inglés; plural: playbooks. |
| skill | skill | The product word in both languages (was «workflow» / «flujo de trabajo»); masculine in Spanish, plural «skills». |
| BYOK (bring your own key) | Mis llaves de IA | La interfaz nunca dice «BYOK» ni «llaves propias (BYOK)»; son «Mis llaves de IA» (las de cada persona, en Ajustes) y «Llaves del despacho» (en Ajustes del despacho). |
| organization | despacho | Un solo nombre en la interfaz: «despacho», no «organización» (Ajustes → Mis despachos, «Salir del despacho»). Solo cambian las etiquetas, nunca las claves ni los identificadores. Los Términos y el Aviso de privacidad son textos legales y no se tocan. |
| firm | despacho | Igual que *organization*. |
| add-in (Word) | complemento | «el complemento de Word». |
| add-ons (flujos de trabajo) | extensiones | Femenino: «las extensiones». No confundir con el complemento de Word. |
| snapshot (de un flujo) | versión publicada | |
| tracked changes / redline (la función) | control de cambios | |
| tracked change (cada cambio) | cambio marcado | Plural: cambios marcados. Nunca «cambio de control de cambios». |
| Personal (workspace) | Personal | Es el nombre del espacio de trabajo y se queda así. |
| rule suggestion (AI) | sugerencia de reglas | La IA sugiere qué reglas verificadas del catálogo podrían aplicar a un cliente; siempre «sin verificar» y aceptar no activa nada. |
| accept (a suggestion) | aceptar | Abre el formulario de activación de la regla; no la activa. |
| rule proposal (AI) | propuesta de regla nueva | La IA propone, a partir de un texto de ley, una obligación como borrador «sin verificar»; no se puede encender y legal la verifica antes de que un cambio la agregue al catálogo. |
| send to legal | enviar a legal | Solo registra el envío y descarga un archivo para el usuario; LiTT no recibe nada. |
| deployment key | Llave de la plataforma | Nombre aprobado por el dueño (12-nov). La llave que ofrece la plataforma, no la de la persona ni la del despacho. |
| organization key | Llave del despacho | En los textos de llaves (chip del chat, selector, Ajustes) se dice «despacho», igual que en Ajustes del despacho → Llaves del despacho. |
| your own key | Mi llave | En el chip del chat y el selector: «Mi llave», «Llave del despacho», «Llave de la plataforma». |
| operator endpoint | modelo propio de la plataforma | El modelo que la plataforma sirve por su cuenta. |
| OpenAI-compatible endpoint | Endpoint compatible con OpenAI | En la lista de proveedores de llaves; «OpenAI» es la marca y se queda. |

## Lo que no se traduce

Contenido jurídico (playbooks, reglas, plantillas y fuentes), respuestas y
prompts de la IA, documentos y nombres de archivo del usuario, textos de
formación capturados por personas, nombres de modelos y proveedores, valores
técnicos (IDs, códigos, *Request ID*) y valores de enumeraciones guardados en la
base: de estos últimos solo se traduce la etiqueta que se muestra.
