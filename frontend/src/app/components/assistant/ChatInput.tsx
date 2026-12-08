"use client";

import { HintMarkdown } from "./message/HintMarkdown";
import { useSoftKeyboard } from "@/app/hooks/useSoftKeyboard";
import {
    useState,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useId,
    forwardRef,
    useImperativeHandle,
    useMemo,
    type ForwardedRef,
} from "react";
import { AddDocButton } from "./AddDocButton";
import { PlaybookPickerModal } from "../playbooks/PlaybookPickerModal";
import {
    ComposerChipsUI,
    COMPOSER_SEND_BUTTON_CLASS,
    SendArrowUI,
    ExcerptModalUI,
    ExcerptPillUI,
} from "@mike/ui";
import { UploadOverlay } from "./UploadOverlay";
import { DocumentPill } from "../shared/DocumentPill";
import { AddDocumentsModal } from "../modals/AddDocumentsModal";
import { AssistantWorkflowModal } from "./AssistantWorkflowModal";
import { WORKFLOW_SLASH_MENU_ID, WorkflowSlashMenu } from "./WorkflowSlashMenu";
import {
    exactSlashWorkflow,
    matchingSlashWorkflows,
    slashCommandQuery,
    withoutSlashCommand,
    workflowSlashCommand,
} from "./workflowSlashCommands";
import { ApiKeyMissingPopup } from "../popups/ApiKeyMissingPopup";
import { ModelToggle, type ReasoningLevel } from "./ModelToggle";
import { NoModelsWarningPopup } from "../popups/NoModelsWarningPopup";
import {
    useSelectedModel,
    unavailablePreviousModel,
    useSelectedReasoning,
} from "@/app/hooks/useSelectedModel";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import type {
    TrainingConfidenceLevel,
    TrainingTurnMode,
} from "@mike/contracts";
import { useTrainingStage } from "@/app/hooks/useTrainingStage";
import { getAssistantTurn } from "@/app/lib/assistantTurns";
import { useTrainingStanceHold } from "@/app/hooks/useTrainingStanceHold";
import { useTrainingText } from "@/app/hooks/useTrainingText";
import {
    isTrainingAttemptReady,
    TrainingBetCardUI,
    TrainingModesUI,
    focusTrainingAttempt,
    useTrainingStageStale,
    useTrainingCardHints,
    useTrainingStanceDraft,
    type TrainingHintStart,
    TrainingUrgencyPassLineUI,
    TrainingKindLineUI,
    TrainingLevelLineUI,
} from "@mike/ui";
import { useModelApiKeys } from "@/app/hooks/useModelApiKeys";
import { useModelRouterSelections } from "@/app/hooks/useModelRouterSelections";
import {
    getModelProvider,
    isModelAvailable,
    type ModelProvider,
} from "@/app/lib/modelAvailability";
import type { Document, Message, Workflow } from "../shared/types";
import type { DirectoryTab } from "../shared/useDirectoryData";
import { cn } from "@/app/lib/utils";
import {
    COMPOSER_SURFACE_CLASS,
    COMPOSER_SURFACE_WEB_RADIUS_CLASS,
    TOUCH_TARGET_CLASS,
} from "@mike/ui";
import {
    UploadBatchError,
    failedUploadMessage,
    askTrainingHint,
    getTrainingCardHints,
    listWorkflows,
    putTrainingTurnAttempt,
    putTrainingTurnKind,
    uploadProjectDocuments,
    uploadStandaloneDocuments,
    type UploadProgress,
} from "@/app/lib/mikeApi";
import { useWorkspaceIdentity } from "@/app/hooks/useWorkspaceIdentity";
import { useDocumentWorkspace } from "@/app/contexts/WorkspaceContext";
import {
    SUPPORTED_DOCUMENT_ACCEPT,
    formatUnsupportedDocumentWarning,
    partitionSupportedDocumentFiles,
} from "@/app/lib/documentUploadValidation";
import { userFacingApiError } from "@/app/lib/userFacingError";
import {
    proposeAssistantKind,
    proposeTabularKind,
    serializeExcerpts,
    type MessageExcerpt,
    type NoModelsReason,
    type TrainingMessageKind,
} from "@mike/client";
import { useConfiguredModels } from "@/app/hooks/useConfiguredModels";
import { useWorkspaceOrgId } from "@/app/contexts/WorkspaceContext";
import {
    ChatCredentialPicker,
    useChatCredentialChoice,
} from "./ChatCredentialPicker";
import { useLocale, useTranslations } from "next-intl";
import type { AppTranslate } from "@/i18n/Translate";

/** What a composer holds before it is sent. */
export interface ComposerDraft {
    value: string;
    attachedDocs: Document[];
}

/** Drafts by chat, owned by a parent that outlives the composer. */
export type ComposerDraftStore = Map<string, ComposerDraft>;

export interface ChatInputHandle {
    addDoc: (doc: Document) => void;
    addFiles: (files: File[]) => void;
    /** Quotes a passage of an assistant response above the next message. */
    addExcerpt: (excerpt: MessageExcerpt) => void;
    startWorkflow: (
        workflow: { id: string; title: string },
        prompt?: string,
    ) => void;
    startWorkflowDocumentSelection: (
        workflow: { id: string; title: string },
        prompt?: string,
        options?: { initialDocumentTab?: DirectoryTab },
    ) => void;
    /** Attaches a playbook to run on the documents, as the picker does. */
    attachPlaybook: (playbook: { id: string; title: string }) => void;
}

interface Props {
    onSubmit: (message: Message) => void;
    onCancel: () => void;
    isLoading: boolean;
    /**
     * Whether the caller may write into this chat. False renders a read-only
     * composer — sending, attaching, and drop-uploads stay off, matching
     * what the server would refuse for a project viewer.
     *
     * `null` means the answer has not arrived. The composer is closed exactly
     * as for `false`, but the placeholder stays neutral: telling an owner
     * "Viewing only — sending needs edit access" for the length of a fetch,
     * on every cold load, is a wrong statement about their access, not a
     * loading state.
     */
    canSend?: boolean | null;
    /**
     * Whether this chat's history is still on its way. Kept apart from
     * `canSend` on purpose: both close the composer, but only one of them is
     * about permissions, and saying the wrong one is a lie to the reader.
     * While an answer is still streaming into the thread `isLoading` is set
     * too, and the composer says so.
     */
    chatLoading?: boolean;
    hideAddDocButton?: boolean;
    hideWorkflowButton?: boolean;
    projectName?: string;
    projectCmNumber?: string | null;
    projectId?: string;
    /** Whether window-level file drops should be captured by this composer. */
    enableGlobalFileDrop?: boolean;
    /** Whether dropped files should be added to the project or only attached. */
    dropUploadsToProject?: boolean;
    onDocumentsUploaded?: (documents: Document[]) => void;
    onDocumentClick?: (document: Document) => void;
    chatModel?: string | null;
    chatReasoningLevel?: ReasoningLevel | null;
    chatKey?: string | null;
    /**
     * The chat's own id, as «Responder» names it. Apart from chatKey, which
     * keys drafts and selections and may be namespaced (tabular reviews).
     */
    chatId?: string | null;
    /** The review a review chat belongs to: where the server starts the chat a first-question hint is counted on. */
    tabularReviewId?: string;
    /**
     * Keeps the unsent text and attachments when the composer unmounts and
     * restores them when the same chat's composer mounts again (a side chat
     * closed because it no longer fits).
     */
    draftStore?: ComposerDraftStore;
    /**
     * LiTT: whether a new conversation offers the key picker. Review chats
     * run on the server's default key for their review and do not.
     */
    offerCredentialChoice?: boolean;
    /**
     * LiTT training: whether this composer starts assistant chat turns
     * ("Tu turno primero"). A pasante's turn there needs their approach.
     */
    trainingTurns?: boolean;
    /**
     * LiTT training: where the chat is the tabular review's. A pasante's
     * question there is a consultation (no position) unless its words ask for
     * judgment; the mentor's option to skip decides whether a judgment question
     * can be turned into a consultation (docs/training.md, "Tabular review").
     */
    trainingKindSurface?: "tabular";
    /**
     * LiTT training («Mientras LiTT trabaja»): the host holds an answer for
     * the pupil's stance, so a question that owes one goes at once and the
     * card takes the stance while LiTT works. Absent, the send waits for the
     * stance, as before (a host whose server path cannot hold an answer).
     */
    stanceLater?: boolean;
    /**
     * LiTT training: the last thing in the thread is a finished criterion
     * answer (one the pupil gave a position for), so the round with the
     * counterparty's lawyer is offered under it, as the next step. Absent
     * everywhere else: the empty composer and what follows a review task or a
     * consultation offer no round. A round already open keeps its own controls.
     */
    counterpartOffer?: boolean;
    /**
     * LiTT training: the message the stance is held for started from a workflow
     * (the workflow modal sent it), so the card asks what the work should say
     * instead of calling it an answer to a question.
     */
    stanceWorkflowRun?: boolean;
}

