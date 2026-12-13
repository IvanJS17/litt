import type { Metadata } from "next";
import type { ReactNode } from "react";

/**
 * The client's namespace in the web app (docs/client-accounts.md). A link under it carries a one-use token, so none of its pages is
 * indexed and none passes its address on as a referrer.
 */
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function Layout({ children }: { children: ReactNode }) {
    return children;
}
