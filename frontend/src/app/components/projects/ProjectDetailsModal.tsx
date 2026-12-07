"use client";

import { isAbortError } from "@mike/client";
import { useEffect, useMemo, useState } from "react";
import { Users } from "lucide-react";
import { Modal } from "@/app/components/modals/Modal";
import { ModalSelect } from "@/app/components/modals/ModalSelect";
import {
    FieldLabel,
    FormTextInput,
} from "@/app/components/ui/form-field";
import { ToggleSwitchUI } from "@mike/ui";
import { AccessVisibilityField } from "@/app/components/modals/AccessVisibilityField";
import type {
    ContentVisibility,
    Project,
} from "@/app/components/shared/types";
import { getProject, listOrgs, type Org } from "@/app/lib/mikeApi";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { ReviewMarkField } from "@/app/components/training/ReviewMarkField";
import { ProjectPracticeField } from "./ProjectPracticeField";
import { useTranslations } from "next-intl";

const PERSONAL_WORKSPACE = "__personal__";

interface ProjectDetailsModalProps {
    open: boolean;
    project: Project | null;
    canEdit: boolean;
    onClose: () => void;
    onSave: (values: {
        name: string;
        cmNumber: string;
        practice: string;
        /** Sent only for an organization's project, and only when changed. */
        visibility?: ContentVisibility;
        /** Donna's switch: sent only for an organization's project, and only when changed. */
        donnaEnabled?: boolean;
    }) => Promise<void>;
    onShareProject?: () => void;
}

