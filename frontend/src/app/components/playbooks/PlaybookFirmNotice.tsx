"use client";

// What a person in training reads in the firm's playbooks: why "create" and
// "import" are off, in one line, and the way to the place where they can make
// their own. The server refuses them too (playbooks_firm_trainee); this keeps
// the click from ever ending in an error.

import { useTranslations } from "next-intl";
import { Info } from "lucide-react";
import { useWorkspace } from "@/app/contexts/WorkspaceContext";

export function PlaybookFirmNotice() {
  const t = useTranslations("playbooks.firmNotice");
  const { setWorkspace } = useWorkspace();
  return (
    <div
      role="note"
      className="mx-4 mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground"
    >
      <Info aria-hidden="true" className="h-4 w-4 shrink-0" />
      <span className="min-w-[14rem] flex-1 [overflow-wrap:anywhere]">{t("reason")}</span>
      <button
        type="button"
        className="shrink-0 font-medium text-foreground underline underline-offset-2"
        onClick={() => setWorkspace("personal")}
      >
        {t("goPersonal")}
      </button>
    </div>
  );
}
