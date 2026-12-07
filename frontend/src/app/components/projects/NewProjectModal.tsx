"use client";

import { isAbortError } from "@mike/client";
import { useEffect, useRef, useState } from "react";
import { Upload, X } from "lucide-react";
import {
    UploadBatchError,
    addDocumentToProject,
    createProject,
    failedUploadMessage,
    grantProjectAccess,
    setProjectMemoryEnabled,
    updateProject,
    uploadProjectDocuments,
} from "@/app/lib/mikeApi";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import { FileDirectory } from "../shared/FileDirectory";
import type { ContentVisibility, Document, Project } from "../shared/types";
import { useAuth } from "@/app/contexts/AuthContext";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { Modal } from "../modals/Modal";
import { FieldLabel, FormTextInput } from "../ui/form-field";
import { ToggleSwitchUI } from "@mike/ui";
import { ProjectPracticeField } from "./ProjectPracticeField";
import { userFacingApiError } from "@/app/lib/userFacingError";
import {
    PERSONAL_WORKSPACE as ACTIVE_PERSONAL_WORKSPACE,
    useWorkspace,
} from "@/app/contexts/WorkspaceContext";
import { createSecureUuid } from "@mike/client";
import {
    CreateAccessStep,
    type PendingDirectGrant,
    type PendingOrgOverride,
} from "../modals/CreateAccessStep";
import { AccessVisibilityField } from "../modals/AccessVisibilityField";
import { settleBulkRequests } from "@/app/lib/bulkRequests";
import { useTranslations } from "next-intl";
import { formatBytes } from "./ProjectPageParts";

const PERSONAL_WORKSPACE = "__personal__";

interface Props {
    open: boolean;
    /**
     * Dismissal. `createdWithoutHandover` is true when the project exists but
     * a later step failed, so it never reached `onCreated` — the caller has to
     * refetch or the new project stays invisible until a reload.
     */
    onClose: (createdWithoutHandover?: boolean) => void;
    onCreated: (project: Project) => void;
}

