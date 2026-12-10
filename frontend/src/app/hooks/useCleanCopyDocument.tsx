"use client";

import { useCallback, useRef } from "react";
import { useTranslations } from "next-intl";
import type { DocumentConversionResult } from "@mike/contracts";
import { showToast } from "@/app/components/ui/toast";
import { cleanCopyDocument } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

/**
 * «Copia limpia» from a document menu: a new Word document with every tracked
 * change accepted. `onCreated` refreshes whatever lists the new document and
 * may open it. One request at a time; a failure says why and offers a retry.
 */
export function useCleanCopyDocument({
    onCreated,
}: {
    onCreated: (result: DocumentConversionResult) => void | Promise<void>;
}): { start: (doc: { id: string }, comments: "keep" | "remove") => void } {
    const t = useTranslations();
    const busy = useRef(false);
    const start = useCallback(
        (doc: { id: string }, comments: "keep" | "remove") => {
            if (busy.current) return;
            busy.current = true;
            const run = async () => {
                try {
                    const result = await cleanCopyDocument(doc.id, comments);
                    showToast({
                        tone: "success",
                        title: t("documents.cleanCopy.created", { filename: result.filename }),
                    });
                    await onCreated(result);
                } catch (error) {
                    notifyError(error, {
                        action: t("documents.cleanCopy.create"),
                        onRetry: () => {
                            void run();
                        },
                    });
                } finally {
                    busy.current = false;
                }
            };
            void run();
        },
        [onCreated, t],
    );
    return { start };
}
