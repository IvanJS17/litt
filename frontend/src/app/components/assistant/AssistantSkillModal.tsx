"use client";

import type { Skill } from "../shared/types";
import { SkillPickerModal } from "../skills/SkillPickerModal";
import { useTranslations } from "next-intl";

interface Props {
    open: boolean;
    onClose: () => void;
    onSelect: (skill: Skill) => Promise<void> | void;
    projectName?: string;
    projectCmNumber?: string | null;
    initialSkillId?: string;
}

export function AssistantSkillModal({
    open,
    onClose,
    onSelect,
    projectName,
    projectCmNumber,
    initialSkillId,
}: Props) {
    const t = useTranslations();
    const breadcrumbs = projectName
        ? [
              t("assistant.assistantSkillModal.projects"),
              `${projectName}${projectCmNumber ? ` (#${projectCmNumber})` : ""}`,
              t("assistant.assistantSkillModal.assistant"),
              t("assistant.assistantSkillModal.addSkill"),
          ]
        : [t("assistant.assistantSkillModal.assistant"), t("assistant.assistantSkillModal.addSkill")];

    return (
        <SkillPickerModal
            open={open}
            onClose={onClose}
            onSelect={onSelect}
            skillType="assistant"
            breadcrumbs={breadcrumbs}
            primaryLabel={t("assistant.assistantSkillModal.use")}
            initialSkillId={initialSkillId}
        />
    );
}
