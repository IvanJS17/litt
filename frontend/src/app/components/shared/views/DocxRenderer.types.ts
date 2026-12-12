export type DocxMode = "view" | "edit" | "suggesting";

export interface DocxSaveState {
    ready: boolean;
    dirty: boolean;
    status: "idle" | "saving" | "saved" | "error";
    error: string | null;
    /** The reader may edit; only then does the title row offer Save. */
    editable?: boolean;
    /** Save the open edits as one new version (the Save button). */
    save?: () => Promise<void>;
}

/** The `w:id`s of one Mike edit's insertion and deletion halves. */
export interface DocxRevisionIds {
    ins?: string | null;
    del?: string | null;
    /** Every id the edit carries, where known: an added paragraph's mark and its words. */
    all?: readonly string[] | null;
}

export interface DocxSurface {
    content: HTMLElement;
    scroll: HTMLElement;
    /** Activate and reveal a tracked change using the native review highlight. */
    activateRevision?: (ids: DocxRevisionIds) => boolean;
    /** Dismiss only the revision activated by this viewer. */
    clearRevisionHighlight?: () => void;
    /** Highlight and reveal a citation without moving the reader's selection. */
    selectText?: (text: string) => boolean;
    /** Clear the citation highlight without removing document content. */
    clearTextSelection?: () => void;
    exportDocx?: () => Promise<ArrayBuffer>;
}

export interface DocxRendererProps {
    bytes: ArrayBuffer;
    mode: DocxMode;
    /** False hides formatting controls and enforces native read-only mode without reloading. */
    toolbarVisible?: boolean;
    /**
     * The reader may not change this document at all. Without it, a hidden
     * toolbar is only the reader's own guard against typing by accident, which
     * a deliberate act (deciding a tracked change) lifts for as long as it takes.
     */
    readOnly?: boolean;
    filename?: string;
    author?: string;
    onChange?: () => void;
    /** The reader accepted or rejected a tracked change in the document; `ids` are all its revision ids. */
    onRevisionsResolved?: (ids: string[], verb: "accept" | "reject") => void;
    onSave?: (bytes?: ArrayBuffer) => void;
    onReady: (surface: DocxSurface) => void;
    onError: () => void;
    /** The editor refused to open the file, so it holds no edits. May follow `onReady`. */
    onRefused: () => void;
}

export interface DocxCloseGuard {
    hasUnsavedChanges: () => boolean;
    prepareClose: () => Promise<boolean>;
    /** Drops the unsaved edits (nothing asks again, nothing saves on close). Returns the way back, for a move that did not happen. */
    discard: () => (() => void) | void;
}
