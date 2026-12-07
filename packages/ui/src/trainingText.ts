import type { TrainingBetText } from "./TrainingBetCardUI";
import type { TrainingModesText, TrainingRung } from "./TrainingModesUI";
import type { TrainingNoteText } from "./TrainingNoteUI";
import type { TrainingResultStripText } from "./TrainingResultStripUI";
import type { TrainingKindLineText } from "./TrainingKindLineUI";
import type { TrainingLevelLineText } from "./TrainingLevelLineUI";
import type { TrainingFindingsLabels } from "./TrainingFindingsUI";
import type { TrainingKindSignals } from "@mike/client";

// LiTT training (docs/training.md): the words of the shared training
// components. The web app (next-intl) and the Word add-in (use-intl) each
// bring their translator; the keys exist once, under
// `training.criterion.turn`, in both catalogs.

type Turn = "training.criterion.turn";
type Modes = "training.criterion.modes";
type Kind = "training.criterion.kind";
type Level = "training.criterion.level";
type Bet = "training.criterion.bet";
type Review = "training.criterion.review";

/** Every catalog key the training components read. */
export type TrainingTurnKey =
  | `${Review}.actionsSave`
  | `${Review}.addNote`
  | `${Review}.cancel`
  | `${Review}.correct`
  | `${Review}.decisionGroup`
  | `${Review}.doneBody`
  | `${Review}.doneBodyLocal`
  | `${Review}.doneTitle`
  | `${Review}.editNote`
  | `${Review}.localOnly`
  | `${Review}.mentorAgree`
  | `${Review}.mentorNote`
  | `${Review}.mentorWasError`
  | `${Review}.noteLabel`
  | `${Review}.noteMax`
  | `${Review}.notePlaceholder`
  | `${Review}.notError`
  | `${Review}.other`
  | `${Review}.pending`
  | `${Review}.pendingLocal`
  | `${Review}.preparing`
  | `${Review}.private`
  | `${Review}.progress`
  | `${Review}.saveNote`
  | `${Review}.sealed`
  | `${Review}.source`
  | `${Review}.title`
  | `${Review}.unparsed`
  | `${Review}.why`
  | `${Bet}.back`
  | `${Bet}.hedge1`
  | `${Bet}.hedge2`
  | `${Bet}.hedge3`
  | `${Bet}.hedge4`
  | `${Bet}.hedgeGroup`
  | `${Bet}.holdHedge`
  | `${Bet}.holdHint`
  | `${Bet}.holdText`
  | `${Bet}.hintAsk`
  | `${Bet}.hintMore`
  | `${Bet}.hintOffer`
  | `${Bet}.hintShow`
  | `${Bet}.hintsUsed`
  | `${Bet}.hintGiven`
  | `${Bet}.hintWorking`
  | `${Bet}.hintFailed`
  | `${Bet}.label`
  | `${Bet}.meter0`
  | `${Bet}.meter1`
  | `${Bet}.meter2`
  | `${Bet}.meter3`
  | `${Bet}.meter4`
  | `${Bet}.placeholder`
  | `${Bet}.private`
  | `${Bet}.progress`
  | `${Bet}.reveal`
  | `${Bet}.saveFailed`
  | `${Bet}.roundTitle`
  | `${Bet}.roundWhy`
  | `${Bet}.roundReveal`
  | `${Bet}.notReview`
  | `${Bet}.switchedToReview`
  | `${Bet}.composerHeld`
  | `${Bet}.notReviewWhy`
  | `${Bet}.notReviewFailed`
  | `${Bet}.sendNoteHeld`
  | `${Bet}.title`
  | `${Bet}.titleVoluntary`
  | `${Bet}.why`
  | `${Bet}.whyLocal`
  | `${Bet}.workflowRun.title`
  | `${Bet}.workflowRun.workingPreparing`
  | `${Bet}.workflowRun.workingReady`
  | `${Bet}.workflowRun.workingSaved`
  | `${Bet}.workingPreparing`
  | `${Bet}.workingReady`
  | `${Bet}.workingSaved`
  | `${Level}.l2Line`
  | `${Level}.l2OptIn`
  | `${Kind}.criterionTitle`
  | `${Kind}.criterionDirectTitle`
  | `${Kind}.reviewTitle`
  | `${Kind}.reviewWhyRules`
  | `${Kind}.signalFiles`
  | `${Kind}.signalWord`
  | `${Kind}.signalsAnd`
  | `${Kind}.toCriterion`
  | `${Kind}.toReview`
  | `${Kind}.consultationTitle`
  | `${Kind}.consultationWhy`
  | `${Kind}.consultationWhyLookup`
  | `${Kind}.toConsultation`
  | `${Kind}.markedLine`
  | `${Kind}.judgmentWhyRules`
  | `${Modes}.closeButton`
  | `${Modes}.closeExplain`
  | `${Modes}.closeMessage`
  | `${Modes}.counterpartButton`
  | `${Modes}.counterpartReply`
  | `${Modes}.counterpartArmed`
  | `${Modes}.counterpartArmedCancel`
  | `${Modes}.roundPlaceholder`
  | `${Modes}.counterpartExplain`
  | `${Modes}.counterpartFull`
  | `${Modes}.counterpartOffer`
  | `${Modes}.counterpartWhat`
  | `${Modes}.counterpartStatus`
  | `${Modes}.hintButton`
  | `${Modes}.hintExplain`
  | `${Modes}.hintNext`
  | `${Modes}.hintsDone`
  | `${Modes}.more`
  | `${Modes}.needsQuestion`
  | `${Modes}.region`
  | `${Modes}.rungState.next`
  | `${Modes}.rungState.pending`
  | `${Modes}.rungState.used`
  | `${Modes}.rungs.focus`
  | `${Modes}.rungs.review`
  | `${Modes}.rungs.where`
  | `${Modes}.rungsLabel`
  | `${Turn}.confidenceLevels.doubt`
  | `${Turn}.confidenceLevels.fairlySure`
  | `${Turn}.confidenceLevels.guess`
  | `${Turn}.confidenceLevels.sure`
  | `${Turn}.foundations.solid`
  | `${Turn}.foundations.weak`
  | `${Turn}.foundations.wrong`
  | `${Turn}.noComparison`
  | `${Turn}.noteAttemptHeading`
  | `${Turn}.noteConfidence`
  | `${Turn}.noteCloseHeading`
  | `${Turn}.noteContrastFailed`
  | `${Turn}.noteContrastHeading`
  | `${Turn}.noteContrastPending`
  | `${Turn}.noteNotDelivered`
  | `${Turn}.noteFoundation`
  | `${Turn}.noteFoundationWhy.weak`
  | `${Turn}.noteFoundationWhy.wrong`
  | `${Turn}.noteQuestionExplain`
  | `${Turn}.answerAction`
  | `${Turn}.answerCancel`
  | `${Turn}.answerEdit`
  | `${Turn}.answerEditLabel`
  | `${Turn}.answerEmpty`
  | `${Turn}.answerHelp`
  | `${Turn}.answerLabel`
  | `${Turn}.answerOpen`
  | `${Turn}.answerOpenLabel`
  | `${Turn}.answerSave`
  | `${Turn}.answerSaved`
  | `${Turn}.answerSaving`
  | `${Turn}.answerTooShort`
  | `${Turn}.questionRequired`
  | `${Turn}.noteModeCounterpart`
  | `${Turn}.noteModeCounterpartClose`
  | `${Turn}.noteModeHint`
  | `${Turn}.notePrivacy`
  | `${Turn}.noteQuestionHeading`
  | `${Turn}.noteRegion`
  | `${Turn}.noteRightForWrongReason`
  | `${Turn}.noteVerdictHeading`
  | `${Turn}.noteVerdictHeadingByMentor`
  | `${Turn}.strip.failed`
  | `${Turn}.strip.hide`
  | `${Turn}.strip.lineCoincide`
  | `${Turn}.strip.lineCoincideSolid`
  | `${Turn}.strip.lineCoincideWeak`
  | `${Turn}.strip.lineCoincideWrong`
  | `${Turn}.strip.lineNoCoincide`
  | `${Turn}.strip.lineParcial`
  | `${Turn}.strip.lineParcialBasis`
  | `${Turn}.strip.missing`
  | `${Turn}.strip.nextStep`
  | `${Turn}.strip.pending`
  | `${Turn}.strip.ready`
  | `${Turn}.strip.roundReady`
  | `${Turn}.strip.roundPending`
  | `${Turn}.strip.roundFailed`
  | `${Turn}.strip.region`
  | `${Turn}.strip.show`
  | `${Turn}.passLater`
  | `${Turn}.passToday`
  | `${Turn}.verdicts.coincide`
  | `${Turn}.verdicts.noCoincide`
  | `${Turn}.verdicts.parcial`;

