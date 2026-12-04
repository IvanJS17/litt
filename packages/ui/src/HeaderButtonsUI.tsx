import type {
    ButtonHTMLAttributes,
    ComponentProps,
    ReactNode,
} from "react";
import {
    LIQUID_GLASS_HOVER_CLASS,
    LIQUID_GLASS_PRESSED_CLASS,
} from "./LiquidGlassUI";
import { TOUCH_TARGET_CLASS } from "./touchTargetUI.styles";

/**
 * A group of header buttons: a hoja with its elevation, on the mesa. It is
 * opaque, so it needs no blur even when a caller floats it over content.
 */
export function HeaderButtonsUI({
    className = "",
    surface = "pill",
    ...props
}: ComponentProps<"div"> & {
    /**
     * "pill" (default): the group is a hoja on the mesa. "plain": no pill, for
     * a header that already sits on a hoja (a pill on a hoja reads as noise).
     */
    surface?: "pill" | "plain";
}) {
    return (
        <div
            data-surface={surface}
            className={`flex shrink-0 items-center gap-2 rounded-full py-1 ${
                surface === "plain"
                    ? "bg-transparent px-0 shadow-none"
                    : "bg-surface-sheet px-1 shadow-elev-sheet"
            } ${className}`}
            {...props}
        />
    );
}

export type HeaderButtonUIProps = Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    "className"
> & {
    children?: ReactNode;
    className?: string;
    iconOnly?: boolean;
};

export function headerButtonClassName({
    iconOnly = false,
    disabled = false,
    className = "",
}: {
    iconOnly?: boolean;
    disabled?: boolean;
    className?: string;
} = {}) {
    return [
        // 36 px visible with the finger, 44 px tappable.
        TOUCH_TARGET_CLASS,
        "flex h-7 items-center justify-center rounded-full text-sm transition-colors disabled:cursor-default disabled:text-gray-300 disabled:hover:bg-transparent disabled:hover:text-gray-300",
        LIQUID_GLASS_HOVER_CLASS,
        LIQUID_GLASS_PRESSED_CLASS,
        iconOnly ? "w-7 pointer-coarse:w-9" : "w-7 gap-1.5 px-0 sm:w-auto sm:px-3",
        "pointer-coarse:h-9",
        disabled ? "cursor-default" : "cursor-pointer",
        "text-gray-500 hover:text-gray-900",
        className,
    ]
        .filter(Boolean)
        .join(" ");
}

export function HeaderButtonUI({
    children,
    className,
    iconOnly = false,
    disabled,
    type = "button",
    ...props
}: HeaderButtonUIProps) {
    return (
        <button
            type={type}
            disabled={disabled}
            className={headerButtonClassName({
                iconOnly,
                disabled,
                className,
            })}
            {...props}
        >
            {children}
        </button>
    );
}
