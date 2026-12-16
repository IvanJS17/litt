import {
  clientTranslator,
  skillJurisdictionsLabel,
  skillPracticeLabel,
} from "@mike/client";
import React, { useEffect, useRef, useState } from "react";
import { SkillSlashCommandUI } from "@mike/ui";
import type { Skill } from "../../types";
import { deleteSkill, updateSkill } from "../../api/mikeApi";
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
  SKILL_JURISDICTION_OPTIONS,
  SKILL_LANGUAGE_OPTIONS,
  SKILL_OTHER_OPTION,
  SKILL_PRACTICE_OPTIONS,
} from "../../lib/skillMetadata";
import { reportFault } from "../../lib/notify";
import { useTranslations } from "use-intl";

function valueOrOther(
  value: string,
  options: readonly string[],
): { selected: string; custom: string } {
  return options.includes(value)
    ? { selected: value, custom: "" }
    : { selected: SKILL_OTHER_OPTION, custom: value };
}

interface SkillDetailsModalProps {
  open: boolean;
  skill: Skill | null;
  onClose: () => void;
  onUpdated: (skill: Skill) => void;
  onDeleted: (skillId: string) => void;
  deleteConfirmOpen: boolean;
  onDeleteConfirmOpenChange: (open: boolean) => void;
}

