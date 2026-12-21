"use client";

import { useState } from "react";
import { Download, Trash2 } from "lucide-react";
import { PillButtonUI, GlassCardUI } from "@mike/ui";
import {
  SettingsDescription,
  SettingsLabel,
  SettingsManagedRow,
  SettingsNotice,
} from "@/app/components/settings/SettingsText";
import { CitationCheckCard } from "@/app/components/settings/CitationCheckCard";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { useChatHistoryContext } from "@/app/contexts/ChatHistoryContext";
import {
  PERSONAL_WORKSPACE,
  PERSONAL_WORKSPACE_LABEL,
  useWorkspace,
} from "@/app/contexts/WorkspaceContext";
import { useHasMultipleWorkspaces } from "@/app/hooks/useHasMultipleWorkspaces";
import { useMemberDataActions } from "@/app/hooks/useMemberDataActions";
import { EmptyState } from "@/app/components/ui/empty-state";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import {
  MfaVerificationPopup,
  needsMfaVerification,
} from "@/app/components/popups/MfaVerificationPopup";
import {
  deleteAllChats,
  deleteAllLibrary,
  deleteAllMemories,
  deleteAllPlaybooks,
  deleteAllProjects,
  deleteAllSkills,
  deleteAllTabularReviews,
  isMfaRequiredError,
  type BulkDeleteResult,
  type UserExportType,
} from "@/app/lib/mikeApi";
import { notifyError, notifyInfo } from "@/app/lib/userFacingError";
import { saveUserExport } from "@/app/lib/userExportDownload";
import { useTranslations } from "next-intl";
import type { Translate } from "@/i18n/Translate";

type DeleteDataAction =
  | "chats"
  | "tabular-reviews"
  | "projects"
  | "library"
  | "playbooks"
  | "skills"
  | "memory";
type ExportDataAction =
  | "export-chats"
  | "export-tabular-reviews"
  | "export-account"
  | "export-projects"
  | "export-library"
  | "export-playbooks"
  | "export-skills"
  | "export-memory"
  | "export-everything";
type MfaRetryAction = DeleteDataAction | ExportDataAction;

/**
 * Every export of this screen: the job it asks for, the name its file falls
 * back to, and the words the person reads. Exports by function (projects,
 * library, playbooks, skills) and «Descargar todo» are cut from the same
 * builder as the account export, so they carry only what the person can open
 * today.
 */
const EXPORTS = {
  "export-chats": { type: "chats", file: "litt-chat-export.json", fail: "settings.privacyData.actions.exportYourChats" },
  "export-tabular-reviews": {
    type: "tabular-reviews",
    file: "litt-tabular-reviews-export.json",
    fail: "settings.privacyData.actions.exportYourTabularReviews",
  },
  "export-account": { type: "account", file: "litt-account-export.json", fail: "settings.privacyData.actions.exportYourAccountData" },
  "export-projects": {
    type: "projects",
    file: "litt-projects-export.json",
    fail: "settings.privacyData.actions.exportYourProjects",
    label: "settings.privacyData.exportProjects",
    description: "settings.privacyData.downloadProjects",
  },
  "export-library": {
    type: "library",
    file: "litt-library-export.json",
    fail: "settings.privacyData.actions.exportYourLibrary",
    label: "settings.privacyData.exportLibrary",
    description: "settings.privacyData.downloadLibrary",
  },
  "export-playbooks": {
    type: "playbooks",
    file: "litt-playbooks-export.json",
    fail: "settings.privacyData.actions.exportYourPlaybooks",
    label: "settings.privacyData.exportPlaybooks",
    description: "settings.privacyData.downloadPlaybooks",
  },
  "export-skills": {
    type: "skills",
    file: "litt-skills-export.json",
    fail: "settings.privacyData.actions.exportYourSkills",
    label: "settings.privacyData.exportSkills",
    description: "settings.privacyData.downloadSkills",
  },
  "export-memory": { type: "memory-zip", file: "litt-memory-export.zip", fail: "settings.privacyData.actions.exportYourMemory" },
  "export-everything": {
    type: "everything",
    file: "litt-everything-export.zip",
    fail: "settings.privacyData.actions.exportEverything",
  },
} as const satisfies Record<
  ExportDataAction,
  { type: UserExportType; file: string; fail: string; label?: string; description?: string }
>;

