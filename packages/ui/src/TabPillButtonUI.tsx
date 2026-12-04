"use client";

import {
    createContext,
    useContext,
    type ComponentProps,
    type ReactElement,
} from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { LIQUID_GLASS_FLAT_CLASS, LIQUID_GLASS_HOVER_CLASS } from "./LiquidGlassUI";

export type TabPillSurface = "subtle" | "flat" | "plain";

/**
 * The surface of every tab pill inside it that does not name its own: a table
 * toolbar makes its pills, and those its actions render, plain.
 */
export const TabPillSurfaceContext = createContext<TabPillSurface | undefined>(
    undefined,
);

export type TabPillButtonUIProps = ComponentProps<"button"> & {
    active?: boolean;
    /**
     * "subtle" (default): a filter pill on the mesa or a hoja, an outline at
     * rest and a tinta tint when active. "flat" suits tabs inside a flat
     * panel; the active tab shows by its text. "plain" has no outline: text
     * only, a tinta tint on hover and the stronger one on the active tab (a
     * table toolbar's pills).
     */
    surface?: TabPillSurface;
};

const SURFACE_CLASS: Record<TabPillSurface, string> = {
    subtle: "bg-transparent ring-1 ring-gray-900/15",
    flat: LIQUID_GLASS_FLAT_CLASS,
    plain: "bg-transparent",
};

const REST_CLASS: Record<TabPillSurface, string> = {
    subtle: `${LIQUID_GLASS_HOVER_CLASS} text-gray-500 hover:text-gray-900`,
    flat: `${LIQUID_GLASS_HOVER_CLASS} text-gray-500 hover:text-gray-900`,
    // Tinta, not the glass hover: it darkens alike on the mesa and a hoja.
    plain: "text-gray-500 hover:bg-interactive-soft hover:text-gray-900",
};

const ACTIVE_CLASS: Record<TabPillSurface, string> = {
    subtle: "bg-interactive-soft-strong text-gray-900",
    flat: "text-gray-900",
    plain: "bg-interactive-soft-strong text-gray-900",
};

/** Canonical tab-style pill shared by the web app and Word add-in. */
export function TabPillButtonUI({
    active,
    surface: surfaceProp,
    type = "button",
    className,
    ...props
}: TabPillButtonUIProps): ReactElement {
    const surfaceFromContext = useContext(TabPillSurfaceContext);
    const surface = surfaceProp ?? surfaceFromContext ?? "subtle";
    const stateClass = active === true ? ACTIVE_CLASS[surface] : REST_CLASS[surface];

    return (
        <button
            data-slot="tab-pill-button"
            data-surface={surface}
            type={type}
            aria-pressed={active}
            className={twMerge(
                clsx(
                    `inline-flex h-7 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-medium ${SURFACE_CLASS[surface]} transition-[color,background-color,border-color,box-shadow,transform] active:scale-[0.98] focus-visible:outline-solid focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 disabled:cursor-default disabled:opacity-40 disabled:active:scale-100`,
                    stateClass,
                    className,
                ),
            )}
            {...props}
        />
    );
}
