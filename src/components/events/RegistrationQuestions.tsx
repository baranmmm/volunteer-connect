import { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  LIMITS,
  OTHER,
  type AnswerDraft,
  type AnswerDrafts,
  type EventQuestion,
} from "@/lib/event-questions";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * The fields for an event's registration questions (guest form, member registration, "Change my answers"). Errors are
 * locale keys by question id (answerErrors). Test ids: `registration-question` (data-question-id, data-type), inside it
 * `registration-question-input`, `registration-question-option` (data-option), `registration-question-other-toggle`,
 * `registration-question-other` and `registration-question-error`.
 */
export function RegistrationQuestions({
  questions,
  value,
  onChange,
  errors,
  disabled,
}: {
  questions: EventQuestion[];
  value: AnswerDrafts;
  onChange: (next: AnswerDrafts) => void;
  errors: Record<string, string>;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const uid = useId();
  if (!questions.length) return null;
  const set = (id: string, patch: AnswerDraft) =>
    onChange({ ...value, [id]: { ...value[id], ...patch } });
  return (
    <div className="space-y-4" data-testid="registration-questions">
      {questions.map((q) => {
        const id = `${uid}-${q.id}`;
        const d = value[q.id] ?? {};
        const error = errors[q.id];
        const describedBy =
          [q.help ? `${id}-help` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") ||
          undefined;
        const label = (
          <>
            {q.label}
            {q.required ? (
              <span aria-hidden> *</span>
            ) : (
              <span className="font-normal text-muted-foreground">
                {" "}
                {t("eventQuestions.optional")}
              </span>
            )}
          </>
        );
        const help = q.help ? (
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            {q.help}
          </p>
        ) : null;
        const errorText = error ? (
          <p
            id={`${id}-error`}
            data-testid="registration-question-error"
            className="text-sm text-destructive"
          >
            {t(error)}
          </p>
        ) : null;
        const otherInput = (show: boolean) =>
          show ? (
            <Input
              data-testid="registration-question-other"
              aria-label={t("eventQuestions.otherAnswer", { question: q.label })}
              value={d.other ?? ""}
              maxLength={LIMITS.other}
              disabled={disabled}
              onChange={(e) => set(q.id, { other: e.target.value })}
              className="h-11"
            />
          ) : null;
        const common = {
          "data-question-id": q.id,
          "data-type": q.type,
          "data-testid": "registration-question",
        };

        if (q.type === "checkbox")
          return (
            <div key={q.id} {...common} className="space-y-1">
              <div className="flex items-start gap-3">
                <Checkbox
                  id={id}
                  data-testid="registration-question-input"
                  checked={d.checked === true}
                  disabled={disabled}
                  aria-required={q.required}
                  aria-invalid={!!error}
                  aria-describedby={describedBy}
                  onCheckedChange={(v) => set(q.id, { checked: v === true })}
                  className="mt-0.5 size-5"
                />
                <Label htmlFor={id} className="font-normal leading-snug">
                  {label}
                </Label>
              </div>
              {help}
              {errorText}
            </div>
          );

        if (q.type === "single_choice" || q.type === "multiple_choice") {
          const multi = q.type === "multiple_choice";
          return (
            <fieldset
              key={q.id}
              {...common}
              className="space-y-2"
              aria-required={q.required}
              aria-invalid={!!error}
              aria-describedby={describedBy}
            >
              <legend className="text-sm font-medium">{label}</legend>
              {help}
              <div className="space-y-1">
                {q.options.map((option, i) => {
                  const optionId = `${id}-o${i}`;
                  const checked = multi ? (d.choices ?? []).includes(option) : d.choice === option;
                  return (
                    <div key={option} className="flex min-h-11 items-center gap-3">
                      <input
                        id={optionId}
                        type={multi ? "checkbox" : "radio"}
                        name={id}
                        data-testid="registration-question-option"
                        data-option={option}
                        checked={checked}
                        disabled={disabled}
                        onChange={(e) =>
                          multi
                            ? set(q.id, {
                                choices: e.target.checked
                                  ? [...(d.choices ?? []), option]
                                  : (d.choices ?? []).filter((x) => x !== option),
                              })
                            : set(q.id, { choice: option })
                        }
                        className="size-5 accent-primary"
                      />
                      <Label htmlFor={optionId} className="font-normal">
                        {option}
                      </Label>
                    </div>
                  );
                })}
                {q.allow_other && (
                  <div className="flex min-h-11 items-center gap-3">
                    <input
                      id={`${id}-other`}
                      type={multi ? "checkbox" : "radio"}
                      name={id}
                      data-testid="registration-question-other-toggle"
                      checked={multi ? d.otherOn === true : d.choice === OTHER}
                      disabled={disabled}
                      onChange={(e) =>
                        multi
                          ? set(q.id, { otherOn: e.target.checked })
                          : set(q.id, { choice: OTHER })
                      }
                      className="size-5 accent-primary"
                    />
                    <Label htmlFor={`${id}-other`} className="font-normal">
                      {t("eventQuestions.other")}
                    </Label>
                  </div>
                )}
                {otherInput(multi ? d.otherOn === true : d.choice === OTHER)}
                {!multi && !q.required && d.choice && (
                  <button
                    type="button"
                    data-testid="registration-question-clear"
                    disabled={disabled}
                    onClick={() => onChange({ ...value, [q.id]: {} })}
                    className="min-h-11 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
                  >
                    {t("eventQuestions.clear")}
                  </button>
                )}
              </div>
              {errorText}
            </fieldset>
          );
        }

        const inputProps = {
          id,
          "data-testid": "registration-question-input",
          value: d.text ?? "",
          disabled,
          "aria-required": q.required,
          "aria-invalid": !!error,
          "aria-describedby": describedBy,
        };
        return (
          <div key={q.id} {...common} className="space-y-1.5">
            <Label htmlFor={id}>{label}</Label>
            {help}
            {q.type === "long_text" ? (
              <Textarea
                {...inputProps}
                rows={3}
                maxLength={LIMITS.longText}
                onChange={(e) => set(q.id, { text: e.target.value })}
              />
            ) : (
              <Input
                {...inputProps}
                className="h-11"
                onChange={(e) => set(q.id, { text: e.target.value })}
                {...(q.type === "number"
                  ? { type: "number", inputMode: "decimal" as const }
                  : q.type === "phone"
                    ? { type: "tel", autoComplete: "tel", maxLength: 40 }
                    : q.type === "email"
                      ? { type: "email", inputMode: "email" as const, maxLength: 254 }
                      : q.type === "date"
                        ? { type: "date" }
                        : { maxLength: LIMITS.shortText })}
              />
            )}
            {errorText}
          </div>
        );
      })}
    </div>
  );
}
