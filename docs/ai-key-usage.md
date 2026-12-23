# Use of AI keys

**Status:** shipped 2026-12-21 (ledger §51). Migration `20261221_02_litt_api_key_usage.sql`.

Every request LiTT sends to a model leaves tokens (and LandingAI its credits) in a daily total: per person, workspace, model, provider, key source (`user`, `org`, `env`) and feature (`surface`). It is how a person sees how much AI they use, and how a firm's owners and administrators see how much the firm's keys are used.

## Who sees what

| Reader | Sees |
| --- | --- |
| Any person (`GET /usage`) | Their own usage in every workspace, on any key. Never another person's. |
| Firm owner or administrator (`GET /usage?org_id=…`) | The use of the firm's keys only, member by member. A member's own key is not shown. |
| Plain member | Refused (403) the firm's view. Their own view stays. |
| Not a member, or a personal organization | 404. |

Shown in «Mis llaves de IA» (own) and «Llaves del despacho» (firm). Costs are estimates at the providers' list prices (`lib/llm/modelPrices.ts`); a model without a known price shows tokens only and the amount says «al menos». Your provider's invoice is the real amount.

## What is stored

Counts only: day, model, provider, key source, feature, requests, four token counts and LandingAI's credits. No prompt, answer, document, client or matter name, and never a key. No third-party telemetry. No foreign key on the person: the totals stay as evidence when an account is erased (TD-008: nothing is deleted automatically). They are part of the person's data download (`api_key_usage`).

## How it is recorded

`streamWithProvider` / `completeWithProvider` (`lib/llm/providers.ts`) report each request through `recordModelUsage` (`lib/llm/usageRecorder.ts`): buffered in memory, flushed every 5 s and at shutdown through `record_api_key_usage(batch_id, rows)`, which adds a batch once even if sent twice. A write that fails logs one static line and never changes the answer. `usage` is a required field of `streamChatWithTools` and `completeText`; `null` means no person is behind the call (Donna's triage, counted in `ai_call_usage`). Governed BYOK is unchanged: the route is the one the conversation fixed.

The summary of a document (`document_summary`, [`document-summary.md`](document-summary.md)) is filed as its own feature: «Resúmenes de documentos». The LandingAI Extract call for a deed's key data is not a model request: its credits are filed as below, and are also kept on the summary row (`document_version_summaries.content.extract.credits`).

## LandingAI (credits)

LandingAI bills in credits, not tokens. Each answer that reports credits is filed under `provider = 'landingai'` with its own feature, `key_source` `user` or `org` (the key `resolveScanKey` gives) and no tokens, in `api_key_usage_daily.credits` (migration `20261222_06_litt_api_key_usage_credits.sql`), by `recordLandingAiUsage` (`lib/ocr/usage.ts`). The same people see it under the same rules as model use.

| Feature | Surface | Recorded |
| --- | --- | --- |
| «Lectura de escaneados (LandingAI)» | `scan_reading` | Yes (`documents.ocr.ts`). |
| «Datos clave con LandingAI Extract» | `deed_extract` | Yes (`summaries.generate.ts`), for every answer, kept or not. A version already extracted is not sent again. |

The amount is an estimate at **USD 0.01 a credit**, LandingAI's list price on the Explore and Team plans in its US and EU regions; Enterprise plans are priced separately ([Plans & Billing](https://docs.landing.ai/ade/ade-pricing), checked 2026-12-22). Credits are the ones LandingAI reports in the answer ([Credit Consumption](https://docs.landing.ai/dpt3/credit-consumption)). A reading LandingAI accepted and that then failed reports none, so it is not counted. Split (layer 7) is not counted.

**Nothing earlier is shown.** Credits are counted from when this shipped. The readings saved before keep their credits on `document_version_ocr`, which does not say whose key paid, holds only the latest reading of a version and goes with the document, so no past total is rebuilt from it; the page says so.
