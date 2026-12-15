import React, { useState } from "react";
import { Check, Eye, Pen } from "lucide-react";
import type { WordEditApplyMode } from "../../lib/wordChatSettings";
import {
  COMPOSER_GHOST_BUTTON_CLASS,
  COMPOSER_GHOST_WORD_ICON_CLASS,
  COMPOSER_GHOST_WORD_SIZE_CLASS,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
} from "@mike/ui";
import { useTranslations } from "use-intl";
import { cn } from "../../../shared/lib/utils";

interface ApplyModeOption {
  mode: WordEditApplyMode;
  label: string;
  description: string;
  Icon: typeof Eye;
}

/**
 * Composer control choosing how streamed edits reach the document: a compact
 * pill showing the active mode that opens a two-option menu (title +
 * consequence per option), in the style of the model picker beside it.
 */
export function EditApplyModeMenu({
  mode,
  onModeChange,
}: {
  mode: WordEditApplyMode;
  onModeChange: (mode: WordEditApplyMode) => void;
}): React.ReactElement {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  // The two modes, worded in the interface language.
  const options: { review: ApplyModeOption; direct: ApplyModeOption } = {
    review: {
      mode: "approval",
      label: t("word.applyModeReview"),
      description: t("word.applyModeReviewDescription"),
      Icon: Eye,
    },
    direct: {
      mode: "direct",
      label: t("word.applyModeEdit"),
      description: t("word.applyModeEditDescription"),
      Icon: Pen,
    },
  };
  const active = mode === "direct" ? options.direct : options.review;
  // The name starts with the mode, so it holds when only the icon is drawn.
  const triggerLabel = t("word.applyModeTriggerLabel", { mode: active.label });

  return (
    <Dropdown open={open} onOpenChange={setOpen}>
      <DropdownTrigger asChild>
        <button
          type="button"
          aria-label={triggerLabel}
          title={triggerLabel}
          data-testid="edit-apply-toggle"
          // The pane is a query container (taskpane/index.tsx). Below 345 px
          // the toggle is its icon alone, for every mode and language: at
          // 345 px the widest word ("Review") still keeps 11.5 px from the
          // model button, and at 342 px it would touch it. A fixed width, so
          // nothing is measured and nothing flickers when the mode changes.
          className={cn(
            COMPOSER_GHOST_BUTTON_CLASS,
            COMPOSER_GHOST_WORD_SIZE_CLASS,
            COMPOSER_GHOST_WORD_ICON_CLASS,
            "gap-1 @min-[345px]:w-auto @min-[345px]:px-2",
          )}
        >
          <active.Icon className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden @min-[345px]:inline">{active.label}</span>
        </button>
      </DropdownTrigger>
      <DropdownContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        className="w-72 max-w-[calc(100vw-24px)]"
      >
        {[options.review, options.direct].map((option) => (
          <DropdownItem
            key={option.mode}
            onSelect={() => onModeChange(option.mode)}
            selected={option.mode === mode}
            className="flex-col items-stretch gap-0.5 py-2"
          >
            <span className="flex items-center gap-2">
              <option.Icon className="h-3.5 w-3.5 shrink-0 text-gray-500" />
              <span className="flex-1 text-xs font-medium text-gray-800">
                {option.label}
              </span>
              {option.mode === mode && (
                <Check className="h-3.5 w-3.5 shrink-0 text-gray-600" />
              )}
            </span>
            <span className="pl-[22px] text-xs text-gray-500">
              {option.description}
            </span>
          </DropdownItem>
        ))}
      </DropdownContent>
    </Dropdown>
  );
}
