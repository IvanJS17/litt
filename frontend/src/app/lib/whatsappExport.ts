import { hasSupportedDocumentExtension } from "@mike/client";
import { MAX_DOCUMENTS_PER_DIRECTORY_UPLOAD, type DocumentUploadEntry } from "@/app/lib/documentDirectoryUpload";

/** The most characters of one conversation document, as for a linked group's (backend `documents.whatsapp.ts`). */
export const WHATSAPP_CHAT_MAX_CHARS = 400_000;

/** A larger file is not opened, nor one with more files than an upload takes: all of it is held in the browser's memory. */
export const WHATSAPP_EXPORT_MAX_BYTES = 300 * 1024 * 1024;

// The start of a message: «[05/03/24, 14:02:11] Ana: …» on an iPhone, «5/3/24, 2:02 p. m. - Ana: …» on Android.
// The date stays as the phone wrote it: whether the day or the month goes first depends on that phone.
const STAMP = String.raw`\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4},?\s\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s?[ap]\.?\s?m\.?)?`;
const MESSAGE = new RegExp(String.raw`^(?:\[(${STAMP})\]|(${STAMP}) [-\u2013]) (.*)$`, "i");
const DIRECTION_MARKS = /[\u200e\u200f\u202a-\u202e\ufeff]/g;

/** Each message as Markdown, in the words of the export; empty when the text is not an exported chat. */
function chatMessages(text: string): string[] {
    const messages: string[] = [];
    // `<` would open an HTML tag and hide what follows («<adjunto: foto.jpg>»).
    for (const line of text.replace(DIRECTION_MARKS, "").replaceAll("<", "\\<").split(/\r?\n/)) {
        const found = MESSAGE.exec(line);
        if (found) messages.push(`**${found[1] ?? found[2]}** ${found[3]}`);
        else if (messages.length > 0) messages[messages.length - 1] += `  \n${line}`;
    }
    return messages.map((message) => message.trimEnd());
}

/** The conversation as one Markdown document, or several when it is long; a message is never cut. */
function chatDocuments(name: string, messages: readonly string[]): File[] {
    const parts: string[] = [];
    for (const message of messages) {
        const last = parts.length - 1;
        if (last >= 0 && parts[last].length + message.length < WHATSAPP_CHAT_MAX_CHARS) parts[last] += `\n\n${message}`;
        else parts.push(message);
    }
    return parts.map((part, index) => new File([`# ${name}\n\n${part}\n`], `${name}${index > 0 ? ` (${index + 1})` : ""}.md`));
}

/**
 * The file WhatsApp makes with «Exportar chat» (a .zip, or a .txt without attachments) as a folder to upload: the
 * conversation and its attachments. It is opened here, in the person's browser, so what reaches the server is an ordinary
 * folder upload. Throws when it is not an exported chat, or one too big to open here.
 */
export async function readWhatsappExport(file: File): Promise<DocumentUploadEntry[]> {
    if (file.size > WHATSAPP_EXPORT_MAX_BYTES) throw new Error("WhatsApp export too large to open");
    const name = file.name.replace(/\.(zip|txt)$/i, "").trim() || "WhatsApp";
    let messages: string[] = [];
    const attachments: File[] = [];
    if (/\.txt$/i.test(file.name)) {
        messages = chatMessages(await file.text());
    } else {
        const { default: JSZip } = await import("jszip");
        const inside = Object.values((await JSZip.loadAsync(await file.arrayBuffer())).files).filter((item) => !item.dir);
        if (inside.filter((item) => hasSupportedDocumentExtension(item.name, { media: true })).length > MAX_DOCUMENTS_PER_DIRECTORY_UPLOAD)
            throw new Error("WhatsApp export with too many files");
        // The phone's language names the chat's text, and a .txt may also be an attachment: the chat is the one with the messages.
        let chat = "";
        for (const item of inside.filter((candidate) => /\.txt$/i.test(candidate.name))) {
            const found = chatMessages(await item.async("string"));
            if (found.length > messages.length) [messages, chat] = [found, item.name];
        }
        for (const item of inside.filter((candidate) => candidate.name !== chat)) {
            const filename = item.name.split("/").pop()!;
            // A type LiTT does not take is not unpacked; its name is enough for the table to say so.
            const bytes = hasSupportedDocumentExtension(filename, { media: true }) ? [await item.async("arraybuffer")] : [];
            attachments.push(new File(bytes, filename));
        }
    }
    if (messages.length === 0) throw new Error("not an exported WhatsApp chat");
    return [...chatDocuments(name, messages), ...attachments].map((entry) => ({ file: entry, relativePath: `${name}/${entry.name}` }));
}