/** The exports by function, in the order of the screen. */
const FUNCTION_EXPORTS = [
  "export-projects",
  "export-library",
  "export-playbooks",
  "export-skills",
] as const;

/** The deletes by function that follow the single-item rules; each says what it kept. */
const FUNCTION_DELETES = [
  { kind: "library", label: "settings.privacyData.deleteAllLibrary", description: "settings.privacyData.permanentlyDeleteYourLibrary" },
  { kind: "playbooks", label: "settings.privacyData.deleteAllPlaybooks", description: "settings.privacyData.permanentlyDeleteYourPlaybooks" },
  { kind: "skills", label: "settings.privacyData.deleteAllSkills", description: "settings.privacyData.permanentlyDeleteYourSkills" },
] as const satisfies readonly { kind: DeleteDataAction; label: string; description: string }[];

const isDev = process.env.NODE_ENV !== "production";
const devLog = (...args: Parameters<typeof console.log>) => {
  if (isDev) console.log(...args);
};

/**
 * The confirmation for deleting data in one workspace. Each "Delete all"
 * reaches the active workspace only. `workspaceName` is set when the person
 * has more than one workspace, and the copy then says which; with only
 * Personal there is nothing to tell apart, and it names none.
 */
function deleteDataCopy(
  t: Translate,
  action: DeleteDataAction,
  personal: boolean,
  workspaceName: string | null,
): { title: string; message: string } {
  const values = {
    scoped: workspaceName ? "yes" : "no",
    workspace: workspaceName ?? "",
  };
  const undo = t("settings.privacyData.cannotBeUndone");
  switch (action) {
    case "chats":
      return {
        title: t("settings.privacyData.deleteTitle.chats", values),
        message: `${t("settings.privacyData.deleteBody.chats", values)} ${undo}`,
      };
    case "tabular-reviews":
      return {
        title: t("settings.privacyData.deleteTitle.tabularReviews", values),
        message: `${t("settings.privacyData.deleteBody.tabularReviews", values)} ${undo}`,
      };
    case "projects":
      return {
        title: t("settings.privacyData.deleteTitle.projects", values),
        message: `${t(personal ? "settings.privacyData.deleteBody.projectsPersonal" : "settings.privacyData.deleteBody.projectsShared", values)} ${undo}`,
      };
    case "library":
    case "playbooks":
    case "skills":
      return {
        title: t(`settings.privacyData.deleteTitle.${action}`, values),
        message: `${t(`settings.privacyData.deleteBody.${action}`, values)} ${undo}`,
      };
    case "memory":
      return {
        title: t("settings.privacyData.deleteTitle.memory", values),
        message: `${t(personal ? "settings.privacyData.deleteBody.memoryPersonal" : "settings.privacyData.deleteBody.memoryShared", values)} ${undo}`,
      };
  }
}

/** Imperative, lower case: "Couldn't delete your chats". */
const DELETE_ACTION_KEYS = {
  chats: "settings.privacyData.actions.deleteYourChats",
  "tabular-reviews": "settings.privacyData.actions.deleteYourTabularReviews",
  projects: "settings.privacyData.actions.deleteYourProjects",
  library: "settings.privacyData.actions.deleteYourLibrary",
  playbooks: "settings.privacyData.actions.deleteYourPlaybooks",
  skills: "settings.privacyData.actions.deleteYourSkills",
  memory: "settings.privacyData.actions.deleteYourMemory",
} as const satisfies Record<DeleteDataAction, string>;

// Exports and deletion work on the active workspace, and in an organization
// only as far as its owners allow members. Keyed by workspace, so switching
// drops a confirmation or verification still open for the old one rather
// than carrying it into the new one.
export default function PrivacyDataPage() {
  const t = useTranslations();
  const { workspaceId, activeOrganization, personalWorkspaceDisabled } =
    useWorkspace();
  const multipleWorkspaces = useHasMultipleWorkspaces();
  const { canExport, canDelete } = useMemberDataActions();
  // A firm-managed account cannot open its personal space, but the data in it
  // is still the person's: they keep downloading and deleting it from here.
  if (personalWorkspaceDisabled) {
    return (
      <PrivacyData
        key={PERSONAL_WORKSPACE}
        workspace={PERSONAL_WORKSPACE}
        workspaceName={null}
        canExport
        canDelete
      />
    );
  }
  const workspace = workspaceId ?? PERSONAL_WORKSPACE;
  if (!canExport && !canDelete) {
    return (
      <div className="space-y-8">
        <CitationCheckCard />
        <EmptyState
          title={t("settings.privacyData.managedByYourOrganization")}
          description={t("settings.privacyData.managedByOwnersDescription", { name: activeOrganization?.name ?? t("settings.privacyData.thisOrganization") })}
        />
      </div>
    );
  }
  return (
    <PrivacyData
      key={workspace}
      workspace={workspace}
      workspaceName={
        multipleWorkspaces
          ? (activeOrganization?.name ?? PERSONAL_WORKSPACE_LABEL)
          : null
      }
      canExport={canExport}
      canDelete={canDelete}
    />
  );
}

