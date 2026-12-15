"use client";

import {
  PersonalisationFields,
  type PersonalisationField,
  type PersonalisationFieldsState,
} from "./PersonalisationFields";
import { SettingsRow } from "./SettingsRow";

export function SettingsPersonalisationFields({
  form,
  statusFor,
}: {
  form: PersonalisationFieldsState;
  statusFor?: (field: PersonalisationField) => string | null;
}) {
  return (
    <PersonalisationFields
      form={form}
      statusFor={statusFor}
      renderGroup={(_, content) => (
        <SettingsRow layout="stacked">{content}</SettingsRow>
      )}
    />
  );
}
