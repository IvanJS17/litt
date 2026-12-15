import { clientTranslator } from "@mike/client";
import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { X } from "lucide-react";
import {
  AttachmentChipUI,
  ComposerChipsUI,
  ExcerptModalUI,
  ExcerptPillUI,
  slashCommandQueryFromValue,
  withoutSlashCommand,
  skillSlashCommandFromTitle,
} from "@mike/ui";
import {
  serializeExcerpts,
  type MessageExcerpt,
  NO_MODELS_MESSAGES,
  isOrganizationNoModelsReason,
  routerSelectionsFromLists,
  type NoModelsOrganization,
  routerSelections as routerSelectionsFromProfile,
  type RouterSelections,
  proposeMessageKind,
  type TrainingMessageKind,
} from "@mike/client";
import { Markdown } from "../../../shared/chat/Markdown";
import { SkillModal } from "../skills/SkillModal";
import { PlaybookModal, playbookTitle } from "../playbooks/PlaybookModal";
import { ChatInput as ChatInputShell } from "../../../shared/chat/ChatInput";
import type {
  TrainingConfidenceLevel,
  TrainingTurnMode,
} from "@mike/contracts";
import {
  isTrainingAttemptReady,
  focusTrainingAttempt,
  useTrainingStageStale,
  useTrainingCardHints,
  useTrainingStanceDraft,
  TrainingBetCardUI,
  TrainingModesUI,
  TrainingKindLineUI,
  TrainingLevelLineUI,
  type TrainingModesState,
} from "@mike/ui";
import { useTrainingText } from "../../i18n/useTrainingText";
import { askTrainingHint, getTrainingCardHints, getWordTrainingTurn } from "../../api/client";
import {
  getWorkspaceKeys,
  failedUploadMessage,
  getUserProfile,
  listSkills,
  uploadStandaloneDocuments,
  UploadBatchError,
  type ApiKeyStatus,
  type UploadOutcome,
  type UploadProgress,
} from "../../api/mikeApi";
import { useSelectedModel } from "../../hooks/useSelectedModel";
import type { Document, Skill } from "../../types";
import {
  partitionSupportedDocumentFiles,
  SUPPORTED_DOCUMENT_ACCEPT,
  unsupportedDocumentWarningMessage,
} from "../../lib/documentUpload";
import { EditApplyModeMenu } from "./EditApplyModeMenu";
import type { WordEditApplyMode } from "../../lib/wordChatSettings";
import { AddDocumentsModal } from "../documents/AddDocumentsModal";
import { FileTypeIcon } from "../documents/DirectoryIcons";
import { DocumentSourceMenu } from "../documents/DocumentSourceMenu";
import { ModelToggle } from "./ModelToggle";
import { openApiKeysPage } from "../shell/ApiKeyBanner";
import type {
  PlaybookAttachment,
  SkillAttachment,
  ReasoningLevel,
  WordChatSubmission,
  WordChatSubmitOptions,
} from "../../lib/wordChatTypes";
import {
  isModelAvailable,
  noModelsReason,
  unavailableModelMessage,
} from "../../lib/modelCatalog";
import { reportFault, notifyError } from "../../lib/notify";
import { loadWithRetry } from "../../lib/composerPreflight";
import {
  WORD_SKILL_SLASH_MENU_ID,
  SkillSlashMenu,
} from "./SkillSlashMenu";
import { useLocale, useTranslations } from "use-intl";

/** The approach field of the training composer. */
const TRAINING_ATTEMPT_ID = "word-training-attempt";

const selectModelMessage = (): string => clientTranslator()("word.selectModelBeforeSending");

/**
 * Whether the apply-mode toggle's word ("Review", "Revisar") no longer fits
 * between the left controls and the model button, measured on the composer's
 * action row. The room does not depend on the toggle's own width (the model
 * button does not give way), so the answer cannot flicker; the word's width is
 * kept from the last time it was drawn.
 */
function applyModeWordDoesNotFit(
  composer: HTMLElement,
  wordWidth: { current: number },
): boolean {
  const row = composer.querySelector<HTMLElement>('[data-slot="composer-actions"]');
  const start = row?.querySelector<HTMLElement>('[data-slot="composer-actions-start"]');
  const end = row?.querySelector<HTMLElement>('[data-slot="composer-actions-end"]');
  const toggle = start?.querySelector<HTMLElement>('[data-testid="edit-apply-toggle"]');
  if (!row || !start || !end || !toggle) return false;
  if (toggle.dataset.iconOnly !== "true") wordWidth.current = toggle.offsetWidth;
  if (wordWidth.current === 0) return false;
  const rowStyle = getComputedStyle(row);
  const space =
    row.clientWidth -
    (parseFloat(rowStyle.paddingLeft) || 0) -
    (parseFloat(rowStyle.paddingRight) || 0) -
    end.offsetWidth -
    (parseFloat(rowStyle.columnGap) || 0);
  const children = Array.from(start.children) as HTMLElement[];
  const needed =
    children.reduce(
      (sum, child) =>
        sum + (child === toggle ? wordWidth.current : child.offsetWidth),
      0,
    ) +
    (parseFloat(getComputedStyle(start).columnGap) || 0) * (children.length - 1);
  return needed > space;
}

/** Where a model warning leads: the picker, or the web app's API keys. */
type ModelErrorAction = "choose-model" | "api-keys";

interface ModelError {
  message: string;
  action?: ModelErrorAction;
}

/**
 * The picker has no model to offer. The user's own keys are fixed in Bring
 * Your Own Keys, so the warning links there; an organization's providers are
 * only an admin's to fix, so that warning says whom to ask and links nowhere,
 * as on the web.
 */
function noModelsError(
  status: ApiKeyStatus | null,
  selections: RouterSelections | null,
  personalMessage?: string,
  organization?: NoModelsOrganization | null,
): ModelError {
  const reason = noModelsReason(status, selections ?? {}, organization);
  if (isOrganizationNoModelsReason(reason)) {
    return { message: NO_MODELS_MESSAGES[reason] };
  }
  return {
    message: personalMessage ?? NO_MODELS_MESSAGES[reason],
    action: "api-keys",
  };
}
import { useAddinWorkspace } from "../../lib/addinWorkspace";

