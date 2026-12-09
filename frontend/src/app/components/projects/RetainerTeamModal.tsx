"use client";

import { isAbortError } from "@mike/client";
import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Modal } from "@/app/components/modals/Modal";
import { ModalSelect } from "@/app/components/modals/ModalSelect";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import {
    createRetainer,
    getRetainerTeamSetup,
    setMatterTeam,
    type RetainerTeamRole,
    type RetainerTeamSetup,
} from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

type Row = { user_id: string; role: RetainerTeamRole };

interface RetainerTeamModalProps {
    open: boolean;
    projectId: string;
    projectName: string;
    /** `create` makes the asunto an iguala with this team; `edit` changes the team it has. */
    mode: "create" | "edit";
    matterId?: string | null;
    onClose: () => void;
    /** The team was saved (and the iguala made, in `create`). */
    onDone: () => void;
}

const ROLES: RetainerTeamRole[] = ["matter_owner", "editor", "viewer"];

/**
 * «Quién forma el equipo de esta iguala»: the one step between the switch and
 * the iguala. The team starts with the asunto's owner, the person marking and
 * whoever already had explicit access — never every member of the firm — and
 * the person can add or remove anyone else of the firm before confirming.
 * Declining the second factor is silent; a refusal is said in a popup, never
 * in red under a button.
 */
