// Express routers for LiTT training layer 2 «Supervisión» (docs/training.md).
//
//   /training/me/supervision?org_id=        what my mentor sees of me there
//   /orgs/:orgId/training/pupils/:userId/works
//       GET                                 my pupil's works and reviews
//       POST   /:surface/:chatId/review     generate or regenerate a review
//       PUT    /:surface/:chatId/review/reviewed   mark it reviewed (the review and the verification turns)
//       GET    /:surface/:chatId/findings  the findings of a verification work
//   /orgs/:orgId/training/pupils/:userId/findings/:findingId/verdict
//       PUT                                 «Bien descartado» / «Sí era error»
//   /orgs/:orgId/training/pupils/:userId/verification-allowed
//       PUT                                 «Puede marcar tareas de revisión y consultas»
//   /orgs/:orgId/training/pupils/:userId/passes
//       GET | POST                          urgency passes (GET ?project_ids= also
//                                           says which of them can be granted)
//       DELETE /:passId                     revoke one
//   /orgs/:orgId/training/pupils/:userId/defenses
//       GET | POST                          oral defenses
//       POST   /:defenseId/questions        generate the five questions
//       PUT    /:defenseId/outcome          record the outcome, once
//   /orgs/:orgId/training/pupils/:userId/promotion
//       GET | POST                          proposals; accept one
//
// The /orgs routes are the pupil's current mentor's only. Thin handlers:
// parse, call the facade, map the ServiceResult.

import type { TrainingDefenseQuestionsBody, TrainingWorkReviewBody } from "@mike/contracts";
import { Router, type Request, type Response } from "express";
import { sendServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth } from "../../middleware/auth";
import {
    acceptPromotion,
    createDefense,
    generateDefenseQuestions,
    generateWorkReview,
    getMySupervision,
    getPromotion,
    snoozeLevelSuggestion,
    listDefenses,
    recordDefenseOutcome,
    grantUrgencyPass,
    listPupilWorks,
    listUrgencyPasses,
    markWorkReviewed,
    readPupilWorkFindings,
    revokeUrgencyPass,
    setFindingVerdict,
    setVerificationAllowed,
} from "./trainingSupervision.service";

function send<T>(res: Response, result: ServiceResult<T>, status = 200) {
    if (!result.ok) return void sendServiceFailure(res, result);
    if (result.data === null) return void res.status(204).send();
    res.status(status).json(result.data);
}

function mentorOf(req: Request, res: Response) {
    return {
        actorId: res.locals.userId as string,
        actorEmail: (res.locals.userEmail as string | undefined) ?? null,
        orgId: String(req.params.orgId),
        traineeId: String(req.params.userId),
    };
}

export const trainingSupervisionRouter = Router();

trainingSupervisionRouter.get("/me/supervision", requireAuth, asyncRoute(async (req, res) => {
    send(res, await getMySupervision(createServerSupabase(), {
        userId: res.locals.userId as string,
        userEmail: (res.locals.userEmail as string | undefined) ?? null,
        orgId: req.query.org_id,
    }));
}));

trainingSupervisionRouter.use(routerErrorHandler("[training-supervision]"));

/** Mounted at /orgs/:orgId/training/pupils/:userId/works. */
export const pupilWorksRouter = Router({ mergeParams: true });

pupilWorksRouter.get("/", requireAuth, asyncRoute(async (req, res) => {
    send(res, await listPupilWorks(createServerSupabase(), mentorOf(req, res)));
}));

pupilWorksRouter.post("/:surface/:chatId/review", requireAuth, asyncRoute(async (req, res) => {
    const body = (req.body ?? {}) as TrainingWorkReviewBody;
    send(res, await generateWorkReview(createServerSupabase(), {
        ...mentorOf(req, res),
        surface: req.params.surface,
        chatId: req.params.chatId,
        credentialRef: body.credential_ref,
    }));
}));

pupilWorksRouter.put("/:surface/:chatId/review/reviewed", requireAuth, asyncRoute(async (req, res) => {
    send(res, await markWorkReviewed(createServerSupabase(), {
        ...mentorOf(req, res),
        surface: req.params.surface,
        chatId: req.params.chatId,
    }));
}));

pupilWorksRouter.get("/:surface/:chatId/findings", requireAuth, asyncRoute(async (req, res) => {
    send(res, await readPupilWorkFindings(createServerSupabase(), {
        ...mentorOf(req, res),
        surface: req.params.surface,
        chatId: req.params.chatId,
    }));
}));

