"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Lock, SquarePen } from "lucide-react";
import { useTranslations } from "next-intl";
import { pillButtonUIClassName, TextButtonUI, TOUCH_TARGET_CLASS } from "@mike/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@/app/components/ui/popover";
import { getDocument } from "@/app/lib/mikeApi";

/** The IDE of a matter, on a new chat, with this document open for editing. */
export function ideEditHref(projectId: string, documentId: string): string {
    const query = new URLSearchParams({ doc: documentId, editar: "1" });
    return `/projects/${encodeURIComponent(projectId)}/assistant/chat?${query}`;
}

/**
 * «Editar en el IDE» on a matter's Word file, for whoever the IDE would offer «Editar»: the matter role and the
 * document's own `can_edit`. Everyone else gets «Solo lectura», which says why. Nothing is drawn while unknown.
 */
export function EditInIde({
    documentId,
    projectId,
    canEditContent,
    currentVersionNumber,
}: {
    documentId: string;
    projectId: string;
    canEditContent: boolean;
    /** Set while an earlier version is on show: the IDE opens the current one. */
    currentVersionNumber: number | null;
}) {
    const t = useTranslations();
    const [right, setRight] = useState<{ documentId: string; canEdit: boolean } | null>(null);
    useEffect(() => {
        if (!canEditContent) return;
        let live = true;
        getDocument(documentId)
            .then((document) => {
                if (live) setRight({ documentId, canEdit: document.can_edit === true });
            })
            .catch(() => undefined);
        return () => {
            live = false;
        };
    }, [documentId, canEditContent]);
    const canEdit = !canEditContent ? false : right?.documentId === documentId ? right.canEdit : null;
    if (canEdit === null) return null;
    if (canEdit)
        return (
            <Link
                href={ideEditHref(projectId, documentId)}
                title={
                    currentVersionNumber === null
                        ? undefined
                        : t("shared.documentSidePanel.editInIde.opensCurrent", { version: currentVersionNumber })
                }
                className={pillButtonUIClassName({ tone: "white", size: "sm", className: TOUCH_TARGET_CLASS })}
            >
                <SquarePen aria-hidden="true" className="h-3.5 w-3.5" />
                {t("shared.documentSidePanel.editInIde.action")}
            </Link>
        );
    return (
        <Popover>
            <PopoverTrigger asChild>
                <TextButtonUI size="sm" className={TOUCH_TARGET_CLASS}>
                    <Lock aria-hidden="true" className="h-3.5 w-3.5" />
                    {t("shared.documentSidePanel.editInIde.readOnly")}
                </TextButtonUI>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 text-xs leading-5">
                {/* An editor who did not upload the file is not a reader of the matter: each gets their own reason. */}
                {canEditContent
                    ? t("shared.documentSidePanel.editInIde.uploaderOnly")
                    : t("shared.documentSidePanel.editInIde.readOnlyWhy")}
            </PopoverContent>
        </Popover>
    );
}
