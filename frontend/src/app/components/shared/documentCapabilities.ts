import type { PanelDocument, PanelDocumentType } from "./types";

/**
 * A document read from a legal source (ContextLex MX) rather than uploaded to
 * LiTT says so on the wire (`SourceDocument.provider`). The web app treats
 * every such document the same way: no permissions, versions, editing,
 * renaming or file download; a text view instead of a file viewer; and a body
 * that is read again, through the viewer's own connection, when it opens.
 * Documents of these types are recognised even without the field, which no
 * upload ever has.
 */
const EXTERNAL_SOURCE_TYPES: ReadonlySet<string> = new Set<PanelDocumentType>([
    "case",
    "legislation",
    "legal_research",
]);

export type LegalSourceIconKind = "case" | "legislation";

export function isExternalSourceType(type: string | null | undefined): boolean {
    return !!type && EXTERNAL_SOURCE_TYPES.has(type);
}

/** Whether a panel document (if any) was read from a source rather than uploaded. */
export function isExternalSourceDocument(document: PanelDocument | null | undefined): boolean {
    return !!document && documentCapabilities(document).external;
}

/** The legal-source icon for a document type, or null for file types. */
export function legalSourceIconKind(
    type: string | null | undefined,
): LegalSourceIconKind | null {
    if (type === "case" || type === "legislation") return type;
    return type === "legal_research" ? "legislation" : null;
}

export type DocumentCapabilities = {
    /** Read from a source, not uploaded. */
    external: boolean;
    /**
     * The document has no body yet: a citation carries only the reference and
     * the panel reads the text again when it opens.
     */
    hydrateOnOpen: boolean;
    /**
     * Quotes were verified word for word against the source's text, so they
     * are highlighted exactly; otherwise the tolerant letters-only match applies.
     */
    exactQuotes: boolean;
    legalIcon: LegalSourceIconKind | null;
};

export function documentCapabilities(document: PanelDocument): DocumentCapabilities {
    const external = !!document.provider || isExternalSourceType(document.type);
    return {
        external,
        hydrateOnOpen:
            external &&
            !document.subdocuments?.some(
                (subdocument) => !!subdocument.html || !!subdocument.text,
            ),
        exactQuotes: document.quote_verification === "exact",
        legalIcon: legalSourceIconKind(document.type),
    };
}
