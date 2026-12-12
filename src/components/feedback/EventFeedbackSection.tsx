import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { ChevronDown, Download, Star } from "lucide-react";
import {
  getEventFeedbackQuestions,
  getEventFeedbackResults,
  setEventFeedbackQuestions,
} from "@/lib/event-feedback.functions";
import { feedbackCsv, RATINGS, type FeedbackResults } from "@/lib/event-feedback";
import {
  answerText,
  draftErrors,
  draftFromQuestion,
  sameQuestions,
  toQuestionInput,
  type DraftQuestion,
} from "@/lib/event-questions";
import { formatDate, translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { QuestionBuilder } from "@/components/events/QuestionBuilder";

/**
 * The attendees page, organisers only: the event's feedback (rating summary, every response with the name only when
 * the person shared it, CSV) and the organisers' own questions, asked after the three fixed ones.
 * Test ids: `attendees-feedback`, `feedback-results-count` (data-count), `feedback-results-average`,
 * `feedback-results-rating` (data-rating, data-count), `feedback-results-empty`, `feedback-results-toggle`,
 * `feedback-response`, `feedback-export-csv`, `feedback-questions-toggle`, `feedback-questions-save`,
 * `feedback-questions-error`; the builder inside is `feedback-questions`.
 */
export function EventFeedbackSection({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const fetchResults = useServerFn(getEventFeedbackResults);
  const results = useQuery({
    queryKey: ["event-feedback-results", eventId],
    queryFn: () => fetchResults({ data: { eventId } }),
    staleTime: 30000,
  });
  return (
    <section
      data-testid="attendees-feedback"
      aria-labelledby="attendees-feedback-title"
      className="space-y-4 rounded-lg border p-4"
    >
      <div className="space-y-1">
        <h2 id="attendees-feedback-title" className="text-lg font-semibold">
          {t("feedbackResults.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("feedbackResults.intro")}</p>
      </div>
      {results.isError && (
        <p role="alert" className="text-sm text-destructive">
          {translateError(results.error)}
        </p>
      )}
      {results.data && <Results eventId={eventId} results={results.data} />}
      <FeedbackQuestions eventId={eventId} />
    </section>
  );
}

function Results({ eventId, results }: { eventId: string; results: FeedbackResults }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const words = useMemo(
    () => ({
      date: t("feedbackResults.csv.date"),
      name: t("feedbackResults.csv.name"),
      rating: t("feedback.rating"),
      enjoyed: t("feedback.enjoyed"),
      improve: t("feedback.improve"),
      notShared: t("feedbackResults.notShared"),
      yes: t("eventQuestions.yes"),
      no: t("eventQuestions.no"),
    }),
    [t],
  );
  function download() {
    const blob = new Blob([feedbackCsv(results, words)], { type: "text/csv;charset=utf-8" });
    const href = URL.createObjectURL(blob),
      link = document.createElement("a");
    link.href = href;
    link.download = `feedback-${eventId}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  if (results.count === 0)
    return (
      <p data-testid="feedback-results-empty" className="text-sm text-muted-foreground">
        {t("feedbackResults.none")}
      </p>
    );
  const max = Math.max(1, ...RATINGS.map((n) => results.ratings[String(n)] ?? 0));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <p data-testid="feedback-results-count" data-count={results.count} className="text-sm">
          {t("feedbackResults.count", { count: results.count })}
        </p>
        {results.average !== null && (
          <p
            data-testid="feedback-results-average"
            className="flex items-center gap-1 text-sm font-medium"
          >
            <Star className="size-4 fill-amber-400 text-amber-500" aria-hidden />
            {t("feedbackResults.average", { average: results.average.toFixed(1) })}
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          className="h-11"
          data-testid="feedback-export-csv"
          onClick={download}
        >
          <Download className="size-4" aria-hidden />
          {t("feedbackResults.export")}
        </Button>
      </div>
      <ul className="max-w-md space-y-1" aria-label={t("feedbackResults.breakdown")}>
        {[...RATINGS].reverse().map((n) => {
          const count = results.ratings[String(n)] ?? 0;
          return (
            <li
              key={n}
              data-testid="feedback-results-rating"
              data-rating={n}
              data-count={count}
              className="grid grid-cols-[4.5rem_1fr_2rem] items-center gap-2 text-sm"
            >
              <span>{t("feedback.ratingOption", { count: n })}</span>
              <span className="h-2 overflow-hidden rounded bg-muted" aria-hidden>
                <span
                  className="block h-full rounded bg-amber-400"
                  style={{ width: `${(count / max) * 100}%` }}
                />
              </span>
              <span className="text-right tabular-nums">{count}</span>
            </li>
          );
        })}
      </ul>
      <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border">
        <CollapsibleTrigger asChild>
          <button
            type="button"
            data-testid="feedback-results-toggle"
            className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-sm font-medium"
          >
            {t("feedbackResults.responses")}
            <ChevronDown
              className={`size-4 transition-transform ${open ? "rotate-180" : ""}`}
              aria-hidden
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="divide-y border-t">
            {results.responses.map((r, i) => (
              <li key={i} data-testid="feedback-response" className="space-y-2 p-3 text-sm">
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium">
                    {t("feedback.ratingOption", { count: r.rating })}
                  </span>
                  <span className="text-muted-foreground" data-testid="feedback-response-name">
                    {r.name ?? t("feedbackResults.notShared")}
                  </span>
                  <span className="text-muted-foreground">{formatDate(r.date)}</span>
                </p>
                <dl className="space-y-1">
                  {r.enjoyed && <Answer label={t("feedback.enjoyed")} text={r.enjoyed} />}
                  {r.improve && <Answer label={t("feedback.improve")} text={r.improve} />}
                  {results.questions.map((q) => {
                    const text = answerText(r.answers[q.id], {
                      yes: t("eventQuestions.yes"),
                      no: t("eventQuestions.no"),
                    });
                    return text ? <Answer key={q.id} label={q.label} text={text} /> : null;
                  })}
                </dl>
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

function Answer({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <dt className="font-medium">{label}</dt>
      <dd className="whitespace-pre-wrap break-words text-muted-foreground">{text}</dd>
    </div>
  );
}

function FeedbackQuestions({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const fetch = useServerFn(getEventFeedbackQuestions),
    save = useServerFn(setEventFeedbackQuestions);
  const [open, setOpen] = useState(false);
  const key = ["event-feedback-questions", eventId];
  const loaded = useQuery({
    queryKey: key,
    queryFn: () => fetch({ data: { eventId } }),
    enabled: open,
    staleTime: 30000,
  });
  const [initial, setInitial] = useState<DraftQuestion[] | null>(null),
    [drafts, setDrafts] = useState<DraftQuestion[]>([]),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (!loaded.data || initial) return;
    const list = loaded.data.map((q) => draftFromQuestion(q));
    setInitial(list);
    setDrafts(list);
  }, [loaded.data, initial]);

  async function submit() {
    const problems = draftErrors(drafts);
    setErrors(problems);
    if (Object.keys(problems).length) {
      setError(t("eventQuestions.errors.fix"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const saved = await save({
        data: {
          eventId,
          questions: drafts.map((d) => {
            const { per_person: _ignored, ...rest } = toQuestionInput(d);
            return rest;
          }),
        },
      });
      qc.setQueryData(key, saved);
      const list = saved.map((q) => draftFromQuestion(q));
      setInitial(list);
      setDrafts(list);
      await qc.invalidateQueries({ queryKey: ["event-feedback-results", eventId] });
      toast.success(t("feedbackQuestions.saved"));
    } catch (e) {
      setError(translateError(e));
    } finally {
      setBusy(false);
    }
  }

  const changed = !!initial && !sameQuestions(initial, drafts);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          data-testid="feedback-questions-toggle"
          className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-sm font-medium"
        >
          {t("feedbackQuestions.title")}
          <ChevronDown
            className={`size-4 transition-transform ${open ? "rotate-180" : ""}`}
            aria-hidden
          />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-4 border-t p-3">
        <div className="space-y-1 text-sm">
          <p className="font-medium">{t("feedbackQuestions.fixedTitle")}</p>
          <ul
            className="list-disc ps-5 text-muted-foreground"
            data-testid="feedback-fixed-questions"
          >
            <li>{t("feedback.rating")}</li>
            <li>{t("feedback.enjoyed")}</li>
            <li>{t("feedback.improve")}</li>
          </ul>
        </div>
        {loaded.isError && (
          <p role="alert" className="text-sm text-destructive">
            {translateError(loaded.error)}
          </p>
        )}
        {initial ? (
          <>
            <QuestionBuilder
              kind="feedback"
              value={drafts}
              onChange={(next) => {
                setDrafts(next);
                if (Object.keys(errors).length) setErrors(draftErrors(next));
              }}
              errors={errors}
              disabled={busy}
              eventId={eventId}
            />
            {error && (
              <p
                role="alert"
                data-testid="feedback-questions-error"
                className="text-sm text-destructive"
              >
                {error}
              </p>
            )}
            <div className="flex justify-end">
              <Button
                type="button"
                className="h-11"
                data-testid="feedback-questions-save"
                disabled={busy || !changed}
                onClick={() => void submit()}
              >
                {t("feedbackQuestions.save")}
              </Button>
            </div>
          </>
        ) : (
          !loaded.isError && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
