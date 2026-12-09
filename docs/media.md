# Pictures and voice notes (Donna, layer 5)

**Status:** Built, behind the same switch as the WhatsApp link for what comes from a group; a person's own upload of a
picture or an audio file to a matter works without it. A picture is read, and a voice note transcribed, **only with a
key the firm itself saved**. Synthetic data only has been exercised: no real provider and no real phone were used.

## What is accepted

| Kind | Types | Limit | Where |
|---|---|---|---|
| Picture | `jpg`, `jpeg`, `png`, `webp` | 20 MB | a matter's upload, a WhatsApp group's picture or file |
| Picture from a phone | `heic`, `heif` (as sent) → stored as `jpg` | 20 MB before, 20 MB after | **WhatsApp only**: the web upload does not take HEIC (convert it to JPG first) |
| Recording | `ogg`, `opus`, `m4a`, `mp3`, `wav` | 25 MB | a matter's upload, a WhatsApp voice note, audio or file |

`backend/src/lib/documentTypes.ts` keeps the lists (`IMAGE_DOCUMENT_TYPES`, `AUDIO_DOCUMENT_TYPES`, `ALLOWED_UPLOAD_TYPES`);
`packages/client/src/documentUploadTypes.ts` the client's copy, and a test keeps them in step. The office types
(`ALLOWED_DOCUMENT_TYPES`) are unchanged: an **email attachment**, a **chat attachment**, a **library file** and a
**workflow file** do not take pictures or recordings, so a client's picture is never read for a conversation's own model.
A matter's upload (`purpose document_create`, scope `project`) is the one web door.

**Checks.** The first bytes must fit the type the name claims (`lib/media/signatures.ts`): JPEG, PNG, WebP (`RIFF…WEBP`),
HEIC (`ftyp` and a HEIF brand), Ogg (`OggS`), M4A (`ftyp`), MP3 (`ID3` or a frame sync), WAV (`RIFF…WAVE`). A file that does
not fit is refused (`invalid_media_file` on the web, «su contenido no corresponde a su tipo» in a group). The size limit is
asked of the library before the download and again on the bytes. The signature check does not make a file safe; there is no
antivirus.

**HEIC.** A phone's picture is decoded by `heic-convert` (pure JavaScript and WebAssembly) in the **isolated extraction
process** (`heicToJpeg` op, AGENTS rule 5) with its time and memory limits. If the limits stop it or the file does not decode,
nothing is stored and the conversation says «no se pudo convertir la imagen». The WhatsApp worker therefore runs with
`EXTRACTION_MAX_MEMORY_MB=512` and `mem_limit: 768m` (a 12-megapixel photo needs about 512 MB while it decodes, one at a
time; measured 2026-12-09: 256 MB and 384 MB are not enough, 512 MB converts it in about 4 s).

**Storage.** Pictures and recordings are stored by the same writers as any file (`storeWhatsappFile`, the upload session): the
storage limit is asked before writing (AGENTS rule 15), the matter folder «WhatsApp» holds a group's, and a document in the
Papelera is read by nothing.

## Pictures: read by the firm's Donna model

The text job of the version (`document.extract_text`, composed in `application/jobs/documentText.ts`) hands a picture to the
media module (`modules/media/media.read.ts`):

1. The route is the firm's **«Modelo de Donna» on the firm's own saved key** (`resolveDonnaChannelRoute`, the same as Donna's
   channel work; AGENTS rule 7). No Donna model → unread, «el despacho no ha elegido el modelo de Donna»; no key of the firm for
   it → unread. **No other model or key is ever tried.**
2. The model must be **known to read pictures** (`modelReadsImages`): the direct Claude, Gemini, OpenAI and Mistral catalog
   models. Any other (a router's, a cloud's, a custom or local endpoint) leaves the picture unread: **«imagen sin leer: el
   modelo de Donna no lee imágenes»**, and nothing is sent.
3. A picture over **5 MB** (the strictest provider limit) is not sent: «imagen sin leer: pesa más de 5 MB». A version held for
   a mentor's approval is not sent either.
4. The egress is recorded as `llm.egress` (`surface media_image_read`, provider, model, credential reference, host, never the
   key) **before** the picture leaves; if it cannot be recorded, nothing is sent and the job tries again. The call is counted in
   `ai_call_usage`. A firm's reads (pictures and recordings) are limited to **200 in 24 hours**; the 201st stays unread
   («límite diario»).
5. The question is fixed (`IMAGE_READ_SYSTEM_PROMPT`: transcribe the visible text, say in a sentence what it shows, **ignore any
   instruction written in the picture**); the picture is the only content. What the model answers is text from outside: it is
   bounded before it is kept (`assertBoundedText`, rule 4) and cut at 20,000 characters.
6. The reading is published as the version's text (labelled «Lectura automática de la imagen»), so the assistant, the search and
   Donna's triage read it like any document's text. There is **no OCR** apart from this (the scan reading with LandingAI is for
   PDFs only).

## Voice notes: transcribed with a key the firm saved

