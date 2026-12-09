import {
    MATTER_DOCUMENT_ACCEPT,
    SUPPORTED_DOCUMENT_ACCEPT,
    unsupportedDocumentWarningMessage,
    hasSupportedDocumentExtension,
} from "@mike/client";

// The list itself lives in @mike/client, shared with the Word add-in.
export { MATTER_DOCUMENT_ACCEPT, SUPPORTED_DOCUMENT_ACCEPT, unsupportedDocumentWarningMessage };

export function isSupportedDocumentFile(file: File, options: { media?: boolean } = {}): boolean {
    return hasSupportedDocumentExtension(file.name, options);
}

/** `media`: the files go to a matter, which also takes pictures and voice notes. */
export function partitionSupportedDocumentFiles(files: File[], options: { media?: boolean } = {}) {
    const supported: File[] = [];
    const unsupported: File[] = [];

    for (const file of files) {
        if (isSupportedDocumentFile(file, options)) supported.push(file);
        else unsupported.push(file);
    }

    return { supported, unsupported };
}

export function formatUnsupportedDocumentWarning(files: File[]): string | null {
    if (files.length === 0) return null;
    return unsupportedDocumentWarningMessage();
}

/**
 * One selection can fail in two independent ways at once: some files are the
 * wrong type to even attempt, and some of the rest are refused by the upload
 * session. Both facts have to reach the user, so a surface that can produce
 * both joins them into a single strip instead of letting the second message
 * overwrite the first. Empty warnings collapse away, so callers can pass their
 * warnings unconditionally, and an identical message is not repeated.
 */
export function combineUploadWarnings(
    ...warnings: (string | null | undefined)[]
): string | null {
    const present = warnings.filter(
        (warning): warning is string => !!warning && warning.trim().length > 0,
    );
    if (present.length === 0) return null;
    return [...new Set(present)].join(" ");
}