/**
 * What the firm's owners keep to themselves is still said: a section with its
 * own title and «Lo administra tu despacho», never a section that vanishes
 * without a word.
 */
function ManagedDataSection({ id, title }: { id: string; title: string }) {
  const t = useTranslations();
  const { activeOrganization } = useWorkspace();
  return (
    <section className="space-y-3" aria-labelledby={id}>
      <SettingsHeading id={id}>{title}</SettingsHeading>
      <GlassCardUI>
        <SettingsManagedRow>
          <b>{t("settings.privacyData.managedByYourOrganization")}.</b>{" "}
          {t("settings.privacyData.managedByOwnersDescription", {
            name: activeOrganization?.name ?? t("settings.privacyData.thisOrganization"),
          })}
        </SettingsManagedRow>
      </GlassCardUI>
    </section>
  );
}

function PrivacyData({
  workspace,
  workspaceName,
  canExport,
  canDelete,
}: {
  /** "personal" or an organization id. */
  workspace: string;
  /** The workspace's name when the person has more than one, else null. */
  workspaceName: string | null;
  canExport: boolean;
  canDelete: boolean;
}) {
  const t = useTranslations();
  const { loadChats, setCurrentChatId } = useChatHistoryContext();
  const [pendingDeleteAction, setPendingDeleteAction] =
    useState<DeleteDataAction | null>(null);
  const [deletingAction, setDeletingAction] = useState<DeleteDataAction | null>(
    null,
  );
  const [pendingMfaAction, setPendingMfaAction] =
    useState<MfaRetryAction | null>(null);
  const [exportingAction, setExportingAction] =
    useState<ExportDataAction | null>(null);

  const runAsyncExport = (type: UserExportType, fallbackFilename: string) =>
    saveUserExport(type, { workspace }, fallbackFilename);

  const handleExport = async (action: ExportDataAction) => {
    devLog("[privacy-data/mfa] export requested", { action });
    const { type, file, fail } = EXPORTS[action];
    setExportingAction(action);
    try {
      if (await needsMfaVerification()) {
        setPendingMfaAction(action);
        return;
      }
      await runAsyncExport(type, file);
    } catch (error) {
      devLog("[privacy-data/mfa] export failed", {
        action,
        isMfaRequired: isMfaRequiredError(error),
        error,
      });
      if (isMfaRequiredError(error)) {
        setPendingMfaAction(action);
        return;
      }
      notifyError(error, {
        action: t(fail),
        onRetry: () => void handleExport(action),
      });
    } finally {
      setExportingAction(null);
    }
  };
  const exporting = (action: ExportDataAction) => exportingAction === action;
  const exportLabel = (action: ExportDataAction) =>
    exporting(action) ? t("settings.privacyData.exporting") : t("settings.privacyData.export");

  const handleDeleteData = async (action: DeleteDataAction) => {
    devLog("[privacy-data/mfa] delete requested", { action });
    setDeletingAction(action);
    try {
      if (await needsMfaVerification()) {
        setPendingDeleteAction(null);
        setPendingMfaAction(action);
        return;
      }
      if (action === "chats") {
        await deleteAllChats(workspace);
        setCurrentChatId(null);
        await loadChats();
      } else if (action === "tabular-reviews") {
        await deleteAllTabularReviews(workspace);
      } else if (action === "memory") {
        await deleteAllMemories(workspace);
      } else {
        const result: BulkDeleteResult =
          action === "library"
            ? await deleteAllLibrary(workspace)
            : action === "playbooks"
              ? await deleteAllPlaybooks(workspace)
              : action === "skills"
                ? await deleteAllSkills(workspace)
                : await deleteAllProjects(workspace);
        if (action === "projects") {
          setCurrentChatId(null);
          await loadChats();
        }
        // What stayed is said, never silently dropped.
        if (result.kept > 0) {
          notifyInfo(
            t("settings.privacyData.keptTitle"),
            t("settings.privacyData.kept", { count: result.kept }),
          );
        }
      }
      setPendingDeleteAction(null);
    } catch (error) {
      devLog("[privacy-data/mfa] delete failed", {
        action,
        isMfaRequired: isMfaRequiredError(error),
        error,
      });
      if (isMfaRequiredError(error)) {
        setPendingDeleteAction(null);
        setPendingMfaAction(action);
        return;
      }
      notifyError(error, {
        action: t(DELETE_ACTION_KEYS[action]),
        // Re-open the confirmation rather than deleting again from the
        // notice: this erases data permanently, so it is always the dialog
        // that starts it.
        onRetry: () => setPendingDeleteAction(action),
      });
    } finally {
      setDeletingAction(null);
    }
  };

  const handleMfaVerified = async () => {
    const action = pendingMfaAction;
    devLog("[privacy-data/mfa] verification callback", { action });
    setPendingMfaAction(null);
    if (!action) return;

    if (action in EXPORTS) {
      await handleExport(action as ExportDataAction);
    } else {
      await handleDeleteData(action as DeleteDataAction);
    }
  };

  const personal = workspace === PERSONAL_WORKSPACE;
  const pendingDeleteCopy = pendingDeleteAction
    ? deleteDataCopy(t, pendingDeleteAction, personal, workspaceName)
    : null;

  return (
    <div className="space-y-8">
      {/* Personal, not the firm's: the opt-out belongs to this person. */}
      <CitationCheckCard />
      {!canExport && <ManagedDataSection id="export-data" title={t("settings.privacyData.exportData")} />}
      {canExport && (
        <section className="space-y-3">
          <SettingsHeading id="export-data">{t("settings.privacyData.exportData")}</SettingsHeading>
          {workspaceName && (
            <SettingsDescription>
              {t("settings.privacyData.exportsDataInWorkspacenameOnlyTo", { workspaceName })}
            </SettingsDescription>
          )}
          <GlassCardUI>
            <SettingsRow>
              <div className="space-y-1">
                <SettingsLabel>{t("settings.privacyData.exportChats")}</SettingsLabel>
                <SettingsDescription>
                  {t("settings.privacyData.downloadAssistantAndTabularReviewChat")}
                </SettingsDescription>
              </div>
              <PillButtonUI
                tone="white"
                size="sm"
                onClick={() => void handleExport("export-chats")}
                disabled={!!exportingAction}
                loading={exporting("export-chats")}
                className="shrink-0"
              >
                <Download className="h-4 w-4 shrink-0" />
                {exportLabel("export-chats")}
              </PillButtonUI>
            </SettingsRow>
            <SettingsRow>
              <div className="space-y-1">
                <SettingsLabel>{t("settings.privacyData.exportTabularReviews")}</SettingsLabel>
                <SettingsDescription>
                  {t("settings.privacyData.downloadAllOwnedTabularReviewsCells")}
                </SettingsDescription>
              </div>
              <PillButtonUI
                tone="white"
                size="sm"
                onClick={() => void handleExport("export-tabular-reviews")}
                disabled={!!exportingAction}
                loading={exporting("export-tabular-reviews")}
                className="shrink-0"
              >
                <Download className="h-4 w-4 shrink-0" />
                {exportLabel("export-tabular-reviews")}
              </PillButtonUI>
            </SettingsRow>
            <SettingsRow>
              <div className="space-y-1">
                <SettingsLabel>{t("settings.privacyData.exportAccountJson")}</SettingsLabel>
                <SettingsDescription>
                  {workspace === PERSONAL_WORKSPACE
                    ? t("settings.privacyData.downloadAccountMetadataProjectsDocumentMetadata")
                    : t("settings.privacyData.downloadYourProjectsDocumentMetadataSkills")}
                </SettingsDescription>
              </div>
              <PillButtonUI
                tone="white"
                size="sm"
                onClick={() => void handleExport("export-account")}
                disabled={!!exportingAction}
                loading={exporting("export-account")}
                className="shrink-0"
              >
                <Download className="h-4 w-4 shrink-0" />
                {exportLabel("export-account")}
              </PillButtonUI>
            </SettingsRow>
            {FUNCTION_EXPORTS.map((action) => (
              <SettingsRow key={action}>
                <div className="space-y-1">
                  <SettingsLabel>
                    {t(EXPORTS[action].label)}
                  </SettingsLabel>
                  <SettingsDescription>
                    {t(EXPORTS[action].description)}
                  </SettingsDescription>
                </div>
                <PillButtonUI
                  tone="white"
                  size="sm"
                  aria-label={t(EXPORTS[action].label)}
                  onClick={() => void handleExport(action)}
                  disabled={!!exportingAction}
                  loading={exporting(action)}
                  className="shrink-0"
                >
                  <Download className="h-4 w-4 shrink-0" />
                  {exportLabel(action)}
                </PillButtonUI>
              </SettingsRow>
            ))}
            <SettingsRow>
              <div className="space-y-1">
                <SettingsLabel>{t("settings.privacyData.exportMemory")}</SettingsLabel>
                <SettingsDescription>
                  {t("settings.privacyData.downloadYourAppMemoryAndEvery")}
                </SettingsDescription>
              </div>
              <PillButtonUI
                tone="white"
                size="sm"
                aria-label={t("settings.privacyData.exportMemory")}
                onClick={() => void handleExport("export-memory")}
                disabled={!!exportingAction}
                loading={exporting("export-memory")}
                className="shrink-0"
              >
                <Download className="h-4 w-4 shrink-0" />
                {exportLabel("export-memory")}
              </PillButtonUI>
            </SettingsRow>
          </GlassCardUI>
          {/* Everything at once, in a card of its own below the exports by function. */}
          <GlassCardUI>
            <SettingsRow>
              <div className="space-y-1">
                <SettingsLabel>{t("settings.privacyData.exportEverythingTitle")}</SettingsLabel>
                <SettingsDescription>
                  {t("settings.privacyData.exportEverythingDescription")}
                </SettingsDescription>
              </div>
              <PillButtonUI
                tone="white"
                size="sm"
                aria-label={t("settings.privacyData.exportEverythingTitle")}
                onClick={() => void handleExport("export-everything")}
                disabled={!!exportingAction}
                loading={exporting("export-everything")}
                className="shrink-0"
              >
                <Download className="h-4 w-4 shrink-0" />
                {exporting("export-everything")
                  ? t("settings.privacyData.exporting")
                  : t("settings.privacyData.exportEverythingButton")}
              </PillButtonUI>
            </SettingsRow>
          </GlassCardUI>
        </section>
      )}

      {!canDelete && <ManagedDataSection id="delete-data" title={t("settings.privacyData.deleteData")} />}
      {canDelete && (
        <section className="space-y-3">
          <SettingsHeading id="delete-data">{t("settings.privacyData.deleteData")}</SettingsHeading>
          {/* Once, above the group of actions that delete; the only red. */}
          <SettingsNotice
            tone="irreversible"
            entries={[{ icon: "alert", label: t("settings.signals.cannotUndo") }]}
          >
            {workspaceName
              ? t("settings.privacyData.deletesDataInWorkspacenameOnlyTo", { workspaceName })
              : null}
          </SettingsNotice>
          <GlassCardUI>
            <SettingsRow>
              <div className="space-y-1">
                <SettingsLabel>{t("settings.privacyData.deleteAllChats")}</SettingsLabel>
                <SettingsDescription>
                  {t("settings.privacyData.permanentlyDeleteYourAssistantAndTabular")}
                </SettingsDescription>
              </div>
              <PillButtonUI
                tone="whiteDanger"
                size="sm"
                onClick={() => setPendingDeleteAction("chats")}
                disabled={!!deletingAction}
                loading={deletingAction === "chats"}
                className="w-full shrink-0 sm:w-auto"
              >
                <Trash2 className="h-4 w-4 shrink-0" />
                {t("settings.privacyData.deleteButton")}
              </PillButtonUI>
            </SettingsRow>
            <SettingsRow>
              <div className="space-y-1">
                <SettingsLabel>{t("settings.privacyData.deleteAllTabularReviews")}</SettingsLabel>
                <SettingsDescription>
                  {t("settings.privacyData.permanentlyDeleteAllTabularReviewsYou")}
                </SettingsDescription>
              </div>
              <PillButtonUI
                tone="whiteDanger"
                size="sm"
                onClick={() => setPendingDeleteAction("tabular-reviews")}
                disabled={!!deletingAction}
                loading={deletingAction === "tabular-reviews"}
                className="w-full shrink-0 sm:w-auto"
              >
                <Trash2 className="h-4 w-4 shrink-0" />
                {t("settings.privacyData.deleteButton")}
              </PillButtonUI>
            </SettingsRow>
            <SettingsRow>
              <div className="space-y-1">
                <SettingsLabel>{t("settings.privacyData.deleteAllProjects")}</SettingsLabel>
                <SettingsDescription>
                  {personal
                    ? t("settings.privacyData.permanentlyDeleteAllProjectsYouOwn")
                    : t("settings.privacyData.permanentlyDeleteAllProjectsYouCreated")}
                </SettingsDescription>
              </div>
              <PillButtonUI
                tone="whiteDanger"
                size="sm"
                onClick={() => setPendingDeleteAction("projects")}
                disabled={!!deletingAction}
                loading={deletingAction === "projects"}
                className="w-full shrink-0 sm:w-auto"
              >
                <Trash2 className="h-4 w-4 shrink-0" />
                {t("settings.privacyData.deleteButton")}
              </PillButtonUI>
            </SettingsRow>
            {FUNCTION_DELETES.map(({ kind, label, description }) => (
              <SettingsRow key={kind}>
                <div className="space-y-1">
                  <SettingsLabel>{t(label)}</SettingsLabel>
                  <SettingsDescription>
                    {t(description)}
                  </SettingsDescription>
                </div>
                <PillButtonUI
                  tone="whiteDanger"
                  size="sm"
                  aria-label={t(label)}
                  onClick={() => setPendingDeleteAction(kind)}
                  disabled={!!deletingAction}
                  loading={deletingAction === kind}
                  className="w-full shrink-0 sm:w-auto"
                >
                  <Trash2 className="h-4 w-4 shrink-0" />
                  {t("settings.privacyData.deleteButton")}
                </PillButtonUI>
              </SettingsRow>
            ))}
            <SettingsRow>
              <div className="space-y-1">
                <SettingsLabel>{t("settings.privacyData.deleteAllMemory")}</SettingsLabel>
                <SettingsDescription>
                  {!personal
                    ? t("settings.privacyData.permanentlyDeleteYourMemoryInWorkspace", { workspace: workspaceName ?? t("settings.privacyData.thisWorkspace") })
                    : workspaceName
                      ? t("settings.privacyData.permanentlyDeleteYourWorkspacenameMemoryAnd", { workspaceName })
                      : t("settings.privacyData.permanentlyDeleteYourAppMemoryAnd")}
                </SettingsDescription>
              </div>
              <PillButtonUI
                tone="whiteDanger"
                size="sm"
                aria-label={t("settings.privacyData.deleteAllMemory")}
                onClick={() => setPendingDeleteAction("memory")}
                disabled={!!deletingAction}
                loading={deletingAction === "memory"}
                className="w-full shrink-0 sm:w-auto"
              >
                <Trash2 className="h-4 w-4 shrink-0" />
                {t("settings.privacyData.deleteButton")}
              </PillButtonUI>
            </SettingsRow>
          </GlassCardUI>
        </section>
      )}
      <ConfirmPopup
        open={!!pendingDeleteAction}
        title={pendingDeleteCopy?.title}
        message={pendingDeleteCopy?.message}
        confirmLabel={t("settings.privacyData.deleteButton")}
        confirmVariant="danger"
        confirmStatus={deletingAction ? "loading" : "idle"}
        cancelLabel={t("common.cancel")}
        onCancel={() => {
          if (deletingAction) return;
          setPendingDeleteAction(null);
        }}
        onConfirm={() => {
          if (!pendingDeleteAction) return;
          void handleDeleteData(pendingDeleteAction);
        }}
      />
      <MfaVerificationPopup
        open={!!pendingMfaAction}
        onCancel={() => setPendingMfaAction(null)}
        onVerified={() => void handleMfaVerified()}
        title={t("settings.privacyData.twoFactorVerificationRequired")}
        message={t("settings.privacyData.thisActionIsSensitiveEnterA")}
      />
    </div>
  );
}
