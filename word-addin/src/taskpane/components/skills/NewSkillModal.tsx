import {
  clientTranslator,
  skillJurisdictionsLabel,
  skillPracticeLabel,
} from "@mike/client";
import React, { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { SkillSlashCommandUI } from "@mike/ui";
import type { Skill } from "../../types";
import { createSkill } from "../../api/mikeApi";
import { Modal } from "../primitives/Modal";
import {
  ModalFieldLabel,
  ModalSelect,
  ModalTextInput,
} from "../primitives/ModalForm";
import {
  DEFAULT_SKILL_JURISDICTION,
  DEFAULT_SKILL_LANGUAGE,
  DEFAULT_SKILL_PRACTICE,
  SKILL_CANADA_JURISDICTION,
  SKILL_JURISDICTION_OPTIONS,
  SKILL_LANGUAGE_OPTIONS,
  SKILL_OTHER_OPTION,
  SKILL_US_JURISDICTION,
  SKILL_PRACTICE_OPTIONS,
} from "../../lib/skillMetadata";
import { reportFault } from "../../lib/notify";
import { useTranslations } from "use-intl";
import { useAddinWorkspace } from "../../lib/addinWorkspace";
import { workspaceOrgId } from "@mike/client";

const US_STATE_OPTIONS = [
  "Alabama",
  "Alaska",
  "Arizona",
  "Arkansas",
  "California",
  "Colorado",
  "Connecticut",
  "Delaware",
  "Florida",
  "Georgia",
  "Hawaii",
  "Idaho",
  "Illinois",
  "Indiana",
  "Iowa",
  "Kansas",
  "Kentucky",
  "Louisiana",
  "Maine",
  "Maryland",
  "Massachusetts",
  "Michigan",
  "Minnesota",
  "Mississippi",
  "Missouri",
  "Montana",
  "Nebraska",
  "Nevada",
  "New Hampshire",
  "New Jersey",
  "New Mexico",
  "New York",
  "North Carolina",
  "North Dakota",
  "Ohio",
  "Oklahoma",
  "Oregon",
  "Pennsylvania",
  "Rhode Island",
  "South Carolina",
  "South Dakota",
  "Tennessee",
  "Texas",
  "Utah",
  "Vermont",
  "Virginia",
  "Washington",
  "West Virginia",
  "Wisconsin",
  "Wyoming",
  "District of Columbia",
] as const;

const CANADA_PROVINCE_OPTIONS = [
  "Alberta",
  "British Columbia",
  "Manitoba",
  "New Brunswick",
  "Newfoundland and Labrador",
  "Northwest Territories",
  "Nova Scotia",
  "Nunavut",
  "Ontario",
  "Prince Edward Island",
  "Quebec",
  "Saskatchewan",
  "Yukon",
] as const;

interface NewSkillModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (skill: Skill) => void;
}

