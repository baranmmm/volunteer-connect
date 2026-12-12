import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { MessageSquareHeart } from "lucide-react";
import { getMyEventFeedback, submitMyEventFeedback } from "@/lib/event-feedback.functions";
import { formatDate } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { EventDialog } from "@/components/events/EventDialog";
import { FeedbackFormFields } from "./FeedbackFormFields";

/**
 * The event page, after the event: "Give feedback" for a member who was checked in, while the form is open (14 days
 * after the end). Shown only when the database says the form is open for them.
 * Test ids: `event-feedback-card` (data-answered), `event-feedback-open`, the dialog `event-feedback-dialog`.
 */
export function MyEventFeedback({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const fetch = useServerFn(getMyEventFeedback),
    save = useServerFn(submitMyEventFeedback);
  const key = ["my-event-feedback", eventId];
  const form = useQuery({
    queryKey: key,
    queryFn: () => fetch({ data: { eventId } }),
    staleTime: 60000,
  });
  const [open, setOpen] = useState(false);
  const data = form.data;
  if (!data || data.state !== "open") return null;
  const answered = !!data.response;
  return (
    <section
      data-testid="event-feedback-card"
      data-answered={answered}
      aria-labelledby="event-feedback-card-title"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4"
    >
      <div className="flex min-w-0 items-start gap-3">
        <MessageSquareHeart className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0">
          <h2 id="event-feedback-card-title" className="font-semibold">
            {answered ? t("feedback.cardThanks") : t("feedback.cardTitle")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {data.closes_at
              ? t("feedback.cardText", { date: formatDate(data.closes_at) })
              : t("feedback.cardTextUndated")}
          </p>
        </div>
      </div>
      <Button
        type="button"
        variant={answered ? "outline" : "default"}
        className="h-11"
        data-testid="event-feedback-open"
        onClick={() => setOpen(true)}
      >
        {answered ? t("feedback.change") : t("feedback.give")}
      </Button>
      {open && (
        <EventDialog
          open
          onClose={() => setOpen(false)}
          title={t("feedback.title")}
          testId="event-feedback-dialog"
        >
          <FeedbackFormFields
            form={data}
            onCancel={() => setOpen(false)}
            onSubmit={async (feedback) => {
              const next = await save({ data: { eventId, feedback } });
              qc.setQueryData(key, next);
              toast.success(t("feedback.saved"));
              setOpen(false);
            }}
          />
        </EventDialog>
      )}
    </section>
  );
}
