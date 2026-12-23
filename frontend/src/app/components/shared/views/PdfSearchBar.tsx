"use client";

import type { KeyboardEvent, Ref } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { LIQUID_GLASS_TRANSLUCENT_CLASS } from "@mike/ui";
import { SearchBar } from "@/app/components/ui/search-bar";

type Props = {
    query: string;
    onQueryChange: (query: string) => void;
    /** 1-based number of the current match; 0 when there is none. */
    current: number;
    total: number;
    searching: boolean;
    onNext: () => void;
    onPrevious: () => void;
    onClose: () => void;
    inputRef: Ref<HTMLInputElement>;
    /** Extra classes for the position; the bar floats over the viewer. */
    className?: string;
};

const ICON_BUTTON_CLASS =
    "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-gray-600 transition-colors hover:bg-interactive-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-30 pointer-coarse:h-11 pointer-coarse:w-11";

/**
 * The viewer's own find bar: opened by Ctrl/Cmd+F while the document is open, in
 * place of the browser's (which searches the whole app and only the pages drawn).
 * Enter or the arrows go to the next match, Shift+Enter or the up arrow to the
 * previous one, Escape closes.
 */
export function PdfSearchBar({
    query,
    onQueryChange,
    current,
    total,
    searching,
    onNext,
    onPrevious,
    onClose,
    inputRef,
    className = "",
}: Props) {
    const t = useTranslations();
    const status = !query.trim()
        ? ""
        : searching
          ? t("shared.pdfView.searchSearching")
          : total === 0
            ? t("shared.pdfView.searchNoResults")
            : t("shared.pdfView.searchCount", { current, total });

    function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
        } else if (event.key === "Enter") {
            event.preventDefault();
            if (event.shiftKey) onPrevious();
            else onNext();
        } else if (event.key === "ArrowDown") {
            event.preventDefault();
            onNext();
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            onPrevious();
        }
    }

    return (
        <div
            role="search"
            data-pdf-search-bar
            onKeyDown={handleKeyDown}
            className={`absolute z-10 flex flex-wrap items-center gap-1 rounded-2xl p-1.5 sm:flex-nowrap ${LIQUID_GLASS_TRANSLUCENT_CLASS} ${className}`}
        >
            <SearchBar
                ref={inputRef}
                value={query}
                onValueChange={onQueryChange}
                size="sm"
                label={t("shared.pdfView.searchLabel")}
                placeholder={t("shared.pdfView.searchPlaceholder")}
                wrapperClassName="min-w-0 basis-full pointer-coarse:h-11 sm:flex-1 sm:basis-0"
                autoComplete="off"
                spellCheck={false}
            />
            <span
                role="status"
                aria-live="polite"
                className="min-w-[4.5rem] flex-1 whitespace-nowrap px-1 text-xs tabular-nums text-gray-600 sm:flex-none sm:text-center"
            >
                {status}
            </span>
            <button
                type="button"
                onClick={onPrevious}
                disabled={total === 0}
                aria-label={t("shared.pdfView.searchPrevious")}
                className={ICON_BUTTON_CLASS}
            >
                <ChevronUp aria-hidden="true" className="h-4 w-4" />
            </button>
            <button
                type="button"
                onClick={onNext}
                disabled={total === 0}
                aria-label={t("shared.pdfView.searchNext")}
                className={ICON_BUTTON_CLASS}
            >
                <ChevronDown aria-hidden="true" className="h-4 w-4" />
            </button>
            <button
                type="button"
                onClick={onClose}
                aria-label={t("shared.pdfView.searchClose")}
                className={ICON_BUTTON_CLASS}
            >
                <X aria-hidden="true" className="h-4 w-4" />
            </button>
        </div>
    );
}
