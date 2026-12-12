import React, { forwardRef } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "../../../shared/lib/utils";
import {
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
} from "@mike/ui";

export function ModalFieldLabel({
  className,
  ...props
}: React.ComponentProps<"label">): React.ReactElement {
  return (
    <label
      className={cn("mb-2 block text-xs font-medium text-gray-700", className)}
      {...props}
    />
  );
}

export const ModalTextInput = forwardRef<
  HTMLInputElement,
  React.ComponentProps<"input"> & { variant?: "glass" | "minimal" }
>(function ModalTextInput(
  { className, variant = "glass", ...props },
  ref
) {
  return (
    <input
      ref={ref}
      className={cn(
        variant === "minimal"
          ? "w-full bg-transparent font-serif text-2xl text-gray-800 outline-none placeholder:text-gray-300 disabled:cursor-not-allowed disabled:text-gray-400"
          : "h-10 w-full rounded-xl bg-surface-field px-3 text-sm text-gray-700 ring-1 ring-inset ring-gray-900/10 outline-none placeholder:text-gray-400 transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        className
      )}
      {...props}
    />
  );
});

export const ModalTextArea = forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea">
>(function ModalTextArea({ className, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn(
        "min-h-24 w-full resize-none rounded-xl bg-surface-field px-3 py-2.5 text-sm leading-relaxed text-gray-700 ring-1 ring-inset ring-gray-900/10 outline-none placeholder:text-gray-400 disabled:cursor-not-allowed disabled:opacity-60",
        className
      )}
      {...props}
    />
  );
});

export function ModalSelect({
  id,
  value,
  options,
  onChange,
  disabled = false,
  placeholder = "Select…",
  className,
  markCurrent = false,
  "aria-label": ariaLabel,
}: {
  id: string;
  value: string;
  options: readonly (string | { value: string; label: string })[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  /**
   * A choice among several (workspace, language): the options are radio
   * items and the current one carries a check mark and `aria-checked`, so
   * the state shows to the eye and to a screen reader alike.
   */
  markCurrent?: boolean;
  "aria-label"?: string;
}): React.ReactElement {
  const normalizedOptions = options.map((option) =>
    typeof option === "string" ? { value: option, label: option } : option,
  );
  const selectedLabel = normalizedOptions.find(
    (option) => option.value === value,
  )?.label;

  return (
    <Dropdown>
      <DropdownTrigger asChild>
        <button
          id={id}
          type="button"
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            "flex h-10 w-full items-center justify-between rounded-xl bg-surface-field px-3 text-sm text-gray-700 ring-1 ring-inset ring-gray-900/10 transition-colors hover:bg-interactive-soft focus:outline-none disabled:cursor-not-allowed disabled:opacity-60",
            className
          )}
        >
          <span className={cn("truncate", !value && "text-gray-400")}>
            {selectedLabel || placeholder}
          </span>
          <ChevronDown className="ml-2 h-3.5 w-3.5 shrink-0 text-gray-400" />
        </button>
      </DropdownTrigger>
      <DropdownContent
        align="start"
        sideOffset={4}
        collisionPadding={12}
        onEscapeKeyDown={(event) => {
          // These selects live inside Modal, which closes on any Escape it
          // sees on `window`. Radix's dismissable layer hears the key first
          // (document-level capture runs before the event bubbles back out
          // to window), so stopping propagation here scopes the first
          // Escape to closing just the dropdown instead of discarding the
          // whole form. A second Escape, with the dropdown gone, reaches
          // the Modal and closes it as before.
          event.stopPropagation();
        }}
        className="max-h-56 w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto"
      >
        {normalizedOptions.map((option) => (
          <DropdownItem
            key={option.value}
            textValue={option.label}
            selected={option.value === value}
            onSelect={() => onChange(option.value)}
            className="text-xs"
            {...(markCurrent
              ? {
                  role: "menuitemradio",
                  "aria-checked": option.value === value,
                }
              : {})}
          >
            <span className="truncate">{option.label}</span>
            {markCurrent && option.value === value && (
              <Check aria-hidden="true" className="ml-auto h-3.5 w-3.5 shrink-0" />
            )}
          </DropdownItem>
        ))}
      </DropdownContent>
    </Dropdown>
  );
}
