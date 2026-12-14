"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import type { ClientDonnaCitation, ClientDonnaConversation } from "@mike/contracts";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { SkeletonLine } from "@/app/components/shared/TablePrimitive";
import { getClientDonnaConversations } from "@/app/lib/mikeApi";
import { describeError, errorCode, notifyError } from "@/app/lib/userFacingError";

const PAGE_SIZE = 25;
// The reasons the screen has words for; any other code (a newer server) reads as «unknown» instead of a raw code.
const REASONS = ["no_piece", "excluded_topic", "action", "urgent", "no_key", "no_key_model", "no_key_key", "unavailable", "cap_reached"] as const;
const DELIVERY_REASONS = [
  "send_failed", "matter_not_open", "switch_off", "group_unassigned", "sender_unknown", "sender_not_authorized", "hourly_bound", "check_failed", "reply_not_held",
] as const;

type State =
  | { status: "loading" }
  | { status: "hidden" }
  | { status: "failed"; message: string }
  | { status: "ready"; items: ClientDonnaConversation[]; nextBefore: number | null };

/**
 * «Conversaciones con Donna» (docs/client-library.md): every question Donna received and what she did with it, newest first, a page at
 * a time: when, door, who asked, the question, her answer (or «Turnada al abogado» with the reason and the fixed phrase, and a way to the
 * matter's requests), the pieces she cited with their version, and, for WhatsApp, what became of the reply. The record is insert-only and
 * nothing deletes it. The server decides who reads it (the same seat as the library, never a person in training) and leaves out a cited
 * document the reader cannot open now; this section is hidden for a person in training and for a matter that is not a retainer.
 * Not to be confused with «Respuestas de Donna este mes», the monthly cap of her answers.
 */
