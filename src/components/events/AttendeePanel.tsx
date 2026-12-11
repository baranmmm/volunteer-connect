import { useTranslation } from "react-i18next";
import { answerText, type EventQuestion } from "@/lib/event-questions";
import { seated, type AttendeeRow } from "@/lib/attendee-list";
import { checkInOf, tableStatus } from "@/lib/attendee-table";
import { formatDate } from "@/lib/i18n";
import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

const when = (iso: string) => formatDate(iso, { dateStyle: "medium", timeStyle: "short" });

/** The full registration: contact, places, status, every answer and what happened when. */
export function AttendeePanel({
  attendee: a,
  questions,
  onClose,
}: {
  attendee: AttendeeRow | null;
  questions: EventQuestion[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const words = { yes: t("eventQuestions.yes"), no: t("eventQuestions.no") };
  const history: { key: string; text: string }[] = [];
  if (a) {
    history.push({
      key: "registered",
      text: t("attendees.historyRegistered", { time: when(a.registered_at) }),
    });
    if (a.status === "waitlisted" && a.waitlist_position)
      history.push({
        key: "waitlist",
        text: t("attendees.historyWaitlist", { position: a.waitlist_position }),
      });
    if (a.status === "attended" && a.checked_in_at)
      history.push({
        key: "checked-in",
        text: a.checked_in_by_name
          ? t("attendees.checkedInBy", { time: when(a.checked_in_at), name: a.checked_in_by_name })
          : t("attendees.historyCheckedIn", { time: when(a.checked_in_at) }),
      });
    if (a.status === "no_show")
      history.push({ key: "no-show", text: t("attendees.historyNoShow") });
    if (a.status === "cancelled" && a.cancelled_at)
      history.push({
        key: "cancelled",
        text: t("attendees.cancelledAt", { time: when(a.cancelled_at) }),
      });
  }
  return (
    <Sheet open={!!a} onOpenChange={(open) => !open && onClose()}>
      <SheetContent data-testid="attendees-panel" className="w-full overflow-y-auto sm:max-w-lg">
        {a && (
          <>
            <SheetHeader>
              <SheetTitle data-testid="attendees-panel-name">
                {a.full_name || t("registrations.anonymised")}
              </SheetTitle>
              <SheetDescription className="flex flex-wrap gap-2">
                <Badge variant={a.kind === "guest" ? "outline" : "secondary"}>
                  {t(`attendees.kind.${a.kind}`)}
                </Badge>
                <Badge
                  variant="secondary"
                  data-testid="attendees-panel-status"
                  data-status={a.status}
                >
                  {t(`attendees.statusValues.${tableStatus(a)}`)}
                  {seated(a.status) && checkInOf(a) !== "no"
                    ? ` · ${t(`attendees.checkInValues.${checkInOf(a)}`)}`
                    : ""}
                </Badge>
              </SheetDescription>
            </SheetHeader>
            <dl className="mt-4 grid grid-cols-[auto,1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">{t("attendees.columns.email")}</dt>
              <dd className="break-all">{a.email ?? ""}</dd>
              <dt className="text-muted-foreground">{t("attendees.columns.phone")}</dt>
              <dd className="break-all">{a.phone ?? ""}</dd>
              <dt className="text-muted-foreground">{t("attendees.columns.places")}</dt>
              <dd data-testid="attendees-panel-places">{a.places}</dd>
            </dl>
            {questions.length > 0 && (
              <section className="mt-6 space-y-2">
                <h3 className="font-semibold">{t("attendees.answers")}</h3>
                <dl className="space-y-2 text-sm">
                  {questions.map((q) => (
                    <div key={q.id} data-testid="attendees-panel-answer" data-question-id={q.id}>
                      <dt className="text-muted-foreground">{q.label}</dt>
                      <dd className="break-words">
                        {answerText(a.answers[q.id], words) || (
                          <span className="text-muted-foreground">{t("attendees.noAnswer")}</span>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
            <section className="mt-6 space-y-2">
              <h3 className="font-semibold">{t("attendees.history")}</h3>
              <ol className="space-y-1 text-sm" data-testid="attendees-panel-history">
                {history.map((h) => (
                  <li key={h.key} data-testid="attendees-panel-history-item" data-kind={h.key}>
                    {h.text}
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