export interface ChatInputHandle {
  setDraft: (prompt: string) => void;
  requestDocuments: () => void;
  /** Quotes a passage of an assistant response above the next message. */
  addExcerpt: (excerpt: MessageExcerpt) => void;
}

interface ChatInputProps {
  sessionKey: number;
  chatModel?: string | null;
  lastSelectedModel?: string | null;
  chatReasoningLevel?: ReasoningLevel | null;
  lastSelectedReasoningLevel: ReasoningLevel;
  onModelSelected: (model: string) => Promise<void>;
  onReasoningSelected: (level: ReasoningLevel) => Promise<void>;
  isResponseLoading: boolean;
  requestError: string | null;
  selectedSkill: SkillAttachment | null;
  onSelectedSkillChange: (skill: SkillAttachment | null) => void;
  onSubmit: (
    submission: WordChatSubmission,
    options?: WordChatSubmitOptions,
  ) => Promise<void>;
  onCancel: () => void;
  onDismissRequestError: () => void;
  onTurnReady: () => void;
  containerRef: React.Ref<HTMLDivElement>;
  editApplyMode: WordEditApplyMode;
  onEditApplyModeChange: (mode: WordEditApplyMode) => void;
  /**
   * LiTT training: the chat the next turn continues, whose notes the hint
   * ladder is counted from. Null for a new chat and for a chat kept on this
   * device only: the server keeps no notes of it and offers no hint there.
   */
  trainingChatId?: string | null;
  /** LiTT training: the open document, where the server starts the chat a first-question hint is counted on. */
  wordDocumentId?: string;
  /** LiTT training: false where the server cannot count rungs (device-only chats). */
  trainingModesAllowed?: boolean;
  /**
   * LiTT training: a chat kept on this device already holds an earlier user
   * turn. The server cannot count it (no notes), so at level 2 the pane lowers
   * the approach owed from its own transcript.
   */
  trainingEarlierTurn?: boolean;
}

