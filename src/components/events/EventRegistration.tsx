import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, Users } from "lucide-react";
import {
  cancelRegistration,
  getRegistrationSummary,
  registerForEvent,
  setRegistrationShowName,
} from "@/lib/registrations.functions";
import { registrationAction, registrationCountText } from "@/lib/registrations";
import { eventTimeState, type HubEvent } from "@/lib/event-rules";
import { translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { getEventQuestions } from "@/lib/event-questions.functions";
import { getMyEventUpdates, keepMeInformed } from "@/lib/mailing-list.functions";
import { getTicketOptions } from "@/lib/tickets.functions";
import { bookingQuestions } from "@/lib/tickets";
import { AnswersDialog, MyAnswers } from "./MemberRegistrationQuestions";
import { TicketLinesText } from "./TicketPicker";
import { MyCheckInCode } from "./MyCheckInCode";

const summaryKey = (id: string) => ["registration-summary", id];
const listKey = (id: string) => ["registrations", id];

function useInvalidate(eventId: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [summaryKey(eventId), listKey(eventId), ["events"], ["my-registrations"]].map((queryKey) =>
        qc.invalidateQueries({ queryKey }),
      ),
    );
}

/** Volunteer view: count, Register / Join waitlist / Cancel, waitlist position, "don't show my name", names shown by others. */
export function RegistrationPanel({ event, now }: { event: HubEvent; now: Date }) {
  const { t } = useTranslation();
  const fetch = useServerFn(getRegistrationSummary),
    register = useServerFn(registerForEvent),
    cancel = useServerFn(cancelRegistration),
    showNameFn = useServerFn(setRegistrationShowName);
  const summary = useQuery({
    queryKey: summaryKey(event.id),
    queryFn: () => fetch({ data: { eventId: event.id } }),
    enabled: event.status !== "draft",
    staleTime: 30000,
  });
  const invalidate = useInvalidate(event.id);
  const questionsFn = useServerFn(getEventQuestions);
  // The event's registration questions: registering then opens them in a dialog.
  const questions = useQuery({
    queryKey: ["event-questions-form", event.id],
    queryFn: () => questionsFn({ data: { eventId: event.id } }),
    enabled: event.status === "published",
    staleTime: 60000,
  });
  // Ticket types and "Collect each person's name": registering then asks for them in the same dialog.
  const ticketsFn = useServerFn(getTicketOptions);
  const tickets = useQuery({
    queryKey: ["event-ticket-options", event.id],
    queryFn: () => ticketsFn({ data: { eventId: event.id } }),
    enabled: event.status === "published",
    staleTime: 30000,
  });
  // "Keep me informed": public events, for members who do not get event updates by email yet.
  const updatesFn = useServerFn(getMyEventUpdates),
    keepFn = useServerFn(keepMeInformed);
  const publicEvent = event.audience === "public" && !event.past_record;
  const updates = useQuery({
    queryKey: ["my-event-updates"],
    queryFn: () => updatesFn(),
    enabled: publicEvent && event.status === "published",
    staleTime: 60000,
  });
  const qc = useQueryClient();
  const [keepInformed, setKeepInformed] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [showName, setShowName] = useState<boolean | null>(null),
    [answering, setAnswering] = useState<"register" | "waitlist" | null>(null);
  if (event.status === "draft") return null;
  if (summary.isLoading)
    return (
      <section data-testid="event-registration" className="border-t pt-5">
        <p className="text-muted-foreground">{t("common.loading")}</p>
      </section>
    );
  if (summary.isError || !summary.data)
    return (
      <section data-testid="event-registration" className="border-t pt-5">
        <p role="alert" className="text-destructive">
          {t("registrations.loadError")}
        </p>
      </section>
    );
  const s = summary.data;
  const action = registrationAction(event, s, now);
  const active = s.my_status === "registered" || s.my_status === "waitlisted";
  // Names are opt-out; the choice exists only while registered or waitlisted.
  const nameChoice = showName ?? s.my_show_name;
  // A cancelled event keeps only the count and the cancellation message.
  const cancelledEvent = event.status === "cancelled";
  const timing = eventTimeState(event, now);
  const started = timing.past || timing.happeningNow;
  async function run(fn: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await invalidate();
      toast.success(success);
    } catch (e) {
      setError(translateError(e));
    } finally {
      setBusy(false);
    }
  }
  const asked = bookingQuestions(questions.data ?? []);
  const booking =
    tickets.data && (tickets.data.types.length > 0 || tickets.data.collect_names)
      ? tickets.data
      : null;
  /** The toast for a booking: the database decides whether it got a place or joined the waitlist. */
  const bookedToast = (status: string) =>
    toast.success(
      t(status === "waitlisted" ? "registrations.waitlisted" : "registrations.registered"),
    );
  const offerUpdates = publicEvent && updates.data?.subscribed === false;
  /** After registering: the "Keep me informed" tick subscribes them (the registration already succeeded). */
  async function afterRegister() {
    if (!offerUpdates || !keepInformed) return;
    try {
      await keepFn({ data: { eventId: event.id } });
      setKeepInformed(false);
      await Promise.all(
        [["my-event-updates"], ["privacy-status"]].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      );
    } catch (e) {
      setError(translateError(e));
    }
  }
  /** Register or join the waitlist: straight away, or after the questions when the event asks any. */
  function startRegistration(kind: "register" | "waitlist") {
    if (questions.isLoading || tickets.isLoading) return;
    if (asked.length || booking) setAnswering(kind);
    else
      void run(
        async () => {
          await register({ data: { eventId: event.id } });
          await afterRegister();
        },
        t(kind === "register" ? "registrations.registered" : "registrations.waitlisted"),
      );
  }
  async function toggleName(next: boolean) {
    setShowName(next);
    if (!active) return;
    setBusy(true);
    setError("");
    try {
      await showNameFn({ data: { eventId: event.id, showName: next } });
      await invalidate();
      setShowName(null);
    } catch (e) {
      setShowName(!next);
      setError(translateError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      data-testid="event-registration"
      aria-labelledby="event-registration-title"
      className="space-y-4 border-t pt-5"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="event-registration-title" className="flex items-center gap-2 text-lg font-semibold">
          <Users className="size-5 text-primary" aria-hidden />
          {t("registrations.title")}
        </h2>
        <span data-testid="event-registration-count" className="text-muted-foreground">
          {registrationCountText(s, t)}
        </span>
      </div>
      {!cancelledEvent && s.my_status && s.my_status !== "cancelled" && (
        <p
          data-testid="event-registration-status"
          data-status={s.my_status}
          className="flex items-center gap-2 font-medium"
        >
          {s.my_status === "waitlisted" ? (
            <span data-testid="event-waitlist-position">
              {t("registrations.waitlistPosition", { position: s.my_waitlist_position ?? 0 })}
            </span>
          ) : (
            <>
              <Check className="size-4 text-status-published" aria-hidden />
              {t(`registrations.myStatus.${s.my_status}`)}
            </>
          )}
        </p>
      )}
      {!cancelledEvent && s.my_status && s.my_status !== "cancelled" && (
        <MyBooking
          tickets={s.my_tickets ?? []}
          people={(s.my_people ?? []).map((p) => p.full_name)}
        />
      )}
      {!cancelledEvent &&
        event.location_type !== "online" &&
        (s.my_status === "registered" || s.my_status === "attended") && (
          <MyCheckInCode eventId={event.id} title={event.title} />
        )}
      {action.kind === "none" ? (
        <p
          data-testid="event-registration-unavailable"
          data-reason={action.reason}
          className="text-sm text-muted-foreground"
        >
          {t(`registrations.unavailable.${action.reason}`)}
        </p>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          {action.kind === "register" && (
            <Button
              data-testid="event-register-button"
              className="h-11"
              disabled={busy}
              onClick={() => startRegistration("register")}
            >
              {t("registrations.register")}
            </Button>
          )}
          {action.kind === "waitlist" && (
            <Button
              data-testid="event-join-waitlist-button"
              variant="secondary"
              className="h-11"
              disabled={busy}
              onClick={() => startRegistration("waitlist")}
            >
              {t("registrations.joinWaitlist")}
            </Button>
          )}
          {action.kind === "cancel" && (
            <Button
              data-testid="event-cancel-registration-button"
              variant="outline"
              className="h-11"
              disabled={busy}
              onClick={() =>
                void run(
                  () => cancel({ data: { eventId: event.id } }),
                  t("registrations.cancelled"),
                )
              }
            >
              {t("registrations.cancel")}
            </Button>
          )}
          {(action.kind === "register" || action.kind === "waitlist") && offerUpdates && (
            <div className="flex min-h-11 items-center gap-3">
              <Checkbox
                id="event-keep-informed"
                data-testid="event-keep-informed"
                checked={keepInformed}
                disabled={busy}
                onCheckedChange={(v) => setKeepInformed(v === true)}
              />
              <Label htmlFor="event-keep-informed">{t("registrations.keepInformed")}</Label>
            </div>
          )}
        </div>
      )}
      {active && !cancelledEvent && (
        <div className="space-y-1">
          <div className="flex min-h-11 items-center gap-3">
            <Checkbox
              id="event-hide-name"
              data-testid="event-hide-name-checkbox"
              checked={!nameChoice}
              disabled={busy}
              aria-describedby="event-hide-name-hint"
              onCheckedChange={(v) => void toggleName(v !== true)}
            />
            <Label htmlFor="event-hide-name">{t("registrations.hideName")}</Label>
          </div>
          <p id="event-hide-name-hint" className="text-xs text-muted-foreground">
            {t("registrations.hideNameHint")}
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {active && !cancelledEvent && asked.length > 0 && (
        <MyAnswers eventId={event.id} started={started} />
      )}
      {answering && (
        <AnswersDialog
          open
          onClose={() => setAnswering(null)}
          title={t(
            answering === "register"
              ? "eventQuestions.registerTitle"
              : "eventQuestions.waitlistTitle",
          )}
          questions={asked}
          booking={booking}
          initial={{}}
          submitLabel={t(
            answering === "register" ? "registrations.register" : "registrations.joinWaitlist",
          )}
          onSubmit={async (answers, picked) => {
            const result = await register({ data: { eventId: event.id, answers, ...picked } });
            await afterRegister();
            await invalidate();
            await qc.invalidateQueries({ queryKey: ["event-ticket-options", event.id] });
            bookedToast(result.status);
          }}
        />
      )}
      {!cancelledEvent && s.names_visible && s.names.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-muted-foreground">
            {t("registrations.attendees")}
          </h3>
          <ul data-testid="event-attendee-list" className="flex flex-wrap gap-2">
            {s.names.map((name, i) => (
              <li key={`${i}-${name}`}>
                <Badge variant="secondary">{name}</Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** The member's tickets and the people named on their booking. */
function MyBooking({
  tickets,
  people,
}: {
  tickets: Parameters<typeof TicketLinesText>[0]["lines"];
  people: string[];
}) {
  const { t } = useTranslation();
  if (!tickets.length && !people.length) return null;
  return (
    <div data-testid="event-my-booking" className="space-y-1">
      <TicketLinesText lines={tickets} testId="event-my-tickets" />
      {people.length > 0 && (
        <p data-testid="event-my-people" className="text-sm">
          <span className="font-medium">{t("tickets.people")}</span> {people.join(", ")}
        </p>
      )}
    </div>
  );
}

/**
 * For the event's organisers (with the link to the attendee list): more people hold a place than the capacity allows
 * (the capacity was lowered after people registered).
 */
export function CapacityWarning({ event }: { event: HubEvent }) {
  const { t } = useTranslation();
  const summaryFn = useServerFn(getRegistrationSummary);
  const summary = useQuery({
    queryKey: summaryKey(event.id),
    queryFn: () => summaryFn({ data: { eventId: event.id } }),
    enabled: event.status !== "draft",
    staleTime: 30000,
  });
  if (!summary.data?.over_capacity || event.status === "cancelled") return null;
  return (
    <p
      data-testid="event-capacity-warning"
      role="status"
      className="flex items-start gap-2 rounded-md border border-status-cancelled/40 bg-status-cancelled/10 p-3 text-sm"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      {t("registrations.overCapacity", {
        count: summary.data.registered_count,
        capacity: summary.data.capacity ?? 0,
      })}
    </p>
  );
}
