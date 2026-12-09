// A phone's HEIC picture is decoded in the bounded parser process, never in the API (AGENTS rule 5): it comes back
// as a JPEG over IPC, a file that is not a picture is refused there, and the limits of the process apply.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stopExtractionProcess } from "../../extraction/isolated";
import { convertHeicToJpeg } from "../heic";
import { mediaFitsItsType } from "../signatures";

beforeEach(() => vi.stubEnv("EXTRACTION_ISOLATION", "on"));
afterEach(async () => {
  await stopExtractionProcess();
  vi.unstubAllEnvs();
});

const tiny = () => readFileSync(join(__dirname, "tiny.heic"));

describe("HEIC → JPEG in the isolated parser", () => {
  it("returns a JPEG for a real HEIC picture", async () => {
    expect(mediaFitsItsType("heic", tiny())).toBe(true);
    const jpeg = await convertHeicToJpeg(tiny());
    expect(mediaFitsItsType("jpg", jpeg)).toBe(true);
    expect(jpeg.byteLength).toBeGreaterThan(200);
  }, 60_000);

  it("refuses bytes that are not a picture, and the next conversion still works", async () => {
    await expect(convertHeicToJpeg(Buffer.from("not a picture at all, just text"))).rejects.toBeTruthy();
    await expect(convertHeicToJpeg(tiny())).resolves.toBeInstanceOf(Buffer);
  }, 60_000);

  it("stops a conversion that exceeds the process memory limit, then recovers on a fresh process", async () => {
    vi.stubEnv("EXTRACTION_MAX_MEMORY_MB", "48");
    await stopExtractionProcess();
    await expect(convertHeicToJpeg(tiny())).rejects.toMatchObject({ name: "ExtractionLimitError" });
    vi.stubEnv("EXTRACTION_MAX_MEMORY_MB", "1024");
    await stopExtractionProcess();
    await expect(convertHeicToJpeg(tiny())).resolves.toBeInstanceOf(Buffer);
  }, 90_000);
});

describe("the signatures of pictures and recordings", () => {
  const cases: [string, Buffer, boolean][] = [
    ["jpg", Buffer.from([0xff, 0xd8, 0xff, 0xe0]), true],
    ["png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), true],
    ["webp", Buffer.from("RIFF\0\0\0\0WEBPVP8 "), true],
    ["ogg", Buffer.from("OggS\0\x02"), true],
    ["opus", Buffer.from("OggS\0\x02"), true],
    ["m4a", Buffer.from("\0\0\0\x20ftypM4A "), true],
    ["mp3", Buffer.from("ID3\x04\0"), true],
    ["mp3", Buffer.from([0xff, 0xfb, 0x90]), true],
    ["wav", Buffer.from("RIFF\0\0\0\0WAVEfmt "), true],
    ["png", Buffer.from([0xff, 0xd8, 0xff]), false],
    ["jpg", Buffer.from("%PDF-1.7"), false],
    ["ogg", Buffer.from("RIFF\0\0\0\0WAVE"), false],
    ["wav", Buffer.from("OggS"), false],
    ["heic", Buffer.from("\0\0\0\x18ftypmp42"), false],
    ["gif", Buffer.from("GIF89a"), false],
  ];
  it.each(cases)("%s fits %j → %s", (ext, bytes, expected) => {
    expect(mediaFitsItsType(ext, bytes)).toBe(expected);
  });
});
