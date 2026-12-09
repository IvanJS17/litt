declare module "heic-convert" {
  /** Decodes a HEIC/HEIF picture and encodes it again (pure JavaScript and WebAssembly, no native library). */
  export default function convert(options: { buffer: Uint8Array; format: "JPEG" | "PNG"; quality?: number }): Promise<ArrayBuffer>;
}
