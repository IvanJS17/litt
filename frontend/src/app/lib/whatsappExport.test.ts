import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { readWhatsappExport, WHATSAPP_CHAT_MAX_CHARS, WHATSAPP_EXPORT_MAX_BYTES } from "./whatsappExport";

async function zipOf(files: Record<string, string>, name = "Chat de WhatsApp - Ana.zip") {
    const zip = new JSZip();
    for (const [path, body] of Object.entries(files)) zip.file(path, body);
    return new File([await zip.generateAsync({ type: "arraybuffer" })], name);
}

describe("readWhatsappExport", () => {
    it("turns an iPhone's export into a folder: the conversation in its own words and its attachments", async () => {
        const entries = await readWhatsappExport(
            await zipOf({
                "_chat.txt":
                    "\ufeff[05/03/24, 14:02:11] Ana: Buen día\r\nVa el contrato\r\n\u200e[05/03/24, 2:03:00\u202fp.\u00a0m.] Luis: \u200e<adjunto: 00000012-contrato.pdf>\r\n",
                "00000012-contrato.pdf": "%PDF",
                "notas.txt": "una lista cualquiera",
                "00000013-VIDEO.mp4": "video",
            }),
        );
        expect(entries.map((entry) => entry.relativePath)).toEqual(
            ["Chat de WhatsApp - Ana.md", "00000012-contrato.pdf", "notas.txt", "00000013-VIDEO.mp4"].map((file) => `Chat de WhatsApp - Ana/${file}`),
        );
        expect(await entries[0].file.text()).toBe(
            "# Chat de WhatsApp - Ana\n\n**05/03/24, 14:02:11** Ana: Buen día  \nVa el contrato\n\n**05/03/24, 2:03:00\u202fp.\u00a0m.** Luis: \\<adjunto: 00000012-contrato.pdf>\n",
        );
        expect(await entries[1].file.text()).toBe("%PDF");
        // Not a type LiTT takes: only its name goes on, so the table says it was left out.
        expect(entries[3].file.size).toBe(0);
    });

    it("reads an Android's plain text, and starts another document rather than cut a message", async () => {
        const long = "x".repeat(WHATSAPP_CHAT_MAX_CHARS - 100);
        const entries = await readWhatsappExport(
            new File([`Encabezado\n5/3/24, 2:02 p. m. - Los mensajes están cifrados.\n5/3/24, 14:03 - Ana: ${long}\n5/3/24, 14:04 - Luis: ${"y".repeat(200)}`], ".txt"),
        );
        expect(entries.map((entry) => entry.relativePath)).toEqual(["WhatsApp/WhatsApp.md", "WhatsApp/WhatsApp (2).md"]);
        expect(await entries[0].file.text()).toContain("**5/3/24, 2:02 p. m.** Los mensajes están cifrados.\n\n**5/3/24, 14:03** Ana: x");
        expect(await entries[1].file.text()).toBe(`# WhatsApp\n\n**5/3/24, 14:04** Luis: ${"y".repeat(200)}\n`);
    });

    it("does not open an export too big for the browser, nor unpack one with more files than an upload takes", async () => {
        const big = new File(["x"], "chat.zip");
        Object.defineProperty(big, "size", { value: WHATSAPP_EXPORT_MAX_BYTES + 1 });
        const read = vi.spyOn(big, "arrayBuffer");
        await expect(readWhatsappExport(big)).rejects.toThrow("too large");
        expect(read).not.toHaveBeenCalled();

        const many = Object.fromEntries(Array.from({ length: 501 }, (_, index) => [`${index}.jpg`, ""]));
        await expect(readWhatsappExport(await zipOf({ "_chat.txt": "[05/03/24, 14:02:11] Ana: hola", ...many }))).rejects.toThrow("too many");
    });

    it("refuses a file that is not an exported chat", async () => {
        await expect(readWhatsappExport(await zipOf({ "contrato.pdf": "%PDF" }))).rejects.toThrow();
        await expect(readWhatsappExport(new File(["no es un zip"], "chat.zip"))).rejects.toThrow();
    });
});
