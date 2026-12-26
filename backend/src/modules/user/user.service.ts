// User profile, personal settings and connector operations.
// Cross-domain account/export workflows live in application/.
export { errorMessage } from "./user.shared";
export { LEGAL_VERSION } from "./user.profile.storage";

export {
    validateProfilePayload,
    validateOnboardingPayload,
    normalizeRouterModels,
    readBooleanBodyField,
    bootstrapUserProfile,
    getUserProfile,
    lookupUserByEmail,
    updateUserProfile,
    completeUserOnboarding,
    recordPasswordSet,
    acceptTerms,
} from "./user.profile";

export { setUserProfilePhoto } from "./user.photo";

export { setMfaOnLogin } from "./user.mfa";
export { setApiKeyEnabled } from "./user.apiKeys";

export { getPersonalStorageUsage } from "./user.storageUsage";

export {
    getCustomInstructions,
    saveCustomInstructions,
    validateCustomInstructionsPayload,
} from "./user.customInstructions";

export {
    getResponseStyle,
    saveResponseStyle,
    validateResponseStylePayload,
} from "./user.responseStyle";

export {
    getWebSearchSettings,
    saveWebSearchSettings,
    validateWebSearchPayload,
} from "./user.webSearch";

export { getSplitClasses, saveSplitClasses } from "./user.splitClasses";
export { getDownloadNaming, saveDownloadNaming } from "./user.downloadNaming";

export {
    getSubagentRoutes,
    loadSubagentRoutes,
    saveSubagentRoutes,
} from "./user.subagentRoutes";

export { getApiKeyStatus, saveApiKey } from "./user.apiKeys";
export { getCitationCheckSetting, updateCitationCheckSetting } from "./user.citationCheck";

export {
    listMcpConnectors,
    getMcpConnector,
    createMcpConnector,
    updateMcpConnector,
    deleteMcpConnector,
    startMcpConnectorOAuth,
    refreshMcpConnectorTools,
    setMcpToolEnabled,
} from "./user.mcp";

// Per-user settings are user-domain data that other
// modules (chat, project-chat, word-chat, tabular, models, source-documents)
// read through this facade rather than reaching into the topic files.
export {
    getUserModelSettings,
    persistLastSelectedChatModel,
    persistLastSelectedReasoningLevel,
    type UserModelSettings,
} from "./user.settings";

export { resolveUserChatSelection } from "./user.chatSelection";
export {
    chatRouteColumns,
    chatRouteOf,
    chatCredentialChoices,
    governChatRoute,
    listChatCredentialOptions,
    loadPinnedChatRoute,
    parseCredentialRef,
    pinChatRoute,
    recordChatEgress,
    recordChatEgressOrThrow,
    subagentRouteGovernor,
    subagentRoutePlan,
    titleModelForRoute,
    type ChatCredentialOption,
    type ChatRoute,
    type ChatRouteFailure,
    type ResolvedChatRoute,
} from "./user.chatRoute";

export { handleMcpRefreshToken, MCP_TOKEN_REFRESH_WINDOW_MS } from "./user.mcpJobs";