export function SkillDetailsModal({
  open,
  skill,
  onClose,
  onUpdated,
  onDeleted,
  deleteConfirmOpen,
  onDeleteConfirmOpenChange,
}: SkillDetailsModalProps): React.ReactElement | null {
  const t = useTranslations();
  const [title, setTitle] = useState("");
  const [language, setLanguage] = useState(DEFAULT_SKILL_LANGUAGE);
  const [customLanguage, setCustomLanguage] = useState("");
  const [practice, setPractice] = useState(DEFAULT_SKILL_PRACTICE);
  const [customPractice, setCustomPractice] = useState("");
  const [jurisdiction, setJurisdiction] = useState(
    DEFAULT_SKILL_JURISDICTION,
  );
  const [customJurisdiction, setCustomJurisdiction] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const initializedSkillIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open || !skill) {
      initializedSkillIdRef.current = null;
      return;
    }
    if (initializedSkillIdRef.current === skill.id) return;
    initializedSkillIdRef.current = skill.id;
    setTitle(skill.metadata.title);

    const nextLanguage = valueOrOther(
      skill.metadata.language || DEFAULT_SKILL_LANGUAGE,
      SKILL_LANGUAGE_OPTIONS,
    );
    setLanguage(nextLanguage.selected);
    setCustomLanguage(nextLanguage.custom);

    const nextPractice = valueOrOther(
      skill.metadata.practice || DEFAULT_SKILL_PRACTICE,
      SKILL_PRACTICE_OPTIONS,
    );
    setPractice(nextPractice.selected);
    setCustomPractice(nextPractice.custom);

    const savedJurisdiction = skill.metadata.jurisdictions?.length
      ? skill.metadata.jurisdictions.join(", ")
      : DEFAULT_SKILL_JURISDICTION;
    const nextJurisdiction = valueOrOther(
      savedJurisdiction,
      SKILL_JURISDICTION_OPTIONS,
    );
    setJurisdiction(nextJurisdiction.selected);
    setCustomJurisdiction(nextJurisdiction.custom);
    setError(null);
    setDeleting(false);
    setDeleteError(null);
  }, [open, skill]);

  useEffect(() => {
    if (deleteConfirmOpen) setDeleteError(null);
  }, [deleteConfirmOpen]);

  if (!skill) return null;

  const readOnly = skill.is_system || skill.allow_edit === false;
  const effectiveLanguage =
    language === SKILL_OTHER_OPTION ? customLanguage.trim() : language;
  const effectivePractice =
    practice === SKILL_OTHER_OPTION ? customPractice.trim() : practice;
  const effectiveJurisdiction =
    jurisdiction === SKILL_OTHER_OPTION ? customJurisdiction : jurisdiction;
  const jurisdictions = effectiveJurisdiction
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const initialLanguage =
    skill.metadata.language || DEFAULT_SKILL_LANGUAGE;
  const initialPractice =
    skill.metadata.practice || DEFAULT_SKILL_PRACTICE;
  const initialJurisdictions = skill.metadata.jurisdictions ?? [];
  const hasChanges =
    title.trim() !== skill.metadata.title.trim() ||
    effectiveLanguage !== initialLanguage ||
    effectivePractice !== initialPractice ||
    JSON.stringify(jurisdictions) !== JSON.stringify(initialJurisdictions);

  const handleSave = async (): Promise<void> => {
    if (readOnly || !title.trim() || saving || !hasChanges) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await updateSkill(skill.id, {
        metadata: {
          title: title.trim(),
          language: effectiveLanguage || null,
          practice: effectivePractice || null,
          jurisdictions: jurisdictions.length ? jurisdictions : null,
        },
      });
      onUpdated({
        ...skill,
        ...updated,
        metadata: { ...skill.metadata, ...updated.metadata },
      });
      onClose();
    } catch (reason) {
      setError(
        reportFault(reason, {
          fallback: clientTranslator()("word.saveSkillFailed"),
          operation: "skills.run",
        }).message,
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (readOnly || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteSkill(skill.id);
      onDeleted(skill.id);
      onDeleteConfirmOpenChange(false);
      onClose();
    } catch (reason) {
      setDeleteError(
        reportFault(reason, {
          fallback: clientTranslator()("word.deleteSkillFailed"),
          operation: "skills.run",
        }).message,
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        parentLabel="Skills"
        title={t("word.viewAndEditDetails")}
        primaryAction={
          readOnly
            ? undefined
            : {
                label: saving ? t("word.saving") : t("word.save"),
                onClick: () => void handleSave(),
                disabled: !title.trim() || saving || !hasChanges,
              }
        }
      >
        <div data-modal-scroll="vertical" className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-5">
          <div className="space-y-6">
            <div>
              <ModalFieldLabel htmlFor="skill-details-title">
                {t("word.title")}
              </ModalFieldLabel>
              <ModalTextInput
                id="skill-details-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={t("word.addSkillName")}
                variant="minimal"
                disabled={readOnly}
              />
              <SkillSlashCommandUI title={title} />
            </div>

            <div>
              <ModalFieldLabel htmlFor="skill-details-language">
                {t("word.language2")}
              </ModalFieldLabel>
              <ModalSelect
                id="skill-details-language"
                value={language}
                options={SKILL_LANGUAGE_OPTIONS}
                disabled={readOnly}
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
                  disabled={readOnly}
                  className="mt-2"
                />
              )}
            </div>

            <div>
              <ModalFieldLabel htmlFor="skill-details-practice">
                {t("word.practiceArea")}
              </ModalFieldLabel>
              <ModalSelect
                id="skill-details-practice"
                value={practice}
                options={SKILL_PRACTICE_OPTIONS.map((value) => ({
                  value,
                  label: skillPracticeLabel(value, t),
                }))}
                disabled={readOnly}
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
                  disabled={readOnly}
                  className="mt-2"
                />
              )}
            </div>

            <div>
              <ModalFieldLabel htmlFor="skill-details-jurisdiction">
                {t("word.jurisdiction")}
              </ModalFieldLabel>
              <ModalSelect
                id="skill-details-jurisdiction"
                value={jurisdiction}
                options={SKILL_JURISDICTION_OPTIONS.map((value) => ({
                  value,
                  label: skillJurisdictionsLabel([value], t),
                }))}
                disabled={readOnly}
                onChange={(value) => {
                  setJurisdiction(value);
                  if (value !== SKILL_OTHER_OPTION) setCustomJurisdiction("");
                }}
              />
              {jurisdiction === SKILL_OTHER_OPTION && (
                <ModalTextInput
                  value={customJurisdiction}
                  onChange={(event) =>
                    setCustomJurisdiction(event.target.value)
                  }
                  placeholder={t("word.enterJurisdiction")}
                  disabled={readOnly}
                  className="mt-2"
                />
              )}
            </div>

            {error && (
              <p role="alert" className="text-sm text-red-500">
                {error}
              </p>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={deleteConfirmOpen}
        onClose={() => !deleting && onDeleteConfirmOpenChange(false)}
        parentLabel="Skills"
        title={t("word.deleteSkill")}
        primaryAction={{
          label: deleting ? t("word.deleting") : t("word.delete"),
          tone: "danger",
          disabled: deleting,
          onClick: () => void handleDelete(),
        }}
        secondaryAction={{
          label: t("word.cancel"),
          disabled: deleting,
          onClick: () => onDeleteConfirmOpenChange(false),
        }}
      >
        <div className="pb-5 text-sm leading-6 text-gray-600">
          <p>
            {skill.is_default
              ? t("word.deletingThisDefaultSkillAlsoPermanently")
              : t("word.thisSkillWillBePermanentlyDeleted")}
          </p>
          {deleteError && (
            <p role="alert" className="mt-3 text-red-500">
              {deleteError}
            </p>
          )}
        </div>
      </Modal>
    </>
  );
}
