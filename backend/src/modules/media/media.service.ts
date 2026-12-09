// The facade of the pictures and voice notes module (docs/media.md): reading, transcribing and what the page asks.
export { handleMediaRead, markMediaFailed, mediaKindOf, type MediaDeps } from "./media.read";
export { getDocumentMedia, loadMediaStates, loadMediaView, type MediaView } from "./media.state";
export { unreadLine, readText, IMAGE_TEXT_LABEL, TRANSCRIPT_LABEL, MEDIA_REASONS, MAX_VISION_BYTES, type MediaKind, type MediaReason, type MediaStatus } from "./media.shared";
