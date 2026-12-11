import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { answerText, type EventQuestion } from "@/lib/event-questions";
import { arrivedOf, seated, type AttendeeRow } from "@/lib/attendee-list";
import { checkInOf, tableStatus } from "@/lib/attendee-table";
import { formatDate, translateError } from "@/lib/i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { GroupCheckIn } from "./GroupCheckIn";
import { TicketLinesText } from "./TicketPicker";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

const when = (iso: string) => formatDate(iso, { dateStyle: "medium", timeStyle: "short" });

/**
 * The full registration: contact, places and tickets, status, every answer, each named person (with their answers and
 * arrival) and what happened when. A group booking can be checked in place by place here.
 */
export function AttendeePanel({
  attendee: a,
  questions,
  personQuestions = [],
  checkInOpen = false,
  onCheckedIn,
  onRemoveWalkIn,
  onClose,
}: {
  attendee: AttendeeRow | null;
  questions: EventQuestion[];
  personQuestions?: EventQuestion[];
  checkInOpen?: boolean;
  onCheckedIn?: () => void;
  /** Removes a walk-in added by mistake (throws on failure). */
  onRemoveWalkIn?: (registrationId: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false),
    [removing, setRemoving] = useState(false),
    [removeError, setRemoveError] = useState("");
  const shownId = a?.registration_id;
  useEffect(() => {
    setConfirming(false);
    setRemoveError("");
  }, [shownId]);
  async function remove(id: string) {
    if (!onRemoveWalkIn) return;
    setRemoving(true);
    setRemoveError("");
    try {
      await onRemoveWalkIn(id);
    } catch (e) {
      setRemoveError(translateError(e));
    } finally {
      setRemoving(false);
      setConfirming(false);
    }
  }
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
                <Badge
                  variant={a.kind === "guest" ? "outline" : "secondary"}
                  data-testid="attendees-panel-kind"
                  data-kind={a.walk_in ? "walk_in" : a.kind}
                >
                  {a.walk_in ? t("walkIn.badge") : t(`attendees.kind.${a.kind}`)}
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
              <dd data-testid="attendees-panel-places">
                {a.places}
                {a.status === "attended" && a.places > 1 && (
                  <span className="text-muted-foreground">
                    {" "}
                    · {t("groupCheckIn.status", { arrived: arrivedOf(a), places: a.places })}
                  </span>
                )}
              </dd>
            </dl>
            {a.tickets.length > 0 && (
              <div className="mt-3">
                <TicketLinesText lines={a.tickets} testId="attendees-panel-tickets" />
              </div>
            )}
            {a.walk_in && onRemoveWalkIn && (
              <section className="mt-6 space-y-2 rounded-lg border p-3">
                <p className="text-sm text-muted-foreground">{t("walkIn.removeHint")}</p>
                {confirming ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="destructive"
                      className="h-11"
                      data-testid="attendees-panel-remove-walk-in-confirm"
                      disabled={removing}
                      onClick={() => void remove(a.registration_id)}
                    >
                      {t("walkIn.removeConfirm")}
                    </Button>
                    <Button variant="outline" className="h-11" onClick={() => setConfirming(false)}>
                      {t("common.cancel")}
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="outline"
                    className="h-11"
                    data-testid="attendees-panel-remove-walk-in"
                    onClick={() => setConfirming(true)}
                  >
                    {t("walkIn.remove")}
                  </Button>
                )}
                {removeError && (
                  <p role="alert" className="text-sm text-destructive">
                    {removeError}
                  </p>
                )}
              </section>
            )}
            {checkInOpen && seated(a.status) && a.places > 1 && !a.walk_in && (
              <section className="mt-6 space-y-2 rounded-lg border p-3">
                <h3 className="font-semibold">{t("groupCheckIn.title")}</h3>
                <GroupCheckIn
                  key={`${a.registration_id}-${a.status}-${arrivedOf(a)}`}
                  registrationId={a.registration_id}
                  places={a.places}
                  arrived={arrivedOf(a)}
                  people={a.people.map((p) => ({
                    id: p.id,
                    name: p.full_name,
                    ticket:
                      a.tickets.find((x) => x.ticket_type_id === p.ticket_type_id)?.name ?? null,
                    arrived: !!p.arrived_at,
                  }))}
                  allowUndo
                  onDone={() => onCheckedIn?.()}
                />
              </section>
            )}
            {a.people.length > 0 && (
              <section className="mt-6 space-y-2">
                <h3 className="font-semibold">{t("tickets.peopleTitle")}</h3>
                <ol className="space-y-3 text-sm">
                  {a.people.map((p) => (
                    <li
                      key={p.id}
                      data-testid="attendees-panel-person"
                      data-person-id={p.id}
                      data-arrived={!!p.arrived_at}
                      className="space-y-1 rounded-lg border p-2"
                    >
                      <p className="font-medium">
                        {p.full_name}
                        {p.ticket_type_id && (
                          <span className="font-normal text-muted-foreground">
                            {" "}
                            ·{" "}
                            {a.tickets.find((x) => x.ticket_type_id === p.ticket_type_id)?.name ??
                              ""}
                          </span>
                        )}
                      </p>
                      {p.arrived_at && (
                        <p className="text-muted-foreground">
                          {t("attendees.personArrived", { time: when(p.arrived_at) })}
                        </p>
                      )}
                      {personQuestions.length > 0 && (
                        <dl className="space-y-1">
                          {personQuestions.map((q) => (
                            <div key={q.id}>
                              <dt className="text-muted-foreground">{q.label}</dt>
                              <dd className="break-words">
                                {answerText(p.answers[q.id], words) || (
                                  <span className="text-muted-foreground">
                                    {t("attendees.noAnswer")}
                                  </span>
                                )}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </li>
                  ))}
                </ol>
              </section>
            )}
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
