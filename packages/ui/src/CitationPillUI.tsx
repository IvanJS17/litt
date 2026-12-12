"use client";

import type { ButtonHTMLAttributes, ReactElement, ReactNode } from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export type CitationPillUIProps = Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    "children" | "className"
> & {
    children: ReactNode;
    className?: string;
    active?: boolean;
    /**
     * `inline` sits inside a paragraph (16 px, covered by WCAG 2.5.8's
     * inline exception). `target` is a pill that stands alone, as in the
     * «Citas» list: at least 24 × 24 so it can be tapped.
     */
    size?: "inline" | "target";
};

const BASE_CLASS_NAME =
    "inline-flex h-4 w-4 items-center justify-center rounded-full bg-gray-200/80 text-[0.75rem] font-serif font-medium text-gray-800 transition-colors hover:bg-gray-200 hover:text-gray-950";

/** Canonical numbered citation control shared by web and Word surfaces. */
export function CitationPillUI({
    type = "button",
    className,
    active = false,
    size = "inline",
    ...props
}: CitationPillUIProps): ReactElement {
    return (
        <button
            type={type}
            aria-current={active ? "true" : undefined}
            aria-pressed={active}
            data-active={active ? "true" : undefined}
            className={twMerge(
                clsx(
                    BASE_CLASS_NAME,
                    size === "target" && "h-6 w-6 min-h-6 min-w-6",
                    active &&
                        "!bg-interactive-soft-strong !text-interactive hover:!bg-interactive-soft-strong hover:!text-interactive-hover dark:!bg-interactive-soft-strong dark:!text-white dark:hover:!bg-interactive-soft-strong dark:hover:!text-white",
                    className,
                ),
            )}
            {...props}
        />
    );
}
