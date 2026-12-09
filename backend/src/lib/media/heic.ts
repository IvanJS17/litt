/**
 * HEIC → JPEG for the pictures a phone sends (docs/media.md). The decoder is third-party code reading a file that
 * came from outside, so it runs in the isolated extraction process with its size, time and memory limits
 * (AGENTS rule 5): when the limits stop it, or the file does not decode, the picture is NOT stored and the
 * caller says so.
 */

import { withBackgroundExtraction } from "../extraction/isolated";

/** Waits for a free parser slot this long before giving up (the caller says «no se pudo convertir»). */
const CONVERT_WAIT_MS = 60_000;

export type HeicConversion = (bytes: Buffer) => Promise<Buffer>;

export const convertHeicToJpeg: HeicConversion = async (bytes) =>
  withBackgroundExtraction({ waitMs: CONVERT_WAIT_MS }, async (extract) => {
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const jpeg = await extract("heicToJpeg", copy, { fileType: "heic" });
    return Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength);
  });
