"use client";

import { isExternalSourceType } from "@/app/components/shared/documentCapabilities";
import { resolveDocumentViewType, supportsDocumentSummary } from "@/app/lib/documentViewType";
import { useTranslations } from "next-intl";
import { useDocumentViewers } from "@/app/hooks/useDocumentViewers";
import { useConvertDocument } from "@/app/hooks/useConvertDocument";
import { useCleanCopyDocument } from "@/app/hooks/useCleanCopyDocument";
import { useCompareDocument } from "@/app/hooks/useCompareDocument";
import { useDocumentPermissions } from "@/app/hooks/useDocumentPermissions";

import {
    type CSSProperties,
    use,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useReducer,
    useRef,
    useState,
} from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import {
    ArrowUpRight,
    ChevronLeft,
    ChevronRight,
    FolderOpen,
    FileText,
    FolderPlus,
} from "lucide-react";
import {
    UploadBatchError,
    removeDocument,
    failedUploadMessage,
    getDocument,
    getProject,
    listProjectChats,
    uploadProjectDocuments,
    createProjectFolder,
    renameProjectFolder,
    renameProjectDocument,
    deleteProjectFolder,
    moveDocumentToFolder,
    moveSubfolderToFolder,
    resolveProjectFolderPath,
    type UploadProgress,
} from "@/app/lib/mikeApi";
import {
    chatActivityAt,
    sortChatsByActivity,
    touchChatActivity,
} from "@/app/lib/chatActivity";
import { useAssistantHistoryStatuses } from "@/app/hooks/useAssistantHistoryStatuses";
import { useChatRoute } from "@/app/hooks/useChatRoute";
import { useRailFocusOnFold } from "@/app/hooks/useRailFocusOnFold";
import { useWorkspaceRoom } from "@/app/hooks/useWorkspaceRoom";
import { useElementWidth } from "@/app/hooks/useElementWidth";
import { useWorkspaceFocusCycle } from "@/app/hooks/useWorkspaceFocusCycle";
import {
    skipToContentStop,
    WORKSPACE_PANEL_FOCUS_CLASS,
} from "@/app/lib/workspaceFocusOrder";
import {
    DEFAULT_WORKSPACE_LAYOUT,
    readWorkspaceLayout,
    saveWorkspaceLayout,
    type WorkspaceLayoutPreference,
} from "@/app/lib/workspaceLayoutPreference";
import {
    CHAT_DEFAULT,
    DOCUMENT_MIN,
    DOCUMENT_SIDE_DEFAULT,
    EXPLORER_DEFAULT,
    PANEL_EDGE_CLASS,
    explorerFoldsForRoom,
    fitPanelWidths,
    panelEdge,
    resizeChatSplit,
    resizePanel,
    type WorkspacePanelWidths,
    workspaceView,
} from "@/app/lib/workspacePanelWidths";
import {
    ProjectChatPanel,
    type ProjectChatPanelHandle,
} from "@/app/components/projects/ProjectChatPanel";
import type { ComposerDraftStore } from "@/app/components/assistant/ChatInput";
import { useProjectPicker } from "@/app/hooks/useProjectPicker";
import {
    isExternalFileDrag,
    isDocumentViewerDrag,
    isProjectItemDrag,
} from "@/app/lib/projectDragTypes";
import { useExplorerDownload } from "@/app/hooks/useExplorerDownload";
import { useChatHistoryContext } from "@/app/contexts/ChatHistoryContext";
import {
    ProjectExplorer,
    type ProjectExplorerHandle,
} from "@/app/components/projects/ProjectExplorer";
import { ProjectMemoryModal } from "@/app/components/projects/ProjectMemoryModal";
import { ProjectDocumentTabs } from "@/app/components/projects/ProjectDocumentTabs";
import {
    ProjectDocumentPanels,
    type ProjectDocumentTab,
    type ProjectDocumentAnnotation,
} from "@/app/components/projects/ProjectDocumentPanels";
import { useProjectDocumentRefresh } from "@/app/hooks/useProjectDocumentRefresh";
import { invalidateDocxBytes } from "@/app/hooks/useFetchDocxBytes";
import { reorderTabs } from "@/app/lib/reorderTabs";
import { AddDocumentsModal } from "@/app/components/modals/AddDocumentsModal";
import { ProjectPickerModal } from "@/app/components/modals/ProjectPickerModal";
import { DocumentUploadMenu } from "@/app/components/shared/DocumentUploadMenu";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import { WarningPopup } from "@/app/components/popups/WarningPopup";
import { PermissionDeniedPopup } from "@/app/components/popups/PermissionDeniedPopup";
import { useSidebar } from "@/app/contexts/SidebarContext";
import { usePageChrome } from "@/app/contexts/PageChromeContext";
import {
    ProjectWorkspaceViewSwitcher,
    type ProjectWorkspaceChoice,
    type ProjectWorkspaceView,
} from "@/app/components/projects/ProjectWorkspaceViewSwitcher";
import { HeaderActionsMenu } from "@/app/components/shared/HeaderActionsMenu";
import type {
    Chat,
    PanelDocument,
    Citation,
    Document,
    EditAnnotation,
    Project,
} from "@/app/components/shared/types";
import { panelDocumentFromCitation, panelDocumentType } from "@/app/components/shared/types";
import { panelDocumentAtVersion } from "@/app/lib/panelDocumentAtVersion";
import { documentVersionChanged, onDocumentVersionChanged } from "@/app/lib/documentVersionChanged";
import { activateIfOpen } from "@/app/lib/versionHistoryRequest";
import { reportOpenDocuments } from "@/app/lib/followDocumentVersion";
import { resolvePanelDocumentVersionResult } from "@/app/components/assistant/panelDocumentVersion";
import type { DocumentContentMode } from "@/app/components/shared/DocumentContent";
import {
    INITIAL_FOLDER_DELETE_DIALOG_STATE,
    clearDeletedDocumentId,
    folderDeleteDialogReducer,
    removeDeletedDocumentTabs,
} from "@/app/lib/folderDeleteState";
import { can, roleFromLoaded } from "@/app/lib/permissions";
import { LIQUID_GLASS_FLAT_CLASS } from "@/app/components/ui/liquid-surface";
import { cn } from "@/app/lib/utils";
import type { MessageExcerpt } from "@mike/client";
import { readDocumentDragPayload } from "@/app/lib/docTableSelection";
import { userFacingApiError } from "@/app/lib/userFacingError";
import {
    moveProjectItemOptimistically,
    notifyMoveFailure,
    type ProjectTreeItemKind,
} from "@/app/lib/projectTreeMoves";
import {
    collectDroppedDocumentUploadEntries,
    documentUploadEntriesFromFiles,
    documentUploadFolderSegments,
    type DocumentUploadEntry,
} from "@/app/lib/documentDirectoryUpload";
import {
    SUPPORTED_DOCUMENT_ACCEPT,
    combineUploadWarnings,
    formatUnsupportedDocumentWarning,
    partitionSupportedDocumentFiles,
} from "@/app/lib/documentUploadValidation";
import { appendMissingById } from "@/app/lib/idCollections";
import { createFrameBatcher } from "@/app/lib/frameBatcher";

interface Props {
    params: Promise<{ id: string; chatId?: string }>;
}

/** CSS `order` for the panels' places on screen; literal so Tailwind sees them. */
const ORDER_CLASS = [
    "",
    "md:order-1",
    "md:order-2",
    "md:order-3",
    "md:order-4",
    "md:order-5",
] as const;

/** Drag-handle divider for resizing panels */
function Divider({
    onDrag,
    className,
}: {
    onDrag: (dx: number) => void;
    className?: string;
}) {
    const dragging = useRef(false);
    const lastX = useRef(0);
    const [isDragging, setIsDragging] = useState(false);

    const onMouseDown = (e: React.MouseEvent) => {
        dragging.current = true;
        setIsDragging(true);
        lastX.current = e.clientX;
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
    };

    useEffect(() => {
        function onMouseMove(e: MouseEvent) {
            if (!dragging.current) return;
            onDrag(e.clientX - lastX.current);
            lastX.current = e.clientX;
        }
        function onMouseUp() {
            if (!dragging.current) return;
            dragging.current = false;
            setIsDragging(false);
            document.body.style.cursor = "";
            document.body.style.userSelect = "";
        }
        window.addEventListener("mousemove", onMouseMove);
        window.addEventListener("mouseup", onMouseUp);
        return () => {
            window.removeEventListener("mousemove", onMouseMove);
            window.removeEventListener("mouseup", onMouseUp);
        };
    }, [onDrag]);

    return (
        <div className={cn("relative z-10 w-1.5 shrink-0", className)}>
            <div
                onMouseDown={onMouseDown}
                className="absolute inset-y-0 -left-1 -right-1 flex cursor-col-resize items-stretch justify-center"
            >
                {isDragging && (
                    <div className="w-1 bg-interactive transition-colors" />
                )}
            </div>
        </div>
    );
}

/** A rail's button: 32 x 32 (above WCAG 2.5.8's 24 x 24), its icon text-gray-600 on the glass. */
const RAIL_BUTTON_CLASS =
    "inline-flex h-8 w-8 items-center justify-center rounded transition-colors hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

