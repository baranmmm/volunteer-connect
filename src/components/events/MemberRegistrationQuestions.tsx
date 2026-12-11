import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import {
  getMyRegistrationAnswers,
  setMyRegistrationAnswers,
} from "@/lib/event-questions.functions";
import {
  answerErrors,
  answersPayload,
  answerText,
  draftsFromAnswers,
  type AnswerDrafts,
  type EventQuestion,
} from "@/lib/event-questions";
import { translateError } from "@/lib/i18n";
import {
  bookable,
  bookingErrors,
  bookingPayload,
  bookingQuestions,
  hasBookingErrors,
  syncPeople,
  type PersonDraft,
  type TicketChoice,
  type TicketOptions,
} from "@/lib/tickets";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { EventDialog } from "./EventDialog";
import { RegistrationQuestions } from "./RegistrationQuestions";
import { PeopleFields, TicketPicker } from "./TicketPicker";

/** The first choice: one ticket when there is a single type on sale. */
function initialChoice(options: TicketOptions | null | undefined): TicketChoice {
  const onSale = (options?.types ?? []).filter(bookable);
  return onSale.length === 1 && options?.types.length === 1 ? { [onSale[0]!.id]: 1 } : {};
}

/**
 * The event's questions in a dialog: answering when registering, or changing one's answers. With `booking` (an event
 * with ticket types or "Collect each person's name") it also asks for the tickets and every person's name.
 */
export function AnswersDialog({
  open,
  onClose,
  title,
  questions,
  initial,
  submitLabel,
  onSubmit,
  booking = null,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  questions: EventQuestion[];
  initial: AnswerDrafts;
  submitLabel: string;
  onSubmit: (
    answers: ReturnType<typeof answersPayload>,
    booking: ReturnType<typeof bookingPayload>,
  ) => Promise<void>;
  booking?: TicketOptions | null;
}) {
  const { t } = useTranslation();
  const [drafts, setDrafts] = useState<AnswerDrafts>(initial),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [choice, setChoice] = useState<TicketChoice>(() => initialChoice(booking));
  const [people, setPeople] = useState<PersonDraft[]>(() =>
    booking ? syncPeople([], booking.types, initialChoice(booking), 1) : [],
  );
  const [ticketProblems, setTicketProblems] = useState<ReturnType<typeof bookingErrors> | null>(
    null,
  );
  const recheck = (c: TicketChoice, p: PersonDraft[]) => {
    if (ticketProblems) setTicketProblems(bookingErrors(booking, c, p));
  };
  async function submit() {
    const problems = answerErrors(questions, drafts);
    const ticketCheck = bookingErrors(booking, choice, people);
    setErrors(problems);
    setTicketProblems(ticketCheck);
    if (Object.keys(problems).length || hasBookingErrors(ticketCheck)) {
      setError(t("eventQuestions.answerErrors.fix"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSubmit(answersPayload(questions, drafts), bookingPayload(booking, choice, people));
      onClose();
    } catch (e) {
      setError(translateError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <EventDialog open={open} onClose={onClose} title={title} testId="registration-answers-dialog">
      <form
        noValidate
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {questions.length > 0 && (
          <p className="text-sm text-muted-foreground">{t("eventQuestions.dialogIntro")}</p>
        )}
        {booking && booking.types.length > 0 && (
          <TicketPicker
            options={booking}
            value={choice}
            onChange={(next) => {
              const nextPeople = syncPeople(people, booking.types, next, 1);
              setChoice(next);
              setPeople(nextPeople);
              recheck(next, nextPeople);
            }}
            error={ticketProblems?.tickets}
            disabled={busy}
          />
        )}
        {booking && (
          <PeopleFields
            options={booking}
            value={people}
            onChange={(next) => {
              setPeople(next);
              recheck(choice, next);
            }}
            errors={ticketProblems?.people ?? {}}
            disabled={busy}
          />
        )}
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
        {error && (
          <p
            role="alert"
            data-testid="registration-answers-error"
            className="text-sm text-destructive"
          >
            {error}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={busy}
            onClick={onClose}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            className="h-11"
            data-testid="registration-answers-submit"
            disabled={busy}
          >
            {submitLabel}
          </Button>
        </div>
      </form>
    </EventDialog>
  );
}

/** A registered member's answers, with "Change my answers" until the event starts. */
export function MyAnswers({ eventId, started }: { eventId: string; started: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const fetch = useServerFn(getMyRegistrationAnswers),
    save = useServerFn(setMyRegistrationAnswers);
  const [editing, setEditing] = useState(false);
  const key = ["my-registration-answers", eventId];
  const mine = useQuery({
    queryKey: key,
    queryFn: () => fetch({ data: { eventId } }),
    staleTime: 30000,
  });
  const data = mine.data && {
    ...mine.data,
    questions: bookingQuestions(mine.data.questions),
  };
  if (!data || !data.questions.length) return null;
  const words = { yes: t("eventQuestions.yes"), no: t("eventQuestions.no") };
  return (
    <div data-testid="registration-my-answers" className="space-y-2">
      <h3 className="text-sm font-medium text-muted-foreground">{t("eventQuestions.myAnswers")}</h3>
      <dl className="space-y-1 text-sm">
        {data.questions.map((q) => (
          <div key={q.id} data-testid="registration-my-answer" data-question-id={q.id}>
            <dt className="font-medium">{q.label}</dt>
            <dd className="text-muted-foreground">
              {answerText(data.answers[q.id], words) || t("eventQuestions.noAnswer")}
            </dd>
          </div>
        ))}
      </dl>
      {!started && (
        <Button
          type="button"
          variant="outline"
          className="h-11"
          data-testid="registration-change-answers"
          onClick={() => setEditing(true)}
        >
          {t("eventQuestions.change")}
        </Button>
      )}
      {editing && (
        <AnswersDialog
          open
          onClose={() => setEditing(false)}
          title={t("eventQuestions.changeTitle")}
          questions={data.questions}
          initial={draftsFromAnswers(data.questions, data.answers)}
          submitLabel={t("eventQuestions.save")}
          onSubmit={async (answers) => {
            const next = await save({ data: { eventId, answers } });
            qc.setQueryData(key, next);
            toast.success(t("eventQuestions.saved"));
          }}
        />
      )}
    </div>
  );
}