pupilWorksRouter.use(routerErrorHandler("[training-supervision]"));

/** Mounted at /orgs/:orgId/training/pupils/:userId/findings. */
export const pupilFindingsRouter = Router({ mergeParams: true });

pupilFindingsRouter.put("/:findingId/verdict", requireAuth, asyncRoute(async (req, res) => {
    send(res, await setFindingVerdict(createServerSupabase(), {
        ...mentorOf(req, res),
        findingId: req.params.findingId,
        body: req.body,
    }));
}));

pupilFindingsRouter.use(routerErrorHandler("[training-supervision]"));

/** Mounted at /orgs/:orgId/training/pupils/:userId/verification-allowed. */
export const pupilVerificationAllowedRouter = Router({ mergeParams: true });

pupilVerificationAllowedRouter.put("/", requireAuth, asyncRoute(async (req, res) => {
    send(res, await setVerificationAllowed(createServerSupabase(), { ...mentorOf(req, res), body: req.body }));
}));

pupilVerificationAllowedRouter.use(routerErrorHandler("[training-supervision]"));

/** Mounted at /orgs/:orgId/training/pupils/:userId/passes. */
export const pupilPassesRouter = Router({ mergeParams: true });

pupilPassesRouter.get("/", requireAuth, asyncRoute(async (req, res) => {
    // ?project_ids=a,b,c: the matters the selector is choosing among.
    const asked = typeof req.query.project_ids === "string" ? req.query.project_ids : null;
    send(res, await listUrgencyPasses(createServerSupabase(), {
        ...mentorOf(req, res),
        projectIds: asked === null ? undefined : asked.split(",").filter(Boolean),
    }));
}));

pupilPassesRouter.post("/", requireAuth, asyncRoute(async (req, res) => {
    send(res, await grantUrgencyPass(createServerSupabase(), {
        ...mentorOf(req, res),
        body: req.body,
    }), 201);
}));

pupilPassesRouter.delete("/:passId", requireAuth, asyncRoute(async (req, res) => {
    send(res, await revokeUrgencyPass(createServerSupabase(), {
        ...mentorOf(req, res),
        passId: req.params.passId,
    }));
}));

pupilPassesRouter.use(routerErrorHandler("[training-supervision]"));

/** Mounted at /orgs/:orgId/training/pupils/:userId/defenses. */
export const pupilDefensesRouter = Router({ mergeParams: true });

pupilDefensesRouter.get("/", requireAuth, asyncRoute(async (req, res) => {
    send(res, await listDefenses(createServerSupabase(), mentorOf(req, res)));
}));

pupilDefensesRouter.post("/", requireAuth, asyncRoute(async (req, res) => {
    send(res, await createDefense(createServerSupabase(), { ...mentorOf(req, res), body: req.body }), 201);
}));

pupilDefensesRouter.post("/:defenseId/questions", requireAuth, asyncRoute(async (req, res) => {
    const body = (req.body ?? {}) as TrainingDefenseQuestionsBody;
    send(res, await generateDefenseQuestions(createServerSupabase(), {
        ...mentorOf(req, res),
        defenseId: req.params.defenseId,
        credentialRef: body.credential_ref,
    }));
}));

pupilDefensesRouter.put("/:defenseId/outcome", requireAuth, asyncRoute(async (req, res) => {
    send(res, await recordDefenseOutcome(createServerSupabase(), {
        ...mentorOf(req, res),
        defenseId: req.params.defenseId,
        body: req.body,
    }));
}));

pupilDefensesRouter.use(routerErrorHandler("[training-supervision]"));

/** Mounted at /orgs/:orgId/training/pupils/:userId/promotion. */
export const pupilPromotionRouter = Router({ mergeParams: true });

pupilPromotionRouter.get("/", requireAuth, asyncRoute(async (req, res) => {
    send(res, await getPromotion(createServerSupabase(), mentorOf(req, res)));
}));

pupilPromotionRouter.post("/", requireAuth, asyncRoute(async (req, res) => {
    send(res, await acceptPromotion(createServerSupabase(), { ...mentorOf(req, res), body: req.body }));
}));

// «Ahora no» on a level suggestion: hides it until 5 new attempts.
pupilPromotionRouter.post("/level-snooze", requireAuth, asyncRoute(async (req, res) => {
    send(res, await snoozeLevelSuggestion(createServerSupabase(), { ...mentorOf(req, res), body: req.body }));
}));

pupilPromotionRouter.use(routerErrorHandler("[training-supervision]"));
