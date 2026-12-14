/**
 * «Enviar borrador al abogado» (`send_draft_to_lawyer` of the client's own MCP, C7-6; docs/mcp-server.md): the client's AI sends a
 * draft the client wrote with it, and it becomes ONE request of the retainer for the lawyers, with the document linked and the title
 * marked as a client's draft not yet reviewed.
 *
 * It acts like every door of the client: for the lawyer who created the client's account (`accountCreator`), who must still be able to write
 * in the matter (`checkIntakeTarget`); when they cannot, nothing is stored and the client is told to contact the firm.
 *
 *   - the bytes are DATA: they are stored as received (`storeClientDraftDocument`: the storage limit is asked first, rule 15) and read later by
 *     the same isolated extraction as any upload (rule 5). Nothing here reads or runs them, and nothing puts them in a prompt;
 *   - one request per file: the intake key is made from the account and the SHA-256 of the bytes, so the same file sent again is the SAME
 *     request, whatever its name or title, and nothing is uploaded a second time. A send that died after making the request and before
 *     linking the document is finished by the repeat, not duplicated;
 *   - bounded: ten new drafts a day per account and thirty per matter (`RATE_LIMIT_CLIENT_MCP_SEND_MAX`, `..._SEND_MATTER_MAX`). A repeat of a
 *     file already sent costs nothing;
 *   - recorded: the request's own history says it came in through `client_mcp`, and an audit row keeps who, which matter and the size,
 *     never the title or the content.
 */

import crypto from "node:crypto";
import type { ClientPortalRequest } from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import { ALLOWED_DOCUMENT_TYPES, documentSuffix } from "../../lib/documentTypes";
import { envInt } from "../../lib/runtimeConfig";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { storeClientDraftDocument } from "../documents/documents.service";
import {
  checkIntakeTarget,
  createIntakeRequest,
  findIntakeRequest,
  getClientDoorRequest,
  linkIntakeDocuments,
  requestHasDocuments,
} from "../requests/requests.service";
import { loadPortalContext } from "./client-library.portal.shared";
import { mexicoCityDay } from "./client-library.mcp";

/** What a client's draft may be: the product's own documents, and no more than this many bytes (one tool call carries it). */
export const CLIENT_DRAFT_MAX_BYTES = 5 * 1024 * 1024;
export const CLIENT_DRAFT_TITLE_MAX = 120;
export const CLIENT_DRAFT_FILENAME_MAX = 255;
/** The title the lawyers see: the client's own words, marked so nobody takes it for reviewed work. */
export const CLIENT_DRAFT_TITLE_PREFIX = "Borrador del cliente (sin revisar): ";

export const CLIENT_DRAFT_TYPE_CODE = "client_draft_type_not_allowed";
export const CLIENT_DRAFT_TOO_LARGE_CODE = "client_draft_too_large";
export const CLIENT_DRAFT_INVALID_CODE = "client_draft_invalid";
export const CLIENT_DRAFT_LIMIT_CODE = "client_draft_limit_reached";
export const CLIENT_DRAFT_UNAVAILABLE_CODE = "client_draft_unavailable";
const STORAGE_FULL_CODE = "storage_quota_exceeded";

const UNIQUE_DAY_MS = 24 * 60 * 60 * 1000;
type Window = { count: number; resetAt: number };
const windows = new Map<string, Window>();
const MAX_WINDOWS = 10_000;

/** Tests only. */
export function resetClientDraftLimits(): void {
  windows.clear();
}

/** Takes one place of a day's bound; false when it is spent. The store is in memory, like the MCP's own budgets. */
function takePlace(key: string, max: number, now: number): boolean {
  if (windows.size >= MAX_WINDOWS) for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
  let window = windows.get(key);
  if (!window || window.resetAt <= now) {
    window = { count: 0, resetAt: now + UNIQUE_DAY_MS };
    windows.set(key, window);
  }
  if (window.count >= max) return false;
  window.count += 1;
  return true;
}

/** The place a refused send gives back: the draft was not sent, so it does not count. */
function giveBack(key: string): void {
  const window = windows.get(key);
  if (window && window.count > 0) window.count -= 1;
}