export function ProjectDetailsModal({
    open,
    project,
    canEdit,
    onClose,
    onSave,
    onShareProject,
}: ProjectDetailsModalProps) {
    const t = useTranslations();
    const mfa = useMfaStepUp();
    const [nameDraft, setNameDraft] = useState("");
    const [cmDraft, setCmDraft] = useState("");
    const [practiceDraft, setPracticeDraft] = useState("");
    const [visibilityDraft, setVisibilityDraft] =
        useState<ContentVisibility>("private");
    // Donna's switch. List rows do not carry it, so the project's detail is read once.
    const [donnaCurrent, setDonnaCurrent] = useState<boolean | null>(null);
    const [donnaDraft, setDonnaDraft] = useState(true);
    const [orgs, setOrgs] = useState<Org[]>([]);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const projectId = project?.id ?? null;
    const projectName = project?.name ?? "";
    const projectCmNumber = project?.cm_number ?? "";
    const projectPractice = project?.practice ?? "";
    const projectVisibility: ContentVisibility =
        project?.visibility ?? "private";

    useEffect(() => {
        if (!open || !projectId) return;
        setNameDraft(projectName);
        setCmDraft(projectCmNumber);
        setPracticeDraft(projectPractice);
        setVisibilityDraft(projectVisibility);
        setSaved(false);
        setError(null);
    }, [
        open,
        projectId,
        projectName,
        projectCmNumber,
        projectPractice,
        projectVisibility,
    ]);

    const projectDonna = project?.donna_enabled;
    const projectOrgId = project?.org_id ?? null;
    useEffect(() => {
        if (!open || !projectId || !projectOrgId) return;
        if (typeof projectDonna === "boolean") {
            setDonnaCurrent(projectDonna);
            setDonnaDraft(projectDonna);
            return;
        }
        let cancelled = false;
        setDonnaCurrent(null);
        getProject(projectId)
            .then((detail) => {
                if (cancelled) return;
                const enabled = detail.donna_enabled !== false;
                setDonnaCurrent(enabled);
                setDonnaDraft(enabled);
            })
            .catch(() => {
                if (!cancelled) setDonnaCurrent(null);
            });
        return () => {
            cancelled = true;
        };
    }, [open, projectId, projectOrgId, projectDonna]);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        listOrgs()
            .then((rows) => {
                if (!cancelled) setOrgs(rows);
            })
            .catch(() => {
                if (!cancelled) setOrgs([]);
            });
        return () => {
            cancelled = true;
        };
    }, [open]);

    const trimmedName = nameDraft.trim();
    const trimmedCm = cmDraft.trim();
    const trimmedPractice = practiceDraft.trim();
    const hasChanges = useMemo(() => {
        if (!project) return false;
        return (
            trimmedName !== project.name ||
            trimmedCm !== (project.cm_number ?? "") ||
            trimmedPractice !== (project.practice ?? "") ||
            (!!project.org_id &&
                visibilityDraft !== (project.visibility ?? "private")) ||
            (!!project.org_id && donnaCurrent !== null && donnaDraft !== donnaCurrent)
        );
    }, [project, trimmedCm, trimmedName, trimmedPractice, visibilityDraft, donnaCurrent, donnaDraft]);

    // The select falls back to rendering its raw value when no option matches,
    // so a failed (or still pending) listOrgs used to show the organization's
    // UUID. The row already carries the name — use it.
    const orgOptions = useMemo(() => {
        const options = [
            { value: PERSONAL_WORKSPACE, label: t("projects.noOrganization") },
            ...orgs.map((org) => ({ value: org.id, label: org.name })),
        ];
        if (
            project?.org_id &&
            !options.some((option) => option.value === project.org_id)
        ) {
            options.push({
                value: project.org_id,
                label: project.organization_name ?? t("projects.organisation"),
            });
        }
        return options;
    }, [orgs, project?.org_id, project?.organization_name]);

    if (!project) return null;

    async function handleSave() {
        if (!canEdit || saving || !hasChanges || !trimmedName) return;
        setSaving(true);
        setSaved(false);
        setError(null);
        try {
            await mfa.run(() => onSave({
                name: trimmedName,
                cmNumber: trimmedCm,
                practice:
                    trimmedPractice && trimmedPractice !== "Other"
                        ? trimmedPractice
                        : "",
                ...(project?.org_id &&
                visibilityDraft !== (project.visibility ?? "private")
                    ? { visibility: visibilityDraft }
                    : {}),
                ...(project?.org_id && donnaCurrent !== null && donnaDraft !== donnaCurrent
                    ? { donnaEnabled: donnaDraft }
                    : {}),
            }));
            if (project?.org_id && donnaCurrent !== null) setDonnaCurrent(donnaDraft);
            setSaved(true);
        } catch (err: unknown) {
            // Declining the code prompt is the person's choice, not a failure: say nothing.
            if (isAbortError(err)) return;
            // An intentional 4xx (a name conflict, a refusal) says something
            // the generic line cannot; anything else still falls back to it.
            setError(
                userFacingApiError(err, t("projects.couldNotUpdateProjectDetails")),
            );
        } finally {
            setSaving(false);
        }
    }

    return (
        <Modal
            open={open}
            onClose={onClose}
            breadcrumbs={[t("projects.projects"), project.name, t("projects.details")]}
            secondaryAction={
                onShareProject
                    ? {
                          label: t("projects.share"),
                          icon: <Users className="h-4 w-4" />,
                          onClick: onShareProject,
                      }
                    : undefined
            }
            footerStatus={
                error ? (
                    <span className="text-sm text-red-600">{error}</span>
                ) : saved ? (
                    <span className="text-sm text-gray-400">{t("projects.updated")}</span>
                ) : null
            }
            primaryAction={
                canEdit
                    ? {
                          label: saving ? t("projects.updating") : t("projects.update"),
                          onClick: () => void handleSave(),
                          disabled: saving || !hasChanges || !trimmedName,
                      }
                    : undefined
            }
            cancelAction={canEdit ? undefined : false}
        >
            {mfa.popup}
            <div data-modal-scroll="vertical" className="flex min-h-0 flex-1 overflow-y-auto flex-col gap-6 py-1">
                <div>
                    <FieldLabel htmlFor="project-details-name">
                        {t("projects.projectName")}
                    </FieldLabel>
                    <FormTextInput
                        id="project-details-name"
                        value={nameDraft}
                        onChange={(e) => {
                            setNameDraft(e.target.value);
                            setSaved(false);
                            setError(null);
                        }}
                        disabled={!canEdit || saving}
                        placeholder={t("projects.addProjectName")}
                        variant="minimal"
                    />
                </div>

                <div>
                    <FieldLabel htmlFor="project-details-cm">
                        {t("projects.cmNumber")}
                    </FieldLabel>
                    <FormTextInput
                        id="project-details-cm"
                        value={cmDraft}
                        onChange={(e) => {
                            setCmDraft(e.target.value);
                            setSaved(false);
                            setError(null);
                        }}
                        disabled={!canEdit || saving}
                        placeholder={t("projects.addACmNumber")}
                        variant="minimal"
                        className="text-xl text-gray-600"
                        aria-describedby="project-details-cm-help"
                    />
                    <p
                        id="project-details-cm-help"
                        className="mt-1.5 text-xs text-gray-500"
                    >
                        {t("projects.cmNumberHelp")}
                    </p>
                </div>

                <div>
                    <FieldLabel htmlFor="project-details-practice">
                        {t("projects.practiceOptional")}
                    </FieldLabel>
                    <ProjectPracticeField
                        id="project-details-practice"
                        value={practiceDraft}
                        onChange={(value) => {
                            setPracticeDraft(value);
                            setSaved(false);
                            setError(null);
                        }}
                        disabled={!canEdit || saving}
                    />
                    <p className="mt-1.5 text-xs text-gray-500">
                        {t("projects.practiceHelp")}
                    </p>
                </div>

                <div>
                    <FieldLabel htmlFor="project-details-org">
                        {t("projects.organisation")}
                    </FieldLabel>
                    <ModalSelect
                        id="project-details-org"
                        value={project.org_id ?? PERSONAL_WORKSPACE}
                        onChange={() => undefined}
                        disabled
                        options={orgOptions}
                    />
                </div>

                {project.private_matter ? (
                    // LiTT: a private matter is never opened to the whole
                    // organization, so the Private/Public choice is not offered.
                    <div data-slot="private-matter-access">
                        <FieldLabel as="p">{t("projects.organisationalAccess")}</FieldLabel>
                        <p className="text-xs leading-4 text-gray-500">
                            {t("projects.privateMatterOnlyThePeopleOn")}
                        </p>
                    </div>
                ) : project.org_id ? (
                    <AccessVisibilityField
                        visibility={visibilityDraft}
                        onChange={(next) => {
                            setVisibilityDraft(next);
                            setSaved(false);
                            setError(null);
                        }}
                        organizationName={project.organization_name}
                        resourceNoun="project"
                        disabled={!canEdit || saving}
                    />
                ) : null}

                {project.org_id ? (
                    <div data-slot="donna-switch">
                        <FieldLabel as="p">{t("donna.project.label")}</FieldLabel>
                        {donnaCurrent === null ? (
                            <p className="text-sm text-gray-500">{t("donna.project.loading")}</p>
                        ) : (
                            <ToggleSwitchUI
                                checked={donnaDraft}
                                onCheckedChange={(next) => {
                                    setDonnaDraft(next);
                                    setSaved(false);
                                    setError(null);
                                }}
                                disabled={!canEdit || saving}
                                aria-label={t("donna.project.enable")}
                                aria-describedby="project-details-donna-help"
                            >
                                {donnaDraft ? t("projects.on") : t("projects.off")}
                            </ToggleSwitchUI>
                        )}
                        <p id="project-details-donna-help" className="mt-1.5 text-xs text-gray-500">
                            {canEdit ? t("donna.project.help") : t("donna.project.readOnly")}
                        </p>
                    </div>
                ) : null}

                {project.org_id ? (
                    <ReviewMarkField orgId={project.org_id} scope="project" targetId={project.id} />
                ) : null}
            </div>
        </Modal>
    );
}