/** A message translator, as `useTranslations()` returns it in either app. */
export type TrainingTranslate = (
  key: TrainingTurnKey,
  values?: Record<string, string | number | Date>,
) => string;

export function trainingNoteText(t: TrainingTranslate): TrainingNoteText {
  return {
    region: t("training.criterion.turn.noteRegion"),
    attemptHeading: t("training.criterion.turn.noteAttemptHeading"),
    contrastHeading: t("training.criterion.turn.noteContrastHeading"),
    contrastPending: t("training.criterion.turn.noteContrastPending"),
    contrastFailed: t("training.criterion.turn.noteContrastFailed"),
    notDelivered: t("training.criterion.turn.noteNotDelivered"),
    closeHeading: t("training.criterion.turn.noteCloseHeading"),
    mode: {
      hint: (step) => t("training.criterion.turn.noteModeHint", { step }),
      counterpart: (step) => t("training.criterion.turn.noteModeCounterpart", { step }),
      counterpart_close: t("training.criterion.turn.noteModeCounterpartClose"),
    },
    privacy: t("training.criterion.turn.notePrivacy"),
    confidence: (level) => t("training.criterion.turn.noteConfidence", { level }),
    confidenceLevels: {
      1: t("training.criterion.turn.confidenceLevels.guess"),
      2: t("training.criterion.turn.confidenceLevels.doubt"),
      3: t("training.criterion.turn.confidenceLevels.fairlySure"),
      4: t("training.criterion.turn.confidenceLevels.sure"),
    },
    verdictHeading: t("training.criterion.turn.noteVerdictHeading"),
    verdictHeadingByMentor: t("training.criterion.turn.noteVerdictHeadingByMentor"),
    verdicts: {
      coincide: t("training.criterion.turn.verdicts.coincide"),
      parcial: t("training.criterion.turn.verdicts.parcial"),
      no_coincide: t("training.criterion.turn.verdicts.noCoincide"),
    },
    rightForWrongReason: t("training.criterion.turn.noteRightForWrongReason"),
    foundation: (basis) => t("training.criterion.turn.noteFoundation", { basis }),
    foundations: {
      solid: t("training.criterion.turn.foundations.solid"),
      weak: t("training.criterion.turn.foundations.weak"),
      wrong: t("training.criterion.turn.foundations.wrong"),
    },
    foundationWhy: {
      weak: t("training.criterion.turn.noteFoundationWhy.weak"),
      wrong: t("training.criterion.turn.noteFoundationWhy.wrong"),
    },
    questionHeading: t("training.criterion.turn.noteQuestionHeading"),
    questionExplain: t("training.criterion.turn.noteQuestionExplain"),
    answer: {
      open: t("training.criterion.turn.answerOpen"),
      openLabel: t("training.criterion.turn.answerOpenLabel"),
      label: t("training.criterion.turn.answerLabel"),
      help: t("training.criterion.turn.answerHelp"),
      save: t("training.criterion.turn.answerSave"),
      saving: t("training.criterion.turn.answerSaving"),
      cancel: t("training.criterion.turn.answerCancel"),
      empty: t("training.criterion.turn.answerEmpty"),
      tooShort: (min) => t("training.criterion.turn.answerTooShort", { min }),
      saved: t("training.criterion.turn.answerSaved"),
      edit: t("training.criterion.turn.answerEdit"),
      editLabel: t("training.criterion.turn.answerEditLabel"),
    },
  };
}

