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
import { TextButtonUI, ToggleSwitchUI } from "@mike/ui";
import { AccessVisibilityField } from "@/app/components/modals/AccessVisibilityField";
import type {
    ContentVisibility,
    Project,
} from "@/app/components/shared/types";
import { getProject, listOrgs, setMatterRetainer, type Org } from "@/app/lib/mikeApi";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import { errorCode, notifyError, userFacingApiError } from "@/app/lib/userFacingError";
import { ReviewMarkField } from "@/app/components/training/ReviewMarkField";
import { ProjectPracticeField } from "./ProjectPracticeField";
import { RetainerTeamModal } from "./RetainerTeamModal";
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
    /** The asunto became (or stopped being) an iguala, or its team changed: the caller reloads what it shows. */
    onRetainerChanged?: () => void;
}

export function ProjectDetailsModal({
    open,
    project,
    canEdit,
    onClose,
    onSave,
    onShareProject,
    onRetainerChanged,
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
    // The iguala switch. What the person may do comes from the asunto's detail,
    // read again after each change so the switch never shows a stale state.
    type RetainerControls = {
        matterId: string | null;
        retainer: boolean;
        role: string | null;
        hasRequests: boolean;
        canMark: boolean;
        inTraining: boolean;
    };
    const [retainer, setRetainer] = useState<RetainerControls | null>(null);
    const [retainerTick, setRetainerTick] = useState(0);
    const [retainerBusy, setRetainerBusy] = useState(false);
    const [teamStep, setTeamStep] = useState<"create" | "edit" | null>(null);
    const [retainerNote, setRetainerNote] = useState<"off" | "on" | null>(null);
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
        if (!open || !projectId || !projectOrgId) {
            setRetainer(null);
            return;
        }
        let cancelled = false;
        getProject(projectId)
            .then((detail) => {
                if (cancelled) return;
                setRetainer({
                    matterId: detail.matter_id ?? null,
                    retainer: detail.matter_retainer === true,
                    role: detail.matter_role ?? null,
                    hasRequests: detail.matter_has_requests === true,
                    canMark: detail.can_mark_retainer === true,
                    inTraining: detail.retainer_in_training === true,
                });
            })
            .catch(() => {
                if (!cancelled) setRetainer(null);
            });
        return () => {
            cancelled = true;
        };
    }, [open, projectId, projectOrgId, retainerTick]);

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

    async function changeRetainer(next: boolean) {
        if (!retainer || retainerBusy || !projectId) return;
        // Turning it on for an asunto with no team yet is one step: who forms it.
        if (next && !retainer.matterId) {
            setTeamStep("create");
            return;
        }
        if (!retainer.matterId) return;
        setRetainerBusy(true);
        try {
            await mfa.run(() => setMatterRetainer(projectId, retainer.matterId!, next));
            setRetainerNote(next ? "on" : "off");
            setRetainerTick((value) => value + 1);
            onRetainerChanged?.();
        } catch (err: unknown) {
            if (isAbortError(err)) return;
            if (errorCode(err) === "retainer_has_requests") {
                // The explanation is already on the page; refresh so the switch shows why.
                setRetainerTick((value) => value + 1);
                return;
            }
            notifyError(err, { action: t("retainerCreate.couldNotChange") });
        } finally {
            setRetainerBusy(false);
        }
    }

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
            <RetainerTeamModal
                open={teamStep !== null}
                projectId={project.id}
                projectName={project.name}
                mode={teamStep ?? "create"}
                matterId={retainer?.matterId ?? null}
                onClose={() => setTeamStep(null)}
                onDone={() => {
                    const created = teamStep === "create";
                    setTeamStep(null);
                    setRetainerNote(created ? "on" : null);
                    setRetainerTick((value) => value + 1);
                    onRetainerChanged?.();
                }}
            />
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

                {project.org_id && retainer && (retainer.matterId || retainer.canMark || retainer.inTraining) ? (
                    <div data-slot="retainer-switch">
                        <FieldLabel as="p">{t("retainerCreate.label")}</FieldLabel>
                        <ToggleSwitchUI
                            checked={retainer.retainer}
                            onCheckedChange={(next) => void changeRetainer(next)}
                            disabled={
                                retainerBusy ||
                                retainer.inTraining ||
                                (!!retainer.matterId && retainer.role !== "matter_owner") ||
                                (retainer.retainer && retainer.hasRequests)
                            }
                            aria-label={t("retainerCreate.label")}
                            aria-describedby="project-details-retainer-help"
                        >
                            {retainer.retainer ? t("projects.on") : t("projects.off")}
                        </ToggleSwitchUI>
                        <p id="project-details-retainer-help" className="mt-1.5 text-xs text-gray-500">
                            {retainer.inTraining
                                ? t("retainerCreate.inTraining")
                                : retainer.matterId && retainer.role !== "matter_owner"
                                ? t("retainerCreate.onlyOwner")
                                : retainer.retainer && retainer.hasRequests
                                  ? t("retainerCreate.hasRequests")
                                  : retainer.retainer
                                    ? t("retainerCreate.helpOn")
                                    : t("retainerCreate.help")}
                        </p>
                        {retainerNote === "off" && !retainer.retainer ? (
                            <p className="mt-1.5 text-xs text-gray-500">{t("retainerCreate.offDone")}</p>
                        ) : null}
                        {retainerNote === "on" && retainer.retainer ? (
                            <p className="mt-1.5 text-xs text-gray-500">{t("retainerCreate.onDone")}</p>
                        ) : null}
                        {retainer.matterId && retainer.role === "matter_owner" && !retainer.inTraining ? (
                            <TextButtonUI
                                type="button"
                                size="sm"
                                className="mt-1 pointer-coarse:min-h-11"
                                onClick={() => setTeamStep("edit")}
                            >
                                {t("retainerCreate.editTeam")}
                            </TextButtonUI>
                        ) : null}
                    </div>
                ) : null}

                {project.org_id ? (
                    <ReviewMarkField orgId={project.org_id} scope="project" targetId={project.id} />
                ) : null}
            </div>
        </Modal>
    );
}