export const ChatInput = forwardRef<ChatInputHandle, ChatInputProps>(
  function ChatInput(
    {
      sessionKey,
      chatModel,
      lastSelectedModel,
      chatReasoningLevel,
      lastSelectedReasoningLevel,
      onModelSelected,
      onReasoningSelected,
      isResponseLoading,
      requestError,
      selectedSkill,
      onSelectedSkillChange,
      onSubmit,
      onCancel,
      onDismissRequestError,
      onTurnReady,
      containerRef,
      editApplyMode,
      onEditApplyModeChange,
      trainingChatId = null,
      trainingModesAllowed = false,
      wordDocumentId,
      trainingEarlierTurn = false,
    },
    ref,
  ): React.ReactElement {
    const t = useTranslations();
    const { workspaceId } = useAddinWorkspace();
    const [input, setInput] = useState("");
    const [attachedDocuments, setAttachedDocuments] = useState<Document[]>([]);
    const [excerpts, setExcerpts] = useState<MessageExcerpt[]>([]);
    const [openExcerpt, setOpenExcerpt] = useState<MessageExcerpt | null>(null);
    // An annotated excerpt already says what is being asked about it.
    const hasAnnotatedExcerpt = excerpts.some((excerpt) => excerpt.note);
    const [documentsModalOpen, setDocumentsModalOpen] = useState(false);
    const [skillModalOpen, setSkillModalOpen] = useState(false);
    // A playbook picked to run on the next message, as the web composer
    // keeps it: local to the composer, cleared once the message is accepted.
    const [selectedPlaybook, setSelectedPlaybook] =
      useState<PlaybookAttachment | null>(null);
    const [playbookModalOpen, setPlaybookModalOpen] = useState(false);
    const [playbookModalInitialId, setPlaybookModalInitialId] = useState<
      string | undefined
    >(undefined);
    const [uploadingLocalFiles, setUploadingLocalFiles] = useState(false);
    const [documentUploadError, setDocumentUploadError] = useState<
      string | null
    >(null);
    const [keyStatus, setKeyStatus] = useState<ApiKeyStatus | null>(null);
    // The firm the keys were read for (null in Personal): the empty-picker
    // warning names who can fix it from this, not from the profile.
    const [keyOrganization, setKeyOrganization] =
      useState<NoModelsOrganization | null>(null);
    const [keyStatusLoading, setKeyStatusLoading] = useState(true);
    // Null until the profile loads: stored router selections cannot be
    // checked against saved Model Selections before then.
    const [routerSelections, setRouterSelections] =
      useState<RouterSelections | null>(null);
    const [preflightAttempt, setPreflightAttempt] = useState(0);
    const [profileLastSelectedModel, setProfileLastSelectedModel] = useState<
      string | null
    >(null);
    const [profileLoaded, setProfileLoaded] = useState(false);
    const [model, setModel, modelSettingsResolved] = useSelectedModel({
      sessionKey,
      chatModel,
      lastSelectedModel: lastSelectedModel ?? profileLastSelectedModel,
      routerSelections: profileLoaded ? routerSelections : null,
      apiKeyStatus: keyStatus,
    });
    const [modelError, setModelError] = useState<ModelError | null>(null);
    // The "Select a model" warning opens the picker when it has models, or
    // points to Bring Your Own Keys in the web app when it has none.
    const [modelPickerOpen, setModelPickerOpen] = useState(false);
    // Set when the picker was opened by trying to send with no model: the
    // menu then says why. The text typed stays.
    const [modelPickerReason, setModelPickerReason] = useState<"send" | null>(
      null,
    );
    const [hasModels, setHasModels] = useState<boolean | null>(null);
    // LiTT training ("Tu turno primero"): a pasante writes their own
    // approach before each turn. The server decides; this only shows it.
    const [stageOwesAttempt, setStageOwesAttempt] = useState(false);
    const [needsConfidence, setNeedsConfidence] = useState(false);
    const [verificationAllowed, setVerificationAllowed] = useState(false);
    const [trainingLevel, setTrainingLevel] = useState<1 | 2 | null>(null);
    const [criterionOwed, setCriterionOwed] = useState(true);
    const [trainingModes, setTrainingModes] = useState<{
      chatId: string | null;
      state: TrainingModesState;
    } | null>(null);
    // A hint or a round asked for with no question written: the text the
    // composer held then. It is said until the person types.
    const [modeErrorAt, setModeErrorAt] = useState<string | null>(null);
    // The offer of the round clicked with nothing written: neutral guidance, and
    // plain Send then goes in the round (as on the web).
    const [armedRound, setArmedRound] = useState(false);
    // A plain send was refused for want of a question while an approach is
    // already written: said under the input until the person types.
    const [questionMissingAt, setQuestionMissingAt] = useState<string | null>(null);
    const trainingText = useTrainingText();
    const locale = useLocale();
    // A review task (verification) is sent with no position: «Tu turno
    // primero» does not open. LiTT proposes it from the text and the
    // documents (the open document counts as one) as they change; the
    // pasante can switch it with one button when the mentor has left them
    // the option. The server decides again on every turn.
    const [kindChoice, setKindChoice] = useState<TrainingMessageKind | null>(null);
    const kindComposerEmpty = input.trim() === "" && attachedDocuments.length === 0;
    // A switch belongs to the message being written: an emptied composer starts from the rule again.
    if (kindComposerEmpty && kindChoice !== null) setKindChoice(null);
    const kindProposal = useMemo(
      () =>
        proposeMessageKind({
          text: input,
          fileCount: attachedDocuments.length + 1,
          locale,
        }),
      [input, attachedDocuments.length, locale],
    );
    // Level 2: after the chat's first criterion approach the block does not
    // open and a line says why; «Fijar mi postura de todos modos» opens it
    // and the approach is then voluntary (validated and contrasted by the
    // server). A device-only chat is lowered from the pane's own transcript.
    const [voluntaryAttempt, setVoluntaryAttempt] = useState(false);
    const attemptSkipped =
      stageOwesAttempt &&
      trainingLevel === 2 &&
      (!criterionOwed || trainingEarlierTurn);
    const showLevelLine = attemptSkipped && !voluntaryAttempt;
    // One line at a time: the level-2 line (no position is owed) wins; the
    // kind line is shown only when it does not apply.
    const showKindLine =
      stageOwesAttempt && verificationAllowed && !kindComposerEmpty && !showLevelLine;
    const messageKind: TrainingMessageKind = showKindLine
      ? (kindChoice ?? kindProposal.kind)
      : "criterion";
    const verification = messageKind === "verification";
    const needsAttempt =
      stageOwesAttempt && !verification && (!attemptSkipped || voluntaryAttempt);
    const [attempt, setAttempt] = useState("");
    // «Tu postura»: the composer stays a normal composer. Sending a question
    // that owes a position holds the send and opens one card until the
    // position is given. A round asked for before it goes out in its mode
    // after; a refusal (a send or a hint) names what the position lacks.
    const [stanceOpen, setStanceOpen] = useState(false);
    const [stanceMode, setStanceMode] = useState<TrainingTurnMode | null>(null);
    const [holdKind, setHoldKind] = useState<"reveal" | "hint" | null>(null);
    const sentDraftRef = useRef<{
      input: string;
      attempt: string;
      attachedDocuments: Document[];
      excerpts: MessageExcerpt[];
      skill: SkillAttachment | null;
      playbook: PlaybookAttachment | null;
    } | null>(null);
    const [confidence, setConfidence] = useState<TrainingConfidenceLevel | null>(
      null,
    );
    // The position being written survives a reload of the pane (this tab, this
    // device); sending it empties the field, which forgets it.
    useTrainingStanceDraft({
      draftKey: trainingModesAllowed && trainingChatId ? `word:${trainingChatId}` : null,
      attempt,
      confidence,
      setAttempt,
      setConfidence,
    });
    // The stage is read when the pane opens and again whenever the server
    // refuses a turn for a missing approach or mark (an urgency pass ended,
    // the thermometer was switched on): what this composer showed is stale.
    const [stageGeneration, setStageGeneration] = useState(0);
    useTrainingStageStale(() => {
      setStageGeneration((value) => value + 1);
      setStanceOpen(true);
    });
    useEffect(() => {
      let cancelled = false;
      getWordTrainingTurn(
        trainingModesAllowed ? trainingChatId : null,
        trainingModesAllowed ? "cloud" : "local",
      ).then(
        (turn) => {
          if (cancelled) return;
          setStageOwesAttempt(turn.attemptRequired);
          setVerificationAllowed(turn.verificationAllowed);
          setTrainingLevel(turn.level ?? null);
          setCriterionOwed(turn.criterionAttemptOwed ?? true);
          setNeedsConfidence(turn.confidenceRequired);
          setTrainingModes({
            chatId: trainingChatId,
            state: {
              // With storage on this device the server cannot count rungs
              // (and refuses with training_mode_not_allowed): none is offered.
              modes: trainingModesAllowed ? turn.modes : [],
              nextHintLevel: turn.nextHintLevel,
              counterpartNextStep: turn.counterpartNextStep,
            },
          });
        },
        () => {},
      );
      return () => {
        cancelled = true;
      };
    }, [sessionKey, stageGeneration, trainingChatId, trainingModesAllowed]);
    // A turn that just ended may have been a hint or a round turn: the server
    // counts again from the notes it wrote.
    const wasLoadingRef = useRef(isResponseLoading);
    useEffect(() => {
      if (wasLoadingRef.current && !isResponseLoading) {
        setStageGeneration((value) => value + 1);
      }
      wasLoadingRef.current = isResponseLoading;
    }, [isResponseLoading]);
    // The modes are counted per chat: those of another chat wait for their own reading.
    // An open round (or a hint) keeps its controls whether or not this turn
    // owes a position: at level 2 none is owed after the chat's first.
    const modesState: TrainingModesState | null =
      stageOwesAttempt &&
      !verification &&
      trainingModes &&
      trainingModes.chatId === trainingChatId &&
      trainingModes.state.modes.length > 0
        ? trainingModes.state
        : null;
    // A hint is no turn mode: it is open when the server says the ladder has a rung
    // (a chat kept on this device has no notes to count: none is offered).
    const hintRung = stageOwesAttempt && !verification && trainingModesAllowed && trainingModes && trainingModes.chatId === trainingChatId
      ? trainingModes.state.nextHintLevel
      : null;
    // «Pistas sin turno», the web's path: a hint asked from inside the card is
    // no chat turn. It shows in the card, and the question and the position
    // stay. On the first question (no chat yet) the server starts the cloud
    // chat the rungs are counted in and the question is then sent into it,
    // exactly as on the web.
    const cardHints = useTrainingCardHints({
      chatId: trainingModesAllowed ? trainingChatId : null,
      attempt,
      send: (body) => askTrainingHint(body),
      // A reloaded pane: the hints this chat's card already gave come back.
      load: getTrainingCardHints,
      start:
        trainingModesAllowed && wordDocumentId && model
          ? { surface: "word", document_id: wordDocumentId, model }
          : null,
      stage: {
        open: hintRung !== null,
        next: hintRung,
      },
      onNeedsPosition: () => setHoldKind("hint"),
      onGiven: () => setHoldKind(null),
    });
    // A hint that started the chat pinned it to the model it was asked with.
    const hintChat = cardHints.startedChat;
    useEffect(() => {
      if (hintChat?.model) setModel(hintChat.model);
    }, [hintChat?.model, setModel]);
    // While a round is open and has a turn left, plain Send answers the
    // counterparty (the button says which turn).
    const roundAnswers =
      modesState !== null &&
      modesState.modes.includes("counterpart_close") &&
      modesState.modes.includes("counterpart") &&
      modesState.counterpartNextStep !== null;
    const [profileLastSelectedReasoningLevel, setProfileLastSelectedReasoningLevel] =
      useState<ReasoningLevel>(lastSelectedReasoningLevel);
    const [reasoningLevel, setReasoningLevel] = useState<ReasoningLevel>(
      chatReasoningLevel ?? lastSelectedReasoningLevel ?? "high",
    );
    const [slashSkills, setSlashSkills] = useState<Skill[] | null>(
      null,
    );
    const [activeSlashIndex, setActiveSlashIndex] = useState(0);
    const [slashMenuDismissed, setSlashMenuDismissed] = useState(false);
    const localFileInputRef = useRef<HTMLInputElement>(null);
    const composerRef = useRef<HTMLDivElement>(null);
    const [compactControls, setCompactControls] = useState(false);
    // The apply-mode toggle shows only its icon when its word does not fit
    // beside the model button. Measured, never a fixed width: the same pane
    // fits "Revisar" and not "Review".
    const [applyModeIconOnly, setApplyModeIconOnly] = useState(false);
    const applyModeWordWidthRef = useRef(0);
    // From 300 px of panel the model button names the model (short) and
    // draws the level's thumbnail, in place of the controls icon.
    const [roomForModelName, setRoomForModelName] = useState(false);
    const mountedRef = useRef(true);
    const uploadGenerationRef = useRef(0);
    const modelSelectionSaveRef = useRef<Promise<void>>(Promise.resolve());
    const reasoningManuallySelectedRef = useRef(false);
    const resolvedReasoningLevel = reasoningManuallySelectedRef.current
      ? reasoningLevel
      : (chatReasoningLevel ??
        lastSelectedReasoningLevel ??
        profileLastSelectedReasoningLevel ??
        "high");
    const chatSettingsLoading =
      chatModel === undefined ||
      chatReasoningLevel === undefined ||
      !modelSettingsResolved;

    const slashQuery = slashCommandQueryFromValue(input);
    const matchingSlashSkills = (slashSkills ?? []).filter((skill) =>
      skillSlashCommandFromTitle(skill.metadata.title)?.startsWith(
        slashQuery ?? "",
      ),
    );
    const slashCommandsLoading = slashQuery !== null && slashSkills === null;
    const slashMenuOpen =
      !slashMenuDismissed &&
      !selectedSkill &&
      slashQuery !== null &&
      matchingSlashSkills.length > 0;
    const resolvedSlashIndex = Math.min(
      activeSlashIndex,
      Math.max(0, matchingSlashSkills.length - 1),
    );

    useImperativeHandle(
      ref,
      () => ({
        setDraft: (prompt: string): void => setInput(prompt),
        requestDocuments: (): void => setDocumentsModalOpen(true),
        addExcerpt: (excerpt: MessageExcerpt): void =>
          setExcerpts((current) =>
            current.some(
              (item) => item.text === excerpt.text && item.note === excerpt.note,
            )
              ? current
              : [...current, excerpt],
          ),
      }),
      [],
    );

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        uploadGenerationRef.current += 1;
      };
    }, []);

    useEffect(() => {
      if (!slashCommandsLoading) return;
      let cancelled = false;
      void listSkills("assistant", workspaceId)
        .then((skills) => {
          if (!cancelled) setSlashSkills(skills);
        })
        .catch((reason: unknown) => {
          if (cancelled) return;
          // The user typed "/" and expects a menu. An empty list here is
          // indistinguishable from "you have no skills", so say so.
          setSlashSkills([]);
          notifyError(reason, {
            action: clientTranslator()("word.actionLoadSkills"),
            dedupeKey: "slash-skills",
            page: "Assistant",
            operation: "word_chat.turn",
            onRetry: () => {
              setSlashSkills(null);
            },
          });
        });
      return () => {
        cancelled = true;
      };
    }, [slashCommandsLoading, workspaceId]);

    useEffect(() => {
      const composer = composerRef.current;
      if (!composer || typeof ResizeObserver === "undefined") return;
      const update = (): void => {
        setCompactControls(composer.offsetWidth < 430);
        setRoomForModelName(window.innerWidth >= 300);
        setApplyModeIconOnly(
          applyModeWordDoesNotFit(composer, applyModeWordWidthRef),
        );
      };
      update();
      const observer = new ResizeObserver(update);
      observer.observe(composer);
      // The model button changes width with its text and the chosen model,
      // without the composer changing size.
      const end = composer.querySelector('[data-slot="composer-actions-end"]');
      if (end) observer.observe(end);
      return () => observer.disconnect();
    }, []);

    useEffect(() => {
      let cancelled = false;
      // A workspace switch reads the keys again: until then the previous
      // workspace's answer must not decide this one's models.
      setKeyStatusLoading(true);
      // Three-state preflight: while it runs the model toggle stays neutral
      // (no premature "No Models"); each request retries once with backoff; after a
      // final failure keyStatus stays null and availability FAILS OPEN (the
      // backend still authoritatively rejects models it cannot serve).
      void Promise.all([
        loadWithRetry(() => getWorkspaceKeys(workspaceId), {
          onFinalFailure: (error) => {
            if (cancelled) return;
            // Availability fails open (the backend still rejects models it
            // cannot serve), but the toggle will look wrong until this
            // succeeds, so the user is told rather than left guessing.
            notifyError(error, {
              action: clientTranslator()("word.actionLoadModels"),
              dedupeKey: "model-preflight",
              page: "Assistant",
              operation: "word_chat.turn",
              onRetry: () => {
                setKeyStatusLoading(true);
                setPreflightAttempt((count) => count + 1);
              },
            });
          },
        }),
        loadWithRetry(getUserProfile, {
          onFinalFailure: (error) =>
            console.warn(
              "[word-addin] user profile unavailable after retry; router models hidden this session",
              error,
            ),
        }),
      ]).then(([keys, profile]) => {
        if (cancelled) return;
        setKeyStatus(keys?.status ?? null);
        setKeyOrganization(
          keys?.inOrganization
            ? { allowPersonalKeys: keys.allowPersonalAi }
            : null,
        );
        // A firm's lists replace the profile's, as the web picker does.
        setRouterSelections(
          keys?.routerLists
            ? routerSelectionsFromLists(keys.routerLists)
            : profile
              ? routerSelectionsFromProfile(profile)
              : null,
        );
        if (profile) {
          setProfileLastSelectedModel(profile.lastSelectedChatModel ?? null);
          setProfileLastSelectedReasoningLevel(
            profile.lastSelectedReasoningLevel ?? "high",
          );
          setProfileLoaded(true);
        }
        setKeyStatusLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }, [preflightAttempt, workspaceId]);

    useEffect(() => {
      uploadGenerationRef.current += 1;
      setInput("");
      setAttachedDocuments([]);
      setDocumentsModalOpen(false);
      setSkillModalOpen(false);
      setSelectedPlaybook(null);
      setPlaybookModalOpen(false);
      setUploadingLocalFiles(false);
      setDocumentUploadError(null);
      setModelError(null);
      reasoningManuallySelectedRef.current = false;
      setReasoningLevel(
        chatReasoningLevel ??
          lastSelectedReasoningLevel ??
          profileLastSelectedReasoningLevel ??
          "high",
      );
    }, [sessionKey]);

    useEffect(() => {
      if (reasoningManuallySelectedRef.current) return;
      setReasoningLevel(
        chatReasoningLevel ??
          lastSelectedReasoningLevel ??
          profileLastSelectedReasoningLevel ??
          "high",
      );
    }, [
      chatReasoningLevel,
      lastSelectedReasoningLevel,
      profileLastSelectedReasoningLevel,
    ]);

    const handleLocalFiles = async (
      event: React.ChangeEvent<HTMLInputElement>,
    ): Promise<void> => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      if (files.length === 0) return;

      const generation = uploadGenerationRef.current;
      const { supported, unsupported } = partitionSupportedDocumentFiles(files);
      if (supported.length === 0) {
        setDocumentUploadError(
          unsupportedDocumentWarningMessage(),
        );
        return;
      }

      setUploadingLocalFiles(true);
      setDocumentUploadError(
        unsupported.length > 0 ? clientTranslator()("word.unsupportedFilesSkipped") : null,
      );
      // Documents that finished are kept even when the batch as a whole did
      // not: attach them as they land, and again from whatever accounting the
      // upload returns (or carries on an UploadBatchError).
      const attachDocuments = (documents: Document[]): void => {
        if (documents.length === 0) return;
        if (!mountedRef.current || generation !== uploadGenerationRef.current) {
          return;
        }
        setAttachedDocuments((current) => {
          const existing = new Set(current.map((document) => document.id));
          return [
            ...current,
            ...documents.filter((document) => !existing.has(document.id)),
          ];
        });
      };
      const completedDocuments = (
        outcomes: UploadOutcome<Document>[],
      ): Document[] =>
        outcomes.flatMap((outcome) =>
          outcome.status === "completed" && outcome.result
            ? [outcome.result]
            : [],
        );

      try {
        const outcomes = await uploadStandaloneDocuments(supported, {
          workspace: workspaceId,
          onProgress: (progress: UploadProgress<Document>) => {
            if (progress.status === "completed" && progress.result) {
              attachDocuments([progress.result]);
            }
          },
        });

        if (!mountedRef.current || generation !== uploadGenerationRef.current) {
          return;
        }
        attachDocuments(completedDocuments(outcomes));
        if (outcomes.some((outcome) => outcome.status === "error")) {
          setDocumentUploadError(failedUploadMessage(outcomes));
        }
      } catch (reason) {
        if (!mountedRef.current || generation !== uploadGenerationRef.current) {
          return;
        }
        if (reason instanceof UploadBatchError) {
          const outcomes = reason.outcomes as UploadOutcome<Document>[];
          attachDocuments(completedDocuments(outcomes));
          setDocumentUploadError(
            failedUploadMessage(outcomes, reason.message),
          );
        } else {
          setDocumentUploadError(
            reportFault(reason, {
              fallback: clientTranslator()("word.documentsUploadFailed"),
              operation: "documents.upload",
            }).message,
          );
        }
      } finally {
        if (
          mountedRef.current &&
          generation === uploadGenerationRef.current
        ) {
          setUploadingLocalFiles(false);
        }
      }
    };

    const selectSlashSkill = (skill: Skill): void => {
      if (!skillSlashCommandFromTitle(skill.metadata.title)) return;
      onSelectedSkillChange({
        id: skill.id,
        title: skill.metadata.title,
      });
      setInput((current) => withoutSlashCommand(current));
      setSlashMenuDismissed(true);
    };

    const submit = (): void => sendTurn();

    // «Pedir una pista» and the round with the counterparty's lawyer send the
    // turn in that mode; the server picks the rung and checks it again.
    const sendTurn = (mode?: TrainingTurnMode): void => {
      const typed = input.trim();
      const turnMode =
        mode ?? stanceMode ?? (armedRound || roundAnswers ? ("counterpart" as const) : undefined);
      // Closing a round needs no question of its own, and no position of its own.
      const owesStance = needsAttempt && turnMode !== "counterpart_close";
      // The offer of the round, clicked with nothing written, opens the composer for the answer.
      if (mode === "counterpart" && !typed && !hasAnnotatedExcerpt && !isResponseLoading) {
        setArmedRound(true);
        setMoreOpen(true);
        return;
      }
      const content =
        !typed && turnMode === "counterpart_close"
          ? trainingText.closeMessage
          : typed;
      if (slashCommandsLoading) return;
      const exactSlashSkill = !mode && slashQuery
        ? (slashSkills ?? []).find(
            (skill) =>
              skillSlashCommandFromTitle(skill.metadata.title) ===
              slashQuery,
          )
        : undefined;
      if (exactSlashSkill) {
        selectSlashSkill(exactSlashSkill);
        return;
      }
      if (isResponseLoading) return;
      if (!content && !hasAnnotatedExcerpt) {
        if (turnMode) setModeErrorAt(typed);
        else if (owesStance && attempt.trim()) setQuestionMissingAt(typed);
        return;
      }
      if (!model) {
        if (hasModels === false) {
          setModelError(
            noModelsError(
              keyStatus,
              routerSelections,
              selectModelMessage(),
              keyOrganization,
            ),
          );
        } else if (!chatSettingsLoading && !keyStatusLoading) {
          // The picker opens with the reason, as on the web.
          setModelPickerReason("send");
          setModelPickerOpen(true);
        }
        return;
      }
      if (!isModelAvailable(model, keyStatus)) {
        setModelError({ message: unavailableModelMessage(model, keyStatus) });
        return;
      }
      if (owesStance) {
        // The send is held until the position is given: the first send opens
        // the card, after that what the position still lacks is said.
        if (!stanceOpen) {
          setStanceMode(turnMode ?? null);
          setStanceOpen(true);
          focusTrainingAttempt(`${TRAINING_ATTEMPT_ID}-field`);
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
      const rated = owesStance && needsConfidence;
      setModelError(null);
      const files = attachedDocuments.map((document) => ({
        filename: document.filename,
        document_id: document.id,
      }));
      void onSubmit(
        {
          content: serializeExcerpts(excerpts, content),
          files: files.length > 0 ? files : undefined,
          skill: selectedSkill ?? undefined,
          playbook: selectedPlaybook ?? undefined,
          model: hintChat?.model || model,
          reasoning: resolvedReasoningLevel,
          ...(owesStance ? { attempt: attempt.trim() } : {}),
          ...(rated && confidence !== null ? { confidence } : {}),
          ...(turnMode ? { training_mode: turnMode } : {}),
          // The chat a hint started: the question goes into it, on the model it was pinned to.
          ...(hintChat && !trainingChatId ? { chat_id: hintChat.chatId } : {}),
          ...(verification ? { message_kind: "verification" as const } : {}),
        },
        {
          onAccepted: () => {
            // Kept until the server accepts the turn: a refusal for a
            // missing approach or mark (onTrainingRefused) puts it back.
            sentDraftRef.current = {
              input,
              attempt,
              attachedDocuments,
              excerpts,
              skill: selectedSkill,
              playbook: selectedPlaybook,
            };
            setInput("");
            setKindChoice(null);
            setVoluntaryAttempt(false);
            setModeErrorAt(null);
            setArmedRound(false);
            setHoldKind(null);
            cardHints.reset();
            setAttempt("");
            setConfidence(null);
            setStanceOpen(false);
            setStanceMode(null);
            setAttachedDocuments([]);
            setExcerpts([]);
            onSelectedSkillChange(null);
            setSelectedPlaybook(null);
          },
          onTrainingRefused: () => {
            const draft = sentDraftRef.current;
            sentDraftRef.current = null;
            if (!draft) return;
            // Only what the person typed: the mark is theirs to give again
            // once the thermometer is on screen.
            setInput((current) => current || draft.input);
            setAttempt((current) => current || draft.attempt);
            setAttachedDocuments((current) =>
              current.length > 0 ? current : draft.attachedDocuments,
            );
            setExcerpts((current) =>
              current.length > 0 ? current : draft.excerpts,
            );
            if (draft.skill) onSelectedSkillChange(draft.skill);
            setSelectedPlaybook((current) => current ?? draft.playbook);
            // The card is where the position is given again.
            setStanceOpen(true);
          },
          onTurnReady,
        },
      );
    };

    // A chat kept on this device has no comparison and no mentor to read it.
    const localChat = !trainingModesAllowed;
    const hasTrainingLines =
      showKindLine ||
      showLevelLine ||
      modesState !== null ||
      (questionMissingAt !== null && questionMissingAt === input);
    const stanceCardRef = useRef<HTMLDivElement>(null);
    // The fold of the optional modes keeps what the person chose across turns.
    const [moreOpen, setMoreOpen] = useState(false);
    // The card opens at its title: the field takes the cursor, and that must
    // not leave the card scrolled past what it says.
    useEffect(() => {
      if (!stanceOpen) return;
      const frame = requestAnimationFrame(() =>
        requestAnimationFrame(() => stanceCardRef.current?.scrollTo?.({ top: 0 })),
      );
      return () => cancelAnimationFrame(frame);
    }, [stanceOpen]);

    const composerError =
      requestError ?? documentUploadError ?? modelError?.message ?? null;
    const composerErrorAction =
      requestError || documentUploadError ? undefined : modelError?.action;

    return (
      <>
        <div
          ref={containerRef}
          data-testid="chat-composer-overlay"
          className="absolute inset-x-0 bottom-0 z-30 p-3 @sm:py-4"
        >
          <input
            ref={localFileInputRef}
            type="file"
            accept={SUPPORTED_DOCUMENT_ACCEPT}
            multiple
            className="hidden"
            aria-label={t("word.uploadDesktopFiles")}
            onChange={(event) => void handleLocalFiles(event)}
          />
          {composerError && (
            <div
              role="alert"
              className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-red-100 bg-red-50/95 px-3 py-2 text-xs text-gray-700 shadow-sm backdrop-blur-xl"
            >
              <span className="min-w-0">
                {composerError}
                {composerErrorAction && (
                  <>
                    {" "}
                    <button
                      type="button"
                      onClick={() =>
                        composerErrorAction === "choose-model"
                          ? setModelPickerOpen(true)
                          : openApiKeysPage()
                      }
                      className="rounded font-medium text-gray-900 underline underline-offset-2 hover:text-gray-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                    >
                      {composerErrorAction === "choose-model"
                        ? t("word.chooseModel")
                        : t("word.openBringYourOwnKeys")}
                    </button>
                  </>
                )}
              </span>
              <button
                type="button"
                onClick={() => {
                  onDismissRequestError();
                  setDocumentUploadError(null);
                  setModelError(null);
                }}
                aria-label={t("word.dismissError")}
                className="shrink-0 rounded p-0.5 text-gray-400 hover:bg-gray-900/5 hover:text-gray-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {needsAttempt && stanceOpen ? (
            <div ref={stanceCardRef} data-testid="word-training-stance" className="mb-2 max-h-[min(60vh,26rem)] overflow-y-auto rounded-lg bg-background">
              <TrainingBetCardUI
                id={TRAINING_ATTEMPT_ID}
                className="mb-2"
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
                  trainingModesAllowed && (modesState !== null || hintRung !== null || cardHints.given.length > 0)
                    ? {
                        level: trainingLevel === 2 ? 2 : 1,
                        next: cardHints.next,
                        onAsk: () => {
                          if (!input.trim()) return setModeErrorAt(input);
                          void cardHints.ask(input);
                        },
                        given: cardHints.given,
                        busy: cardHints.busy,
                        failed: cardHints.failed,
                        renderText: (text) => <Markdown>{text}</Markdown>,
                      }
                    : null
                }
                showHold={holdKind !== null}
                holdKind={holdKind ?? undefined}
                disabled={isResponseLoading}
                onReveal={() => sendTurn()}
                onBack={() => {
                  setStanceOpen(false);
                  setStanceMode(null);
                  setHoldKind(null);
                }}
                text={
                  localChat
                    ? { ...trainingText.bet, why: trainingText.bet.whyLocal }
                    : trainingText.bet
                }
              />
              {modeErrorAt !== null && modeErrorAt === input && (
                <p role="status" className="mb-2 text-xs text-foreground">
                  {trainingText.needsQuestion}
                </p>
              )}
            </div>
          ) : null}
          <div ref={composerRef} className="relative">
            {slashMenuOpen && (
              <SkillSlashMenu
                skills={matchingSlashSkills}
                activeIndex={resolvedSlashIndex}
                onSelect={selectSlashSkill}
              />
            )}
            <ChatInputShell
              value={input}
              onValueChange={(value) => {
                setInput(value);
                setActiveSlashIndex(0);
                setSlashMenuDismissed(false);
              }}
              onSubmit={submit}
              onKeyDown={(event) => {
                if (slashMenuOpen && matchingSlashSkills.length > 0) {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setActiveSlashIndex(
                      (resolvedSlashIndex + 1) %
                        matchingSlashSkills.length,
                    );
                    return;
                  }
                  if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setActiveSlashIndex(
                      (resolvedSlashIndex -
                        1 +
                        matchingSlashSkills.length) %
                        matchingSlashSkills.length,
                    );
                    return;
                  }
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    const skill =
                      matchingSlashSkills[resolvedSlashIndex];
                    if (skill) selectSlashSkill(skill);
                    return;
                  }
                }
                if (slashMenuOpen && event.key === "Escape") {
                  event.preventDefault();
                  setSlashMenuDismissed(true);
                }
              }}
              combobox={{
                controls: slashMenuOpen
                  ? WORD_SKILL_SLASH_MENU_ID
                  : undefined,
                expanded: slashMenuOpen,
                activeDescendant:
                  slashMenuOpen && matchingSlashSkills.length > 0
                    ? `${WORD_SKILL_SLASH_MENU_ID}-${resolvedSlashIndex}`
                    : undefined,
              }}
              isLoading={isResponseLoading}
              onCancel={onCancel}
              disabled={false}
              placeholder={roundAnswers ? trainingText.modes.roundPlaceholder : t("word.howCanIHelp")}
              canSubmitEmpty={hasAnnotatedExcerpt}
              sendBlocked={model === "" && !chatSettingsLoading && !keyStatusLoading}
              attachments={
                <>
                  {hasTrainingLines && (
                    <div
                      data-testid="word-training-lines"
                      className="flex min-w-0 flex-col gap-1 px-3 pt-2 text-xs"
                    >
                  {showKindLine && (
                    <TrainingKindLineUI
                      className="m-0"
                      kind={messageKind}
                      signals={kindProposal.signals}
                      message={input}
                      text={trainingText.kindLine}
                      onSwitch={setKindChoice}
                    />
                  )}

                  {showLevelLine && (
                    <TrainingLevelLineUI
                      className="m-0"
                      text={trainingText.levelLine}
                      onOptIn={() => {
                        setVoluntaryAttempt(true);
                        setStanceOpen(true);
                        focusTrainingAttempt(`${TRAINING_ATTEMPT_ID}-field`);
                      }}
                    />
                  )}

                  {modesState && (
                    <details
                      data-testid="word-training-more"
                      className="text-xs text-muted-foreground"
                      open={moreOpen || (!stanceOpen && modeErrorAt !== null && modeErrorAt === input)}
                      onToggle={(event) => setMoreOpen(event.currentTarget.open)}
                    >
                      <summary className="cursor-pointer select-none rounded py-0.5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
                        {trainingText.more}
                      </summary>
                    <TrainingModesUI
                      id="word-training-modes"
                      className="mt-1"
                      state={modesState}
                      text={trainingText.modes}
                      onPick={(mode) => sendTurn(mode)}
                      disabled={isResponseLoading}
                      error={
                        armedRound
                          ? trainingText.modes.counterpartArmed
                          : !stanceOpen && modeErrorAt !== null && modeErrorAt === input
                            ? trainingText.needsQuestion
                            : null
                      }
                    />
                    {armedRound ? (
                      <button
                        type="button"
                        onClick={() => setArmedRound(false)}
                        className="mt-1 min-h-8 rounded-md text-left text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                      >
                        {trainingText.modes.counterpartArmedCancel}
                      </button>
                    ) : null}
                    </details>
                  )}

                  {questionMissingAt !== null && questionMissingAt === input && (
                    <p role="alert" className="text-sm text-foreground">
                      {trainingText.questionRequired}
                    </p>
                  )}
                    </div>
                  )}
                <ComposerChipsUI
                  announce
                  className="px-2 pt-2"
                  skill={
                    selectedSkill
                      ? {
                          title: selectedSkill.title,
                          onDeactivate: () => onSelectedSkillChange(null),
                        }
                      : null
                  }
                  playbook={
                    selectedPlaybook
                      ? {
                          title: selectedPlaybook.title,
                          onOpen: () => {
                            setPlaybookModalInitialId(selectedPlaybook.id);
                            setPlaybookModalOpen(true);
                          },
                          onDeactivate: () => setSelectedPlaybook(null),
                        }
                      : null
                  }
                  attached={[
                    ...attachedDocuments.map((document) => ({
                      key: `doc-${document.id}`,
                      node: (
                        <AttachmentChipUI
                          name={document.filename}
                          icon={
                            <FileTypeIcon
                              fileType={document.file_type ?? document.filename}
                            />
                          }
                          onRemove={() =>
                            setAttachedDocuments((current) =>
                              current.filter((item) => item.id !== document.id),
                            )
                          }
                          removeLabel={t("word.removeDocumentFilename", {
                            filename: document.filename,
                          })}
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
                            setExcerpts((current) =>
                              current.filter((_, i) => i !== index),
                            )
                          }
                        />
                      ),
                    })),
                  ]}
                />
                </>
              }
              leftSlot={
                <div
                  data-slot="composer-actions-start"
                  className="flex min-w-0 items-center gap-1"
                >
                  <DocumentSourceMenu
                    disabled={isResponseLoading}
                    uploading={uploadingLocalFiles}
                    attachedCount={attachedDocuments.length}
                    onLocalFiles={() => localFileInputRef.current?.click()}
                    onWebFiles={() => setDocumentsModalOpen(true)}
                    onSkills={() => setSkillModalOpen(true)}
                    onPlaybooks={() => {
                      setPlaybookModalInitialId(undefined);
                      setPlaybookModalOpen(true);
                    }}
                  />
                  <EditApplyModeMenu
                    mode={editApplyMode}
                    onModeChange={onEditApplyModeChange}
                    iconOnly={applyModeIconOnly}
                  />
                </div>
              }
              rightSlot={
                chatSettingsLoading ? undefined : (
                  <ModelToggle
                    value={model}
                    onChange={(next) => {
                      setModelError(null);
                      setModel(next);
                      modelSelectionSaveRef.current =
                        modelSelectionSaveRef.current
                          // Remembering the last model is a convenience the
                          // user never asked for; the choice already applies
                          // to this chat, so a failed save stays quiet.
                          .catch(() => undefined)
                          .then(() => onModelSelected(next));
                    }}
                    keyStatus={keyStatus}
                    keyStatusLoading={keyStatusLoading}
                    routerSelections={routerSelections}
                    compact={compactControls}
                    compactShowsName={roomForModelName}
                    working={isResponseLoading}
                    reasoningLevel={resolvedReasoningLevel}
                    onReasoningChange={(next) => {
                      reasoningManuallySelectedRef.current = true;
                      setReasoningLevel(next);
                      modelSelectionSaveRef.current =
                        modelSelectionSaveRef.current
                          // Same as the model above: a preference, not the
                          // action the user is waiting on.
                          .catch(() => undefined)
                          .then(() => onReasoningSelected(next));
                    }}
                    onNoModelsClick={() => {
                      setModelError(noModelsError(
                        keyStatus,
                        routerSelections,
                        undefined,
                        keyOrganization,
                      ));
                    }}
                    askForChoice
                    openReason={modelPickerReason}
                    open={modelPickerOpen}
                    onOpenChange={(next) => {
                      setModelPickerOpen(next);
                      if (!next) setModelPickerReason(null);
                    }}
                    onHasModelsChange={setHasModels}
                  />
                )
              }
            />
          </div>
        </div>
        <ExcerptModalUI
          excerpt={openExcerpt}
          onClose={() => setOpenExcerpt(null)}
        />
        <AddDocumentsModal
          open={documentsModalOpen}
          onClose={() => setDocumentsModalOpen(false)}
          initialSelectedDocuments={attachedDocuments}
          onSelect={setAttachedDocuments}
        />
        <SkillModal
          open={skillModalOpen}
          onClose={() => setSkillModalOpen(false)}
          initialSkillId={selectedSkill?.id}
          onSelect={(skill) =>
            onSelectedSkillChange({
              id: skill.id,
              title: skill.metadata.title,
            })
          }
        />
        <PlaybookModal
          open={playbookModalOpen}
          onClose={() => setPlaybookModalOpen(false)}
          initialPlaybookId={playbookModalInitialId}
          onSelect={(playbook) =>
            setSelectedPlaybook({
              id: playbook.id,
              title: playbookTitle(playbook),
            })
          }
        />
      </>
    );
  },
);
