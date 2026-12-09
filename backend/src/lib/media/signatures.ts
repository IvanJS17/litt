/**
 * The first bytes of a picture or a recording must fit the type its name claims (docs/media.md). A quick check
 * that a file is what it says, before anything is stored or sent to a model; it does not make a file safe
 * (decoding a HEIC picture runs in the isolated extraction process, never in the API).
 */

const ascii = (bytes: Uint8Array, from: number, text: string): boolean => {
  if (bytes.length < from + text.length) return false;
  for (let index = 0; index < text.length; index += 1) if (bytes[from + index] !== text.charCodeAt(index)) return false;
  return true;
};
const starts = (bytes: Uint8Array, ...signature: number[]): boolean => signature.every((byte, index) => bytes[index] === byte);

/** HEIF brands a phone's picture carries (the box `ftyp` at byte 4). */
const HEIF_BRANDS = ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"];

export const isHeicExtension = (extension: string): boolean => extension === "heic" || extension === "heif";

export function mediaFitsItsType(extension: string, bytes: Uint8Array): boolean {
  switch (extension) {
    case "jpg":
    case "jpeg":
      return starts(bytes, 0xff, 0xd8, 0xff);
    case "png":
      return starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "webp":
      return ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP");
    case "heic":
    case "heif":
      return ascii(bytes, 4, "ftyp") && HEIF_BRANDS.some((brand) => ascii(bytes, 8, brand));
    case "ogg":
    case "opus":
      return ascii(bytes, 0, "OggS");
    case "m4a":
      return ascii(bytes, 4, "ftyp");
    case "mp3":
      return ascii(bytes, 0, "ID3") || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0);
    case "wav":
      return ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WAVE");
    default:
      return false;
  }
}
