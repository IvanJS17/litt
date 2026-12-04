import {
    Children,
    isValidElement,
    type ButtonHTMLAttributes,
    type ComponentProps,
    type ReactNode,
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
    collapsesToIcon = false,
    textOnly = false,
    className = "",
}: {
    iconOnly?: boolean;
    disabled?: boolean;
    /** A circle showing only its icon below md; labelled from md up. */
    collapsesToIcon?: boolean;
    /** Only text: nothing would be left to show as a circle. */
    textOnly?: boolean;
    className?: string;
} = {}) {
    return [
        // 36 px visible with the finger, 44 px tappable.
        TOUCH_TARGET_CLASS,
        "flex h-7 items-center justify-center rounded-full text-sm transition-colors disabled:cursor-default disabled:text-gray-300 disabled:hover:bg-transparent disabled:hover:text-gray-300",
        LIQUID_GLASS_HOVER_CLASS,
        LIQUID_GLASS_PRESSED_CLASS,
        iconOnly
            ? "w-7 pointer-coarse:w-9"
            : collapsesToIcon
              ? "w-7 gap-1.5 px-0 md:w-auto md:px-3"
              : textOnly
                ? "gap-1.5 px-3"
                : "w-7 gap-1.5 px-0 sm:w-auto sm:px-3",
        "pointer-coarse:h-9",
        disabled ? "cursor-default" : "cursor-pointer",
        "text-gray-500 hover:text-gray-900",
        className,
    ]
        .filter(Boolean)
        .join(" ");
}

/**
 * A header button. One with both an icon and a text label shows only its
 * icon on a small screen, where page actions share the top bar with the
 * sidebar toggle; the label stays as its accessible name (and a visible one
 * from md up). A button with only text keeps it at every size, since it would
 * have nothing left to show.
 */
export function HeaderButtonUI({
    children,
    className,
    iconOnly = false,
    disabled,
    type = "button",
    ...props
}: HeaderButtonUIProps) {
    const parts = Children.toArray(children);
    const isText = (part: unknown) =>
        typeof part === "string" || typeof part === "number";
    const hasText = parts.some(isText);
    const collapsesToIcon =
        !iconOnly && hasText && parts.some(isValidElement);
    const textOnly = !iconOnly && hasText && !collapsesToIcon;
    return (
        <button
            type={type}
            disabled={disabled}
            className={headerButtonClassName({
                iconOnly,
                disabled,
                collapsesToIcon,
                textOnly,
                className,
            })}
            {...props}
        >
            {collapsesToIcon
                ? parts.map((part, index) =>
                      isText(part) ? (
                          <span key={index} className="sr-only md:not-sr-only">
                              {part}
                          </span>
                      ) : (
                          part
                      ),
                  )
                : children}
        </button>
    );
}