export default function ProjectAssistantChatPage({ params }: Props) {
    const t = useTranslations();
    const { id: projectId } = use(params);
    const router = useRouter();

    const { setSidebarOpen } = useSidebar();
    const { mobileActionsContainer } = usePageChrome();
    const explorerDownload = useExplorerDownload();
    // Where the panels do not fit side by side (a phone, a tablet, or a
    // narrow window with the sidebar or a side chat open) one shows at a
    // time, picked from a switcher: in the mobile header below md, above
    // the panels from md up. Elsewhere every panel shows and this is ignored.
    const [mobileView, setMobileView] = useState<ProjectWorkspaceView>("chat");
    const workspaceRef = useRef<HTMLDivElement>(null);
    const [explorerCollapsed, setExplorerCollapsed] = useState(false);
    const room = useWorkspaceRoom(workspaceRef, explorerCollapsed);
    // Where the viewer sits and whether it is folded away, kept in this
    // browser. The server and the first render use the default; the saved
    // choice is read in a layout effect beside the one that measures `room`
    // (until it is measured the page paints one panel), so the default
    // arrangement is never seen before a saved one.
    const [layout, setLayout] = useState<WorkspaceLayoutPreference>(
        DEFAULT_WORKSPACE_LAYOUT,
    );
    const layoutRef = useRef(layout);
    useLayoutEffect(() => {
        const saved = readWorkspaceLayout();
        layoutRef.current = saved;
        setLayout(saved);
    }, []);
    const { documentPosition, documentHidden } = layout;
    // Said aloud when a button changes the layout, for people who cannot see it.
    const [layoutAnnouncement, setLayoutAnnouncement] = useState("");
    // Where focus goes once the layout has changed: the control that replaces
    // the one just pressed.
    const focusAfterLayout = useRef<"show" | "hide" | null>(null);

    const [project, setProject] = useState<Project | null>(null);
    const [projectLoaded, setProjectLoaded] = useState(false);
    const {
        chatId: activeChatId,
        openChat,
        adoptChat,
        claimCreated,
        sideChatId,
        openSideChat,
        adoptSideChat,
        closeSideChat,
    } = useChatRoute(`/projects/${projectId}/assistant/chat`);
    const [projectChats, setProjectChats] = useState<Chat[] | null>(null);
    const [ownerOnlyAction, setOwnerOnlyAction] = useState<string | null>(null);
    const [editorGateAction, setEditorGateAction] = useState<string | null>(
        null,
    );
    const [chatActionError, setChatActionError] = useState<{
        title: string;
        message: string;
    } | null>(null);
    const [projectMemoryOpen, setProjectMemoryOpen] = useState(false);
    const [folderDeleteDialog, dispatchFolderDeleteDialog] = useReducer(
        folderDeleteDialogReducer,
        INITIAL_FOLDER_DELETE_DIALOG_STATE,
    );
    const pendingDeleteFolder = folderDeleteDialog.pending;
    const pendingDeleteFolderStatus = folderDeleteDialog.status;
    const folderDeleteDismissTimerRef = useRef<number | null>(null);

    // Panel widths
    const [panelWidths, setPanelWidths] = useState<WorkspacePanelWidths>({
        explorer: EXPLORER_DEFAULT,
        chat: CHAT_DEFAULT,
        sideChat: CHAT_DEFAULT,
        document: DOCUMENT_SIDE_DEFAULT,
    });
    const sideChatOpen = sideChatId !== null;
    // One panel until the room is measured; a side chat that stops fitting is
    // closed below, so it is never left open out of sight.
    const {
        singleView,
        sideChatShown,
        closeSideChat: sideChatOutgrown,
    } = workspaceView(room, sideChatOpen);
    /** Layout classes for a panel: hidden unless it is the one on screen. */
    const viewClass = (view: ProjectWorkspaceView) =>
        mobileView === view
            ? cn(singleView && "min-h-0 flex-1 md:w-full md:rounded-2xl")
            : cn("max-md:hidden", singleView && "hidden");
    // The explorer folds to its rail BY ITSELF when the viewer would be
    // crushed under its useful minimum (`explorerFoldsForRoom`). It is derived
    // from the width, not saved: the person's own fold (`explorerCollapsed`)
    // is the only one remembered, and the explorer opens again as room returns.
    const workspaceWidth = useElementWidth(workspaceRef);
    const explorerAutoFolded =
        !singleView &&
        workspaceWidth !== null &&
        explorerFoldsForRoom(
            workspaceWidth,
            {
                explorerCollapsed,
                sideChatOpen,
                documentPosition,
                documentHidden,
            },
            panelWidths,
        );
    const explorerFolded = explorerCollapsed || explorerAutoFolded;
    // Folded under the keyboard's feet: focus goes to the rail button.
    useRailFocusOnFold(workspaceRef, explorerAutoFolded);
    // The viewer is in its rail only where the panels sit side by side; one
    // at a time, the order and the hiding are ignored (and kept).
    const viewerHidden = documentHidden && !singleView;
    // The panel in the center is the flexible one; the chat is when the
    // viewer is on the right or folded away.
    const chatFlexible =
        !singleView && (documentPosition === "side" || documentHidden);
    const panelEdgeClass = (
        panel: "explorer" | "document" | "chat" | "sideChat",
    ) => PANEL_EDGE_CLASS[panelEdge(panel, panelLayout)];
    // Swapping is CSS `order` alone, so nothing remounts or moves in the DOM
    // (a moved node loses focus and scroll; the open Word document would
    // lose its editor). The explorer and its rail stay at 0.
    const screenOrder =
        documentPosition === "side"
            ? { chat: 1, split: 2, sideChat: 3, divider: 4, document: 5 }
            : { document: 1, divider: 2, chat: 3, split: 4, sideChat: 5 };
    const focusLayout = {
        documentPosition,
        documentHidden,
        explorerFolded,
        // Open AND on screen: `sideChatShown` alone only says it would fit.
        sideChatShown: sideChatOpen && sideChatShown,
        singleView,
    };
    // F6 / Shift+F6 follow the screen; «Saltar al contenido» lands on the
    // center panel (the viewer in A, the chat in B and when the viewer is hidden).
    useWorkspaceFocusCycle(workspaceRef, focusLayout);
    const skipStop = skipToContentStop(focusLayout);
    const expandExplorerLabel = explorerAutoFolded
        ? t("projects.explorerFoldedNoRoom")
        : t("projects.expandExplorer");
    const orderClass = (position: number) =>
        singleView ? undefined : ORDER_CLASS[position];
    // "Add to chat" from the explorer or a document tab goes to the chat the
    // reader last used.
    const primaryChatPanelRef = useRef<ProjectChatPanelHandle>(null);
    const sideChatPanelRef = useRef<ProjectChatPanelHandle>(null);
    // The side chat unmounts when it is closed, including when it stops
    // fitting; this keeps what was typed in it.
    const sideChatDrafts = useRef<ComposerDraftStore>(new Map());
    // A ref, not state: it is set as a press begins, and a render between the
    // press and its click would replace the control being clicked (a citation
    // pill) and lose the click.
    const activeChatPaneRef = useRef<"primary" | "side">("primary");
    const addDocToChat = (document: Document) => {
        // On a phone, show the composer the document went to.
        setMobileView("chat");
        (
            (activeChatPaneRef.current === "side"
                ? sideChatPanelRef.current
                : null) ?? primaryChatPanelRef.current
        )?.addDoc(document);
    };
    const activatePrimaryChat = useCallback(() => {
        activeChatPaneRef.current = "primary";
    }, []);
    const activateSideChat = useCallback(() => {
        activeChatPaneRef.current = "side";
    }, []);

    // Upload state
    const fileInputRef = useRef<HTMLInputElement>(null);
    const folderInputRef = useRef<HTMLInputElement>(null);
    const documentViewers = useDocumentViewers();
    const [deleteTarget, setDeleteTarget] = useState<{ id: string; filename: string } | null>(null);
    const [deletingDocument, setDeletingDocument] = useState(false);
    const projectExplorerRef = useRef<ProjectExplorerHandle>(null);
    const [addDocumentsOpen, setAddDocumentsOpen] = useState(false);
    const projectPicker = useProjectPicker();
    const [uploadingDocuments, setUploadingDocuments] = useState<
        Array<{ clientId: string; filename: string }>
    >([]);
    const [explorerDragOver, setExplorerDragOver] = useState(false);
    const [documentDragOver, setDocumentDragOver] = useState(false);
    const [documentDropError, setDocumentDropError] = useState<string | null>(
        null,
    );
    const [uploadWarning, setUploadWarning] = useState<string | null>(null);

    // Tabs
    const [tabs, setTabs] = useState<ProjectDocumentTab[]>([]);
    const [activeTabId, setActiveTabId] = useState<string | null>(null);
    const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
    const [resolvingEdits, setResolvingEdits] = useState<
        Record<string, string>
    >({});
    const [resolvedEditStatuses, setResolvedEditStatuses] = useState<
        Record<string, "accepted" | "rejected">
    >({});
    const openRequest = useRef(0);
    const activeTab = tabs.find((t) => t.documentId === activeTabId) ?? null;
    const activeCitation =
        activeTab?.annotation?.kind === "citation"
            ? activeTab.annotation.citation
            : null;
    const { chats, setSideChatId, removedChatId } = useChatHistoryContext();
    // A chat deleted from the sidebar while it is the side one: close its panel.
    useEffect(() => {
        if (removedChatId && removedChatId === sideChatId) closeSideChat();
    }, [removedChatId, sideChatId, closeSideChat]);
    // The sidebar treats a chat on screen as read, in either panel.
    useEffect(() => {
        setSideChatId(sideChatId || null);
        return () => setSideChatId(null);
    }, [sideChatId, setSideChatId]);
    const availableProjectChats = useMemo(() => {
        const byId = new Map<string, Chat>();
        for (const chat of projectChats ?? []) byId.set(chat.id, chat);
        for (const chat of chats ?? []) {
            if (chat.project_id !== projectId) continue;
            const existing = byId.get(chat.id);
            if (
                !existing ||
                Date.parse(chatActivityAt(chat) ?? "") >=
                    Date.parse(chatActivityAt(existing) ?? "")
            ) {
                byId.set(chat.id, chat);
            }
        }
        return sortChatsByActivity(Array.from(byId.values()));
    }, [chats, projectChats, projectId]);
    const projectChatIds = useMemo(
        () => availableProjectChats.map((chat) => chat.id),
        [availableProjectChats],
    );
    const touchProjectChat = useCallback((chatId: string) => {
        setProjectChats((current) =>
            current ? touchChatActivity(current, chatId) : current,
        );
    }, []);
    const {
        statuses: projectHistoryStatuses,
        clearStatus: clearProjectHistoryStatus,
    } = useAssistantHistoryStatuses({
        activeChatId: activeChatId || null,
        sideChatId: sideChatId || null,
        chatIds: projectChatIds,
        onActivity: touchProjectChat,
    });

    const projectRole = roleFromLoaded(project);
    const canEditContent = can(projectRole, "content.edit");
    const documentPermissions = useDocumentPermissions(
        tabs.filter((tab) => !isExternalSourceType(tab.sourceDocument?.type))
            .map((tab) => tab.documentId),
        canEditContent,
    );
    const canManageProject = can(projectRole, "access.manage");
    // "Add to chat" follows the composer: closed until the role is known.
    const canSendChat = projectRole === null ? null : canEditContent;

    const clearFolderDeleteDismissTimer = useCallback(() => {
        if (folderDeleteDismissTimerRef.current === null) return;
        clearTimeout(folderDeleteDismissTimerRef.current);
        folderDeleteDismissTimerRef.current = null;
    }, []);

    useEffect(() => {
        return () => clearFolderDeleteDismissTimer();
    }, [clearFolderDeleteDismissTimer]);

    useEffect(() => {
        setSidebarOpen(false);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const projectRequestGeneration = useRef(0);
    const refreshProject = useCallback(
        async (documentIdToRefresh?: string | readonly string[]) => {
            const generation = ++projectRequestGeneration.current;
            try {
                const loaded = await getProject(projectId);
                if (generation === projectRequestGeneration.current) {
                    setProject(loaded);
                }
            } catch {
                // Keep the current workspace usable when a background check fails.
            } finally {
                // Settled either way: a failed fetch leaves the role unknown, and
                // the composer should come back read-only rather than stay hidden.
                if (generation === projectRequestGeneration.current) {
                    setProjectLoaded(true);
                }
                const toRefresh =
                    typeof documentIdToRefresh === "string" ? [documentIdToRefresh] : (documentIdToRefresh ?? []);
                if (toRefresh.length > 0) {
                    setTabs((current) =>
                        current.map((tab) =>
                            toRefresh.includes(tab.documentId)
                                ? {
                                      ...tab,
                                      refetchKey: (tab.refetchKey ?? 0) + 1,
                                  }
                                : tab,
                        ),
                    );
                }
            }
        },
        [projectId],
    );
    useEffect(() => {
        return () => {
            projectRequestGeneration.current += 1;
        };
    }, [projectId]);
    useProjectDocumentRefresh(refreshProject, activeTabId);
    // ONE path for a change of version (lib/documentVersionChanged): whatever changed it, the
    // explorer's list learns the new version at once. A decision also forces its tab to refetch
    // (metadata and the forced refresh together, to avoid downloading twice); a save or a
    // «Volver» does not (the viewer holds, or is moved to, the version itself).
    // A burst of announcements (a bulk decision makes one version per change) is ONE re-read.
    // If the read fails the list simply keeps what it had (never blanked): `useProjectDocumentRefresh`
    // reads it again on focus, on becoming visible and every minute while a document is open, so a
    // failed read can leave the previous version number in the explorer only until then.
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        const forceTabs = new Set<string>();
        const stop = onDocumentVersionChanged((change) => {
            if (change.cause === "decision") forceTabs.add(change.documentId);
            if (timer) return;
            timer = setTimeout(() => {
                timer = null;
                const ids = [...forceTabs];
                forceTabs.clear();
                void refreshProject(ids);
            }, 40);
        });
        return () => {
            stop();
            if (timer) clearTimeout(timer);
        };
    }, [refreshProject]);
    // Which documents have a viewer here: a version announced for any other is not read for a tab.
    useEffect(() => {
        const ids = tabs.map((tab) => tab.documentId);
        reportOpenDocuments("project-page", ids);
        return () => reportOpenDocuments("project-page", null);
    }, [tabs]);
    useEffect(() => {
        let cancelled = false;
        listProjectChats(projectId)
            .then((loaded) => {
                if (!cancelled) setProjectChats(loaded);
            })
            .catch(() => {
                if (!cancelled) setProjectChats([]);
            });
        return () => {
            cancelled = true;
        };
    }, [projectId]);

    useEffect(() => {
        void refreshProject();
    }, [refreshProject]);

    // ── Tabs ──────────────────────────────────────────────────────────────────
    function openTab(
        docId: string,
        filename: string,
        annotation?: ProjectDocumentAnnotation,
        versionId?: string | null,
        fileType?: string | null,
        sourceDocument?: PanelDocument,
    ) {
        openRequest.current += 1;
        setTabs((prev) => {
            const existing = prev.find((t) => t.documentId === docId);
            if (existing) {
                const versionChanged =
                    versionId !== undefined && existing.versionId !== versionId;
                return prev.map((tab) =>
                    tab.documentId === docId
                        ? {
                              ...tab,
                              filename,
                              versionId:
                                  versionId === undefined
                                      ? tab.versionId
                                      : versionId,
                              fileType: fileType ?? tab.fileType,
                              sourceDocument:
                                  sourceDocument ??
                                  (versionChanged
                                      ? undefined
                                      : tab.sourceDocument),
                              annotation,
                              // Whatever the chat opens shows the document; the explorer keeps the tab's view.
                              view: annotation || sourceDocument ? "document" : tab.view,
                              warning: versionChanged ? null : tab.warning,
                          }
                        : tab,
                );
            }
            return [
                ...prev,
                {
                    documentId: docId,
                    filename,
                    versionId,
                    fileType,
                    sourceDocument,
                    annotation,
                },
            ];
        });
        setActiveTabId(docId);
        setSelectedDocId(docId);
        // On a phone, opening a document shows it; so does a hidden viewer.
        setMobileView("document");
        setDocumentHidden(false);
    }

    function closeTab(docId: string) {
        openRequest.current += 1;
        if (activeTabId === docId) {
            const idx = tabs.findIndex((tab) => tab.documentId === docId);
            const fallback =
                idx < 0 ? null : (tabs[idx + 1] ?? tabs[idx - 1] ?? null);
            setActiveTabId(fallback?.documentId ?? null);
            setSelectedDocId(fallback?.documentId ?? null);
        }
        setTabs((prev) => prev.filter((tab) => tab.documentId !== docId));
    }

    // «Editar en el IDE» arrives as `?doc=<id>&editar=1`: read once and taken off the URL, so a reload or a new
    // chat does not open it again. The tab waits for the matter's documents (its name and type).
    const askedDocument = useRef<{ id: string; editing: boolean } | null>(null);
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const id = params.get("doc");
        if (!id) return;
        askedDocument.current = { id, editing: params.get("editar") === "1" };
        params.delete("doc");
        params.delete("editar");
        const query = params.toString();
        window.history.replaceState(
            null,
            "",
            `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
        );
    }, []);
    useEffect(() => {
        const asked = askedDocument.current;
        if (!asked || !project) return;
        askedDocument.current = null;
        const doc = project.documents?.find((item) => item.id === asked.id);
        if (!doc) {
            setDocumentDropError(t("projects.thisDocumentIsNoLonger"));
            return;
        }
        openTab(doc.id, doc.filename, undefined, null, doc.file_type);
        setTabs((current) =>
            current.map((tab) => (tab.documentId === doc.id ? { ...tab, editing: asked.editing, view: "document" } : tab)),
        );
        // `openTab` only sets state; the ref makes this run once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [project]);

    function switchTab(docId: string) {
        openRequest.current += 1;
        setActiveTabId(docId);
        setSelectedDocId(docId);
    }

    // ── Handlers ──────────────────────────────────────────────────────────────
    const handleDocClick = (doc: Document) => {
        openTab(doc.id, doc.filename, undefined, null, doc.file_type);
    };

    // A converted document is a new one beside the original: list it, then open it.
    const conversion = useConvertDocument({
        onConverted: async (result) => {
            await refreshProject();
            openTab(
                result.document_id,
                result.filename,
                undefined,
                null,
                result.file_type,
            );
        },
    });

    const comparison = useCompareDocument({
        documents: project?.documents ?? [],
        onCompared: async (result) => {
            await refreshProject();
            openTab(
                result.document_id,
                result.filename,
                undefined,
                null,
                result.file_type,
            );
        },
    });

    // A clean copy is a new Word document beside the original: list it and open it.
    const cleanCopy = useCleanCopyDocument({
        onCreated: async (result) => {
            await refreshProject();
            openTab(
                result.document_id,
                result.filename,
                undefined,
                null,
                result.file_type,
            );
        },
    });

    const handleCloseAnnotation = (documentId: string) => {
        openRequest.current += 1;
        setTabs((current) =>
            current.map((tab) =>
                tab.documentId === documentId
                    ? { ...tab, annotation: undefined }
                    : tab,
            ),
        );
    };

    const focusViewerWhenShown = useRef(false);
    const handleCitationClick = async (
        citation: Citation,
        showQuotes = true,
    ) => {
        // Seen from «Resumen» the citation is not on screen yet: clicking it shows it rather than closing it.
        if (showQuotes && activeCitation === citation && activeTab && activeTab.view !== "summary") {
            handleCloseAnnotation(activeTab.documentId);
            return;
        }
        const request = ++openRequest.current;
        const result = await resolvePanelDocumentVersionResult(
            panelDocumentFromCitation(citation, showQuotes, t),
        );
        if (request !== openRequest.current) return;
        if (result.status !== "resolved") {
            setDocumentDropError(
                result.status === "denied"
                    ? t("projects.thisDocumentIsNoLonger")
                    : t("projects.thisDocumentCouldNotBe"),
            );
            return;
        }
        const document = result.document;
        // The viewer was folded away: it opens, and the keyboard goes with it
        // (see the effect below) instead of falling to the page body.
        if (viewerHidden) focusViewerWhenShown.current = true;
        openTab(
            document.document_id,
            document.title,
            showQuotes ? { kind: "citation", citation } : undefined,
            document.version_id,
            document.type,
            document,
        );
    };

    const handleOpenDocument = (args: {
        documentId: string;
        filename: string;
        versionId: string | null;
        versionNumber: number | null;
    }) => {
        openTab(
            args.documentId,
            args.filename,
            undefined,
            args.versionId,
            undefined,
            {
                document_id: args.documentId,
                title: args.filename,
                type: panelDocumentType(args.filename),
                version_id: args.versionId,
                version_number: args.versionNumber,
                quotes: [],
                metadata: [],
            },
        );
    };

    const handleEditViewClick = (
        ann: EditAnnotation,
        filename: string,
        changeNumber?: number,
    ) => {
        const edit = {
            ...ann,
            status: resolvedEditStatuses[ann.edit_id] ?? ann.status,
        };
        openTab(
            ann.document_id,
            filename,
            { kind: "edit", edit, changeNumber },
            ann.version_id ?? null,
            undefined,
            {
                document_id: ann.document_id,
                title: filename,
                type: panelDocumentType(filename),
                version_id: ann.version_id,
                version_number: ann.version_number,
                metadata: [],
                quotes: [],
            },
        );
    };

    const patchTab = useCallback(
        (documentId: string, patch: Partial<ProjectDocumentTab>) => {
            setTabs((prev) =>
                prev.map((t) =>
                    t.documentId === documentId ? { ...t, ...patch } : t,
                ),
            );
        },
        [],
    );

    const finishResolvingEdit = (editId: string) =>
        setResolvingEdits((current) => {
            const next = { ...current };
            delete next[editId];
            return next;
        });
    const handleEditResolveStart = (args: {
        editId: string;
        documentId: string;
    }) => {
        setResolvingEdits((current) => ({
            ...current,
            [args.editId]: args.documentId,
        }));
    };
    const handleEditError = (args: { editId: string }) => {
        // The card that was clicked already says what happened, on its own line. A
        // second notice above the document for the same event is not raised: one
        // notice per event (design-system.md).
        finishResolvingEdit(args.editId);
    };

    const dismissTabWarning = useCallback(
        (documentId: string) => {
            patchTab(documentId, { warning: null });
        },
        [patchTab],
    );

    const handleEditResolved: NonNullable<
        Extract<DocumentContentMode, { kind: "edit" }>["onResolved"]
    > = (args) => {
        finishResolvingEdit(args.editId);
        setResolvedEditStatuses((current) => ({
            ...current,
            [args.editId]: args.status,
        }));
        setTabs((current) =>
            current.map((tab) =>
                tab.annotation?.kind === "edit" &&
                tab.annotation.edit.edit_id === args.editId
                    ? {
                          ...tab,
                          annotation: {
                              ...tab.annotation,
                              edit: {
                                  ...tab.annotation.edit,
                                  status: args.status,
                              },
                          },
                      }
                    : tab,
            ),
        );
        invalidateDocxBytes(args.documentId);
        // A decision that made a version goes through the one path for a change of version (the
        // explorer and the tab refresh below, on its announcement); without one, only refresh.
        if (args.versionId) {
            documentVersionChanged({ documentId: args.documentId, versionId: args.versionId, cause: "decision" });
        } else void refreshProject(args.documentId);
    };

    // ── Upload ────────────────────────────────────────────────────────────────
    function addUploadedDocuments(documents: Document[]) {
        if (documents.length === 0) return;
        setProject((current) => {
            if (!current) return current;
            const existing = current.documents ?? [];
            const nextDocuments = appendMissingById(existing, documents);
            return nextDocuments === existing
                ? current
                : { ...current, documents: nextDocuments };
        });
    }

    function addResolvedFolders(folders: NonNullable<Project["folders"]>) {
        if (folders.length === 0) return;
        setProject((current) => {
            if (!current) return current;
            const nextFolders = [...(current.folders ?? [])];
            const knownIds = new Set(nextFolders.map((folder) => folder.id));
            for (const folder of folders) {
                if (knownIds.has(folder.id)) continue;
                knownIds.add(folder.id);
                nextFolders.push(folder);
            }
            return { ...current, folders: nextFolders };
        });
    }

    async function uploadEntries(
        selectedEntries: DocumentUploadEntry[],
        openInViewer = false,
    ) {
        if (!selectedEntries.length) return;
        if (!canEditContent) {
            // Only accuse somebody of lacking a role once we know they do.
            if (projectRole) {
                setEditorGateAction(t("projects.uploadDocumentsToThisProject"));
            }
            return;
        }

        // A drop or a folder selection carries whatever was on disk, and
        // `accept` cannot constrain either. Filter to the types the converter
        // can read before spending an upload session (or creating folders) on
        // files the server is guaranteed to refuse.
        const { supported, unsupported } = partitionSupportedDocumentFiles(
            selectedEntries.map((entry) => entry.file),
        );
        const supportedFiles = new Set(supported);
        const entries = selectedEntries.filter((entry) =>
            supportedFiles.has(entry.file),
        );
        const unsupportedWarning = formatUnsupportedDocumentWarning(unsupported);
        setUploadWarning(unsupportedWarning);
        if (!entries.length) return;

        const pendingUploads = entries.map((entry) => ({
            clientId: crypto.randomUUID(),
            filename: entry.file.name,
            entry,
        }));
        const pendingIds = new Set(
            pendingUploads.map((upload) => upload.clientId),
        );
        setUploadingDocuments((current) => [
            ...current,
            ...pendingUploads.map(({ clientId, filename }) => ({
                clientId,
                filename,
            })),
        ]);
        // Each file reports from its own transfer, so React would apply
        // every event as a separate render of the project tree. Buffer them
        // and apply each frame's events as one removal and one merge.
        const progressEvents = createFrameBatcher<UploadProgress<Document>>(
            (batch) => {
                const finished = new Set(
                    batch
                        .filter(
                            (progress) =>
                                progress.status === "completed" ||
                                progress.status === "error",
                        )
                        .map((progress) => progress.clientId),
                );
                if (finished.size > 0) {
                    setUploadingDocuments((current) =>
                        current.filter(
                            (upload) => !finished.has(upload.clientId),
                        ),
                    );
                }
                addUploadedDocuments(
                    batch.flatMap((progress) =>
                        progress.status === "completed" && progress.result
                            ? [progress.result]
                            : [],
                    ),
                );
            },
        );

        try {
            const folderIdByPath = new Map<string, string>();
            const folderPaths = Array.from(
                new Map(
                    entries.flatMap((entry) => {
                        const segments = documentUploadFolderSegments(entry);
                        return segments.map((_, index) => {
                            const path = segments.slice(0, index + 1);
                            return [path.join("/"), path] as const;
                        });
                    }),
                ).values(),
            ).sort((left, right) => left.length - right.length);

            for (const path of folderPaths) {
                const pathKey = path.join("/");
                const parentPath = path.slice(0, -1);
                const parentFolderId =
                    parentPath.length === 0
                        ? null
                        : (folderIdByPath.get(parentPath.join("/")) ?? null);
                if (parentPath.length > 0 && !parentFolderId) {
                    throw new Error("Upload folder parent was not resolved");
                }

                let resolution = await resolveProjectFolderPath(
                    projectId,
                    [path.at(-1)!],
                    parentFolderId,
                    parentPath.length > 0 ? "reuse" : undefined,
                );
                if (resolution.conflict) {
                    resolution = await resolveProjectFolderPath(
                        projectId,
                        [path.at(-1)!],
                        parentFolderId,
                        "rename",
                    );
                }
                if (resolution.conflict) {
                    throw new Error("Upload folder path conflicted");
                }
                folderIdByPath.set(pathKey, resolution.folder_id);
                addResolvedFolders(resolution.folders);
            }

            const outcomes = await uploadProjectDocuments(
                projectId,
                pendingUploads.map(({ clientId, entry }) => {
                    const folderSegments = documentUploadFolderSegments(entry);
                    return {
                        file: entry.file,
                        clientId,
                        folderId:
                            folderSegments.length === 0
                                ? null
                                : (folderIdByPath.get(
                                      folderSegments.join("/"),
                                  ) ?? null),
                    };
                }),
                { onProgress: progressEvents.push },
            );
            progressEvents.flush();
            const uploaded = outcomes.flatMap((outcome) =>
                outcome.status === "completed" && outcome.result
                    ? [outcome.result]
                    : [],
            );
            addUploadedDocuments(uploaded);
            if (openInViewer) uploaded.forEach(handleDocClick);
            // Per-file outcomes, not an all-or-nothing batch: the files that
            // landed stay in the tree and the ones that did not are named.
            // Dropping the failures silently is what made a partly-failed bulk
            // upload look like it simply did nothing (#8).
            if (uploaded.length < outcomes.length) {
                setUploadWarning(
                    combineUploadWarnings(
                        unsupportedWarning,
                        failedUploadMessage(outcomes),
                    ),
                );
            }
        } catch (err) {
            console.error("Upload failed:", err);
            setUploadWarning(
                combineUploadWarnings(
                    unsupportedWarning,
                    err instanceof UploadBatchError
                        ? failedUploadMessage(err.outcomes)
                        : userFacingApiError(
                              err,
                              t("projects.filesCouldNotBeUploaded"),
                          ),
                ),
            );
        } finally {
            // A batch that failed part-way still lands what it completed.
            progressEvents.flush();
            setUploadingDocuments((current) =>
                current.filter((upload) => !pendingIds.has(upload.clientId)),
            );
        }
    }

    function uploadFiles(files: File[]) {
        return uploadEntries(documentUploadEntriesFromFiles(files));
    }

    function selectProject() {
        if (!projectPicker.selectedId) return;
        router.push(`/projects/${projectPicker.selectedId}/assistant/chat`);
    }

    const handleExplorerFileDrop = async (e: React.DragEvent) => {
        e.preventDefault();
        setExplorerDragOver(false);
        const entries = await collectDroppedDocumentUploadEntries(
            e.dataTransfer,
        );
        await uploadEntries(entries);
        // Internal doc/folder moves are handled inside ProjectExplorer (stopPropagation)
    };

    const handleDocumentDrop = async (event: React.DragEvent) => {
        if (!isDocumentViewerDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        setDocumentDragOver(false);
        setDocumentDropError(null);
        try {
            const ids = readDocumentDragPayload(event.dataTransfer);
            if (ids.length > 0) {
                const documents = await Promise.all(
                    ids.map(
                        (id) =>
                            project?.documents?.find(
                                (document) => document.id === id,
                            ) ?? getDocument(id),
                    ),
                );
                documents.forEach(handleDocClick);
            } else if (isExternalFileDrag(event.dataTransfer)) {
                const entries = await collectDroppedDocumentUploadEntries(
                    event.dataTransfer,
                );
                await uploadEntries(entries, true);
            }
        } catch (error) {
            setDocumentDropError(
                userFacingApiError(
                    error,
                    t("projects.theseFilesCouldNotBe"),
                ),
            );
        }
    };

    // ── Folder handlers ───────────────────────────────────────────────────────
    const handleCreateFolder = async (
        parentId: string | null,
        name: string,
    ) => {
        const folder = await createProjectFolder(
            projectId,
            name,
            parentId ?? undefined,
        );
        setProject((prev) =>
            prev
                ? { ...prev, folders: [...(prev.folders ?? []), folder] }
                : prev,
        );
    };

    const handleRenameFolder = async (folderId: string, name: string) => {
        await renameProjectFolder(projectId, folderId, name);
        setProject((prev) =>
            prev
                ? {
                      ...prev,
                      folders: (prev.folders ?? []).map((f) =>
                          f.id === folderId ? { ...f, name } : f,
                      ),
                  }
                : prev,
        );
    };

    const handleRenameDoc = async (docId: string, filename: string) => {
        const updated = await renameProjectDocument(projectId, docId, filename);
        setProject((current) =>
            current
                ? {
                      ...current,
                      documents: (current.documents ?? []).map((document) =>
                          document.id === docId
                              ? { ...document, ...updated }
                              : document,
                      ),
                  }
                : current,
        );
        setTabs((current) =>
            current.map((tab) =>
                tab.documentId === docId
                    ? { ...tab, filename: updated.filename }
                    : tab,
            ),
        );
    };

    const folderDeleteImpact = useCallback(
        (folderId: string) => {
            const childrenByParent = new Map<string, string[]>();
            for (const folder of project?.folders ?? []) {
                if (!folder.parent_folder_id) continue;
                const children =
                    childrenByParent.get(folder.parent_folder_id) ?? [];
                children.push(folder.id);
                childrenByParent.set(folder.parent_folder_id, children);
            }

            const toDelete = new Set<string>();
            const stack = [folderId];
            while (stack.length > 0) {
                const id = stack.pop();
                if (!id || toDelete.has(id)) continue;
                toDelete.add(id);
                stack.push(...(childrenByParent.get(id) ?? []));
            }

            const folderIds = [...toDelete];
            const documentIds = (project?.documents ?? [])
                .filter((document) =>
                    document.folder_id
                        ? toDelete.has(document.folder_id)
                        : false,
                )
                .map((document) => document.id);
            return {
                folderIds,
                documentIds,
                documentCount: documentIds.length,
            };
        },
        [project?.documents, project?.folders],
    );

    const requestDeleteFolder = useCallback(
        async (folderId: string) => {
            const folder = (project?.folders ?? []).find(
                (candidate) => candidate.id === folderId,
            );
            if (!folder) return;

            const impact = folderDeleteImpact(folderId);
            clearFolderDeleteDismissTimer();
            dispatchFolderDeleteDialog({
                type: "request",
                pending: {
                    folder,
                    folderIds: impact.folderIds,
                    documentIds: impact.documentIds,
                    documentCount: impact.documentCount,
                },
            });
        },
        [clearFolderDeleteDismissTimer, folderDeleteImpact, project?.folders],
    );

    const confirmDeletePendingFolder = async () => {
        const pending = pendingDeleteFolder;
        if (!pending || pendingDeleteFolderStatus === "deleting") return;

        dispatchFolderDeleteDialog({
            type: "start",
            folderId: pending.folder.id,
        });

        const folderIds = new Set(pending.folderIds);
        const deletedDocumentIds = new Set(pending.documentIds);

        try {
            await deleteProjectFolder(projectId, pending.folder.id);
            setProject((currentProject) =>
                currentProject
                    ? {
                          ...currentProject,
                          folders: (currentProject.folders ?? []).filter(
                              (folder) => !folderIds.has(folder.id),
                          ),
                          documents: (currentProject.documents ?? []).filter(
                              (document) =>
                                  !deletedDocumentIds.has(document.id),
                          ),
                      }
                    : currentProject,
            );
            setTabs((currentTabs) =>
                removeDeletedDocumentTabs(currentTabs, deletedDocumentIds),
            );
            setActiveTabId((currentId) =>
                clearDeletedDocumentId(currentId, deletedDocumentIds),
            );
            setSelectedDocId((currentId) =>
                clearDeletedDocumentId(currentId, deletedDocumentIds),
            );
            dispatchFolderDeleteDialog({
                type: "complete",
                folderId: pending.folder.id,
            });

            clearFolderDeleteDismissTimer();
            folderDeleteDismissTimerRef.current = window.setTimeout(() => {
                dispatchFolderDeleteDialog({
                    type: "dismiss-completed",
                    folderId: pending.folder.id,
                });
                folderDeleteDismissTimerRef.current = null;
            }, 650);
        } catch (error) {
            console.error("delete folder failed", error);
            dispatchFolderDeleteDialog({
                type: "failed",
                folderId: pending.folder.id,
            });
        }
    };

    // Optimistic: the tree moves at once, and a failed request puts only
    // that item back and rethrows so the drop target can report it.
    const handleMoveDoc = (docId: string, targetFolderId: string | null) =>
        moveProjectItemOptimistically({
            project,
            setProject,
            kind: "doc",
            id: docId,
            targetFolderId,
            request: () =>
                moveDocumentToFolder(projectId, docId, targetFolderId),
        });

    const handleMoveFolder = (
        folderId: string,
        targetFolderId: string | null,
    ) =>
        moveProjectItemOptimistically({
            project,
            setProject,
            kind: "folder",
            id: folderId,
            targetFolderId,
            request: () =>
                moveSubfolderToFolder(projectId, folderId, targetFolderId),
        });

    // The explorer reports failures on its own drop targets; this is the
    // panel's root drop target, outside it.
    const moveToRoot = async (kind: ProjectTreeItemKind, id: string) => {
        const move = kind === "doc" ? handleMoveDoc : handleMoveFolder;
        try {
            await move(id, null);
        } catch (error) {
            notifyMoveFailure(kind, id, error, () => moveToRoot(kind, id));
        }
    };

    const requestDeleteDoc = async (docId: string) => {
        if (!canEditContent) return;
        setDeleteTarget({
            id: docId,
            filename: tabs.find((tab) => tab.documentId === docId)?.filename
                ?? project?.documents?.find((document) => document.id === docId)?.filename
                ?? "this file",
        });
    };

    const handleDeleteDoc = async (docId: string) => {
        if (!canEditContent || deletingDocument) return;
        setDeletingDocument(true);
        try {
            const document = await getDocument(docId);
            if (document.can_delete !== true) {
                setDocumentDropError(t("projects.youDoNotHavePermission"));
                return;
            }
            // A matter's file goes to its Papelera (restorable); it is deleted for good from there.
            await removeDocument(document);
        } catch (err) {
            // Keep the file and its live draft intact if deletion fails.
            console.error("Delete failed:", err);
            setDocumentDropError(
                userFacingApiError(
                    err,
                    t("projects.thisFileCouldNotBe"),
                ),
            );
            return;
        } finally {
            setDeletingDocument(false);
        }
        documentViewers.discardDeleted([docId]);
        setDeleteTarget(null);
        setProject((prev) =>
            prev
                ? {
                      ...prev,
                      documents: (prev.documents ?? []).filter(
                          (d) => d.id !== docId,
                      ),
                  }
                : prev,
        );
        setTabs((prev) => prev.filter((t) => t.documentId !== docId));
        if (activeTabId === docId) {
            setActiveTabId(null);
            setSelectedDocId(null);
        }
    };

    // ── Resize handlers ───────────────────────────────────────────────────────
    const panelLayout = useMemo(
        () => ({
            explorerCollapsed: explorerFolded,
            sideChatOpen,
            documentPosition,
            documentHidden,
        }),
        [explorerFolded, sideChatOpen, documentPosition, documentHidden],
    );
    // `panelWidths` are the widths the person chose (or the defaults), kept as they
    // were: squeezing them to the room there is now is DERIVED here and never written
    // back. Writing the squeezed widths back left the viewer at 399px for good after
    // one narrow window, so the fold (judged on them) never lifted. The flexible panel
    // in the centre has no width of its own to remember.
    const shownWidths =
        workspaceWidth === null
            ? panelWidths
            : fitPanelWidths(panelWidths, workspaceWidth, panelLayout);
    const explorerWidth = shownWidths.explorer;
    /** What a drag starts from: the widths on screen, committed as the person's choice. */
    const onScreen = useCallback(
        (current: WorkspacePanelWidths) => {
            const width = workspaceRef.current?.clientWidth;
            return width ? fitPanelWidths(current, width, panelLayout) : current;
        },
        [panelLayout],
    );

    const onExplorerDividerDrag = useCallback(
        (dx: number) => {
            setPanelWidths((current) =>
                resizePanel(
                    onScreen(current),
                    "explorer",
                    onScreen(current).explorer + dx,
                    workspaceRef.current?.clientWidth,
                    panelLayout,
                ),
            );
        },
        [panelLayout, onScreen],
    );

    // The line between the viewer and the chat moves the width of the one on
    // the right, which is the chat or, when it is the viewer, the viewer.
    const onChatDividerDrag = useCallback(
        (dx: number) => {
            const panel = documentPosition === "side" ? "document" : "chat";
            setPanelWidths((current) =>
                resizePanel(
                    onScreen(current),
                    panel,
                    onScreen(current)[panel] - dx,
                    workspaceRef.current?.clientWidth,
                    panelLayout,
                ),
            );
        },
        [panelLayout, documentPosition, onScreen],
    );

    // With the chat flexible the line between the chats moves the side chat
    // alone; otherwise one chat gives the other its width.
    const onChatSplitDividerDrag = useCallback(
        (dx: number) => {
            setPanelWidths((current) =>
                chatFlexible
                    ? resizePanel(
                          onScreen(current),
                          "sideChat",
                          onScreen(current).sideChat - dx,
                          workspaceRef.current?.clientWidth,
                          panelLayout,
                      )
                    : resizeChatSplit(onScreen(current), dx),
            );
        },
        [chatFlexible, panelLayout, onScreen],
    );

    function updateLayout(patch: Partial<WorkspaceLayoutPreference>) {
        const next = { ...layoutRef.current, ...patch };
        layoutRef.current = next;
        setLayout(next);
        saveWorkspaceLayout(next);
    }

    // Read from a ref: a citation resolves after the click, and must see
    // the layout as it is by then.
    function setDocumentHidden(hidden: boolean) {
        if (layoutRef.current.documentHidden !== hidden)
            updateLayout({ documentHidden: hidden });
    }

    function swapDocumentPosition() {
        const position =
            layoutRef.current.documentPosition === "center" ? "side" : "center";
        updateLayout({ documentPosition: position });
        setLayoutAnnouncement(
            t(
                position === "side"
                    ? "projects.workspace.layout.announceChatCentered"
                    : "projects.workspace.layout.announceDocumentCentered",
            ),
        );
    }

    function hideDocument() {
        focusAfterLayout.current = "show";
        setDocumentHidden(true);
        setLayoutAnnouncement(
            t("projects.workspace.layout.announceDocumentHidden"),
        );
    }

    function showDocument() {
        focusAfterLayout.current = "hide";
        setDocumentHidden(false);
        setLayoutAnnouncement(
            t("projects.workspace.layout.announceDocumentShown"),
        );
    }

    // A citation that opened the folded viewer: focus goes to its active tab
    // (the person pressed something in the chat, which just lost its place).
    useEffect(() => {
        if (!focusViewerWhenShown.current || documentHidden || !activeTabId) return;
        const region = workspaceRef.current?.querySelector<HTMLElement>(
            '[data-workspace-panel="document"]',
        );
        const target =
            region?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ??
            region;
        if (!target) return;
        focusViewerWhenShown.current = false;
        target.focus();
    }, [documentHidden, activeTabId, tabs]);

    useEffect(() => {
        const control = focusAfterLayout.current;
        if (!control) return;
        focusAfterLayout.current = null;
        workspaceRef.current
            ?.querySelector<HTMLElement>(
                `[data-workspace-layout-control="${control}"]`,
            )
            ?.focus();
    }, [documentHidden]);

    // The document view gives up width as panels open or the window narrows, but
    // never its minimum: the explorer and chats are shown squeezed (`shownWidths`,
    // above) without losing the widths the person chose. Where they cannot fit, the
    // workspace shows one panel at a time instead (`room`).

    // A passage the reader asked about in the side chat, held until that
    // chat's composer is on the page (opening the side chat if need be).
    const [sideChatExcerpt, setSideChatExcerpt] = useState<{
        id: number;
        excerpt: MessageExcerpt;
    } | null>(null);
    const clearSideChatExcerpt = useCallback(
        () => setSideChatExcerpt(null),
        [],
    );
    // Counted apart from the held passage: that is cleared once the side
    // chat takes it, and an id that started over would look to that chat
    // like the passage it already has.
    const sideChatExcerptCount = useRef(0);
    function askInSideChat(excerpt: MessageExcerpt) {
        if (sideChatId === null) handleOpenSideChat();
        sideChatExcerptCount.current += 1;
        setSideChatExcerpt({ id: sideChatExcerptCount.current, excerpt });
    }

    function handleOpenSideChat() {
        // Offered only where the second chat fits beside the explorer and a
        // readable document (`sideChatShown`).
        openSideChat("");
    }

    // Hiding the panel that holds focus would drop it on the page body. Move
    // it to the switcher's current view instead, before the browser does.
    const inlineSwitcherRef = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (!singleView) return;
        const focusSwitcher = () =>
            // Below md the switcher sits in the mobile header.
            (window.innerWidth < 768
                ? mobileActionsContainer
                : inlineSwitcherRef.current
            )
                ?.querySelector<HTMLButtonElement>(
                    'button[aria-pressed="true"]',
                )
                ?.focus();
        const inHiddenPanel = (element: Element | null) => {
            // The layout buttons are hidden here whichever panel is shown.
            if (element?.closest("[data-workspace-layout-control]"))
                return true;
            const panel = element?.closest<HTMLElement>(
                "[data-workspace-panel], [data-chat-pane]",
            );
            if (!panel) return false;
            const view =
                panel.dataset.workspacePanel ??
                (panel.dataset.chatPane === "primary" ? "chat" : "side-chat");
            return view !== mobileView;
        };

        const active = document.activeElement;
        if (inHiddenPanel(active)) {
            focusSwitcher();
            return;
        }
        // A menu opened from a panel ("Add to chat" on a document tab)
        // hands focus back to that panel once it closes, after this runs.
        // Watch for a few frames; stop as soon as focus moves elsewhere.
        if (!active?.closest('[role="menu"]')) return;
        let frames = 0;
        let request = requestAnimationFrame(function settle() {
            const current = document.activeElement;
            if (current === document.body || inHiddenPanel(current)) {
                focusSwitcher();
            } else if (
                !current?.closest('[role="menu"]') &&
                !current?.closest('[data-slot="workspace-view-switcher"]')
            ) {
                return;
            }
            if (++frames < 30) request = requestAnimationFrame(settle);
        });
        return () => cancelAnimationFrame(request);
    }, [singleView, mobileView, mobileActionsContainer]);

    function handleCloseSideChat() {
        activatePrimaryChat();
        closeSideChat();
    }

    useEffect(() => {
        if (!sideChatOutgrown) return;
        activatePrimaryChat();
        closeSideChat();
    }, [sideChatOutgrown, activatePrimaryChat, closeSideChat]);

    // The document on screen rides along with a message as context.
    const displayedDoc = useMemo(
        () =>
            !activeTab || isExternalSourceType(activeTab.sourceDocument?.type)
                ? null
                : {
                      filename: activeTab.filename,
                      documentId: activeTab.documentId,
                  },
        [activeTab],
    );
    const reportChatActionError = useCallback(
        (error: { title: string; message: string }) =>
            setChatActionError(error),
        [],
    );
    // Choosing another version of an open document, and going back to one («Volver a la versión
    // anterior»): both save or warn about unsaved edits first (requestClose).
    const changeDocumentVersion = (documentId: string, version: import("@/app/lib/mikeApi").DocumentVersion) => documentViewers.requestClose([documentId], () => {
                        openRequest.current += 1;
                        setTabs((current) =>
                            current.map((tab) => {
                                if (tab.documentId !== documentId) return tab;
                                const document = panelDocumentAtVersion(
                                    tab.sourceDocument ?? {
                                        document_id: documentId,
                                        title: tab.filename,
                                        type: panelDocumentType(tab.filename),
                                        metadata: [],
                                        quotes: [],
                                    },
                                    version,
                                );
                                return {
                                    ...tab,
                                    filename: document.title,
                                    fileType: document.type,
                                    versionId: version.id,
                                    sourceDocument: document,
                                    annotation: undefined,
                                    warning: null,
                                };
                            }),
                        );
                    });
    const chatPanelProps = {
        projectId,
        project,
        projectLoaded,
        claimCreated,
        chats: availableProjectChats,
        chatsLoading: projectChats === null,
        setProjectChats,
        responseStatuses: projectHistoryStatuses,
        onClearResponseStatus: clearProjectHistoryStatus,
        displayedDoc,
        activeCitation,
        resolvingEdits,
        resolvedEditStatuses,
        onDocClick: handleDocClick,
        onCitationClick: handleCitationClick,
        onOpenDocument: handleOpenDocument,
        onBeforeDocumentRestore: (documentId: string) => documentViewers.settle([documentId]),
        onDocumentVersionRestored: changeDocumentVersion,
        // «Abrir historial de versiones»: bring the open tab forward, version untouched.
        onActivateDocument: (documentId: string) => {
            return activateIfOpen(
                tabs.some((tab) => tab.documentId === documentId),
                () => {
                    switchTab(documentId);
                    setMobileView("document");
                    setDocumentHidden(false);
                },
            );
        },
        onEditViewClick: handleEditViewClick,
        onEditResolveStart: handleEditResolveStart,
        onEditResolved: handleEditResolved,
        onEditError: handleEditError,
        onProjectMutated: refreshProject,
        onOpenMemory: () => setProjectMemoryOpen(true),
        onEditorGate: setEditorGateAction,
        onOwnerGate: setOwnerOnlyAction,
        onActionError: reportChatActionError,
    };

    // The phone's (and one-panel) switcher offers «Resumen» for a document that has one.
    const summarySupported =
        !!activeTab &&
        !isExternalSourceType(activeTab.sourceDocument?.type) &&
        supportsDocumentSummary(
            resolveDocumentViewType({
                filename: activeTab.filename,
                fileType:
                    activeTab.fileType ??
                    project?.documents?.find((doc) => doc.id === activeTab.documentId)?.file_type,
            }),
        );
    const switcher = {
        summary: summarySupported,
        view: mobileView === "document" && summarySupported && activeTab.view === "summary" ? "summary" as const : mobileView,
        onChange: (next: ProjectWorkspaceChoice) => {
            if ((next === "document" || next === "summary") && activeTabId) patchTab(activeTabId, { view: next });
            setMobileView(next === "summary" ? "document" : next);
        },
    };

    const documentRailLabel =
        tabs.length > 0
            ? t("projects.workspace.layout.showDocumentWithCount", {
                  count: tabs.length,
              })
            : t("projects.workspace.layout.showDocument");

    return (
        <div
            ref={workspaceRef}
            className={cn(
                "mx-2 mb-2 flex min-h-0 flex-1 md:my-3 md:ml-2 md:mr-3",
                singleView && "flex-col",
            )}
            onDragOver={(event) => {
                if (isExternalFileDrag(event.dataTransfer)) {
                    event.preventDefault();
                }
            }}
            onDrop={(event) => {
                if (isExternalFileDrag(event.dataTransfer)) {
                    event.preventDefault();
                }
            }}
        >
            <p role="status" aria-live="polite" className="sr-only">
                {layoutAnnouncement}
            </p>
            {mobileActionsContainer
                ? createPortal(
                      <ProjectWorkspaceViewSwitcher {...switcher} />,
                      mobileActionsContainer,
                  )
                : null}
            {/* From md up the phone header is hidden; the switcher sits above
                the one panel on screen. */}
            {singleView && (
                <div
                    ref={inlineSwitcherRef}
                    className="mb-2 flex shrink-0 justify-start max-md:hidden"
                >
                    <ProjectWorkspaceViewSwitcher {...switcher} />
                </div>
            )}
            {/* LEFT: Project Explorer. One panel at a time shows it full width
                when it is the chosen view, collapsed side by side or not. It
                stays mounted there so a focused row is not dropped. */}
            {(!explorerFolded ||
                singleView ||
                mobileView === "explorer") && (
                <>
                    <div
                        data-workspace-panel="explorer"
                        tabIndex={-1}
                        style={
                            {
                                "--panel-width": `${explorerWidth}px`,
                            } as CSSProperties
                        }
                        className={cn(
                            "flex w-full shrink-0 flex-col overflow-hidden rounded-2xl md:w-(--panel-width)",
                            panelEdgeClass("explorer"),
                            LIQUID_GLASS_FLAT_CLASS,
                            explorerFolded && !singleView && "md:hidden",
                            WORKSPACE_PANEL_FOCUS_CLASS,
                            viewClass("explorer"),
                        )}
                        onDragOver={(e) => {
                            e.preventDefault();
                            // Only show the upload overlay for external file drags, not internal moves
                            if (
                                isExternalFileDrag(e.dataTransfer) &&
                                !isProjectItemDrag(e.dataTransfer)
                            )
                                setExplorerDragOver(true);
                        }}
                        onDragLeave={(e) => {
                            if (
                                !e.currentTarget.contains(
                                    e.relatedTarget as Node,
                                )
                            )
                                setExplorerDragOver(false);
                        }}
                        onDrop={handleExplorerFileDrop}
                    >
                        {/* Explorer header */}
                        <div className="flex h-10 shrink-0 items-center justify-between px-3">
                            <span className="text-xs text-gray-700">
                                {t("projects.explorer")}
                            </span>
                            <div className="flex items-center gap-1">
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept={SUPPORTED_DOCUMENT_ACCEPT}
                                    multiple
                                    className="hidden"
                                    onChange={(event) => {
                                        const files = Array.from(
                                            event.target.files ?? [],
                                        );
                                        event.target.value = "";
                                        void uploadFiles(files);
                                    }}
                                />
                                <input
                                    ref={folderInputRef}
                                    type="file"
                                    accept={SUPPORTED_DOCUMENT_ACCEPT}
                                    multiple
                                    className="hidden"
                                    {...{
                                        webkitdirectory: "",
                                        directory: "",
                                    }}
                                    onChange={(event) => {
                                        const entries =
                                            documentUploadEntriesFromFiles(
                                                event.target.files ?? [],
                                            );
                                        event.target.value = "";
                                        void uploadEntries(entries);
                                    }}
                                />
                                <DocumentUploadMenu
                                    onSavedFiles={() =>
                                        setAddDocumentsOpen(true)
                                    }
                                    onUploadFiles={() =>
                                        fileInputRef.current?.click()
                                    }
                                    onUploadFolder={() =>
                                        folderInputRef.current?.click()
                                    }
                                    disabled={!canEditContent}
                                />
                                <HeaderActionsMenu
                                    title={t("projects.explorerActions")}
                                    triggerClassName="h-6 w-6 text-gray-500 hover:text-gray-900"
                                    items={[
                                        {
                                            label: t("projects.selectProject"),
                                            icon: FolderOpen,
                                            onSelect: () =>
                                                void projectPicker.openPicker(),
                                        },
                                        {
                                            label: t("projects.newSubfolder"),
                                            icon: FolderPlus,
                                            onSelect: () =>
                                                projectExplorerRef.current?.createRootFolder(),
                                            disabled: !canEditContent,
                                        },
                                        {
                                            label: t("projects.goToProjectPage"),
                                            icon: ArrowUpRight,
                                            onSelect: () =>
                                                router.push(
                                                    `/projects/${projectId}`,
                                                ),
                                        },
                                    ]}
                                />
                                <button
                                    onClick={() => setExplorerCollapsed(true)}
                                    title={t("projects.collapseExplorer")}
                                    className={cn(
                                        "rounded p-1 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 max-md:hidden",
                                        singleView && "hidden",
                                    )}
                                >
                                    <ChevronLeft className="h-3.5 w-3.5" />
                                </button>
                            </div>
                        </div>

                        {/* Drop overlay */}
                        <div
                            className={cn(
                                "relative h-full flex-1 overflow-y-auto rounded-bl-2xl rounded-br-lg",
                                explorerDragOver &&
                                    "bg-interactive-soft ring-2 ring-inset ring-interactive-border",
                            )}
                            onDragOver={(e) => {
                                e.preventDefault();
                            }}
                            onDrop={async (e) => {
                                e.preventDefault();
                                const docId = e.dataTransfer.getData(
                                    "application/mike-doc",
                                );
                                const folderId = e.dataTransfer.getData(
                                    "application/mike-folder",
                                );
                                if (docId) {
                                    e.stopPropagation();
                                    await moveToRoot("doc", docId);
                                } else if (folderId) {
                                    e.stopPropagation();
                                    await moveToRoot("folder", folderId);
                                }
                                // External file drops are not stopped — they bubble to handleExplorerFileDrop
                            }}
                        >
                            {explorerDragOver && (
                                <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
                                    <p className="text-xs text-interactive font-medium">
                                        {t("projects.dropToUpload")}
                                    </p>
                                </div>
                            )}
                            <ProjectExplorer
                                ref={projectExplorerRef}
                                projectName={project?.name}
                                documents={project?.documents ?? []}
                                folders={project?.folders ?? []}
                                selectedDocId={selectedDocId}
                                onDocClick={handleDocClick}
                                onDownloadDoc={
                                    explorerDownload.downloadDocument
                                }
                                onDownloadFolder={
                                    explorerDownload.downloadFolder
                                }
                                onConvertDoc={canEditContent ? conversion.start : undefined}
                    onCompareDoc={canEditContent ? comparison.start : undefined}
                                downloading={explorerDownload.downloading}
                                onAddToChat={(document) =>
                                    addDocToChat(document)
                                }
                                addToChatDisabled={!canSendChat}
                                onCreateFolder={
                                    canEditContent
                                        ? handleCreateFolder
                                        : undefined
                                }
                                onRenameFolder={handleRenameFolder}
                                onRenameDoc={handleRenameDoc}
                                onDeleteFolder={requestDeleteFolder}
                                onDeleteDoc={canEditContent ? requestDeleteDoc : undefined}
                                onMoveDoc={handleMoveDoc}
                                onMoveFolder={handleMoveFolder}
                                uploadingDocuments={uploadingDocuments}
                            />
                        </div>
                    </div>
                    <Divider
                        onDrag={onExplorerDividerDrag}
                        className={cn(
                            "max-md:hidden",
                            (explorerFolded || singleView) && "md:hidden",
                        )}
                    />
                </>
            )}

            {/* Collapsed explorer toggle. Side by side the explorer always
                fits, so it can always expand again. */}
            {explorerFolded && (
                <div
                    data-workspace-panel="explorer-rail"
                    className={cn(
                        // 42px, as design-system.md says: measured, not left to the content.
                        "flex w-[42px] shrink-0 flex-col overflow-hidden max-md:hidden",
                        panelEdgeClass("explorer"),
                        LIQUID_GLASS_FLAT_CLASS,
                        singleView && "hidden",
                    )}
                >
                    <div className="flex h-10 shrink-0 items-center justify-center">
                        <button
                            type="button"
                            onClick={
                                explorerAutoFolded
                                    ? undefined
                                    : () => setExplorerCollapsed(false)
                            }
                            // Folded for lack of room: it stays reachable and
                            // says why it does not open, instead of doing nothing.
                            aria-disabled={explorerAutoFolded || undefined}
                            aria-label={expandExplorerLabel}
                            title={expandExplorerLabel}
                            className={cn(
                                RAIL_BUTTON_CLASS,
                                explorerAutoFolded && "cursor-default opacity-60 hover:bg-transparent",
                            )}
                        >
                            <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-gray-600" />
                        </button>
                    </div>
                </div>
            )}
            {explorerFolded && (
                <div
                    className={cn(
                        "w-1.5 shrink-0 max-md:hidden",
                        singleView && "hidden",
                    )}
                    aria-hidden="true"
                />
            )}

            {/* CENTER: Document Panel */}
            <div
                role="region"
                aria-label={t("projects.documentViewer")}
                data-workspace-panel="document"
                data-skip-target={skipStop === "document" || undefined}
                tabIndex={-1}
                style={
                    {
                        "--document-min": `${DOCUMENT_MIN}px`,
                        "--panel-width": `${shownWidths.document}px`,
                    } as CSSProperties
                }
                className={cn(
                    "relative flex min-w-0 flex-col overflow-hidden rounded-2xl",
                    WORKSPACE_PANEL_FOCUS_CLASS,
                    // The center takes what the others leave; on the right the
                    // viewer has a width of its own.
                    documentPosition === "side" && !singleView
                        ? "shrink-0 md:w-(--panel-width) md:min-w-(--document-min)"
                        : "flex-1 md:min-w-(--document-min)",
                    panelEdgeClass("document"),
                    LIQUID_GLASS_FLAT_CLASS,
                    orderClass(screenOrder.document),
                    // Hidden, not unmounted: its tabs and open Word documents
                    // stay as they are.
                    viewerHidden && "hidden",
                    viewClass("document"),
                )}
                onDragOverCapture={(event) => {
                    if (!isDocumentViewerDrag(event.dataTransfer)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    event.dataTransfer.dropEffect = "copy";
                    setDocumentDragOver(true);
                }}
                onDragLeave={(event) => {
                    if (
                        !event.currentTarget.contains(
                            event.relatedTarget as Node,
                        )
                    ) {
                        setDocumentDragOver(false);
                    }
                }}
                onDropCapture={handleDocumentDrop}
            >
                {documentDragOver && (
                    <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center rounded-lg bg-surface-desk/50 backdrop-blur-md">
                        <p className="font-serif text-xl text-gray-900">
                            {t("projects.dropFilesHereToOpen")}
                        </p>
                    </div>
                )}
                {conversion.modal}
                {comparison.modal}
                <ProjectDocumentTabs
                    onAddToChat={(document) =>
                        addDocToChat(document)
                    }
                    addToChatDisabled={!canSendChat}
                    onDownloadDoc={(document) => documentViewers.download(document.id, document.id, tabs.find((tab) => tab.documentId === document.id)?.versionId, document.filename)}
                    downloading={explorerDownload.downloading}
                    onRenameDoc={handleRenameDoc}
                    onDeleteDoc={requestDeleteDoc}
                    onConvertDoc={canEditContent ? conversion.start : undefined}
                    onCompareDoc={canEditContent ? comparison.start : undefined}
                    onCleanCopyDoc={canEditContent ? (document, comments) => cleanCopy.start(document, comments) : undefined}
                    documentPermissions={documentPermissions}
                    tabs={tabs}
                    documents={project?.documents ?? []}
                    activeTabId={activeTabId}
                    onActivate={switchTab}
                    onClose={(id) => documentViewers.requestClose([id], () => closeTab(id))}
                    layoutControls={{
                        documentPosition,
                        singleView,
                        onSwap: swapDocumentPosition,
                        onHide: hideDocument,
                    }}
                    onReorder={(draggedId, targetId, position) =>
                        setTabs((current) =>
                            reorderTabs(
                                current,
                                draggedId,
                                targetId,
                                position,
                                (tab) => tab.documentId,
                            ),
                        )
                    }
                />
                <ProjectDocumentPanels
                    canEdit={canEditContent}
                    documentPermissions={documentPermissions}
                    onDownloadReady={documentViewers.registerDownload}
                    onCloseGuardReady={documentViewers.registerCloseGuard}
                    tabs={tabs}
                    documents={project?.documents ?? []}
                    activeTabId={activeTabId}
                    onVersionChange={changeDocumentVersion}
                    onCloseAnnotation={handleCloseAnnotation}
                    isDocumentReloading={(documentId) =>
                        Object.values(resolvingEdits).includes(documentId)
                    }
                    isEditReloading={(editId) => !!resolvingEdits[editId]}
                    onEditResolveStart={handleEditResolveStart}
                    onEditResolved={handleEditResolved}
                    onEditError={handleEditError}
                    onWarningDismiss={dismissTabWarning}
                    onViewChange={(documentId, view) => patchTab(documentId, { view })}
                    hideViewSwitch={singleView}
                    onScreen={singleView ? mobileView === "document" : !documentHidden}
                />
            </div>

            {/* The folded viewer, in its own place like the explorer's rail. */}
            {documentHidden && (
                <div
                    data-workspace-panel="document-rail"
                    className={cn(
                        "flex w-[42px] shrink-0 flex-col overflow-hidden max-md:hidden",
                        panelEdgeClass("document"),
                        LIQUID_GLASS_FLAT_CLASS,
                        orderClass(screenOrder.document),
                        singleView && "hidden",
                    )}
                >
                    <div className="flex h-10 shrink-0 items-center justify-center">
                        <button
                            type="button"
                            data-workspace-layout-control="show"
                            onClick={showDocument}
                            aria-label={documentRailLabel}
                            title={documentRailLabel}
                            className={RAIL_BUTTON_CLASS}
                        >
                            <FileText
                                aria-hidden="true"
                                className="h-3.5 w-3.5 text-gray-600"
                            />
                        </button>
                    </div>
                </div>
            )}

            {documentViewers.confirmation}
            <ConfirmPopup
                open={!!deleteTarget}
                title={t("projects.trashFile")}
                message={t("projects.trashFileBody", { name: deleteTarget?.filename ?? t("projects.thisFile") })}
                confirmLabel={t("documents.table.moveToTrash")}
                confirmVariant="danger"
                confirmStatus={deletingDocument ? "loading" : "idle"}
                confirmDisabled={!canEditContent}
                onCancel={() => { if (!deletingDocument) setDeleteTarget(null); }}
                onConfirm={() => { if (deleteTarget) void handleDeleteDoc(deleteTarget.id); }}
            />
            {viewerHidden ? (
                <div
                    className={cn(
                        "w-1.5 shrink-0 max-md:hidden",
                        orderClass(screenOrder.divider),
                    )}
                    aria-hidden="true"
                />
            ) : (
                <Divider
                    onDrag={onChatDividerDrag}
                    className={cn(
                        "max-md:hidden",
                        singleView && "hidden",
                        orderClass(screenOrder.divider),
                    )}
                />
            )}

            {/* RIGHT: Assistant panel, and a second chat beside it */}
            <ProjectChatPanel
                {...chatPanelProps}
                ref={primaryChatPanelRef}
                chatId={activeChatId}
                openChat={openChat}
                adoptChat={adoptChat}
                hiddenChatId={sideChatId}
                width={shownWidths.chat}
                flexible={chatFlexible}
                skipTarget={skipStop === "chat"}
                roundedClassName={cn("rounded-2xl", panelEdgeClass("chat"))}
                className={cn(viewClass("chat"), orderClass(screenOrder.chat))}
                onActivate={activatePrimaryChat}
                // One panel at a time has no room for a second chat: it would
                // open, or sit open, where it cannot be seen.
                onOpenSideChat={
                    sideChatOpen || !sideChatShown
                        ? undefined
                        : handleOpenSideChat
                }
                onCloseSideChat={
                    sideChatOpen && sideChatShown
                        ? handleCloseSideChat
                        : undefined
                }
                onAskInSideChat={sideChatShown ? askInSideChat : undefined}
            />
            {sideChatId !== null && (
                <>
                    {/* A second chat needs the room; with one panel at a time
                        it is closed (`sideChatOutgrown`), and its unsent
                        text is kept in `sideChatDrafts` for when it reopens. */}
                    <Divider
                        onDrag={onChatSplitDividerDrag}
                        className={cn(
                            "max-md:hidden",
                            singleView && "hidden",
                            orderClass(screenOrder.split),
                        )}
                    />
                    <ProjectChatPanel
                        {...chatPanelProps}
                        ref={sideChatPanelRef}
                        isSideChat
                        draftStore={sideChatDrafts.current}
                        incomingExcerpt={sideChatExcerpt}
                        onIncomingExcerptAdded={clearSideChatExcerpt}
                        chatId={sideChatId}
                        openChat={openSideChat}
                        adoptChat={adoptSideChat}
                        hiddenChatId={activeChatId || null}
                        width={shownWidths.sideChat}
                        roundedClassName={panelEdgeClass("sideChat")}
                        className={cn(
                            "max-md:hidden",
                            singleView && "hidden",
                            orderClass(screenOrder.sideChat),
                        )}
                        onActivate={activateSideChat}
                        onClose={handleCloseSideChat}
                    />
                </>
            )}
            {project && (
                <AddDocumentsModal
                    open={addDocumentsOpen}
                    onClose={() => setAddDocumentsOpen(false)}
                    onSelect={(documents) => addUploadedDocuments(documents)}
                    breadcrumb={[
                        t("projects.projects"),
                        project.name +
                            (project.cm_number
                                ? ` (${project.cm_number})`
                                : ""),
                        t("projects.addDocuments"),
                    ]}
                    projectId={projectId}
                    uploadStateId={`project-chat:${projectId}`}
                />
            )}
            <WarningPopup
                open={!!projectPicker.error}
                onClose={projectPicker.clearError}
                title={t("projects.projectsCouldNotBeLoaded")}
                message={projectPicker.error ?? ""}
            />
            <WarningPopup
                open={!!uploadWarning}
                onClose={() => setUploadWarning(null)}
                title={t("projects.someFilesWereNotUploaded")}
                message={uploadWarning ?? ""}
            />
            <WarningPopup
                open={!!documentDropError}
                onClose={() => setDocumentDropError(null)}
                title={t("projects.filesCouldNotBeOpened")}
                message={documentDropError ?? ""}
            />
            <ProjectPickerModal
                open={projectPicker.open}
                onClose={projectPicker.closePicker}
                projects={projectPicker.projects ?? []}
                loading={projectPicker.loading}
                selectedId={projectPicker.selectedId}
                onSelect={projectPicker.setSelectedId}
                breadcrumbs={["IDE", t("projects.selectProject")]}
                primaryAction={{
                    label: t("projects.selectProject"),
                    type: "button",
                    onClick: selectProject,
                    disabled: !projectPicker.selectedId,
                }}
            />
            <ProjectMemoryModal
                key={projectId}
                open={projectMemoryOpen}
                onClose={() => setProjectMemoryOpen(false)}
                projectId={projectId}
                projectName={project?.name ?? null}
                projectLoading={!project}
                canEdit={canEditContent}
                canManage={canManageProject}
                onMemoryEnabledChange={(enabled) =>
                    setProject((current) =>
                        current && current.memory_enabled !== enabled
                            ? { ...current, memory_enabled: enabled }
                            : current,
                    )
                }
            />
            <WarningPopup
                open={!!explorerDownload.error}
                title={t("projects.downloadFailed")}
                message={explorerDownload.error}
                onClose={explorerDownload.clearError}
            />
            <PermissionDeniedPopup
                open={!!ownerOnlyAction}
                action={ownerOnlyAction ?? undefined}
                contacts={project?.admin_contacts}
                onClose={() => setOwnerOnlyAction(null)}
            />
            <PermissionDeniedPopup
                open={!!editorGateAction}
                action={editorGateAction ?? undefined}
                requiredRole="editor"
                contacts={project?.admin_contacts}
                onClose={() => setEditorGateAction(null)}
            />
            <WarningPopup
                open={!!chatActionError}
                title={chatActionError?.title}
                message={chatActionError?.message}
                onClose={() => setChatActionError(null)}
            />
            <ConfirmPopup
                open={!!pendingDeleteFolder}
                title={t("projects.deleteFolder2")}
                message={
                    pendingDeleteFolder ? (
                        <div className="space-y-2">
                            <p>
                                {t.rich(
                                    pendingDeleteFolder.folderIds.length === 1
                                        ? "projects.deleteFolderOne"
                                        : "projects.deleteFolderMany",
                                    {
                                        count: pendingDeleteFolder.folderIds.length,
                                        name: pendingDeleteFolder.folder.name,
                                        strong: (chunks) => (
                                            <span className="font-medium text-gray-950">
                                                {chunks}
                                            </span>
                                        ),
                                    },
                                )}
                            </p>
                            {pendingDeleteFolder.documentCount > 0 && (
                                <p>
                                    {t("projects.documentsInDeletedFolders", {
                                        documents: pendingDeleteFolder.documentCount,
                                        folders: pendingDeleteFolder.folderIds.length === 1 ? "one" : "many",
                                    })}
                                </p>
                            )}
                        </div>
                    ) : undefined
                }
                confirmLabel={t("projects.projectPageParts.delete")}
                confirmVariant="danger"
                confirmStatus={
                    pendingDeleteFolderStatus === "deleting"
                        ? "loading"
                        : pendingDeleteFolderStatus === "deleted"
                          ? "complete"
                          : "idle"
                }
                cancelLabel={t("projects.cancel")}
                onCancel={() => {
                    if (pendingDeleteFolderStatus === "deleting") return;
                    clearFolderDeleteDismissTimer();
                    dispatchFolderDeleteDialog({ type: "cancel" });
                }}
                onConfirm={() => void confirmDeletePendingFolder()}
            />
        </div>
    );
}
