import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { getEventQuestions, listQuestionSources } from "@/lib/event-questions.functions";
import {
  blankQuestion,
  CHOICE_TYPES,
  draftFromQuestion,
  LIMITS,
  MAX_QUESTIONS,
  QUESTION_TYPES,
  templateQuestion,
  TEMPLATES,
  type DraftQuestion,
  type QuestionType,
} from "@/lib/event-questions";
import { MAX_FEEDBACK_QUESTIONS } from "@/lib/event-feedback";
import { formatDate, translateError } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

const selectClass =
  "block h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/**
 * The registration questions of an event (name and email are always asked and are not listed). Add a question, a
 * ready-made one or copy another event's; edit, reorder or remove. Saved with the event (EventForm).
 * Test ids: `event-questions`, `event-questions-item` (data-index, data-type), its fields `event-questions-<field>`.
 * `kind` "feedback": the organisers' own feedback questions (root `feedback-questions`, at most 20, no per-person
 * questions, ready-made questions or copying; saved by EventFeedbackSection).
 */
export function QuestionBuilder({
  value,
  onChange,
  errors,
  disabled,
  eventId,
  kind = "registration",
}: {
  value: DraftQuestion[];
  onChange: (next: DraftQuestion[]) => void;
  errors: Record<string, string>;
  disabled: boolean;
  /** The event being edited (left out of "Copy from another event"). */
  eventId: string | null;
  kind?: "registration" | "feedback";
}) {
  const { t } = useTranslation();
  const sourcesFn = useServerFn(listQuestionSources),
    questionsFn = useServerFn(getEventQuestions);
  const [copying, setCopying] = useState(false),
    [copyError, setCopyError] = useState("");
  const sources = useQuery({
    queryKey: ["question-sources"],
    queryFn: () => sourcesFn(),
    enabled: kind === "registration",
    staleTime: 60000,
  });
  const feedback = kind === "feedback";
  const max = feedback ? MAX_FEEDBACK_QUESTIONS : MAX_QUESTIONS;
  const full = value.length >= max;
  const update = (key: string, patch: Partial<DraftQuestion>) =>
    onChange(value.map((q) => (q.key === key ? { ...q, ...patch } : q)));
  const move = (index: number, delta: number) => {
    const next = [...value];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item!);
    onChange(next);
  };
  const add = (items: DraftQuestion[]) => onChange([...value, ...items].slice(0, max));
  async function copyFrom(id: string) {
    if (!id) return;
    setCopying(true);
    setCopyError("");
    try {
      const list = await questionsFn({ data: { eventId: id } });
      add(list.map((q) => draftFromQuestion(q, false)));
    } catch (e) {
      setCopyError(translateError(e));
    } finally {
      setCopying(false);
    }
  }
  const otherSources = (sources.data ?? []).filter((s) => s.id !== eventId);

  return (
    <div data-testid={feedback ? "feedback-questions" : "event-questions"} className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {t(feedback ? "feedbackQuestions.intro" : "eventQuestions.intro")}
      </p>
      {value.length === 0 && (
        <p data-testid="event-questions-empty" className="text-sm text-muted-foreground">
          {t("eventQuestions.none")}
        </p>
      )}
      <ol className="space-y-3">
        {value.map((q, index) => {
          const id = `event-question-${q.key}`;
          const choice = CHOICE_TYPES.includes(q.type);
          const error = errors[q.key];
          return (
            <li
              key={q.key}
              data-testid="event-questions-item"
              data-index={index}
              data-type={q.type}
              className="space-y-3 rounded-lg border p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">
                  {t("eventQuestions.number", { number: index + 1 })}
                </span>
                <div className="flex items-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    data-testid="event-questions-up"
                    aria-label={t("eventQuestions.moveUp", { number: index + 1 })}
                    disabled={disabled || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp className="size-4" aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    data-testid="event-questions-down"
                    aria-label={t("eventQuestions.moveDown", { number: index + 1 })}
                    disabled={disabled || index === value.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown className="size-4" aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11 text-destructive"
                    data-testid="event-questions-remove"
                    aria-label={t("eventQuestions.remove", { number: index + 1 })}
                    disabled={disabled}
                    onClick={() => onChange(value.filter((x) => x.key !== q.key))}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-label`}>{t("eventQuestions.label")}</Label>
                  <Input
                    id={`${id}-label`}
                    data-testid="event-questions-label"
                    value={q.label}
                    maxLength={LIMITS.label}
                    disabled={disabled}
                    aria-invalid={!!error}
                    aria-describedby={error ? `${id}-error` : undefined}
                    onChange={(e) => update(q.key, { label: e.target.value })}
                    className="h-11"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-type`}>{t("eventQuestions.type")}</Label>
                  <select
                    id={`${id}-type`}
                    data-testid="event-questions-type"
                    value={q.type}
                    disabled={disabled}
                    onChange={(e) => update(q.key, { type: e.target.value as QuestionType })}
                    className={selectClass}
                  >
                    {QUESTION_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {t(`eventQuestions.types.${type}`)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-help`}>{t("eventQuestions.help")}</Label>
                <Input
                  id={`${id}-help`}
                  data-testid="event-questions-help"
                  value={q.help}
                  maxLength={LIMITS.help}
                  disabled={disabled}
                  onChange={(e) => update(q.key, { help: e.target.value })}
                  className="h-11"
                />
              </div>
              {choice && (
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-options`}>{t("eventQuestions.options")}</Label>
                  <Textarea
                    id={`${id}-options`}
                    data-testid="event-questions-options"
                    value={q.options}
                    rows={4}
                    disabled={disabled}
                    aria-describedby={`${id}-options-hint`}
                    onChange={(e) => update(q.key, { options: e.target.value })}
                  />
                  <p id={`${id}-options-hint`} className="text-xs text-muted-foreground">
                    {t("eventQuestions.optionsHint")}
                  </p>
                  <div className="flex min-h-11 items-center gap-3">
                    <Checkbox
                      id={`${id}-other`}
                      data-testid="event-questions-allow-other"
                      checked={q.allow_other}
                      disabled={disabled}
                      onCheckedChange={(v) => update(q.key, { allow_other: v === true })}
                    />
                    <Label htmlFor={`${id}-other`} className="font-normal">
                      {t("eventQuestions.allowOther")}
                    </Label>
                  </div>
                </div>
              )}
              <div className="flex min-h-11 items-center gap-3">
                <Switch
                  id={`${id}-required`}
                  data-testid="event-questions-required"
                  checked={q.required}
                  disabled={disabled}
                  onCheckedChange={(v) => update(q.key, { required: v })}
                />
                <Label htmlFor={`${id}-required`}>{t("eventQuestions.required")}</Label>
              </div>
              {!feedback && (
                <div className="space-y-1">
                  <div className="flex min-h-11 items-center gap-3">
                    <Switch
                      id={`${id}-per-person`}
                      data-testid="event-questions-per-person"
                      checked={q.per_person}
                      disabled={disabled}
                      aria-describedby={`${id}-per-person-hint`}
                      onCheckedChange={(v) => update(q.key, { per_person: v })}
                    />
                    <Label htmlFor={`${id}-per-person`}>{t("eventQuestions.perPerson")}</Label>
                  </div>
                  <p id={`${id}-per-person-hint`} className="text-xs text-muted-foreground">
                    {t("eventQuestions.perPersonHint")}
                  </p>
                </div>
              )}
              {error && (
                <p
                  id={`${id}-error`}
                  role="alert"
                  data-testid="event-questions-error"
                  className="text-sm text-destructive"
                >
                  {t(error)}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {full && (
        <p className="text-sm text-muted-foreground">{t("eventQuestions.full", { count: max })}</p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Button
          type="button"
          variant="outline"
          className="h-11"
          data-testid="event-questions-add"
          disabled={disabled || full}
          onClick={() => add([blankQuestion()])}
        >
          <Plus className="size-4" aria-hidden />
          {t("eventQuestions.add")}
        </Button>
        {!feedback && (
          <div className="space-y-1">
            <Label htmlFor="event-questions-template" className="sr-only">
              {t("eventQuestions.addTemplate")}
            </Label>
            <select
              id="event-questions-template"
              data-testid="event-questions-template"
              value=""
              disabled={disabled || full}
              onChange={(e) => {
                const name = TEMPLATES.find((x) => x === e.target.value);
                if (name) add([templateQuestion(name, (key) => t(key))]);
              }}
              className={selectClass}
            >
              <option value="">{t("eventQuestions.addTemplate")}</option>
              {TEMPLATES.map((name) => (
                <option key={name} value={name}>
                  {t(`eventQuestions.templates.${name}.name`)}
                </option>
              ))}
            </select>
          </div>
        )}
        {!feedback && (
          <div className="space-y-1">
            <Label htmlFor="event-questions-copy" className="sr-only">
              {t("eventQuestions.copy")}
            </Label>
            <select
              id="event-questions-copy"
              data-testid="event-questions-copy"
              value=""
              disabled={disabled || full || copying || otherSources.length === 0}
              onChange={(e) => void copyFrom(e.target.value)}
              className={selectClass}
            >
              <option value="">
                {otherSources.length ? t("eventQuestions.copy") : t("eventQuestions.copyNone")}
              </option>
              {otherSources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.starts_at
                    ? t("eventQuestions.copySource", {
                        title: s.title,
                        date: formatDate(s.starts_at),
                        count: s.count,
                      })
                    : t("eventQuestions.copySourceUndated", { title: s.title, count: s.count })}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {copyError && (
        <p role="alert" className="text-sm text-destructive">
          {copyError}
        </p>
      )}
    </div>
  );
}
