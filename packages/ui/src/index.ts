// Public surface of @mike/ui: the React primitives the web app and the Word
// add-in render in common. Consumers import from "@mike/ui" only; a file in
// this directory that is not re-exported here is internal to the package.
//
// Every component is framework-light (React, lucide-react, clsx,
// tailwind-merge, Radix dropdown) and may depend on @mike/client, never on an
// application. docs/design-system.md describes how to add one.

// Liquid-glass surfaces and class-name constants
export * from "./LiquidGlassUI";
export * from "./AuthStylesUI";
export * from "./ComposerSendButtonUI.styles";
export * from "./ComposerSurfaceUI.styles";
export * from "./SendArrowUI";

// Buttons and pills
export * from "./PillButtonUI.styles";
export * from "./PillButtonUI";
export * from "./TextButtonUI.styles";
export * from "./TextButtonUI";
export * from "./TabPillButtonUI";
export * from "./GlassIconButtonUI";
export * from "./HeaderButtonsUI";
export * from "./CloseButton";
export * from "./touchTargetUI.styles";
export * from "./pixelTextUI.styles";
export * from "./ToggleSwitchUI";
export * from "./MeterUI";
export * from "./ThemeSegmentedUI";

// Inputs
export * from "./InputUI";
export * from "./PasswordInputUI";
export * from "./dropdown";
export * from "./KeyChipUI";
export * from "./ModelToggleUI";
export * from "./ModelGuideUI";
export * from "./useModelGuide";
export * from "./WorkflowSlashCommandUI";
export * from "./ChatHistoryDropdownUI";
export * from "./WorkspaceMenuUI";
export * from "./useWorkspaceSelection";

// Surfaces and cards
export * from "./GlassCardUI";
export * from "./TextCardUI";
export * from "./TextSlabUI";
export * from "./NoticeCardUI";
export * from "./ModalUI";
export * from "./ReviewFoundationsModalUI";
export * from "./ToastUI";

// Assistant message blocks
export * from "./EditCardUI";
export * from "./EditCardsSectionUI";
export * from "./PreResponseWrapperUI";
export * from "./DocumentEventBlocksUI";
export * from "./CitationPillUI";
export * from "./CitationReviewHintUI";
export * from "./ExcerptPillUI";
export * from "./ExcerptModalUI";
export * from "./ResponseSelectionMenuUI";
export * from "./ComposerChipsUI";
export * from "./useReasoningDisclosure";

// LiTT training (formación): attempt field, coach notes, the "pending
// approval" hold on outputs, and the per-turn notes hook
export * from "./FirmCriteriaConsultedUI";
export * from "./trainingAttempt";
export * from "./TrainingBetCardUI";
export * from "./revealInScroll";
export * from "./useTrainingCardHints";
export * from "./useTrainingStanceDraft";
export * from "./TrainingModesUI";
export * from "./TrainingFindingsUI";
export * from "./TrainingKindLineUI";
export * from "./TrainingLevelLineUI";
export * from "./trainingStageStale";
export * from "./trainingFocus";
export * from "./trainingText";
export * from "./TrainingFoundationAnswerUI";
export * from "./TrainingNoteUI";
export * from "./TrainingResultStripUI";
export * from "./TrainingHeldNoteUI";
export * from "./useTrainingTurnNotes";
export * from "./BackingPanelUI";
export * from "./useTrainingBacking";
export * from "./useTrainingFindings";

// Brand and auth (LittBrandUI is LiTT's wordmark and pixel monogram)
export * from "./LittBrandUI";
export * from "./LittStatusMarkUI";
export * from "./GoogleIconUI";
export * from "./AuthDividerUI";

// AGPL-3.0 §13: the "Código fuente" link to the running build's source
export * from "./SourceCodeLinkUI";

// Markdown written by a model or another person: images from other sites become links
export * from "./MarkdownImageUI";
