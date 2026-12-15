"use client";

import type { ReactNode } from "react";
import type { Skill } from "../shared/types";
import { SkillPickerModal } from "../skills/SkillPickerModal";
import { useTranslations } from "next-intl";

interface TRSkillModalProps {
    open: boolean;
    onClose: () => void;
    onApply: (skill: Skill) => Promise<void> | void;
    breadcrumbs: ReactNode[];
    applying?: boolean;
}

export function TRSkillModal({
    open,
    onClose,
    onApply,
    breadcrumbs,
    applying = false,
}: TRSkillModalProps) {
    const t = useTranslations();
    return (
        <SkillPickerModal
            open={open}
            onClose={onClose}
            onSelect={onApply}
            skillType="tabular"
            breadcrumbs={breadcrumbs}
            primaryLabel={t("tabular.apply")}
            selectingLabel={t("tabular.applying")}
            selecting={applying}
            closeOnSelect={false}
            disabledSkill={(skill) => !skill.columns_config?.length}
        />
    );
}
