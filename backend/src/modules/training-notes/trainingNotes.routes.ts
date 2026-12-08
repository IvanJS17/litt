// GET /training-notes/chats/:chatId — a pasante's private notes on a chat;
// PUT /training-notes/:noteId/foundation-answer — the author answers, in the
// note, the question about their basis (docs/training.md);
// POST /training-notes/hints — a hint asked from the card, with no chat turn;
// GET /training-notes/chats/:chatId/hints — the hints the card already gave (a reload shows them again);
// PUT /training-notes/turns/:messageId/attempt — the author gives, after the
// question was sent, the stance the turn owed («Mientras LiTT trabaja»).
// PUT /training-notes/turns/:messageId/kind — the author says a held turn was a
// review task (the way out of a turn read as a judgment question).
// Thin handlers: parse, call the facade, map the result.

import { Router } from "express";
import { sendServiceFailure } from "../../lib/serviceResult";
import { createServerSupabase } from "../../lib/supabase";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth } from "../../middleware/auth";
import { askTrainingHint, getChatTurnNotes, listCardHints, putFoundationAnswer, putTurnAttempt, putTurnKind } from "./trainingNotes.service";

export const trainingNotesRouter = Router();

trainingNotesRouter.get("/chats/:chatId", requireAuth, asyncRoute(async (req, res) => {
    const result = await getChatTurnNotes(createServerSupabase(), {
        actorId: res.locals.userId as string,
        actorEmail: (res.locals.userEmail as string | undefined) ?? null,
        chatId: String(req.params.chatId),
        messageId: typeof req.query.message_id === "string" ? req.query.message_id : null,
    });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

trainingNotesRouter.get("/chats/:chatId/hints", requireAuth, asyncRoute(async (req, res) => {
    const result = await listCardHints(createServerSupabase(), {
        actorId: res.locals.userId as string,
        actorEmail: (res.locals.userEmail as string | undefined) ?? null,
        chatId: String(req.params.chatId),
    });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

trainingNotesRouter.put("/turns/:messageId/attempt", requireAuth, asyncRoute(async (req, res) => {
    const result = await putTurnAttempt(createServerSupabase(), {
        actorId: res.locals.userId as string,
        actorEmail: (res.locals.userEmail as string | undefined) ?? null,
        messageId: req.params.messageId,
        body: req.body,
    });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

trainingNotesRouter.put("/turns/:messageId/kind", requireAuth, asyncRoute(async (req, res) => {
    const result = await putTurnKind(createServerSupabase(), {
        actorId: res.locals.userId as string,
        actorEmail: (res.locals.userEmail as string | undefined) ?? null,
        messageId: req.params.messageId,
        body: req.body,
    });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

// A hint from inside the card: no chat turn, one rung of the same ladder (docs/training.md, "Hints without a turn").
trainingNotesRouter.post("/hints", requireAuth, asyncRoute(async (req, res) => {
    const result = await askTrainingHint(createServerSupabase(), {
        actorId: res.locals.userId as string,
        actorEmail: (res.locals.userEmail as string | undefined) ?? null,
        body: req.body,
    });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

trainingNotesRouter.put("/:noteId/foundation-answer", requireAuth, asyncRoute(async (req, res) => {
    const result = await putFoundationAnswer(createServerSupabase(), {
        actorId: res.locals.userId as string,
        actorEmail: (res.locals.userEmail as string | undefined) ?? null,
        noteId: req.params.noteId,
        body: req.body,
    });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
}));

trainingNotesRouter.use(routerErrorHandler("[training-notes]"));
