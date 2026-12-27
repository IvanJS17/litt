// The tools /mcp offers. Each one is declared with defineMcpTool in a
// mcp.tools.<topic>.ts file (context, matters, documents, uploads, playbooks,
// tabular, chat, projectChats, tabularChats, firmProfile, donna, requests, skills,
// documentOps, scans, documentChanges, documentBatch, documentComments, versionLabel, organize, sharing, exportDocuments, playbookWrites, playbookDraft, documentOutline, trash, documentChecks, matterTimeline) and listed here. They get scope enforcement, the
// per-grant budget, the live workspace check and the audit from mcp.tools.ts.

import { z } from "zod";
import { defineMcpTool, mcpText, type AnyMcpTool } from "./mcp.tools";
import { listWorkspaces } from "./mcp.tools.context";
import { createMatter, findMatters, getMatter, getMatterBriefTool } from "./mcp.tools.matters";
import {
    createNoteDocumentTool,
    listDocumentVersions,
    listMatterDocuments,
    readDocument,
    searchDocuments,
    updateNoteDocumentTool,
} from "./mcp.tools.documents";
import {
    findPlaybooks,
    getPlaybookRunTool,
    getPlaybookTool,
    listPlaybookRuns,
    preparePlaybookReview,
    runPlaybookReview,
    submitPlaybookReview,
} from "./mcp.tools.playbooks";
import {
    createTabularReviewTool,
    getTabularReviewTool,
    getTabularRunStatus,
    listTabularReviewsTool,
    readTabularCells,
    runTabularReview,
    stopTabularRun,
} from "./mcp.tools.tabular";
import {
    getChatTool,
    getChatTurn,
    listChatsTool,
    sendChatMessage,
    startChat,
    stopChatTurnTool,
} from "./mcp.tools.chat";
import { sendProjectChatMessage, startProjectChat } from "./mcp.tools.projectChats";
import {
    getTabularChatTurn,
    listTabularChatsTool,
    sendTabularChatMessage,
    stopTabularChatTurn,
} from "./mcp.tools.tabularChats";
import { getFirmProfileTool } from "./mcp.tools.firmProfile";
import {
    getClientProfileTool,
    getDeadlineRadar,
    getRetainerReportTool,
    getRetainerRequest,
    listRetainerRequests,
} from "./mcp.tools.donna";
import {
    addMatterMemberTool,
    createRetainerRequest,
    decideTriageItemTool,
    runRequestTriage,
    updateRetainerRequest,
} from "./mcp.tools.requests";
import {
    compareDocumentsTool,
    convertDocumentTool,
    previewDocumentConversionTool,
} from "./mcp.tools.documentOps";
import {
    getSkillTool,
    listQuickActionsTool,
    listSkillsTool,
    runQuickAction,
    runSkill,
} from "./mcp.tools.skills";
import {
    editDocumentTool,
    listDocumentChangesTool,
    reviewDocumentChangesTool,
    resolveDocumentChangesTool,
    withdrawDocumentChangesTool,
} from "./mcp.tools.documentChanges";
import { applyDocumentBatchTool, prepareDocumentBatchTool, withdrawDocumentBatchTool } from "./mcp.tools.documentBatch";
import { listDocumentCommentsTool } from "./mcp.tools.documentComments";
import { checkDocumentsTool } from "./mcp.tools.documentChecks";
import { getMatterTimelineTool } from "./mcp.tools.matterTimeline";
import { getDocumentOutlineTool } from "./mcp.tools.documentOutline";
import { setDocumentVersionLabelTool } from "./mcp.tools.versionLabel";
import {
    createSplitDocumentsTool,
    getCaseFileSplitStateTool,
    getScanReadingStateTool,
    proposeCaseFileSplitTool,
    readScannedDocumentTool,
} from "./mcp.tools.scans";
import {
    applyOrganizationTool,
    createFolderTool,
    listMatterTreeTool,
    moveDocumentsTool,
    proposeOrganizationTool,
    renameDocumentTool,
    undoLastOrganizationTool,
} from "./mcp.tools.organize";
import { createPlaybookTool, updatePlaybookTool } from "./mcp.tools.playbookWrites";
import { createPlaybookDraftTool, importPlaybookTool } from "./mcp.tools.playbookDraft";
import { exportDocumentsTool } from "./mcp.tools.exportDocuments";
import { shareChatTool, shareMatterTool } from "./mcp.tools.sharing";
import { listMatterTrashTool, removeDocumentTool, restoreDocumentTool } from "./mcp.tools.trash";
import { completeDocumentUpload, getUploadStatus, requestDocumentUpload } from "./mcp.tools.uploads";