const STRIP_KEYS = [
  "failed", "hide", "lineCoincide", "lineCoincideSolid", "lineCoincideWeak", "lineCoincideWrong",
  "lineNoCoincide", "lineParcial", "lineParcialBasis", "missing", "nextStep", "pending", "ready", "region", "show", "roundReady", "roundPending", "roundFailed",
] as const;

export function trainingResultStripText(t: TrainingTranslate): TrainingResultStripText {
  const k = (name: (typeof STRIP_KEYS)[number]) => t(`training.criterion.turn.strip.${name}`);
  return {
    region: k("region"),
    show: k("show"),
    hide: k("hide"),
    pending: k("pending"),
    failed: k("failed"),
    ready: k("ready"),
    roundReady: k("roundReady"),
    roundPending: k("roundPending"),
    roundFailed: k("roundFailed"),
    missing: k("missing"),
    nextStep: k("nextStep"),
    lines: {
      coincide: k("lineCoincide"),
      coincideSolid: k("lineCoincideSolid"),
      coincideWeak: k("lineCoincideWeak"),
      coincideWrong: k("lineCoincideWrong"),
      parcial: k("lineParcial"),
      parcialBasis: k("lineParcialBasis"),
      noCoincide: k("lineNoCoincide"),
    },
    note: trainingNoteText(t),
  };
}