/**
 * What the closed composer tells the reader.
 *
 * Order matters. A reader without edit access is told about the grant even
 * while the thread loads, because that is the reason that will still be true
 * afterwards. Otherwise a load in progress explains itself — and when a
 * response is running (a turn started before the reader left keeps
 * `isLoading` set when they come back) it says which one, instead of
 * inventing a permission problem.
 */
function placeholderFor({
    canSend,
    chatLoading,
    isLoading,
    t,
}: {
    canSend: boolean | null;
    chatLoading: boolean;
    isLoading: boolean;
    t: AppTranslate;
}): string {
    if (canSend === null) return t("assistant.chatInput.loading");
    if (!canSend) return t("assistant.chatInput.viewingOnlySendingNeedsEditAccess");
    if (!chatLoading) return t("assistant.chatInput.howCanIHelp");
    return isLoading
        ? t("assistant.chatInput.aResponseIsStillArriving")
        : t("assistant.chatInput.loadingThisChat");
}

/**
 * The approach field of the training composer; «Responder» focuses it. Two
 * composers can be mounted at once (main and side chat), so each gets its own
 * ids: {@link TRAINING_ATTEMPT_ID}-{useId()}.
 */
const TRAINING_ATTEMPT_ID = "chat-training-attempt";

/**
 * The card of «Tu postura» inside the composer: no taller than 60 % of the
 * window (28 rem at most) and scrolling inside itself, so a composer short of
 * room (the matter chat, a phone) never cuts its title off.
 */
const TRAINING_CARD_CLASS = "mx-3.5 mt-3.5 max-h-[min(60dvh,28rem)] overflow-y-auto";

/** A hint's text, as the answers' Markdown. */
const renderHintText = (text: string) => <HintMarkdown text={text} />;

