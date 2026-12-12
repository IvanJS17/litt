/**
 * Where «Saltar al contenido» lands. A page with a center panel of its own
 * (the project workspace: the viewer in A, the chat in B) marks it with
 * `data-skip-target`; every other page lands on <main>.
 */
export function focusSkipTarget(doc: Document, mainId: string): void {
    (doc.querySelector<HTMLElement>("[data-skip-target]") ?? doc.getElementById(mainId))?.focus();
}