/** The words a host says when saving the answer fails: «could not {action}». */
export function trainingAnswerActionText(t: TrainingTranslate): string {
  return t("training.criterion.turn.answerAction");
}

/** Said, in line, when a send is refused because the question is missing. */
export function trainingQuestionRequiredText(t: TrainingTranslate): string {
  return t("training.criterion.turn.questionRequired");
}

export function trainingModesText(t: TrainingTranslate): TrainingModesText {
  return {
    region: t("training.criterion.modes.region"),
    hintButton: t("training.criterion.modes.hintButton"),
    hintExplain: t("training.criterion.modes.hintExplain"),
    hintNext: (level: TrainingRung, name: string) =>
      t("training.criterion.modes.hintNext", { level, name }),
    hintsDone: t("training.criterion.modes.hintsDone"),
    rungsLabel: t("training.criterion.modes.rungsLabel"),
    rungs: {
      1: t("training.criterion.modes.rungs.focus"),
      2: t("training.criterion.modes.rungs.where"),
      3: t("training.criterion.modes.rungs.review"),
    },
    rungState: {
      used: t("training.criterion.modes.rungState.used"),
      next: t("training.criterion.modes.rungState.next"),
      pending: t("training.criterion.modes.rungState.pending"),
    },
    counterpartButton: t("training.criterion.modes.counterpartButton"),
    counterpartReply: (step: TrainingRung) => t("training.criterion.modes.counterpartReply", { step }),
    counterpartArmed: t("training.criterion.modes.counterpartArmed"),
    counterpartArmedCancel: t("training.criterion.modes.counterpartArmedCancel"),
    roundPlaceholder: t("training.criterion.modes.roundPlaceholder"),
    counterpartExplain: t("training.criterion.modes.counterpartExplain"),
    counterpartStatus: (step: TrainingRung) =>
      t("training.criterion.modes.counterpartStatus", { step }),
    counterpartFull: t("training.criterion.modes.counterpartFull"),
    counterpartOffer: t("training.criterion.modes.counterpartOffer"),
    counterpartWhat: t("training.criterion.modes.counterpartWhat"),
    closeButton: t("training.criterion.modes.closeButton"),
    closeExplain: t("training.criterion.modes.closeExplain"),
  };
}

