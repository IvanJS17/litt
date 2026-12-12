"use client";

// A tracked format change (font, size, bold, italic, «format like») has no document_edits row by
// design: it lives in the file and is decided in the viewer (right-click → Accept / Reject). So the
// answer that announces them says where to decide them: one minimal card per document, with «Ver».

import { EditCardUI } from "@mike/ui";
import { useTranslations } from "next-intl";
import { RESPONSE_GLASS_SURFACE } from "./messageStyles";

export function FormatChangesCard({
    count,
    canEdit,
    onView,
}: {
    count: number;
    /** The person may decide changes (`content.edit`): otherwise the sentence says they can only view. */
    canEdit: boolean;
    onView?: () => void;
}) {
    const t = useTranslations();
    return (
        <EditCardUI
            className={`${RESPONSE_GLASS_SURFACE} p-2`}
            previewContent={
                <span className="text-gray-700">
                    {canEdit ? t("assistant.formatChangesCard.canDecide", { count }) : t("assistant.formatChangesCard.viewOnly", { count })}
                </span>
            }
            onView={onView}
        />
    );
}
