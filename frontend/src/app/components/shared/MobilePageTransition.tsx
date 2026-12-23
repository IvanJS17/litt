"use client";

import { ViewTransition, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useIsPhone } from "@/app/hooks/useIsPhone";
import { mobilePageMotion, pageMotionOverride, type MobilePageMotion } from "@/app/lib/mobileTabs";

/**
 * Moves the phone's page from one screen to the next (globals.css,
 * "Teléfono · cambio de pantalla"): deeper pushes in from the right, back
 * pops to the right, another tab crossfades. Only the page moves; the header
 * and the tab bar stay put as the anchor. Navigations are transitions in
 * Next.js, so the browser's view transition runs with no call here. From
 * 768 px nothing moves.
 */
export function MobilePageTransition({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const isPhone = useIsPhone();
    const [shown, setShown] = useState(pathname);
    const [motion, setMotion] = useState<MobilePageMotion>("none");

    // Decided while rendering the new page, so the commit that swaps the
    // pages carries its motion.
    if (shown !== pathname) {
        setShown(pathname);
        setMotion(isPhone ? (pageMotionOverride.next ?? mobilePageMotion(shown, pathname)) : "none");
    }

    // Used once: the commit that swapped the pages has its motion, and
    // anything else that changes on this page (a menu, a filter, the address
    // gaining `?tab=`) must not slide the page again.
    useEffect(() => {
        pageMotionOverride.next = null;
        if (motion === "none") return;
        const frame = requestAnimationFrame(() => setMotion("none"));
        return () => cancelAnimationFrame(frame);
    }, [pathname, motion]);

    return (
        <ViewTransition update={motion} enter="none" exit="none" default="none">
            {children}
        </ViewTransition>
    );
}
