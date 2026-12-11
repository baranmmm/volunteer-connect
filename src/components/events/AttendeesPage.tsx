import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Download, Search, UserCheck, UserX } from "lucide-react";
import { getEvent } from "@/lib/events.functions";
import { getAttendeeList } from "@/lib/attendee-list.functions";
import { setAttendeeCheckIn } from "@/lib/event-managers.functions";
import {
  attendeeCounts,
  attendeeListCsv,
  filterAttendees,
  filterOptions,
  inStatus,
  OTHER_ANSWER,
  questionSummary,
  seated,
  STATUS_FILTERS,
  type AnswerFilter,
  type AttendeeRow,
  type StatusFilter,
} from "@/lib/attendee-list";
import { answerText, type EventQuestion } from "@/lib/event-questions";
import { useAuth } from "@/lib/auth";
import { formatDate, translateError } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AttendeeEmailSettings } from "./AttendeeEmailSettings";
import { AttendeeSharing } from "./AttendeeSharing";

const selectClass =
  "block h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * /events/$id/attendees: members and guests with their answers, search, filters (status and answer), per-question
 * summaries, check-in on the day (large buttons for phones), CSV export (organisers) and sharing (a branch event's
 * Branch Managers). People the list is shared with see it until 7 days after the event; the database enforces all of it.
 */
