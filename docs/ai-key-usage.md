# Use of AI keys

**Status:** shipped 2026-12-21 (ledger §51). Migration `20261221_02_litt_api_key_usage.sql`.

Every request LiTT sends to a model leaves tokens in a daily total: per person, workspace, model, provider, key source (`user`, `org`, `env`) and feature (`surface`). It is how a person sees how much AI they use, and how a firm's owners and administrators see how much the firm's keys are used.

## Who sees what

| Reader | Sees |
| --- | --- |
| Any person (`GET /usage`) | Their own usage in every workspace, on any key. Never another person's. |
| Firm owner or administrator (`GET /usage?org_id=…`) | The use of the firm's keys only, member by member. A member's own key is not shown. |
| Plain member | Refused (403) the firm's view. Their own view stays. |
| Not a member, or a personal organization | 404. |

Shown in «Mis llaves de IA» (own) and «Llaves del despacho» (firm). Costs are estimates at the providers' list prices (`lib/llm/modelPrices.ts`); a model without a known price shows tokens only and the amount says «al menos». Your provider's invoice is the real amount.

## What is stored

Counts only: day, model, provider, key source, feature, requests and four token counts. No prompt, answer, document, client or matter name, and never a key. No third-party telemetry. No foreign key on the person: the totals stay as evidence when an account is erased (TD-008: nothing is deleted automatically). They are part of the person's data download (`api_key_usage`).

## How it is recorded

`streamWithProvider` / `completeWithProvider` (`lib/llm/providers.ts`) report each request through `recordModelUsage` (`lib/llm/usageRecorder.ts`): buffered in memory, flushed every 5 s and at shutdown through `record_api_key_usage(batch_id, rows)`, which adds a batch once even if sent twice. A write that fails logs one static line and never changes the answer. `usage` is a required field of `streamChatWithTools` and `completeText`; `null` means no person is behind the call (Donna's triage, counted in `ai_call_usage`). Governed BYOK is unchanged: the route is the one the conversation fixed.

The summary of a document (`document_summary`, [`document-summary.md`](document-summary.md)) is filed as its own feature: «Resúmenes de documentos». The LandingAI Extract call for a deed's key data is not a model request: like the scan reading, its credits are recorded on its own row (`document_version_summaries.content.extract.credits`), not here.
