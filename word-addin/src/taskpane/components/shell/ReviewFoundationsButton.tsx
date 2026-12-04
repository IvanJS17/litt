import React, { useEffect, useState } from "react";
import { Scale } from "lucide-react";
import { useTranslations } from "use-intl";
import { HeaderButtonUI, ReviewFoundationsModalUI } from "@mike/ui";
import { getReviewFoundationsAvailability, reviewWordFoundations } from "../../api/mikeApi";
import { useWordDoc } from "../../hooks/useWordDoc";

/**
 * «Revisar fundamentos» for the document open in Word. Shown only where the
 * personal workspace has legal sources on. Pressing it opens the notice that
 * the whole text goes to ContextLex MX; the document is read and sent only
 * after the person confirms it.
 */
export function ReviewFoundationsButton(): React.ReactElement | null {
  const t = useTranslations();
  const { readDocumentMarkdown } = useWordDoc();
  const [offered, setOffered] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getReviewFoundationsAvailability()
      .then((available) => {
        if (!cancelled) setOffered(available);
      })
      .catch(() => {
        // Not offered on a guess.
        if (!cancelled) setOffered(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!offered) return null;
  const label = t("legalSources.review.action");
  return (
    <>
      <HeaderButtonUI
        iconOnly
        onClick={() => setOpen(true)}
        aria-label={label}
        title={label}
      >
        <Scale className="h-4 w-4" aria-hidden="true" />
      </HeaderButtonUI>
      {open && (
        <ReviewFoundationsModalUI
          open
          onClose={() => setOpen(false)}
          onReview={async () => reviewWordFoundations(await readDocumentMarkdown())}
        />
      )}
    </>
  );
}