/** The file's first bytes say the type its name claims (a name alone proves nothing); markdown must be UTF-8 text with no NUL. */
export function bytesMatchType(type: string, bytes: Buffer): boolean {
  const starts = (...head: number[]) => head.every((byte, i) => bytes[i] === byte);
  switch (type) {
    case "pdf":
      return starts(0x25, 0x50, 0x44, 0x46, 0x2d);
    case "docx":
    case "xlsx":
    case "xlsm":
    case "pptx":
      return starts(0x50, 0x4b, 0x03, 0x04);
    case "doc":
    case "xls":
    case "ppt":
      return starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
    case "md":
      if (bytes.includes(0)) return false;
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        return true;
      } catch {
        return false;
      }
    default:
      return false;
  }
}

const cleanLine = (value: string, max: number): string =>
  // eslint-disable-next-line no-control-regex
  [...value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim()].slice(0, max).join("").trim();

export type ClientDraftInput = {
  accountId: string;
  title: unknown;
  filename: unknown;
  /** The file as UTF-8 text (a markdown draft), or as base64: exactly one. */
  content?: unknown;
  contentBase64?: unknown;
  now?: Date;
};

export type SentClientDraft = { id: string; received_on: string; state: ClientPortalRequest["status"] };

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export async function sendClientDraft(db: Db, input: ClientDraftInput): Promise<ServiceResult<SentClientDraft>> {
  try {
    const now = input.now ?? new Date();
    const title = typeof input.title === "string" ? cleanLine(input.title, CLIENT_DRAFT_TITLE_MAX) : "";
    if (!title) return failure("validation", "The draft needs a title.", CLIENT_DRAFT_INVALID_CODE);
    const rawName = typeof input.filename === "string" ? input.filename : "";
    const filename = cleanLine(rawName, CLIENT_DRAFT_FILENAME_MAX);
    if (!filename || /[\\/]/.test(rawName) || filename.startsWith(".")) return failure("validation", "The draft needs a file name with its extension.", CLIENT_DRAFT_INVALID_CODE);
    const type = documentSuffix(filename);
    if (!ALLOWED_DOCUMENT_TYPES.has(type)) return failure("validation", "That type of file is not accepted.", CLIENT_DRAFT_TYPE_CODE);

    const hasText = typeof input.content === "string" && input.content !== "";
    const hasBase64 = typeof input.contentBase64 === "string" && input.contentBase64 !== "";
    if (hasText === hasBase64) return failure("validation", "Send the content as text or as base64, one of them.", CLIENT_DRAFT_INVALID_CODE);
    let bytes: Buffer;
    if (hasBase64) {
      const text = (input.contentBase64 as string).replace(/\s+/g, "");
      // The decoded size is known from the text before anything is allocated.
      if (Math.floor((text.length * 3) / 4) > CLIENT_DRAFT_MAX_BYTES + 2) return failure("validation", "The draft is too large.", CLIENT_DRAFT_TOO_LARGE_CODE);
      if (text.length % 4 !== 0 || !BASE64.test(text)) return failure("validation", "The content is not valid base64.", CLIENT_DRAFT_INVALID_CODE);
      bytes = Buffer.from(text, "base64");
    } else {
      if ((input.content as string).length > CLIENT_DRAFT_MAX_BYTES) return failure("validation", "The draft is too large.", CLIENT_DRAFT_TOO_LARGE_CODE);
      bytes = Buffer.from(input.content as string, "utf8");
    }
    if (bytes.byteLength === 0) return failure("validation", "The draft is empty.", CLIENT_DRAFT_INVALID_CODE);
    if (bytes.byteLength > CLIENT_DRAFT_MAX_BYTES) return failure("validation", "The draft is too large.", CLIENT_DRAFT_TOO_LARGE_CODE);
    if (!bytesMatchType(type, bytes)) return failure("validation", "The file is not what its name says.", CLIENT_DRAFT_INVALID_CODE);

    const context = await loadPortalContext(db, input.accountId, now);
    if (!context) return failure("not_found", "Not found");
    const target = { matterId: context.matterId, projectId: context.projectId, userId: context.actorUserId };
    const access = await checkIntakeTarget(db, target);
    if (!access.ok) {
      if (access.kind === "error") throw access.error;
      // The person the portal acts for cannot write in the matter now: nothing is stored, and the client contacts the firm.
      return failure("conflict", "The draft cannot be sent now. Contact your firm.", CLIENT_DRAFT_UNAVAILABLE_CODE);
    }

    // One request per file of this account, whatever its name.
    const intakeKey = `client_mcp:${crypto.createHash("sha256").update(`${input.accountId}:${crypto.createHash("sha256").update(bytes).digest("hex")}`, "utf8").digest("hex")}`;
    const existingId = await findIntakeRequest(db, context.matterId, intakeKey);
    const finished = existingId !== null && (await requestHasDocuments(db, existingId));
    let requestId = existingId;
    if (!finished) {
      const accountKey = `account:${input.accountId}`;
      const matterKey = `matter:${context.matterId}`;
      if (!takePlace(accountKey, envInt("RATE_LIMIT_CLIENT_MCP_SEND_MAX", 10), now.getTime()))
        return failure("conflict", "Too many drafts today. Try again tomorrow.", CLIENT_DRAFT_LIMIT_CODE);
      if (!takePlace(matterKey, envInt("RATE_LIMIT_CLIENT_MCP_SEND_MATTER_MAX", 30), now.getTime())) {
        giveBack(accountKey);
        return failure("conflict", "Too many drafts today. Try again tomorrow.", CLIENT_DRAFT_LIMIT_CODE);
      }
      const undo = () => {
        giveBack(accountKey);
        giveBack(matterKey);
      };
      let organizationId: string;
      if (requestId === null) {
        const created = await createIntakeRequest(db, {
          ...target,
          title: `${CLIENT_DRAFT_TITLE_PREFIX}${title}`,
          receivedOn: mexicoCityDay(now),
          via: "client_mcp",
          intakeKey,
          preferClientQuery: true,
        });
        if (!created.ok) {
          undo();
          if (created.kind === "error") throw created.error;
          return failure("conflict", "The draft cannot be sent now. Contact your firm.", CLIENT_DRAFT_UNAVAILABLE_CODE);
        }
        requestId = created.data.requestId;
        organizationId = created.data.organizationId;
      } else organizationId = access.data.organizationId;

      const stored = await storeClientDraftDocument(db, { projectId: context.projectId, orgId: organizationId, userId: context.actorUserId, filename, bytes, fileType: type });
      if (!stored.ok) {
        undo();
        if (stored.kind === "error") throw stored.error;
        if (stored.code === STORAGE_FULL_CODE) return failure("conflict", "There is no room left to store the draft. Contact your firm.", CLIENT_DRAFT_UNAVAILABLE_CODE);
        return failure("conflict", "The draft cannot be sent now. Contact your firm.", CLIENT_DRAFT_UNAVAILABLE_CODE);
      }
      const linked = await linkIntakeDocuments(db, { ...target, requestId, documents: [{ documentId: stored.data.document_id, versionId: stored.data.version_id }], via: "client_mcp" });
      if (!linked.ok) {
        if (linked.kind === "error") throw linked.error;
        return failure("conflict", "The draft cannot be sent now. Contact your firm.", CLIENT_DRAFT_UNAVAILABLE_CODE);
      }
      await recordAudit(db, {
        userId: context.actorUserId,
        orgId: organizationId,
        action: "client_mcp.send_draft",
        surface: "mcp",
        projectId: context.projectId,
        documentId: stored.data.document_id,
        detail: { client_account_id: input.accountId, request_id: requestId, file_type: type, size_bytes: bytes.byteLength },
      });
    }

    const shown = await getClientDoorRequest(db, { matterId: context.matterId, requestId: requestId! });
    if (!shown.ok) return shown;
    if (!shown.data) return internalFailure(new Error("The request of a client draft is not one of the client's doors"));
    return ok({ id: shown.data.id, received_on: shown.data.received_on, state: shown.data.status });
  } catch (error) {
    return internalFailure(error);
  }
}
