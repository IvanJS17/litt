"use client";

import { useOrganizationLogo } from "@/app/hooks/useOrganizationLogo";
import type { Org } from "@/app/lib/mikeApi";
import { avatarColour } from "@/app/components/ui/user-avatar";
import { cn } from "@/app/lib/utils";
import { LittMonogramPixel } from "@mike/ui";

/**
 * The 16px mark of a workspace in the switcher's menu: the app's monogram for
 * the personal space, a firm's own logo when it has one, and otherwise its
 * initial on a colour that is the firm's alone (the avatar palette). Decoration
 * next to the name, which is always written.
 */
export function WorkspaceMenuIcon({
    organization,
}: {
    /** The firm, or null for the personal workspace. */
    organization: Pick<Org, "id" | "name" | "logo_updated_at"> | null;
}) {
    const logo = useOrganizationLogo(organization);
    if (!organization) return <LittMonogramPixel size={16} decorative />;
    if (typeof logo === "string") {
        return (
            // A data URL the server validated as PNG, JPEG or WebP.
            // eslint-disable-next-line @next/next/no-img-element -- a small inline data URL, not an optimizable remote image
            <img
                data-slot="workspace-menu-logo"
                src={logo}
                alt=""
                className="block h-4 w-4 rounded-[3px] object-contain"
            />
        );
    }
    // While a logo is on its way the place is held, not filled with an initial.
    if (logo === undefined) {
        return <span data-slot="workspace-menu-logo-loading" aria-hidden="true" className="block h-4 w-4" />;
    }
    return (
        <span
            data-slot="workspace-menu-initial"
            aria-hidden="true"
            className={cn(
                "flex h-4 w-4 shrink-0 items-center justify-center rounded-full font-serif text-3xs font-medium leading-none text-white",
                avatarColour(null, organization.id),
            )}
        >
            {Array.from(organization.name.trim())[0]?.toUpperCase() ?? "?"}
        </span>
    );
}