export function RetainerTeamModal({
    open,
    projectId,
    projectName,
    mode,
    matterId,
    onClose,
    onDone,
}: RetainerTeamModalProps) {
    const t = useTranslations("retainerCreate");
    const mfa = useMfaStepUp();
    const [setup, setSetup] = useState<RetainerTeamSetup | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [rows, setRows] = useState<Row[]>([]);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setSetup(null);
        setLoadFailed(false);
        getRetainerTeamSetup(projectId)
            .then((loaded) => {
                if (cancelled) return;
                setSetup(loaded);
                const training = new Set(loaded.members.filter((member) => member.in_training).map((member) => member.user_id));
                // A person in training is never Responsable: an old seat shows as the editor it can be.
                setRows(
                    loaded.team.map(({ user_id, role }) => ({
                        user_id,
                        role: role === "matter_owner" && training.has(user_id) ? "editor" : role,
                    })),
                );
            })
            .catch(() => {
                if (!cancelled) setLoadFailed(true);
            });
        return () => {
            cancelled = true;
        };
    }, [open, projectId]);

    const people = useMemo(
        () => new Map((setup?.members ?? []).map((member) => [member.user_id, member])),
        [setup],
    );
    const onTeam = new Set(rows.map((row) => row.user_id));
    const addable = (setup?.members ?? [])
        .filter((member) => !onTeam.has(member.user_id))
        .map((member) => ({
            value: member.user_id,
            label: member.display_name ?? member.email ?? member.user_id,
            suffix: member.display_name ? (member.email ?? undefined) : undefined,
        }));
    const hasOwner = rows.some((row) => row.role === "matter_owner");
    // The owner of the asunto stays: dropping them would lock them out of their own asunto.
    const pinned = (userId: string) => mode === "create" && userId === setup?.project_owner_id;

    function roleLabel(role: RetainerTeamRole) {
        return t(`role.${role}`);
    }

    async function confirm() {
        if (!setup || saving || !hasOwner) return;
        setSaving(true);
        try {
            await mfa.run(() =>
                mode === "create"
                    ? createRetainer(projectId, rows)
                    : setMatterTeam(projectId, matterId ?? setup.matter_id ?? "", rows),
            );
            onDone();
        } catch (error) {
            // Declining the code prompt is the person's choice: say nothing.
            if (isAbortError(error)) return;
            notifyError(error, {
                action: mode === "create" ? t("couldNotCreate") : t("couldNotSave"),
            });
        } finally {
            setSaving(false);
        }
    }

    return (
        <Modal
            open={open}
            onClose={() => {
                if (!saving) onClose();
            }}
            size="md"
            breadcrumbs={[projectName, t("breadcrumb")]}
            footerStatus={
                setup && !hasOwner ? (
                    <span className="text-sm text-gray-500">{t("needsOwner")}</span>
                ) : null
            }
            primaryAction={{
                label: saving
                    ? t("working")
                    : mode === "create"
                      ? t("confirmCreate")
                      : t("confirmSave"),
                onClick: () => void confirm(),
                disabled: saving || !setup || !hasOwner,
            }}
        >
            {mfa.popup}
            <div data-modal-scroll="vertical" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto py-1">
                <div>
                    <h2 className="text-base font-medium text-gray-900">{t("title")}</h2>
                    <p className="mt-1 text-sm text-gray-600">{t("why")}</p>
                    <p className="mt-1 text-xs text-gray-500">{t("optional")}</p>
                </div>

                {loadFailed ? (
                    <p className="text-sm text-gray-500">{t("loadFailed")}</p>
                ) : !setup ? (
                    <p className="text-sm text-gray-500" aria-busy="true">
                        {t("loading")}
                    </p>
                ) : (
                    <>
                        <ul aria-label={t("teamLabel")} className="flex flex-col gap-2">
                            {rows.map((row) => {
                                const person = people.get(row.user_id);
                                const name = person?.display_name ?? person?.email ?? row.user_id;
                                return (
                                    <li
                                        key={row.user_id}
                                        className="flex flex-wrap items-center gap-x-3 gap-y-2"
                                    >
                                        <div className="min-w-0 flex-1 basis-48">
                                            <p className="break-words text-sm text-gray-900">{name}</p>
                                            {person?.display_name && person.email ? (
                                                <p className="break-all text-xs text-gray-500">{person.email}</p>
                                            ) : null}
                                        </div>
                                        <ModalSelect
                                            id={`retainer-role-${row.user_id}`}
                                            aria-label={t("roleOf", { name })}
                                            value={row.role}
                                            onChange={(role) =>
                                                setRows((current) =>
                                                    current.map((item) =>
                                                        item.user_id === row.user_id
                                                            ? { ...item, role: role as RetainerTeamRole }
                                                            : item,
                                                    ),
                                                )
                                            }
                                            options={ROLES.filter((role) => role !== "matter_owner" || !person?.in_training).map((role) => ({
                                                value: role,
                                                label: roleLabel(role),
                                            }))}
                                            className="w-40"
                                        />
                                        {pinned(row.user_id) ? (
                                            <span className="w-8" aria-hidden="true" />
                                        ) : (
                                            <button
                                                type="button"
                                                aria-label={t("remove", { name })}
                                                className="flex h-8 w-8 items-center justify-center rounded-full text-gray-500 outline-none hover:bg-gray-100 focus-visible:ring-2 focus-visible:ring-focus pointer-coarse:h-11 pointer-coarse:w-11"
                                                onClick={() =>
                                                    setRows((current) =>
                                                        current.filter((item) => item.user_id !== row.user_id),
                                                    )
                                                }
                                            >
                                                <X className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>

                        {addable.length > 0 ? (
                            <div>
                                <p className="mb-1 text-xs text-gray-500">{t("addLabel")}</p>
                                <ModalSelect
                                    id="retainer-add-person"
                                    aria-label={t("addLabel")}
                                    value=""
                                    placeholder={t("addPlaceholder")}
                                    onChange={(userId) =>
                                        setRows((current) =>
                                            userId && !current.some((item) => item.user_id === userId)
                                                ? [...current, { user_id: userId, role: "editor" }]
                                                : current,
                                        )
                                    }
                                    options={addable}
                                    className="w-full max-w-sm"
                                />
                            </div>
                        ) : null}
                        <p className="text-xs text-gray-500">{t("roleHelp")}</p>
                    </>
                )}
            </div>
        </Modal>
    );
}