export function NewSkillModal({
  open,
  onClose,
  onCreated,
}: NewSkillModalProps): React.ReactElement | null {
  const t = useTranslations();
  const { workspaceId } = useAddinWorkspace();
  const [title, setTitle] = useState("");
  const [language, setLanguage] = useState(DEFAULT_SKILL_LANGUAGE);
  const [customLanguage, setCustomLanguage] = useState("");
  const [practice, setPractice] = useState(DEFAULT_SKILL_PRACTICE);
  const [customPractice, setCustomPractice] = useState("");
  const [jurisdiction, setJurisdiction] = useState(
    DEFAULT_SKILL_JURISDICTION
  );
  const [jurisdictionRegion, setJurisdictionRegion] = useState("");
  const [customJurisdiction, setCustomJurisdiction] = useState("");
  const [importedMarkdown, setImportedMarkdown] = useState("");
  const [importedFileName, setImportedFileName] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const markdownInputRef = useRef<HTMLInputElement>(null);

  const reset = (): void => {
    setTitle("");
    setLanguage(DEFAULT_SKILL_LANGUAGE);
    setCustomLanguage("");
    setPractice(DEFAULT_SKILL_PRACTICE);
    setCustomPractice("");
    setJurisdiction(DEFAULT_SKILL_JURISDICTION);
    setJurisdictionRegion("");
    setCustomJurisdiction("");
    setImportedMarkdown("");
    setImportedFileName(null);
    setError(null);
    if (markdownInputRef.current) markdownInputRef.current.value = "";
  };

  useEffect(() => {
    if (open) reset();
  }, [open]);

  if (!open) return null;

  const close = (): void => {
    if (creating) return;
    reset();
    onClose();
  };

  const create = async (): Promise<void> => {
    if (!title.trim() || creating) return;
    setCreating(true);
    setError(null);
    try {
      const effectiveLanguage =
        language === SKILL_OTHER_OPTION ? customLanguage.trim() : language;
      const effectivePractice =
        practice === SKILL_OTHER_OPTION ? customPractice.trim() : practice;
      const effectiveJurisdiction =
        jurisdiction === SKILL_OTHER_OPTION
          ? customJurisdiction.trim()
          : jurisdictionRegion || jurisdiction;
      const orgId = workspaceOrgId(workspaceId);
      const skill = await createSkill({
        ...(orgId ? { org_id: orgId } : {}),
        metadata: {
          title: title.trim(),
          type: "assistant",
          language: effectiveLanguage || null,
          practice: effectivePractice || null,
          jurisdictions: effectiveJurisdiction
            ? effectiveJurisdiction
                .split(",")
                .map((value) => value.trim())
                .filter(Boolean)
            : null,
        },
        ...(importedMarkdown ? { skill_md: importedMarkdown } : {}),
      });
      onCreated(skill);
      reset();
      onClose();
    } catch (reason) {
      setError(
        reportFault(reason, {
          fallback: clientTranslator()("word.createSkillFailed"),
          operation: "skills.run",
        }).message
      );
    } finally {
      setCreating(false);
    }
  };

  const importMarkdown = async (
    event: React.ChangeEvent<HTMLInputElement>
  ): Promise<void> => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!/\.(?:md|markdown)$/i.test(file.name)) {
      setImportedMarkdown("");
      setImportedFileName(null);
      setError(t("word.chooseAMdOrMarkdownFile"));
      event.target.value = "";
      return;
    }
    try {
      setImportedMarkdown(await file.text());
      setImportedFileName(file.name);
      setError(null);
    } catch {
      setImportedMarkdown("");
      setImportedFileName(null);
      setError(t("word.couldNotReadThatMarkdownFile"));
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      parentLabel="Skills"
      title={t("word.newSkill")}
      primaryAction={{
        label: creating ? t("word.creating") : t("word.createSkill"),
        onClick: () => void create(),
        disabled: !title.trim() || creating,
      }}
      secondaryAction={{
        label: importedFileName ?? t("word.uploadMarkdown"),
        icon: <Upload className="h-3.5 w-3.5" />,
        onClick: () => markdownInputRef.current?.click(),
        disabled: creating,
      }}
    >
      <div data-modal-scroll="vertical" className="min-h-0 flex-1 overflow-y-auto pb-5">
        <div className="space-y-6">
          <div>
            <ModalFieldLabel htmlFor="new-skill-title">
              {t("word.title")}
            </ModalFieldLabel>
            <ModalTextInput
              id="new-skill-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t("word.addSkillName")}
              variant="minimal"
              autoFocus
            />
            <SkillSlashCommandUI title={title} />
          </div>

          <div>
            <ModalFieldLabel htmlFor="new-skill-language">
              {t("word.language2")}
            </ModalFieldLabel>
            <ModalSelect
              id="new-skill-language"
              value={language}
              options={SKILL_LANGUAGE_OPTIONS}
              onChange={(value) => {
                setLanguage(value);
                if (value !== SKILL_OTHER_OPTION) setCustomLanguage("");
              }}
            />
            {language === SKILL_OTHER_OPTION && (
              <ModalTextInput
                value={customLanguage}
                onChange={(event) => setCustomLanguage(event.target.value)}
                placeholder={t("word.enterLanguage")}
                className="mt-2"
              />
            )}
          </div>

          <div>
            <ModalFieldLabel htmlFor="new-skill-practice">
              {t("word.practiceArea")}
            </ModalFieldLabel>
            <ModalSelect
              id="new-skill-practice"
              value={practice}
              options={SKILL_PRACTICE_OPTIONS.map((value) => ({
                value,
                label: skillPracticeLabel(value, t),
              }))}
              onChange={(value) => {
                setPractice(value);
                if (value !== SKILL_OTHER_OPTION) setCustomPractice("");
              }}
            />
            {practice === SKILL_OTHER_OPTION && (
              <ModalTextInput
                value={customPractice}
                onChange={(event) => setCustomPractice(event.target.value)}
                placeholder={t("word.enterPracticeArea")}
                className="mt-2"
              />
            )}
          </div>

          <div>
            <ModalFieldLabel htmlFor="new-skill-jurisdiction">
              {t("word.jurisdiction")}
            </ModalFieldLabel>
            <ModalSelect
              id="new-skill-jurisdiction"
              value={jurisdiction}
              options={SKILL_JURISDICTION_OPTIONS.map((value) => ({
                value,
                label: skillJurisdictionsLabel([value], t),
              }))}
              onChange={(value) => {
                setJurisdiction(value);
                setJurisdictionRegion("");
                if (value !== SKILL_OTHER_OPTION) setCustomJurisdiction("");
              }}
            />
            {(jurisdiction === SKILL_US_JURISDICTION ||
              jurisdiction === SKILL_CANADA_JURISDICTION) && (
              <ModalSelect
                id="new-skill-jurisdiction-region"
                value={jurisdictionRegion}
                options={
                  jurisdiction === SKILL_US_JURISDICTION
                    ? US_STATE_OPTIONS
                    : CANADA_PROVINCE_OPTIONS
                }
                onChange={setJurisdictionRegion}
                placeholder={
                  jurisdiction === SKILL_US_JURISDICTION
                    ? t("word.selectState")
                    : t("word.selectProvince")
                }
                className="mt-2"
              />
            )}
            {jurisdiction === SKILL_OTHER_OPTION && (
              <ModalTextInput
                value={customJurisdiction}
                onChange={(event) => setCustomJurisdiction(event.target.value)}
                placeholder={t("word.enterJurisdiction")}
                className="mt-2"
              />
            )}
          </div>

          {importedFileName && (
            <p className="text-xs text-gray-500">
              {t("word.theImportedMarkdownWillBecomeThe")}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-500">
              {error}
            </p>
          )}
        </div>
        <input
          ref={markdownInputRef}
          type="file"
          className="hidden"
          accept=".md,.markdown,text/markdown,text/x-markdown,text/plain"
          onChange={(event) => void importMarkdown(event)}
        />
      </div>
    </Modal>
  );
}
