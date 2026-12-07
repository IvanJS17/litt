import {
  trainingBetText,
  trainingFindingsLabels,
  trainingKindLineText,
  trainingLevelLineText,
  trainingModesText,
  trainingNoteText,
  trainingResultStripText,
  type TrainingTranslate,
} from "./trainingText";

// Test support: a translator that answers with the English words the catalog
// has, so component tests read like the screen without a provider.
const WORDS: Record<string, string> = {
  "bet.back": "Change my question",
  "bet.hedge1": "No idea, but…",
  "bet.hedge2": "I think…",
  "bet.hedge3": "Pretty sure…",
  "bet.hedge4": "No doubt,",
  "bet.hedgeGroup": "How you say it (how sure you are)",
  "bet.hintAsk": "Ask for a hint",
  "bet.hintMore": "Want another one?",
  "bet.hintOffer": "If you don't know where to start, there's a hint.",
  "bet.hintShow": "Show hint {n} of 3",
  "bet.hintsUsed": "You've used all 3 hints.",
  "bet.hintGiven": "Hint {n} of 3",
  "bet.hintWorking": "Preparing your hint…",
  "bet.hintFailed": "We couldn't prepare the hint. None was used; try again.",
  "bet.holdHedge": "Pick how you say it: “No idea, but…”, “I think…”, “Pretty sure…” or “No doubt,”.",
  "bet.holdHint": "To ask for a hint, first write your position, even with doubt: “No idea, but…”.",
  "bet.holdText": "To see the answer, write your full position: what you think follows and why.",
  "bet.label": "Your position",
  "bet.meter0": "One or two lines: what follows and why.",
  "bet.meter1": "Keep going: say what follows and why.",
  "bet.meter2": "Almost: add the why.",
  "bet.meter3": "Good. Pick how you say it (above).",
  "bet.meter4": "Ready.",
  "bet.placeholder": "E.g.: I think it does, because…",
  "bet.private": "Only you and your mentor",
  "bet.progress": "How complete your position is",
  "bet.reveal": "See the answer",
  "bet.title": "Before you see the answer: what would you say?",
  "bet.titleVoluntary": "Your position, because you chose to state it",
  "bet.whyLocal": "Write what you think follows and why. This chat is kept only on this device: there will be no comparison and your mentor won't see it. Writing it anyway helps you think before you read.",
  "bet.roundTitle": "Answer the objection: how do you defend your position?",
  "bet.roundWhy": "Opposing counsel objected to your position. Write how you defend it. There is no comparison per turn: when you close the round you see how it went.",
  "bet.roundReveal": "Send my answer",
  "bet.notReview": "It was a review task",
  "bet.switchedToReview": "Done: it is a review task. Showing the answer…",
  "bet.composerHeld": "Your question was sent. Set your position above.",
  "bet.notReviewWhy": "If you asked LiTT to check something, you don't need to set a position: LiTT shows the answer as it is.",
  "bet.notReviewFailed": "Couldn't switch it to a review task. Try again or set your position.",
  "bet.saveFailed": "Your position could not be saved. Check that it is complete and try again.",
  "bet.sendNoteHeld": "When you send, LiTT starts preparing the answer and, meanwhile, asks for your position. You'll see it once you set it.",
  "bet.workingPreparing": "LiTT is already working on your question. Write what you think follows and why; once you set it you'll see the answer and where you matched.",
  "bet.workingReady": "The answer is ready. Set your position and you'll see it right away.",
  "bet.workingSaved": "Position saved. Showing the answer…",
  "bet.workflowRun.title": "Before you see what LiTT prepares: what should it say?",
  "bet.workflowRun.workingPreparing": "LiTT is already preparing the workflow's work. Write what it should say and what you rely on, in a line or two; once you set your position you'll see the result and where you matched.",
  "bet.workflowRun.workingReady": "The work is ready. Set your position and you'll see it right away.",
  "bet.workflowRun.workingSaved": "Position saved. Showing the work…",
  "bet.why": "Write what you think follows and why. When you send it, LiTT answers and then you'll see where you matched and what you missed.",
  "strip.region": "Your position against the answer",
  "strip.show": "See where",
  "strip.hide": "Hide",
  "strip.pending": "LiTT is comparing your position with the answer…",
  "strip.failed": "Your position couldn't be compared with the answer.",
  "strip.roundReady": "How the round went",
  "strip.roundPending": "LiTT is looking at how the round went…",
  "strip.roundFailed": "Couldn't tell how the round went.",
  "strip.ready": "LiTT compared your position with the answer.",
  "strip.lineCoincide": "You matched.",
  "strip.lineCoincideSolid": "You matched, with solid support.",
  "strip.lineCoincideWeak": "You matched, with weak support.",
  "strip.lineCoincideWrong": "You matched, but on something that doesn't support it.",
  "strip.lineParcial": "You matched in part.",
  "strip.lineParcialBasis": "You matched in the conclusion, not in the support.",
  "strip.missing": "What you missed:",
  "strip.nextStep": "What to do:",
  "strip.lineNoCoincide": "You didn't match this time.",
  "level.l2Line": "Level 2: you already stated your position in this chat, so LiTT answers right away.",
  "level.l2OptIn": "State my position anyway",
  "kind.criterionDirectTitle": "Judgment question: at level 2 LiTT answers right away",
  "kind.criterionTitle": "Judgment question: LiTT will ask for your position",
  "kind.reviewTitle": "Review task: no position needed",
  "kind.toCriterion": "It's a judgment question",
  "kind.toReview": "It's a review task",
  "kind.consultationTitle": "Consultation: no position needed",
  "kind.consultationWhy": "It asks about the table, not for your judgment.",
  "kind.consultationWhyLookup": "It looks a fact up; it does not ask for your judgment.",
  "kind.toConsultation": "It's a consultation",
  "review.actionsSave": "save your decision",
  "review.addNote": "Add a note",
  "review.cancel": "Cancel",
  "review.correct": "Correct",
  "review.doneTitle": "Done.",
  "review.editNote": "Edit note",
  "review.localOnly": "This chat lives only on this device, so your decisions are not saved and your mentor won't see them. They are lost if you close or reload.",
  "review.noteLabel": "Your note",
  "review.notePlaceholder": "Optional. What you saw in the document.",
  "review.mentorAgree": "Your mentor: rightly dismissed.",
  "review.mentorNote": "Your mentor's note",
  "review.mentorWasError": "Your mentor: it was an error.",
  "review.notError": "Not an error",
  "review.other": "Other",
  "review.pending": "You can keep using the chat. Anything you don't review shows up for your mentor as “not reviewed”.",
  "review.pendingLocal": "You can keep using the chat. Check each finding against the document.",
  "review.preparing": "LiTT is preparing the findings…",
  "review.private": "Only you and your mentor",
  "review.saveNote": "Save note",
  "review.sealed": "Anything you draft from this stays sealed until your mentor approves it.",
  "review.title": "LiTT's findings",
  "review.unparsed": "LiTT couldn't prepare the list of findings. Check its answer above against the documents.",
  "review.why": "AI makes mistakes too. Check each one against the document: confirm what you verified and dismiss what isn't an error.",
  "modes.closeButton": "Close the round",
  "modes.closeExplain": "See which objections you held.",
  "modes.closeMessage": "I'm closing the round.",
  "modes.counterpartArmed": "Write how you want to defend your position and press Send.",
  "modes.counterpartArmedCancel": "Never mind",
  "modes.roundPlaceholder": "Answer the objection…",
  "modes.counterpartButton": "Test it against the counterparty's lawyer",
  "modes.counterpartExplain": "The AI plays the other side.",
  "modes.counterpartFull": "This round already had three turns.",
  "modes.counterpartOffer": "Optional: test your position against the counterparty's lawyer",
  "modes.counterpartWhat": "What is this?",
  "modes.hintButton": "Ask for a hint",
  "modes.hintExplain": "A hint never gives the answer.",
  "modes.more": "More ways to practice",
  "modes.hintsDone": "You already asked for all three hints.",
  "modes.needsQuestion": "Write your question and press it again.",
  "modes.region": "Help for this turn",
  "modes.rungState.next": "next",
  "modes.rungState.pending": "pending",
  "modes.rungState.used": "used",
  "modes.rungs.focus": "Focus",
  "modes.rungs.review": "What to review",
  "modes.rungs.where": "Where to look",
  "modes.rungsLabel": "Rungs of the hint ladder",
  noComparison: "No comparison: this chat is only on this device. To get one, save chats in the cloud in Settings.",
  noteCloseHeading: "How the round went",
  noteModeCounterpartClose: "Close of the round",
  "confidenceLevels.guess": "Almost a guess",
  "confidenceLevels.doubt": "I doubt it",
  "confidenceLevels.fairlySure": "Fairly sure",
  "confidenceLevels.sure": "Sure",
  "foundations.solid": "solid",
  "foundations.weak": "weak",
  "foundations.wrong": "wrong",
  noteAttemptHeading: "The position you sent",
  noteContrastFailed: "The contrast couldn't be generated",
  noteContrastHeading: "Contrast with your position",
  noteContrastPending: "Generating contrast…",
  noteNotDelivered: "Not delivered",
  notePrivacy: "Private: only you and your mentor see this",
  noteQuestionHeading: "To sharpen your judgement · optional",
  noteQuestionExplain: "This is not a new query. If you answer it, your answer is saved with this note and your mentor reads it. You don't have to answer it to keep using the chat.",
  "noteFoundationWhy.weak": "Your conclusion matches, but the reason you gave isn't enough to support it. The question below helps you review it.",
  "noteFoundationWhy.wrong": "Your conclusion matches, but you rested it on something that doesn't support it. The question below helps you find it.",
  answerOpen: "Answer here",
  answerOpenLabel: "Answer the question about your basis here",
  answerLabel: "Your answer to this question",
  answerHelp: "A few lines are enough.",
  answerSave: "Save answer",
  answerSaving: "Saving…",
  answerCancel: "Cancel",
  answerEmpty: "Write your answer to save it, or press Cancel.",
  answerSaved: "Answer saved. Your mentor will see it in your review.",
  answerEdit: "Edit",
  answerEditLabel: "Edit your answer to the question about your basis",
  noteRegion: "Private training notes",
  noteRightForWrongReason: "Right for the wrong reason.",
  noteVerdictHeading: "Match with the answer, per the AI contrast:",
  noteVerdictHeadingByMentor: "Match with the answer, per your mentor:",
  "verdicts.coincide": "Matches",
  "verdicts.noCoincide": "Doesn't match",
  "verdicts.parcial": "Partly matches",
};

