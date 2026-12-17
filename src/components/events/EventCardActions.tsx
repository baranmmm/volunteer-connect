import { useTranslation } from "react-i18next";
import { EventAttendeesLink } from "@/components/events/EventAttendeesLink";

/**
 * Under an event's card on the Calendar and /events: "Open the attendee list" (offersAttendeeList) and "Duplicate"
 * (offersDuplicate), for the event's own managers.
 */
export function EventCardActions({
  eventId,
  attendees,
  onDuplicate,
}: {
  eventId: string;
  attendees: boolean;
  onDuplicate?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  if (!attendees && !onDuplicate) return null;
  return (
    <div className="flex flex-wrap gap-x-4">
      {attendees && <EventAttendeesLink eventId={eventId} />}
      {onDuplicate && (
        <button
          type="button"
          data-testid="event-card-duplicate-button"
          data-event-id={eventId}
          className="inline-flex min-h-11 items-center px-1 text-sm text-primary underline-offset-4 hover:underline"
          onClick={onDuplicate}
        >
          {t("events.duplicate")}
        </button>
      )}
    </div>
  );
}