export const whoami = defineMcpTool({
    name: "whoami",
    title: "Who am I",
    description: "Shows which LiTT account, workspaces and permissions this connection is using.",
    inputSchema: z.object({}),
    scope: "litt.read",
    lane: "read",
    readOnly: true,
    audit: "call",
    handler: async (_args, { principal }) =>
        mcpText({
            user_id: principal.userId,
            client_id: principal.clientId,
            scopes: principal.scopes,
            // Only the workspaces the person can open right now.
            workspaces: principal.workspaces.map((w) => w.id),
            default_workspace: principal.defaultWorkspace,
            mode: principal.mode,
            // Whether this connection was made with two-step verification (what share_* and playbook writes ask of a person who has it).
            two_step_verified: !!principal.mfaVerifiedAt,
            workspace_modes: Object.fromEntries(principal.workspaces.map((w) => [w.id, w.mode])),
        }),
});

export const MCP_TOOLS: readonly AnyMcpTool[] = [
    whoami,
    listWorkspaces,
    findMatters,
    getMatter,
    getMatterBriefTool,
    checkDocumentsTool,
    getMatterTimelineTool,
    createMatter,
    listMatterDocuments,
    searchDocuments,
    readDocument,
    listDocumentVersions,
    createNoteDocumentTool,
    updateNoteDocumentTool,
    requestDocumentUpload,
    completeDocumentUpload,
    getUploadStatus,
    findPlaybooks,
    getPlaybookTool,
    runPlaybookReview,
    getPlaybookRunTool,
    listPlaybookRuns,
    preparePlaybookReview,
    submitPlaybookReview,
    listTabularReviewsTool,
    createTabularReviewTool,
    getTabularReviewTool,
    readTabularCells,
    runTabularReview,
    getTabularRunStatus,
    stopTabularRun,
    startChat,
    sendChatMessage,
    getChatTurn,
    stopChatTurnTool,
    listChatsTool,
    getChatTool,
    startProjectChat,
    sendProjectChatMessage,
    listTabularChatsTool,
    sendTabularChatMessage,
    getTabularChatTurn,
    stopTabularChatTurn,
    getFirmProfileTool,
    listRetainerRequests,
    getRetainerRequest,
    createRetainerRequest,
    updateRetainerRequest,
    decideTriageItemTool,
    runRequestTriage,
    addMatterMemberTool,
    getClientProfileTool,
    getDeadlineRadar,
    getRetainerReportTool,
    listSkillsTool,
    getSkillTool,
    runSkill,
    listQuickActionsTool,
    runQuickAction,
    compareDocumentsTool,
    previewDocumentConversionTool,
    convertDocumentTool,
    getScanReadingStateTool,
    readScannedDocumentTool,
    getCaseFileSplitStateTool,
    proposeCaseFileSplitTool,
    createSplitDocumentsTool,
    editDocumentTool,
    listDocumentChangesTool,
    reviewDocumentChangesTool,
    resolveDocumentChangesTool,
    withdrawDocumentChangesTool,
    prepareDocumentBatchTool,
    applyDocumentBatchTool,
    withdrawDocumentBatchTool,
    listDocumentCommentsTool,
    getDocumentOutlineTool,
    setDocumentVersionLabelTool,
    listMatterTreeTool,
    createFolderTool,
    moveDocumentsTool,
    renameDocumentTool,
    proposeOrganizationTool,
    applyOrganizationTool,
    undoLastOrganizationTool,
    exportDocumentsTool,
    shareMatterTool,
    shareChatTool,
    createPlaybookTool,
    updatePlaybookTool,
    createPlaybookDraftTool,
    importPlaybookTool,
    removeDocumentTool,
    restoreDocumentTool,
    listMatterTrashTool,
];
