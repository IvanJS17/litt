/**
 * Vocabulary of the client library (docs/client-library.md): the document
 * versions a lawyer of a retainer matter marks as "for the client". Pure.
 */

/** A person in training does not mark, unmark or list the library (403). */
export const CLIENT_LIBRARY_TRAINEE_CODE = "client_library_trainee";
/** Only a retainer (iguala) matter has a client library (409). */
export const CLIENT_LIBRARY_NOT_RETAINER_CODE = "client_library_not_retainer";
/** A mark is for the document's CURRENT version; another one is refused (409). */
export const CLIENT_LIBRARY_VERSION_NOT_CURRENT_CODE = "client_library_version_not_current";
/** An archived matter takes no new marks (409). */
export const CLIENT_LIBRARY_MATTER_ARCHIVED_CODE = "client_library_matter_archived";

export type ClientLibraryActor = {
  userId: string;
  userEmail?: string | null;
  projectId: unknown;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