export const fakeTranslate: TrainingTranslate = (key, values) => {
  const name = key.replace("training.criterion.turn.", "").replace("training.criterion.", "");
  switch (name) {
    case "bet.hintGiven":
      return `Hint ${values?.n} of 3`;
    case "bet.hintShow":
      return `Show hint ${values?.n} of 3`;
    case "modes.hintNext":
      return `Next: hint ${values?.level} of 3, ${values?.name}.`;
    case "modes.counterpartStatus":
      return `Turn ${values?.step} of 3.`;
    case "noteModeHint":
      return `Hint ${values?.step} of 3`;
    case "noteModeCounterpart":
      return `Round, turn ${values?.step} of 3`;
    case "noteConfidence":
      return `Your mark: ${values?.level}`;
    case "answerTooShort":
      return `Write at least ${values?.min} characters to save your answer, or press Cancel.`;
    case "noteFoundation":
      return `Basis: ${values?.basis}`;
    case "kind.signalFiles":
      return `${values?.n} ${values?.n === 1 ? "document" : "documents"}`;
    case "kind.signalWord":
      return `“${values?.word}”`;
    case "kind.signalsAnd":
      return `${values?.files} and ${values?.words}`;
    case "kind.judgmentWhyRules":
      return `LiTT suggests it because of ${values?.words}.`;
    case "kind.reviewWhyRules":
      return `LiTT suggests it because of ${values?.signals}.`;
    case "review.decisionGroup":
      return `Your review of finding ${values?.n}`;
    case "review.progress":
      return `Reviewed ${values?.done} of ${values?.total}`;
    case "review.source":
      return `Source: ${values?.src}`;
    case "review.noteMax":
      return `Up to ${values?.max} characters.`;
    case "review.doneBody":
      return `You confirmed ${values?.c}, dismissed ${values?.d} and marked ${values?.o} as “Other”. Your mentor will see your decisions in your review.`;
    case "review.doneBodyLocal":
      return `You confirmed ${values?.c}, dismissed ${values?.d} and marked ${values?.o} as “Other”. These decisions were not saved.`;
    case "modes.counterpartReply":
      return `Reply to the counterparty (turn ${values?.step} of 3)`;
    case "passToday":
      return `today until ${(values?.end as Date).toISOString()}`;
    case "passLater":
      return `later until ${(values?.end as Date).toISOString()}`;
    default:
      return WORDS[name] ?? `?${name}`;
  }
};

export const modesText = trainingModesText(fakeTranslate);
export const noteText = trainingNoteText(fakeTranslate);
export const answerText = noteText.answer;
export const kindLineText = trainingKindLineText(fakeTranslate);
export const levelLineText = trainingLevelLineText(fakeTranslate);
export const findingsLabels = trainingFindingsLabels(fakeTranslate);
export const betText = trainingBetText(fakeTranslate);
export const stripText = trainingResultStripText(fakeTranslate);