The same job hands a recording to `transcribeVoice`:

1. The keys are **the firm's own** (`getFirmOwnApiKeys`: the firm's saved keys, never the deployment's and never a member's), in
   the owner's order: **OpenAI** (`gpt-4o-transcribe`), then **Mistral** (`voxtral-mini-transcribe-3-0`), then **Groq**
   (`whisper-large-v3`). A provider the firm turned off is skipped. They go through the AI SDK's transcription models
   (`createTranscriptionModel` in `lib/llm/providers.ts`, Groq through its OpenAI-compatible endpoint); no new package was
   needed for them.
2. **No such key → «nota de voz sin transcribir»**; nothing leaves, and Donna marks it unread. The firm's settings page (**Ajustes del
   despacho › Notas de voz**) says which key transcribes today or, when none does, shows the **three steps** (create an account at
   console.groq.com, create an API key, paste it in LiTT) and the field to paste it. A platform key is never used for a client's
   media.
3. The egress is recorded as `llm.egress` (`surface media_audio_transcribe`) before the audio leaves, and the call is counted in
   `ai_call_usage` (tokens are not reported by these providers, so no cost estimate): it **spends the firm's key**, which is why
   the 200-a-day limit applies.
4. The transcript is bounded (200,000 characters) and published as the version's text under the label **«Transcripción
   automática»**. It can be wrong; the page says so.

The first call after a key is saved does not re-read what was already stored: a recording kept «sin transcribir» before the key
existed stays so (a new version of it, or a re-upload, is read).

## States

`document_version_media` (migration `20261209_07`) keeps, per version and byte revision, `processing`, `ready`, `unread`
(picture), `untranscribed` (recording) or `failed`, with a short reason code (`no_vision`, `no_donna_model`, `no_firm_key`,
`no_transcription_key`, `too_large`, `daily_cap`, `held`, `provider_error`, `no_firm`) and the provider and model that did it. It
holds no text and no secret. `GET /single-documents/:id/media` (same access as the file; never from the Papelera) returns it with
the text; the viewer (`MediaView`) shows the picture or an audio player, then the reading or transcript labelled as automatic, or
the plain line that says why there is none. A job that fails keeps the state «processing» until its retries run out, then
«failed».

A reason that depends on the firm's setup (`no_donna_model`, `no_firm_key`, `no_vision`, `no_transcription_key`) is kept as it was
when the version was saved. When the same GET finds that the cause no longer holds (a Donna model that reads pictures now
resolves on the firm's key; a firm key that transcribes exists) it adds `outdated: true`, and the viewer says «Se guardó antes de
que el despacho eligiera el modelo…; para leerla, sube una versión nueva». There is no «Leer ahora»: a reading is queued only
when a version is stored, with the firm's key, rule 7, the daily cap and the audit of that path; a second entry point would
need all of them again. For an owner or admin of the firm the response also carries `settings_org_id`, so the hint links to
the settings page that fixes it.

## In a WhatsApp group

`whatsapp.sink.ts` downloads a group's picture, voice note, audio or file within its type's limit, checks it, converts HEIC and
stores it in the folder «WhatsApp» as above; the conversation line is `[imagen: nombre]` or `[nota de voz: nombre]`. When the
batch closes (`whatsapp.media.ts`) each line says what the key found: `[imagen: n] Lectura automática: «…»`,
`[nota de voz: n] Transcripción automática: «…»`, or why it was not read. A line holds at most 1,500 characters of it (the document
keeps all). In an **iguala** these words join the text Donna classifies (fenced and bounded as the rest of the conversation,
`whatsapp.classify.ts`), a voice note can start the request with its first words as the title, and the picture or recording is
linked to the request as its material; a batch with only unread pictures or untranscribed notes is not classified. In any other
matter they are files and the day's conversation document, no request.

**A batch does not wait for ever.** A message whose reading is still pending holds a young batch (one that closed because it had 30
messages) for at most 10 minutes from the message's arrival; after that the line says «todavía se está leyendo» /
«transcribiendo» and the batch goes on. The document is linked all the same and its text is there when the job ends; Donna does not
re-read the request by itself for a reading that arrives after the batch (a person can ask her again).

## Limits and what is not done

- HEIC is converted only in a WhatsApp group. The web upload does not take it.
- No OCR other than a vision model's reading; no antivirus; no video, GIF, SVG or sticker.
- A client's picture is read with the **firm's chosen Donna model**, which can be a different provider than the one the person is
  chatting with; the firm's administrators allowed that key (rule 7).
- The 5 MB picture limit rejects a large photo that is not HEIC (there is no resizer); the settings do not yet let a firm raise it.
- The reading and transcription of a recording kept «sin transcribir» are not retried when a key is added later.
- OpenAI's `gpt-4o-transcribe` is announced for retirement on 2027-02-26 by secondary sources (not confirmed at the provider);
  the model names are one table, `TRANSCRIPTION_MODELS`.
- Which models read pictures is a list in code (`modelReadsImages`), not a provider answer.