function ChatInputForChatImpl(
    {
        onSubmit,
        onCancel,
        isLoading,
        canSend = true,
        chatLoading = false,
        hideAddDocButton,
        hideWorkflowButton,
        projectName,
        projectCmNumber,
        projectId,
        enableGlobalFileDrop = true,
        dropUploadsToProject = true,
        onDocumentsUploaded,
        onDocumentClick,
        chatModel,
        chatReasoningLevel,
        chatKey,
        chatId,
        tabularReviewId,
        draftStore,
        offerCredentialChoice = true,
        trainingTurns = false,
        trainingKindSurface,
        stanceLater = false,
        counterpartOffer = false,
        stanceWorkflowRun = false,
    }: Props,
    ref: ForwardedRef<ChatInputHandle>,
) {
    const t = useTranslations();
    // A document attached to a chat outside a project belongs to the
    // workspace it is uploaded in.
    const workspace = useDocumentWorkspace();
    // Sending needs both a grant and a loaded thread; the placeholder below
    // names whichever one is missing.
    const composerOpen = canSend === true && !chatLoading;
    const draftKey = chatKey ?? "new-chat";
    const [restoredDraft] = useState(() => draftStore?.get(draftKey));
    const [value, setValue] = useState(restoredDraft?.value ?? "");
    const [attachedDocs, setAttachedDocs] = useState<Document[]>(
        restoredDraft?.attachedDocs ?? [],
    );
    // The store mirrors the composer on every change (not only on unmount),
    // so a remount with the same key never sees an older or already-sent text.
    useEffect(() => {
        if (!draftStore) return;
        if (value.trim() === "" && attachedDocs.length === 0)
            draftStore.delete(draftKey);
        else draftStore.set(draftKey, { value, attachedDocs });
    }, [draftStore, draftKey, value, attachedDocs]);
    // An upload that finishes after the composer closed has no state left to
    // update, so it lands in the draft the next mount restores.
    const addDocumentToStoredDraft = useCallback(
        (document: Document) => {
            if (!draftStore) return;
            const stored = draftStore.get(draftKey) ?? {
                value: "",
                attachedDocs: [],
            };
            if (stored.attachedDocs.some((d) => d.id === document.id)) return;
            draftStore.set(draftKey, {
                ...stored,
                attachedDocs: [...stored.attachedDocs, document],
            });
        },
        [draftStore, draftKey],
    );
    const [excerpts, setExcerpts] = useState<MessageExcerpt[]>([]);
    const [openExcerpt, setOpenExcerpt] = useState<MessageExcerpt | null>(
        null,
    );
    const [selectedWorkflow, setSelectedWorkflow] = useState<{
        id: string;
        title: string;
    } | null>(null);
    const {
        profile,
        loading: profileLoading,
        apiKeysDegraded,
        persistChatModelSelection,
        persistChatReasoningSelection,
    } = useUserProfile();
    // Unknown key state → availability is UNKNOWN; undefined makes every key
    // gate (submit check + model toggle) fail open instead of treating "we
    // couldn't ask" as "no keys configured". In an organization workspace
    // these are the organization's keys, not the profile's.
    const apiKeys = useModelApiKeys();
    const configuredModels = useConfiguredModels();
    const configuredModelIds = useMemo(
        () => configuredModels.map((model) => model.id),
        [configuredModels],
    );
    // A degraded profile is the local fallback, whose router lists are empty
    // because the truth is UNKNOWN. Passing them on would let one dropped
    // /user/profile request rewrite the saved composer selection to the
    // default — permanently. null means "not loaded", which the hook leaves
    // the stored selection alone for.
    // In an organization workspace these are the lists that govern its keys.
    const savedRouterSelections = useModelRouterSelections();
    const modelSources = {
        selectionKey: chatKey,
        chatModel,
        lastSelectedModel: profile?.lastSelectedChatModel,
        routerSelections:
            savedRouterSelections && !apiKeysDegraded
                ? savedRouterSelections
                : null,
        apiKeys,
        configuredModelIds,
    };
    const [model, setModel] = useSelectedModel(modelSources);
    // The last model used, when it can no longer be used: the picker names it.
    const previousModelId =
        model === "" ? unavailablePreviousModel(modelSources) : null;
    // LiTT governed BYOK: a conversation that already has a model is fixed
    // to its provider, model and key (the server pinned them with its first
    // answer). Before that, the composer also offers which key to use.
    const routeFixed = !!chatKey && typeof chatModel === "string" && chatModel !== "";
    const workspaceOrgId = useWorkspaceOrgId();
    const credential = useChatCredentialChoice({
        model,
        enabled: offerCredentialChoice && !routeFixed && canSend === true,
        projectId,
        orgId: workspaceOrgId,
    });
    // LiTT training: a pasante writes their own approach before each turn.
    // A mentor's urgency pass on the matter lifts it (the server decides).
    const trainingTurn = useTrainingStage({
        orgId: workspaceOrgId,
        projectId,
        // The hint ladder is counted from this chat's notes, and again each
        // time one of its turns ends.
        chatId,
        turnActive: isLoading,
        enabled: trainingTurns && canSend === true,
    });
    const locale = useLocale();
    const trainingText = useTrainingText();
    // A review task (verification) is sent with no position: «Tu turno
    // primero» does not open. LiTT proposes it from the text and the
    // documents as they change; the pasante can switch it with one button
    // when the mentor has left them the option. The server decides again.
    const tabularKinds = trainingKindSurface === "tabular";
    // The assistant's look-up question is a consultation too (docs/training.md,
    // "Look-up questions in the assistant"): it needs no option, so a server that
    // says the option is off still gets the line when the rules propose one.
    const kindOffered =
        trainingTurns &&
        trainingTurn.attemptRequired &&
        trainingTurn.stage === "pasante" &&
        // A server older than the kinds does not say; the consultation needs one that does.
        trainingTurn.verificationAllowed !== undefined;
    const [kindChoice, setKindChoice] = useState<TrainingMessageKind | null>(null);
    const kindComposerEmpty = value.trim() === "" && attachedDocs.length === 0;
    // A switch belongs to the message being written: an emptied composer starts from the rule again.
    if (kindComposerEmpty && kindChoice !== null) setKindChoice(null);
    // A mentor, owner or admin marked the work here as review: the default of a
    // turn is a review task (a consultation in the tabular chat) and the pupil
    // switches it with the same button. The server applies the same mark.
    const reviewMarked = kindOffered && trainingTurn.reviewMarked === true;
    const kindProposal = useMemo(() => {
        const rules = (tabularKinds ? proposeTabularKind : proposeAssistantKind)({
            text: value,
            fileCount: attachedDocs.length,
            locale,
        });
        return reviewMarked && rules.kind === "criterion" ? { ...rules, kind: tabularKinds ? ("consultation" as const) : ("verification" as const) } : rules;
    }, [value, attachedDocs.length, locale, tabularKinds, reviewMarked]);
    // The line speaks once there is something to classify.
    // Where the mentor removed the option, only a consultation (which skips
    // nothing) is worth a line in the assistant: a criterion line there would
    // offer nothing to switch to.
    const mayConsult = trainingTurn.verificationAllowed === true;
    const showKindLine =
        kindOffered && !kindComposerEmpty && (tabularKinds || mayConsult || kindProposal.kind === "consultation");
    // A judgment question can become a consultation only where the mentor left
    // the option; a consultation can always become a judgment question.
    const proposedKind: TrainingMessageKind =
        kindProposal.kind === "criterion" && kindChoice === "consultation" && !mayConsult
            ? "criterion"
            : (kindChoice ?? kindProposal.kind);
    const messageKind: TrainingMessageKind = showKindLine ? proposedKind : "criterion";
    // Review task and consultation owe no position.
    const verification = messageKind === "verification" || messageKind === "consultation";
    // Level 2: after the chat's first criterion approach the block does not
    // open and a line says why; «Fijar mi postura de todos modos» opens it.
    // The approach is then voluntary: the server validates and contrasts it
    // like an owed one. An older server says nothing and owes it always.
    const [voluntaryAttempt, setVoluntaryAttempt] = useState(false);
    const attemptSkipped =
        trainingTurn.attemptRequired &&
        trainingTurn.level === 2 &&
        trainingTurn.criterionAttemptOwed === false;
    // One line speaks for level 2 at a time: with a question written the kind line
    // («Pregunta de criterio: en nivel 2 LiTT responde directo») carries it and the
    // level line stays out, so the composer never says two opposite things.
    const directLine = attemptSkipped && !voluntaryAttempt && showKindLine && messageKind === "criterion";
    const showLevelLine = attemptSkipped && !verification && !voluntaryAttempt && !showKindLine;
    const needsAttempt =
        trainingTurn.attemptRequired &&
        !verification &&
        (!attemptSkipped || voluntaryAttempt);
    // The thermometer goes with the approach: one mark per approach.
    const needsConfidence = needsAttempt && trainingTurn.confidenceRequired;
    const trainingInstanceId = useId();
    const trainingAttemptId = `${TRAINING_ATTEMPT_ID}-${trainingInstanceId}`;
    const trainingModesId = `chat-training-modes-${trainingInstanceId}`;
    // The round with the counterparty's lawyer is offered under a criterion
    // answer (`counterpartOffer`), never in the empty composer. Once a round is
    // open its next turn and its close sit beside the composer.
    const roundOpen = trainingTurn.modes.includes("counterpart_close");
    const roundOffered =
        counterpartOffer &&
        // Below an answer to a question that had a position: given or owed
        // now (`needsAttempt`), or given earlier in this chat at level 2
        // (`attemptSkipped`). Not below a review task or a consultation.
        trainingTurn.attemptRequired &&
        !verification &&
        !roundOpen &&
        trainingTurn.modes.includes("counterpart") &&
        trainingTurn.counterpartNextStep !== null;
    // While a round is open and has a turn left, the composer answers the
    // counterparty: plain «Enviar» is that turn (the button says which one).
    const roundAnswers =
        roundOpen &&
        trainingTurn.attemptRequired &&
        !verification &&
        trainingTurn.modes.includes("counterpart") &&
        trainingTurn.counterpartNextStep !== null;
    const [attempt, setAttempt] = useState("");
    const [confidence, setConfidence] = useState<TrainingConfidenceLevel | null>(
        null,
    );
    // «Tu postura»: the composer stays a normal composer. Sending a question
    // that owes a position holds the send and opens one card (the starters,
    // the field, one bar, one button) until the position is given.
    const [stanceOpen, setStanceOpen] = useState(false);
    // The round with the counterparty's lawyer was asked for before the
    // position: it is sent in that mode once the position is given.
    const [stanceMode, setStanceMode] = useState<TrainingTurnMode | null>(null);
    // A send (or a hint) was refused for what the position still lacks: the
    // card says which, until the person writes again.
    const [holdKind, setHoldKind] = useState<"reveal" | "hint" | null>(null);
    // A hint or a round was asked for with no question written: the text the
    // composer held then. It is said until the person types.
    const [modeErrorAt, setModeErrorAt] = useState<string | null>(null);
    const modeError = modeErrorAt !== null && modeErrorAt === value;
    // A plain send was refused for want of a question while a position is
    // already written: said under the input until the person types.
    const [questionMissingAt, setQuestionMissingAt] = useState<string | null>(null);
    const questionMissing = questionMissingAt !== null && questionMissingAt === value;
    // The round with the counterparty's lawyer was clicked with nothing written:
    // the composer is where the answer goes. A neutral line says so (nothing
    // is wrong yet) and plain «Enviar» sends it in the round.
    const [armedRound, setArmedRound] = useState(false);
    const openStance = () => setStanceOpen(true);
    // «Mientras LiTT trabaja»: the question was sent and the server holds its
    // answer until the stance is stored. Read from the turn itself, so it is
    // the same after a reload and in a second tab.
    const stanceHold = useTrainingStanceHold(stanceLater ? chatId : null);
    const [stanceSavedFor, setStanceSavedFor] = useState<string | null>(null);
    const [stanceSaving, setStanceSaving] = useState(false);
    const [stanceFailed, setStanceFailed] = useState(false);
    // «Era tarea de revisión»: the way out of a held turn read as a judgment question.
    const [switchedFor, setSwitchedFor] = useState<string | null>(null);
    const [switching, setSwitching] = useState(false);
    const [switchFailed, setSwitchFailed] = useState(false);
    const stanceSaved = stanceHold !== null && stanceSavedFor === stanceHold.messageId;
    const markReviewTask = async () => {
        if (!stanceHold || switching || stanceSaved) return;
        setSwitching(true);
        setSwitchFailed(false);
        try {
            await putTrainingTurnKind(stanceHold.messageId);
            setSwitchedFor(stanceHold.messageId);
            setAttempt("");
            setConfidence(null);
            setHoldKind(null);
        } catch {
            setSwitchFailed(true);
        } finally {
            setSwitching(false);
        }
    };
    const giveStance = async () => {
        if (!stanceHold || stanceSaved || stanceSaving) return;
        // The server asks the position and the starter of a stance given later, always.
        if (!isTrainingAttemptReady(attempt) || confidence === null) {
            setHoldKind("reveal");
            return;
        }
        setStanceSaving(true);
        setStanceFailed(false);
        try {
            await putTrainingTurnAttempt(stanceHold.messageId, {
                attempt: attempt.trim(),
                confidence,
            });
            setStanceSavedFor(stanceHold.messageId);
            resetGivenHints();
            setAttempt("");
            setConfidence(null);
            setHoldKind(null);
        } catch {
            setStanceFailed(true);
        } finally {
            setStanceSaving(false);
        }
    };
    // «Pistas sin turno»: a hint asked from inside the card is no chat turn. It
    // shows in the card, the question and the position stay, and the server
    // counts it in the same ladder of three. The state is the shared hook's
    // (packages/ui), the same one the Word task pane uses.
    // A hint is no turn mode: it is open when the ladder has a rung.
    const hintOpen = trainingTurn.nextHintLevel !== null;
    // The first question of a chat that does not exist yet: the server starts
    // the chat the hint is counted on (pinned to the route chosen here), and
    // the question is then sent into it. Where it can start one depends on the
    // surface; without a model there is nothing to pin yet.
    const hintStart: TrainingHintStart | null = !model
        ? null
        : trainingKindSurface === "tabular"
          ? tabularReviewId
              ? { surface: "tabular", review_id: tabularReviewId, model }
              : null
          : {
                surface: "chat",
                ...(projectId ? { project_id: projectId } : workspaceOrgId ? { org_id: workspaceOrgId } : {}),
                model,
                ...(offerCredentialChoice && !routeFixed && credential.value ? { credential_ref: credential.value } : {}),
            };
    const cardHints = useTrainingCardHints({
        chatId,
        attempt,
        send: (body) => askTrainingHint(body),
        // The held card opened again (a reload, a second tab): the hints it already gave come back.
        load: stanceHold ? getTrainingCardHints : null,
        start: hintStart,
        stage: { open: hintOpen, next: trainingTurn.nextHintLevel },
        onNeedsPosition: () => setHoldKind("hint"),
        onGiven: () => setHoldKind(null),
    });
    // The position being written survives a reload, for this chat and turn;
    // giving it (or marking the turn a review task) empties the field.
    useTrainingStanceDraft({
        draftKey: chatId && stanceHold ? `${chatId}:${stanceHold.messageId}` : null,
        attempt,
        confidence,
        setAttempt,
        setConfidence,
    });
    const { given: givenHints, busy: hintBusy, failed: hintFailed, next: nextRung } = cardHints;
    const resetGivenHints = cardHints.reset;
    const askCardHint = cardHints.ask;
    // A hint that started the chat pinned it: the route is fixed from there, as it is after a first answer.
    const hintChat = cardHints.startedChat;
    const routeFixedNow = routeFixed || hintChat !== null;
    useEffect(() => {
        if (hintChat?.model) setModel(hintChat.model);
    }, [hintChat?.model, setModel]);
    // The held card: the question already went, so its text is the turn's own.
    const heldQuestion = (() => {
        const turn = chatId ? getAssistantTurn(chatId) : null;
        // A turn resumed after a reload has no message of its own: it knows the question it answers.
        const content = turn?.userMessage?.content ?? turn?.question ?? null;
        return typeof content === "string" ? content : "";
    })();
    const heldHint =
        (hintOpen || givenHints.length > 0) && heldQuestion.trim() !== "" && chatId
            ? {
                  level: (trainingTurn.level === 2 ? 2 : 1) as 1 | 2,
                  next: nextRung,
                  onAsk: () => void askCardHint(heldQuestion),
                  given: givenHints,
                  busy: hintBusy,
                  failed: hintFailed,
                  renderText: renderHintText,
              }
            : null;
    // Listened for whether or not the stage asks for a position yet: a
    // refusal that arrives before (or because) the stage was stale must find
    // the card open once the stage is read again.
    useTrainingStageStale(openStance, trainingTurns);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const softKeyboard = useSoftKeyboard();
    const controlsRef = useRef<HTMLDivElement>(null);
    const [compactControls, setCompactControls] = useState(false);
    const [docSelectorOpen, setDocSelectorOpen] = useState(false);
    const [docSelectorInitialTab, setDocSelectorInitialTab] =
        useState<DirectoryTab>("files");
    const [workflowModalOpen, setWorkflowModalOpen] = useState(false);
    // A playbook picked to run on the attached documents, like a workflow.
    const [selectedPlaybook, setSelectedPlaybook] = useState<{
        id: string;
        title: string;
    } | null>(null);
    const [playbookModalOpen, setPlaybookModalOpen] = useState(false);
    const [playbookModalInitialId, setPlaybookModalInitialId] = useState<
        string | undefined
    >(undefined);
    // Set when the modal is opened from a pill, so it lands on that workflow
    // instead of the picker's default listing.
    const [workflowModalInitialId, setWorkflowModalInitialId] = useState<
        string | undefined
    >(undefined);
    const [apiKeyModalProvider, setApiKeyModalProvider] =
        useState<ModelProvider | null>(null);
    const [noModelsWarning, setNoModelsWarning] =
        useState<NoModelsReason | null>(null);
    // Set when the person tries to send with no model: the picker opens
    // (a new object per attempt) and clears it when it closes.
    const [modelChoiceRequest, setModelChoiceRequest] =
        useState<object | null>(null);
    const [reasoningLevel, setReasoningLevel] = useSelectedReasoning({
        selectionKey: chatKey,
        chatReasoningLevel,
        lastSelectedReasoningLevel: profile?.lastSelectedReasoningLevel,
    });
    const [isDraggingFiles, setIsDraggingFiles] = useState(false);
    const [uploadingFiles, setUploadingFiles] = useState<
        Array<{ clientId: string; filename: string }>
    >([]);
    const [uploadWarning, setUploadWarning] = useState<string | null>(null);
    const [droppedDocuments, setDroppedDocuments] = useState<Document[]>([]);
    const [slashWorkflows, setSlashWorkflows] = useState<Workflow[] | null>(
        null,
    );
    const [activeSlashIndex, setActiveSlashIndex] = useState(0);
    const [slashMenuDismissed, setSlashMenuDismissed] = useState(false);
    const dragDepthRef = useRef(0);
    const localFileInputRef = useRef<HTMLInputElement>(null);
    const settingsSaveRef = useRef<Promise<boolean>>(Promise.resolve(true));
    // `ChatInput` keys this component by chat. Mark this generation inactive
    // during the keyed unmount so upload callbacks from the previous thread
    // cannot mutate its replacement or call outward with stale documents.
    const uploadGenerationActiveRef = useRef(true);
    useLayoutEffect(() => {
        uploadGenerationActiveRef.current = true;
        return () => {
            uploadGenerationActiveRef.current = false;
        };
    }, []);

    const handleModelChange = useCallback(
        (nextModel: string) => {
            if (routeFixedNow) return;
            setModel(nextModel);
            // Keep rapid picker changes ordered so the final database value
            // always matches the final visible selection.
            settingsSaveRef.current = settingsSaveRef.current
                .catch(() => false)
                .then(() => persistChatModelSelection(nextModel, chatKey));
        },
        [chatKey, persistChatModelSelection, routeFixedNow, setModel],
    );

    const handleReasoningChange = useCallback(
        (nextLevel: ReasoningLevel) => {
            setReasoningLevel(nextLevel);
            settingsSaveRef.current = settingsSaveRef.current
                .catch(() => false)
                .then(() =>
                    persistChatReasoningSelection(nextLevel, chatKey),
                );
        }, [
            chatKey,
            persistChatReasoningSelection,
            setReasoningLevel,
        ],
    );

    const chatSettingsLoading =
        !!chatKey &&
        (chatModel === undefined || chatReasoningLevel === undefined);

    const slashQuery = slashCommandQuery(value);
    const matchingWorkflows = matchingSlashWorkflows(
        slashWorkflows ?? [],
        slashQuery,
    );
    const slashCommandsLoading = slashQuery !== null && slashWorkflows === null;
    const slashMenuOpen =
        !slashMenuDismissed &&
        !selectedWorkflow &&
        slashQuery !== null &&
        matchingWorkflows.length > 0;
    const resolvedSlashIndex = Math.min(
        activeSlashIndex,
        Math.max(0, matchingWorkflows.length - 1),
    );

    useEffect(() => {
        const el = controlsRef.current;
        if (!el) return;
        const update = () => setCompactControls(el.offsetWidth < 430);
        update();
        const observer = new ResizeObserver(update);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (!slashCommandsLoading) return;

        let cancelled = false;
        listWorkflows("assistant", workspace ?? "personal")
            .then((workflows) => {
                if (!cancelled) setSlashWorkflows(workflows);
            })
            .catch(() => {
                if (!cancelled) setSlashWorkflows([]);
            });

        return () => {
            cancelled = true;
        };
    }, [slashCommandsLoading, workspace]);

    const handleAddDocsFromSelector = useCallback(
        (selectedDocs: Document[]) => {
            setAttachedDocs((prev) => {
                const existing = new Set(prev.map((d) => d.id));
                return [
                    ...prev,
                    ...selectedDocs.filter((d) => !existing.has(d.id)),
                ];
            });
        },
        [],
    );

    const addAttachedDocuments = useCallback((documents: Document[]) => {
        setAttachedDocs((prev) => {
            const existing = new Set(prev.map((document) => document.id));
            return [
                ...prev,
                ...documents.filter((document) => !existing.has(document.id)),
            ];
        });
    }, []);

    const handleDroppedFiles = useCallback(
        async (files: File[]) => {
            if (!composerOpen) {
                if (canSend === false) {
                    setUploadWarning(
                        t("assistant.chatInput.onlySomeoneWithEditAccess"),
                    );
                }
                return;
            }
            const { supported, unsupported } =
                partitionSupportedDocumentFiles(files);
            setUploadWarning(formatUnsupportedDocumentWarning(unsupported));
            if (supported.length === 0) return;

            const uploadInputs = supported.map((file) => ({
                file,
                clientId: crypto.randomUUID(),
            }));
            // Batches can overlap (a second drop or pick while one is still
            // uploading), so each adds its own pills and clears only those.
            const batchIds = new Set(
                uploadInputs.map(({ clientId }) => clientId),
            );
            setUploadingFiles((current) => [
                ...current,
                ...uploadInputs.map(({ clientId, file }) => ({
                    clientId,
                    filename: file.name,
                })),
            ]);
            const addCompletedDocument = (document: Document) => {
                if (!uploadGenerationActiveRef.current) {
                    addDocumentToStoredDraft(document);
                    return;
                }
                addAttachedDocuments([document]);
                setDroppedDocuments((prev) => {
                    const existing = new Set(
                        prev.map((document) => document.id),
                    );
                    return [
                        ...prev,
                        ...(existing.has(document.id) ? [] : [document]),
                    ];
                });
            };
            const handleProgress = (progress: UploadProgress<Document>) => {
                if (!uploadGenerationActiveRef.current) {
                    if (progress.status === "completed" && progress.result)
                        addCompletedDocument(progress.result);
                    return;
                }
                if (
                    progress.status === "completed" ||
                    progress.status === "error"
                ) {
                    setUploadingFiles((current) =>
                        current.filter(
                            (upload) => upload.clientId !== progress.clientId,
                        ),
                    );
                }
                if (progress.status === "completed" && progress.result) {
                    addCompletedDocument(progress.result);
                }
            };
            try {
                const uploadsToProject = dropUploadsToProject && !!projectId;
                const outcomes = uploadsToProject
                    ? await uploadProjectDocuments(projectId, uploadInputs, {
                          onProgress: handleProgress,
                      })
                    : await uploadStandaloneDocuments(
                          uploadInputs,
                          { onProgress: handleProgress },
                          workspace,
                      );
                if (!uploadGenerationActiveRef.current) {
                    outcomes.forEach((outcome) => {
                        if (outcome.status === "completed" && outcome.result)
                            addCompletedDocument(outcome.result);
                    });
                    return;
                }
                const uploaded = outcomes.flatMap((outcome) =>
                    outcome.status === "completed" && outcome.result
                        ? [outcome.result]
                        : [],
                );
                uploaded.forEach(addCompletedDocument);
                if (uploadsToProject && uploaded.length > 0) {
                    onDocumentsUploaded?.(uploaded);
                }
                if (outcomes.some((outcome) => outcome.status === "error")) {
                    setUploadWarning(failedUploadMessage(outcomes));
                }
            } catch (error) {
                if (!uploadGenerationActiveRef.current) return;
                setUploadWarning(
                    error instanceof UploadBatchError
                        ? failedUploadMessage(error.outcomes)
                        : userFacingApiError(
                              error,
                              t("assistant.chatInput.documentsCouldNotBeUploaded"),
                          ),
                );
            } finally {
                if (uploadGenerationActiveRef.current) {
                    setUploadingFiles((current) =>
                        current.filter((upload) => !batchIds.has(upload.clientId)),
                    );
                }
            }
        },
        [
            workspace,
            addAttachedDocuments,
            addDocumentToStoredDraft,
            canSend,
            composerOpen,
            dropUploadsToProject,
            onDocumentsUploaded,
            projectId,
        ],
    );

    useImperativeHandle(ref, () => ({
        addDoc: (doc: Document) => {
            setAttachedDocs((prev) => {
                if (prev.some((d) => d.id === doc.id)) return prev;
                return [...prev, doc];
            });
        },
        addFiles: (files: File[]) => {
            void handleDroppedFiles(files);
        },
        addExcerpt: (excerpt: MessageExcerpt) => {
            if (!composerOpen) return;
            setExcerpts((prev) =>
                prev.some(
                    (e) => e.text === excerpt.text && e.note === excerpt.note,
                )
                    ? prev
                    : [...prev, excerpt],
            );
            requestAnimationFrame(() => textareaRef.current?.focus());
        },
        attachPlaybook: (playbook) => {
            setSelectedPlaybook(playbook);
            requestAnimationFrame(() => textareaRef.current?.focus());
        },
        startWorkflow: (workflow, prompt) => {
            setSelectedWorkflow(workflow);
            if (prompt !== undefined) setValue(prompt);
            requestAnimationFrame(() => textareaRef.current?.focus());
        },
        startWorkflowDocumentSelection: (workflow, prompt, options) => {
            setSelectedWorkflow(workflow);
            setDocSelectorInitialTab(options?.initialDocumentTab ?? "files");
            if (prompt !== undefined) {
                setValue(prompt);
                requestAnimationFrame(() => {
                    if (!textareaRef.current) return;
                    textareaRef.current.style.height = "auto";
                    textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
                });
            }
            setDocSelectorOpen(true);
        },
    }));

    useEffect(() => {
        if (!enableGlobalFileDrop || !composerOpen) return;
        const hasFiles = (dataTransfer: DataTransfer | null) =>
            !!dataTransfer && Array.from(dataTransfer.types).includes("Files");

        const handleDragEnter = (event: DragEvent) => {
            if (!hasFiles(event.dataTransfer)) return;
            event.preventDefault();
            dragDepthRef.current += 1;
            setIsDraggingFiles(true);
        };
        const handleDragOver = (event: DragEvent) => {
            if (!hasFiles(event.dataTransfer)) return;
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
        };
        const handleDragLeave = (event: DragEvent) => {
            if (!hasFiles(event.dataTransfer)) return;
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) setIsDraggingFiles(false);
        };
        const handleDrop = (event: DragEvent) => {
            if (!hasFiles(event.dataTransfer)) return;
            event.preventDefault();
            event.stopPropagation();
            dragDepthRef.current = 0;
            setIsDraggingFiles(false);
            void handleDroppedFiles(
                Array.from(event.dataTransfer?.files ?? []),
            );
        };

        window.addEventListener("dragenter", handleDragEnter);
        window.addEventListener("dragover", handleDragOver);
        window.addEventListener("dragleave", handleDragLeave);
        window.addEventListener("drop", handleDrop);
        return () => {
            window.removeEventListener("dragenter", handleDragEnter);
            window.removeEventListener("dragover", handleDragOver);
            window.removeEventListener("dragleave", handleDragLeave);
            window.removeEventListener("drop", handleDrop);
        };
    }, [composerOpen, enableGlobalFileDrop, handleDroppedFiles]);

    const updateInput = (el: HTMLTextAreaElement) => {
        setValue(el.value);
        setActiveSlashIndex(0);
        setSlashMenuDismissed(false);
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight}px`;
    };

    const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
        const el = event.currentTarget;
        if (!composerOpen || event.clipboardData.files.length > 0) return;
        // Preserve spacing when inserting into an existing sentence or code.
        const replacesMessage = !el.value.trim()
            || (el.selectionStart === 0 && el.selectionEnd === el.value.length);
        if (!replacesMessage) return;
        const pasted = event.clipboardData.getData("text/plain");
        const trimmed = pasted.trim();
        if (!pasted || pasted === trimmed) return;
        event.preventDefault();
        el.setRangeText(trimmed, 0, el.value.length, "end");
        updateInput(el);
    };

    const hasAnnotatedExcerpt = excerpts.some((excerpt) => excerpt.note);

    const submitMessage = (
        typed: string,
        workflow: { id: string; title: string } | null,
        mode?: TrainingTurnMode,
    ) => {
        // A round asked for before the position goes out in its mode once the
        // position is given.
        const turnMode =
            mode ?? stanceMode ?? (armedRound || roundAnswers ? ("counterpart" as const) : undefined);
        // Closing a round needs no question of its own, and no stance of its own.
        const owesStance = needsAttempt && turnMode !== "counterpart_close";
        const query =
            !typed && turnMode === "counterpart_close"
                ? trainingText.closeMessage
                : typed;
        // An annotated excerpt already says what is being asked about it.
        if (isLoading) return;
        if (!query && !hasAnnotatedExcerpt) {
            if (turnMode) setModeErrorAt(typed);
            else if (owesStance && attempt.trim()) setQuestionMissingAt(typed);
            return;
        }
        if (!model) {
            // The picker opens with the reason; what was typed stays.
            if (!chatSettingsLoading) setModelChoiceRequest({});
            return;
        }
        if (
            apiKeys &&
            !isModelAvailable(model, apiKeys, configuredModelIds)
        ) {
            setApiKeyModalProvider(getModelProvider(model));
            return;
        }
        // «Mientras LiTT trabaja»: the question goes now and the position is
        // given in the card while LiTT works. Not for a mode (a hint or a
        // round builds on a position already written) and not for a position
        // the person chose to state (it goes with the question).
        const sendFirst = stanceLater && owesStance && !attemptSkipped && !turnMode;
        if (owesStance && !sendFirst) {
            // The send is held until the position is given. The first send
            // opens the card; after that, what the position still lacks is said.
            if (!stanceOpen) {
                setStanceMode(turnMode ?? null);
                setStanceOpen(true);
                focusTrainingAttempt(`${trainingAttemptId}-field`);
                return;
            }
            if (!isTrainingAttemptReady(attempt)) {
                setHoldKind("reveal");
                return;
            }
            if (needsConfidence && confidence === null) {
                setHoldKind("reveal");
                return;
            }
        }
        const rated = needsConfidence && owesStance && !sendFirst;
        setValue("");
        draftStore?.delete(draftKey);
        if (textareaRef.current) {
            textareaRef.current.style.height = "auto";
            // Close the on-screen keyboard, so the answer arriving under it
            // can be seen. A physical keyboard keeps the focus.
            if (softKeyboard) textareaRef.current.blur();
        }

        const files = attachedDocs.map((d) => ({
            filename: d.filename,
            document_id: d.id,
            ...(d.current_version_id
                ? { version_id: d.current_version_id }
                : {}),
            ...(d.active_version_number != null
                ? { version_number: d.active_version_number }
                : {}),
        }));
        setAttachedDocs([]);
        setKindChoice(null);
        setVoluntaryAttempt(false);
        setSelectedWorkflow(null);
        setSelectedPlaybook(null);
        setExcerpts([]);
        setModeErrorAt(null);
        setArmedRound(false);
        setHoldKind(null);
        // A turn starts the next position afresh (a hint is no turn: it never gets here).
        resetGivenHints();
        setAttempt("");
        setConfidence(null);
        setStanceOpen(false);
        setStanceMode(null);

        onSubmit?.({
            role: "user",
            content: serializeExcerpts(excerpts, query),
            files: files.length > 0 ? files : undefined,
            workflow: workflow ?? undefined,
            playbook: selectedPlaybook ?? undefined,
            model: hintChat?.model || model,
            ...(offerCredentialChoice && !routeFixedNow && credential.value
                ? { credential_ref: credential.value }
                : {}),
            // The chat a hint started: the question goes into it, so the hints already given stay on its ladder.
            ...(hintChat && !chatId ? { chat_id: hintChat.chatId } : {}),
            reasoning: reasoningLevel,
            ...(owesStance && !sendFirst ? { attempt: attempt.trim() } : {}),
            ...(sendFirst ? { attempt_later: true } : {}),
            ...(rated && confidence !== null ? { confidence } : {}),
            ...(turnMode ? { training_mode: turnMode } : {}),
            // In a marked matter the server's default is review: the pupil's switch to a judgment question is said out loud.
            ...(verification || reviewMarked ? { message_kind: messageKind } : {}),
        });
    };

    const selectSlashWorkflow = (workflow: Workflow) => {
        if (!workflowSlashCommand(workflow)) return;
        setSelectedWorkflow({
            id: workflow.id,
            title: workflow.metadata.title,
        });
        setValue((current) => withoutSlashCommand(current));
        setSlashMenuDismissed(true);
        if (textareaRef.current) {
            textareaRef.current.style.height = "auto";
            textareaRef.current.focus();
        }
    };

    const handleSubmit = () => {
        const query = value.trim();
        if (!composerOpen || slashCommandsLoading) return;
        const slashWorkflow = slashQuery
            ? exactSlashWorkflow(slashWorkflows ?? [], slashQuery)
            : undefined;
        if (slashWorkflow) {
            selectSlashWorkflow(slashWorkflow);
            return;
        }
        submitMessage(query, selectedWorkflow);
    };

    // «Pedir una pista» and the round with the counterparty's lawyer send the
    // turn in that mode; the server picks the rung and checks it again.
    const handleMode = (mode: TrainingTurnMode) => {
        if (!composerOpen || slashCommandsLoading) return;
        // The offer of the round, clicked with nothing written: it opens the
        // composer for the answer, with a neutral line. Nothing was refused.
        if (mode === "counterpart" && !value.trim() && !hasAnnotatedExcerpt) {
            setArmedRound(true);
            textareaRef.current?.focus();
            return;
        }
        submitMessage(value.trim(), selectedWorkflow, mode);
    };

    const handleActionClick = () => {
        if (isLoading) {
            onCancel();
        } else {
            handleSubmit();
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (slashMenuOpen && matchingWorkflows.length > 0) {
            if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveSlashIndex(
                    (resolvedSlashIndex + 1) % matchingWorkflows.length,
                );
                return;
            }
            if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveSlashIndex(
                    (resolvedSlashIndex - 1 + matchingWorkflows.length) %
                        matchingWorkflows.length,
                );
                return;
            }
            if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                selectSlashWorkflow(matchingWorkflows[resolvedSlashIndex]);
                return;
            }
        }
        if (slashMenuOpen && e.key === "Escape") {
            e.preventDefault();
            setSlashMenuDismissed(true);
            return;
        }
        // On a touch screen with only its on-screen keyboard, Enter is a line
        // break (the arrow sends): that keyboard has no Shift+Enter. With a
        // physical keyboard, or on a desktop, Enter sends and Shift+Enter breaks.
        if (e.key === "Enter" && !e.shiftKey && !softKeyboard) {
            e.preventDefault();
            handleSubmit();
        }
    };

    return (
        <>
            <div className="relative w-full">
                {slashMenuOpen && (
                    <WorkflowSlashMenu
                        workflows={matchingWorkflows}
                        activeIndex={resolvedSlashIndex}
                        onSelect={selectSlashWorkflow}
                    />
                )}
                {roundOffered ? (
                    <TrainingModesUI
                        id={`${trainingModesId}-offer`}
                        className="px-4 pb-1"
                        compact
                        state={{ ...trainingTurn, modes: ["counterpart"] }}
                        text={trainingText.modes}
                        onPick={handleMode}
                        disabled={!composerOpen || isLoading}
                        error={
                            armedRound
                                ? trainingText.modes.counterpartArmed
                                : modeError && !stanceOpen
                                  ? trainingText.needsQuestion
                                  : null
                        }
                    />
                ) : null}
                {roundOffered && armedRound ? (
                    <button
                        type="button"
                        onClick={() => setArmedRound(false)}
                        className="mx-4 mb-1 min-h-8 rounded-md text-left text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50"
                    >
                        {trainingText.modes.counterpartArmedCancel}
                    </button>
                ) : null}
                <div
                    className={cn(
                        COMPOSER_SURFACE_WEB_RADIUS_CLASS,
                        COMPOSER_SURFACE_CLASS,
                    )}
                >
                    {/* What is switched on (workflow, playbook), then what is
                        attached (documents, uploads, quoted passages). */}
                    {reviewMarked ? (
                        <p data-testid="training-review-marked" className="mx-4 mt-4 text-xs text-muted-foreground">
                            {trainingText.kindLine.markedLine}
                        </p>
                    ) : null}
                    {showKindLine ? (
                        <TrainingKindLineUI
                            marked={reviewMarked}
                            className={reviewMarked ? "mx-4 mt-2" : "mx-4 mt-4"}
                            kind={messageKind}
                            signals={kindProposal.signals}
                            message={value}
                            text={trainingText.kindLine}
                            onSwitch={setKindChoice}
                            alternative={tabularKinds ? (mayConsult ? "consultation" : null) : mayConsult ? "verification" : null}
                            lookup={!tabularKinds}
                            direct={
                                directLine
                                    ? {
                                          optIn: trainingText.levelLine.optIn,
                                          onOptIn: () => {
                                              setVoluntaryAttempt(true);
                                              openStance();
                                              focusTrainingAttempt(`${trainingAttemptId}-field`);
                                          },
                                      }
                                    : null
                            }
                            disabled={!composerOpen}
                        />
                    ) : null}

                    <ComposerChipsUI
                        announce
                        className="px-2.5 pt-2.5"
                        workflow={
                            selectedWorkflow
                                ? {
                                      title: selectedWorkflow.title,
                                      onOpen: () => {
                                          setWorkflowModalInitialId(
                                              selectedWorkflow.id,
                                          );
                                          setWorkflowModalOpen(true);
                                      },
                                      onDeactivate: () =>
                                          setSelectedWorkflow(null),
                                  }
                                : null
                        }
                        playbook={
                            selectedPlaybook
                                ? {
                                      title: selectedPlaybook.title,
                                      onOpen: () => {
                                          setPlaybookModalInitialId(
                                              selectedPlaybook.id,
                                          );
                                          setPlaybookModalOpen(true);
                                      },
                                      onDeactivate: () =>
                                          setSelectedPlaybook(null),
                                  }
                                : null
                        }
                        attached={[
                            ...attachedDocs.map((doc) => ({
                                key: `doc-${doc.id}`,
                                node: (
                                    <DocumentPill
                                        filename={doc.filename}
                                        fileType={doc.file_type}
                                        onOpen={
                                            onDocumentClick
                                                ? () => onDocumentClick(doc)
                                                : undefined
                                        }
                                        onRemove={() =>
                                            setAttachedDocs((prev) =>
                                                prev.filter(
                                                    (d) => d.id !== doc.id,
                                                ),
                                            )
                                        }
                                    />
                                ),
                            })),
                            // Still uploading: in the same list as the
                            // attached documents, side by side.
                            ...uploadingFiles.map((upload) => ({
                                key: `upload-${upload.clientId}`,
                                node: (
                                    <DocumentPill
                                        filename={upload.filename}
                                        status={t(
                                            "assistant.chatInput.uploading",
                                        )}
                                        loading
                                    />
                                ),
                            })),
                            ...excerpts.map((excerpt, index) => ({
                                key: `excerpt-${index}-${excerpt.text}`,
                                node: (
                                    <ExcerptPillUI
                                        excerpt={excerpt}
                                        onOpen={() => setOpenExcerpt(excerpt)}
                                        onRemove={() =>
                                            setExcerpts((prev) =>
                                                prev.filter(
                                                    (_, i) => i !== index,
                                                ),
                                            )
                                        }
                                    />
                                ),
                            })),
                        ]}
                    />

                    {showLevelLine ? (
                        <TrainingLevelLineUI
                            className="mx-4 mt-4"
                            text={trainingText.levelLine}
                            disabled={!composerOpen}
                            onOptIn={() => {
                                setVoluntaryAttempt(true);
                                openStance();
                                focusTrainingAttempt(`${trainingAttemptId}-field`);
                            }}
                        />
                    ) : null}

                    {stanceHold && switchedFor === stanceHold.messageId ? (
                        <p role="status" className="mx-4 mt-4 text-sm text-foreground">
                            {trainingText.bet.switchedToReview}
                        </p>
                    ) : stanceHold ? (
                        <>
                            <TrainingBetCardUI
                                id={trainingAttemptId}
                                className={TRAINING_CARD_CLASS}
                                revealOnOpen
                                workflowRun={stanceWorkflowRun}
                                attempt={attempt}
                                onAttemptChange={(next) => {
                                    setAttempt(next);
                                    setHoldKind(null);
                                    setStanceFailed(false);
                                }}
                                confidence={confidence}
                                onConfidenceChange={(level) => {
                                    setConfidence(level);
                                    setHoldKind(null);
                                    setStanceFailed(false);
                                }}
                                needsConfidence
                                working={stanceSaved ? "saved" : stanceHold.state}
                                showHold={holdKind !== null}
                                holdKind={holdKind ?? "reveal"}
                                hint={heldHint}
                                disabled={stanceSaving}
                                notReview={
                                    trainingTurn.verificationAllowed === true
                                        ? { onSwitch: () => void markReviewTask(), busy: switching, failed: switchFailed }
                                        : null
                                }
                                onReveal={() => void giveStance()}
                                text={trainingText.bet}
                            />
                            {stanceFailed ? (
                                <p
                                    role="alert"
                                    className="mx-4 mt-2 text-xs text-foreground"
                                >
                                    {trainingText.bet.saveFailed}
                                </p>
                            ) : null}
                        </>
                    ) : needsAttempt && stanceOpen ? (
                        <>
                            <TrainingBetCardUI
                                id={trainingAttemptId}
                                className={TRAINING_CARD_CLASS}
                                revealOnOpen
                                attempt={attempt}
                                onAttemptChange={(next) => {
                                    setAttempt(next);
                                    setHoldKind(null);
                                }}
                                confidence={confidence}
                                onConfidenceChange={(level) => {
                                    setConfidence(level);
                                    setHoldKind(null);
                                }}
                                needsConfidence={needsConfidence}
                                voluntary={voluntaryAttempt && attemptSkipped}
                                round={stanceMode === "counterpart"}
                                hint={
                                    hintOpen || trainingTurn.modes.length > 0 || givenHints.length > 0
                                        ? {
                                              level:
                                                  trainingTurn.level === 2
                                                      ? 2
                                                      : 1,
                                              next: nextRung,
                                              // The hint stays in the card, with or without a chat yet: it is never a turn.
                                              onAsk: () => {
                                                  if (!value.trim()) return setModeErrorAt(value);
                                                  void askCardHint(value);
                                              },
                                              given: givenHints,
                                              busy: hintBusy,
                                              failed: hintFailed,
                                              renderText: renderHintText,
                                          }
                                        : null
                                }
                                showHold={holdKind !== null}
                                holdKind={holdKind ?? undefined}
                                disabled={!composerOpen || isLoading}
                                onReveal={handleSubmit}
                                onBack={() => {
                                    setStanceOpen(false);
                                    setStanceMode(null);
                                    setHoldKind(null);
                                }}
                                text={trainingText.bet}
                            />
                            {modeError ? (
                                <p
                                    role="status"
                                    className="mx-4 mt-2 text-xs text-foreground"
                                >
                                    {trainingText.needsQuestion}
                                </p>
                            ) : null}
                        </>
                    ) : null}
                    {/* An open round keeps its controls whether or not this turn owes a
                        position: at level 2 none is owed after the chat's first. */}
                    {trainingTurn.attemptRequired && !verification && roundOpen ? (
                        <TrainingModesUI
                            id={trainingModesId}
                            className="px-4 pt-3"
                            state={trainingTurn}
                            text={trainingText.modes}
                            onPick={handleMode}
                            disabled={!composerOpen || isLoading}
                            error={modeError && !stanceOpen ? trainingText.needsQuestion : null}
                        />
                    ) : null}
                    {needsAttempt ? null : trainingTurn.urgencyPassExpiresAt ? (
                        <TrainingUrgencyPassLineUI
                            className="px-4 pt-4"
                            text={trainingText.urgencyPass(
                                trainingTurn.urgencyPassExpiresAt,
                            )}
                        />
                    ) : null}

                    {/* Input */}
                    <div className="px-3.5 pt-3.5">
                        <textarea
                            ref={textareaRef}
                            rows={1}
                            disabled={!composerOpen}
                            // While LiTT holds the answer for the position, the card is the
                            // one place to act: the composer reads, and says why.
                            readOnly={stanceHold !== null}
                            placeholder={
                                stanceHold
                                    ? trainingText.bet.composerHeld
                                    : roundAnswers
                                      ? trainingText.modes.roundPlaceholder
                                      : placeholderFor({
                                            canSend,
                                            chatLoading,
                                            isLoading,
                                            t,
                                        })
                            }
                            value={value}
                            onChange={(event) => {
                                updateInput(event.target);
                            }}
                            onPaste={handlePaste}
                            onKeyDown={handleKeyDown}
                            enterKeyHint={softKeyboard ? "enter" : "send"}
                            role="combobox"
                            aria-autocomplete="list"
                            aria-controls={
                                slashMenuOpen
                                    ? WORKFLOW_SLASH_MENU_ID
                                    : undefined
                            }
                            aria-expanded={slashMenuOpen}
                            aria-activedescendant={
                                slashMenuOpen && matchingWorkflows.length > 0
                                    ? `${WORKFLOW_SLASH_MENU_ID}-${resolvedSlashIndex}`
                                    : undefined
                            }
                            className="w-full resize-none overflow-x-hidden overflow-y-auto border-0 text-base p-0 bg-transparent outline-none placeholder:text-gray-400 leading-6 max-h-48"
                        />
                        {questionMissing ? (
                            <p role="alert" className="mt-1 text-sm text-foreground">
                                {trainingText.questionRequired}
                            </p>
                        ) : null}
                    </div>

                    {/* Controls */}
                    <div
                        ref={controlsRef}
                        className="flex items-center justify-between p-2"
                    >
                        <div className="flex items-center gap-1">
                            {!hideAddDocButton && composerOpen && (
                                <AddDocButton
                                    onLocalFiles={() => localFileInputRef.current?.click()}
                                    onBrowseAll={() => {
                                        setDocSelectorInitialTab("files");
                                        setDocSelectorOpen(true);
                                    }}
                                    onWorkflows={
                                        hideWorkflowButton
                                            ? undefined
                                            : () => {
                                                  setWorkflowModalInitialId(
                                                      undefined,
                                                  );
                                                  setWorkflowModalOpen(true);
                                              }
                                    }
                                    onPlaybooks={
                                        hideWorkflowButton
                                            ? undefined
                                            : () => {
                                                  setPlaybookModalInitialId(
                                                      undefined,
                                                  );
                                                  setPlaybookModalOpen(true);
                                              }
                                    }
                                />
                            )}
                        </div>

                        <div className="flex items-center gap-1">
                            {!chatSettingsLoading && (
                                <ModelToggle
                                    value={model}
                                    onChange={handleModelChange}
                                    apiKeys={apiKeys}
                                    apiKeysLoading={
                                        profileLoading && !profile
                                    }
                                    routerSelections={savedRouterSelections}
                                    compact={compactControls}
                                    compactShowsName
                                    triggerClassName={TOUCH_TARGET_CLASS}
                                    onNoModelsClick={setNoModelsWarning}
                                    reasoningLevel={reasoningLevel}
                                    onReasoningChange={handleReasoningChange}
                                    working={isLoading}
                                    locked={routeFixedNow}
                                    askForChoice
                                    previousModelId={previousModelId}
                                    choiceRequest={modelChoiceRequest}
                                    onChoiceHandled={() =>
                                        setModelChoiceRequest(null)
                                    }
                                />
                            )}
                            {!chatSettingsLoading && offerCredentialChoice && !routeFixedNow && composerOpen && model !== "" && (
                                <ChatCredentialPicker
                                    options={credential.options}
                                    value={credential.value}
                                    onChange={credential.setValue}
                                    compact={compactControls}
                                />
                            )}
                            <button
                                type="button"
                                aria-label={
                                    isLoading ? t("assistant.chatInput.stopResponse") : t("assistant.chatInput.sendMessage")
                                }
                                className={cn(
                                    COMPOSER_SEND_BUTTON_CLASS,
                                    // 40 px with the finger, in a 44 px zone.
                                    TOUCH_TARGET_CLASS,
                                    "h-7.5 w-7.5 rounded-[9px] pointer-coarse:h-10 pointer-coarse:w-10 pointer-coarse:rounded-[12px]",
                                )}
                                onClick={handleActionClick}
                                disabled={
                                    !isLoading &&
                                    (!composerOpen ||
                                        (!value.trim() &&
                                            !hasAnnotatedExcerpt) ||
                                        slashCommandsLoading)
                                }
                                // Something to send but no model: it looks
                                // off yet still answers, by opening the picker.
                                aria-disabled={
                                    !isLoading &&
                                    model === "" &&
                                    !chatSettingsLoading
                                        ? true
                                        : undefined
                                }
                            >
                                <SendArrowUI stop={isLoading} />
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            <input
                ref={localFileInputRef}
                type="file"
                accept={SUPPORTED_DOCUMENT_ACCEPT}
                multiple
                hidden
                aria-label={t("assistant.chatInput.uploadDocuments")}
                disabled={!composerOpen}
                onChange={(event) => {
                    const files = Array.from(event.currentTarget.files ?? []);
                    event.currentTarget.value = "";
                    if (files.length) void handleDroppedFiles(files);
                }}
            />
            <ExcerptModalUI
                excerpt={openExcerpt}
                onClose={() => setOpenExcerpt(null)}
            />
            <AddDocumentsModal
                open={docSelectorOpen}
                keepMounted
                onClose={() => setDocSelectorOpen(false)}
                onSelect={handleAddDocsFromSelector}
                initialSelectedDocuments={attachedDocs}
                externalUploadedDocuments={droppedDocuments}
                initialTab={docSelectorInitialTab}
                projectId={dropUploadsToProject ? projectId : undefined}
                uploadStateId={`assistant-chat:${projectId ?? "standalone"}`}
                breadcrumb={
                    selectedWorkflow
                        ? [t("assistant.chatInput.assistant"), selectedWorkflow.title, t("assistant.chatInput.addDocuments")]
                        : [t("assistant.chatInput.assistant"), t("assistant.chatInput.addDocuments")]
                }
            />
            <AssistantWorkflowModal
                open={workflowModalOpen}
                onClose={() => setWorkflowModalOpen(false)}
                onSelect={(wf) => {
                    setSelectedWorkflow({
                        id: wf.id,
                        title: wf.metadata.title,
                    });
                    setWorkflowModalOpen(false);
                }}
                projectName={projectName}
                projectCmNumber={projectCmNumber}
                initialWorkflowId={workflowModalInitialId}
            />
            <PlaybookPickerModal
                open={playbookModalOpen}
                onClose={() => setPlaybookModalOpen(false)}
                onSelect={(playbook) =>
                    setSelectedPlaybook({
                        id: playbook.id,
                        title: playbook.name || t("assistant.chatInput.untitledPlaybook"),
                    })
                }
                breadcrumbs={
                    projectName
                        ? [t("assistant.chatInput.projects"), projectName, t("assistant.chatInput.assistant"), t("assistant.chatInput.addPlaybook")]
                        : [t("assistant.chatInput.assistant"), t("assistant.chatInput.addPlaybook")]
                }
                initialPlaybookId={playbookModalInitialId}
            />
            <ApiKeyMissingPopup
                open={apiKeyModalProvider !== null}
                onClose={() => setApiKeyModalProvider(null)}
            />
            <NoModelsWarningPopup
                reason={noModelsWarning}
                onClose={() => setNoModelsWarning(null)}
            />
            <UploadOverlay
                open={isDraggingFiles}
                warning={uploadWarning}
                onWarningClose={() => setUploadWarning(null)}
            />
        </>
    );
}

const ChatInputForChat = forwardRef<ChatInputHandle, Props>(ChatInputForChatImpl);

/**
 * Chat composer whose draft and asynchronous uploads belong to one chat key.
 * Changing the key remounts the stateful implementation; its layout cleanup
 * invalidates callbacks before the replacement composer can be displayed.
 */
export const ChatInput = forwardRef<ChatInputHandle, Props>(function ChatInput(
    props,
    ref,
) {
    const identity = useWorkspaceIdentity();
    return (
        <ChatInputForChat
            key={`${identity}:${props.chatKey ?? "new-chat"}`}
            {...props}
            ref={ref}
        />
    );
});