export function ClientDonnaConversations({ projectId, matterId }: { projectId: string; matterId: string }) {
  const t = useTranslations("clientConversations");
  const format = useFormatter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [more, setMore] = useState(false);
  const [reloads, setReloads] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    const call = ++latest.current;
    getClientDonnaConversations(projectId, { limit: PAGE_SIZE }).then(
      (page) => {
        if (call !== latest.current) return;
        setState(page.retainer ? { status: "ready", items: page.conversations, nextBefore: page.next_before } : { status: "hidden" });
      },
      (error) => {
        if (call !== latest.current) return;
        setState(errorCode(error) === "client_library_trainee" ? { status: "hidden" } : { status: "failed", message: describeError(error, { action: t("couldNotLoad") }).message });
      },
    );
    return () => {
      latest.current += 1;
    };
    // `t` is stable per locale; only the matter and an explicit retry reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, reloads]);

  const loadMore = useCallback(async () => {
    if (state.status !== "ready" || state.nextBefore === null) return;
    setMore(true);
    try {
      const page = await getClientDonnaConversations(projectId, { limit: PAGE_SIZE, before: state.nextBefore });
      setState((current) =>
        current.status === "ready" ? { status: "ready", items: [...current.items, ...page.conversations], nextBefore: page.next_before } : current,
      );
    } catch (error) {
      notifyError(error, { action: t("couldNotLoadMore"), onRetry: () => void loadMore() });
    } finally {
      setMore(false);
    }
  }, [projectId, state, t]);

  if (state.status === "hidden") return null;
  const panel = `${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`;
  if (state.status === "loading")
    return (
      <section className={panel} aria-busy="true" aria-label={t("loading")}>
        <SkeletonLine className="h-5 w-56" />
        <SkeletonLine className="h-4 w-full max-w-xl" />
        {[0, 1, 2].map((row) => (
          <div key={row} className="space-y-2 border-t border-gray-100 pt-3">
            <SkeletonLine className="h-3 w-40" />
            <SkeletonLine className="h-4 w-3/4" />
            <SkeletonLine className="h-4 w-full" />
          </div>
        ))}
      </section>
    );
  if (state.status === "failed")
    return (
      <section className={panel} role="alert">
        <p className="text-sm text-red-700">{state.message}</p>
        <PillButtonUI type="button" tone="white" size="sm" onClick={() => { setState({ status: "loading" }); setReloads((count) => count + 1); }}>
          {t("retry")}
        </PillButtonUI>
      </section>
    );

  const moment = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const reasonText = (row: ClientDonnaConversation) => {
    const key = row.reason === "no_key" ? (row.key_issue === "donna_model_missing" ? "no_key_model" : row.key_issue === "donna_key_missing" ? "no_key_key" : "no_key") : (row.reason ?? "unknown");
    const known = REASONS.find((one) => one === key);
    return known ? t(`reason.${known}`) : t("reason.unknown");
  };
  const deliveryReasonText = (code: string) => {
    const known = DELIVERY_REASONS.find((one) => one === code);
    return known ? t(`deliveryReason.${known}`) : t("deliveryReason.unknown");
  };
  const asker = (row: ClientDonnaConversation) => {
    if (row.asker.kind === "member") return row.asker.name ?? t("askerMember");
    if (!row.asker.name) return t("askerClient");
    return row.asker.role_title ? t("askerClientRole", { name: row.asker.name, role: row.asker.role_title }) : t("askerClientNamed", { name: row.asker.name });
  };
  const citationText = (one: ClientDonnaCitation) =>
    one.kind === "answer"
      ? one.approved_at
        ? t("citationAnswer", { date: format.dateTime(new Date(one.approved_at), { dateStyle: "long" }) })
        : t("citationAnswerUndated")
      : one.version_number === null
        ? (one.title ?? t("citationUnnamed"))
        : t("citation", { title: one.title ?? t("citationUnnamed"), number: one.version_number });

  return (
    <section aria-labelledby="client-conversations-title" className={panel}>
      <h2 id="client-conversations-title" className="font-serif text-lg text-gray-900">
        {t("title")}
      </h2>
      <p className="text-sm text-gray-600">{t("subtitle")}</p>
      {state.items.length === 0 ? (
        <p className="text-sm text-gray-600" data-testid="conversations-empty">
          {t("empty")}
        </p>
      ) : (
        <ul className="space-y-4">
          {state.items.map((row) => {
            const handed = row.result === "escalated";
            // The portal's «Donna can't answer now»: the lawyer who invited the person lost the matter, so no model was asked and no request was made.
            const unreachable = handed && row.door === "portal" && row.reason === "unavailable" && row.request_id === null;
            const delivery = row.delivery;
            return (
              <li key={row.id} className="space-y-2 border-t border-gray-100 pt-3 first:border-t-0 first:pt-0" data-testid="conversation">
                <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">
                  {moment(row.at)} · {t(`door.${row.door}`)} · {asker(row)}
                </p>
                {row.recorded_texts ? (
                  <>
                    <div>
                      <p className="text-xs font-medium text-gray-500">{t("questionLabel")}</p>
                      <p className="whitespace-pre-wrap text-sm text-gray-900 [overflow-wrap:anywhere]">{row.question}</p>
                    </div>
                    <div>
                      <p className="text-xs font-medium text-gray-500">{unreachable ? t("unreachableLabel") : handed ? t("handedLabel") : t("answerLabel")}</p>
                      {unreachable ? (
                        <p className="text-sm text-gray-900 [overflow-wrap:anywhere]">{t("unreachableNote")}</p>
                      ) : handed ? (
                        <p className="text-sm text-gray-900 [overflow-wrap:anywhere]">{t("reasonLabel", { reason: reasonText(row) })}</p>
                      ) : null}
                      <p className="whitespace-pre-wrap text-sm text-gray-900 [overflow-wrap:anywhere]">
                        {handed ? `${unreachable ? t("sentToClientLabel") : t("phraseLabel")}: “${row.answer}”` : row.answer}
                      </p>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-gray-900 [overflow-wrap:anywhere]">
                    {handed ? `${t("handedOld")} ${t("reasonLabel", { reason: reasonText(row) })}` : t("answeredOld")}
                  </p>
                )}
                {row.urgent ? <p className="text-xs text-gray-600">{t("urgent")}</p> : null}
                {row.citations.length > 0 ? (
                  <div>
                    <p className="text-xs font-medium text-gray-500">{t("citationsLabel")}</p>
                    <ul className="text-sm text-gray-700">
                      {row.citations.map((one, index) => (
                        <li key={`${row.id}-${index}`} className="[overflow-wrap:anywhere]">
                          {citationText(one)}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {handed && row.request_id ? (
                  <a
                    className="inline-block text-sm text-interactive underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                    href={`/projects/${encodeURIComponent(projectId)}/matters/${encodeURIComponent(matterId)}/requests`}
                  >
                    {t("request")}
                  </a>
                ) : null}
                {delivery.state === "sent" ? (
                  <p className="text-xs text-gray-600">{t("delivery.sent", { when: moment(delivery.at) })}</p>
                ) : delivery.state === "not_sent" ? (
                  <p className="text-xs text-gray-900 [overflow-wrap:anywhere]">
                    {t("delivery.notSent", { reason: deliveryReasonText(delivery.reason) })}
                  </p>
                ) : delivery.state === "unconfirmed" ? (
                  <p className="text-xs text-gray-900">{t("delivery.unconfirmed")}</p>
                ) : null}
                {(delivery.state === "sent" || delivery.state === "not_sent") && delivery.text !== row.answer ? (
                  <div>
                    <p className="text-xs font-medium text-gray-500">{t(delivery.state === "sent" ? "sentTextLabel" : "notSentTextLabel")}</p>
                    <p className="whitespace-pre-wrap text-sm text-gray-700 [overflow-wrap:anywhere]">{delivery.text}</p>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {state.nextBefore !== null ? (
        <PillButtonUI type="button" tone="white" size="sm" disabled={more} onClick={() => void loadMore()}>
          {more ? t("loadingMore") : t("loadMore")}
        </PillButtonUI>
      ) : null}
    </section>
  );
}
