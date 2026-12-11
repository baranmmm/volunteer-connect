import { useTranslation } from "react-i18next";
import type { EventQuestion } from "@/lib/event-questions";
import { OTHER_ANSWER } from "@/lib/attendee-list";
import { NO_ANSWER, questionIdOf, type ColumnId } from "@/lib/attendee-table";

/** Header and value labels for the table (shared with the chips and the panel). */
export function useColumnLabels(
  questions: EventQuestion[],
  ticketTypes: { id: string; name: string }[] = [],
) {
  const { t } = useTranslation();
  const columnLabel = (col: ColumnId) => {
    const id = questionIdOf(col);
    if (id) return questions.find((q) => q.id === id)?.label ?? "";
    return t(
      `attendees.columns.${col === "checked_in" ? "checkedIn" : col === "registered_at" ? "registeredAt" : col}`,
    );
  };
  const valueLabel = (col: ColumnId, value: string) => {
    if (value === NO_ANSWER) return t("attendees.noAnswer");
    if (value === OTHER_ANSWER) return t("eventQuestions.other");
    if (col === "status") return t(`attendees.statusValues.${value as "registered"}`);
    if (col === "checked_in") return t(`attendees.checkInValues.${value as "yes"}`);
    if (col === "tickets") return ticketTypes.find((x) => x.id === value)?.name ?? value;
    const q = questions.find((x) => x.id === questionIdOf(col));
    if (q?.type === "checkbox") return t(`eventQuestions.${value as "yes" | "no"}`);
    return value;
  };
  return { columnLabel, valueLabel };
}
