"use client";

import { type RefObject, useLayoutEffect, useState } from "react";

/** The width of `ref`'s element, kept up to date as it resizes; null until it has one. */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number | null {
    const [width, setWidth] = useState<number | null>(null);
    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        const measure = () => {
            if (element.clientWidth > 0) setWidth(element.clientWidth);
        };
        measure();
        if (typeof ResizeObserver === "undefined") {
            window.addEventListener("resize", measure);
            return () => window.removeEventListener("resize", measure);
        }
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, [ref]);
    return width;
}