/** The line sent when a round is closed without a message of its own. */
export function trainingCloseMessage(t: TrainingTranslate): string {
  return t("training.criterion.modes.closeMessage");
}

/** Said when a mode is asked for with no question written. */
export function trainingNeedsQuestionText(t: TrainingTranslate): string {
  return t("training.criterion.modes.needsQuestion");
}

/**
 * The sentence an urgency pass shows instead of the approach field: just the
 * time when it ends today, the date as well when it does not.
 */
export function trainingUrgencyPassText(
  t: TrainingTranslate,
  expiresAt: string,
  now: Date = new Date(),
): string {
  const end = new Date(expiresAt);
  if (Number.isNaN(end.getTime())) return "";
  return end.toDateString() === now.toDateString()
    ? t("training.criterion.turn.passToday", { end })
    : t("training.criterion.turn.passLater", { end });
}

/** The most signal words the line names; the rest are counted by the rule but not listed. */
export const TRAINING_KIND_MAX_SIGNAL_WORDS = 4;

/**
 * The words of the line that says what kind of message this is: the verbs
 * first, then the objects (the order the rule reads them), at most four, and
 * the number of documents. Only list words and a count: never the message.
 */
export function trainingKindLineText(t: TrainingTranslate): TrainingKindLineText {
  return {
    criterionTitle: t("training.criterion.kind.criterionTitle"),
    criterionDirectTitle: t("training.criterion.kind.criterionDirectTitle"),
    reviewTitle: t("training.criterion.kind.reviewTitle"),
    toReview: t("training.criterion.kind.toReview"),
    toCriterion: t("training.criterion.kind.toCriterion"),
    consultationTitle: t("training.criterion.kind.consultationTitle"),
    consultationWhy: t("training.criterion.kind.consultationWhy"),
    consultationWhyLookup: t("training.criterion.kind.consultationWhyLookup"),
    toConsultation: t("training.criterion.kind.toConsultation"),
    markedLine: t("training.criterion.kind.markedLine"),
    judgmentWhy: (words: readonly string[]) => {
      const list = words
        .slice(0, TRAINING_KIND_MAX_SIGNAL_WORDS)
        .map((word) => t("training.criterion.kind.signalWord", { word }))
        .join(", ");
      return list ? t("training.criterion.kind.judgmentWhyRules", { words: list }) : "";
    },
    reviewWhy: (signals: TrainingKindSignals) => {
      const words = [...signals.verbs, ...signals.objects]
        .slice(0, TRAINING_KIND_MAX_SIGNAL_WORDS)
        .map((word) => t("training.criterion.kind.signalWord", { word }))
        .join(", ");
      const files = signals.files > 0 ? t("training.criterion.kind.signalFiles", { n: signals.files }) : "";
      const list = files && words ? t("training.criterion.kind.signalsAnd", { files, words }) : files || words;
      return list ? t("training.criterion.kind.reviewWhyRules", { signals: list }) : "";
    },
  };
}

/** Level 2, a later question of a chat: why no approach is asked, and the way to give one. */
export function trainingLevelLineText(t: TrainingTranslate): TrainingLevelLineText {
  return {
    line: t("training.criterion.level.l2Line"),
    optIn: t("training.criterion.level.l2OptIn"),
  };
}

