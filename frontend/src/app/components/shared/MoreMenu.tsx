"use client";

import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { BookOpen, Building2, Check, ChevronRight, CircleHelp, Code, LogOut, Settings, Zap } from "lucide-react";
import { useAuth } from "@/app/contexts/AuthContext";
import { PERSONAL_WORKSPACE, PERSONAL_WORKSPACE_LABEL, useWorkspace, workspaceChoices } from "@/app/contexts/WorkspaceContext";
import { workspaceChoiceLabel } from "@/app/components/shared/WorkspaceBadge";
import { WorkspaceMenuIcon } from "@/app/components/shared/WorkspaceMenuIcon";
import { Modal } from "@/app/components/modals/Modal";
import { notifyWorkspaceSwitched } from "@/app/hooks/useItemWorkspace";
import { notifyError } from "@/app/lib/userFacingError";
import { firmSettingsHref } from "@/app/lib/settingsMap";
import { SETTINGS_PHONE_HOME } from "@/app/lib/settingsRoutes";
import { cn } from "@/app/lib/utils";

/** The rows of a group: the grouped list of Settings on a phone (SettingsShell). */
const ROW_CLASS =
    "flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left text-base font-medium text-gray-900 transition-colors duration-200 active:bg-gray-100 active:duration-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus";

function Group({ label, children }: { label?: string; children: ReactNode }) {
    return (
        <section>
            {label ? (
                <h2 className="px-1 pb-2 font-serif text-[1.1875rem] font-medium leading-tight text-gray-900">{label}</h2>
            ) : null}
            <ul className="overflow-hidden rounded-2xl bg-surface-sheet shadow-elev-sheet [&>li+li]:border-t [&>li+li]:border-gray-200/70">
                {children}
            </ul>
        </section>
    );
}

function RowIcon({ icon: Icon }: { icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }> }) {
    return <Icon aria-hidden className="size-5 shrink-0 text-gray-500" />;
}

function LinkRow({ href, icon, children }: { href: string; icon: ComponentType<{ className?: string }>; children: ReactNode }) {
    return (
        <li>
            <Link href={href} className={ROW_CLASS}>
                <RowIcon icon={icon} />
                <span className="min-w-0 flex-1">{children}</span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-gray-400" />
            </Link>
        </li>
    );
}

/**
 * «Más», the fifth tab of the phone (MobileTabBar): the workspace, the tools the
 * four tabs leave out and the account. It is what the sidebar holds below the
 * four tabs. From 768 px the sidebar has all of it, so the page leads home.
 */
export function MoreMenu() {
    const t = useTranslations();
    const router = useRouter();
    const { signOut } = useAuth();
    const { workspaceId, organizations, activeOrganization, personalWorkspaceDisabled, setWorkspace } = useWorkspace();
    const [picking, setPicking] = useState(false);

    useEffect(() => {
        const wide = window.matchMedia("(min-width: 768px)");
        const leave = () => {
            if (wide.matches) router.replace("/assistant");
        };
        leave();
        wide.addEventListener("change", leave);
        return () => wide.removeEventListener("change", leave);
    }, [router]);

    const options =
        workspaceId && organizations && organizations.length > 0
            ? workspaceChoices(organizations, personalWorkspaceDisabled)
            : null;

    // Nothing on this page belongs to a workspace, so it can change at once;
    // the new workspace then opens at its home, as from the sidebar.
    const pick = (next: string) => {
        setPicking(false);
        if (next === workspaceId) return;
        const name =
            next === PERSONAL_WORKSPACE
                ? PERSONAL_WORKSPACE_LABEL
                : (organizations?.find((org) => org.id === next)?.name ?? "");
        setWorkspace(next);
        if (name) notifyWorkspaceSwitched(name);
        router.push("/assistant");
    };

    function handleSignOut() {
        void signOut()
            .then(() => router.push("/login"))
            .catch((error) => {
                notifyError(error, {
                    action: t("shared.appSidebar.signOutAction"),
                    dedupeKey: "sign-out",
                    onRetry: handleSignOut,
                });
            });
    }

    return (
        <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 pb-8 pt-2">
            <h1 className="px-1 font-serif text-3xl font-medium">{t("shared.mobileTabBar.more")}</h1>

            {options ? (
                <Group>
                    <li>
                        <button type="button" className={ROW_CLASS} aria-haspopup="dialog" onClick={() => setPicking(true)}>
                            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-interactive-soft-strong">
                                <WorkspaceMenuIcon organization={activeOrganization ?? null} />
                            </span>
                            <span className="flex min-w-0 flex-1 flex-col">
                                <span className="break-words">
                                    {activeOrganization?.name ?? t("shared.appSidebar.personalWorkspace")}
                                </span>
                                <span className="text-sm font-normal text-gray-500">
                                    {activeOrganization
                                        ? t("shared.workspaceBadge.firm")
                                        : t("shared.appSidebar.workspace")}
                                    <span aria-hidden="true"> · </span>
                                    <span className="sr-only">, </span>
                                    {t("shared.appSidebar.switchWorkspace")}
                                </span>
                            </span>
                            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-gray-400" />
                        </button>
                    </li>
                </Group>
            ) : null}

            <Group label={t("shared.mobileTabBar.tools")}>
                <LinkRow href="/skills" icon={Zap}>{t("shared.appSidebar.navSkills")}</LinkRow>
                <LinkRow href="/playbooks" icon={BookOpen}>{t("shared.appSidebar.navPlaybooks")}</LinkRow>
                <LinkRow href="/ide" icon={Code}>{t("shared.appSidebar.navIde")}</LinkRow>
            </Group>

            <Group label={t("shared.mobileTabBar.account")}>
                <LinkRow href={SETTINGS_PHONE_HOME} icon={Settings}>{t("shared.appSidebar.settings")}</LinkRow>
                {activeOrganization ? (
                    <LinkRow href={firmSettingsHref(activeOrganization.id)} icon={Building2}>
                        {t("shared.mobileTabBar.firmSettings")}
                    </LinkRow>
                ) : null}
                <LinkRow href="/help" icon={CircleHelp}>{t("shared.appSidebar.navHelp")}</LinkRow>
                <li>
                    <button type="button" className={ROW_CLASS} onClick={handleSignOut}>
                        <RowIcon icon={LogOut} />
                        <span className="min-w-0 flex-1">{t("shared.appSidebar.signOut")}</span>
                    </button>
                </li>
            </Group>

            {options ? (
                <Modal
                    open={picking}
                    onClose={() => setPicking(false)}
                    size="sm"
                    className="h-auto"
                    breadcrumbs={[t("shared.appSidebar.workspace")]}
                >
                    <div role="radiogroup" aria-label={t("shared.appSidebar.workspace")} className="flex flex-col pb-2">
                        {options.map((option) => {
                            const selected = option.id === (workspaceId ?? PERSONAL_WORKSPACE);
                            const organization =
                                option.id === PERSONAL_WORKSPACE
                                    ? null
                                    : (organizations?.find((org) => org.id === option.id) ?? null);
                            return (
                                <button
                                    key={option.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={selected}
                                    onClick={() => pick(option.id)}
                                    className={cn(ROW_CLASS, "rounded-xl px-3")}
                                >
                                    <WorkspaceMenuIcon organization={organization} />
                                    <span className="min-w-0 flex-1 break-words">{workspaceChoiceLabel(t, option)}</span>
                                    {selected ? <Check aria-hidden="true" className="size-4 shrink-0 text-gray-500" /> : null}
                                </button>
                            );
                        })}
                    </div>
                </Modal>
            ) : null}
        </div>
    );
}
