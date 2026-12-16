import React, { useMemo } from "react";
import type { Skill } from "../../types";
import { PickerList } from "../primitives/PickerList";
import { skillPracticeLabel, skillTitleLabel } from "@mike/client";
import { useTranslations } from "use-intl";

interface SkillListProps {
  skills: Skill[];
  search: string;
  onSearchChange: (search: string) => void;
  onSelect: (skill: Skill) => void;
  loading?: boolean;
  error?: string | null;
  /**
   * The load failed and a toast already says so (with Retry): show no list
   * and no "nothing found" copy, which would claim there are no skills.
   */
  loadFailed?: boolean;
  selectedId?: string;
  emptyMessage?: string;
}

export function SkillList({
  skills,
  onSelect,
  emptyMessage,
  ...listProps
}: SkillListProps): React.ReactElement {
  const t = useTranslations();
  const items = useMemo(
    () =>
      skills.map((skill) => ({
        id: skill.id,
        title: skillTitleLabel(skill.metadata.title, skill.default_key, t),
        meta: skill.metadata.practice
          ? skillPracticeLabel(skill.metadata.practice, t)
          : skill.metadata.practice,
        // A skill with no prompt has nothing to run.
        disabled: !(skill.skill_md ?? "").trim(),
      })),
    [skills, t],
  );

  return (
    <PickerList
      {...listProps}
      items={items}
      emptyMessage={emptyMessage ?? t("word.noAssistantSkillsFound")}
      searchPlaceholder={t("word.searchSkills")}
      loadingLabel={t("word.loadingSkills")}
      onSelect={(id) => {
        const skill = skills.find((item) => item.id === id);
        if (skill) onSelect(skill);
      }}
    />
  );
}
