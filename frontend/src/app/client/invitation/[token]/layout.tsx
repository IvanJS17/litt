import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

/**
 * The page a client's invitation link opens (docs/client-accounts.md). The link carries a one-use token, so the page is not
 * indexed and never passes the address on as a referrer.
 */
export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("common.pageTitle");
    return { title: t("clientInvitation"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default function Layout({ children }: { children: ReactNode }) {
    return children;
}
