"use client";

import { useEffect, useState } from "react";
import { Scale } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReviewedFoundation } from "@mike/contracts";
import { ModalUI, ReviewFoundationsModalUI, TextButtonUI } from "@mike/ui";
import { getReviewFoundationsAvailability, reviewDocumentFoundations } from "@/app/lib/mikeApi";
import { CaseView } from "../assistant/CaseView";
import { useResolvedPanelDocument } from "../assistant/useResolvedPanelDocument";
import type { PanelDocument } from "./types";

/** The article of a reviewed citation as a source document: read again, never stored. */
function articleDocument(item: ReviewedFoundation, title: string): PanelDocument {
    return {
        document_id: item.document_id as string,
        title,
        type: "legislation",
        provider: "contextlex_mx",
        metadata: [],
        quotes: [],
    };
}

/**
 * «Revisar fundamentos» in the document view. Shown only where the workspace
 * has legal sources on; pressing it opens the notice that the whole text goes
 * to ContextLex MX, and nothing is sent before the person confirms it. An
 * article of the result opens with the same read-again mechanism as a cited
 * provision.
 */
export function ReviewFoundationsButton({
    documentId,
    compact,
}: {
    documentId: string;
    compact: boolean;
}) {
    const t = useTranslations();
    const [offered, setOffered] = useState<string | null>(null);
    const [open, setOpen] = useState(false);
    const [article, setArticle] = useState<PanelDocument | null>(null);

    useEffect(() => {
        let cancelled = false;
        void getReviewFoundationsAvailability(documentId)
            .then((available) => {
                if (!cancelled) setOffered(available ? documentId : null);
            })
            .catch(() => {
                // Not offered on a guess.
                if (!cancelled) setOffered(null);
            });
        return () => {
            cancelled = true;
        };
    }, [documentId]);

    if (offered !== documentId) return null;
    const label = t("legalSources.review.action");
    return (
        <>
            <TextButtonUI
                size={compact ? "icon-xs" : "sm"}
                aria-label={label}
                title={label}
                onClick={() => setOpen(true)}
            >
                <Scale aria-hidden="true" className="h-3.5 w-3.5" />
                <span className={compact ? "sr-only" : undefined}>{label}</span>
            </TextButtonUI>
            {open && (
                <ReviewFoundationsModalUI
                    open
                    sheet
                    onClose={() => setOpen(false)}
                    onReview={() => reviewDocumentFoundations(documentId)}
                    onOpenProvision={(item) =>
                        setArticle(
                            articleDocument(
                                item,
                                [
                                    item.article ? t("legalSources.review.article", { article: item.article }) : null,
                                    item.law,
                                ]
                                    .filter(Boolean)
                                    .join(" · ") || item.citation,
                            ),
                        )
                    }
                />
            )}
            {article && (
                <ModalUI
                    open
                    sheet
                    size="xl"
                    className="h-[80vh]"
                    ariaLabel={article.title}
                    breadcrumbs={[article.title]}
                    onClose={() => setArticle(null)}
                >
                    <ArticleView document={article} />
                </ModalUI>
            )}
        </>
    );
}

/** The article read again with the viewer's own connection, as a cited provision is. */
function ArticleView({ document }: { document: PanelDocument }) {
    const { document: resolved, isLoading, error, retry } = useResolvedPanelDocument(document);
    return <CaseView document={resolved} isLoading={isLoading} error={error} onRetry={retry} />;
}