/** The words of «Tu postura»: the one card where the position is stated before the answer. */
export function trainingBetText(t: TrainingTranslate): TrainingBetText {
  const b = (name: string, values?: Record<string, string | number>) =>
    t(`training.criterion.bet.${name}` as TrainingTurnKey, values);
  return {
    title: b("title"),
    titleVoluntary: b("titleVoluntary"),
    why: b("why"),
    whyLocal: b("whyLocal"),
    label: b("label"),
    placeholder: b("placeholder"),
    reveal: b("reveal"),
    hedgeGroup: b("hedgeGroup"),
    hedges: { 1: b("hedge1"), 2: b("hedge2"), 3: b("hedge3"), 4: b("hedge4") },
    progress: b("progress"),
    meter: { 0: b("meter0"), 1: b("meter1"), 2: b("meter2"), 3: b("meter3"), 4: b("meter4") },
    holdText: b("holdText"),
    holdHedge: b("holdHedge"),
    holdHint: b("holdHint"),
    hintOffer: b("hintOffer"),
    hintAsk: b("hintAsk"),
    hintShow: (n) => b("hintShow", { n }),
    hintMore: b("hintMore"),
    hintsUsed: b("hintsUsed"),
    hintGiven: (n) => b("hintGiven", { n }),
    hintWorking: b("hintWorking"),
    hintFailed: b("hintFailed"),
    private: b("private"),
    back: b("back"),
    sendNoteHeld: b("sendNoteHeld"),
    workingPreparing: b("workingPreparing"),
    workingReady: b("workingReady"),
    workingSaved: b("workingSaved"),
    saveFailed: b("saveFailed"),
    roundTitle: b("roundTitle"),
    roundWhy: b("roundWhy"),
    roundReveal: b("roundReveal"),
    notReview: b("notReview"),
    switchedToReview: b("switchedToReview"),
    composerHeld: b("composerHeld"),
    notReviewWhy: b("notReviewWhy"),
    notReviewFailed: b("notReviewFailed"),
    workflow: {
      title: b("workflowRun.title"),
      workingPreparing: b("workflowRun.workingPreparing"),
      workingReady: b("workflowRun.workingReady"),
      workingSaved: b("workflowRun.workingSaved"),
    },
  };
}

/** Under the answer of a chat kept on this device: why there is no comparison. */
export function trainingNoComparisonText(t: TrainingTranslate): string {
  return t("training.criterion.turn.noComparison" as TrainingTurnKey);
}

/** The folded line that holds the optional ways to practise (hint, round). */
export function trainingMoreText(t: TrainingTranslate): string {
  return t("training.criterion.modes.more" as TrainingTurnKey);
}

/** The card of findings under a verification turn's answer. */
export function trainingFindingsLabels(t: TrainingTranslate): TrainingFindingsLabels {
  const r = (key: string, values?: Record<string, string | number>) =>
    t(`training.criterion.review.${key}` as TrainingTurnKey, values);
  return {
    title: r("title"),
    why: r("why"),
    preparing: r("preparing"),
    unparsed: r("unparsed"),
    progress: (done, total) => r("progress", { done, total }),
    decisionGroup: (n) => r("decisionGroup", { n }),
    decisions: { correct: r("correct"), not_error: r("notError"), other: r("other") },
    source: (src) => r("source", { src }),
    noteLabel: r("noteLabel"),
    notePlaceholder: r("notePlaceholder"),
    noteMax: (max) => r("noteMax", { max }),
    mentorAgree: r("mentorAgree"),
    mentorNote: r("mentorNote"),
    mentorWasError: r("mentorWasError"),
    saveNote: r("saveNote"),
    cancel: r("cancel"),
    addNote: r("addNote"),
    editNote: r("editNote"),
    doneTitle: r("doneTitle"),
    doneBody: (counts) => r("doneBody", counts),
    doneBodyLocal: (counts) => r("doneBodyLocal", counts),
    pending: r("pending"),
    pendingLocal: r("pendingLocal"),
    sealed: r("sealed"),
    private: r("private"),
    localOnly: r("localOnly"),
  };
}
