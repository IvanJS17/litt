"use client";

import { createContext, useContext, type ComponentProps } from "react";
import { LIQUID_GLASS_FLAT_CLASS } from "@/app/components/ui/liquid-surface";
import { cn } from "@/app/lib/utils";

/**
 * What the caller's page is laid out on: a hoja (a `PageSheet`), or the
 * window's own background (null).
 */
type PageSurface = "sheet" | null;

const PageSurfaceContext = createContext<PageSurface>(null);

/**
 * The surface of the caller's page. On a sheet its header drops the pill of
 * its buttons and its table sits on the sheet's fill: a hoja on a hoja reads
 * as clutter, not depth.
 */
export function usePageSurface() {
    return useContext(PageSurfaceContext);
}

/**
 * A whole page on one hoja, inset from the window's edges: its header,
 * toolbar and table go inside. Only the tabular review uses it, so that its
 * dense grid reads on the hoja (`--surface-sheet` with `--elevation-sheet`,
 * the flat tier) beside its chat, which is another hoja.
 *
 * Only from md up, where the sidebar sits beside it. Below md the page is the
 * window's own: no inset and no material (globals.css clears it).
 *
 * What is inside starts at its left edge, under its 1px border, so its title,
 * toolbar and table sit where those of any other page do; the sheet clips
 * that 1px.
 */
export function PageSheet({
    children,
    className,
    ...props
}: ComponentProps<"div">) {
    return (
        <PageSurfaceContext.Provider value="sheet">
            <div
                {...props}
                data-slot="page-sheet"
                className={cn(
                    "flex min-h-0 flex-1 flex-col overflow-hidden md:my-3 md:mr-3 md:rounded-2xl",
                    LIQUID_GLASS_FLAT_CLASS,
                    className,
                )}
            >
                <div
                    data-slot="page-sheet-content"
                    className="-ml-px flex min-h-0 flex-1 flex-col"
                >
                    {children}
                </div>
            </div>
        </PageSurfaceContext.Provider>
    );
}
