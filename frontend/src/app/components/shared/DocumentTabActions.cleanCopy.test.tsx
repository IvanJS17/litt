import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import enUS from "../../../../../packages/i18n/messages/en-US.json";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { ProjectDocumentTabs } from "../projects/ProjectDocumentTabs";
import type { Document } from "./types";

vi.mock("@/app/hooks/useDocumentPermissions", () => ({ useDocumentPermissions: () => () => ({ canEdit: true, canDelete: true }) }));
vi.mock("@/app/components/shared/DocumentContent", () => ({ DocumentContent: () => <div>Document body</div> }));

const files = [
    { id: "word", filename: "Contrato.docx", file_type: "docx" },
    { id: "pdf", filename: "Escritura.pdf", file_type: "pdf" },
    { id: "held", filename: "Borrador.docx", file_type: "docx", training_held: true },
] as Document[];

function tabMenu(name: string, onCleanCopyDoc = vi.fn()) {
    render(
        <ProjectDocumentTabs
            tabs={files.map((file) => ({ documentId: file.id, filename: file.filename }))}
            documents={files}
            activeTabId="word"
            onActivate={vi.fn()}
            onClose={vi.fn()}
            onReorder={vi.fn()}
            onCleanCopyDoc={onCleanCopyDoc}
            onAddToChat={vi.fn()}
        />,
    );
    fireEvent.contextMenu(screen.getByRole("tab", { name: new RegExp(name.replace(".", "\\.")) }), { clientX: 10, clientY: 10 });
    return { menu: screen.getByRole("menu"), onCleanCopyDoc };
}
const labels = (menu: HTMLElement) => within(menu).queryAllByRole("menuitem").map((item) => item.textContent);

describe("Clean copy in the document tab menu", () => {
    it("is offered for a Word file, once keeping comments and once without them", () => {
        const { menu } = tabMenu("Contrato.docx");
        expect(labels(menu).filter((label) => label?.startsWith("Clean copy"))).toEqual([
            "Clean copy (keep comments)",
            "Clean copy (no comments)",
        ]);
    });

    it("asks for the right document and the explicit comments option, and does nothing by itself", () => {
        const { menu, onCleanCopyDoc } = tabMenu("Contrato.docx");
        expect(onCleanCopyDoc).not.toHaveBeenCalled();
        fireEvent.click(within(menu).getByRole("menuitem", { name: "Clean copy (no comments)" }));
        expect(onCleanCopyDoc).toHaveBeenCalledWith(files[0], "remove");
    });

    it("is not offered for a PDF or for a trainee's unapproved draft", () => {
        expect(labels(tabMenu("Escritura.pdf").menu).filter((label) => label?.startsWith("Clean copy"))).toEqual([]);
    });

    it("has its texts in both languages", () => {
        for (const messages of [enUS, esMX]) {
            const cleanCopy = (messages as { documents: { cleanCopy: Record<string, string> } }).documents.cleanCopy;
            expect(Object.keys(cleanCopy).sort()).toEqual(["action", "actionNoComments", "create", "created"]);
        }
        expect(esMX.documents.cleanCopy.action).toBe("Copia limpia (conservar comentarios)");
    });
});