export function AttendeesPage({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const { session, profile } = useAuth();
  const qc = useQueryClient();
  const fetchList = useServerFn(getAttendeeList),
    fetchEvent = useServerFn(getEvent),
    checkIn = useServerFn(setAttendeeCheckIn);
  const key = ["attendee-list", eventId];
  const list = useQuery({
    queryKey: key,
    queryFn: () => fetchList({ data: { eventId } }),
    staleTime: 15000,
  });
  const event = useQuery({
    queryKey: ["event", eventId, session?.user.id, profile?.status],
    queryFn: () => fetchEvent({ data: { id: eventId } }),
    staleTime: 60000,
  });
  const [search, setSearch] = useState(""),
    [status, setStatus] = useState<StatusFilter>("active"),
    [answer, setAnswer] = useState<AnswerFilter>(null),
    [busy, setBusy] = useState<string | null>(null),
    [error, setError] = useState("");
  const data = list.data;
  const questions = useMemo(() => (data?.questions ?? []) as EventQuestion[], [data]);
  const all = useMemo(() => (data?.attendees ?? []) as AttendeeRow[], [data]);
  const words = { yes: t("eventQuestions.yes"), no: t("eventQuestions.no") };
  const title = event.data?.event?.title ?? "";

  if (list.isLoading) return <p className="text-muted-foreground">{t("common.loading")}</p>;
  if (list.isError || !data)
    return (
      <div className="space-y-4">
        <BackLink eventId={eventId} />
        <p role="alert" data-testid="attendees-page-error" className="text-destructive">
          {translateError(list.error)}
        </p>
      </div>
    );

  const rows = filterAttendees(all, questions, { search, status, answer });
  const counts = attendeeCounts(all);
  const organiser = data.access === "organiser";
  const filterable = questions.flatMap((q) => {
    const options = filterOptions(q);
    return options ? [{ q, options }] : [];
  });
  const optionLabel = (value: string, q: EventQuestion) =>
    value === OTHER_ANSWER
      ? t("eventQuestions.other")
      : q.type === "checkbox"
        ? t(`eventQuestions.${value as "yes" | "no"}`)
        : value;

  async function mark(a: AttendeeRow, next: "attended" | "no_show" | "registered") {
    setBusy(a.registration_id);
    setError("");
    try {
      await checkIn({ data: { registrationId: a.registration_id, status: next } });
      await Promise.all(
        [key, ["registration-summary", eventId], ["registrations", eventId]].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      );
    } catch (e) {
      setError(translateError(e));
    } finally {
      setBusy(null);
    }
  }
  function exportCsv() {
    const blob = new Blob([attendeeListCsv({ questions, attendees: all }, words)], {
      type: "text/csv;charset=utf-8",
    });
    const href = URL.createObjectURL(blob),
      link = document.createElement("a");
    link.href = href;
    link.download = `attendees-${eventId}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  return (
    <div data-testid="attendees-page" data-access={data.access} className="max-w-4xl space-y-6">
      <BackLink eventId={eventId} />
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{t("attendees.pageTitle")}</h1>
        {title && <p className="text-muted-foreground">{title}</p>}
        <p data-testid="attendees-counts" className="text-sm text-muted-foreground">
          {t("attendees.countsFull", {
            seats: counts.seats,
            waitlisted: counts.waitlisted,
            checkedIn: counts.checkedIn,
          })}
        </p>
      </header>
      {!organiser && (
        <p
          data-testid="attendees-shared-banner"
          className="rounded-lg border bg-muted/40 p-3 text-sm"
        >
          {data.share_ends_at
            ? t("attendees.sharedBanner", { date: formatDate(data.share_ends_at) })
            : t("attendees.sharedBannerUndated")}
        </p>
      )}

      {organiser && <AttendeeEmailSettings eventId={eventId} />}

      {questions.length > 0 && (
        <section
          data-testid="attendees-summary"
          aria-labelledby="attendees-summary-title"
          className="space-y-3"
        >
          <h2 id="attendees-summary-title" className="text-lg font-semibold">
            {t("attendees.summaryTitle")}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {questions.map((q) => {
              const s = questionSummary(q, all);
              return (
                <div
                  key={q.id}
                  data-testid="attendees-summary-question"
                  data-question-id={q.id}
                  className="space-y-1 rounded-lg border p-3 text-sm"
                >
                  <p className="font-medium">
                    {q.label}
                    {q.archived && (
                      <span className="text-muted-foreground">
                        {" "}
                        {t("attendees.removedQuestion")}
                      </span>
                    )}
                  </p>
                  {s.kind === "counts" ? (
                    <ul className="space-y-0.5">
                      {s.counts.map((c) => (
                        <li
                          key={c.value}
                          data-testid="attendees-summary-count"
                          data-value={c.value}
                          data-count={c.count}
                          className="flex justify-between gap-3"
                        >
                          <span className="min-w-0 break-words">{optionLabel(c.value, q)}</span>
                          <span className="tabular-nums">{c.count}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground" data-testid="attendees-summary-answered">
                      {t("attendees.answeredCount", { count: s.answered })}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section aria-labelledby="attendees-list-title" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="attendees-list-title" className="text-lg font-semibold">
            {t("attendees.title")}
          </h2>
          {organiser && (
            <Button
              data-testid="attendees-export-csv"
              variant="outline"
              className="h-11"
              disabled={!all.length}
              onClick={exportCsv}
            >
              <Download />
              {t("attendees.exportCsv")}
            </Button>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="attendees-search">{t("attendees.search")}</Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="attendees-search"
                data-testid="attendees-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-11 pl-9"
              />
            </div>
          </div>
          {filterable.length > 0 && (
            <div className="space-y-1">
              <Label htmlFor="attendees-answer-filter">{t("attendees.answerFilter")}</Label>
              <select
                id="attendees-answer-filter"
                data-testid="attendees-answer-filter"
                value={answer ? `${answer.questionId}|${answer.value}` : ""}
                onChange={(e) => {
                  const [questionId, ...rest] = e.target.value.split("|");
                  setAnswer(questionId ? { questionId, value: rest.join("|") } : null);
                }}
                className={selectClass}
              >
                <option value="">{t("attendees.anyAnswer")}</option>
                {filterable.map(({ q, options }) => (
                  <optgroup key={q.id} label={q.label}>
                    {options.map((value) => (
                      <option key={value} value={`${q.id}|${value}`}>
                        {optionLabel(value, q)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          )}
        </div>
        <div role="group" aria-label={t("attendees.filter")} className="flex flex-wrap gap-2">
          {STATUS_FILTERS.map((f) => (
            <Button
              key={f}
              data-testid={`attendees-filter-${f}`}
              variant={status === f ? "default" : "outline"}
              className="h-11"
              aria-pressed={status === f}
              onClick={() => setStatus(f)}
            >
              {t(`attendees.filters.${f}`)} ({all.filter((a) => inStatus(a, f)).length})
            </Button>
          ))}
        </div>
        {!data.check_in_open && (
          <p className="text-sm text-muted-foreground">{t("attendees.checkInAfterStart")}</p>
        )}
        {error && (
          <p data-testid="attendees-error" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {rows.length === 0 ? (
          <p data-testid="attendees-empty" className="text-sm text-muted-foreground">
            {t("attendees.empty")}
          </p>
        ) : (
          <ul data-testid="attendees-table" className="divide-y rounded-lg border">
            {rows.map((a) => (
              <li
                key={a.registration_id}
                data-testid="attendees-row"
                data-registration-id={a.registration_id}
                data-kind={a.kind}
                data-status={a.status}
                className="space-y-2 p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <p className="break-words font-medium">
                      {a.full_name || t("registrations.anonymised")}
                      {a.waitlist_position ? (
                        <span className="ml-2 text-muted-foreground">#{a.waitlist_position}</span>
                      ) : null}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Badge variant={a.kind === "guest" ? "outline" : "secondary"}>
                        {t(`attendees.kind.${a.kind}`)}
                      </Badge>
                      <Badge variant="secondary" data-testid="attendees-row-status">
                        {t(`registrations.status.${a.status}`)}
                      </Badge>
                      <span className="text-muted-foreground">
                        {t("attendees.placesLabel")}{" "}
                        <span data-testid="attendees-row-places">{a.places}</span>
                      </span>
                    </div>
                    <p className="break-all text-sm text-muted-foreground">
                      {[a.email, a.phone].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  {data.check_in_open && seated(a.status) && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        data-testid="attendees-row-check-in"
                        aria-pressed={a.status === "attended"}
                        variant={a.status === "attended" ? "default" : "outline"}
                        className="h-11 min-w-28"
                        disabled={busy === a.registration_id}
                        aria-label={t(
                          a.status === "attended" ? "attendees.undoCheckIn" : "attendees.checkIn",
                          { name: a.full_name ?? "" },
                        )}
                        onClick={() =>
                          void mark(a, a.status === "attended" ? "registered" : "attended")
                        }
                      >
                        <UserCheck aria-hidden />
                        {t(
                          a.status === "attended"
                            ? "attendees.checkedIn"
                            : "attendees.checkInShort",
                        )}
                      </Button>
                      <Button
                        data-testid="attendees-row-no-show"
                        aria-pressed={a.status === "no_show"}
                        variant={a.status === "no_show" ? "secondary" : "ghost"}
                        className="h-11"
                        disabled={busy === a.registration_id}
                        aria-label={t("attendees.noShow", { name: a.full_name ?? "" })}
                        onClick={() =>
                          void mark(a, a.status === "no_show" ? "registered" : "no_show")
                        }
                      >
                        <UserX aria-hidden />
                        {t("attendees.noShowShort")}
                      </Button>
                    </div>
                  )}
                </div>
                {a.status === "cancelled" && a.cancelled_at && (
                  <p
                    data-testid="attendees-row-cancelled-at"
                    className="text-xs text-muted-foreground"
                  >
                    {t("attendees.cancelledAt", {
                      time: formatDate(a.cancelled_at, { dateStyle: "medium", timeStyle: "short" }),
                    })}
                  </p>
                )}
                {a.status === "attended" && a.checked_in_at && (
                  <p className="text-xs text-muted-foreground">
                    {a.checked_in_by_name
                      ? t("attendees.checkedInBy", {
                          time: formatDate(a.checked_in_at, { timeStyle: "short" }),
                          name: a.checked_in_by_name,
                        })
                      : formatDate(a.checked_in_at, { timeStyle: "short" })}
                  </p>
                )}
                {questions.some((q) => a.answers[q.id] !== undefined) && (
                  <dl
                    data-testid="attendees-row-answers"
                    className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2"
                  >
                    {questions.map((q) =>
                      a.answers[q.id] === undefined ? null : (
                        <div
                          key={q.id}
                          data-testid="attendees-row-answer"
                          data-question-id={q.id}
                          className="min-w-0"
                        >
                          <dt className="text-muted-foreground">{q.label}</dt>
                          <dd className="break-words">{answerText(a.answers[q.id], words)}</dd>
                        </div>
                      ),
                    )}
                  </dl>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {data.can_share && <AttendeeSharing eventId={eventId} />}
    </div>
  );
}

function BackLink({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  return (
    <Link
      to="/events/$id"
      params={{ id: eventId }}
      data-testid="attendees-back"
      className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t("attendees.backToEvent")}
    </Link>
  );
}
