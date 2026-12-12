import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import {
  getFeedbackByLink,
  submitFeedbackByLink,
  type FeedbackLinkView,
} from "@/lib/event-feedback.functions";
import { eventWhen } from "@/lib/event-rules";
import { dateLocale, translateError } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { FeedbackFormFields } from "./FeedbackFormFields";

/**
 * The thank-you email's feedback link (/e/feedback?t=), no sign-in. Test ids: `feedback-link-page`,
 * `feedback-link-state` (data-state: invalid, not_eligible, not_yet, closed, open), `feedback-link-event`,
 * `feedback-link-saved`, `feedback-link-change`, and the form's own ids (FeedbackFormFields).
 */
export function FeedbackLinkPage({ token }: { token: string | undefined }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const fetch = useServerFn(getFeedbackByLink),
    submit = useServerFn(submitFeedbackByLink);
  const key = ["feedback-link", token];
  const view = useQuery({
    queryKey: key,
    queryFn: (): Promise<FeedbackLinkView> =>
      token ? fetch({ data: { token } }) : Promise.resolve({ state: "invalid" as const }),
    staleTime: Infinity,
    retry: false,
  });
  const [saved, setSaved] = useState(false);

  const data = view.data;
  return (
    <div data-testid="feedback-link-page" className="mx-auto max-w-2xl space-y-5 px-4 py-8">
      <h1 className="text-2xl font-semibold">{t("feedback.title")}</h1>
      {view.isLoading && <p className="text-muted-foreground">{t("common.loading")}</p>}
      {view.isError && (
        <p role="alert" className="text-destructive">
          {translateError(view.error)}
        </p>
      )}
      {data && "event" in data && data.event && (
        <div data-testid="feedback-link-event" className="rounded-2xl border bg-card p-5">
          <h2 className="text-xl font-semibold">{data.event.title}</h2>
          <p className="text-sm text-muted-foreground">
            {eventWhen(
              {
                all_day: data.event.all_day ?? false,
                start_at: data.event.start_at ?? null,
                end_at: data.event.end_at ?? null,
                start_date: data.event.start_date ?? null,
                end_date: data.event.end_date ?? null,
              },
              dateLocale(),
            )?.text ?? ""}
          </p>
        </div>
      )}
      {data && data.state !== "open" && (
        <p data-testid="feedback-link-state" data-state={data.state} aria-live="polite">
          {t(`feedback.state.${data.state}`)}
        </p>
      )}
      {data && data.state === "open" && saved && (
        <div className="space-y-3">
          <p
            data-testid="feedback-link-saved"
            data-state="open"
            aria-live="polite"
            className="text-base"
          >
            {t("feedback.thanks")}
          </p>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            data-testid="feedback-link-change"
            onClick={() => setSaved(false)}
          >
            {t("feedback.change")}
          </Button>
        </div>
      )}
      {data && data.state === "open" && !saved && token && (
        <>
          <p data-testid="feedback-link-state" data-state="open" className="text-muted-foreground">
            {t("feedback.intro")}
          </p>
          <FeedbackFormFields
            key={"response" in data ? (data.response?.updated_at ?? "new") : "new"}
            form={data}
            onSubmit={async (feedback) => {
              const next = await submit({ data: { token, feedback } });
              qc.setQueryData(key, next);
              setSaved(next.state === "open");
            }}
          />
        </>
      )}
    </div>
  );
}
