"use client";

import { useEffect, useState } from "react";

/**
 * How far down a thread must start so a floating header never covers it. On a
 * phone the chat page's header floats over the thread and wraps to a second
 * row when its actions (a pupil's «Pasante · Nivel 1» chip, + and …) do not
 * fit beside the workspace name; a fixed padding only cleared one row, and the
 * second sat over the first messages. On a wide window the header is not in
 * the way and `base` stands.
 */
export function floatingHeaderInset(args: { base: number; headerBottom: number; width: number; breakpoint: number; gap?: number }): number {
    if (args.width >= args.breakpoint) return args.base;
    return Math.max(args.base, Math.ceil(args.headerBottom) + (args.gap ?? 12));
}

/** Measures the header (the element holding `anchor`) and keeps the inset current as it wraps or the window turns. */
export function useFloatingHeaderInset(anchor: HTMLElement | null, base: number, breakpoint: number, headerSelector = '[data-slot="mobile-header"]'): number {
    const [inset, setInset] = useState(base);
    useEffect(() => {
        const header = anchor?.closest<HTMLElement>(headerSelector);
        if (!header) return;
        const measure = () =>
            setInset(floatingHeaderInset({ base, headerBottom: header.getBoundingClientRect().bottom, width: window.innerWidth, breakpoint }));
        measure();
        const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
        observer?.observe(header);
        window.addEventListener("resize", measure);
        return () => {
            observer?.disconnect();
            window.removeEventListener("resize", measure);
        };
    }, [anchor, base, breakpoint, headerSelector]);
    return anchor ? inset : base;
}