/** Collects project details, pending access choices, and documents before creating the project. */
export function NewProjectModal({ open, onClose, onCreated }: Props) {
    const t = useTranslations();
    const mfa = useMfaStepUp();
    const [step, setStep] = useState<"details" | "access" | "documents">(
        "details",
    );
    const [name, setName] = useState("");
    const [cmNumber, setCmNumber] = useState("");
    const [practice, setPractice] = useState("");
    const [sharedUsers, setSharedUsers] = useState<PendingDirectGrant[]>([]);
    const [orgOverrides, setOrgOverrides] = useState<PendingOrgOverride[]>([]);
    // A new project is created in the workspace the person is working in:
    // an organization's, or their own. There is no choosing another one here,
    // because a project made elsewhere would not appear in the list this
    // modal was opened from, and work cannot be shared across organizations.
    const { workspaceId: activeWorkspaceId, activeOrganization } =
        useWorkspace();
    const orgId =
        activeWorkspaceId && activeWorkspaceId !== ACTIVE_PERSONAL_WORKSPACE
            ? activeWorkspaceId
            : PERSONAL_WORKSPACE;
    const organizationName = activeOrganization?.name ?? null;
    // Inside an organization a project is private — shared with individuals
    // — unless its creator makes it public on the details step.
    const [visibility, setVisibility] = useState<ContentVisibility>("private");
    const [memoryEnabled, setMemoryEnabled] = useState(true);
    // Donna reads each new request of the project; checked unless the lawyer says otherwise.
    const [donnaEnabled, setDonnaEnabled] = useState(true);
    const memoryEditedRef = useRef(false);
    const [selectedDocuments, setSelectedDocuments] = useState<Document[]>([]);
    const [pendingFiles, setPendingFiles] = useState<File[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    // A project created with only some of its files attached. The modal holds
    // it until the user has read which files are missing.
    const [pendingProject, setPendingProject] = useState<Project | null>(null);
    // Mirrors `createdProjectRef` for rendering: a ref does not re-render, and
    // the wizard has to change shape the moment the project is real. Back
    // still works — a failed grant or attachment is retried from the step it
    // failed on — but the fields that identify the project (name, CM number,
    // practice, workspace) lock, because a retry reuses the project already
    // created and would ignore any edit made to them.
    const [projectExists, setProjectExists] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const practiceEditedRef = useRef(false);
    // The project is created before its grants are written and its documents
    // are attached. Remember it so a retry after either kind of failure
    // reuses the project the user already has instead of creating a second
    // one.
    const createdProjectRef = useRef<Project | null>(null);
    // Attachment work already done against that project. A retry after a
    // failed step must not re-upload a file or re-link a document that landed
    // on the first attempt, or the project ends up with duplicates.
    //
    // Keyed by the File itself, not by its name. A name is neither unique nor
    // stable: two files called `contract.pdf` from different folders are two
    // uploads, and the server trims the name it stores, so ` notes.docx `
    // came back as `notes.docx`, never matched the pending file, and was
    // uploaded again on every retry. The identity of the object the user
    // picked is the only thing that answers "have I already sent this one?".
    const uploadedFilesRef = useRef<Set<File>>(new Set());
    // The id each file is uploaded under, so an outcome can be traced back to
    // the File that produced it even when two of them share a name.
    const uploadClientIdsRef = useRef<Map<File, string>>(new Map());
    const linkedDocumentIdsRef = useRef<Set<string>>(new Set());
    const { user } = useAuth();
    const { profile } = useUserProfile();
    const preferredPractice =
        profile?.practiceAreas.find((area) => area.trim())?.trim() ?? "";
    const projectMemoryDefault = profile?.projectMemoryDefault !== false;
    const ownEmail = user?.email?.trim().toLowerCase() ?? null;
    const formId = "new-project-modal-form";

    useEffect(() => {
        if (!open) {
            practiceEditedRef.current = false;
            return;
        }
        if (!preferredPractice || practiceEditedRef.current) return;
        setPractice(preferredPractice);
    }, [open, preferredPractice]);

    // The account's saved default seeds this project's memory setting, until
    // the creator says otherwise for this one project.
    useEffect(() => {
        if (!open) {
            memoryEditedRef.current = false;
            return;
        }
        if (memoryEditedRef.current) return;
        setMemoryEnabled(projectMemoryDefault);
    }, [open, projectMemoryDefault]);

    if (!open) return null;

    function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
        const files = Array.from(e.target.files ?? []);
        e.target.value = "";
        if (!files.length) return;
        // Deduplicated by identity, not by name. The old name test silently
        // dropped the second of two files called `contract.pdf` — a normal
        // thing to attach from two different folders — and the user was never
        // told one of their picks had not been taken.
        // The same File object is listed once, within one pick or across
        // picks. Two different files that share a name are both kept.
        setPendingFiles((prev) => {
            const next = [...new Set([...prev, ...files])];
            return next.length === prev.length ? prev : next;
        });
    }

    /** Takes a file off the "to upload" list before the project is created. */
    function removePendingFile(file: File) {
        setPendingFiles((prev) => prev.filter((entry) => entry !== file));
    }

    /** A stable per-file upload id, so outcomes map back to their File. */
    function uploadClientId(file: File): string {
        const existing = uploadClientIdsRef.current.get(file);
        if (existing) return existing;
        const clientId = createSecureUuid();
        uploadClientIdsRef.current.set(file, clientId);
        return clientId;
    }

    function finishCreation(project: Project) {
        onCreated(project);
        resetForm();
        onClose();
    }

    function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
        e.preventDefault();
        if (!name.trim()) return;
        if (step === "details") {
            setStep("access");
            return;
        }
        if (step === "access") {
            setStep("documents");
        }
    }

    async function createProjectFromDocuments() {
        if (!name.trim() || loading || step !== "documents") return;
        setLoading(true);
        setError("");
        try {
            // "Continue" after a partial upload hands the project over, but
            // only once every listed file has had its attempt: a file added
            // after the failure was never sent, so it falls through to the
            // normal flow below, which uploads it (and retries the failed
            // ones) instead of closing over it silently.
            const neverAttempted = pendingFiles.some(
                (file) => !uploadClientIdsRef.current.has(file),
            );
            if (pendingProject && !neverAttempted) {
                let project = pendingProject;
                if (project.memory_enabled !== memoryEnabled) {
                    await setProjectMemoryEnabled(project.id, memoryEnabled);
                    project = { ...project, memory_enabled: memoryEnabled };
                }
                finishCreation(project);
                return;
            }
            // Create, then grant each recipient through the role-aware access
            // endpoint, which also supports recipients without an account.
            let project = createdProjectRef.current;
            const retrying = !!project;
            if (!project) {
                const trimmedPractice =
                    practice.trim() && practice.trim() !== "Other"
                        ? practice.trim()
                        : undefined;
                // Visibility is an organization's setting; a personal
                // project is sent without one, as it always was.
                project =
                    orgId !== PERSONAL_WORKSPACE
                        ? await createProject(
                              name.trim(),
                              cmNumber.trim() || undefined,
                              trimmedPractice,
                              orgId,
                              memoryEnabled,
                              visibility,
                              donnaEnabled,
                          )
                        : await createProject(
                              name.trim(),
                              cmNumber.trim() || undefined,
                              trimmedPractice,
                              undefined,
                              memoryEnabled,
                          );
            } else if (project.memory_enabled !== memoryEnabled) {
                // A failed grant or attachment leaves the newly created
                // project available for retry. If the user goes Back and
                // changes the memory choice, persist that choice before
                // retrying anything else; changing only the optimistic row
                // would violate an explicit opt-out.
                await setProjectMemoryEnabled(project.id, memoryEnabled);
                project = { ...project, memory_enabled: memoryEnabled };
            }
            // Same for who can open it: a retry after going Back must
            // apply the choice now on screen, not the one the project was
            // first created with. A project created just above already has
            // it, and is only stamped so a later retry can compare.
            if (orgId !== PERSONAL_WORKSPACE) {
                if (
                    retrying &&
                    (project.visibility ?? "private") !== visibility
                )
                {
                    const projectId = project.id;
                    await mfa.run(() => updateProject(projectId, { visibility }));
                }
                project = { ...project, visibility };
                // Same for Donna's box: an explicit opt-out is never lost to a retry.
                if (retrying && (project.donna_enabled ?? true) !== donnaEnabled) {
                    await updateProject(project.id, { donna_enabled: donnaEnabled });
                    project = { ...project, donna_enabled: donnaEnabled };
                }
            }
            createdProjectRef.current = project;
            setProjectExists(true);

            // Grants run before the attachment work: a refusal here stops the
            // submit, and anything already uploaded or linked would otherwise
            // have to be redone on the retry — which duplicated documents.
            //
            // Sequential: these are a handful of addresses, and one refusal
            // should be reported with its own message rather than lost in a
            // race. The endpoint upserts, so a retry after a partial failure
            // is safe.
            const recipients = (
                orgId === PERSONAL_WORKSPACE ? sharedUsers : orgOverrides
            ).filter((entry) => !ownEmail || entry.email !== ownEmail);
            const createdId = project.id;
            const grantFailures: { email: string; detail: string }[] = [];
            for (const entry of recipients) {
                try {
                    await mfa.run(() =>
                        grantProjectAccess(createdId, entry.email, entry.role),
                    );
                } catch (err: unknown) {
                    // Declining the code prompt is the person's choice: say what was not done, and do not ask again for the rest.
                    if (isAbortError(err)) {
                        grantFailures.push({ email: entry.email, detail: t("popups.verificationCancelled") });
                        break;
                    }
                    grantFailures.push({
                        email: entry.email,
                        detail: userFacingApiError(err, "the request failed"),
                    });
                }
            }
            if (grantFailures.length > 0) {
                // The project exists, so say so — and stay open rather than
                // navigating away from the only place that knows the sharing
                // did not happen. Pressing Create again retries the grants
                // against the same project.
                // Say what happened to the documents too. The submit stops
                // here, so nothing the user attached has been sent yet — and
                // an error that mentions only the sharing reads as though the
                // files went in, which is the opposite of the truth.
                const stillPending =
                    selectedDocuments.filter(
                        (document) =>
                            !linkedDocumentIdsRef.current.has(document.id),
                    ).length +
                    pendingFiles.filter(
                        (file) => !uploadedFilesRef.current.has(file),
                    ).length;
                setError(
                    t("projects.projectCreatedButAccessNotGranted", {
                        emails: grantFailures.map((failure) => failure.email).join(", "),
                        detail: grantFailures[0].detail,
                    }) +
                        (stillPending > 0
                            ? ` ${t("projects.selectedFilesStillPendingAttach", { count: stillPending })}`
                            : ""),
                );
                // Stay open on THIS dialog: createdProjectRef holds the
                // project, so pressing Create again retries only the grants.
                return;
            }

            // Only documents this modal has not already linked: a retry after
            // a later failure must not add the same document twice.
            const documentsToLink = selectedDocuments.filter(
                (document) => !linkedDocumentIdsRef.current.has(document.id),
            );
            const links = await settleBulkRequests(documentsToLink, (document) =>
                addDocumentToProject(project.id, document.id),
            );
            links.succeeded.forEach((document) =>
                linkedDocumentIdsRef.current.add(document.id),
            );
            const failedLinkNames = links.failed.map(
                (document) => document.filename,
            );

            // Same for uploads, tracked by File identity through the client id
            // each one is sent under — the outcome's `filename` is the
            // server's trimmed version and cannot be trusted to match.
            const filesToUpload = pendingFiles.filter(
                (file) => !uploadedFilesRef.current.has(file),
            );
            const uploadInputs = filesToUpload.map((file) => ({
                file,
                clientId: uploadClientId(file),
            }));
            const fileByClientId = new Map(
                uploadInputs.map((input) => [input.clientId, input.file]),
            );
            const recordCompletedUploads = (
                outcomes: { clientId: string; status: string }[],
            ) => {
                for (const outcome of outcomes) {
                    const file = fileByClientId.get(outcome.clientId);
                    if (outcome.status === "completed" && file)
                        uploadedFilesRef.current.add(file);
                }
            };
            let uploadFailure: string | null = null;
            if (uploadInputs.length > 0) {
                try {
                    const outcomes = await uploadProjectDocuments(
                        project.id,
                        uploadInputs,
                    );
                    recordCompletedUploads(outcomes);
                    if (
                        outcomes.some(
                            (outcome) => outcome.status !== "completed",
                        )
                    ) {
                        uploadFailure = failedUploadMessage(outcomes);
                    }
                } catch (uploadError) {
                    // Aborts, session-creation failures, and batch validation
                    // still throw; everything else comes back as outcomes.
                    if (uploadError instanceof UploadBatchError) {
                        recordCompletedUploads(uploadError.outcomes);
                    }
                    uploadFailure =
                        uploadError instanceof UploadBatchError
                            ? failedUploadMessage(uploadError.outcomes)
                            : userFacingApiError(
                                  uploadError,
                                  t("projects.theAttachedFilesCouldNot"),
                              );
                }
            }

            // Counted across attempts, not just this one, so a retry reports
            // the project's real document count.
            const attachedCount =
                linkedDocumentIdsRef.current.size +
                uploadedFilesRef.current.size;
            const requestedCount =
                selectedDocuments.length + pendingFiles.length;
            const failureMessage = [
                uploadFailure,
                failedLinkNames.length > 0
                    ? `${failedLinkNames.join(", ")} could not be added to the project.`
                    : null,
            ]
                .filter(Boolean)
                .join(" ");

            // POST /projects returns a bare row with no role fields, and
            // the list's fail-closed roleFrom() reads "no role fields" as
            // viewer — so the creator had no row menu, no Edit details and no
            // Delete on the project they just made until a refetch. This
            // row's standing is not unknown: the caller IS the creator, and a
            // creator derives Owner by definition. The same stamp the optimistic
            // chat row gets in ChatHistoryContext, for the same reason.
            const stamped = {
                ...project,
                is_owner: true,
                access_role: "owner" as const,
                // Belonging to an organization is not being shared with it:
                // the label follows what was actually chosen.
                access_scope:
                    orgId !== PERSONAL_WORKSPACE && visibility === "organization"
                        ? ("organization" as const)
                        : recipients.some((entry) => entry.role !== "deny")
                          ? ("shared" as const)
                          : ("private" as const),
                organization_name: organizationName,
                memory_enabled: memoryEnabled,
                ...(orgId !== PERSONAL_WORKSPACE ? { donna_enabled: donnaEnabled } : {}),
                ...(orgId === PERSONAL_WORKSPACE && recipients.length > 0
                    ? { direct_grant_count: recipients.length }
                    : {}),
            };

            if (failureMessage) {
                setError(failureMessage);
                // Nothing the user attached made it in: stay put so the primary
                // action retries the attachments against the same project,
                // instead of closing on a project with no documents.
                if (attachedCount === 0 && requestedCount > 0) return;
                // Partial success: the project is real, so let the user read
                // which files are missing before the modal hands it over.
                setPendingProject({
                    ...stamped,
                    document_count: attachedCount,
                });
                return;
            }

            finishCreation({ ...stamped, document_count: attachedCount });
        } catch (err: unknown) {
            // Declining the code prompt is the person's choice, not a failure: say nothing.
            if (isAbortError(err)) return;
            setError(userFacingApiError(err, t("projects.failedToCreateProject")));
        } finally {
            setLoading(false);
        }
    }

    function resetForm() {
        createdProjectRef.current = null;
        setProjectExists(false);
        uploadedFilesRef.current = new Set();
        uploadClientIdsRef.current = new Map();
        linkedDocumentIdsRef.current = new Set();
        setPendingProject(null);
        setStep("details");
        setName("");
        setCmNumber("");
        setPractice("");
        practiceEditedRef.current = false;
        setSharedUsers([]);
        setOrgOverrides([]);
        setSelectedDocuments([]);
        setPendingFiles([]);
        setVisibility("private");
        setMemoryEnabled(projectMemoryDefault);
        setError("");
    }

    function handleClose() {
        // Escape and the backdrop reach this too: dismissing a create that is
        // still in flight would leave the outcome unreportable.
        if (loading) return;
        // The project exists but never reached onCreated, so the caller's list
        // does not have it. Say so on the way out instead of leaving the row
        // invisible until a reload.
        const createdWithoutHandover = createdProjectRef.current !== null;
        resetForm();
        onClose(createdWithoutHandover);
    }

    const notYetUploaded = pendingFiles.filter(
        (file) => !uploadedFilesRef.current.has(file),
    );

    return (
        <Modal
            open={open}
            onClose={handleClose}
            breadcrumbs={[
                t("projects.projects"),
                t("projects.newProject"),
                step === "details"
                    ? t("projects.details")
                    : step === "access"
                      ? orgId === PERSONAL_WORKSPACE
                          ? t("projects.projectPageParts.access")
                          : t("projects.people")
                      : t("projects.addDocuments"),
            ]}
            secondaryAction={
                step === "documents"
                    ? {
                          label: notYetUploaded.length > 0 ? t("projects.uploadCount", { count: notYetUploaded.length }) : t("projects.upload"),
                          icon: <Upload className="h-3.5 w-3.5" />,
                          onClick: () => fileInputRef.current?.click(),
                          disabled: loading,
                      }
                    : step === "access"
                      ? {
                            label: t("projects.back"),
                            type: "button",
                            onClick: () => setStep("details"),
                            disabled: loading,
                        }
                      : undefined
            }
            cancelAction={
                step === "documents"
                    ? {
                          label: t("projects.back"),
                          onClick: () => setStep("access"),
                          // Back stays open once the project exists: a retry
                          // persists a changed memory choice before anything
                          // else, so the details step still describes
                          // something that can change. The one field it no
                          // longer describes is the workspace, which is locked
                          // below rather than retiring the whole step.
                          disabled: loading,
                      }
                    : step === "access"
                      ? {
                            label: t("projects.skip"),
                            type: "button",
                            onClick: () => {
                                setSharedUsers([]);
                                setOrgOverrides([]);
                                setStep("documents");
                            },
                            disabled: loading,
                        }
                      : undefined
            }
            primaryAction={
                step === "details"
                    ? {
                          label: t("projects.next"),
                          type: "button",
                          onClick: () => setStep("access"),
                          disabled: !name.trim() || loading,
                      }
                    : step === "access"
                      ? {
                            label: t("projects.next"),
                            type: "button",
                            onClick: () => setStep("documents"),
                            disabled: loading,
                        }
                      : {
                            label: loading
                                ? t("projects.creating")
                                : pendingProject
                                  ? t("projects.continue")
                                  : t("projects.createProject"),
                            type: "button",
                            onClick: () => void createProjectFromDocuments(),
                            disabled: !name.trim() || loading,
                        }
            }
        >
            {mfa.popup}
            <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={handleFileChange}
            />
            <form
                id={formId}
                onSubmit={handleSubmit}
                className="flex flex-col flex-1 min-h-0"
            >
                {step === "details" ? (
                    <div className="space-y-6">
                        <div>
                            <FieldLabel htmlFor="new-project-name">
                                {t("projects.projectName")}
                            </FieldLabel>
                            <FormTextInput
                                id="new-project-name"
                                type="text"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                placeholder={t("projects.addProjectName")}
                                variant="minimal"
                                // Once the project EXISTS the retry reuses
                                // `createdProjectRef` and never reads these
                                // fields again, so an edit made here on the
                                // second attempt was silently discarded. The
                                // fields that identify the project lock with
                                // the workspace selector below.
                                disabled={projectExists}
                                autoFocus
                            />
                        </div>

                        <div>
                            <FieldLabel htmlFor="new-project-cm-number">
                                {t("projects.cmNumber")}
                            </FieldLabel>
                            <FormTextInput
                                id="new-project-cm-number"
                                type="text"
                                value={cmNumber}
                                onChange={(e) => setCmNumber(e.target.value)}
                                placeholder={t("projects.addACmNumber")}
                                variant="minimal"
                                className="text-xl text-gray-600"
                                disabled={projectExists}
                                aria-describedby="new-project-cm-help"
                            />
                            <p
                                id="new-project-cm-help"
                                className="mt-1.5 text-xs text-gray-500"
                            >
                                {t("projects.cmNumberHelp")}
                            </p>
                        </div>

                        <div>
                            <FieldLabel htmlFor="new-project-practice">
                                {t("projects.practiceOptional")}
                            </FieldLabel>
                            <ProjectPracticeField
                                id="new-project-practice"
                                value={practice}
                                onChange={(value) => {
                                    practiceEditedRef.current = true;
                                    setPractice(value);
                                }}
                                disabled={projectExists}
                            />
                            <p className="mt-1.5 text-xs text-gray-500">
                                {t("projects.practiceHelp")}
                            </p>
                        </div>

                        {orgId !== PERSONAL_WORKSPACE ? (
                            <AccessVisibilityField
                                visibility={visibility}
                                onChange={(next) => {
                                    setVisibility(next);
                                    // What was lined up for the other
                                    // setting does not carry over: named
                                    // people belong to a private project,
                                    // and denials to a public one.
                                    setOrgOverrides([]);
                                }}
                                organizationName={organizationName}
                                resourceNoun="project"
                                disabled={loading}
                            />
                        ) : null}
                        {projectExists && (
                            <p className="text-sm text-gray-500">
                                {t("projects.theProjectHasBeenCreatedSo")}
                            </p>
                        )}

                        <div>
                            <FieldLabel as="p">{t("projects.projectMemory")}</FieldLabel>
                            <ToggleSwitchUI
                                checked={memoryEnabled}
                                onCheckedChange={(enabled) => {
                                    memoryEditedRef.current = true;
                                    setMemoryEnabled(enabled);
                                }}
                                aria-label={t("projects.enableProjectMemory")}
                            >
                                {memoryEnabled ? t("projects.on") : t("projects.off")}
                            </ToggleSwitchUI>
                        </div>

                        {orgId !== PERSONAL_WORKSPACE ? (
                            <div>
                                <FieldLabel as="p">{t("donna.project.label")}</FieldLabel>
                                <ToggleSwitchUI
                                    checked={donnaEnabled}
                                    onCheckedChange={setDonnaEnabled}
                                    aria-label={t("donna.project.enable")}
                                    aria-describedby="new-project-donna-help"
                                >
                                    {donnaEnabled ? t("projects.on") : t("projects.off")}
                                </ToggleSwitchUI>
                                <p
                                    id="new-project-donna-help"
                                    className="mt-1.5 text-xs text-gray-500"
                                >
                                    {t("donna.project.help")}
                                </p>
                            </div>
                        ) : null}
                    </div>
                ) : step === "access" ? (
                    <CreateAccessStep
                        orgId={orgId === PERSONAL_WORKSPACE ? null : orgId}
                        organizationName={organizationName}
                        currentUserEmail={user?.email ?? null}
                        currentUserProfile={profile}
                        currentUserId={user?.id ?? null}
                        directGrants={sharedUsers}
                        onDirectGrantsChange={setSharedUsers}
                        orgOverrides={orgOverrides}
                        onOrgOverridesChange={setOrgOverrides}
                        ownerLabel={t("projects.projectOwners")}
                        visibility={visibility}
                    />
                ) : (
                    <div className="flex min-h-0 flex-1 flex-col gap-4">
                        {pendingFiles.length > 0 && (
                            <section
                                aria-labelledby="new-project-pending-heading"
                                className="shrink-0"
                            >
                                <h3
                                    id="new-project-pending-heading"
                                    className="text-sm font-medium text-gray-700"
                                >
                                    {t("projects.pendingFilesHeading")} (
                                    {notYetUploaded.length})
                                </h3>
                                <ul className="mt-2 max-h-36 divide-y divide-gray-100 overflow-y-auto rounded-md border border-gray-100">
                                    {pendingFiles.map((file, index) => (
                                        <li
                                            key={`${index}-${file.name}-${file.size}`}
                                            className="flex min-w-0 items-center gap-2 px-2 py-1.5 text-xs"
                                        >
                                            <span className="min-w-0 flex-1 truncate text-gray-700">
                                                {file.name}
                                            </span>
                                            <span className="shrink-0 text-gray-400">
                                                {formatBytes(file.size)}
                                            </span>
                                            {uploadedFilesRef.current.has(file) ? (
                                                <span className="shrink-0 text-gray-500">
                                                    {t("projects.pendingFileUploaded")}
                                                </span>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        removePendingFile(file)
                                                    }
                                                    disabled={loading}
                                                    aria-label={t(
                                                        "projects.removePendingFile",
                                                        { filename: file.name },
                                                    )}
                                                    className="shrink-0 rounded p-0.5 text-gray-500 hover:bg-gray-100 disabled:opacity-40"
                                                >
                                                    <X className="h-3.5 w-3.5" />
                                                </button>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                                <p className="mt-1.5 text-xs text-gray-500">
                                    {t("projects.pendingFilesNote")}
                                </p>
                            </section>
                        )}
                        <div className="flex min-h-0 flex-1 flex-col">
                            <h3 className="mb-2 shrink-0 text-sm font-medium text-gray-700">
                                {t("projects.existingDocumentsHeading")}
                            </h3>
                            <FileDirectory
                                selectedDocuments={selectedDocuments}
                                onChange={setSelectedDocuments}
                                showTabs
                                destination="new-project"
                            />
                        </div>
                    </div>
                )}

                {error && (
                    // role="alert" so the failure is announced, not just
                    // painted red under a form the user may not be looking at.
                    <p role="alert" className="mt-3 text-sm text-red-500">
                        {error}
                    </p>
                )}
            </form>
        </Modal>
    );
}
