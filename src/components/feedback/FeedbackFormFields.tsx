import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Star } from "lucide-react";
import {
  answerErrors,
  answersPayload,
  draftsFromAnswers,
  type AnswerDrafts,
} from "@/lib/event-questions";
import {
  FEEDBACK_TEXT_LIMIT,
  formQuestions,
  RATINGS,
  type FeedbackForm,
  type FeedbackInput,
} from "@/lib/event-feedback";
import { formatDate, translateError } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RegistrationQuestions } from "@/components/events/RegistrationQuestions";

/**
 * The feedback form (the event page's dialog and the email link page): the three fixed questions, the organisers'
 * questions and "Share my name with the organisers" (off by default). Test ids: `feedback-form`, `feedback-rating`
 * with `feedback-rating-option` (data-rating, aria-checked), `feedback-enjoyed`, `feedback-improve`,
 * `feedback-share-name`, `feedback-error`, `feedback-submit`; the organisers' questions use RegistrationQuestions' ids.
 */
export function FeedbackFormFields({
  form,
  onSubmit,
  onCancel,
}: {
  form: FeedbackForm;
  onSubmit: (input: FeedbackInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const questions = formQuestions(form);
  const previous = form.response ?? null;
  const [rating, setRating] = useState<number | null>(previous?.rating ?? null),
    [enjoyed, setEnjoyed] = useState(previous?.enjoyed ?? ""),
    [improve, setImprove] = useState(previous?.improve ?? ""),
    [shareName, setShareName] = useState(previous?.share_name ?? false),
    [drafts, setDrafts] = useState<AnswerDrafts>(() =>
      draftsFromAnswers(questions, previous?.answers ?? {}),
    ),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [ratingError, setRatingError] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");

  async function submit() {
    const problems = answerErrors(questions, drafts);
    setErrors(problems);
    setRatingError(rating === null);
    if (rating === null || Object.keys(problems).length) {
      setError(t("feedback.fix"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSubmit({
        rating,
        enjoyed: enjoyed.trim(),
        improve: improve.trim(),
        answers: answersPayload(questions, drafts),
        share_name: shareName,
      });
    } catch (e) {
      setError(translateError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      data-testid="feedback-form"
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {form.closes_at && (
        <p className="text-sm text-muted-foreground" data-testid="feedback-closes">
          {t("feedback.closes", { date: formatDate(form.closes_at) })}
        </p>
      )}
      <fieldset className="space-y-2">
        <legend id={`${uid}-rating`} className="text-sm font-medium">
          {t("feedback.rating")}
          <span aria-hidden> *</span>
        </legend>
        <div
          role="radiogroup"
          aria-labelledby={`${uid}-rating`}
          aria-describedby={ratingError ? `${uid}-rating-error` : undefined}
          data-testid="feedback-rating"
          className="flex gap-1"
        >
          {RATINGS.map((n) => {
            const on = rating !== null && n <= rating;
            return (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rating === n}
                aria-label={t("feedback.ratingOption", { count: n })}
                data-testid="feedback-rating-option"
                data-rating={n}
                disabled={busy}
                onClick={() => {
                  setRating(n);
                  setRatingError(false);
                }}
                className="flex size-11 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                <Star
                  aria-hidden
                  className={`size-7 ${on ? "fill-amber-400 text-amber-500" : "text-muted-foreground"}`}
                />
              </button>
            );
          })}
        </div>
        {ratingError && (
          <p id={`${uid}-rating-error`} role="alert" className="text-sm text-destructive">
            {t("feedback.ratingRequired")}
          </p>
        )}
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor={`${uid}-enjoyed`}>
          {t("feedback.enjoyed")}{" "}
          <span className="font-normal text-muted-foreground">{t("eventQuestions.optional")}</span>
        </Label>
        <Textarea
          id={`${uid}-enjoyed`}
          data-testid="feedback-enjoyed"
          value={enjoyed}
          rows={3}
          maxLength={FEEDBACK_TEXT_LIMIT}
          disabled={busy}
          onChange={(e) => setEnjoyed(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${uid}-improve`}>
          {t("feedback.improve")}{" "}
          <span className="font-normal text-muted-foreground">{t("eventQuestions.optional")}</span>
        </Label>
        <Textarea
          id={`${uid}-improve`}
          data-testid="feedback-improve"
          value={improve}
          rows={3}
          maxLength={FEEDBACK_TEXT_LIMIT}
          disabled={busy}
          onChange={(e) => setImprove(e.target.value)}
        />
      </div>
      <RegistrationQuestions
        questions={questions}
        value={drafts}
        onChange={(next) => {
          setDrafts(next);
          if (Object.keys(errors).length) setErrors(answerErrors(questions, next));
        }}
        errors={errors}
        disabled={busy}
      />
      <div className="space-y-1">
        <div className="flex min-h-11 items-center gap-3">
          <Checkbox
            id={`${uid}-share`}
            data-testid="feedback-share-name"
            checked={shareName}
            disabled={busy}
            aria-describedby={`${uid}-share-hint`}
            onCheckedChange={(v) => setShareName(v === true)}
          />
          <Label htmlFor={`${uid}-share`} className="font-normal">
            {t("feedback.shareName")}
          </Label>
        </div>
        <p id={`${uid}-share-hint`} className="text-xs text-muted-foreground">
          {t("feedback.shareNameHint")}
        </p>
      </div>
      {error && (
        <p role="alert" data-testid="feedback-error" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={busy}
            onClick={onCancel}
          >
            {t("common.cancel")}
          </Button>
        )}
        <Button type="submit" className="h-11" data-testid="feedback-submit" disabled={busy}>
          {previous ? t("feedback.update") : t("feedback.send")}
        </Button>
      </div>
    </form>
  );
}
