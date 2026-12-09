import { Router, type Request, type Response } from "express";

import { requireAuth, requireMfaIfEnrolled } from "../../middleware/auth";
import { createServerSupabase } from "../../lib/supabase";
import { sendServiceFailure } from "../../lib/serviceResult";
import type { AuthenticatedIdentity } from "../../lib/recovery/identity/authStateMatrix";
import {
  createRetainerMatter,
  readRetainerTeamSetup,
  setMatterTeam,
} from "./matters.create";
import {
  assignMatterOwner,
  DRIVE_FOLDER_ID_PATTERN,
  listMattersWithoutOwner,
  readMatterDriveFolder,
  setMatterRetainer,
  updateMatterDriveFolder,
} from "./matters.service";

export const matterSettingsRouter = Router({ mergeParams: true });

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVALID_FOLDER = {
  code: "invalid_drive_folder_id",
  detail: "Invalid Drive folder ID.",
};

function identityOf(res: Response): AuthenticatedIdentity | null {
  const identity = res.locals.authenticatedIdentity;
  if (typeof identity !== "object" || identity === null) return null;
  const candidate = identity as { user_id?: unknown };
  if (typeof candidate.user_id !== "string") return null;
  return identity as AuthenticatedIdentity;
}

function opaqueNotFound(res: Response) {
  return res.status(404).json({ code: "not_found", detail: "Not found." });
}

function requestIds(
  req: Request,
): { projectId: string; matterId: string } | null {
  const projectId = String(req.params.projectId);
  const matterId = String(req.params.matterId);
  if (!UUID_RE.test(projectId) || !UUID_RE.test(matterId)) return null;
  return { projectId, matterId };
}

function requestedFolder(
  body: unknown,
): { value: string | null } | { invalid: true } {
  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    !Object.hasOwn(body, "drive_folder_id")
  )
    return { invalid: true };
  const value = (body as { drive_folder_id?: unknown }).drive_folder_id;
  if (value === null) return { value: null };
  if (typeof value !== "string") return { invalid: true };
  const folder = value.trim();
  if (folder === "") return { value: null };
  return DRIVE_FOLDER_ID_PATTERN.test(folder)
    ? { value: folder }
    : { invalid: true };
}

function actorOf(res: Response) {
  return {
    userId: res.locals.userId as string,
    userEmail: (res.locals.userEmail as string | undefined) ?? null,
  };
}

function teamOf(body: unknown): unknown {
  return typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as { team?: unknown }).team
    : undefined;
}

/** What the team step shows: who is proposed for a new iguala's team, or the team of the matter (docs/matter-requests.md). */
matterSettingsRouter.get("/team-setup", requireAuth, async (req, res) => {
  const result = await readRetainerTeamSetup(createServerSupabase(), {
    ...actorOf(res),
    projectId: req.params.projectId,
  });
  if (!result.ok) return sendServiceFailure(res, result);
  return res.json(result.data);
});

/** Make the asunto an iguala: its private matter, its team and the retainer mark, in one transaction. */
matterSettingsRouter.post("/retainer", requireAuth, requireMfaIfEnrolled, async (req, res) => {
  const result = await createRetainerMatter(createServerSupabase(), {
    ...actorOf(res),
    projectId: req.params.projectId,
    team: teamOf(req.body),
  });
  if (!result.ok) return sendServiceFailure(res, result);
  return res.status(201).json(result.data);
});

/** Replace the team of the matter (its active owner). */
matterSettingsRouter.put("/:matterId/team", requireAuth, requireMfaIfEnrolled, async (req, res) => {
  const result = await setMatterTeam(createServerSupabase(), {
    ...actorOf(res),
    projectId: req.params.projectId,
    matterId: req.params.matterId,
    team: teamOf(req.body),
  });
  if (!result.ok) return sendServiceFailure(res, result);
  return res.json(result.data);
});

matterSettingsRouter.get("/:matterId/drive-folder", requireAuth, async (req, res) => {
  const ids = requestIds(req);
  if (!ids) return opaqueNotFound(res);
  const identity = identityOf(res);
  if (!identity) return opaqueNotFound(res);
  const result = await readMatterDriveFolder(createServerSupabase(), {
    project_id: ids.projectId,
    matter_id: ids.matterId,
    identity,
  });
  if (!result.ok) return sendServiceFailure(res, result);
  return res.json(result.data);
});

matterSettingsRouter.patch(
  "/:matterId/drive-folder",
  requireAuth,
  requireMfaIfEnrolled,
  async (req, res) => {
    const ids = requestIds(req);
    if (!ids) return opaqueNotFound(res);
    const folder = requestedFolder(req.body);
    if ("invalid" in folder) return res.status(400).json(INVALID_FOLDER);
    const identity = identityOf(res);
    if (!identity) return opaqueNotFound(res);
    const result = await updateMatterDriveFolder(createServerSupabase(), {
      project_id: ids.projectId,
      matter_id: ids.matterId,
      identity,
      drive_folder_id: folder.value,
    });
    if (!result.ok) return sendServiceFailure(res, result);
    return res.json(result.data);
  },
);

/** Mark or unmark a matter as a retainer (the matter owner; docs/matter-requests.md). */
matterSettingsRouter.put(
  "/:matterId/retainer",
  requireAuth,
  requireMfaIfEnrolled,
  async (req, res) => {
    const body: unknown = req.body;
    const result = await setMatterRetainer(createServerSupabase(), {
      userId: res.locals.userId as string,
      userEmail: (res.locals.userEmail as string | undefined) ?? null,
      projectId: req.params.projectId,
      matterId: req.params.matterId,
      isRetainer:
        typeof body === "object" && body !== null && !Array.isArray(body)
          ? (body as { is_retainer?: unknown }).is_retainer
          : undefined,
    });
    if (!result.ok) return sendServiceFailure(res, result);
    return res.json(result.data);
  },
);

/**
 * Matters of a firm, for its owners and admins: those without an active
 * owner (no titles), and naming a matter's owner.
 */
export const mattersRouter = Router();

const INVALID_REQUEST = {
  code: "invalid_request",
  detail: "Invalid request.",
};

mattersRouter.get("/without-owner", requireAuth, async (req, res) => {
  const orgId = typeof req.query.org === "string" ? req.query.org : "";
  if (!UUID_RE.test(orgId)) return res.status(400).json(INVALID_REQUEST);
  const result = await listMattersWithoutOwner(createServerSupabase(), {
    actorId: res.locals.userId as string,
    orgId,
  });
  if (!result.ok) return sendServiceFailure(res, result);
  return res.json({ matters: result.data });
});

mattersRouter.post(
  "/:matterId/owner",
  requireAuth,
  requireMfaIfEnrolled,
  async (req, res) => {
    const matterId = String(req.params.matterId);
    if (!UUID_RE.test(matterId)) return opaqueNotFound(res);
    const body: unknown = req.body;
    const userId =
      typeof body === "object" && body !== null && !Array.isArray(body)
        ? (body as { user_id?: unknown }).user_id
        : undefined;
    if (typeof userId !== "string" || !UUID_RE.test(userId))
      return res.status(400).json(INVALID_REQUEST);
    const result = await assignMatterOwner(createServerSupabase(), {
      actorId: res.locals.userId as string,
      matterId,
      targetUserId: userId,
    });
    if (!result.ok) return sendServiceFailure(res, result);
    return res.json(result.data);
  },
);
